import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { get as blobGet, put as blobPut } from '@vercel/blob';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'tokens.json');
const CLIENT_DIST = path.join(ROOT, 'client', 'dist');
const BASE_URL = (process.env.ELEVENLABS_BASE_URL || 'https://api.elevenlabs.io').replace(/\/$/, '');
const PORT = process.env.PORT || 3001;

// Di Vercel filesystem serverless tidak persisten, jadi store (token pool,
// auth, sesi, log) disimpan sebagai satu JSON di Vercel Blob privat.
// Lokal tetap file data/tokens.json seperti semula.
const USE_BLOB = Boolean(process.env.BLOB_READ_WRITE_TOKEN);
const BLOB_PATH = 'elevenlabs-hub/store.json';

if (!USE_BLOB) fs.mkdirSync(DATA_DIR, { recursive: true });

// ---------------------------------------------------------------- store
function emptyStore() {
  return {
    tokens: [],
    settings: { strategy: 'sequential', activeTokenId: null },
    auth: null,
    sessions: {}, // sha256(token) -> { createdAt, expiresAt }
    loginAttempts: {}, // ip -> { fails, lockedUntil }
    logs: [],
  };
}

function normalizeStore(parsed) {
  const s = emptyStore();
  if (parsed && typeof parsed === 'object') {
    if (Array.isArray(parsed.tokens)) s.tokens = parsed.tokens;
    if (parsed.settings) s.settings = { ...s.settings, ...parsed.settings };
    if (parsed.auth && typeof parsed.auth.passwordHash === 'string') s.auth = parsed.auth;
    if (parsed.sessions && typeof parsed.sessions === 'object') s.sessions = parsed.sessions;
    if (parsed.loginAttempts && typeof parsed.loginAttempts === 'object') s.loginAttempts = parsed.loginAttempts;
    if (Array.isArray(parsed.logs)) s.logs = parsed.logs.slice(0, 150);
  }
  return s;
}

let store = emptyStore();
if (!USE_BLOB) {
  try {
    if (fs.existsSync(DATA_FILE)) store = normalizeStore(JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')));
  } catch (e) {
    console.error('Gagal membaca data/tokens.json:', e.message);
  }
}

let saveChain = Promise.resolve();
function save() {
  if (!USE_BLOB) {
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, DATA_FILE);
    try { fs.chmodSync(DATA_FILE, 0o600); } catch { /* filesystem tanpa chmod — abaikan */ }
    return Promise.resolve();
  }
  // Antrekan penulisan Blob supaya tidak saling menimpa di instance yang sama.
  // Pemanggil mutasi meng-await save() agar data benar-benar tersimpan sebelum
  // respons dikirim (fungsi serverless bisa dibekukan sesudah respons).
  const snapshot = JSON.stringify(store);
  const p = saveChain.then(() => blobPut(BLOB_PATH, snapshot, {
    access: 'private',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/json',
    cacheControlMaxAge: 60,
  }));
  saveChain = p.catch(() => { /* rantai tetap jalan; error diteruskan ke pemanggil */ });
  return p;
}

let storeLoaded = false;
async function ensureStoreFresh(reqPath) {
  if (!USE_BLOB) return;
  await saveChain; // jangan timpa mutasi lokal yang belum tersimpan
  // Generate TTS bisa lama; jangan ganti objek store di tengah jalan.
  if (storeLoaded && reqPath === '/tts') return;
  const result = await blobGet(BLOB_PATH, { access: 'private', useCache: false });
  if (result && result.statusCode === 200 && result.stream) {
    store = normalizeStore(JSON.parse(await new Response(result.stream).text()));
  } else if (!storeLoaded) {
    store = emptyStore();
  }
  storeLoaded = true;
  if (ensureAuth()) await save();
}

const uid = () => crypto.randomUUID().slice(0, 8) + Date.now().toString(36);

// ---------------------------------------------------------------- auth
// Password login dashboard. Default awal "123456" (atau env HUB_DEFAULT_PASSWORD
// saat pertama kali dibuat), tersimpan sebagai hash scrypt — bukan teks polos —
// dan bisa diganti user dari halaman Pengaturan.
const DEFAULT_PASSWORD = process.env.HUB_DEFAULT_PASSWORD || '123456';
const SESSION_COOKIE = 'elhub_session';
const SESSION_MAX_AGE_S = 7 * 24 * 60 * 60; // 7 hari

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  try {
    const [scheme, saltHex, hashHex] = String(stored || '').split('$');
    if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(String(password ?? ''), Buffer.from(saltHex, 'hex'), expected.length);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// Mengembalikan true bila auth baru dibuat (pemanggil perlu save()).
function ensureAuth() {
  if (store.auth) return false;
  store.auth = { passwordHash: hashPassword(DEFAULT_PASSWORD), passwordIsDefault: true, changedAt: null };
  console.log('  Auth: password login default dibuat (ganti dari halaman Pengaturan).');
  return true;
}

if (!USE_BLOB && ensureAuth()) save();

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const sessionKey = (token) => crypto.createHash('sha256').update(token).digest('hex');

function getSession(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  const session = store.sessions[sessionKey(token)];
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    delete store.sessions[sessionKey(token)];
    return null;
  }
  return session;
}

function isHttps(req) {
  return req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function createSession(req, res) {
  const token = crypto.randomBytes(32).toString('hex');
  store.sessions[sessionKey(token)] = { createdAt: Date.now(), expiresAt: Date.now() + SESSION_MAX_AGE_S * 1000 };
  res.setHeader('Set-Cookie',
    `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_S}${isHttps(req) ? '; Secure' : ''}`);
}

function clearSession(req, res) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (token) delete store.sessions[sessionKey(token)];
  res.setHeader('Set-Cookie',
    `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isHttps(req) ? '; Secure' : ''}`);
}

// ---------------------------------------------------------------- logs
function addLog(level, msg) {
  store.logs.unshift({ id: uid(), ts: Date.now(), level, msg });
  if (store.logs.length > 150) store.logs.length = 150;
}

// ---------------------------------------------------------------- helpers
function maskKey(key) {
  if (!key) return '—';
  if (key.length <= 8) return key.slice(0, 2) + '…' + key.slice(-2);
  return key.slice(0, 3) + '…' + key.slice(-4);
}

function publicToken(t) {
  return {
    id: t.id,
    masked: maskKey(t.key),
    label: t.label || '',
    enabled: t.enabled !== false,
    status: t.status || 'unknown',
    quota: t.quota || null,
    lastCheckedAt: t.lastCheckedAt || null,
    lastUsedAt: t.lastUsedAt || null,
    requests: t.stats?.requests || 0,
    charsUsed: t.stats?.chars || 0,
    cooldownUntil: t.cooldownUntil || null,
    createdAt: t.createdAt,
  };
}

function parseKeys(input) {
  if (!input) return [];
  const parts = String(input).split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
  return [...new Set(parts.filter((k) => k.length >= 8))];
}

function applySubscription(t, data) {
  // GET /v1/user -> { email, subscription: { tier, character_count, character_limit, next_character_reset_unix, ... } }
  const sub = data?.subscription || data;
  if (!sub || typeof sub.character_limit !== 'number') return false;
  const used = sub.character_count ?? 0;
  const total = sub.character_limit ?? 0;
  t.quota = {
    used,
    total,
    remaining: Math.max(0, total - used),
    tier: sub.tier || data?.tier || null,
    email: data?.email || t.quota?.email || null,
    nextReset: sub.next_character_reset_unix ? sub.next_character_reset_unix * 1000 : null,
    maxRequestChars: sub.max_request_characters ?? null,
  };
  t.status = 'active';
  t.lastCheckedAt = Date.now();
  t.cooldownUntil = null;
  if (!t.label && data?.email) t.label = data.email;
  return true;
}

async function elFetch(pathname, apiKey, options = {}) {
  const res = await fetch(BASE_URL + pathname, {
    ...options,
    headers: {
      'xi-api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: options.headers?.Accept || 'application/json',
      ...(options.headers || {}),
    },
  });
  return res;
}

async function refreshQuota(t) {
  try {
    const res = await elFetch('/v1/user', t.key);
    const body = await res.json().catch(() => ({}));
    if (res.ok && applySubscription(t, body)) return { ok: true };
    if (res.status === 401) { t.status = 'invalid'; t.lastCheckedAt = Date.now(); return { ok: false, reason: 'invalid' }; }
    if (res.status === 429) { t.cooldownUntil = Date.now() + 60_000; t.status = 'rate_limited'; return { ok: false, reason: 'rate_limited' }; }
    t.lastCheckedAt = Date.now();
    return { ok: false, reason: `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
}

function isCooldown(t) {
  return t.cooldownUntil && t.cooldownUntil > Date.now();
}
function isExhaustedNow(t) {
  if (t.status !== 'exhausted') return false;
  // reset sudah lewat -> boleh dicoba lagi (akan di-refresh saat sukses/gagal)
  if (t.quota?.nextReset && t.quota.nextReset <= Date.now()) return false;
  return true;
}

/**
 * Urutan kandidat token sesuai strategi.
 * sequential     : pakai token aktif terus sampai habis/error, baru pindah (urutan pool melingkar)
 * round_robin    : ganti token setiap request sukses
 * most_remaining : selalu mulai dari sisa karakter terbesar
 */
function orderedCandidates(strategy) {
  const pool = store.tokens.filter((t) => t.enabled !== false && t.status !== 'invalid');
  if (strategy === 'most_remaining') {
    return [...pool].sort((a, b) => {
      const ra = a.quota?.remaining ?? Number.MAX_SAFE_INTEGER;
      const rb = b.quota?.remaining ?? Number.MAX_SAFE_INTEGER;
      // token yang belum diketahui kuotanya dianggap segar -> paling depan
      return rb - ra;
    });
  }
  const idx = pool.findIndex((t) => t.id === store.settings.activeTokenId);
  if (idx < 0) return pool;
  return [...pool.slice(idx), ...pool.slice(0, idx)];
}

function pickCandidates(textLen) {
  const skipped = [];
  const ordered = orderedCandidates(store.settings.strategy);
  const usable = [];
  for (const t of ordered) {
    if (isExhaustedNow(t)) { skipped.push({ token: t, reason: 'exhausted' }); continue; }
    if (isCooldown(t)) { skipped.push({ token: t, reason: 'cooldown' }); continue; }
    if (t.quota && typeof t.quota.remaining === 'number' && t.quota.remaining < textLen) {
      skipped.push({ token: t, reason: 'saldo_kurang' });
      continue;
    }
    usable.push(t);
  }
  // Semua saldo diketahui kurang dari panjang teks: tetap coba token dengan saldo terbesar,
  // biar API yang memutuskan (hitungan karakter bisa beda antar model).
  if (usable.length === 0) {
    const saldoKurang = skipped.filter((s) => s.reason === 'saldo_kurang');
    if (saldoKurang.length) {
      saldoKurang.sort((a, b) => b.token.quota.remaining - a.token.quota.remaining);
      usable.push(saldoKurang[0].token);
    }
  }
  return { candidates: usable, skipped };
}

function classifyError(status, detailText) {
  const d = (detailText || '').toLowerCase();
  if (status === 401 || d.includes('invalid_api_key') || d.includes('unauthorized')) return { type: 'invalid', rotatable: true };
  if (status === 402 || d.includes('quota_exceeded') || d.includes('exceeded your character') || d.includes('character limit') || d.includes('insufficient_credit')) return { type: 'exhausted', rotatable: true };
  if (d.includes('max_characters_per_request') || d.includes('max request characters')) return { type: 'too_long', rotatable: true };
  if (status === 429 || d.includes('too_many_requests') || d.includes('rate_limit')) return { type: 'rate_limited', rotatable: true };
  if (status === 403) return { type: 'forbidden', rotatable: true };
  if (status >= 500) return { type: 'server_error', rotatable: true };
  return { type: 'client_error', rotatable: false };
}

function detailOf(body) {
  if (!body) return '';
  if (typeof body.detail === 'string') return body.detail;
  if (Array.isArray(body.detail)) return body.detail.map((x) => x.msg || JSON.stringify(x)).join('; ');
  if (body.detail && typeof body.detail === 'object') return body.detail.message || JSON.stringify(body.detail);
  return body.message || JSON.stringify(body);
}

// ---------------------------------------------------------------- app
const app = express();
app.set('trust proxy', process.env.VERCEL ? true : 'loopback');
// Dashboard ini same-origin (Vite proxy / build statis). CORS hanya untuk
// origin lokal saat development — bukan terbuka untuk semua situs.
app.use(cors((req, callback) => {
  const origin = req.headers.origin;
  let ok = !origin;
  if (origin) {
    try {
      const u = new URL(origin);
      ok = ['localhost', '127.0.0.1', '::1'].includes(u.hostname) || u.host === req.headers.host;
    } catch { ok = false; }
  }
  callback(null, { credentials: true, origin: ok });
}));
app.use(express.json({ limit: '5mb' }));
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

// Semua /api wajib login, kecuali login/me/health (health tanpa sesi hanya
// menjawab ok, tanpa membocorkan jumlah token).
const PUBLIC_API = new Set(['POST /auth/login', 'GET /auth/me', 'GET /health']);
app.use('/api', async (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    await ensureStoreFresh(req.path);
  } catch (e) {
    console.error('Gagal memuat store:', e);
    return res.status(503).json({ error: 'Penyimpanan server sedang tidak bisa diakses. Coba lagi sebentar.', message: 'Penyimpanan tidak bisa diakses.' });
  }
  if (PUBLIC_API.has(`${req.method} ${req.path}`)) return next();
  if (getSession(req)) return next();
  return res.status(401).json({ error: 'Belum login. Masuk dulu untuk memakai dashboard.', message: 'Belum login.', code: 'unauthorized' });
});

// --- auth routes
app.get('/api/auth/me', (req, res) => {
  const authed = Boolean(getSession(req));
  res.json({ authenticated: authed, passwordIsDefault: authed ? Boolean(store.auth.passwordIsDefault) : false });
});

app.post('/api/auth/login', async (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const attempt = store.loginAttempts[ip] || { fails: 0, lockedUntil: 0 };
  if (attempt.lockedUntil > Date.now()) {
    const detik = Math.ceil((attempt.lockedUntil - Date.now()) / 1000);
    return res.status(429).json({ error: `Terlalu banyak percobaan gagal. Coba lagi dalam ${detik} detik.`, message: 'Terlalu banyak percobaan gagal.' });
  }
  const password = String(req.body?.password ?? '');
  if (!password || !verifyPassword(password, store.auth.passwordHash)) {
    attempt.fails += 1;
    if (attempt.fails >= 5) {
      attempt.lockedUntil = Date.now() + 60_000;
      attempt.fails = 0;
      addLog('warn', 'Login gagal 5x berturut-turut — dikunci 60 detik');
    }
    store.loginAttempts[ip] = attempt;
    await save().catch(() => { /* pencatatan gagal login tidak boleh memblokir respons */ });
    await new Promise((r) => setTimeout(r, 400)); // perlambat brute-force
    return res.status(401).json({ error: 'Password salah.', message: 'Password salah.' });
  }
  delete store.loginAttempts[ip];
  createSession(req, res);
  addLog('info', 'Login dashboard berhasil');
  await save();
  res.json({ ok: true, passwordIsDefault: Boolean(store.auth.passwordIsDefault) });
});

app.post('/api/auth/logout', async (req, res) => {
  clearSession(req, res);
  await save().catch(() => { /* cookie sudah dibersihkan di sisi browser */ });
  res.json({ ok: true });
});

app.post('/api/auth/change-password', async (req, res) => {
  const currentPassword = String(req.body?.currentPassword ?? '');
  const newPassword = String(req.body?.newPassword ?? '');
  if (!verifyPassword(currentPassword, store.auth.passwordHash)) {
    return res.status(401).json({ error: 'Password saat ini salah.', message: 'Password saat ini salah.' });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'Password baru minimal 6 karakter.', message: 'Password baru minimal 6 karakter.' });
  }
  if (newPassword === currentPassword) {
    return res.status(400).json({ error: 'Password baru harus berbeda dari password saat ini.', message: 'Password baru harus berbeda.' });
  }
  store.auth = {
    passwordHash: hashPassword(newPassword),
    passwordIsDefault: newPassword === DEFAULT_PASSWORD,
    changedAt: Date.now(),
  };
  store.sessions = {}; // semua sesi lama gugur, sesi ini dibuat ulang
  createSession(req, res);
  addLog('warn', 'Password login dashboard diganti dari Pengaturan');
  await save();
  res.json({ ok: true, passwordIsDefault: store.auth.passwordIsDefault });
});

app.get('/api/health', (req, res) => {
  if (!getSession(req)) return res.json({ ok: true });
  res.json({ ok: true, tokens: store.tokens.length, baseUrl: BASE_URL });
});

app.get('/api/logs', (_req, res) => res.json({ logs: store.logs }));

app.get('/api/settings', (_req, res) => res.json({ settings: store.settings }));

app.put('/api/settings', async (req, res) => {
  const { strategy, activeTokenId } = req.body || {};
  if (strategy && ['sequential', 'round_robin', 'most_remaining'].includes(strategy)) store.settings.strategy = strategy;
  if (activeTokenId !== undefined) store.settings.activeTokenId = activeTokenId;
  addLog('info', `Strategi rotasi diubah ke "${store.settings.strategy}"`);
  await save();
  res.json({ settings: store.settings });
});

// --- tokens CRUD
app.get('/api/tokens', (_req, res) => res.json({ tokens: store.tokens.map(publicToken) }));

app.post('/api/tokens/bulk', async (req, res) => {
  const keys = parseKeys(req.body?.text ?? (Array.isArray(req.body?.keys) ? req.body.keys.join('\n') : ''));
  if (!keys.length) return res.status(400).json({ error: 'Tidak ada API key terbaca. Paste minimal satu key.', message: 'Tidak ada API key terbaca.' });

  const existing = new Set(store.tokens.map((t) => t.key));
  let duplicates = 0;
  const fresh = [];
  for (const key of keys) {
    if (existing.has(key)) { duplicates++; continue; }
    existing.add(key);
    fresh.push(key);
  }

  const results = [];
  for (const key of fresh) {
    const t = {
      id: uid(),
      key,
      label: '',
      enabled: true,
      status: 'unknown',
      quota: null,
      lastCheckedAt: null,
      lastUsedAt: null,
      cooldownUntil: null,
      stats: { requests: 0, chars: 0 },
      createdAt: Date.now(),
    };
    const r = await refreshQuota(t);
    store.tokens.push(t);
    if (!store.settings.activeTokenId && t.status === 'active') store.settings.activeTokenId = t.id;
    results.push({ id: t.id, masked: maskKey(key), status: t.status, ok: r.ok, reason: r.reason || null });
  }
  const invalid = results.filter((r) => r.status === 'invalid').length;
  addLog('info', `Bulk add: ${results.length} token baru (${results.length - invalid} valid, ${invalid} invalid), ${duplicates} duplikat dilewati`);
  await save();
  res.json({
    added: results.length,
    valid: results.length - invalid,
    invalid,
    duplicates,
    results,
    tokens: store.tokens.map(publicToken),
  });
});

app.post('/api/tokens', async (req, res) => {
  const { key, label } = req.body || {};
  if (!key || key.length < 8) return res.status(400).json({ error: 'API key terlalu pendek / kosong.', message: 'API key tidak valid.' });
  if (store.tokens.some((t) => t.key === key)) return res.status(409).json({ error: 'Token sudah ada di pool.', message: 'Token sudah ada di pool.' });
  const t = { id: uid(), key, label: label || '', enabled: true, status: 'unknown', quota: null, lastCheckedAt: null, lastUsedAt: null, cooldownUntil: null, stats: { requests: 0, chars: 0 }, createdAt: Date.now() };
  const r = await refreshQuota(t);
  store.tokens.push(t);
  if (!store.settings.activeTokenId && t.status === 'active') store.settings.activeTokenId = t.id;
  addLog(r.ok ? 'success' : 'warn', `Token ${maskKey(key)} ditambahkan (${t.status})`);
  await save();
  res.json({ token: publicToken(t) });
});

app.patch('/api/tokens/:id', async (req, res) => {
  const t = store.tokens.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Token tidak ditemukan.', message: 'Token tidak ditemukan.' });
  if (typeof req.body?.enabled === 'boolean') t.enabled = req.body.enabled;
  if (typeof req.body?.label === 'string') t.label = req.body.label.trim();
  if (req.body?.reactivate === true && t.status !== 'active') { t.status = 'unknown'; t.cooldownUntil = null; }
  await save();
  res.json({ token: publicToken(t) });
});

app.delete('/api/tokens/:id', async (req, res) => {
  const i = store.tokens.findIndex((x) => x.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: 'Token tidak ditemukan.', message: 'Token tidak ditemukan.' });
  const [removed] = store.tokens.splice(i, 1);
  if (store.settings.activeTokenId === removed.id) store.settings.activeTokenId = store.tokens.find((t) => t.enabled !== false)?.id || null;
  addLog('warn', `Token ${maskKey(removed.key)} dihapus dari pool`);
  await save();
  res.json({ ok: true });
});

app.post('/api/tokens/reorder', async (req, res) => {
  const ids = req.body?.ids;
  if (!Array.isArray(ids)) return res.status(400).json({ error: 'Format urutan tidak valid.', message: 'Format urutan tidak valid.' });
  const byId = new Map(store.tokens.map((t) => [t.id, t]));
  const reordered = ids.map((id) => byId.get(id)).filter(Boolean);
  for (const t of store.tokens) if (!reordered.includes(t)) reordered.push(t);
  store.tokens = reordered;
  await save();
  res.json({ tokens: store.tokens.map(publicToken) });
});

app.post('/api/tokens/:id/test', async (req, res) => {
  const t = store.tokens.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Token tidak ditemukan.', message: 'Token tidak ditemukan.' });
  // token yang terkunci exhausted/invalid boleh dites ulang secara manual
  t.cooldownUntil = null;
  const r = await refreshQuota(t);
  addLog(r.ok ? 'success' : 'warn', `Test token ${maskKey(t.key)}: ${t.status}${t.quota ? ` (sisa ${t.quota.remaining.toLocaleString('id-ID')} char)` : ''}`);
  await save();
  res.json({ token: publicToken(t), ok: r.ok });
});

app.post('/api/tokens/refresh-all', async (_req, res) => {
  for (const t of store.tokens) {
    t.cooldownUntil = null;
    await refreshQuota(t);
  }
  addLog('info', `Refresh kuota ${store.tokens.length} token selesai`);
  await save();
  res.json({ tokens: store.tokens.map(publicToken) });
});

app.get('/api/tokens/export', (_req, res) => {
  res.json({
    exportedAt: new Date().toISOString(),
    tokens: store.tokens.map((t) => ({ key: t.key, label: t.label, masked: maskKey(t.key) })),
  });
});

// --- voices & models (dengan rotasi ringan bila token aktif bermasalah)
const cache = new Map();
async function fetchWithRotation(pathname, acceptJson = true) {
  const { candidates, skipped } = pickCandidates(0);
  const attempts = [];
  const toTry = candidates.length ? candidates : orderedCandidates(store.settings.strategy);
  if (!toTry.length) {
    const err = new Error('Belum ada token aktif. Tambahkan API key ElevenLabs dulu di panel Token Pool.');
    err.status = 503; err.attempts = attempts; throw err;
  }
  for (const t of toTry) {
    const res = await elFetch(pathname, t.key, acceptJson ? {} : { headers: { Accept: '*/*' } });
    if (res.ok) return { res, token: t, attempts };
    const body = await res.json().catch(() => ({}));
    const detail = detailOf(body);
    const c = classifyError(res.status, detail);
    attempts.push({ tokenId: t.id, masked: maskKey(t.key), status: res.status, type: c.type, message: detail });
    if (c.type === 'invalid') t.status = 'invalid';
    if (c.type === 'exhausted') t.status = 'exhausted';
    if (c.type === 'rate_limited') { t.status = 'rate_limited'; t.cooldownUntil = Date.now() + 60_000; }
    addLog('warn', `Token ${maskKey(t.key)} gagal ${res.status} (${c.type}) → ${c.rotatable ? 'coba token berikutnya' : 'berhenti'}`);
    if (!c.rotatable) break;
  }
  await save().catch(() => { /* status token tetap tercatat di memori instance ini */ });
  const last = attempts[attempts.length - 1];
  const err = new Error(last ? `Semua token gagal. Terakhir: ${last.message || 'HTTP ' + last.status}` : 'Semua token gagal.');
  err.status = last?.status === 401 ? 401 : 502;
  err.attempts = attempts;
  throw err;
}

app.get('/api/voices', async (_req, res) => {
  const cacheKey = 'voices';
  const hit = cache.get(cacheKey);
  if (hit && hit.expires > Date.now()) return res.json({ voices: hit.data, cached: true, fromToken: hit.from });
  try {
    const { res: upstreamRes, token } = await fetchWithRotation('/v1/voices');
    const body = await upstreamRes.json().catch(() => ({}));
    const voices = body.voices || [];
    cache.set(cacheKey, { data: voices, expires: Date.now() + 60_000, from: maskKey(token.key) });
    res.json({ voices, cached: false, fromToken: maskKey(token.key) });
  } catch (e) {
    res.status(e.status || 502).json({ error: e.message, message: e.message, attempts: e.attempts || [] });
  }
});

app.get('/api/models', async (_req, res) => {
  const cacheKey = 'models';
  const hit = cache.get(cacheKey);
  if (hit && hit.expires > Date.now()) return res.json({ models: hit.data, cached: true });
  try {
    const { res: upstreamRes } = await fetchWithRotation('/v1/models');
    const body = await upstreamRes.json().catch(() => ({}));
    // API bisa menjawab array polos [...] atau { models: [...] } tergantung versi — tangani dua-duanya
    const list = Array.isArray(body) ? body : (body.models || []);
    const models = list.filter((m) => m.can_do_text_to_speech !== false);
    cache.set(cacheKey, { data: models, expires: Date.now() + 300_000, from: cacheKey });
    res.json({ models, cached: false });
  } catch (e) {
    res.status(e.status || 502).json({ error: e.message, message: e.message, attempts: e.attempts || [] });
  }
});

// --- TTS dengan auto-rotate
app.post('/api/tts', async (req, res) => {
  const {
    voiceId, text, modelId, languageCode, outputFormat,
    voiceSettings, useCustomSettings, seed, applyTextNormalization,
  } = req.body || {};

  if (!voiceId) return res.status(400).json({ error: 'Pilih suara (voice) dulu.', message: 'Pilih suara (voice) dulu.' });
  if (!text || !String(text).trim()) return res.status(400).json({ error: 'Teks kosong. Isi teks yang mau dibacakan.', message: 'Teks kosong.' });

  const textLen = String(text).length;
  const { candidates, skipped } = pickCandidates(textLen);
  const attempts = skipped.map((s) => ({
    tokenId: s.token.id,
    masked: maskKey(s.token.key),
    status: 0,
    type: s.reason === 'saldo_kurang' ? 'saldo_kurang' : s.reason,
    message: s.reason === 'saldo_kurang'
      ? `Saldo ${s.token.quota?.remaining?.toLocaleString('id-ID')} char < ${textLen} char yang diminta, dilewati`
      : s.reason === 'exhausted' ? 'Kredit habis (dilewati)' : 'Cooldown rate-limit (dilewati)',
  }));

  if (!candidates.length && !attempts.some((a) => a.type === 'saldo_kurang')) {
    addLog('error', 'Generate gagal: tidak ada token yang bisa dipakai');
    await save().catch(() => {});
    return res.status(402).json({
      error: 'Semua token di pool tidak bisa dipakai (habis / tidak aktif / cooldown). Tambah token baru atau refresh kuota.',
      message: 'Semua token habis atau tidak aktif.',
      attempts,
    });
  }

  const payload = {
    text: String(text),
    model_id: modelId || 'eleven_multilingual_v2',
  };
  // language_code tidak didukung multilingual_v2 (bahasa terdeteksi otomatis dari teks)
  if (languageCode && languageCode !== 'auto' && payload.model_id !== 'eleven_multilingual_v2') {
    payload.language_code = languageCode;
  }
  if (useCustomSettings && voiceSettings) {
    payload.voice_settings = {
      stability: clampNum(voiceSettings.stability, 0, 1, 0.5),
      similarity_boost: clampNum(voiceSettings.similarityBoost ?? voiceSettings.similarity_boost, 0, 1, 0.75),
      style: clampNum(voiceSettings.style, 0, 1, 0),
      use_speaker_boost: voiceSettings.speakerBoost ?? voiceSettings.use_speaker_boost ?? true,
      speed: clampNum(voiceSettings.speed, 0.5, 2, 1),
    };
  }
  if (seed !== undefined && seed !== null && seed !== '') {
    const s = Number(seed);
    if (Number.isFinite(s)) payload.seed = Math.floor(Math.abs(s)) % 4294967296;
  }
  if (applyTextNormalization && ['auto', 'on', 'off'].includes(applyTextNormalization)) {
    payload.apply_text_normalization = applyTextNormalization;
  }

  const fmt = outputFormat || 'mp3_44100_128';
  const qs = new URLSearchParams({ output_format: fmt });

  for (const t of candidates) {
    let upstream;
    try {
      upstream = await elFetch(`/v1/text-to-speech/${encodeURIComponent(voiceId)}?${qs}`, t.key, {
        method: 'POST',
        body: JSON.stringify(payload),
        headers: { Accept: '*/*' },
      });
    } catch (e) {
      attempts.push({ tokenId: t.id, masked: maskKey(t.key), status: 0, type: 'network', message: e.message });
      addLog('warn', `Token ${maskKey(t.key)}: error jaringan (${e.message}) → token berikutnya`);
      continue;
    }

    if (upstream.ok) {
      const t0 = Date.now();
      const buf = Buffer.from(await upstream.arrayBuffer());
      t.stats = t.stats || { requests: 0, chars: 0 };
      t.stats.requests += 1;
      t.stats.chars += textLen;
      t.lastUsedAt = Date.now();
      if (t.quota) t.quota = { ...t.quota, remaining: Math.max(0, (t.quota.remaining ?? 0) - textLen), used: (t.quota.used ?? 0) + textLen };
      if (t.status !== 'active') t.status = 'active';

      if (store.settings.strategy === 'round_robin') {
        const pool = store.tokens.filter((x) => x.enabled !== false && x.status !== 'invalid');
        const i = pool.findIndex((x) => x.id === t.id);
        store.settings.activeTokenId = pool[(i + 1) % pool.length]?.id || t.id;
      } else if (store.settings.strategy === 'sequential') {
        store.settings.activeTokenId = t.id;
      }
      const rotated = attempts.length > 0;
      addLog('success', `TTS sukses via token ${maskKey(t.key)} — ${textLen} char, model ${payload.model_id}${payload.language_code ? `, bahasa ${payload.language_code}` : ''}${rotated ? ' (setelah rotasi)' : ''}`);
      await save().catch(() => { /* audio sudah jadi; jangan gagalkan respons gara-gara statistik */ });
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'audio/mpeg');
      res.setHeader('X-Token-Id', t.id);
      res.setHeader('X-Token-Masked', encodeURIComponent(maskKey(t.key)));
      res.setHeader('X-Attempts', encodeURIComponent(JSON.stringify(attempts)));
      res.setHeader('X-Request-Id', upstream.headers.get('request-id') || '');
      res.setHeader('X-Used-Chars', String(textLen));
      return res.send(buf);
    }

    const body = await upstream.json().catch(() => ({}));
    const detail = detailOf(body);
    const c = classifyError(upstream.status, detail);
    attempts.push({ tokenId: t.id, masked: maskKey(t.key), status: upstream.status, type: c.type, message: detail });

    if (c.type === 'invalid') t.status = 'invalid';
    else if (c.type === 'exhausted') { t.status = 'exhausted'; if (t.quota) t.quota.remaining = 0; }
    else if (c.type === 'rate_limited') { t.status = 'rate_limited'; t.cooldownUntil = Date.now() + 60_000; }
    addLog('warn', `Token ${maskKey(t.key)} gagal HTTP ${upstream.status} (${c.type}): ${detail.slice(0, 140)}${c.rotatable ? ' → ganti token' : ''}`);
    await save().catch(() => {});

    if (!c.rotatable) {
      return res.status(upstream.status).json({
        error: detail || `ElevenLabs menolak request (HTTP ${upstream.status}). Cek voice/model/format.`,
        message: detail || 'Request ditolak ElevenLabs.',
        attempts,
      });
    }
    // rotatable -> lanjut token berikutnya (auto-switch)
  }

  const usableAttempts = attempts.filter((a) => a.status !== 0);
  const lastType = usableAttempts[usableAttempts.length - 1]?.type;
  const status = lastType === 'exhausted' ? 402 : 502;
  const msg = lastType === 'exhausted'
    ? 'Kredit semua token di pool sudah habis untuk teks ini. Tambahkan token baru (bulk add) atau perkecil teks (mode batch akan otomatis membagi).'
    : 'Semua token gagal dipakai. Coba refresh kuota token, atau cek koneksi & API key.';
  addLog('error', `Generate gagal total setelah ${attempts.length} percobaan: ${msg}`);
  await save().catch(() => {});
  return res.status(status).json({ error: msg, message: msg, attempts });
});

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

// --- serve frontend (production build)
if (fs.existsSync(CLIENT_DIST)) {
  app.use(express.static(CLIENT_DIST));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(CLIENT_DIST, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res.type('html').send(`<h1>elevenlabs-hub</h1><p>Frontend belum di-build. Jalankan <code>npm run dev</code> untuk mode pengembangan, atau <code>npm run build</code> lalu <code>npm start</code>.</p>`);
  });
}

// Jangan sampai satu request yang error menjatuhkan seluruh server
process.on('unhandledRejection', (err) => {
  console.error('[unhandledRejection]', err);
  addLog('error', 'Error internal server (sudah diamankan): ' + (err?.message || err));
});
app.use((err, _req, res, next) => {
  console.error('[express error]', err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Terjadi kesalahan internal server.', message: err?.message || 'Internal server error' });
});

if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`\n  🎙️  ElevenLabs Hub server  →  http://localhost:${PORT}`);
    console.log(`  Token di pool: ${store.tokens.length} | Strategi: ${store.settings.strategy}\n`);
  });
}

export default app;

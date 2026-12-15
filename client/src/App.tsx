import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines, AudioWaveform, BarChart3, Coins, History as HistoryIcon, KeyRound,
  Loader2, LogOut, RefreshCw, Settings as SettingsIcon, ShieldAlert,
  TerminalSquare, Trash2,
} from 'lucide-react';
import type { HistoryEntry, LogEntry, PoolToken, Settings } from './types';
import { computeCurrentTokenId, formatNumber } from './constants';
import * as api from './api';
import { deleteAudio } from './idb';

// Code-split per halaman: bundle awal hanya shell + halaman pertama,
// halaman lain dimuat saat pertama dibuka (lalu tetap ter-mount).
const TokenPool = lazy(() => import('./components/TokenPool'));
const Generator = lazy(() => import('./components/Generator'));
const History = lazy(() => import('./components/History'));
const Login = lazy(() => import('./components/Login'));
const SettingsPage = lazy(() => import('./components/SettingsPage'));

const HISTORY_KEY = 'elhub-history-v1';
const MAX_HISTORY = 200;

type PageId = 'generate' | 'tokens' | 'history' | 'activity' | 'settings';
type AuthPhase = 'checking' | 'login' | 'app';
type LogFilter = 'all' | LogEntry['level'];

const PAGES: { id: PageId; label: string; short: string; desc: string; icon: typeof AudioLines }[] = [
  { id: 'generate', label: 'Generate TTS', short: 'Generate', desc: 'Tulis teks, pilih suara & tuning, hasilkan audio.', icon: AudioLines },
  { id: 'tokens', label: 'Token Pool', short: 'Token', desc: 'API key ElevenLabs, kuota, dan strategi auto-rotate.', icon: KeyRound },
  { id: 'history', label: 'Riwayat', short: 'Riwayat', desc: 'Hasil generate tersimpan di browser ini.', icon: HistoryIcon },
  { id: 'activity', label: 'Aktivitas', short: 'Log', desc: 'Log rotasi token dan aktivitas dashboard.', icon: TerminalSquare },
  { id: 'settings', label: 'Pengaturan', short: 'Atur', desc: 'Password login, sesi, dan info server.', icon: SettingsIcon },
];

function pageFromHash(): PageId {
  const raw = window.location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  return (PAGES.some((p) => p.id === raw) ? raw : 'generate') as PageId;
}

function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function logId(): string {
  return Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
}

export default function App() {
  const [authPhase, setAuthPhase] = useState<AuthPhase>('checking');
  const [passwordIsDefault, setPasswordIsDefault] = useState(false);
  const [page, setPage] = useState<PageId>(() => pageFromHash());
  const [tokens, setTokens] = useState<PoolToken[]>([]);
  const [settings, setSettings] = useState<Settings>({ strategy: 'sequential', activeTokenId: null });
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logFilter, setLogFilter] = useState<LogFilter>('all');
  const [loading, setLoading] = useState(true);
  const [serverOnline, setServerOnline] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [visited, setVisited] = useState<Set<PageId>>(() => new Set([pageFromHash()]));
  const loadedRef = useRef(false);

  const pushLog = useCallback((level: LogEntry['level'], msg: string) => {
    setLogs((prev) => [{ id: logId(), ts: Date.now(), level, msg }, ...prev].slice(0, 150));
  }, []);

  const refreshTokens = useCallback(async () => {
    const fresh = await api.getTokens();
    setTokens(fresh);
    return fresh;
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const boot = await api.getBootstrap();
      const t = boot.tokens;
      setTokens(t);
      setSettings(boot.settings);
      setPasswordIsDefault(boot.passwordIsDefault);
      setServerOnline(true);
      if (boot.logs.length) setLogs(boot.logs.slice(0, 60));
      if (t.length && !loadedRef.current) pushLog('info', `${t.length} token dimuat dari pool`);
      loadedRef.current = true;
    } catch {
      setServerOnline(false);
      pushLog('error', 'Tidak bisa terhubung ke server backend. Jalankan lewat `npm run dev` dari folder elevenlabs-hub (frontend :5173 akan proxy /api ke backend :3001).');
    } finally {
      setLoading(false);
    }
  }, [pushLog]);

  // cek sesi login dulu — data hanya dimuat setelah terautentikasi
  useEffect(() => {
    (async () => {
      try {
        const me = await api.getAuthMe();
        if (me.authenticated) {
          setPasswordIsDefault(me.passwordIsDefault);
          setAuthPhase('app');
          await loadData();
        } else {
          setAuthPhase('login');
          setLoading(false);
        }
      } catch {
        setServerOnline(false);
        setAuthPhase('login');
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // sesi kedaluwarsa di tengah jalan -> kembali ke halaman login
  useEffect(() => {
    const onUnauthorized = () => {
      setAuthPhase('login');
      setTokens([]);
      setLogs([]);
      loadedRef.current = false;
    };
    window.addEventListener('elhub-unauthorized', onUnauthorized);
    return () => window.removeEventListener('elhub-unauthorized', onUnauthorized);
  }, []);

  // hash routing: #/generate, #/tokens, … (tombol back browser tetap jalan)
  useEffect(() => {
    const onHash = () => setPage(pageFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    document.title = authPhase === 'login'
      ? 'Masuk — ElevenLabs Hub'
      : `${PAGES.find((p) => p.id === page)?.label ?? 'ElevenLabs Hub'} — ElevenLabs Hub`;
  }, [page, authPhase]);

  useEffect(() => {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, MAX_HISTORY))); } catch { /* storage penuh — abaikan */ }
  }, [history]);

  const navigate = useCallback((id: PageId) => {
    setVisited((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
    if (pageFromHash() === id) setPage(id);
    else window.location.hash = `/${id}`;
  }, []);

  useEffect(() => {
    setVisited((prev) => (prev.has(page) ? prev : new Set(prev).add(page)));
  }, [page]);

  async function handleLoginSuccess(isDefault: boolean) {
    setPasswordIsDefault(isDefault);
    setAuthPhase('app');
    await loadData();
  }

  async function handleLogout() {
    try { await api.logout(); } catch { /* sesi lokal tetap dibersihkan */ }
    setAuthPhase('login');
    setTokens([]);
    setLogs([]);
    setPasswordIsDefault(false);
    loadedRef.current = false;
  }

  const handleGenerated = useCallback((entry: HistoryEntry) => {
    setHistory((prev) => [entry, ...prev].slice(0, MAX_HISTORY));
  }, []);

  const handleTokensRefresh = useCallback(async () => {
    try { await refreshTokens(); } catch { /* token list mungkin stale; abaikan */ }
  }, [refreshTokens]);

  async function handleManualRefresh() {
    setRefreshing(true);
    try {
      await refreshTokens();
      setServerOnline(true);
      pushLog('success', 'Daftar token diperbarui dari server');
    } catch {
      setServerOnline(false);
      pushLog('error', 'Gagal refresh: server backend tidak merespons');
    } finally { setRefreshing(false); }
  }

  const stats = useMemo(() => {
    const enabled = tokens.filter((t) => t.enabled);
    const active = enabled.filter((t) => t.status === 'active');
    const remaining = enabled.reduce((s, t) => s + (t.quota?.remaining ?? 0), 0);
    const usedPool = enabled.reduce((s, t) => s + (t.quota?.used ?? 0), 0);
    const knownQuota = enabled.some((t) => t.quota);
    const sessionChars = history.reduce((s, e) => s + e.chars, 0);
    return { active: active.length, total: tokens.length, remaining, usedPool, knownQuota, sessionChars };
  }, [tokens, history]);

  const currentToken = useMemo(
    () => tokens.find((t) => t.id === computeCurrentTokenId(tokens, settings)),
    [tokens, settings],
  );

  const visibleLogs = useMemo(
    () => (logFilter === 'all' ? logs : logs.filter((l) => l.level === logFilter)),
    [logs, logFilter],
  );

  if (authPhase === 'checking') {
    return (
      <div className="login-shell">
        <div className="empty-state"><Loader2 size={30} className="spin" /> Memeriksa sesi…</div>
      </div>
    );
  }

  if (authPhase === 'login') {
    return (
      <Suspense fallback={<div className="login-shell"><div className="empty-state"><Loader2 size={30} className="spin" /> Memuat…</div></div>}>
        <Login onSuccess={handleLoginSuccess} />
      </Suspense>
    );
  }

  const activePage = PAGES.find((p) => p.id === page) ?? PAGES[0];

  return (
    <div className="layout">
      {/* ---------- sidebar (desktop) ---------- */}
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="logo-mark"><AudioWaveform size={23} /></div>
          <div>
            <div className="logo-title">ElevenLabs Hub</div>
            <div className="logo-sub">Token Pool · Auto-Rotate</div>
          </div>
        </div>

        <nav className="side-nav" aria-label="Navigasi utama">
          {PAGES.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`side-nav-item${page === p.id ? ' active' : ''}`}
              onClick={() => navigate(p.id)}
              aria-current={page === p.id ? 'page' : undefined}
            >
              <p.icon size={19} />
              <span>{p.label}</span>
              {p.id === 'tokens' && stats.total > 0 && <span className="nav-badge">{stats.active}/{stats.total}</span>}
              {p.id === 'history' && history.length > 0 && <span className="nav-badge">{history.length}</span>}
              {p.id === 'settings' && passwordIsDefault && <span className="nav-dot" title="Password masih default" />}
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="pool-summary">
            <div className="pool-summary-row">
              <span className={`dot ${serverOnline ? 'green' : 'red'}`} />
              {serverOnline ? 'Server terhubung' : 'Server offline'}
            </div>
            <div className="pool-summary-row muted">
              <Coins size={14} />
              {stats.knownQuota ? `${formatNumber(stats.remaining)} char tersisa` : 'Kuota pool belum diketahui'}
            </div>
            {currentToken && (
              <div className="pool-summary-row muted">
                <KeyRound size={14} />
                Berikutnya <strong className="mono">{currentToken.masked}</strong>
              </div>
            )}
          </div>
          <button type="button" className="btn block" onClick={handleLogout}>
            <LogOut size={15} /> Keluar
          </button>
        </div>
      </aside>

      {/* ---------- konten ---------- */}
      <div className="content">
        <header className="page-head">
          <div className="page-head-brand">
            <div className="logo-mark sm"><AudioWaveform size={19} /></div>
            <div>
              <h1 className="page-title">{activePage.label}</h1>
              <p className="page-desc">{activePage.desc}</p>
            </div>
          </div>
          <div className="page-head-actions">
            <span className="pill">
              <span className={`dot ${serverOnline ? 'green' : 'red'}`} />
              {serverOnline ? 'Terhubung' : 'Offline'}
            </span>
            <button type="button" className="btn sm" onClick={handleManualRefresh} disabled={refreshing}>
              {refreshing ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Refresh
            </button>
            <button type="button" className="btn sm icon only-mobile" onClick={handleLogout} aria-label="Keluar">
              <LogOut size={15} />
            </button>
          </div>
        </header>

        <main className="page-main">
          {passwordIsDefault && page !== 'settings' && (
            <div className="alert warn banner" role="alert">
              <ShieldAlert size={16} />
              <span>
                Password login masih <strong>default</strong>.{' '}
                <button type="button" className="link-btn" onClick={() => navigate('settings')}>
                  Ganti di Pengaturan
                </button>{' '}
                sebelum dashboard ini dibuka dari jaringan lain.
              </span>
            </div>
          )}

          {!serverOnline && !loading && (
            <div className="alert error banner">
              <ShieldAlert size={17} />
              <span>
                Backend tidak terhubung. Jalankan dari folder proyek: <span className="mono">npm run install:all</span> lalu{' '}
                <span className="mono">npm run dev</span>, lalu buka <span className="mono">http://localhost:5173</span>.
              </span>
            </div>
          )}

          {loading ? (
            <div className="empty-state"><Loader2 size={30} className="spin" /> Memuat token pool…</div>
          ) : (
            <>
              {/* Halaman dimuat saat pertama dibuka, lalu tetap ter-mount
                  (disembunyikan) supaya isi form tidak hilang saat pindah. */}
              <Suspense fallback={<div className="empty-state"><Loader2 size={30} className="spin" /> Memuat halaman…</div>}>
              {visited.has('generate') && (
              <div hidden={page !== 'generate'}>
                {tokens.length === 0 && (
                  <div className="alert info banner">
                    <KeyRound size={16} />
                    <span>
                      Pool masih kosong — generate butuh minimal satu API key.{' '}
                      <button type="button" className="link-btn" onClick={() => navigate('tokens')}>
                        Tambah token di Token Pool
                      </button>
                    </span>
                  </div>
                )}
                <Generator
                  tokens={tokens}
                  onGenerated={handleGenerated}
                  onTokensRefresh={handleTokensRefresh}
                  pushLog={pushLog}
                />
              </div>

              )}
              {visited.has('tokens') && (
              <div hidden={page !== 'tokens'}>
                <div className="stats-row">
                  <div className="stat-card">
                    <div className="stat-label"><Coins size={13} /> Sisa Kredit Pool</div>
                    <div className="stat-value">{stats.knownQuota ? formatNumber(stats.remaining) : '—'}</div>
                    <div className="stat-sub">total karakter dari semua token aktif</div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label"><KeyRound size={13} /> Token Aktif</div>
                    <div className="stat-value">{stats.active}<span className="dim stat-value-sub"> / {stats.total}</span></div>
                    <div className="stat-sub">siap dipakai untuk generate</div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label"><BarChart3 size={13} /> Terpakai di Pool</div>
                    <div className="stat-value">{stats.knownQuota ? formatNumber(stats.usedPool) : '—'}</div>
                    <div className="stat-sub">karakter terpakai menurut ElevenLabs</div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label"><HistoryIcon size={13} /> Generate Sesi Ini</div>
                    <div className="stat-value">{history.length}</div>
                    <div className="stat-sub">{formatNumber(stats.sessionChars)} karakter dalam {history.length} hasil</div>
                  </div>
                </div>
                <TokenPool
                  tokens={tokens}
                  settings={settings}
                  onTokensChange={setTokens}
                  onSettingsChange={setSettings}
                  pushLog={pushLog}
                />
              </div>

              )}
              {visited.has('history') && (
              <div hidden={page !== 'history'}>
                <History
                  entries={history}
                  onClear={() => { setHistory([]); pushLog('warn', 'Riwayat metadata dibersihkan'); }}
                  onDelete={(id) => {
                    setHistory((prev) => prev.filter((e) => e.id !== id));
                    deleteAudio(id);
                  }}
                />
              </div>

              )}
              {visited.has('activity') && (
              <div hidden={page !== 'activity'}>
                <section className="card" aria-labelledby="activity-title">
                  <div className="card-head">
                    <div>
                      <div className="card-title" id="activity-title"><TerminalSquare size={18} /> Log Rotasi &amp; Aktivitas</div>
                      <div className="card-desc">Setiap generate, rotasi token, login, dan perubahan tercatat di sini.</div>
                    </div>
                    <div className="card-head-right">
                      <button type="button" className="btn sm danger" onClick={() => setLogs([])} disabled={!logs.length}>
                        <Trash2 size={14} /> Bersihkan
                      </button>
                    </div>
                  </div>
                  <div className="preset-row" role="group" aria-label="Filter log">
                    {([
                      ['all', 'Semua'], ['info', 'Info'], ['success', 'Sukses'], ['warn', 'Peringatan'], ['error', 'Error'],
                    ] as [LogFilter, string][]).map(([value, label]) => (
                      <button
                        key={value} type="button"
                        className={`preset-btn${logFilter === value ? ' active' : ''}`}
                        onClick={() => setLogFilter(value)}
                        aria-pressed={logFilter === value}
                      >
                        {label}
                        {value !== 'all' && ` (${logs.filter((l) => l.level === value).length})`}
                      </button>
                    ))}
                  </div>
                  {visibleLogs.length === 0 ? (
                    <div className="empty-state">
                      <TerminalSquare size={32} />
                      <div>{logs.length ? 'Tidak ada log pada filter ini.' : 'Belum ada aktivitas. Generate suara atau tambah token untuk mulai.'}</div>
                    </div>
                  ) : (
                    <div className="log-list tall">
                      {visibleLogs.slice(0, 80).map((l) => (
                        <div key={l.id} className="log-item">
                          <span className="log-time mono">{new Date(l.ts).toLocaleTimeString('id-ID', { hour12: false })}</span>
                          <span className={`log-msg ${l.level}`}>{l.msg}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              )}
              {visited.has('settings') && (
              <div hidden={page !== 'settings'}>
                <SettingsPage
                  passwordIsDefault={passwordIsDefault}
                  onPasswordChanged={() => setPasswordIsDefault(false)}
                  onLogout={handleLogout}
                  serverOnline={serverOnline}
                  tokenCount={tokens.length}
                  settings={settings}
                  pushLog={pushLog}
                />
              </div>
              )}
              </Suspense>
            </>
          )}

          <footer className="app-footer">
            ElevenLabs Hub — API key tersimpan aman di server dan dilindungi password login.
            Selalu patuhi ketentuan layanan &amp; batas pemakaian akun ElevenLabs kamu.
          </footer>
        </main>
      </div>

      {/* ---------- bottom nav (mobile) ---------- */}
      <nav className="bottom-nav" aria-label="Navigasi utama">
        {PAGES.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`bottom-nav-item${page === p.id ? ' active' : ''}`}
            onClick={() => navigate(p.id)}
            aria-current={page === p.id ? 'page' : undefined}
          >
            <span className="bottom-nav-icon">
              <p.icon size={21} />
              {p.id === 'settings' && passwordIsDefault && <span className="nav-dot corner" />}
            </span>
            <span>{p.short}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

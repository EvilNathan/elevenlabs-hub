import { useEffect, useState } from 'react';
import {
  AlertTriangle, Ban, CheckCircle2, Copy, Eye, EyeOff, KeyRound, Loader2, LogOut,
  Plus, RefreshCw, Server, ShieldCheck, TerminalSquare, Trash2, Workflow,
} from 'lucide-react';
import type { ApiToken, LogEntry, Settings } from '../types';
import * as api from '../api';

type PushLog = (level: LogEntry['level'], msg: string) => void;

const STRATEGY_LABEL: Record<Settings['strategy'], string> = {
  sequential: 'Sequential — pakai satu token sampai habis, baru ganti',
  round_robin: 'Round-robin — ganti token di setiap request sukses',
  most_remaining: 'Paling banyak sisa — mulai dari kredit terbesar',
};

export default function SettingsPage({
  passwordIsDefault,
  onPasswordChanged,
  onLogout,
  serverOnline,
  tokenCount,
  settings,
  pushLog,
}: {
  passwordIsDefault: boolean;
  onPasswordChanged: () => void;
  onLogout: () => void;
  serverOnline: boolean;
  tokenCount: number;
  settings: Settings;
  pushLog: PushLog;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [apiTokens, setApiTokens] = useState<ApiToken[]>([]);
  const [apiTokensLoading, setApiTokensLoading] = useState(true);
  const [newTokenName, setNewTokenName] = useState('');
  const [tokenBusy, setTokenBusy] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showTokens, setShowTokens] = useState<Set<string>>(new Set());

  useEffect(() => {
    let alive = true;
    api.getApiTokens()
      .then((list) => { if (alive) setApiTokens(list); })
      .catch(() => { /* daftar token gagal dimuat; bagian lain tetap jalan */ })
      .finally(() => { if (alive) setApiTokensLoading(false); });
    return () => { alive = false; };
  }, []);

  async function copyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((v) => (v === id ? null : v)), 2000);
  }

  async function tokenAction(id: string, fn: () => Promise<unknown>, logMsg: string) {
    setTokenBusy(id);
    try {
      await fn();
      setApiTokens(await api.getApiTokens());
      pushLog('info', logMsg);
    } catch (err) {
      pushLog('error', err instanceof Error ? err.message : 'Aksi token sistem gagal.');
    } finally {
      setTokenBusy(null);
    }
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const firstActiveToken = apiTokens.find((t) => !t.revokedAt);

  const mismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;
  const tooShort = newPassword.length > 0 && newPassword.length < 6;
  const canSubmit = currentPassword && newPassword.length >= 6 && newPassword === confirmPassword && !busy;

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSuccess('Password berhasil diganti. Semua sesi login lain sudah dikeluarkan — sesi di browser ini tetap aktif.');
      pushLog('warn', 'Password login dashboard diganti dari Pengaturan');
      onPasswordChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengganti password.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-stack">
      {/* ---------- keamanan ---------- */}
      <section className="card" aria-labelledby="settings-security">
        <div className="card-head">
          <div>
            <div className="card-title" id="settings-security"><ShieldCheck size={18} /> Keamanan — Password Login</div>
            <div className="card-desc">Password ini melindungi seluruh dashboard, termasuk token pool dan export API key.</div>
          </div>
          <div className="card-head-right">
            {passwordIsDefault
              ? <span className="chip warn"><AlertTriangle size={12} /> Masih password default</span>
              : <span className="chip ok"><CheckCircle2 size={12} /> Password sudah diganti</span>}
          </div>
        </div>

        {passwordIsDefault && (
          <div className="alert warn" style={{ marginTop: 0, marginBottom: 16 }}>
            <AlertTriangle size={16} />
            <span>
              Kamu masih memakai <strong>password default</strong>. Ganti sekarang juga — apalagi kalau dashboard
              ini akan dibuka lewat tunnel / jaringan lain.
            </span>
          </div>
        )}

        <form onSubmit={handleChangePassword} noValidate>
          <div className="form-grid-2">
            <div className="field">
              <label className="field-label" htmlFor="pw-current">Password saat ini</label>
              <input
                id="pw-current" className="inp" type={show ? 'text' : 'password'}
                value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)}
                autoComplete="current-password" placeholder="Password yang sekarang" required
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="pw-new">Password baru</label>
              <input
                id="pw-new" className="inp" type={show ? 'text' : 'password'}
                value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password" placeholder="Minimal 6 karakter" required
                aria-invalid={tooShort || undefined}
              />
              {tooShort && <div className="field-hint" style={{ color: 'var(--amber)' }}>Minimal 6 karakter.</div>}
            </div>
            <div className="field">
              <label className="field-label" htmlFor="pw-confirm">Ulangi password baru</label>
              <input
                id="pw-confirm" className="inp" type={show ? 'text' : 'password'}
                value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password" placeholder="Ketik ulang password baru" required
                aria-invalid={mismatch || undefined}
              />
              {mismatch && <div className="field-hint" style={{ color: 'var(--amber)' }}>Password baru dan ulangannya belum sama.</div>}
            </div>
            <div className="field settings-pw-actions">
              <button type="button" className="btn" onClick={() => setShow((v) => !v)} aria-pressed={show}>
                {show ? <EyeOff size={15} /> : <Eye size={15} />} {show ? 'Sembunyikan' : 'Tampilkan'} password
              </button>
              <button type="submit" className="btn primary" disabled={!canSubmit}>
                {busy ? <Loader2 size={15} className="spin" /> : <KeyRound size={15} />}
                {busy ? 'Menyimpan…' : 'Ganti Password'}
              </button>
            </div>
          </div>

          {error && <div className="alert error" role="alert"><AlertTriangle size={16} /><span>{error}</span></div>}
          {success && <div className="alert ok" role="status"><CheckCircle2 size={16} /><span>{success}</span></div>}
        </form>

        <div className="field-hint mt-14">
          Password tersimpan di server sebagai hash scrypt (bukan teks polos) di <span className="mono">data/tokens.json</span>.
          Lupa password? Hentikan server, hapus bagian <span className="mono">auth</span> dari file itu, lalu jalankan lagi —
          password kembali ke default awal.
        </div>
      </section>

      {/* ---------- token sistem /v1 ---------- */}
      <section className="card" aria-labelledby="settings-api-tokens">
        <div className="card-head">
          <div>
            <div className="card-title" id="settings-api-tokens"><TerminalSquare size={18} /> Token Sistem — Endpoint /v1</div>
            <div className="card-desc">
              Token untuk memanggil API proyek ini sendiri (TTS + semua endpoint ElevenLabs lewat token pool).
              Token <strong>Default</strong> dibuat otomatis saat pertama deploy dan bisa dicopy kapan pun dari sini.
            </div>
          </div>
        </div>

        {apiTokensLoading ? (
          <div className="empty-state small"><Loader2 size={18} className="spin" /> Memuat token sistem…</div>
        ) : apiTokens.length === 0 ? (
          <div className="empty-state small">Belum ada token sistem. Buat satu di bawah ini.</div>
        ) : (
          <div className="api-token-list">
            {apiTokens.map((t) => (
              <div key={t.id} className={`api-token-row${t.revokedAt ? ' revoked' : ''}`}>
                <div className="grow">
                  <div className="flex-row" style={{ gap: 8 }}>
                    <strong>{t.name}</strong>
                    {t.revokedAt
                      ? <span className="chip warn">di-revoke</span>
                      : <span className="chip ok">aktif</span>}
                    <span className="small dim">{t.requests} request{t.lastUsedAt ? ` · terakhir ${new Date(t.lastUsedAt).toLocaleString('id-ID')}` : ''}</span>
                  </div>
                  <div className="mono api-token-value">
                    {showTokens.has(t.id) ? t.token : t.masked}
                  </div>
                </div>
                <div className="api-token-actions">
                  <button type="button" className="btn sm" onClick={() => copyText(t.id, t.token)} disabled={Boolean(t.revokedAt)}>
                    <Copy size={14} /> {copiedId === t.id ? 'Tercopy!' : 'Copy'}
                  </button>
                  <button
                    type="button" className="btn sm"
                    onClick={() => setShowTokens((prev) => {
                      const next = new Set(prev);
                      if (next.has(t.id)) next.delete(t.id); else next.add(t.id);
                      return next;
                    })}
                  >
                    {showTokens.has(t.id) ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                  {t.revokedAt ? (
                    <button type="button" className="btn sm" disabled={tokenBusy === t.id}
                      onClick={() => tokenAction(t.id, () => api.activateApiToken(t.id), `Token sistem "${t.name}" diaktifkan lagi`)}>
                      Aktifkan
                    </button>
                  ) : (
                    <button type="button" className="btn sm danger" disabled={tokenBusy === t.id}
                      onClick={() => tokenAction(t.id, () => api.revokeApiToken(t.id), `Token sistem "${t.name}" di-revoke`)}>
                      <Ban size={14} /> Revoke
                    </button>
                  )}
                  <button type="button" className="btn sm" disabled={tokenBusy === t.id} title="Generate ulang nilai token (yang lama langsung tidak berlaku)"
                    onClick={() => {
                      if (window.confirm(`Generate ulang token "${t.name}"? Nilai lama langsung tidak bisa dipakai.`)) {
                        tokenAction(t.id, () => api.regenerateApiToken(t.id), `Token sistem "${t.name}" digenerate ulang`);
                      }
                    }}>
                    <RefreshCw size={14} />
                  </button>
                  <button type="button" className="btn sm danger" disabled={tokenBusy === t.id} title="Hapus token"
                    onClick={() => {
                      if (window.confirm(`Hapus token "${t.name}" permanen?`)) {
                        tokenAction(t.id, () => api.deleteApiToken(t.id), `Token sistem "${t.name}" dihapus`);
                      }
                    }}>
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <form
          className="flex-row mt-14"
          onSubmit={(e) => {
            e.preventDefault();
            const name = newTokenName.trim() || 'Token API';
            tokenAction('new', () => api.createApiToken(name), `Token sistem "${name}" dibuat`)
              .then(() => setNewTokenName(''));
          }}
        >
          <input
            className="inp grow" placeholder="Nama token baru, misal: Bot Telegram"
            value={newTokenName} onChange={(e) => setNewTokenName(e.target.value)} maxLength={60}
          />
          <button type="submit" className="btn primary" disabled={tokenBusy === 'new'}>
            {tokenBusy === 'new' ? <Loader2 size={15} className="spin" /> : <Plus size={15} />} Buat Token
          </button>
        </form>

        <div className="field-hint mt-14">
          Siapa pun yang punya token ini bisa memakai kredit ElevenLabs di pool — jangan dibagikan.
          Kalau bocor, langsung <strong>Revoke</strong> atau generate ulang.
        </div>

        <div className="code-block mt-14">
          <div className="flex-row" style={{ justifyContent: 'space-between' }}>
            <span className="small dim">Contoh generate TTS dari mana saja:</span>
            <button
              type="button" className="btn sm"
              onClick={() => copyText('curl', `curl -X POST ${origin}/v1/text-to-speech/<voiceId> \\\n  -H "Authorization: Bearer ${firstActiveToken?.token || '<token-sistem>'}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"text":"Halo dunia","model_id":"eleven_multilingual_v2"}' \\\n  --output hasil.mp3`)}
            >
              <Copy size={14} /> {copiedId === 'curl' ? 'Tercopy!' : 'Copy curl'}
            </button>
          </div>
          <pre className="mono">{[
            `curl -X POST ${origin}/v1/text-to-speech/<voiceId> \\`,
            '  -H "Authorization: Bearer <token-sistem>" \\',
            '  -H "Content-Type: application/json" \\',
            `  -d '{"text":"Halo dunia","model_id":"eleven_multilingual_v2"}' \\`,
            '  --output hasil.mp3',
          ].join('\n')}</pre>
          <div className="small dim">
            Semua endpoint ElevenLabs bisa dipanggil dengan pola yang sama: ganti path-nya saja, misal
            <span className="mono"> GET /v1/voices</span>, <span className="mono">POST /v1/speech-to-text</span>,
            <span className="mono"> POST /v1/voices/add</span> (cloning), <span className="mono">GET /v1/history</span>,
            <span className="mono"> GET /v2/voices</span> — semuanya diteruskan ke ElevenLabs memakai token pool
            dengan auto-rotate. Info pool: <span className="mono">GET /v1/pool</span>.
          </div>
        </div>
      </section>

      {/* ---------- sesi & server ---------- */}
      <section className="card" aria-labelledby="settings-session">
        <div className="card-head">
          <div>
            <div className="card-title" id="settings-session"><Server size={18} /> Sesi &amp; Server</div>
            <div className="card-desc">Status koneksi dan ringkasan konfigurasi yang sedang aktif.</div>
          </div>
        </div>
        <dl className="info-list">
          <div>
            <dt>Status server</dt>
            <dd><span className={`dot ${serverOnline ? 'green' : 'red'}`} /> {serverOnline ? 'Terhubung' : 'Offline'}</dd>
          </div>
          <div>
            <dt>Sesi login</dt>
            <dd>Aktif di browser ini · berlaku 7 hari</dd>
          </div>
          <div>
            <dt>Token di pool</dt>
            <dd>{tokenCount} token</dd>
          </div>
          <div>
            <dt>Strategi auto-rotate</dt>
            <dd>{STRATEGY_LABEL[settings.strategy]}</dd>
          </div>
          <div>
            <dt>Penyimpanan data</dt>
            <dd>Server (Vercel Blob privat saat deploy, file lokal saat development)</dd>
          </div>
        </dl>
        <div className="flex-row mt-14">
          <button type="button" className="btn danger" onClick={onLogout}>
            <LogOut size={15} /> Keluar (Logout)
          </button>
          <span className="small dim">Setelah keluar, dashboard hanya bisa dibuka lagi dengan password login.</span>
        </div>
      </section>

      {/* ---------- cara auto-rotate ---------- */}
      <section className="card" aria-labelledby="settings-rotate">
        <div className="card-head">
          <div>
            <div className="card-title" id="settings-rotate"><Workflow size={18} /> Cara Auto-Rotate Bekerja</div>
            <div className="card-desc">Kenapa generate tidak berhenti saat satu token kehabisan kredit.</div>
          </div>
        </div>
        <ol className="steps-list">
          <li>Setiap generate dimulai dari token sesuai strategi yang kamu pilih di halaman Token Pool.</li>
          <li>Token yang saldonya diketahui kurang dari panjang teks <strong>dilewati di depan</strong> — tidak buang-buang request.</li>
          <li>Kalau API menjawab <span className="mono">402/quota habis</span>, <span className="mono">401 invalid</span>, atau <span className="mono">429 rate limit</span>, token itu ditandai dan request <strong>otomatis diteruskan</strong> ke token berikutnya.</li>
          <li>Error validasi (teks kosong, voice/model salah) tidak memicu rotasi — langsung ditampilkan apa adanya.</li>
          <li>Teks panjang? Pakai mode <strong>Batch</strong> di halaman Generate — tiap potongan bisa memakai token berbeda.</li>
        </ol>
      </section>
    </div>
  );
}

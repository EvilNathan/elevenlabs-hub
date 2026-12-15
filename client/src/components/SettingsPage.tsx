import { useState } from 'react';
import {
  AlertTriangle, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, LogOut,
  Server, ShieldCheck, Workflow,
} from 'lucide-react';
import type { LogEntry, Settings } from '../types';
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
            <dd className="mono">data/tokens.json</dd>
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

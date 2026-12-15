import { useState } from 'react';
import { AudioWaveform, Eye, EyeOff, KeyRound, Loader2, Lock, ShieldAlert } from 'lucide-react';
import * as api from '../api';

export default function Login({
  onSuccess,
}: {
  onSuccess: (passwordIsDefault: boolean) => void;
}) {
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.login(password);
      onSuccess(res.passwordIsDefault);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login gagal. Coba lagi.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-shell">
      <div className="login-card" role="main">
        <div className="login-brand">
          <div className="logo-mark lg"><AudioWaveform size={28} /></div>
          <div>
            <div className="login-title">ElevenLabs Hub</div>
            <div className="logo-sub">TTS Dashboard · Token Pool · Auto-Rotate</div>
          </div>
        </div>

        <h1 className="login-heading"><Lock size={18} /> Masuk ke dashboard</h1>
        <p className="login-desc">
          Dashboard ini dilindungi password karena berisi API key ElevenLabs.
          Masukkan password login untuk melanjutkan.
        </p>

        <form onSubmit={handleSubmit} noValidate>
          <label className="field-label" htmlFor="login-password">Password</label>
          <div className="password-wrap">
            <KeyRound size={16} className="password-icon" aria-hidden />
            <input
              id="login-password"
              className="inp password-input"
              type={show ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password login"
              autoComplete="current-password"
              autoFocus
              required
            />
            <button
              type="button"
              className="password-toggle"
              onClick={() => setShow((v) => !v)}
              aria-label={show ? 'Sembunyikan password' : 'Tampilkan password'}
              aria-pressed={show}
            >
              {show ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>

          {error && (
            <div className="alert error" role="alert">
              <ShieldAlert size={16} />
              <span>{error}</span>
            </div>
          )}

          <button type="submit" className="btn primary block login-submit" disabled={busy || !password}>
            {busy ? <Loader2 size={18} className="spin" /> : <Lock size={17} />}
            {busy ? 'Memeriksa…' : 'Masuk'}
          </button>
        </form>

        <p className="login-foot">
          Sesi login berlaku 7 hari di browser ini. Password bisa diganti kapan pun
          dari halaman <strong>Pengaturan</strong> setelah masuk.
        </p>
      </div>
    </div>
  );
}

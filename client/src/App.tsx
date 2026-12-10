import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AudioWaveform, Coins, KeyRound, BarChart3, History as HistoryIcon,
  RefreshCw, Loader2, TerminalSquare, ShieldAlert, Workflow,
} from 'lucide-react';
import type { HistoryEntry, LogEntry, PoolToken, Settings } from './types';
import { formatNumber } from './constants';
import * as api from './api';
import { deleteAudio } from './idb';
import TokenPool, { computeCurrentTokenId } from './components/TokenPool';
import Generator from './components/Generator';
import History from './components/History';

const HISTORY_KEY = 'elhub-history-v1';
const MAX_HISTORY = 200;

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
  const [tokens, setTokens] = useState<PoolToken[]>([]);
  const [settings, setSettings] = useState<Settings>({ strategy: 'sequential', activeTokenId: null });
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [serverOnline, setServerOnline] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const pushLog = useCallback((level: LogEntry['level'], msg: string) => {
    setLogs((prev) => [{ id: logId(), ts: Date.now(), level, msg }, ...prev].slice(0, 150));
  }, []);

  const refreshTokens = useCallback(async () => {
    const fresh = await api.getTokens();
    setTokens(fresh);
    return fresh;
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [t, s, serverLogs] = await Promise.all([api.getTokens(), api.getSettings(), api.getServerLogs()]);
        setTokens(t);
        setSettings(s);
        setServerOnline(true);
        if (serverLogs.length) setLogs(serverLogs.slice(0, 60));
        if (t.length) pushLog('info', `${t.length} token dimuat dari pool`);
      } catch {
        setServerOnline(false);
        pushLog('error', 'Tidak bisa terhubung ke server backend. Jalankan lewat `npm run dev` dari folder elevenlabs-hub (frontend :5173 akan proxy /api ke backend :3001).');
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, MAX_HISTORY))); } catch { /* storage penuh — abaikan */ }
  }, [history]);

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
      pushLog('success', 'Daftar token diperbarui dari server');
    } catch {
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

  return (
    <div>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="logo-mark"><AudioWaveform size={23} /></div>
          <div>
            <div className="logo-title">ElevenLabs Hub</div>
            <div className="logo-sub">TTS Dashboard · Token Pool · Auto-Rotate</div>
          </div>
          <div className="topbar-right">
            <span className="pill">
              <span className={`dot ${serverOnline ? 'green' : 'red'}`} />
              {serverOnline ? 'Server terhubung' : 'Server offline'}
            </span>
            {currentToken && (
              <span className="pill" title="Token yang akan dipakai generate berikutnya">
                Aktif berikutnya: <strong className="mono">{currentToken.masked}</strong>
              </span>
            )}
            <button className="btn sm" onClick={handleManualRefresh} disabled={refreshing}>
              {refreshing ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Refresh
            </button>
          </div>
        </div>
      </header>

      <main className="app-shell">
        <div className="stats-row">
          <div className="stat-card">
            <div className="stat-label"><Coins size={13} /> Sisa Kredit Pool</div>
            <div className="stat-value">{stats.knownQuota ? formatNumber(stats.remaining) : '—'}</div>
            <div className="stat-sub">total karakter dari semua token aktif</div>
          </div>
          <div className="stat-card">
            <div className="stat-label"><KeyRound size={13} /> Token Aktif</div>
            <div className="stat-value">{stats.active}<span className="dim" style={{ fontSize: 16 }}> / {stats.total}</span></div>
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

        {!serverOnline && !loading && (
          <div className="alert error" style={{ marginBottom: 18 }}>
            <ShieldAlert size={17} />
            <span>
              Backend tidak terhubung. Jalankan dari folder proyek: <span className="mono">npm install</span> lalu <span className="mono">npm run install:all</span> dan <span className="mono">npm run dev</span>,
              lalu buka <span className="mono">http://localhost:5173</span>. Jangan membuka file HTML langsung.
            </span>
          </div>
        )}

        {loading ? (
          <div className="empty-state"><Loader2 size={30} className="spin" /> Memuat token pool…</div>
        ) : (
          <div className="main-grid">
            <div className="col-stack">
              <Generator
                tokens={tokens}
                onGenerated={handleGenerated}
                onTokensRefresh={handleTokensRefresh}
                pushLog={pushLog}
              />
              <History
                entries={history}
                onClear={() => { setHistory([]); pushLog('warn', 'Riwayat metadata dibersihkan'); }}
                onDelete={(id) => {
                  setHistory((prev) => prev.filter((e) => e.id !== id));
                  deleteAudio(id);
                }}
              />
            </div>

            <div className="col-stack">
              <TokenPool
                tokens={tokens}
                settings={settings}
                onTokensChange={setTokens}
                onSettingsChange={setSettings}
                pushLog={pushLog}
              />

              <section className="card">
                <div className="card-head" style={{ marginBottom: 10 }}>
                  <div>
                    <div className="card-title" style={{ fontSize: 15 }}><Workflow size={16} color="var(--accent)" /> Cara Auto-Rotate</div>
                  </div>
                </div>
                <ol style={{ margin: 0, paddingLeft: 20, color: 'var(--text-2)', fontSize: 13.5, display: 'grid', gap: 7 }}>
                  <li>Setiap generate dimulai dari token sesuai strategi yang kamu pilih.</li>
                  <li>Token yang saldonya diketahui kurang dari panjang teks <strong style={{ color: 'var(--text)' }}>dilewati di depan</strong> — tidak buang-buang request.</li>
                  <li>Kalau API menjawab <span className="mono">402/quota habis</span>, <span className="mono">401 invalid</span>, atau <span className="mono">429 rate limit</span>, token itu ditandai dan request <strong style={{ color: 'var(--text)' }}>otomatis diteruskan</strong> ke token berikutnya. Kamu tidak perlu klik apa-apa.</li>
                  <li>Error validasi (teks kosong, voice/model salah) tidak memicu rotasi — langsung ditampilkan apa adanya.</li>
                  <li>Teks panjang? Pakai mode <strong style={{ color: 'var(--text)' }}>Batch</strong> — tiap potongan bisa memakai token berbeda.</li>
                </ol>
              </section>

              <section className="card">
                <div className="card-head" style={{ marginBottom: 10 }}>
                  <div className="card-title" style={{ fontSize: 15 }}><TerminalSquare size={16} color="var(--accent)" /> Log Rotasi &amp; Aktivitas</div>
                  <div className="card-head-right">
                    <button className="btn sm" onClick={() => setLogs([])}>Bersihkan</button>
                  </div>
                </div>
                {logs.length === 0 ? (
                  <div className="empty-state small">Belum ada aktivitas. Setiap generate, rotasi, dan perubahan token akan tercatat di sini.</div>
                ) : (
                  <div className="log-list">
                    {logs.map((l) => (
                      <div key={l.id} className="log-item">
                        <span className="log-time mono">{new Date(l.ts).toLocaleTimeString('id-ID', { hour12: false })}</span>
                        <span className={`log-msg ${l.level === 'success' || l.level === 'warn' || l.level === 'error' ? l.level : ''}`}>{l.msg}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        )}

        <footer className="small dim" style={{ marginTop: 28, textAlign: 'center' }}>
          ElevenLabs Hub — dashboard lokal untuk Text-to-Speech ElevenLabs. API key tersimpan di <span className="mono">data/tokens.json</span> di mesin ini saja. Selalu patuhi ketentuan layanan &amp; batas pemakaian akun ElevenLabs kamu.
        </footer>
      </main>
    </div>
  );
}

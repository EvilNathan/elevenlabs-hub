import { useMemo, useRef, useState } from 'react';
import {
  KeyRound, Plus, RefreshCw, Trash2, Loader2, Upload, Download, ChevronUp, ChevronDown,
  FlaskConical, Layers, AlertTriangle, CheckCircle2, FileUp,
} from 'lucide-react';
import type { PoolToken, Settings, Strategy, LogEntry } from '../types';
import { formatNumber, formatReset } from '../constants';
import { StatusBadge } from './ui';
import * as api from '../api';

type PushLog = (level: LogEntry['level'], msg: string) => void;

/** Hitung token yang "sedang aktif" mengikuti strategi server (untuk badge UI). */
export function computeCurrentTokenId(tokens: PoolToken[], settings: Settings): string | null {
  const pool = tokens.filter((t) => t.enabled && t.status !== 'invalid');
  if (!pool.length) return null;
  let ordered = pool;
  if (settings.strategy === 'most_remaining') {
    ordered = [...pool].sort((a, b) => (b.quota?.remaining ?? Number.MAX_SAFE_INTEGER) - (a.quota?.remaining ?? Number.MAX_SAFE_INTEGER));
  } else {
    const idx = pool.findIndex((t) => t.id === settings.activeTokenId);
    if (idx > 0) ordered = [...pool.slice(idx), ...pool.slice(0, idx)];
  }
  const usable = ordered.find((t) => t.status !== 'exhausted' && !(t.cooldownUntil && t.cooldownUntil > Date.now()));
  return (usable || ordered[0])?.id ?? null;
}

function parseKeyPreview(text: string): string[] {
  const parts = text.split(/[\s,;]+/).map((s) => s.trim()).filter((s) => s.length >= 8);
  return [...new Set(parts)];
}

export default function TokenPool({
  tokens, settings, onTokensChange, onSettingsChange, pushLog,
}: {
  tokens: PoolToken[];
  settings: Settings;
  onTokensChange: (t: PoolToken[]) => void;
  onSettingsChange: (s: Settings) => void;
  pushLog: PushLog;
}) {
  const [bulkText, setBulkText] = useState('');
  const [showBulk, setShowBulk] = useState(tokens.length === 0);
  const [adding, setAdding] = useState(false);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const previewKeys = useMemo(() => parseKeyPreview(bulkText), [bulkText]);
  const currentId = useMemo(() => computeCurrentTokenId(tokens, settings), [tokens, settings]);

  const totalRemaining = tokens.filter((t) => t.enabled).reduce((s, t) => s + (t.quota?.remaining ?? 0), 0);
  const activeCount = tokens.filter((t) => t.enabled && t.status === 'active').length;

  async function handleBulkAdd() {
    if (!previewKeys.length) return;
    setAdding(true); setError(null); setSummary(null);
    try {
      const res = await api.bulkAddTokens(bulkText);
      onTokensChange(res.tokens);
      const locked = res.results.filter((r) => !r.ok).map((r) => r.masked).join(', ');
      setSummary(`${res.added} token ditambahkan · ${res.valid} valid · ${res.invalid} invalid · ${res.duplicates} duplikat dilewati${locked ? ` · bermasalah: ${locked}` : ''}`);
      pushLog(res.invalid ? 'warn' : 'success', `Bulk add selesai: ${res.added} token (${res.valid} valid, ${res.invalid} invalid, ${res.duplicates} duplikat)`);
      setBulkText('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menambahkan token');
      pushLog('error', 'Bulk add gagal: ' + (e instanceof Error ? e.message : ''));
    } finally {
      setAdding(false);
    }
  }

  async function handleRefreshAll() {
    setRefreshingAll(true);
    try {
      const fresh = await api.refreshAllTokens();
      onTokensChange(fresh);
      pushLog('success', `Kuota ${fresh.length} token diperbarui`);
    } catch (e) {
      pushLog('error', 'Refresh kuota gagal: ' + (e instanceof Error ? e.message : ''));
    } finally { setRefreshingAll(false); }
  }

  async function handleTest(t: PoolToken) {
    setTestingId(t.id);
    try {
      const updated = await api.testToken(t.id);
      onTokensChange(tokens.map((x) => (x.id === t.id ? updated : x)));
      pushLog(updated.status === 'active' ? 'success' : 'warn', `Token ${t.masked}: ${updated.status}${updated.quota ? ` — sisa ${formatNumber(updated.quota.remaining)} char` : ''}`);
    } catch (e) {
      pushLog('error', `Test token ${t.masked} gagal: ` + (e instanceof Error ? e.message : ''));
    } finally { setTestingId(null); }
  }

  async function handleToggle(t: PoolToken) {
    try {
      const updated = await api.patchToken(t.id, { enabled: !t.enabled });
      onTokensChange(tokens.map((x) => (x.id === t.id ? updated : x)));
    } catch (e) { pushLog('error', 'Gagal mengubah token: ' + (e instanceof Error ? e.message : '')); }
  }

  async function handleDelete(t: PoolToken) {
    try {
      await api.deleteToken(t.id);
      onTokensChange(tokens.filter((x) => x.id !== t.id));
      setConfirmDeleteId(null);
      pushLog('warn', `Token ${t.masked} dihapus dari pool`);
    } catch (e) { pushLog('error', 'Gagal menghapus token: ' + (e instanceof Error ? e.message : '')); }
  }

  async function move(index: number, dir: -1 | 1) {
    const target = index + dir;
    if (target < 0 || target >= tokens.length) return;
    const ids = tokens.map((t) => t.id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    try {
      const fresh = await api.reorderTokens(ids);
      onTokensChange(fresh);
    } catch (e) { pushLog('error', 'Gagal mengurutkan token: ' + (e instanceof Error ? e.message : '')); }
  }

  async function handleStrategy(strategy: Strategy) {
    try {
      const s = await api.putSettings({ strategy });
      onSettingsChange(s);
      pushLog('info', `Strategi rotasi: ${strategyLabel(strategy)}`);
    } catch (e) { pushLog('error', 'Gagal mengubah strategi: ' + (e instanceof Error ? e.message : '')); }
  }

  async function handleExport() {
    if (!window.confirm('Export akan mengunduh SEMUA API key lengkap (tokens-backup.json). Simpan file ini di tempat aman — siapa pun yang punya file ini bisa memakai kredit akun ElevenLabs kamu.\n\nLanjutkan?')) return;
    try {
      const list = await api.exportTokens();
      const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), tokens: list.map((t) => ({ key: t.key, label: t.label })) }, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'elevenlabs-tokens-backup.json'; a.click();
      URL.revokeObjectURL(url);
      pushLog('warn', `Backup ${list.length} token diunduh (berisi API key lengkap)`);
    } catch (e) { pushLog('error', 'Export gagal: ' + (e instanceof Error ? e.message : '')); }
  }

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    file.text().then((text) => {
      // dukung file .txt (satu key per baris) maupun backup .json
      let keysText = text;
      if (file.name.endsWith('.json')) {
        try {
          const parsed = JSON.parse(text);
          const arr = parsed.tokens || parsed;
          if (Array.isArray(arr)) keysText = arr.map((x: any) => (typeof x === 'string' ? x : x.key)).filter(Boolean).join('\n');
        } catch { /* pakai teks mentah */ }
      }
      setBulkText((prev) => (prev ? prev + '\n' + keysText : keysText));
      setShowBulk(true);
      pushLog('info', `File ${file.name} dibaca — cek & klik "Tambah ke Pool"`);
    });
    e.target.value = '';
  }

  return (
    <section className="card" id="token-pool">
      <div className="card-head">
        <div>
          <div className="card-title"><KeyRound size={18} color="var(--accent)" /> Kelola Token</div>
          <div className="card-desc">
            {tokens.length === 0
              ? 'Tambahkan API key ElevenLabs. Bisa banyak sekaligus — habis di satu akun, otomatis pindah ke akun berikutnya.'
              : `${activeCount} aktif dari ${tokens.length} token · total sisa ${formatNumber(totalRemaining)} karakter`}
          </div>
        </div>
        <div className="card-head-right flex-row">
          <button className="btn sm" onClick={handleRefreshAll} disabled={refreshingAll || !tokens.length} title="Refresh kuota semua token">
            {refreshingAll ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Refresh
          </button>
          <button className="btn sm" onClick={() => setShowBulk((v) => !v)}>
            {showBulk ? <ChevronUp size={14} /> : <Plus size={14} />} Bulk Add
          </button>
        </div>
      </div>

      {showBulk && (
        <div className="group" style={{ marginBottom: 16 }}>
          <div className="group-head">
            <span className="group-num" aria-hidden>1</span>
            <div>
              <h2 className="group-title">Tambah Token</h2>
              <p className="group-desc">Paste banyak API key sekaligus atau import dari file — duplikat otomatis dilewati.</p>
            </div>
          </div>
          <label className="field-label" htmlFor="bulk-keys">Paste API key — satu per baris, atau pisahkan dengan koma</label>
          <textarea
            id="bulk-keys" className="ta mono" rows={5} spellCheck={false}
            placeholder={'sk_xxxxxxxxxxxxxxxxxxxxxxxxxxxx\nsk_yyyyyyyyyyyyyyyyyyyyyyyyyyyy\nsk_zzzzzzzzzzzzzzzzzzzzzzzzzzzz'}
            value={bulkText} onChange={(e) => setBulkText(e.target.value)}
            style={{ fontSize: 13 }}
          />
          <div className="text-meta">
            <span>{previewKeys.length ? `${previewKeys.length} key terbaca` : 'Belum ada key'}</span>
            <span className="dim">Duplikat otomatis dilewati. Tiap key divalidasi & kuotanya diambil dari ElevenLabs.</span>
          </div>
          <div className="flex-row mt-8">
            <button className="btn primary sm" onClick={handleBulkAdd} disabled={adding || !previewKeys.length}>
              {adding ? <Loader2 size={14} className="spin" /> : <Layers size={14} />}
              {adding ? 'Memvalidasi ke ElevenLabs…' : `Tambah ${previewKeys.length || ''} ke Pool & Validasi`}
            </button>
            <button className="btn sm" onClick={() => fileRef.current?.click()}><FileUp size={14} /> Import file .txt / .json</button>
            <input ref={fileRef} type="file" accept=".txt,.json,text/plain,application/json" hidden onChange={handleFile} />
            {tokens.length > 0 && (
              <button className="btn sm" onClick={handleExport}><Download size={14} /> Export backup</button>
            )}
          </div>
          {summary && (
            <div className="alert ok"><CheckCircle2 size={16} /><span>{summary}</span></div>
          )}
          {error && (
            <div className="alert error"><AlertTriangle size={16} /><span>{error}</span></div>
          )}
        </div>
      )}

      <div className="group" style={{ marginBottom: 16 }}>
        <div className="group-head">
          <span className="group-num" aria-hidden>2</span>
          <div>
            <h2 className="group-title">Strategi Auto-Rotate</h2>
            <p className="group-desc">Menentukan token mana yang dipakai lebih dulu dan kapan berpindah.</p>
          </div>
        </div>
      <div className="field">
        <label className="field-label" htmlFor="strategy">Strategi</label>
        <select id="strategy" className="sel" value={settings.strategy} onChange={(e) => handleStrategy(e.target.value as Strategy)}>
          <option value="sequential">Sequential — pakai satu token sampai habis, baru ganti</option>
          <option value="round_robin">Round-robin — ganti token di setiap request sukses</option>
          <option value="most_remaining">Paling banyak sisa — mulai dari kredit terbesar</option>
        </select>
        <div className="field-hint">
          {settings.strategy === 'sequential' && 'Token terpilih dipakai terus. Kalau kreditnya habis / kena 401 / 429, request diteruskan ke token berikutnya otomatis.'}
          {settings.strategy === 'round_robin' && 'Setiap generate sukses, token berikutnya dipakai untuk request selanjutnya. Beban tersebar rata.'}
          {settings.strategy === 'most_remaining' && 'Selalu mulai dari token dengan sisa karakter terbanyak (yang kuotanya belum diketahui dianggap segar).'}
        </div>
      </div>
      </div>

      <div className="group">
        <div className="group-head">
          <span className="group-num" aria-hidden>3</span>
          <div>
            <h2 className="group-title">Daftar Token{tokens.length ? ` (${tokens.length})` : ''}</h2>
            <p className="group-desc">Kuota, status, dan urutan prioritas setiap token di pool.</p>
          </div>
        </div>
      {tokens.length === 0 ? (
        <div className="empty-state">
          <KeyRound size={34} />
          <div>Pool masih kosong. Klik <strong>Bulk Add</strong>, paste API key kamu</div>
          <div className="small mt-8">Ambil key di elevenlabs.io → Profile / Settings → API Keys. Tanpa token, generate tidak bisa jalan.</div>
        </div>
      ) : (
        <div>
          {tokens.map((t, i) => {
            const pct = t.quota && t.quota.total > 0 ? Math.min(100, (t.quota.used / t.quota.total) * 100) : 0;
            const isCurrent = t.id === currentId && t.enabled;
            return (
              <div key={t.id} className={`token-row${t.enabled ? '' : ' disabled-row'}${isCurrent ? ' current' : ''}`}>
                <div className="token-top">
                  <span className="token-key mono">{t.masked}</span>
                  <input
                    className="token-label-input" defaultValue={t.label} placeholder="label…"
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v !== t.label) api.patchToken(t.id, { label: v }).then((u) => onTokensChange(tokens.map((x) => x.id === t.id ? u : x))).catch(() => {});
                    }}
                  />
                  <StatusBadge status={t.enabled ? t.status : 'unknown'} />
                  {!t.enabled && <span className="chip" style={{ fontSize: 11 }}>Nonaktif</span>}
                  {isCurrent && <span className="chip accent" style={{ fontSize: 11 }}>Dipakai sekarang</span>}
                  {t.quota?.tier && <span className="chip" style={{ fontSize: 11 }}>{t.quota.tier}</span>}
                  <div className="token-actions">
                    <button className="icon-btn" title="Naik urutan pool" onClick={() => move(i, -1)} disabled={i === 0}><ChevronUp size={15} /></button>
                    <button className="icon-btn" title="Turun urutan pool" onClick={() => move(i, 1)} disabled={i === tokens.length - 1}><ChevronDown size={15} /></button>
                    <button className="icon-btn" title="Test & refresh kuota token ini" onClick={() => handleTest(t)} disabled={testingId === t.id}>
                      {testingId === t.id ? <Loader2 size={15} className="spin" /> : <FlaskConical size={15} />}
                    </button>
                    {confirmDeleteId === t.id ? (
                      <button className="btn sm danger" onClick={() => handleDelete(t)} style={{ color: 'var(--red)', borderColor: 'var(--red)' }}>Hapus?</button>
                    ) : (
                      <button className="icon-btn danger" title="Hapus token" onClick={() => setConfirmDeleteId(t.id)}><Trash2 size={15} /></button>
                    )}
                  </div>
                </div>

                {t.quota && (
                  <>
                    <div className="quota-bar">
                      <div className={`quota-fill${pct > 90 ? ' low' : pct > 70 ? ' mid' : ''}`} style={{ width: `${pct}%` }} />
                    </div>
                    <div className="token-meta">
                      <span>Sisa <strong style={{ color: 'var(--text)' }}>{formatNumber(t.quota.remaining)}</strong> / {formatNumber(t.quota.total)} char</span>
                      <span>Terpakai {formatNumber(t.quota.used)} ({pct.toFixed(0)}%)</span>
                      {t.quota.nextReset && <span>Reset {formatReset(t.quota.nextReset)}</span>}
                    </div>
                  </>
                )}
                {!t.quota && (
                  <div className="token-meta"><span>Kuota belum diketahui — klik ikon test / Refresh untuk mengambil dari ElevenLabs.</span></div>
                )}
                <div className="token-meta" style={{ marginTop: 4 }}>
                  <span>{t.requests} request dari hub ini · {formatNumber(t.charsUsed)} char</span>
                  {t.quota?.email && <span className="mono">{t.quota.email}</span>}
                  <span style={{ marginLeft: 'auto' }} className="flex-row">
                    <span className="small dim">Aktif</span>
                    <span className={`switch${t.enabled ? ' on' : ''}`} role="switch" aria-checked={t.enabled} style={{ cursor: 'pointer' }} onClick={() => handleToggle(t)} />
                  </span>
                </div>
              </div>
            );
          })}
          <div className="field-hint" style={{ marginTop: 4 }}>
            Urutan di atas = urutan pool untuk strategi sequential &amp; round-robin. Token yang kreditnya habis ditandai otomatis dan dilewati pada generate berikutnya.
          </div>
        </div>
      )}

      </div>

      <div className="alert info" style={{ marginTop: 14 }}>
        <Upload size={16} />
        <span>
          API key tersimpan <strong>lokal di server ini</strong> (<span className="mono">data/tokens.json</span>), tidak dikirim ke browser,
          dan seluruh dashboard dilindungi <strong>password login</strong>. Tetap jangan bagikan password atau file backup token ke siapa pun.
        </span>
      </div>
    </section>
  );
}

function strategyLabel(s: Strategy): string {
  return s === 'sequential' ? 'Sequential (habis baru ganti)' : s === 'round_robin' ? 'Round-robin' : 'Sisa terbanyak';
}

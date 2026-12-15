import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines, Search, Play, Pause, RefreshCw, Loader2, Sparkles, Wand2, Dice5,
  AlertTriangle, CheckCircle2, Repeat, Square, Download, ChevronDown, ChevronUp,
  Globe2, SlidersHorizontal, Mic2, FileText,
} from 'lucide-react';
import type { Attempt, HistoryEntry, LogEntry, PoolToken, Voice, VoiceModel, VoiceSettings } from '../types';
import {
  DEMO_VOICES, FALLBACK_MODELS, MODEL_TAGS, OUTPUT_FORMATS, SAMPLE_TEXTS,
  STATIC_LANGUAGES, TUNING_PRESETS, extFromFormat, formatNumber,
} from '../constants';
import * as api from '../api';
import { putAudio } from '../idb';
import Player from './Player';
import { SliderField, Switch } from './ui';

type PushLog = (level: LogEntry['level'], msg: string) => void;
type Mode = 'single' | 'batch';
type ItemStatus = 'pending' | 'running' | 'done' | 'error';

interface BatchItem {
  id: string;
  text: string;
  status: ItemStatus;
  error?: string;
  audioUrl?: string;
  entryId?: string;
}

/** Bagi teks panjang jadi potongan <= limit karakter, utamakan berhenti di kalimat/paragraf. */
export function splitText(text: string, limit: number): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= limit) return [clean];

  // potong per kalimat dulu
  const sentences = clean.match(/[^.!?…\n]+[.!?…]*["')\]]*\s*|\n+/g) || [clean];
  const chunks: string[] = [];
  let current = '';

  const flush = () => { if (current.trim()) chunks.push(current.trim()); current = ''; };

  for (let piece of sentences) {
    piece = piece.trim();
    if (!piece) continue;
    // kalimat tunggal masih kepanjangan -> potong per kata, lalu per karakter
    while (piece.length > limit) {
      const slice = piece.slice(0, limit);
      const lastSpace = slice.lastIndexOf(' ');
      const cut = lastSpace > limit * 0.4 ? lastSpace : limit;
      if (current.trim()) flush();
      chunks.push(piece.slice(0, cut).trim());
      piece = piece.slice(cut).trim();
    }
    if ((current + ' ' + piece).trim().length <= limit) {
      current = (current + ' ' + piece).trim();
    } else {
      flush();
      current = piece;
    }
  }
  flush();
  return chunks.filter(Boolean);
}

function AttemptsList({ attempts }: { attempts: Attempt[] }) {
  if (!attempts.length) return null;
  return (
    <ul>
      {attempts.map((a, i) => (
        <li key={i} className="attempt-line">
          <span className="mono">{a.masked}</span> — {a.type}
          {a.status ? ` (HTTP ${a.status})` : ''}{a.message ? `: ${a.message.slice(0, 160)}` : ''}
        </li>
      ))}
    </ul>
  );
}

export default function Generator({
  tokens, onGenerated, onTokensRefresh, pushLog,
}: {
  tokens: PoolToken[];
  onGenerated: (entry: HistoryEntry) => void;
  onTokensRefresh: () => Promise<void>;
  pushLog: PushLog;
}) {
  const [mode, setMode] = useState<Mode>('single');

  // teks & pilihan
  const [text, setText] = useState('Halo, selamat datang di ElevenLabs Hub. Dashboard ini bisa membacakan teks apapun dengan suara AI yang natural. Kalau kredit satu token habis di tengah jalan, sistem akan otomatis pindah ke token berikutnya. Coba ganti model, bahasa, dan tuning-nya, lalu tekan Generate.');
  const [voiceSearch, setVoiceSearch] = useState('');
  const [voiceLimit, setVoiceLimit] = useState(60);
  const [voices, setVoices] = useState<Voice[]>(DEMO_VOICES);
  const [voicesSource, setVoicesSource] = useState<'api' | 'demo'>('demo');
  const [voicesLoading, setVoicesLoading] = useState(false);
  const [voiceTab, setVoiceTab] = useState<'account' | 'library'>('account');
  const [accessFilter, setAccessFilter] = useState<'all' | 'free' | 'subscribe'>('all');
  const [libraryVoices, setLibraryVoices] = useState<Voice[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [librarySearch, setLibrarySearch] = useState('');
  const [libraryLanguage, setLibraryLanguage] = useState('');
  const [libraryGender, setLibraryGender] = useState('');
  const [libraryAge, setLibraryAge] = useState('');
  const [libraryCategory, setLibraryCategory] = useState('');
  const [librarySort, setLibrarySort] = useState('trending');
  const [libraryPage, setLibraryPage] = useState(0);
  const [libraryPageSize, setLibraryPageSize] = useState(30);
  const [libraryHasMore, setLibraryHasMore] = useState(false);
  const [libraryTotal, setLibraryTotal] = useState<number | null>(null);
  const libraryReqRef = useRef(0);
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>(DEMO_VOICES[0].voice_id);

  const [models, setModels] = useState<VoiceModel[]>(FALLBACK_MODELS);
  const [modelId, setModelId] = useState('eleven_multilingual_v2');
  const [languageCode, setLanguageCode] = useState('auto');
  const [outputFormat, setOutputFormat] = useState('mp3_44100_128');
  const [normMode, setNormMode] = useState('auto');
  const [seed, setSeed] = useState('');

  // tuning
  const [useCustom, setUseCustom] = useState(true);
  const [showTuning, setShowTuning] = useState(true);
  const [tuning, setTuning] = useState<VoiceSettings>(TUNING_PRESETS[0].apply);
  const [activePreset, setActivePreset] = useState<string | null>(TUNING_PRESETS[0].name);

  // generate state
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<{ message: string; attempts: Attempt[] } | null>(null);
  const [lastResult, setLastResult] = useState<{ url: string; entry: HistoryEntry; fileName: string } | null>(null);
  const [batchItems, setBatchItems] = useState<BatchItem[]>([]);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgressNote, setBatchProgressNote] = useState('');
  const [chunkLimit, setChunkLimit] = useState(900);
  const cancelRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const previewRef = useRef<HTMLAudioElement | null>(null);
  const [previewPlayingId, setPreviewPlayingId] = useState<string | null>(null);

  const selectedVoice = voices.find((v) => v.voice_id === selectedVoiceId) || voices[0];
  const selectedModel = models.find((m) => m.model_id === modelId) || FALLBACK_MODELS[0];
  const hasPaidToken = tokens.some((t) => t.enabled && t.status !== 'invalid' && t.quota?.tier && t.quota.tier !== 'free');

  function voiceAccess(v: Voice): 'free' | 'subscribe' {
    if (v.access) return v.access;
    const category = (v.category || '').toLowerCase();
    if (['professional', 'famous', 'high_quality', 'library'].includes(category)) return 'subscribe';
    if (v.available_for_tiers?.length && !v.available_for_tiers.map((t) => t.toLowerCase()).includes('free')) return 'subscribe';
    return 'free';
  }
  function canUseNow(v: Voice) {
    return voiceAccess(v) === 'free' || hasPaidToken;
  }
  function matchesAccess(v: Voice) {
    if (accessFilter === 'all') return true;
    if (accessFilter === 'free') return canUseNow(v);
    return !canUseNow(v);
  }

  const filteredVoices = useMemo(() => {
    const q = voiceSearch.trim().toLowerCase();
    return voices
      .filter((v) => matchesAccess(v))
      .filter((v) => !q ||
        v.name.toLowerCase().includes(q) ||
        Object.values(v.labels || {}).join(' ').toLowerCase().includes(q) ||
        (v.category || '').toLowerCase().includes(q) ||
        voiceAccess(v).includes(q),
      )
      .sort((a, b) => Number(canUseNow(b)) - Number(canUseNow(a)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voices, voiceSearch, accessFilter, hasPaidToken]);

  const accountFreeCount = voices.filter((v) => canUseNow(v)).length;
  const accountSubscribeCount = voices.length - accountFreeCount;

  const languages = useMemo(() => {
    if (selectedModel?.languages && selectedModel.languages.length > 0) {
      return [
        { code: 'auto', label: 'Auto-deteksi dari teks' },
        ...selectedModel.languages.map((l) => ({ code: l.language_id, label: l.name })),
      ];
    }
    return STATIC_LANGUAGES;
  }, [selectedModel]);

  // reset bahasa kalau tidak didukung model terpilih (dari data API)
  useEffect(() => {
    if (selectedModel?.languages && selectedModel.languages.length > 0 && languageCode !== 'auto') {
      const ok = selectedModel.languages.some((l) => l.language_id === languageCode);
      if (!ok) setLanguageCode('auto');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelId]);

  const charCount = text.length;
  const approxSeconds = Math.max(1, Math.round(charCount / 14));

  const saldoInfo = useMemo(() => {
    const withQuota = tokens.filter((t) => t.enabled && t.quota && t.status !== 'invalid');
    const total = withQuota.reduce((s, t) => s + (t.quota?.remaining ?? 0), 0);
    const best = withQuota.reduce((m, t) => Math.max(m, t.quota?.remaining ?? 0), 0);
    return { total, best, known: withQuota.length > 0 };
  }, [tokens]);

  const hasActiveToken = tokens.some((t) => t.enabled && t.status !== 'invalid');

  async function loadVoicesAndModels() {
    setVoicesLoading(true);
    try {
      const catalog = await api.getCatalog();
      const accountIds = new Set(catalog.voices.map((v) => v.voice_id));
      const mergedVoices = [
        ...catalog.voices,
        ...(catalog.libraryVoices || []).filter((v) => !accountIds.has(v.voice_id)),
      ];
      if (mergedVoices.length) {
        setVoices(mergedVoices);
        setVoicesSource('api');
        if (!mergedVoices.some((x) => x.voice_id === selectedVoiceId)) setSelectedVoiceId(mergedVoices[0].voice_id);
        pushLog('success', `${catalog.voices.length} suara akun + ${(catalog.libraryVoices || []).length} suara library Indonesia dimuat`);
        if (catalog.libraryError) pushLog('warn', 'Voice Library Indonesia gagal dimuat: ' + catalog.libraryError);
      } else {
        setVoices(DEMO_VOICES);
        setVoicesSource('demo');
        if (catalog.voicesError) pushLog('warn', 'Gagal memuat daftar suara: ' + catalog.voicesError);
      }
      if (catalog.models.length) setModels(catalog.models);
    } catch (e) {
      setVoices(DEMO_VOICES);
      setVoicesSource('demo');
      pushLog('warn', 'Gagal memuat katalog suara: ' + (e instanceof Error ? e.message : ''));
    } finally {
      setVoicesLoading(false);
    }
  }

  useEffect(() => {
    if (hasActiveToken) loadVoicesAndModels();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasActiveToken]);

  useEffect(() => {
    if (voiceTab !== 'library' || !hasActiveToken) return;
    if (accessFilter === 'free' && !hasPaidToken) {
      setLibraryVoices([]);
      setLibraryHasMore(false);
      setLibraryTotal(0);
      setLibraryError(null);
      setLibraryLoading(false);
      return;
    }
    const reqId = ++libraryReqRef.current;
    const timer = window.setTimeout(async () => {
      setLibraryLoading(true);
      setLibraryError(null);
      try {
        const result = await api.searchVoiceLibrary({
          search: librarySearch.trim(),
          language: libraryLanguage,
          gender: libraryGender,
          age: libraryAge,
          category: libraryCategory,
          sort: librarySort,
          page: libraryPage,
          pageSize: libraryPageSize,
        });
        if (libraryReqRef.current !== reqId) return;
        setLibraryVoices(result.voices);
        setLibraryHasMore(result.hasMore);
        setLibraryTotal(result.totalCount);
      } catch (e) {
        if (libraryReqRef.current !== reqId) return;
        setLibraryVoices([]);
        setLibraryHasMore(false);
        setLibraryTotal(null);
        setLibraryError(e instanceof Error ? e.message : 'Gagal memuat Voice Library');
      } finally {
        if (libraryReqRef.current === reqId) setLibraryLoading(false);
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [voiceTab, hasActiveToken, hasPaidToken, accessFilter, librarySearch, libraryLanguage, libraryGender, libraryAge, libraryCategory, librarySort, libraryPage, libraryPageSize]);

  function selectVoice(voice: Voice) {
    setSelectedVoiceId(voice.voice_id);
    setVoices((prev) => (prev.some((v) => v.voice_id === voice.voice_id) ? prev : [voice, ...prev]));
    if (voice.labels?.language && voice.labels.language !== 'en') setLanguageCode(voice.labels.language);
  }

  function accessBadge(v: Voice) {
    if (voiceAccess(v) === 'free') return <span className="access-badge free">FREE</span>;
    if (hasPaidToken) return <span className="access-badge paid">BISA DIPAKAI</span>;
    return <span className="access-badge subscribe">SUBSCRIBE</span>;
  }

  function renderVoiceRow(v: Voice) {
    const labels = v.labels || {};
    const meta = [labels.language, labels.accent, labels.gender, labels.age, labels.use_case].filter(Boolean).join(' · ');
    const category = v.library_category || v.category;
    return (
      <div key={v.voice_id} className={`voice-row${v.voice_id === selectedVoiceId ? ' selected' : ''}`} role="option" aria-selected={v.voice_id === selectedVoiceId}>
        <button type="button" className="grow" style={{ background: 'none', border: 'none', color: 'inherit', textAlign: 'left', padding: 0 }} onClick={() => selectVoice(v)}>
          <div className="voice-name-row">
            <span className="voice-name">{v.name}</span>
            {accessBadge(v)}
          </div>
          <div className="voice-meta">{meta || category || '—'}{category ? ` · ${category}` : ''}</div>
        </button>
        {v.preview_url && (
          <button type="button" className="voice-play" title="Dengar contoh suara" onClick={() => togglePreview(v)}>
            {previewPlayingId === v.voice_id ? <Pause size={13} /> : <Play size={13} />}
          </button>
        )}
      </div>
    );
  }

  function renderVoiceGroups(list: Voice[], totalList: Voice[] = list) {
    const groups = [
      {
        key: 'free',
        title: hasPaidToken ? 'Bisa dipakai sekarang' : 'Free — bisa dipakai sekarang',
        desc: hasPaidToken ? 'Suara free dan library yang terbuka oleh token berbayar.' : 'Suara premade/milik akun yang bisa generate lewat API akun free.',
        voices: list.filter((v) => canUseNow(v)),
        total: totalList.filter((v) => canUseNow(v)).length,
      },
      {
        key: 'subscribe',
        title: 'Perlu subscribe',
        desc: 'Library/professional voice: preview bisa, generate lewat API butuh plan berbayar.',
        voices: list.filter((v) => !canUseNow(v)),
        total: totalList.filter((v) => !canUseNow(v)).length,
      },
    ];
    return groups.filter((g) => g.voices.length > 0).map((g) => (
      <div key={g.key} className="voice-group">
        <div className="voice-group-head">
          <span className={`access-badge ${g.key === 'free' ? 'free' : 'subscribe'}`}>{g.key === 'free' ? 'FREE' : 'SUBSCRIBE'}</span>
          <div>
            <strong>{g.title}</strong>
            <span>{g.total.toLocaleString('id-ID')} suara · {g.desc}</span>
          </div>
        </div>
        {g.voices.map(renderVoiceRow)}
      </div>
    ));
  }

  function togglePreview(voice: Voice) {
    if (!voice.preview_url) return;
    if (previewPlayingId === voice.voice_id) {
      previewRef.current?.pause();
      setPreviewPlayingId(null);
      return;
    }
    previewRef.current?.pause();
    const audio = new Audio(voice.preview_url);
    previewRef.current = audio;
    audio.onended = () => setPreviewPlayingId(null);
    audio.play().catch(() => setPreviewPlayingId(null));
    setPreviewPlayingId(voice.voice_id);
  }

  function applyPreset(p: (typeof TUNING_PRESETS)[number]) {
    setTuning({ ...p.apply });
    setActivePreset(p.name);
    setUseCustom(true);
  }

  function updateTuning(patch: Partial<VoiceSettings>) {
    setTuning((t) => ({ ...t, ...patch }));
    setActivePreset(null);
    setUseCustom(true);
  }

  function makeEntry(partialText: string, result: api.TtsResult, partLabel?: string): HistoryEntry {
    return {
      id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36),
      createdAt: Date.now(),
      text: partialText,
      voiceName: selectedVoice?.name || 'Suara',
      voiceId: selectedVoiceId,
      modelId,
      languageCode,
      chars: partialText.length,
      tokenMasked: result.tokenMasked,
      rotated: result.attempts.length > 0,
      attempts: result.attempts,
      format: outputFormat,
      partLabel,
    };
  }

  async function handleGenerateSingle() {
    if (!text.trim() || generating) return;
    setGenerating(true); setGenError(null);
    try {
      const result = await api.generateTTS({
        voiceId: selectedVoiceId, text: text.trim(), modelId, languageCode,
        outputFormat, useCustomSettings: useCustom, voiceSettings: tuning,
        seed, applyTextNormalization: normMode,
      });
      const entry = makeEntry(text.trim(), result);
      await putAudio(entry.id, result.blob);
      onGenerated(entry);
      if (lastResult) URL.revokeObjectURL(lastResult.url);
      const fileName = `tts-${entry.voiceName.replace(/\s+/g, '-').toLowerCase()}-${entry.id.slice(0, 6)}.${extFromFormat(outputFormat)}`;
      setLastResult({ url: URL.createObjectURL(result.blob), entry, fileName });
      const rotNote = result.attempts.length ? ` (lewat ${result.attempts.length} token bermasalah → ${result.tokenMasked})` : '';
      pushLog('success', `Generate sukses via ${result.tokenMasked} · ${formatNumber(text.trim().length)} char${rotNote}`);
      await onTokensRefresh();
    } catch (e) {
      const err = e as Error & { attempts?: Attempt[] };
      const attempts = err.attempts || [];
      setGenError({ message: err.message, attempts });
      attempts.forEach((a) => pushLog('warn', `Percobaan ${a.masked}: ${a.type}${a.status ? ` HTTP ${a.status}` : ''} — ${a.message.slice(0, 120)}`));
      pushLog('error', 'Generate gagal: ' + err.message);
    } finally {
      setGenerating(false);
    }
  }

  async function handleGenerateBatch() {
    if (!text.trim() || batchRunning) return;
    const chunks = splitText(text, Math.max(200, Math.min(4500, chunkLimit || 900)));
    const items: BatchItem[] = chunks.map((c, i) => ({
      id: `chunk-${i}-${Date.now().toString(36)}`,
      text: c, status: 'pending',
    }));
    setBatchItems(items);
    setBatchRunning(true);
    setGenError(null);
    cancelRef.current = false;
    let done = 0, failed = 0;

    for (let i = 0; i < items.length; i++) {
      if (cancelRef.current) {
        setBatchProgressNote('Dibatalkan pengguna.');
        break;
      }
      setBatchProgressNote(`Memproses bagian ${i + 1} dari ${items.length}…`);
      setBatchItems((prev) => prev.map((x, xi) => xi === i ? { ...x, status: 'running' } : x));
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const result = await api.generateTTS({
          voiceId: selectedVoiceId, text: items[i].text, modelId, languageCode,
          outputFormat, useCustomSettings: useCustom, voiceSettings: tuning,
          seed, applyTextNormalization: normMode,
        }, controller.signal);
        const entry = makeEntry(items[i].text, result, `Bagian ${i + 1}/${items.length}`);
        await putAudio(entry.id, result.blob);
        onGenerated(entry);
        const url = URL.createObjectURL(result.blob);
        setBatchItems((prev) => prev.map((x, xi) => xi === i ? { ...x, status: 'done', audioUrl: url, entryId: entry.id } : x));
        done++;
        pushLog('success', `Bagian ${i + 1}/${items.length} selesai via ${result.tokenMasked}${result.attempts.length ? ' (setelah auto-rotate)' : ''}`);
        await onTokensRefresh();
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') {
          setBatchItems((prev) => prev.map((x, xi) => xi === i ? { ...x, status: 'pending' } : x));
          setBatchProgressNote('Dibatalkan.');
          break;
        }
        const err = e as Error & { attempts?: Attempt[] };
        failed++;
        setBatchItems((prev) => prev.map((x, xi) => xi === i ? { ...x, status: 'error', error: err.message } : x));
        pushLog('error', `Bagian ${i + 1}/${items.length} gagal: ${err.message}`);
      }
    }
    setBatchRunning(false);
    setBatchProgressNote(cancelRef.current ? `Selesai dibatalkan: ${done} berhasil, ${failed} gagal.` : `Batch selesai: ${done} berhasil, ${failed} gagal dari ${items.length} bagian.`);
    pushLog(failed ? 'warn' : 'success', `Batch selesai — ${done}/${items.length} bagian berhasil`);
  }

  function cancelBatch() {
    cancelRef.current = true;
    abortRef.current?.abort();
  }

  const batchDoneCount = batchItems.filter((b) => b.status === 'done').length;
  const batchProgress = batchItems.length ? Math.round((batchDoneCount / batchItems.length) * 100) : 0;

  const langForceIgnored = modelId === 'eleven_multilingual_v2' && languageCode !== 'auto';

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <div className="card-title"><AudioLines size={18} color="var(--accent)" /> Studio TTS</div>
          <div className="card-desc">Tulis teks, pilih suara, model, bahasa &amp; tuning — token berganti otomatis kalau kredit habis.</div>
        </div>
        <div className="card-head-right">
          <div className="seg" role="tablist" aria-label="Mode generate">
            <button type="button" className={mode === 'single' ? 'active' : ''} onClick={() => setMode('single')}>Single</button>
            <button type="button" className={mode === 'batch' ? 'active' : ''} onClick={() => setMode('batch')}>Batch per Bagian</button>
          </div>
        </div>
      </div>

      {/* ---------- 1. teks ---------- */}
      <div className="group">
        <div className="group-head">
          <span className="group-num" aria-hidden>1</span>
          <div>
            <h2 className="group-title">Teks</h2>
            <p className="group-desc">Isi teks yang akan dibacakan. Mode batch membagi teks panjang jadi beberapa bagian.</p>
          </div>
        </div>
      <label className="field-label" htmlFor="tts-text">Teks yang dibacakan</label>
      <textarea
        id="tts-text" className="ta" rows={6}
        value={text} onChange={(e) => setText(e.target.value)}
        placeholder="Ketik atau paste teks di sini…"
      />
      <div className="text-meta">
        <span className="chip">{formatNumber(charCount)} karakter</span>
        <span className="chip">±{approxSeconds} detik audio</span>
        {mode === 'single' && saldoInfo.known && charCount > 0 && saldoInfo.best < charCount && (
          <span className="chip warn"><AlertTriangle size={12} /> Tidak ada token yang saldonya cukup untuk sekali jalan ({formatNumber(saldoInfo.best)} char terbesar)</span>
        )}
        {mode === 'single' && saldoInfo.known && charCount > 0 && saldoInfo.best >= charCount && saldoInfo.total < charCount * 3 && (
          <span className="chip">Sisa pool {formatNumber(saldoInfo.total)} char</span>
        )}
        <button
          type="button" className="btn sm" style={{ marginLeft: 'auto' }}
          onClick={() => {
            const sample = SAMPLE_TEXTS[languageCode] || SAMPLE_TEXTS.id;
            setText(sample);
            pushLog('info', `Contoh teks bahasa ${languageCode === 'auto' ? 'Indonesia' : languageCode} dimasukkan`);
          }}
        >
          <Sparkles size={14} /> Contoh teks
        </button>
      </div>

      {mode === 'batch' && (
        <div className="alert info" style={{ marginTop: 12 }}>
          <FileText size={16} />
          <span>
            Mode batch memecah teks jadi potongan ≤ batas karakter, lalu men-generate satu per satu.
            Setiap potongan boleh memakai token berbeda — cocok untuk teks panjang melebihi sisa kredit satu akun.
            Tiap potongan jadi file MP3 terpisah di riwayat.
          </span>
        </div>
      )}
      {mode === 'batch' && (
        <div className="field mt-14" style={{ maxWidth: 260 }}>
          <label className="field-label" htmlFor="chunk-limit">Maks. karakter per potongan</label>
          <input id="chunk-limit" type="number" className="inp" min={200} max={4500} step={50}
            value={chunkLimit} onChange={(e) => setChunkLimit(parseInt(e.target.value || '900', 10))} />
          <div className="field-hint">Plan ElevenLabs membatasi karakter per request (biasanya 500–5000+). 900 aman untuk kebanyakan plan.</div>
        </div>
      )}

      </div>

      {/* ---------- 2. suara ---------- */}
      <div className="group">
        <div className="group-head">
          <span className="group-num" aria-hidden>2</span>
          <div>
            <h2 className="group-title">Suara</h2>
            <p className="group-desc">Cari dan pilih voice, dengarkan contohnya sebelum generate.</p>
          </div>
        </div>
      <div>
        <div className="flex-row" style={{ marginBottom: 7 }}>
          <span className="field-label" style={{ margin: 0 }}>Suara (voice)</span>
          <span className={`chip ${voicesSource === 'api' ? 'ok' : 'warn'}`} style={{ fontSize: 11 }}>
            {voiceTab === 'library'
              ? `${libraryTotal !== null ? formatNumber(libraryTotal) + ' suara library' : libraryVoices.length + ' suara di halaman ini'}`
              : voicesSource === 'api' ? `${accountFreeCount} free · ${accountSubscribeCount} subscribe` : 'suara demo publik — tambah token untuk semua suara'}
          </span>
          <button type="button" className="btn sm" style={{ marginLeft: 'auto' }} onClick={loadVoicesAndModels} disabled={voicesLoading}>
            {voicesLoading ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Muat ulang suara
          </button>
        </div>
        <div className="seg voice-tabs" role="tablist" aria-label="Sumber suara">
          <button type="button" role="tab" aria-selected={voiceTab === 'account'} className={voiceTab === 'account' ? 'active' : ''} onClick={() => setVoiceTab('account')}>
            Akun + Indonesia
          </button>
          <button type="button" role="tab" aria-selected={voiceTab === 'library'} className={voiceTab === 'library' ? 'active' : ''} onClick={() => setVoiceTab('library')}>
            Voice Library semua bahasa
          </button>
        </div>
        <div className="seg access-tabs" role="tablist" aria-label="Filter akses suara">
          <button type="button" role="tab" aria-selected={accessFilter === 'all'} className={accessFilter === 'all' ? 'active' : ''} onClick={() => { setAccessFilter('all'); setVoiceLimit(60); setLibraryPage(0); }}>
            Semua
          </button>
          <button type="button" role="tab" aria-selected={accessFilter === 'free'} className={accessFilter === 'free' ? 'active' : ''} onClick={() => { setAccessFilter('free'); setVoiceLimit(60); setLibraryPage(0); }}>
            Free / bisa dipakai
          </button>
          <button type="button" role="tab" aria-selected={accessFilter === 'subscribe'} className={accessFilter === 'subscribe' ? 'active' : ''} onClick={() => { setAccessFilter('subscribe'); setVoiceLimit(60); setLibraryPage(0); }}>
            Perlu subscribe
          </button>
        </div>

        {voiceTab === 'account' ? (
          <>
            <div className="voice-search-wrap">
              <Search size={16} />
              <input className="inp" placeholder="Cari suara… (nama / bahasa / aksen), misal: indonesia, javanese, female" value={voiceSearch} onChange={(e) => { setVoiceSearch(e.target.value); setVoiceLimit(60); }} />
            </div>
            <div className="voice-list" role="listbox" aria-label="Daftar suara akun">
              {filteredVoices.length === 0 && <div className="empty-state small">Tidak ada suara cocok dengan pencarian/filter akses.</div>}
              {renderVoiceGroups(filteredVoices.slice(0, voiceLimit), filteredVoices)}
              {filteredVoices.length > voiceLimit && (
                <button type="button" className="btn sm block" onClick={() => setVoiceLimit((v) => v + 120)}>
                  Tampilkan lebih banyak ({filteredVoices.length - voiceLimit} suara lagi)
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="voice-search-wrap">
              <Search size={16} />
              <input
                className="inp"
                placeholder="Cari di Voice Library… nama, aksen, atau deskripsi"
                value={librarySearch}
                onChange={(e) => { setLibrarySearch(e.target.value); setLibraryPage(0); }}
              />
            </div>
            <div className="library-filters">
              <label>
                <span>Bahasa</span>
                <select className="sel" value={libraryLanguage} onChange={(e) => { setLibraryLanguage(e.target.value); setLibraryPage(0); }}>
                  <option value="">Semua bahasa</option>
                  {STATIC_LANGUAGES.filter((l) => l.code !== 'auto').map((l) => (
                    <option key={l.code} value={l.code}>{l.label}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>Gender</span>
                <select className="sel" value={libraryGender} onChange={(e) => { setLibraryGender(e.target.value); setLibraryPage(0); }}>
                  <option value="">Semua</option>
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                  <option value="neutral">Neutral</option>
                </select>
              </label>
              <label>
                <span>Usia</span>
                <select className="sel" value={libraryAge} onChange={(e) => { setLibraryAge(e.target.value); setLibraryPage(0); }}>
                  <option value="">Semua</option>
                  <option value="young">Young</option>
                  <option value="middle_aged">Middle aged</option>
                  <option value="old">Old</option>
                </select>
              </label>
              <label>
                <span>Kategori</span>
                <select className="sel" value={libraryCategory} onChange={(e) => { setLibraryCategory(e.target.value); setLibraryPage(0); }}>
                  <option value="">Semua</option>
                  <option value="professional">Professional</option>
                  <option value="famous">Famous</option>
                  <option value="high_quality">High quality</option>
                </select>
              </label>
              <label>
                <span>Urutkan</span>
                <select className="sel" value={librarySort} onChange={(e) => { setLibrarySort(e.target.value); setLibraryPage(0); }}>
                  <option value="trending">Trending</option>
                  <option value="usage_character_count_1y">Paling banyak dipakai</option>
                  <option value="cloned_by_count">Paling banyak di-clone</option>
                  <option value="created_date">Terbaru</option>
                </select>
              </label>
              <label>
                <span>Per halaman</span>
                <select className="sel" value={libraryPageSize} onChange={(e) => { setLibraryPageSize(Number(e.target.value)); setLibraryPage(0); }}>
                  <option value={30}>30</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </label>
            </div>
            <div className="field-hint" style={{ marginTop: 8 }}>
              {hasPaidToken
                ? 'Token berbayar terdeteksi: library voice masuk grup bisa dipakai sekarang.'
                : 'Semua Voice Library masuk grup Perlu subscribe untuk generate lewat API akun free. Preview tetap bisa didengar.'}
            </div>
            <div className="voice-list" role="listbox" aria-label="Daftar Voice Library">
              {libraryLoading && <div className="empty-state small"><Loader2 size={14} className="spin" /> Memuat Voice Library…</div>}
              {!libraryLoading && libraryError && <div className="empty-state small">{libraryError}</div>}
              {!libraryLoading && !libraryError && libraryVoices.length === 0 && (
                <div className="empty-state small">
                  {accessFilter === 'free' && !hasPaidToken
                    ? 'Tidak ada Voice Library yang free untuk generate lewat API. Pilih tab Akun + Indonesia lalu filter Free, atau tambahkan token berbayar.'
                    : 'Tidak ada suara cocok dengan filter.'}
                </div>
              )}
              {!libraryLoading && renderVoiceGroups(libraryVoices)}
            </div>
            <div className="library-pagination">
              <button type="button" className="btn sm" disabled={libraryLoading || libraryPage === 0} onClick={() => setLibraryPage((p) => Math.max(0, p - 1))}>
                ← Sebelumnya
              </button>
              <span>
                Halaman {libraryPage + 1}
                {libraryTotal !== null ? ` dari ${Math.max(1, Math.ceil(libraryTotal / libraryPageSize)).toLocaleString('id-ID')}` : ''}
                {libraryTotal !== null ? ` · ${formatNumber(libraryTotal)} suara` : ''}
              </span>
              <button type="button" className="btn sm" disabled={libraryLoading || !libraryHasMore} onClick={() => setLibraryPage((p) => p + 1)}>
                Berikutnya →
              </button>
            </div>
          </>
        )}
        {selectedVoice && (
          <div className="text-meta">
            <span>Voice terpilih: <strong style={{ color: 'var(--text)' }}>{selectedVoice.name}</strong></span>
            <span className="mono dim" style={{ fontSize: 11.5 }}>{selectedVoiceId}</span>
            {accessBadge(selectedVoice)}
            {selectedVoice.settings && <span className="chip">punya tuning bawaan</span>}
            {!canUseNow(selectedVoice) && <span className="chip warn">Generate butuh token berbayar</span>}
          </div>
        )}
      </div>

      </div>

      {/* ---------- 3. model / bahasa / format ---------- */}
      <div className="group">
        <div className="group-head">
          <span className="group-num" aria-hidden>3</span>
          <div>
            <h2 className="group-title">Model, Bahasa &amp; Format</h2>
            <p className="group-desc">Model menentukan kualitas &amp; kecepatan; bahasa bisa dipaksa pada model yang mendukung.</p>
          </div>
        </div>
      <div className="form-grid-3" style={{ marginTop: 0 }}>
        <div className="field">
          <label className="field-label" htmlFor="model-sel"><Mic2 size={13} style={{ verticalAlign: -2, marginRight: 4 }} />Model</label>
          <select id="model-sel" className="sel" value={modelId} onChange={(e) => setModelId(e.target.value)}>
            {models.map((m) => <option key={m.model_id} value={m.model_id}>{m.name}</option>)}
          </select>
          <div className="field-hint">
            {(MODEL_TAGS[modelId] || []).map((t) => t).join(' · ') || selectedModel?.description?.slice(0, 80) || ''}
          </div>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="lang-sel"><Globe2 size={13} style={{ verticalAlign: -2, marginRight: 4 }} />Bahasa</label>
          <select id="lang-sel" className="sel" value={languageCode} onChange={(e) => setLanguageCode(e.target.value)}>
            {languages.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
          </select>
          <div className="field-hint">
            {langForceIgnored
              ? 'Multilingual v2 selalu auto-deteksi dari teks; bahasa yang dipaksa diabaikan model ini.'
              : languageCode === 'auto'
                ? 'Bahasa dideteksi otomatis dari isi teks.'
                : `Bahasa dipaksa ke ${languages.find((l) => l.code === languageCode)?.label || languageCode} (language_code).`}
          </div>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="fmt-sel">Format audio</label>
          <select id="fmt-sel" className="sel" value={outputFormat} onChange={(e) => setOutputFormat(e.target.value)}>
            {OUTPUT_FORMATS.map((f) => (
              <option key={f.value} value={f.value}>{f.label}{f.note ? ` — ${f.note}` : ''}</option>
            ))}
          </select>
          <div className="field-hint">MP3 192kbps butuh Creator+, WAV/PCM 44.1kHz butuh Pro+.</div>
        </div>
      </div>

      {selectedModel?.description && (
        <div className="field-hint mt-8">{selectedModel.description}</div>
      )}

      </div>

      {/* ---------- 4. tuning ---------- */}
      <div className="group">
      <div className="card-head" style={{ marginBottom: 6 }}>
        <div className="card-title" style={{ fontSize: 15 }}><span className="group-num" aria-hidden>4</span> Tuning Suara</div>
        <div className="card-head-right flex-row">
          <span className="small muted">{useCustom ? 'Tuning khusus (override per request)' : 'Pakai bawaan suara'}</span>
          <Switch on={useCustom} onToggle={() => setUseCustom((v) => !v)} />
          <button type="button" className="btn sm icon" onClick={() => setShowTuning((v) => !v)} title={showTuning ? 'Sembunyikan tuning' : 'Tampilkan tuning'}>
            {showTuning ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
        </div>
      </div>

      {showTuning && (
        <div>
          <div className="preset-row">
            {TUNING_PRESETS.map((p) => (
              <button
                key={p.name} type="button"
                className={`preset-btn${activePreset === p.name && useCustom ? ' active' : ''}`}
                title={p.desc} onClick={() => applyPreset(p)}
              >
                {p.name}
              </button>
            ))}
          </div>
          <div className="form-grid-2">
            <SliderField
              label="Stability" desc="Makin tinggi makin konsisten/tenang. Rendah = lebih emosional & bervariasi."
              value={tuning.stability} min={0} max={1} step={0.05} disabled={!useCustom}
              onChange={(v) => updateTuning({ stability: v })}
            />
            <SliderField
              label="Similarity Boost" desc="Seberapa mirip dengan suara asli. Terlalu tinggi bisa terdengar kaku."
              value={tuning.similarityBoost} min={0} max={1} step={0.05} disabled={!useCustom}
              onChange={(v) => updateTuning({ similarityBoost: v })}
            />
            <SliderField
              label="Speed" desc="Kecepatan bicara. 1.0 normal, di bawahnya melambat, di atasnya lebih cepat."
              value={tuning.speed} min={0.5} max={2} step={0.05} disabled={!useCustom}
              format={(v) => `${v.toFixed(2)}x`} onChange={(v) => updateTuning({ speed: v })}
            />
            <SliderField
              label="Style Exaggeration" desc="Gaya bicara diperkuat. >0 menambah latensi & biaya komputasi."
              value={tuning.style} min={0} max={1} step={0.05} disabled={!useCustom}
              onChange={(v) => updateTuning({ style: v })}
            />
          </div>
          <div className="flex-row" style={{ justifyContent: 'space-between' }}>
            <label className="flex-row" style={{ gap: 9 }}>
              <Switch on={tuning.speakerBoost} onToggle={() => updateTuning({ speakerBoost: !tuning.speakerBoost })} disabled={!useCustom} />
              <span>
                <span style={{ fontWeight: 650, fontSize: 13.5 }}>Use Speaker Boost</span>
                <span className="dim small" style={{ display: 'block' }}>Menajamkan kemiripan dengan pembicara asli (sedikit lebih lambat).</span>
              </span>
            </label>
          </div>

          <div className="form-grid-2 mt-14">
            <div className="field">
              <label className="field-label" htmlFor="seed-inp">Seed (opsional)</label>
              <div className="flex-row">
                <input id="seed-inp" className="inp mono" placeholder="0 – 4294967295" value={seed} inputMode="numeric"
                  onChange={(e) => setSeed(e.target.value.replace(/[^0-9]/g, ''))} style={{ flex: 1 }} />
                <button type="button" className="btn sm" title="Seed acak — hasil mirip bisa diulang dengan seed sama"
                  onClick={() => setSeed(String(Math.floor(Math.random() * 4294967296)))}><Dice5 size={15} /> Acak</button>
              </div>
              <div className="field-hint">Seed sama + parameter sama = hasil yang kurang-lebih sama. Kosongkan untuk variasi acak.</div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="norm-sel">Text Normalization</label>
              <select id="norm-sel" className="sel" value={normMode} onChange={(e) => setNormMode(e.target.value)}>
                <option value="auto">Auto — sistem yang memutuskan</option>
                <option value="on">On — selalu (angka dibaca sebagai kata)</option>
                <option value="off">Off — teks dibaca apa adanya</option>
              </select>
              <div className="field-hint">Contoh: “2026” dibaca “dua ribu dua puluh enam” saat on/auto.</div>
            </div>
          </div>
        </div>
      )}

      </div>

      {/* ---------- 5. aksi generate & hasil ---------- */}
      <div className="group">
        <div className="group-head">
          <span className="group-num" aria-hidden>5</span>
          <div>
            <h2 className="group-title">Generate &amp; Hasil</h2>
            <p className="group-desc">Token berganti otomatis kalau kredit habis di tengah jalan.</p>
          </div>
        </div>
      {mode === 'single' ? (
        <button type="button" className="btn primary block mt-14" style={{ padding: '13px 16px', fontSize: 15 }} onClick={handleGenerateSingle} disabled={generating || !text.trim()}>
          {generating ? <Loader2 size={18} className="spin" /> : <Wand2 size={18} />}
          {generating ? 'Meng-generate via ElevenLabs…' : 'Generate Suara'}
        </button>
      ) : (
        <div className="flex-row mt-14">
          <button type="button" className="btn primary grow" style={{ padding: '13px 16px', fontSize: 15 }} onClick={handleGenerateBatch} disabled={batchRunning || !text.trim()}>
            {batchRunning ? <Loader2 size={18} className="spin" /> : <Wand2 size={18} />}
            {batchRunning ? 'Memproses batch…' : 'Generate Batch'}
          </button>
          {batchRunning && (
            <button type="button" className="btn danger" style={{ padding: '13px 16px' }} onClick={cancelBatch}><Square size={16} /> Batalkan</button>
          )}
        </div>
      )}

      {mode === 'batch' && batchItems.length > 0 && (
        <div className="mt-14">
          <div className="progress-track"><div className="progress-fill" style={{ width: `${batchProgress}%` }} /></div>
          <div className="field-hint mt-8">{batchProgressNote || `${batchDoneCount}/${batchItems.length} bagian selesai`}</div>
          <div className="mt-8" style={{ maxHeight: 340, overflowY: 'auto' }}>
            {batchItems.map((b, i) => (
              <div key={b.id} className="batch-item">
                <span className="chip" style={{ flex: 'none' }}>#{i + 1}</span>
                {b.status === 'running' && <Loader2 size={16} className="spin" style={{ color: 'var(--accent)', flex: 'none' }} />}
                {b.status === 'done' && <CheckCircle2 size={16} style={{ color: 'var(--green)', flex: 'none' }} />}
                {b.status === 'error' && <AlertTriangle size={16} style={{ color: 'var(--red)', flex: 'none' }} />}
                <span className="batch-item-text" title={b.text}>{b.status === 'error' ? b.error : b.text}</span>
                {b.audioUrl && (
                  <span className="flex-row" style={{ flex: 'none' }}>
                    <audio src={b.audioUrl} controls style={{ height: 34, width: 210 }} />
                    <a className="btn sm" href={b.audioUrl} download={`tts-bagian-${i + 1}.${extFromFormat(outputFormat)}`}><Download size={14} /></a>
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {genError && (
        <div className="alert error">
          <AlertTriangle size={17} />
          <div>
            <strong>Generate gagal.</strong> {genError.message}
            <AttemptsList attempts={genError.attempts} />
            {tokens.length === 0 && <div className="mt-8">Tambahkan API key dulu di panel <a href="#/tokens">Token Pool</a>.</div>}
          </div>
        </div>
      )}

      {mode === 'single' && lastResult && (
        <div>
          <Player audioUrl={lastResult.url} seedText={lastResult.entry.text} fileName={lastResult.fileName} />
          <div className="text-meta">
            <span>Dibuat via token <strong className="mono" style={{ color: 'var(--text)' }}>{lastResult.entry.tokenMasked}</strong></span>
            <span>·</span><span>{lastResult.entry.voiceName}</span>
            <span>·</span><span>{lastResult.entry.modelId}</span>
            {lastResult.entry.rotated && (
              <span className="chip warn"><Repeat size={12} /> Auto-rotate terjadi — lihat riwayat untuk detailnya</span>
            )}
          </div>
        </div>
      )}
      </div>
    </section>
  );
}

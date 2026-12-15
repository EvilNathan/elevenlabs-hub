import type { PoolToken, Settings, Voice, VoiceModel, VoiceSettings } from './types';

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

export const FALLBACK_MODELS: VoiceModel[] = [
  {
    model_id: 'eleven_v4',
    name: 'Eleven v4',
    description: 'Model tercepat & paling emotif, mendukung 90+ bahasa dan audio tags. Bisa paksa bahasa via language_code.',
    languages: [],
  },
  {
    model_id: 'eleven_multilingual_v2',
    name: 'Eleven Multilingual v2',
    description: 'Kualitas tertinggi, 29 bahasa, bahasa terdeteksi otomatis dari teks. Cocok narasi panjang & audiobook.',
    languages: [],
  },
  {
    model_id: 'eleven_flash_v2_5',
    name: 'Eleven Flash v2.5',
    description: 'Ultra cepat (~75ms), 32 bahasa, bisa paksa bahasa via language_code. Cocok realtime & jumlah besar.',
    languages: [],
  },
  {
    model_id: 'eleven_turbo_v2_5',
    name: 'Eleven Turbo v2.5',
    description: 'Seimbang kualitas-kecepatan, 32 bahasa.',
    languages: [],
  },
  {
    model_id: 'eleven_v3',
    name: 'Eleven v3',
    description: 'Model paling ekspresif, mendukung audio tags seperti [laughs], [whispers].',
    languages: [],
  },
  {
    model_id: 'eleven_flash_v2',
    name: 'Eleven Flash v2',
    description: 'Ultra cepat khusus Inggris.',
    languages: [],
  },
  {
    model_id: 'eleven_turbo_v2',
    name: 'Eleven Turbo v2',
    description: 'Optimasi kecepatan, Inggris.',
    languages: [],
  },
  {
    model_id: 'eleven_monolingual_v1',
    name: 'Eleven Monolingual v1',
    description: 'Model klasik khusus Inggris.',
    languages: [],
  },
];

/** Info singkat per model untuk chip di UI */
export const MODEL_TAGS: Record<string, string[]> = {
  eleven_v4: ['90+ bahasa', 'power bahasa', 'audio tags', 'paling emotif'],
  eleven_multilingual_v2: ['29 bahasa', 'auto-detect', 'kualitas tinggi'],
  eleven_flash_v2_5: ['32 bahasa', 'power bahasa', '~75ms latensi'],
  eleven_turbo_v2_5: ['32 bahasa', 'cepat + stabil'],
  eleven_v3: ['audio tags', 'paling ekspresif'],
  eleven_flash_v2: ['Inggris', '~75ms'],
  eleven_turbo_v2: ['Inggris', 'cepat'],
  eleven_monolingual_v1: ['Inggris', 'klasik'],
};

export interface LanguageOption {
  code: string;
  label: string;
}

export const STATIC_LANGUAGES: LanguageOption[] = [
  { code: 'auto', label: 'Auto-deteksi dari teks' },
  { code: 'id', label: 'Indonesia' },
  { code: 'en', label: 'Inggris (English)' },
  { code: 'es', label: 'Spanyol (Español)' },
  { code: 'fr', label: 'Prancis (Français)' },
  { code: 'de', label: 'Jerman (Deutsch)' },
  { code: 'it', label: 'Italia (Italiano)' },
  { code: 'pt', label: 'Portugis (Português)' },
  { code: 'nl', label: 'Belanda (Nederlands)' },
  { code: 'pl', label: 'Polandia (Polski)' },
  { code: 'ru', label: 'Rusia (Русский)' },
  { code: 'uk', label: 'Ukraina (Українська)' },
  { code: 'ja', label: 'Jepang (日本語)' },
  { code: 'ko', label: 'Korea (한국어)' },
  { code: 'zh', label: 'Mandarin (中文)' },
  { code: 'ar', label: 'Arab (العربية)' },
  { code: 'hi', label: 'Hindi (हिन्दी)' },
  { code: 'tr', label: 'Turki (Türkçe)' },
  { code: 'sv', label: 'Swedia (Svenska)' },
  { code: 'no', label: 'Norwegia (Norsk)' },
  { code: 'da', label: 'Denmark (Dansk)' },
  { code: 'fi', label: 'Finlandia (Suomi)' },
  { code: 'cs', label: 'Ceko (Čeština)' },
  { code: 'sk', label: 'Slowakia (Slovenčina)' },
  { code: 'hr', label: 'Kroasia (Hrvatski)' },
  { code: 'hu', label: 'Hungaria (Magyar)' },
  { code: 'ro', label: 'Rumania (Română)' },
  { code: 'bg', label: 'Bulgaria (Български)' },
  { code: 'el', label: 'Yunani (Ελληνικά)' },
  { code: 'ms', label: 'Melayu (Bahasa Melayu)' },
  { code: 'fil', label: 'Filipino (Tagalog)' },
  { code: 'vi', label: 'Vietnam (Tiếng Việt)' },
  { code: 'th', label: 'Thailand (ไทย)' },
  { code: 'ta', label: 'Tamil (தமிழ்)' },
  { code: 'te', label: 'Telugu (తెలుగు)' },
  { code: 'mr', label: 'Marathi (मराठी)' },
  { code: 'bn', label: 'Benggala (বাংলা)' },
  { code: 'ur', label: 'Urdu (اردو)' },
  { code: 'sw', label: 'Swahili (Kiswahili)' },
  { code: 'fa', label: 'Persia (فارسی)' },
  { code: 'he', label: 'Ibrani (עברית)' },
];

export const OUTPUT_FORMATS: { value: string; label: string; note?: string }[] = [
  { value: 'mp3_44100_128', label: 'MP3 44.1kHz · 128kbps', note: 'standar, semua plan' },
  { value: 'mp3_44100_192', label: 'MP3 44.1kHz · 192kbps', note: 'Creator+' },
  { value: 'mp3_44100_96', label: 'MP3 44.1kHz · 96kbps' },
  { value: 'mp3_44100_64', label: 'MP3 44.1kHz · 64kbps' },
  { value: 'mp3_24000_48', label: 'MP3 24kHz · 48kbps' },
  { value: 'mp3_22050_32', label: 'MP3 22.05kHz · 32kbps' },
  { value: 'opus_48000_128', label: 'Opus 48kHz · 128kbps' },
  { value: 'opus_48000_64', label: 'Opus 48kHz · 64kbps' },
  { value: 'wav_44100', label: 'WAV 44.1kHz (PCM)', note: 'Pro+' },
  { value: 'pcm_44100', label: 'PCM 44.1kHz', note: 'Pro+' },
  { value: 'pcm_24000', label: 'PCM 24kHz' },
  { value: 'ulaw_8000', label: 'μ-law 8kHz (telepon)' },
  { value: 'alaw_8000', label: 'A-law 8kHz (telepon)' },
];

export const TUNING_PRESETS: { name: string; desc: string; apply: VoiceSettings }[] = [
  {
    name: 'Natural',
    desc: 'Seimbang, aman untuk semua konten',
    apply: { stability: 0.5, similarityBoost: 0.75, style: 0, speakerBoost: true, speed: 1 },
  },
  {
    name: 'Narasi Stabil',
    desc: 'Konsisten, cocok audiobook & VO panjang',
    apply: { stability: 0.75, similarityBoost: 0.6, style: 0, speakerBoost: true, speed: 0.95 },
  },
  {
    name: 'Ekspresif',
    desc: 'Emosional, variasi intonasi lebar',
    apply: { stability: 0.3, similarityBoost: 0.85, style: 0.4, speakerBoost: true, speed: 1.05 },
  },
  {
    name: 'Cerita Anak',
    desc: 'Ceria & hidup',
    apply: { stability: 0.35, similarityBoost: 0.7, style: 0.3, speakerBoost: true, speed: 1.1 },
  },
  {
    name: 'Podcast / Santai',
    desc: 'Santai dan enak didengar lama',
    apply: { stability: 0.6, similarityBoost: 0.65, style: 0.1, speakerBoost: false, speed: 1 },
  },
  {
    name: 'Iklan / Promo',
    desc: 'Tenaga & kejelasan maksimal',
    apply: { stability: 0.45, similarityBoost: 0.9, style: 0.25, speakerBoost: true, speed: 1.05 },
  },
];

export const SAMPLE_TEXTS: Record<string, string> = {
  id: 'Halo, selamat datang di ElevenLabs Hub. Saya bisa membacakan teks dalam Bahasa Indonesia dengan suara yang alami dan ekspresif. Coba dengarkan perbedaannya saat kamu mengubah model, suara, dan tuning-nya.',
  en: 'Hello, and welcome to ElevenLabs Hub. I can read your text aloud in English with a natural, expressive voice. Try changing the model, the voice, and the tuning to hear the difference.',
  es: 'Hola, bienvenido a ElevenLabs Hub. Puedo leer tu texto en español con una voz natural y expresiva. Prueba cambiar el modelo, la voz y los ajustes para escuchar la diferencia.',
  fr: 'Bonjour, bienvenue sur ElevenLabs Hub. Je peux lire votre texte en français avec une voix naturelle et expressive. Essayez de changer le modèle, la voix et les réglages.',
  de: 'Hallo, willkommen bei ElevenLabs Hub. Ich kann deinen Text auf Deutsch mit einer natürlichen, ausdrucksstarken Stimme vorlesen. Probiere Modelle, Stimme und Einstellungen aus.',
  ja: 'こんにちは、ElevenLabs Hubへようこそ。私は日本語で、自然で表現力豊かな声でテキストを読み上げることができます。モデルや声、チューニングを変えて聞いてみてください。',
  ko: '안녕하세요, ElevenLabs Hub에 오신 것을 환영합니다. 자연스럽고 표현력 있는 목소리로 한국어 텍스트를 읽어 드릴 수 있습니다. 모델과 목소리, 튜닝을 바꿔 들어보세요.',
  zh: '你好，欢迎来到 ElevenLabs Hub。我可以用自然、富有表现力的声音为您朗读中文文本。试着更换模型、声音和调音设置，听听区别。',
  ar: 'مرحبًا، أهلًا بك في ElevenLabs Hub. يمكنني قراءة نصك بالعربية بصوت طبيعي ومعبّر. جرّب تغيير النموذج والصوت والإعدادات لتسمع الفرق.',
  pt: 'Olá, bem-vindo ao ElevenLabs Hub. Posso ler o seu texto em português com uma voz natural e expressiva. Experimente mudar o modelo, a voz e os ajustes.',
};

/** Voices publik demo (dipakai hanya jika belum ada token / voices gagal dimuat) */
export const DEMO_VOICES: Voice[] = [
  { voice_id: 'JBFqnCBsd6RMkjVDRZzb', name: 'Rachel — Demo', category: 'premade', labels: { language: 'en', gender: 'female', accent: 'american' } },
  { voice_id: 'EXAVITQu4vr4xnSDxMaL', name: 'Bella — Demo', category: 'premade', labels: { language: 'en', gender: 'female', accent: 'american' } },
  { voice_id: 'MF3mGyEYCl7XYWbV9V6O', name: 'Elli — Demo', category: 'premade', labels: { language: 'en', gender: 'female', accent: 'american' } },
  { voice_id: 'ErXwobaYiN019PkySvjV', name: 'Antoni — Demo', category: 'premade', labels: { language: 'en', gender: 'male', accent: 'american' } },
];

export function formatNumber(n: number): string {
  return n.toLocaleString('id-ID');
}

export function formatReset(ts: number | null): string {
  if (!ts) return '—';
  const d = new Date(ts);
  return d.toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'baru saja';
  if (m < 60) return `${m} mnt lalu`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} jam lalu`;
  return `${Math.floor(h / 24)} hari lalu`;
}

export function extFromFormat(fmt: string): string {
  if (fmt.startsWith('mp3')) return 'mp3';
  if (fmt.startsWith('opus')) return 'opus';
  if (fmt.startsWith('wav')) return 'wav';
  if (fmt.startsWith('pcm')) return 'pcm';
  if (fmt.startsWith('ulaw') || fmt.startsWith('alaw')) return 'raw';
  return 'mp3';
}

export type TokenStatus = 'active' | 'exhausted' | 'invalid' | 'rate_limited' | 'unknown';
export type Strategy = 'sequential' | 'round_robin' | 'most_remaining';

export interface TokenQuota {
  used: number;
  total: number;
  remaining: number;
  tier: string | null;
  email: string | null;
  nextReset: number | null;
  maxRequestChars: number | null;
}

export interface PoolToken {
  id: string;
  masked: string;
  label: string;
  enabled: boolean;
  status: TokenStatus;
  quota: TokenQuota | null;
  lastCheckedAt: number | null;
  lastUsedAt: number | null;
  requests: number;
  charsUsed: number;
  cooldownUntil: number | null;
  createdAt: number;
}

export interface Settings {
  strategy: Strategy;
  activeTokenId: string | null;
}

export interface ApiToken {
  id: string;
  name: string;
  token: string;
  masked: string;
  scopes: string[];
  createdAt: number;
  lastUsedAt: number | null;
  requests: number;
  revokedAt: number | null;
}

export interface Attempt {
  tokenId: string;
  masked: string;
  status: number;
  type: string;
  message: string;
}

export interface Voice {
  voice_id: string;
  name: string;
  category?: string;
  preview_url?: string | null;
  labels?: Record<string, string>;
  available_for_tiers?: string[];
  access?: 'free' | 'subscribe';
  access_reason?: string;
  library_category?: string | null;
  free_users_allowed?: boolean;
  public_owner_id?: string | null;
  high_quality_base_model_ids?: string[];
  settings?: Record<string, unknown>;
}

export interface ModelLanguage {
  language_id: string;
  name: string;
}

export interface VoiceModel {
  model_id: string;
  name: string;
  description?: string;
  can_do_text_to_speech?: boolean;
  languages?: ModelLanguage[];
  [k: string]: unknown;
}

export interface VoiceSettings {
  stability: number;
  similarityBoost: number;
  style: number;
  speakerBoost: boolean;
  speed: number;
}

export interface HistoryEntry {
  id: string;
  createdAt: number;
  text: string;
  voiceName: string;
  voiceId: string;
  modelId: string;
  languageCode: string;
  chars: number;
  tokenMasked: string;
  rotated: boolean;
  attempts: Attempt[];
  format: string;
  partLabel?: string;
}

export interface LogEntry {
  id: string;
  ts: number;
  level: 'info' | 'success' | 'warn' | 'error';
  msg: string;
}

export interface BulkResult {
  added: number;
  valid: number;
  invalid: number;
  duplicates: number;
  results: { id: string; masked: string; status: string; ok: boolean }[];
}

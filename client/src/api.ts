import type {
  ApiToken, Attempt, BulkResult, LogEntry, PoolToken, Settings, Voice, VoiceModel, VoiceSettings,
} from './types';

/** Sesi habis / belum login -> App menampilkan halaman login lagi. */
function notifyUnauthorized(status: number, data: { code?: string }) {
  if (status === 401 && data.code === 'unauthorized') {
    window.dispatchEvent(new CustomEvent('elhub-unauthorized'));
  }
}

async function jsonOrThrow<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    notifyUnauthorized(res.status, data);
    const err = new Error(data.error || data.message || `HTTP ${res.status}`) as Error & { attempts?: Attempt[]; status?: number };
    err.attempts = data.attempts;
    err.status = res.status;
    throw err;
  }
  return data as T;
}

// ---------------------------------------------------------------- auth
export interface AuthState {
  authenticated: boolean;
  passwordIsDefault: boolean;
}

export async function getAuthMe(): Promise<AuthState> {
  return jsonOrThrow(await fetch('/api/auth/me'));
}

export async function login(password: string): Promise<{ ok: boolean; passwordIsDefault: boolean }> {
  return jsonOrThrow(await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  }));
}

export async function logout(): Promise<void> {
  await jsonOrThrow(await fetch('/api/auth/logout', { method: 'POST' }));
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<{ ok: boolean; passwordIsDefault: boolean }> {
  return jsonOrThrow(await fetch('/api/auth/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword, newPassword }),
  }));
}

export interface Bootstrap {
  tokens: PoolToken[];
  settings: Settings;
  logs: LogEntry[];
  passwordIsDefault: boolean;
}

export async function getBootstrap(): Promise<Bootstrap> {
  return jsonOrThrow(await fetch('/api/bootstrap'));
}

export async function getCatalog(): Promise<{ voices: Voice[]; voicesError: string | null; libraryVoices: Voice[]; libraryHasMore: boolean; libraryError: string | null; models: VoiceModel[]; modelsError: string | null }> {
  return jsonOrThrow(await fetch('/api/catalog'));
}

export interface VoiceLibraryQuery {
  search?: string;
  language?: string;
  gender?: string;
  age?: string;
  accent?: string;
  category?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
}

export interface VoiceLibraryResult {
  voices: Voice[];
  hasMore: boolean;
  totalCount: number | null;
  page: number;
  pageSize: number;
  cached: boolean;
}

export async function searchVoiceLibrary(query: VoiceLibraryQuery): Promise<VoiceLibraryResult> {
  const qs = new URLSearchParams();
  if (query.search) qs.set('search', query.search);
  if (query.language) qs.set('language', query.language);
  if (query.gender) qs.set('gender', query.gender);
  if (query.age) qs.set('age', query.age);
  if (query.accent) qs.set('accent', query.accent);
  if (query.category) qs.set('category', query.category);
  if (query.sort) qs.set('sort', query.sort);
  qs.set('page', String(query.page ?? 0));
  qs.set('page_size', String(query.pageSize ?? 30));
  return jsonOrThrow(await fetch(`/api/voice-library?${qs}`));
}

// ---------------------------------------------------------------- token sistem /v1
export async function getApiTokens(): Promise<ApiToken[]> {
  const data = await jsonOrThrow<{ apiTokens: ApiToken[] }>(await fetch('/api/api-tokens'));
  return data.apiTokens;
}

export async function createApiToken(name: string): Promise<ApiToken> {
  const data = await jsonOrThrow<{ apiToken: ApiToken }>(await fetch('/api/api-tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  }));
  return data.apiToken;
}

export async function revokeApiToken(id: string): Promise<ApiToken> {
  const data = await jsonOrThrow<{ apiToken: ApiToken }>(await fetch(`/api/api-tokens/${id}/revoke`, { method: 'POST' }));
  return data.apiToken;
}

export async function activateApiToken(id: string): Promise<ApiToken> {
  const data = await jsonOrThrow<{ apiToken: ApiToken }>(await fetch(`/api/api-tokens/${id}/activate`, { method: 'POST' }));
  return data.apiToken;
}

export async function regenerateApiToken(id: string): Promise<ApiToken> {
  const data = await jsonOrThrow<{ apiToken: ApiToken }>(await fetch(`/api/api-tokens/${id}/regenerate`, { method: 'POST' }));
  return data.apiToken;
}

export async function deleteApiToken(id: string): Promise<void> {
  await jsonOrThrow(await fetch(`/api/api-tokens/${id}`, { method: 'DELETE' }));
}

export async function getTokens(): Promise<PoolToken[]> {
  const data = await jsonOrThrow<{ tokens: PoolToken[] }>(await fetch('/api/tokens'));
  return data.tokens;
}

export async function getSettings(): Promise<Settings> {
  const data = await jsonOrThrow<{ settings: Settings }>(await fetch('/api/settings'));
  return data.settings;
}

export async function putSettings(patch: Partial<Settings>): Promise<Settings> {
  const data = await jsonOrThrow<{ settings: Settings }>(
    await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  );
  return data.settings;
}

export async function bulkAddTokens(text: string): Promise<BulkResult & { tokens: PoolToken[] }> {
  return jsonOrThrow(await fetch('/api/tokens/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  }));
}

export async function patchToken(id: string, patch: { enabled?: boolean; label?: string; reactivate?: boolean }): Promise<PoolToken> {
  const data = await jsonOrThrow<{ token: PoolToken }>(
    await fetch(`/api/tokens/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  );
  return data.token;
}

export async function deleteToken(id: string): Promise<void> {
  await jsonOrThrow(await fetch(`/api/tokens/${id}`, { method: 'DELETE' }));
}

export async function testToken(id: string): Promise<PoolToken> {
  const data = await jsonOrThrow<{ token: PoolToken }>(await fetch(`/api/tokens/${id}/test`, { method: 'POST' }));
  return data.token;
}

export async function refreshAllTokens(): Promise<PoolToken[]> {
  const data = await jsonOrThrow<{ tokens: PoolToken[] }>(await fetch('/api/tokens/refresh-all', { method: 'POST' }));
  return data.tokens;
}

export async function reorderTokens(ids: string[]): Promise<PoolToken[]> {
  const data = await jsonOrThrow<{ tokens: PoolToken[] }>(
    await fetch('/api/tokens/reorder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    }),
  );
  return data.tokens;
}

export async function exportTokens(): Promise<{ key: string; label: string; masked: string }[]> {
  const data = await jsonOrThrow<{ tokens: { key: string; label: string; masked: string }[] }>(await fetch('/api/tokens/export'));
  return data.tokens;
}

export async function getVoices(): Promise<Voice[]> {
  const data = await jsonOrThrow<{ voices: Voice[] }>(await fetch('/api/voices'));
  return data.voices;
}

export async function getModels(): Promise<VoiceModel[]> {
  const data = await jsonOrThrow<{ models: VoiceModel[] }>(await fetch('/api/models'));
  return data.models;
}

export async function getServerLogs(): Promise<LogEntry[]> {
  try {
    const data = await jsonOrThrow<{ logs: LogEntry[] }>(await fetch('/api/logs'));
    return data.logs;
  } catch {
    return [];
  }
}

export interface TtsRequest {
  voiceId: string;
  text: string;
  modelId: string;
  languageCode: string;
  outputFormat: string;
  useCustomSettings: boolean;
  voiceSettings: VoiceSettings;
  seed: string;
  applyTextNormalization: string;
}

export interface TtsResult {
  blob: Blob;
  tokenId: string;
  tokenMasked: string;
  attempts: Attempt[];
  requestId: string;
  contentType: string;
}

export async function generateTTS(req: TtsRequest, signal?: AbortSignal): Promise<TtsResult> {
  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
    signal,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    notifyUnauthorized(res.status, data);
    const err = new Error(data.error || data.message || `HTTP ${res.status}`) as Error & { attempts?: Attempt[]; status?: number };
    err.attempts = data.attempts;
    err.status = res.status;
    throw err;
  }
  const blob = await res.blob();
  let attempts: Attempt[] = [];
  try {
    attempts = JSON.parse(decodeURIComponent(res.headers.get('x-attempts') || '[]'));
  } catch { /* abaikan */ }
  return {
    blob,
    tokenId: res.headers.get('x-token-id') || '',
    tokenMasked: decodeURIComponent(res.headers.get('x-token-masked') || ''),
    attempts,
    requestId: res.headers.get('x-request-id') || '',
    contentType: res.headers.get('content-type') || 'audio/mpeg',
  };
}

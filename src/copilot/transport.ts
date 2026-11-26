/**
 * Browser side of the copilot connection. Two ways to reach a model:
 *  1. the app's own server holds a key (preferred: the key never reaches the browser);
 *  2. no server key: the user pastes their own Claude or Gemini key, which is kept in this browser only and sent
 *     straight to the provider.
 */
import { buildSystemPrompt } from './prompt';
import { TOOL_SPECS } from './toolSpecs';
import { defaultModel, runChat } from './providers/index';
import { CopilotError, type ChatMessage, type ChatResponse, type CopilotStatus, type ProviderId } from './types';

const KEY_STORE = 'growth-center.copilot.byok';
const CODE_STORE = 'growth-center.copilot.access-code';

export interface LocalKey {
  provider: ProviderId;
  apiKey: string;
  model?: string;
}
export interface Connection {
  mode: 'server' | 'browser-key' | 'none';
  provider: string | null;
  model: string | null;
  accessCodeRequired: boolean;
}

export function loadLocalKey(): LocalKey | null {
  try {
    const raw = localStorage.getItem(KEY_STORE);
    const v = raw ? (JSON.parse(raw) as LocalKey) : null;
    return v && v.apiKey && (v.provider === 'anthropic' || v.provider === 'gemini') ? v : null;
  } catch {
    return null;
  }
}
export function saveLocalKey(k: LocalKey): void {
  localStorage.setItem(KEY_STORE, JSON.stringify(k));
}
export function clearLocalKey(): void {
  localStorage.removeItem(KEY_STORE);
}
export const getAccessCode = (): string => sessionStorage.getItem(CODE_STORE) ?? '';
export const setAccessCode = (c: string): void => sessionStorage.setItem(CODE_STORE, c);

export async function fetchStatus(): Promise<CopilotStatus> {
  try {
    const res = await fetch('/api/copilot/status', { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(String(res.status));
    const json = (await res.json()) as CopilotStatus;
    if (typeof json?.configured !== 'boolean') throw new Error('bad status');
    return json;
  } catch {
    return { configured: false, provider: null, model: null, accessCodeRequired: false }; // static hosting or server down
  }
}

export async function resolveConnection(): Promise<Connection> {
  const status = await fetchStatus();
  if (status.configured) return { mode: 'server', provider: status.provider, model: status.model, accessCodeRequired: status.accessCodeRequired };
  const local = loadLocalKey();
  if (local) return { mode: 'browser-key', provider: local.provider, model: local.model || defaultModel(local.provider), accessCodeRequired: false };
  return { mode: 'none', provider: null, model: null, accessCodeRequired: false };
}

let cachedSystem: string | null = null;

export async function sendChat(conn: Connection, messages: ChatMessage[], signal?: AbortSignal): Promise<ChatResponse> {
  if (conn.mode === 'server') {
    let res: Response;
    try {
      res = await fetch('/api/copilot/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages, accessCode: getAccessCode() || undefined }), signal });
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e;
      throw new CopilotError('Could not reach the copilot server.', 'network', 502);
    }
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new CopilotError(json?.error ?? `Copilot request failed (${res.status}).`, json?.kind ?? 'unknown', res.status);
    return json as ChatResponse;
  }
  if (conn.mode === 'browser-key') {
    const local = loadLocalKey();
    if (!local) throw new CopilotError('No API key saved in this browser.', 'not_configured', 503);
    cachedSystem ??= buildSystemPrompt();
    return runChat({ provider: local.provider, apiKey: local.apiKey, model: local.model || undefined, browser: true }, { system: cachedSystem, tools: TOOL_SPECS, messages });
  }
  throw new CopilotError('The copilot is not connected to a model yet.', 'not_configured', 503);
}

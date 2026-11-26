/**
 * Server side of the copilot: a small, stateless model proxy.
 *
 * It holds the API key, owns the system prompt and the tool declarations (the browser cannot swap them, so the
 * endpoint cannot be used as a general-purpose LLM proxy), rate-limits by client, and forwards one model call.
 * It never sees the database: tools run in the browser and only their results travel here.
 */
import { buildSystemPrompt } from '../src/copilot/prompt';
import { TOOL_SPECS } from '../src/copilot/toolSpecs';
import { defaultModel, runChat } from '../src/copilot/providers/index';
import { CopilotError, type ChatMessage, type ChatResponse, type CopilotStatus, type ProviderConfig, type ProviderId } from '../src/copilot/types';

const SYSTEM = buildSystemPrompt();
const MAX_BODY_CHARS = 1_500_000;
const WINDOW_MS = 60_000;
const hits = new Map<string, number[]>();

export function serverConfig(env: Record<string, string | undefined> = process.env): (ProviderConfig & { mock?: boolean }) | null {
  const forced = (env.COPILOT_PROVIDER ?? '').toLowerCase();
  if (forced === 'mock') return { provider: 'anthropic', model: 'mock', mock: true };
  const geminiKey = env.GEMINI_API_KEY || env.GOOGLE_API_KEY || env.GOOGLE_GENERATIVE_AI_API_KEY;
  const hasAnthropic = !!(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
  let provider: ProviderId | null = forced === 'anthropic' || forced === 'gemini' ? (forced as ProviderId) : hasAnthropic ? 'anthropic' : geminiKey ? 'gemini' : null;
  if (provider === 'gemini' && !geminiKey) provider = null;
  if (!provider) return null;
  return provider === 'anthropic'
    ? { provider, apiKey: env.ANTHROPIC_API_KEY || undefined, model: env.ANTHROPIC_MODEL || undefined, effort: env.ANTHROPIC_EFFORT || undefined }
    : { provider, apiKey: geminiKey, model: env.GEMINI_MODEL || undefined };
}

export function getStatus(): CopilotStatus {
  const cfg = serverConfig();
  return {
    configured: !!cfg,
    provider: cfg ? (cfg.mock ? ('mock' as unknown as ProviderId) : cfg.provider) : null,
    model: cfg ? (cfg.mock ? 'scripted test double (not a language model)' : (cfg.model ?? defaultModel(cfg.provider))) : null,
    accessCodeRequired: !!process.env.COPILOT_ACCESS_CODE,
  };
}

function rateLimited(client: string): boolean {
  // An empty value (as in a copied .env.example) means "use the default", not zero.
  const configured = Number(process.env.COPILOT_RATE_LIMIT_PER_MIN);
  const limit = Number.isFinite(configured) && configured > 0 ? configured : 40;
  const now = Date.now();
  const list = (hits.get(client) ?? []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  hits.set(client, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
  return list.length > limit;
}

function validMessages(x: unknown): x is ChatMessage[] {
  if (!Array.isArray(x) || x.length === 0 || x.length > 200) return false;
  return x.every((m: any) => {
    if (!m || typeof m !== 'object') return false;
    if (m.role === 'user') return typeof m.content === 'string';
    if (m.role === 'assistant') return typeof m.text === 'string' && Array.isArray(m.toolCalls);
    if (m.role === 'tool') return Array.isArray(m.results);
    return false;
  });
}

export interface HandlerResult {
  status: number;
  body: unknown;
}

export async function handleChat(rawBody: unknown, client: string): Promise<HandlerResult> {
  try {
    const cfg = serverConfig();
    if (!cfg) return { status: 503, body: { error: 'No AI provider is configured on the server. Set ANTHROPIC_API_KEY or GEMINI_API_KEY.', kind: 'not_configured' } };
    const body = (rawBody ?? {}) as { messages?: unknown; accessCode?: string };
    const code = process.env.COPILOT_ACCESS_CODE;
    if (code && body.accessCode !== code) return { status: 401, body: { error: 'This deployment needs an access code for the copilot.', kind: 'auth' } };
    if (rateLimited(client)) return { status: 429, body: { error: 'Too many copilot requests from this client. Wait a minute and try again.', kind: 'rate_limit' } };
    if (!validMessages(body.messages)) return { status: 400, body: { error: 'Malformed conversation.', kind: 'bad_request' } };
    if (JSON.stringify(body.messages).length > MAX_BODY_CHARS) return { status: 413, body: { error: 'This conversation has grown too long. Start a new chat.', kind: 'bad_request' } };

    const request = { system: SYSTEM, tools: TOOL_SPECS, messages: body.messages };
    let response: ChatResponse;
    if (cfg.mock) response = (await import('./testing/mockProvider')).mockChat(request);
    else response = await runChat(cfg, request);
    return { status: 200, body: response };
  } catch (e) {
    if (e instanceof CopilotError) return { status: e.status, body: { error: e.message, kind: e.kind } };
    console.error('[copilot] unexpected error', e);
    return { status: 500, body: { error: 'The copilot hit an unexpected server error.', kind: 'unknown' } };
  }
}

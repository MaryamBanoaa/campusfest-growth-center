/**
 * Gemini adapter (generateContent REST API with function calling). A free Google AI Studio key is enough.
 *
 * Notes from the current API docs that shape this file:
 *  - the model turn is replayed VERBATIM so thought signatures stay attached to their function-call parts;
 *  - each functionResponse echoes the id of its functionCall;
 *  - model names move quickly, so when the configured model is not found the adapter lists the models the key
 *    can use and picks the newest general-purpose Flash model that supports generateContent.
 */
import { CopilotError, type ChatMessage, type ChatRequest, type ChatResponse, type ProviderConfig, type ToolCall } from '../types';
import { DEFAULT_GEMINI_MODEL } from './defaults';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const SYNTHETIC = 'synthetic-';
/** the model that last worked, per API key */
const discovered = new Map<string, string>();

/** Gemini's function schema is an OpenAPI subset: drop keywords it rejects. */
export function toGeminiSchema(schema: any): any {
  if (Array.isArray(schema)) return schema.map(toGeminiSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'additionalProperties' || k === '$schema') continue;
    out[k] = k === 'properties' ? Object.fromEntries(Object.entries(v as object).map(([pk, pv]) => [pk, toGeminiSchema(pv)])) : toGeminiSchema(v);
  }
  return out;
}

export function toContents(messages: ChatMessage[]): any[] {
  const out: any[] = [];
  let foreignPending = false;
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', parts: [{ text: m.content }] });
    else if (m.role === 'assistant') {
      const payload = m.raw?.provider === 'gemini' ? (m.raw.payload as any) : null;
      if (payload && Array.isArray(payload.parts) && payload.parts.length) {
        out.push({ role: 'model', parts: payload.parts });
        foreignPending = false;
      } else if (m.raw && m.raw.provider !== 'gemini') {
        const calls = m.toolCalls.length ? `\n[called: ${m.toolCalls.map((c) => `${c.name}(${JSON.stringify(c.input)})`).join('; ')}]` : '';
        out.push({ role: 'model', parts: [{ text: `${m.text}${calls}`.trim() || '(no text)' }] });
        foreignPending = m.toolCalls.length > 0;
      } else {
        const parts: any[] = [];
        if (m.text.trim()) parts.push({ text: m.text });
        for (const c of m.toolCalls) parts.push({ functionCall: { name: c.name, args: c.input, ...(c.id.startsWith(SYNTHETIC) ? {} : { id: c.id }) } });
        out.push({ role: 'model', parts: parts.length ? parts : [{ text: '(no text)' }] });
        foreignPending = false;
      }
    } else if (foreignPending) {
      out.push({ role: 'user', parts: [{ text: `[tool results]\n${m.results.map((r) => `${r.name}: ${JSON.stringify(r.content).slice(0, 6000)}`).join('\n')}` }] });
      foreignPending = false;
    } else {
      out.push({
        role: 'user',
        parts: m.results.map((r) => ({
          functionResponse: {
            ...(r.id.startsWith(SYNTHETIC) ? {} : { id: r.id }),
            name: r.name,
            response: r.isError ? { error: r.content } : r.content && typeof r.content === 'object' && !Array.isArray(r.content) ? r.content : { result: r.content },
          },
        })),
      });
    }
  }
  return out;
}

async function call(url: string, apiKey: string, init?: RequestInit): Promise<{ ok: boolean; status: number; json: any }> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey, ...(init?.headers ?? {}) } });
  } catch {
    throw new CopilotError('Could not reach the Gemini API. Check the network connection.', 'network', 502);
  }
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json };
}

function versionOf(name: string): number {
  const m = /gemini-(\d+(?:\.\d+)?)/.exec(name);
  return m ? Number(m[1]) : 0;
}

/**
 * Models this key can call, best first: general-purpose Flash models, stable releases before previews, newest
 * version first. Each Gemini model has its own free-tier quota, and older models are
 * withdrawn for new keys, so the adapter needs more than one candidate.
 */
async function listCandidates(apiKey: string): Promise<string[]> {
  const { ok, json } = await call(`${BASE}/models?pageSize=200`, apiKey);
  if (!ok || !Array.isArray(json?.models)) return [];
  const names = (json.models as any[])
    .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
    .map((m) => String(m.name).replace(/^models\//, ''))
    .filter((n) => /^gemini-\d/.test(n) && /flash/.test(n) && !/(lite|image|tts|audio|live|embedding|vision|thinking-exp|native)/.test(n));
  return names.sort((a, b) => Number(/preview|exp/.test(a)) - Number(/preview|exp/.test(b)) || versionOf(b) - versionOf(a));
}
let candidateCache: { key: string; models: string[] } | null = null;
/** models that answered 404 or ran out of quota in this process; tried last */
const benched = new Map<string, number>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Seconds the API asks us to wait (RetryInfo), capped. */
function retryDelayMs(json: any, fallback: number): number {
  const d = (json?.error?.details ?? []).find((x: any) => String(x?.['@type'] ?? '').endsWith('RetryInfo'))?.retryDelay;
  const secs = d ? parseFloat(String(d)) : NaN;
  return Number.isFinite(secs) ? Math.min(20000, Math.max(500, secs * 1000)) : fallback;
}

export async function chatGemini(cfg: ProviderConfig, req: ChatRequest): Promise<ChatResponse> {
  if (!cfg.apiKey) throw new CopilotError('No Gemini API key configured.', 'not_configured', 503);
  const body = {
    systemInstruction: { parts: [{ text: req.system }] },
    contents: toContents(req.messages),
    tools: [
      {
        functionDeclarations: req.tools.map((t) => ({
          name: t.name,
          description: t.description,
          ...(Object.keys(t.parameters.properties ?? {}).length ? { parameters: toGeminiSchema(t.parameters) } : {}),
        })),
      },
    ],
    toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
    generationConfig: { maxOutputTokens: 8192 },
  };

  const attempt = (model: string) => call(`${BASE}/models/${encodeURIComponent(model)}:generateContent`, cfg.apiKey as string, { method: 'POST', body: JSON.stringify(body) });

  // A pinned model (GEMINI_MODEL) is used as is, with retries. Otherwise: the model that last worked, then the
  // default alias, then every suitable model the key can see, skipping ones that are withdrawn or out of quota.
  const order: string[] = [];
  const add = (m: string | null | undefined) => m && !order.includes(m) && order.push(m);
  add(cfg.model || discovered.get(cfg.apiKey) || DEFAULT_GEMINI_MODEL);
  let listed = false;
  const extend = async () => {
    if (listed || cfg.model) return;
    listed = true;
    if (!candidateCache || candidateCache.key !== cfg.apiKey) candidateCache = { key: cfg.apiKey as string, models: await listCandidates(cfg.apiKey as string) };
    const now = Date.now();
    const fresh = candidateCache.models.filter((m) => (benched.get(m) ?? 0) < now);
    const stale = candidateCache.models.filter((m) => (benched.get(m) ?? 0) >= now);
    [...fresh, ...stale].forEach(add);
  };

  let model = order[0];
  let res = await attempt(model);
  const gone = new Set<string>();
  // If one model was busy and another was withdrawn, the busy one is the real reason the call failed.
  let busyFailure: { res: typeof res; model: string } | null = null;
  for (let tries = 0; !res.ok && tries < 8; tries++) {
    const transient = res.status === 503 || res.status === 500 || res.status === 429;
    if (transient) busyFailure = { res, model };
    if (!transient && res.status !== 404) break;
    // A busy model gets one quick retry before anything else.
    if (transient && tries === 0) {
      await sleep(retryDelayMs(res.json, 1500));
      res = await attempt(model);
      continue;
    }
    if (cfg.model) break; // pinned model: no fallback
    if (res.status === 404) gone.add(model);
    benched.set(model, Date.now() + (res.status === 404 ? 24 * 3600_000 : 60_000));
    await extend();
    const next = order[order.indexOf(model) + 1];
    if (next) {
      model = next;
      res = await attempt(model);
      continue;
    }
    // Every model has been tried. If some were only busy, wait once and go back to the first of those.
    const busy = order.find((m) => !gone.has(m));
    if (!busy || tries >= 6) break;
    await sleep(retryDelayMs(res.json, 8000));
    model = busy;
    res = await attempt(model);
  }
  if (!res.ok && res.status === 404 && busyFailure) ({ res, model } = busyFailure);
  if (res.ok && !cfg.model) discovered.set(cfg.apiKey, model);
  if (!res.ok) {
    const msg: string = res.json?.error?.message ?? `HTTP ${res.status}`;
    const status: string = res.json?.error?.status ?? '';
    if (res.status === 401 || res.status === 403 || status === 'PERMISSION_DENIED' || status === 'UNAUTHENTICATED' || (res.status === 400 && (res.json?.error?.details ?? []).some((d: any) => d?.reason === 'API_KEY_INVALID')))
      throw new CopilotError('The Gemini API key was rejected. Check GEMINI_API_KEY.', 'auth', 401);
    if (res.status === 429) throw new CopilotError(`Gemini quota reached for this key on every model tried (free-tier limits are per minute and per day; last tried ${model}). Wait a minute and try again.`, 'rate_limit', 429);
    if (res.status === 503 || res.status === 500) throw new CopilotError(`Gemini is overloaded right now (last tried ${model}). Try again in a minute.`, 'unavailable', 503);
    if (res.status === 404) throw new CopilotError(`Gemini model "${model}" is not available to this key. ${cfg.model ? 'Remove GEMINI_MODEL or set it to a model from your AI Studio model list.' : 'No usable Flash model was found for this key.'}`, 'bad_request', 404);
    if (res.status === 400) throw new CopilotError(`Gemini rejected the request: ${msg}`, 'bad_request', 400);
    throw new CopilotError(`Gemini API error ${res.status}: ${msg}`, 'unavailable', 502);
  }

  const cand = res.json?.candidates?.[0];
  const blocked = res.json?.promptFeedback?.blockReason;
  if (!cand) {
    return { provider: 'gemini', model, text: '', toolCalls: [], raw: { provider: 'gemini', model, payload: { role: 'model', parts: [] } }, stopReason: 'refusal', refusal: blocked ? `The request was blocked (${blocked}).` : 'The model returned no answer.' };
  }
  const parts: any[] = Array.isArray(cand.content?.parts) ? cand.content.parts : [];
  let text = '';
  const toolCalls: ToolCall[] = [];
  parts.forEach((p, i) => {
    if (p.functionCall) toolCalls.push({ id: p.functionCall.id ?? `${SYNTHETIC}${i}-${Math.random().toString(36).slice(2, 8)}`, name: p.functionCall.name, input: (p.functionCall.args ?? {}) as Record<string, unknown> });
    else if (typeof p.text === 'string' && !p.thought) text += p.text;
  });
  const fr: string = cand.finishReason ?? '';
  if (fr === 'MALFORMED_FUNCTION_CALL' || fr === 'UNEXPECTED_TOOL_CALL') throw new CopilotError('Gemini produced a malformed tool call. Please ask again.', 'unavailable', 502);
  const refused = ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'].includes(fr);
  const usage = res.json?.usageMetadata ?? {};
  return {
    provider: 'gemini',
    model: res.json?.modelVersion ?? model,
    text: text.trim(),
    toolCalls,
    // Replayed verbatim on the next request so thought signatures stay with their parts. Ids we invented are tagged so they are not echoed.
    raw: { provider: 'gemini', model, payload: { role: 'model', parts } },
    stopReason: refused ? 'refusal' : toolCalls.length ? 'tool_use' : fr === 'MAX_TOKENS' ? 'max_tokens' : fr === 'STOP' || fr === '' ? 'end' : 'other',
    refusal: refused ? `The model declined this request (${fr}).` : null,
    usage: { inputTokens: usage.promptTokenCount, outputTokens: usage.candidatesTokenCount, cachedInputTokens: usage.cachedContentTokenCount },
  };
}

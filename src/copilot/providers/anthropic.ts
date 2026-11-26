/**
 * Claude adapter, built on the official Anthropic SDK (Messages API, manual tool loop driven by the browser).
 *
 * Why a manual loop on the Messages API rather than Managed Agents or the SDK tool runner: the tools execute in the
 * user's browser against a browser-local database, each step crosses an HTTP boundary, writes need a human
 * confirmation, and the same loop must also run on Gemini.
 */
import Anthropic from '@anthropic-ai/sdk';
import { CopilotError, type ChatMessage, type ChatRequest, type ChatResponse, type ProviderConfig } from '../types';

import { DEFAULT_ANTHROPIC_MODEL } from './defaults';
/** Models that accept the server-side refusal fallback parameter. */
const FALLBACK_MODELS = /^claude-(opus-5|sonnet-5-5|fable-5)/;
/** Models that predate the `effort` control. */
const NO_EFFORT_MODELS = /^claude-(haiku-4|sonnet-4-5|opus-4-1|3-)/;

let fallbacksRejected = false;

const safeId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'call';

export function toMessages(messages: ChatMessage[]): Anthropic.Beta.BetaMessageParam[] {
  const out: Anthropic.Beta.BetaMessageParam[] = [];
  let foreignPending = false; // the previous assistant turn came from another provider: replay its tool exchange as text
  for (const m of messages) {
    if (m.role === 'user') {
      out.push({ role: 'user', content: m.content });
    } else if (m.role === 'assistant') {
      if (m.raw?.provider === 'anthropic' && Array.isArray(m.raw.payload)) {
        // Replay the provider's own blocks verbatim: thinking blocks must be passed back unchanged.
        out.push({ role: 'assistant', content: m.raw.payload as Anthropic.Beta.BetaContentBlockParam[] });
        foreignPending = false;
      } else if (m.raw) {
        const calls = m.toolCalls.length ? `\n[called: ${m.toolCalls.map((c) => `${c.name}(${JSON.stringify(c.input)})`).join('; ')}]` : '';
        out.push({ role: 'assistant', content: `${m.text}${calls}`.trim() || '(no text)' });
        foreignPending = m.toolCalls.length > 0;
      } else {
        const blocks: Anthropic.Beta.BetaContentBlockParam[] = [];
        if (m.text.trim()) blocks.push({ type: 'text', text: m.text });
        for (const c of m.toolCalls) blocks.push({ type: 'tool_use', id: safeId(c.id), name: c.name, input: c.input });
        out.push({ role: 'assistant', content: blocks.length ? blocks : '(no text)' });
        foreignPending = false;
      }
    } else if (foreignPending) {
      out.push({ role: 'user', content: `[tool results]\n${m.results.map((r) => `${r.name}: ${JSON.stringify(r.content).slice(0, 6000)}`).join('\n')}` });
      foreignPending = false;
    } else {
      out.push({
        role: 'user',
        content: m.results.map((r) => ({ type: 'tool_result' as const, tool_use_id: safeId(r.id), content: JSON.stringify(r.content), ...(r.isError ? { is_error: true } : {}) })),
      });
    }
  }
  return out;
}

export async function chatAnthropic(cfg: ProviderConfig, req: ChatRequest): Promise<ChatResponse> {
  // With no explicit key the SDK resolves credentials from the environment (ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, ...).
  const client = new Anthropic({ ...(cfg.apiKey ? { apiKey: cfg.apiKey } : {}), ...(cfg.browser ? { dangerouslyAllowBrowser: true } : {}) });
  const model = cfg.model || DEFAULT_ANTHROPIC_MODEL;
  const useFallbacks = FALLBACK_MODELS.test(model) && !fallbacksRejected;

  const build = (withFallbacks: boolean): Anthropic.Beta.MessageCreateParamsNonStreaming =>
    ({
      model,
      max_tokens: 16000,
      // Stable prefix (tools, then system) is cached; per-turn context lives in the user message.
      system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
      tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
      messages: toMessages(req.messages),
      ...(NO_EFFORT_MODELS.test(model) ? {} : { output_config: { effort: cfg.effort ?? 'medium' } }),
      // A safety decline is re-run on a fallback model inside the same call instead of dead-ending the chat.
      ...(withFallbacks ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
    }) as Anthropic.Beta.MessageCreateParamsNonStreaming;

  let response: Anthropic.Beta.BetaMessage;
  try {
    try {
      response = await client.beta.messages.create(build(useFallbacks));
    } catch (error) {
      if (useFallbacks && error instanceof Anthropic.BadRequestError) {
        // The account or platform may not accept the fallback parameter: retry once without it.
        response = await client.beta.messages.create(build(false));
        fallbacksRejected = true;
      } else throw error;
    }
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) throw new CopilotError('The Anthropic API key was rejected. Check ANTHROPIC_API_KEY.', 'auth', 401);
    if (error instanceof Anthropic.RateLimitError) throw new CopilotError('Claude is rate limited right now. Wait a moment and try again.', 'rate_limit', 429);
    if (error instanceof Anthropic.NotFoundError) throw new CopilotError(`Model "${model}" was not found for this API key. Set ANTHROPIC_MODEL to a model you have access to.`, 'bad_request', 404);
    if (error instanceof Anthropic.BadRequestError) throw new CopilotError(`Claude rejected the request: ${error.message}`, 'bad_request', 400);
    if (error instanceof Anthropic.APIConnectionError) throw new CopilotError('Could not reach the Anthropic API. Check the network connection.', 'network', 502);
    if (error instanceof Anthropic.APIError) throw new CopilotError(`Anthropic API error ${error.status ?? ''}: ${error.message}`, 'unavailable', 502);
    throw error;
  }

  let text = '';
  const toolCalls: ChatResponse['toolCalls'] = [];
  for (const block of response.content) {
    if (block.type === 'text') text += block.text;
    else if (block.type === 'tool_use') toolCalls.push({ id: block.id, name: block.name, input: (block.input ?? {}) as Record<string, unknown> });
  }
  const sr = response.stop_reason;
  const stopReason: ChatResponse['stopReason'] = sr === 'refusal' ? 'refusal' : toolCalls.length ? 'tool_use' : sr === 'max_tokens' ? 'max_tokens' : sr === 'end_turn' || sr === 'stop_sequence' ? 'end' : 'other';
  return {
    provider: 'anthropic',
    model: response.model,
    text: text.trim(),
    toolCalls,
    raw: { provider: 'anthropic', model: response.model, payload: response.content },
    stopReason,
    refusal: sr === 'refusal' ? (response.stop_details?.explanation ?? 'The model declined this request.') : null,
    usage: { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens, cachedInputTokens: response.usage.cache_read_input_tokens ?? undefined },
  };
}

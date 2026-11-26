/**
 * Provider-neutral conversation types. The agent loop (browser) speaks this format;
 * each provider adapter translates it to and from its own wire format.
 */

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema (object) for the tool's arguments */
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  };
}

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolResult {
  id: string;
  name: string;
  /** JSON-serialisable result returned to the model */
  content: unknown;
  isError?: boolean;
}

/** Opaque provider payload for an assistant turn, replayed verbatim to the same provider (thinking blocks, thought signatures). */
export interface RawTurn {
  provider: ProviderId;
  model?: string;
  payload: unknown;
}

export type ChatMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; text: string; toolCalls: ToolCall[]; raw?: RawTurn }
  | { role: 'tool'; results: ToolResult[] };

export type ProviderId = 'anthropic' | 'gemini';

export interface ProviderConfig {
  provider: ProviderId;
  apiKey?: string;
  model?: string;
  /** set when the adapter runs inside the user's browser with their own key */
  browser?: boolean;
  effort?: string;
}

export interface ChatRequest {
  system: string;
  tools: ToolSpec[];
  messages: ChatMessage[];
}

export interface ChatResponse {
  provider: ProviderId;
  model: string;
  text: string;
  toolCalls: ToolCall[];
  raw: RawTurn;
  stopReason: 'end' | 'tool_use' | 'max_tokens' | 'refusal' | 'other';
  /** populated when the provider declined the request */
  refusal?: string | null;
  usage?: { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number };
}

export interface CopilotStatus {
  configured: boolean;
  provider: ProviderId | null;
  model: string | null;
  accessCodeRequired: boolean;
}

export class CopilotError extends Error {
  status: number;
  kind: 'auth' | 'rate_limit' | 'bad_request' | 'unavailable' | 'not_configured' | 'network' | 'unknown';
  constructor(message: string, kind: CopilotError['kind'] = 'unknown', status = 500) {
    super(message);
    this.name = 'CopilotError';
    this.kind = kind;
    this.status = status;
  }
}

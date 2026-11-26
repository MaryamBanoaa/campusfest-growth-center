import { CopilotError, type ChatRequest, type ChatResponse, type ProviderConfig, type ProviderId } from '../types';
import { DEFAULT_ANTHROPIC_MODEL, DEFAULT_GEMINI_MODEL } from './defaults';

/** Run one model call. Adapters are loaded on demand so a deployment only pays for the provider it uses. */
export async function runChat(cfg: ProviderConfig, req: ChatRequest): Promise<ChatResponse> {
  if (cfg.provider === 'anthropic') return (await import('./anthropic')).chatAnthropic(cfg, req);
  if (cfg.provider === 'gemini') return (await import('./gemini')).chatGemini(cfg, req);
  throw new CopilotError(`Unknown provider "${String(cfg.provider)}".`, 'not_configured', 503);
}

export function defaultModel(provider: ProviderId): string {
  return provider === 'anthropic' ? DEFAULT_ANTHROPIC_MODEL : DEFAULT_GEMINI_MODEL;
}

export const PROVIDER_LABEL: Record<string, string> = { anthropic: 'Claude', gemini: 'Gemini', mock: 'Test double' };

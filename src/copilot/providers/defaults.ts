/** Default model per provider. Kept apart from the adapters so they can be loaded lazily. */
export const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-5';
/** Alias for the newest general-purpose Flash model; if a key cannot use it, the Gemini adapter discovers one. */
export const DEFAULT_GEMINI_MODEL = 'gemini-flash-latest';

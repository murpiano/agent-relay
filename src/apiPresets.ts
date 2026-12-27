/** Model IDs are discovered from the account, rather than pinned to a release. */
export const apiPresets = [
  { id: 'gemini-api', label: 'Gemini API', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { id: 'kimi-api', label: 'Kimi (Moonshot AI)', baseUrl: 'https://api.moonshot.ai/v1' },
  { id: 'grok-api', label: 'Grok', baseUrl: 'https://api.grok.com/v1' },
  { id: 'openrouter-api', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
  { id: 'ollama-api', label: 'Ollama', baseUrl: 'http://localhost:11434/v1' }
] as const;

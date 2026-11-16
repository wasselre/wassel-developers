// The AI client summary (owner, 2026-10-18): /api/client-summary and the saved
// summaries' worker /api/client-summary-worker (pg_cron, its own secret) may run, and
// the server may make exactly one kind of outbound request — a chat completion
// on Moonshot (Kimi K3) — with the KIMI_API_KEY server variable, only while the
// server variable APP_CLIENT_SUMMARY_ENABLED is 'true'.
//
// The caller resolves the facts under its own access and the model only
// narrates them (api/client-summary.ts). Nothing else is sent anywhere.

//
// Sales V1 S5: a Claude Haiku 5.5 option behind `provider`. It stays 'moonshot' (Kimi K3) until the
// comparison (scripts/ai-compare/client-summary.mjs) shows Haiku is as good and costs the same or less,
// and the owner switches it. With 'anthropic' the one allowed request is a POST to Anthropic's
// /v1/messages, made through the metered trackedAnthropic client (feature client_summary).
export const clientSummaryCapability = {
  enabled: true,
  apiPaths: ['/api/client-summary', '/api/client-summary-worker'],
  provider: 'moonshot' as 'moonshot' | 'anthropic',
  apiOrigin: 'https://api.moonshot.ai',
  chatPath: '/v1/chat/completions',
  model: 'kimi-k3',
  credentialEnvironmentVariable: 'KIMI_API_KEY',
  enableEnvironmentVariable: 'APP_CLIENT_SUMMARY_ENABLED',
  anthropic: {
    apiOrigin: 'https://api.anthropic.com',
    messagesPath: '/v1/messages',
    model: 'claude-haiku-5-5',
    effort: 'low' as const,
  },
};

type Capability = Pick<typeof clientSummaryCapability, 'enabled' | 'apiPaths' | 'apiOrigin' | 'chatPath'>
  & Partial<Pick<typeof clientSummaryCapability, 'provider' | 'anthropic'>>;

/** The route exists only while the reviewed capability is on. */
export function clientSummaryPathEnabled(path: string, config: Capability = clientSummaryCapability): boolean {
  return config.enabled && (config.apiPaths as readonly string[]).includes(path);
}

/** Server-only exception: one POST to the provider's chat endpoint, no query, no credentials in the URL. */
export function permitsClientSummaryAi(url: URL, method: string,
  enabled = typeof process !== 'undefined' && process.env?.APP_CLIENT_SUMMARY_ENABLED === 'true', config: Capability = clientSummaryCapability): boolean {
  if (!enabled || !config.enabled || method !== 'POST') return false;
  if (url.username || url.password || url.hash || url.search) return false;
  if (config.provider === 'anthropic' && config.anthropic) {
    return url.origin === config.anthropic.apiOrigin && url.pathname === config.anthropic.messagesPath;
  }
  if (url.origin !== config.apiOrigin) return false;
  return url.pathname === config.chatPath;
}

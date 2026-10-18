// The AI client summary (owner, 2026-10-18): /api/client-summary and the saved
// summaries' worker /api/client-summary-worker (pg_cron, its own secret) may run, and
// the server may make exactly one kind of outbound request — a chat completion
// on Moonshot (Kimi K3) — with the KIMI_API_KEY server variable, only while the
// server variable ALKHOYOOL_CLIENT_SUMMARY_ENABLED is 'true'.
//
// The caller resolves the facts under its own access and the model only
// narrates them (api/client-summary.ts). Nothing else is sent anywhere.

export const clientSummaryCapability = {
  enabled: true,
  apiPaths: ['/api/client-summary', '/api/client-summary-worker'],
  provider: 'moonshot',
  apiOrigin: 'https://api.moonshot.ai',
  chatPath: '/v1/chat/completions',
  model: 'kimi-k3',
  credentialEnvironmentVariable: 'KIMI_API_KEY',
  enableEnvironmentVariable: 'ALKHOYOOL_CLIENT_SUMMARY_ENABLED',
} as const;

type Capability = Pick<typeof clientSummaryCapability, 'enabled' | 'apiPaths' | 'apiOrigin' | 'chatPath'>;

/** The route exists only while the reviewed capability is on. */
export function clientSummaryPathEnabled(path: string, config: Capability = clientSummaryCapability): boolean {
  return config.enabled && (config.apiPaths as readonly string[]).includes(path);
}

/** Server-only exception: one POST to the provider's chat endpoint, no query, no credentials in the URL. */
export function permitsClientSummaryAi(url: URL, method: string,
  enabled = typeof process !== 'undefined' && process.env?.ALKHOYOOL_CLIENT_SUMMARY_ENABLED === 'true', config: Capability = clientSummaryCapability): boolean {
  if (!enabled || !config.enabled || method !== 'POST') return false;
  if (url.origin !== config.apiOrigin || url.username || url.password || url.hash || url.search) return false;
  return url.pathname === config.chatPath;
}

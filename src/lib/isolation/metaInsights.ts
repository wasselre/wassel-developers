// Meta's numbers in the app (owner, 2026-10-19; docs/ad-attribution.md).
//
// /api/meta-insights may run, and the server may make exactly these outbound
// requests — GETs on the bound ad account's own Graph edges — while the server
// variable ALKHOYOOL_META_INSIGHTS_ENABLED is 'true':
//   act_<id>                      the account's time zone and currency
//   act_<id>/campaigns|adsets|ads names, delivery status, budgets, issues
//   act_<id>/insights             the numbers
// Nothing is ever written to Meta (config/meta-ads.json writesEnabled stays
// false; api/_lib/meta/transport.ts refuses every non-GET Graph request).
// Who may start an import, and how often, is decided by the database
// (alk_meta_insights_claim, switched off until activated).
import { metaAds } from '../../../config/runtimeBindings.js';

export const metaInsightsCapability = {
  enabled: true,
  apiPaths: ['/api/meta-insights'],
  apiOrigin: 'https://graph.facebook.com',
  enableEnvironmentVariable: 'ALKHOYOOL_META_INSIGHTS_ENABLED',
  schedulerSecretVariable: 'META_INSIGHTS_SYNC_SECRET',
  edges: ['', 'campaigns', 'adsets', 'ads', 'insights'],
  params: ['fields', 'level', 'time_range', 'time_increment', 'date_preset', 'breakdowns', 'limit', 'after', 'appsecret_proof'],
} as const;

type Capability = Pick<typeof metaInsightsCapability, 'enabled' | 'apiPaths' | 'apiOrigin' | 'edges' | 'params'>;
type Binding = Pick<typeof metaAds, 'graphVersion' | 'adAccountId' | 'writesEnabled'>;

/** The route exists only while the reviewed capability is on. */
export function metaInsightsPathEnabled(path: string, config: Capability = metaInsightsCapability): boolean {
  return config.enabled && (config.apiPaths as readonly string[]).includes(path);
}

/** Server-only exception: GET the bound account's own edges, reviewed parameters only, each once. */
export function permitsMetaInsightsRead(url: URL, method: string,
  enabled = typeof process !== 'undefined' && process.env?.ALKHOYOOL_META_INSIGHTS_ENABLED === 'true',
  config: Capability = metaInsightsCapability, binding: Binding = metaAds): boolean {
  if (!enabled || !config.enabled || binding.writesEnabled !== false || method !== 'GET') return false;
  if (url.origin !== config.apiOrigin || url.username || url.password || url.hash) return false;
  const account = `/${binding.graphVersion}/act_${binding.adAccountId}`;
  if (!(config.edges as readonly string[]).some((edge) => url.pathname === (edge ? `${account}/${edge}` : account))) return false;
  const keys = [...url.searchParams.keys()];
  return keys.every((key) => (config.params as readonly string[]).includes(key)) && new Set(keys).size === keys.length;
}

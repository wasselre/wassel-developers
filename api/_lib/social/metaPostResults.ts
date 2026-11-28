// Platform contract: docs/marketing/platforms/meta.md §Insights (organic posts).
// Built to the published specification; provider responses in tests are synthetic.
import type { SupabaseClient } from '@supabase/supabase-js';
import { metaAds, socialAdapters } from '../../../config/runtimeBindings.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { registryAccount, registryConnection, type MetaOrganicAccount, type MetaPlatform } from './metaAccount.js';

export const META_RESULT_LIMIT = 50;
export const META_RESULT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export const FACEBOOK_RESULT_METRICS = ['post_media_view', 'post_total_media_view_unique', 'post_reactions_by_type_total', 'post_clicks'] as const;
export const INSTAGRAM_RESULT_METRICS = ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'total_interactions'] as const;
export const INSTAGRAM_STORY_RESULT_METRICS = ['views', 'reach', 'shares', 'total_interactions'] as const;
const RATE_LIMIT_CODES = new Set(['4', '17', '32', '613', '80001']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NUMERIC_ID = /^\d+$/;
const PAGE_POST_ID = /^\d+_\d+$/;
const METRIC_KEYS = ['views', 'reach', 'likes', 'comments', 'saves', 'shares', 'clicks', 'engagement'] as const;

export type MetaMetricKey = typeof METRIC_KEYS[number];
export type MetaMetrics = Record<MetaMetricKey, number | null>;
export type MetaReadErrorKind = 'expired' | 'permission' | 'rate_limit' | 'story_viewers' | 'unavailable';
export interface MetaReadError {
  kind: MetaReadErrorKind;
  code: string | null;
  message: string;
}
export interface MetaResultCandidate {
  publicationId: string;
  providerId: string;
  platform: MetaPlatform;
  placement: string;
  publishedAt: string;
  connectionId: string;
  externalId: string;
}
export type MetaParsedResult = { state: 'no_data' } | { state: 'ok'; metrics: MetaMetrics };

export interface MetaRefreshSummary {
  outcome: 'disabled' | 'ok';
  checked: number;
  updated: number;
  noData: number;
  errors: number;
  stopped: boolean;
  error?: MetaReadError;
}
export interface MetaResultsOptions {
  env?: Record<string, string | undefined>;
  configEnabled?: boolean;
  facebookConfigEnabled?: boolean;
  now?: () => number;
  fetch?: typeof fetch;
  resolveAccount?: (candidate: MetaResultCandidate) => Promise<MetaOrganicAccount>;
}
export interface MetaResultPermitOptions {
  env?: Record<string, string | undefined>;
  configEnabled?: boolean;
  facebookConfigEnabled?: boolean;
  db?: SupabaseClient;
  now?: () => number;
  findCandidate?: (objectId: string) => Promise<MetaResultCandidate | null>;
  permitConnection?: (candidate: MetaResultCandidate) => Promise<boolean>;
}

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

export function metaPostResultsEnabled(env: Record<string, string | undefined> = process.env, configEnabled = socialAdapters.metaPostResultsEnabled): boolean {
  return configEnabled === true && env.APP_META_POST_RESULTS_ENABLED === 'true';
}

/**
 * Facebook Page post results have their own two gates on top of the Meta results gates, because they need
 * `read_insights`, which the Facebook Login for Business configuration does not carry until this is offered.
 * While it is off, Instagram results run alone and `read_insights` is neither read nor required.
 */
export function metaFacebookPostResultsEnabled(
  env: Record<string, string | undefined> = process.env,
  configEnabled = socialAdapters.metaPostResultsEnabled,
  facebookConfigEnabled = socialAdapters.metaFacebookPostResultsEnabled,
): boolean {
  return metaPostResultsEnabled(env, configEnabled)
    && facebookConfigEnabled === true && env.APP_META_FACEBOOK_POST_RESULTS_ENABLED === 'true';
}

export function metaResultMetrics(platform: MetaPlatform, placement: string): readonly string[] | null {
  if (platform === 'facebook') return !/story/i.test(placement) ? FACEBOOK_RESULT_METRICS : null;
  if (/^(?:instagram_)?story$/i.test(placement)) return INSTAGRAM_STORY_RESULT_METRICS;
  return /^(?:(?:instagram_)?(?:feed|reels?|carousel))$/i.test(placement) ? INSTAGRAM_RESULT_METRICS : null;
}

export function parseMetaResultCandidate(value: unknown): MetaResultCandidate | null {
  const row = object(value);
  const publicationId = text(row.publication_id);
  const providerId = text(row.provider_id);
  const platform = text(row.platform);
  const placement = text(row.placement);
  const publishedAt = text(row.published_at);
  const connectionId = text(row.connection_id);
  const externalId = text(row.external_id);
  if (!publicationId || !UUID.test(publicationId) || !providerId || !connectionId || !UUID.test(connectionId)
    || !externalId || !NUMERIC_ID.test(externalId) || !placement || !publishedAt || !Number.isFinite(Date.parse(publishedAt))
    || (platform !== 'instagram' && platform !== 'facebook') || !metaResultMetrics(platform, placement)
    || (platform === 'facebook' ? !PAGE_POST_ID.test(providerId) || !providerId.startsWith(`${externalId}_`) : !NUMERIC_ID.test(providerId))) return null;
  return { publicationId, providerId, platform, placement, publishedAt, connectionId, externalId };
}

function candidateFromJob(job: unknown, publication: unknown): MetaResultCandidate | null {
  const j = object(job);
  const p = object(publication);
  const snapshot = object(j.snapshot);
  const destination = object(snapshot.destination);
  if (p.status !== 'published' || snapshot.platform !== p.platform
    || destination.bundle_account_id !== `inhouse:${String(destination.connection_id)}`) return null;
  return parseMetaResultCandidate({
    publication_id: j.publication_id, provider_id: j.provider_id, platform: p.platform,
    placement: p.placement, published_at: p.published_at,
    connection_id: destination.connection_id, external_id: destination.external_id,
  });
}

async function findCandidate(db: SupabaseClient, objectId: string): Promise<MetaResultCandidate | null> {
  const jobs = await db.from('app_instagram_jobs').select('publication_id,provider_id,snapshot')
    .eq('provider_id', objectId).eq('status', 'posted').eq('provider_status', 'POSTED').limit(2);
  if (jobs.error || jobs.data?.length !== 1) return null;
  const job = jobs.data[0]!;
  const publication = await db.from('mos_publications').select('platform,placement,published_at,status')
    .eq('id', job.publication_id).eq('status', 'published').single();
  if (publication.error || !publication.data) return null;
  return candidateFromJob(job, publication.data);
}

async function defaultPermitConnection(db: SupabaseClient, candidate: MetaResultCandidate): Promise<boolean> {
  const account = await registryConnection(candidate.platform, {
    db,
    referenceKey: candidate.publicationId,
    destination: { connection_id: candidate.connectionId, external_id: candidate.externalId },
  });
  return account.connectionId === candidate.connectionId && account.externalId === candidate.externalId;
}

function facebookResultsOn(options: { env?: Record<string, string | undefined>; configEnabled?: boolean; facebookConfigEnabled?: boolean }): boolean {
  return metaFacebookPostResultsEnabled(
    options.env ?? process.env,
    options.configEnabled ?? socialAdapters.metaPostResultsEnabled,
    options.facebookConfigEnabled ?? socialAdapters.metaFacebookPostResultsEnabled,
  );
}

function exactQuery(url: URL, metrics: readonly string[]): boolean {
  const keys = [...new Set(url.searchParams.keys())];
  return keys.length === 2 && keys.every(key => key === 'metric' || key === 'period')
    && url.searchParams.getAll('metric').length === 1 && url.searchParams.getAll('period').length === 1
    && url.searchParams.get('metric') === metrics.join(',') && url.searchParams.get('period') === 'lifetime';
}

export async function permitsMetaPostResults(url: URL, method: string, options: MetaResultPermitOptions = {}): Promise<boolean> {
  try {
    if (!metaPostResultsEnabled(options.env ?? process.env, options.configEnabled ?? socialAdapters.metaPostResultsEnabled)
      || method.toUpperCase() !== 'GET' || url.origin !== 'https://graph.facebook.com'
      || url.username || url.password || url.hash) return false;
    const version = metaAds.graphVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = url.pathname.match(new RegExp(`^/${version}/(\\d+(?:_\\d+)?)/insights$`));
    if (!match) return false;
    const objectId = match[1]!;
    const db = () => options.db ?? getServiceSupabase();
    const candidate = await (options.findCandidate ?? (id => findCandidate(db(), id)))(objectId);
    if (!candidate || candidate.providerId !== objectId
      || (candidate.platform === 'facebook' && !facebookResultsOn(options))
      || (options.now?.() ?? Date.now()) - Date.parse(candidate.publishedAt) > META_RESULT_WINDOW_MS
      || Date.parse(candidate.publishedAt) > (options.now?.() ?? Date.now())) return false;
    if (!exactQuery(url, metaResultMetrics(candidate.platform, candidate.placement)!)) return false;
    return await (options.permitConnection ?? (item => defaultPermitConnection(db(), item)))(candidate);
  } catch {
    return false;
  }
}

export function metaInsightsUrl(candidate: MetaResultCandidate): URL {
  const url = new URL(`https://graph.facebook.com/${metaAds.graphVersion}/${candidate.providerId}/insights`);
  url.searchParams.set('metric', metaResultMetrics(candidate.platform, candidate.placement)!.join(','));
  url.searchParams.set('period', 'lifetime');
  return url;
}

function metricNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 2147483647) {
    throw new Error('Meta returned an invalid metric value.');
  }
  return value;
}

function metricValue(item: Record<string, unknown>, reactions = false): number | null {
  const values = Array.isArray(item.values) ? item.values : [];
  const first = values.length ? object(values[0]) : null;
  const total = object(item.total_value);
  const value = first && 'value' in first ? first.value : total.value;
  if (!reactions) return metricNumber(value);
  if (value === null || value === undefined) return null;
  const counts = object(value);
  if (!Object.keys(counts).length) return 0;
  const sum = Object.values(counts).reduce<number>((total, entry) => total + (metricNumber(entry) ?? 0), 0);
  return metricNumber(sum);
}

export function parseMetaInsights(body: unknown, candidate: Pick<MetaResultCandidate, 'platform' | 'placement'>): MetaParsedResult {
  const data = object(body).data;
  if (!Array.isArray(data)) throw new Error('Meta returned an invalid insights response.');
  if (!data.length) return { state: 'no_data' };
  const names = metaResultMetrics(candidate.platform, candidate.placement)!;
  const byName = new Map<string, Record<string, unknown>>();
  for (const entry of data) {
    const item = object(entry);
    if (typeof item.name !== 'string' || byName.has(item.name)) throw new Error('Meta returned duplicate or invalid insights.');
    if (names.includes(item.name)) byName.set(item.name, item);
  }
  if (!byName.size) return { state: 'no_data' };
  const value = (name: string, reactions = false) => {
    const item = byName.get(name);
    return item ? metricValue(item, reactions) : null;
  };
  const metrics: MetaMetrics = candidate.platform === 'facebook' ? {
    views: value('post_media_view'), reach: value('post_total_media_view_unique'),
    likes: value('post_reactions_by_type_total', true), comments: null, saves: null,
    shares: null, clicks: value('post_clicks'), engagement: null,
  } : {
    views: value('views'), reach: value('reach'), likes: value('likes'), comments: value('comments'),
    saves: value('saved'), shares: value('shares'), clicks: null, engagement: value('total_interactions'),
  };
  return Object.values(metrics).some(item => item !== null) ? { state: 'ok', metrics } : { state: 'no_data' };
}

export function classifyMetaError(status: number, body: unknown, platform?: MetaPlatform): MetaReadError {
  const provider = object(object(body).error);
  const rawCode = provider.code;
  const code = typeof rawCode === 'number' || typeof rawCode === 'string' && /^\d+$/.test(rawCode) ? String(rawCode) : null;
  const providerMessage = text(provider.message) ?? text(object(body).message);
  const message = (providerMessage ?? `Meta insights request failed${status ? ` (HTTP ${status})` : ''}.`).slice(0, 500);
  if (code && RATE_LIMIT_CODES.has(code) || status === 429) return { kind: 'rate_limit', code, message };
  if (platform === 'instagram' && code === '10' && /not enough viewers/i.test(message)) return { kind: 'story_viewers', code, message };
  if (code === '190') return { kind: 'expired', code, message };
  if (code === '10' || code === '200') return { kind: 'permission', code, message };
  return { kind: 'unavailable', code, message };
}

function errorFromUnknown(error: unknown): MetaReadError {
  if (error && typeof error === 'object' && 'kind' in error && 'message' in error) return error as MetaReadError;
  const message = error instanceof Error ? error.message : 'Meta insights could not be read.';
  return /reconnect|token|registered|expired/i.test(message)
    ? { kind: 'expired', code: null, message }
    : { kind: 'unavailable', code: null, message };
}

export async function refreshMetaPostResults(db: SupabaseClient, options: MetaResultsOptions = {}): Promise<MetaRefreshSummary> {
  const disabled: MetaRefreshSummary = { outcome: 'disabled', checked: 0, updated: 0, noData: 0, errors: 0, stopped: false };
  if (!metaPostResultsEnabled(options.env ?? process.env, options.configEnabled ?? socialAdapters.metaPostResultsEnabled)) return disabled;
  const summary: MetaRefreshSummary = { outcome: 'ok', checked: 0, updated: 0, noData: 0, errors: 0, stopped: false };
  const rows = await db.rpc('app_meta_result_candidates', { p_limit: META_RESULT_LIMIT });
  if (rows.error) throw new Error('The Meta publications could not be read.');
  // Facebook Page posts are skipped while their own switch is off: reading them needs `read_insights`.
  const facebook = facebookResultsOn(options);
  const candidates = ((rows.data ?? []) as unknown[]).map(parseMetaResultCandidate)
    .filter((row): row is MetaResultCandidate => row !== null && (facebook || row.platform !== 'facebook'));
  const now = options.now ?? Date.now;
  const fetcher = options.fetch ?? fetch;
  const resolve = options.resolveAccount ?? (async (candidate: MetaResultCandidate) => registryAccount(candidate.platform, {
    db,
    referenceKey: candidate.publicationId,
    destination: { connection_id: candidate.connectionId, external_id: candidate.externalId },
  }));
  for (const candidate of candidates) {
    summary.checked += 1;
    const readAt = new Date(now()).toISOString();
    let state: 'ok' | 'no_data' | 'error' = 'error';
    let metrics: MetaMetrics | Record<string, never> = {};
    let failure: MetaReadError | null = null;
    try {
      const account = await resolve(candidate);
      if (account.connectionId !== candidate.connectionId || account.externalId !== candidate.externalId) {
        throw new Error('The selected Meta account needs reconnection.');
      }
      const response = await fetcher(metaInsightsUrl(candidate), {
        method: 'GET', headers: { Authorization: `Bearer ${account.token}` },
        signal: AbortSignal.timeout(15_000), redirect: 'manual',
      });
      const body = await response.json().catch(() => null);
      if (response.status < 200 || response.status >= 300) throw classifyMetaError(response.status, body, candidate.platform);
      const parsed = parseMetaInsights(body, candidate);
      state = parsed.state;
      if (parsed.state === 'ok') metrics = parsed.metrics;
    } catch (error) {
      failure = errorFromUnknown(error);
    }
    if (failure) {
      summary.errors += 1;
      if (failure.kind === 'rate_limit') {
        summary.stopped = true;
        summary.error = failure;
      }
    } else if (state === 'ok') summary.updated += 1;
    else summary.noData += 1;
    const saved = await db.rpc('app_meta_result_record', {
      p_publication_id: candidate.publicationId, p_provider_id: candidate.providerId,
      p_connection_id: candidate.connectionId, p_state: state, p_read_at: readAt,
      p_metrics: metrics, p_error: failure ?? {},
    });
    if (saved.error) throw new Error('The Meta result could not be saved.');
    if (summary.stopped) break;
  }
  return summary;
}

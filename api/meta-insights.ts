import { isolatedHandler } from './_lib/isolation.js';
/**
 * POST /api/meta-insights — import Meta's numbers now (docs/ad-attribution.md,
 * supabase/migrations/20261019230000_meta_insights.sql).
 *
 * Two callers:
 *  - pg_cron (job app-meta-insights, every 5 minutes while a run is due) with
 *    Authorization: Bearer META_INSIGHTS_SYNC_SECRET (the vault secret
 *    meta_insights_sync_secret);
 *  - «تحديث الآن» in Marketing → campaign → Ad leads, with the user's session:
 *    any Ad leads reader, at most once a minute whoever asks.
 * The database decides whether a run may start. The server only reads the bound
 * ad account (src/lib/isolation/metaInsights.ts); nothing is written to Meta.
 */
import type { IncomingMessage, ServerResponse } from 'http';
import { timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { AuthError, verifySupabaseJWT } from './_lib/auth.js';
import { makeServiceClient } from './_lib/serviceClient.js';
import { assertProjectUrl } from '../src/lib/isolation/policy.js';
import { metaInsightsCapability } from '../src/lib/isolation/metaInsights.js';
import { readNodeBodyLimited, PayloadTooLargeError, sendPayloadTooLarge } from './_lib/httpBody.js';
import { MetaMarketingClient } from './_lib/marketing/metaMarketingApi.js';
import { campaignMetaConfig, MetaConfigUnavailable } from './_lib/meta/managed.js';
import { metaAdAccountPickerEnabled } from '../src/lib/isolation/socialConnect.js';
import { runInsightsSync, type InsightsDb, type Trigger } from './_lib/meta/insights/sync.js';
import { closeDueHolds, settleMetaDailyRows } from './_lib/ads/billing.js';
import { chargeMetaClientFees } from './_lib/meta/clientFee.js';
import { runDueCampaignActions } from './_lib/marketingCampaigns/actions.js';
import type { ChangeClient } from './_lib/meta/management.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function schedulerCall(authorization: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 32 || !authorization) return false;
  const a = Buffer.from(authorization), b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

function userDatabase(authorization: string) {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) throw new AuthError(503, 'Authentication is not configured.');
  return createClient(assertProjectUrl(url), key, { auth: { persistSession: false }, global: { headers: { Authorization: authorization } } });
}

export function insightsDatabase(svc: NonNullable<ReturnType<typeof makeServiceClient>>, adAccountId: string | null = null,
  metaClient: (() => Promise<ChangeClient>) | null = null): InsightsDb {
  const call = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await svc.rpc(name, args);
    if (error) throw new Error(`Database ${name}: ${String(error.message ?? '').slice(0, 200)}`);
    return data as T;
  };
  return {
    claim: (trigger, user) => call('app_meta_insights_claim', { p_trigger: trigger, p_user: user }),
    store: async (lease, payload) => {
      await call('app_meta_insights_store', { p_lease: lease, p: payload });
      // B7, BW-12: with the picker on, record which ad account the stored objects came from, so an account
      // switch is blocked only by campaigns on that account.
      const objects = (payload as { objects?: unknown }).objects;
      if (adAccountId && metaAdAccountPickerEnabled() && Array.isArray(objects) && objects.length) {
        const ids = objects.map(item => (item as { meta_id?: unknown })?.meta_id).filter((id): id is string => typeof id === 'string');
        if (ids.length) await call('app_meta_objects_set_account', { p_lease: lease, p_ad_account: `act_${adAccountId}`, p_ids: ids });
      }
    },
    finish: async (lease, r) => {
      await call('app_meta_insights_finish', { p_lease: lease, p_status: r.status, p_since: r.since, p_until: r.until, p_counts: r.counts,
        p_warnings: r.warnings, p_error: r.error, p_retry_seconds: r.retrySeconds, p_backfilled_from: r.backfilledFrom });
    },
    afterCampaignDaily: async ({ rows }) => {
      await settleMetaDailyRows(svc, rows);
      // B23: Wassel's fee on a client-owned account's real spend; nothing happens while its switch is off.
      await chargeMetaClientFees(svc, rows);
    },
    afterImport: async () => {
      await call('app_marketing_rules_after_import', {});
      // Final settlement runs after every import, whether or not this window brought campaign rows: an ended
      // campaign usually delivers nothing in its last days. Errors stay per hold and never fail the import.
      try { await closeDueHolds(svc); } catch { /* retried on the next import */ }
      // Campaign changes a rule or the agent was allowed to make (docs/marketing/campaigns.md). They pass the same
      // management switches as a person's change; while those are off each waits with its reason.
      if (metaClient) {
        try { await runDueCampaignActions(svc, metaClient); } catch { /* retried on the next import */ }
      }
    },
  };
}

export async function handle(req: Request): Promise<Response> {
  if (req.method !== 'POST') return reply({ error: 'POST required' }, 405);
  if (new URL(req.url).search) return reply({ error: 'Unsupported request.' }, 400);
  if (process.env[metaInsightsCapability.enableEnvironmentVariable] !== 'true')
    return reply({ error: 'Importing Meta numbers is not switched on.', code: 'CAPABILITY_DISABLED' }, 503);
  const authorization = req.headers.get('authorization');
  let trigger: Trigger = 'schedule';
  let user: string | null = null;
  if (!schedulerCall(authorization, process.env[metaInsightsCapability.schedulerSecretVariable])) {
    try {
      await verifySupabaseJWT(req);
      const { data, error } = await userDatabase(authorization!).rpc('app_meta_insights_can_refresh');
      if (error) return reply({ error: error.code === '42501' ? 'Ad leads access is required.' : 'Unable to check access now.' }, error.code === '42501' ? 403 : 503);
      const allowed = data as { enabled?: boolean; user_id?: string } | null;
      if (!allowed?.enabled) return reply({ outcome: 'disabled' });
      trigger = 'manual';
      user = allowed.user_id ?? null;
    } catch (e) {
      if (e instanceof AuthError) return reply({ error: e.message }, e.status);
      return reply({ error: 'Unable to check access now.' }, 503);
    }
  }
  let cfg;
  try { cfg = await campaignMetaConfig(); } catch (error) {
    if (error instanceof MetaConfigUnavailable) return reply({ error: error.message }, error.status);
    return reply({ error: 'Meta settings do not match the approved account.' }, 503);
  }
  if (!cfg) return reply({ error: 'Meta is not configured on the server.' }, 503);
  const svc = makeServiceClient('api:meta-insights');
  if (!svc) return reply({ error: 'Server database settings are missing.' }, 500);
  const meta = new MetaMarketingClient(cfg);
  const result = await runInsightsSync({
    db: insightsDatabase(svc, cfg.adAccountId, async () => meta), trigger, user,
    meta: {
      accountId: cfg.adAccountId,
      account: () => meta.getAdAccount(),
      objects: (edge, fields) => meta.listObjects(edge, fields),
      insights: (params) => meta.insightRows(params),
    },
  });
  return reply(result, result.outcome === 'error' ? 502 : 200);
}

async function handler(nodeReq: IncomingMessage, nodeRes: ServerResponse): Promise<void> {
  let resp: Response;
  try {
    const headers = new Headers();
    for (const [k, v] of Object.entries(nodeReq.headers)) if (v) headers.set(k, Array.isArray(v) ? v.join(',') : v);
    if (nodeReq.method === 'POST') await readNodeBodyLimited(nodeReq, 1_024);
    resp = await handle(new Request(new URL(nodeReq.url ?? '/api/meta-insights', 'https://app.invalid'), { method: nodeReq.method, headers }));
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return sendPayloadTooLarge(nodeRes, err.limitBytes);
    resp = reply({ error: 'Import failed.' }, 500);
  }
  nodeRes.statusCode = resp.status;
  for (const [k, v] of resp.headers) nodeRes.setHeader(k, v);
  nodeRes.end(Buffer.from(await resp.arrayBuffer()));
}

export default isolatedHandler(handler);

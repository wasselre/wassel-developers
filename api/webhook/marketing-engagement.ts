/**
 * GET/POST /api/webhook/marketing-engagement — Meta's webhook for the company's Facebook Pages and Instagram accounts
 * (docs/marketing/engagement.md "Platforms"): new, edited, hidden and removed comments (Page `feed`, Instagram
 * `comments`) and private messages (`messages`), into Marketing «التفاعل».
 *
 *   GET   Meta's subscription check: echoes `hub.challenge` for APP_MKT_ENGAGEMENT_META_VERIFY_TOKEN.
 *   POST  Signed with the marketing Meta app's secret (`X-Hub-Signature-256`, APP_MKT_ENGAGEMENT_META_APP_SECRET),
 *         checked on the raw body before anything is read.
 *
 * Served only while `metaWebhookEnabled` is on (src/lib/isolation/marketingEngagement.ts, off); each event is filed
 * only while that platform's comments or messages switch is on, and only for an account Wassel holds. Writes are
 * idempotent on the platform's ids, so a failed write answers 503 and Meta retries.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { isolatedHandler } from '../_lib/isolation.js';
import { nodeRoute } from '../_lib/whatsappCloud/nodeRoute.js';
import { makeServiceClient } from '../_lib/serviceClient.js';
import { subscriptionAnswer, verifySignature } from '../_lib/whatsappCloud/webhook.js';
import { parseMetaWebhook } from '../_lib/engagement/platforms.js';
import { ENGAGEMENT_META_SECRET_ENV, ENGAGEMENT_META_VERIFY_ENV, engagementPlatformOn } from '../../src/lib/isolation/marketingEngagement.js';

export const config = { runtime: 'nodejs', maxDuration: 30, regions: ['bom1'] };

/** The accounts Wassel holds at Meta, by their Meta id. A Page may be stored under `meta` or `facebook`. */
async function accounts(db: SupabaseClient): Promise<Map<string, string>> {
  const { data, error } = await db.from('app_social_connections').select('id,platform,account_kind,external_id')
    .in('platform', ['meta', 'facebook', 'instagram']).in('account_kind', ['page', 'ig_account']).neq('health', 'revoked');
  if (error) throw new Error(error.message);
  const map = new Map<string, string>();
  for (const row of (data ?? []) as { id: string; account_kind: string; external_id: string }[]) {
    map.set(`${row.account_kind === 'ig_account' ? 'instagram' : 'facebook'}:${row.external_id}`, row.id);
  }
  return map;
}

async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === 'GET') {
    const answer = subscriptionAnswer(url.searchParams, process.env[ENGAGEMENT_META_VERIFY_ENV]);
    return answer.status === 200 ? new Response(answer.body, { status: 200 }) : new Response('forbidden', { status: 403 });
  }
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const raw = new Uint8Array(await req.arrayBuffer());
  if (!(await verifySignature(raw, req.headers.get('x-hub-signature-256'), process.env[ENGAGEMENT_META_SECRET_ENV]))) {
    return new Response('bad signature', { status: 401 });
  }
  let body: unknown;
  try { body = JSON.parse(new TextDecoder().decode(raw)); } catch { return new Response('bad body', { status: 400 }); }
  const db = makeServiceClient('api:webhook-marketing-engagement');
  if (!db) return new Response('unavailable', { status: 503 });
  try {
    const held = await accounts(db);
    const threads = parseMetaWebhook(body, (platform, accountId) => held.get(`${platform}:${accountId}`) ?? null)
      .filter((t) => engagementPlatformOn(t.platform, t.kind === 'message' ? 'messages' : 'comments'));
    for (const thread of threads) {
      const { error } = await db.rpc('app_mkt_eng_ingest', { p: thread });
      if (error) throw new Error(error.message);
    }
    return new Response(JSON.stringify({ filed: threads.length }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (err) {
    console.error('[webhook.marketing-engagement]', err instanceof Error ? err.message : String(err));
    return new Response('retry', { status: 503 });
  }
}

export default isolatedHandler(nodeRoute(handler));

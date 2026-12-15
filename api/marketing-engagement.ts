/**
 * POST /api/marketing-engagement — the server's part of Marketing «التفاعل» (docs/marketing/engagement.md).
 *
 *   { action: 'reply',     threadId, text, parentId? }       answer on the platform        Marketing engagement.reply
 *   { action: 'hide',      itemId, hide }                    hide or show a comment          engagement.moderate
 *   { action: 'analyse',   clientId?, projectId?, platform? } read up to 40 opinions with AI engagement.analysis_run
 *   { action: 'summarise', clientId?, projectId?, platform?, from, to }  write the period's summary  engagement.analysis_run
 *   { action: 'sync',      platform }                        read recent posts' comments    engagement.inbox
 *   { action: 'tick' }   with Authorization: Bearer APP_MKT_ENGAGEMENT_TICK_SECRET (the timer app-mkt-eng-tick, behind the
 *                        capability's tickEnabled): poll the switched-on platforms and read new arrivals while the
 *                        company reads on arrival.
 *
 * Each permission is checked here and again by the database function, under the caller's own access, which also keeps
 * every client's work apart. Platform requests leave only with their switch on (src/lib/isolation/marketingEngagement.ts,
 * all off) and through the network guard; AI only with the company's own switch, inside the AI budget
 * (feature `marketing_research`).
 */
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { withAuth, jsonError, jsonOk } from './_lib/auth.js';
import { callerSupabase, requirePermission } from './_lib/workspaceAccess.js';
import { makeServiceClient } from './_lib/serviceClient.js';
import { isolatedHandler } from './_lib/isolation.js';
import { nodeRoute } from './_lib/whatsappCloud/nodeRoute.js';
import { isAiBudgetRefusal, trackedAnthropic } from './_lib/aiUsage.js';
import { freshConnectionToken } from './_lib/connect/freshToken.js';
import {
  ENGAGEMENT_TICK_SECRET_ENV, engagementPlatformOn, engagementTickOn, marketingEngagementCapability as cap, tickNote,
} from '../src/lib/isolation/marketingEngagement.js';
import {
  commentsRequest, EngagementOff, hideRequest, insideMessagingWindow, parseComments, replyRequest, send, type IngestThread,
  accountForPost, type SyncAccount, type SyncPost,
} from './_lib/engagement/platforms.js';
import { AnsweredUnusable, countsAsTry, DIGEST_SYSTEM, DigestSchema, digestPrompt, keepAsked, READ_SYSTEM, readPrompt, ReadingsSchema, type DigestInput } from './_lib/engagement/analysis.js';

export const config = { runtime: 'nodejs', maxDuration: 120, regions: ['bom1'] };

type Body = Record<string, unknown>;
const PLATFORMS = ['facebook', 'instagram', 'linkedin', 'x', 'tiktok'] as const;
type Platform = (typeof PLATFORMS)[number];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (v: unknown) => (typeof v === 'string' && UUID.test(v) ? v : null);

/** A database refusal (`code: text`, SQLSTATE WS4xx) keeps its status and code for the browser's wording. */
function dbError(error: { message?: string; code?: string }): Response {
  const code = String(error.message ?? '').split(':')[0]?.trim() || 'database_error';
  const status = /^WS4\d\d$/.test(error.code ?? '') ? Number(error.code!.slice(2)) : 500;
  return new Response(JSON.stringify({ error: error.message ?? 'database error', reason: status === 500 ? 'database_error' : code }), { status, headers: { 'Content-Type': 'application/json' } });
}
const refuse = (status: number, reason: string, message: string) =>
  new Response(JSON.stringify({ error: message, reason }), { status, headers: { 'Content-Type': 'application/json' } });

function service(): SupabaseClient {
  const db = makeServiceClient('api:marketing-engagement');
  if (!db) throw new Error('service client unavailable');
  return db;
}

async function account(db: SupabaseClient, connectionId: string): Promise<{ external_id: string; account_kind: string } | null> {
  const { data } = await db.from('app_social_connections').select('external_id,account_kind').eq('id', connectionId).maybeSingle();
  return data as { external_id: string; account_kind: string } | null;
}

// ---------------------------------------------------------------- reply and hide
async function reply(req: Request, body: Body): Promise<Response> {
  await requirePermission(req, [['marketing', 'engagement.reply']]);
  const threadId = id(body.threadId);
  if (!threadId || typeof body.text !== 'string') return jsonError(400, 'threadId and text are required');
  const caller = callerSupabase(req);
  // The switch first, so nothing is recorded as queued for a platform that cannot send.
  const { data: thread, error: readError } = await caller.rpc('app_mkt_eng_thread', { p_thread: threadId });
  if (readError) return dbError(readError);
  const t = thread as { platform: Platform; kind: 'comment' | 'message'; last_in_at: string | null };
  const action = t.kind === 'message' ? 'messages' : 'reply';
  if (!engagementPlatformOn(t.platform, action)) return refuse(503, 'not_enabled', 'Replying on this platform is not switched on for this company.');
  if (t.kind === 'message' && (t.platform === 'facebook' || t.platform === 'instagram') && !insideMessagingWindow(t.last_in_at)) {
    return refuse(409, 'outside_window', 'More than 24 hours have passed since this person last wrote, so the platform no longer accepts a reply.');
  }
  const { data: prep, error } = await caller.rpc('app_mkt_eng_reply_prepare', { p_thread: threadId, p_body: body.text, p_parent: id(body.parentId) });
  if (error) return dbError(error);
  const p = prep as { item_id: string; platform: Platform; kind: 'comment' | 'message'; connection_id: string; thread_external_id: string; reply_to: string | null;
    person_external_id: string | null; post_external_id: string | null; body: string };
  const db = service();
  const record = async (state: 'sent' | 'failed' | 'unclear', externalId: string | null, err: string | null) => {
    const { error: e } = await db.rpc('app_mkt_eng_send_result', { p_item: p.item_id, p_state: state, p_external_id: externalId, p_error: err });
    if (e) console.error('[marketing-engagement] result not saved', e.message);
  };
  try {
    const acct = await account(db, p.connection_id);
    if (!acct) { await record('failed', null, 'not_connected'); return refuse(409, 'reconnect', 'The account this arrived on is no longer connected. Reconnect it, then try again.'); }
    const token = await freshConnectionToken(db, p.connection_id);
    const request = replyRequest({ platform: p.platform, kind: p.kind, replyTo: p.reply_to, threadExternalId: p.thread_external_id, postExternalId: p.post_external_id,
      personExternalId: p.person_external_id, accountExternalId: acct.external_id, text: p.body }, token);
    const { outcome } = await send(request);
    const reason = outcome.state === 'sent' ? null : failReason('reply', outcome.state === 'unclear' ? 'no_answer' : 'refused', outcome.error);
    await record(outcome.state, outcome.externalId ?? null, reason);
    return jsonOk({ state: outcome.state, error: reason });
  } catch (err) {
    const off = err instanceof EngagementOff;
    const reconnect = err instanceof Error && err.name === 'RefreshConnectionError';
    await record('failed', null, off ? 'switched_off' : failReason('reply', reconnect ? 'reconnect' : 'failed', err instanceof Error ? err.message : String(err)));
    if (off) return refuse(503, 'not_enabled', 'Replying on this platform is not switched on for this company.');
    return refuse(reconnect ? 409 : 502, reconnect ? 'reconnect' : 'not_sent', reconnect ? 'The account needs reconnecting before Wassel can reply from it.' : 'The reply was not sent. Try again.');
  }
}

/**
 * The reason a reply or hide keeps when it did not go through: a fixed word people may read, never the platform's or
 * the server's own text (that is logged here). The database also turns anything else into 'failed'.
 */
type FailReason = 'switched_off' | 'not_connected' | 'reconnect' | 'refused' | 'no_answer' | 'failed';
function failReason(what: string, reason: FailReason, detail?: string | null): FailReason {
  if (detail) console.error(`[marketing-engagement] ${what} ${reason}`, detail);
  return reason;
}

async function hide(req: Request, body: Body): Promise<Response> {
  await requirePermission(req, [['marketing', 'engagement.moderate']]);
  const itemId = id(body.itemId);
  if (!itemId) return jsonError(400, 'itemId is required');
  const want = body.hide !== false;
  const caller = callerSupabase(req);
  const { data: prep, error } = await caller.rpc('app_mkt_eng_hide_prepare', { p_item: itemId, p_hide: want });
  if (error) return dbError(error);
  const p = prep as { unchanged?: boolean; platform: Platform; connection_id: string; comment_external_id: string; post_external_id: string | null };
  if (p.unchanged) return jsonOk({ state: 'sent' });
  const db = service();
  const record = async (errText: string | null) => {
    const { error: e } = await db.rpc('app_mkt_eng_hide_result', { p_item: itemId, p_hidden: want, p_error: errText });
    if (e) console.error('[marketing-engagement] hide result not saved', e.message);
  };
  if (!engagementPlatformOn(p.platform, 'hide')) { await record('switched_off'); return refuse(503, 'not_enabled', 'Hiding comments on this platform is not switched on for this company.'); }
  try {
    const acct = await account(db, p.connection_id);
    if (!acct) { await record('not_connected'); return refuse(409, 'reconnect_hide', 'The account is no longer connected.'); }
    const token = await freshConnectionToken(db, p.connection_id);
    const { outcome } = await send(hideRequest(p.platform, p.comment_external_id, want, acct.external_id, p.post_external_id, token));
    // Unclear: the comment may have changed; the next sync or webhook says what it is.
    const reason = outcome.state === 'sent' ? null : failReason('hide', outcome.state === 'unclear' ? 'no_answer' : 'refused', outcome.error);
    await record(reason);
    return jsonOk({ state: outcome.state, error: reason });
  } catch (err) {
    const off = err instanceof EngagementOff;
    const reconnect = err instanceof Error && err.name === 'RefreshConnectionError';
    await record(off ? 'switched_off' : failReason('hide', reconnect ? 'reconnect' : 'failed', err instanceof Error ? err.message : String(err)));
    if (off) return refuse(503, 'not_enabled', 'Hiding comments on this platform is not switched on for this company.');
    if (reconnect) return refuse(409, 'reconnect_hide', 'The account needs reconnecting before Wassel can change this comment.');
    return refuse(502, 'not_changed', 'The comment was not changed. Try again.');
  }
}

// ---------------------------------------------------------------- AI reading
function budgetRefusal(err: unknown): Response | null {
  if (!isAiBudgetRefusal(err)) return null;
  const reason = err.reason;
  const message = reason === 'budget_reached' ? 'This month\'s AI limit is reached. An admin can raise it in Settings > AI use.'
    : reason === 'hourly_cap' ? 'Reading reached its limit for this hour. Try again later.'
    : reason === 'feature_paused' ? 'AI reading is paused after the provider refused calls. Tell your system administrator.'
    : reason === 'feature_not_offered' ? 'Reading opinions with AI is not in your plan. Ask Wassel.'
    : 'The AI balance could not be checked just now. Try again shortly.';
  return new Response(JSON.stringify({ error: message, reason, retryAt: err.retryAt ?? null }), { status: 409, headers: { 'Content-Type': 'application/json' } });
}

function anthropic(userId: string | null, operation: string): Anthropic | null {
  const apiKey = process.env[cap.credentialEnvironmentVariable];
  if (!apiKey) return null;
  return trackedAnthropic(new Anthropic({ apiKey, maxRetries: 1, timeout: 100_000 }), {
    area: 'internal', callSite: 'api/marketing-engagement', operation, feature: 'marketing_research', entityKind: 'marketing_engagement', userId,
  });
}

async function structured<T>(client: Anthropic, model: string, system: string, schema: import('zod').ZodType<T>, text: string, maxTokens: number): Promise<T> {
  const res = await client.messages.create({
    model, max_tokens: maxTokens, system,
    output_config: { format: zodOutputFormat(schema as never) },
    messages: [{ role: 'user', content: [{ type: 'text', text }] }],
  } as Anthropic.MessageCreateParamsNonStreaming);
  if (res.stop_reason === 'refusal') throw new AnsweredUnusable('refused');
  if (res.stop_reason === 'max_tokens') throw new AnsweredUnusable('cut_off');
  const out = res.content.find((b): b is Anthropic.TextBlock => b.type === 'text')?.text ?? '';
  try { return schema.parse(JSON.parse(out)); } catch { throw new AnsweredUnusable('unreadable'); }
}

const filters = (body: Body) => ({ client_id: id(body.clientId), project_id: id(body.projectId),
  platform: typeof body.platform === 'string' && (PLATFORMS as readonly string[]).includes(body.platform) ? body.platform : null });

/**
 * One batch: read, ask, save. The batch is read under the caller (their clients and inbox) or the scheduler; the
 * readings are always saved by the server (`writer`, the service role): only ids from that batch are saved.
 */
async function readBatch(db: SupabaseClient, client: Anthropic, p: Record<string, unknown>, writer: SupabaseClient = db, timer = false): Promise<{ read: number; asked: number; remaining: number } | Response> {
  const { data, error } = await db.rpc('app_mkt_eng_analysis_batch', { p });
  if (error) return dbError(error);
  const batch = data as { remaining: number; items: { id: string; body: string; platform: string; kind: string; post: string; project: string | null }[] };
  if (!batch.items.length) return { read: 0, asked: 0, remaining: 0 };
  const ids = batch.items.map((i) => i.id);
  // What was sent and is still unread waits 10 minutes before the timer resends it, and the timer gives up after the
  // AI answered 3 of the timer's own calls without reading it (app_mkt_eng_read_tried), so it cannot spend the budget
  // again and again. An answer that was paid for but unusable counts; a call that got no answer (network, timeout,
  // overload) only delays; a budget refusal sent nothing. A person's own read never counts toward the timer's tries.
  const tried = (err: unknown) => writer.rpc('app_mkt_eng_read_tried', { p_ids: ids, p_counts: countsAsTry(timer, err) });
  let result: import('zod').infer<typeof ReadingsSchema>;
  try {
    result = await structured(client, cap.readModel, READ_SYSTEM, ReadingsSchema, readPrompt(batch.items), 8_000);
  } catch (err) {
    if (!isAiBudgetRefusal(err)) await tried(err);
    throw err;
  }
  const readings = keepAsked(result.readings, new Set(ids));
  const { data: n, error: applyError } = await writer.rpc('app_mkt_eng_analysis_apply', { p_readings: readings });
  await tried(null);
  if (applyError) return dbError(applyError);
  return { read: Number(n ?? 0), asked: ids.length, remaining: Math.max(0, batch.remaining - batch.items.length) };
}

async function analyse(req: Request, body: Body, userId: string): Promise<Response> {
  await requirePermission(req, [['marketing', 'engagement.analysis_run']]);
  const client = anthropic(userId, 'read');
  if (!client) return refuse(503, 'not_configured', 'AI reading is not set up on this server yet. Tell your system administrator.');
  try {
    const out = await readBatch(callerSupabase(req), client, filters(body), service());
    return out instanceof Response ? out : jsonOk(out);
  } catch (err) {
    const refused = budgetRefusal(err);
    if (refused) return refused;
    console.error('[marketing-engagement] read', err instanceof Error ? err.message : String(err));
    return refuse(502, 'not_read', 'The comments could not be read just now. Try again.');
  }
}

async function summarise(req: Request, body: Body, userId: string): Promise<Response> {
  await requirePermission(req, [['marketing', 'engagement.analysis_run']]);
  const from = typeof body.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.from) ? body.from : null;
  const to = typeof body.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.to) ? body.to : null;
  if (!from || !to) return jsonError(400, 'from and to are required');
  const client = anthropic(userId, 'summary');
  if (!client) return refuse(503, 'not_configured', 'AI reading is not set up on this server yet. Tell your system administrator.');
  const caller = callerSupabase(req);
  const p = { ...filters(body), from, to };
  const [{ data: counts, error: e1 }, { data: sample, error: e2 }, { data: settings, error: e3 }] = await Promise.all([
    caller.rpc('app_mkt_eng_analysis', { p }), caller.rpc('app_mkt_eng_digest_sample', { p }), caller.rpc('app_mkt_eng_me')]);
  if (e1 || e2 || e3) return dbError((e1 ?? e2 ?? e3)!);
  if (!(settings as { settings: { analysis_enabled: boolean } }).settings.analysis_enabled) {
    return refuse(409, 'mkt_eng_analysis_off', 'Reading opinions with AI is off for this company.');
  }
  const c = counts as DigestInput & { total: number; covers: string[]; reader: string | null };
  if (!c.total) return refuse(409, 'nothing_to_summarise', 'Nothing was said in this period.');
  try {
    const digest = await structured(client, cap.summaryModel, DIGEST_SYSTEM, DigestSchema,
      digestPrompt({ ...c, from, to, sample: sample as DigestInput['sample'] }), 4_000);
    // Saved by the server, under the clients and the person the caller's own analysis read reported.
    const { data: saved, error } = await service().rpc('app_mkt_eng_digest_save', { p: { ...p, summary_ar: digest.summary_ar, summary_en: digest.summary_en,
      points: digest.points, item_count: c.total, covers: c.covers, created_by: c.reader } });
    if (error) return dbError(error);
    return jsonOk({ digest, saved });
  } catch (err) {
    const refused = budgetRefusal(err);
    if (refused) return refused;
    console.error('[marketing-engagement] summary', err instanceof Error ? err.message : String(err));
    return refuse(502, 'not_written', 'The summary could not be written just now. Try again.');
  }
}

// ---------------------------------------------------------------- sync (platforms without a webhook, and backfill)
async function syncPlatform(db: SupabaseClient, platform: Platform): Promise<{ posts: number; threads: number; added: number; failed: number; no_account: number }> {
  const { data, error } = await db.rpc('app_mkt_eng_sync_targets', { p_platform: platform });
  if (error) throw new Error(error.message);
  const targets = data as { accounts: SyncAccount[]; posts: SyncPost[] };
  const result = { posts: 0, threads: 0, added: 0, failed: 0, no_account: 0 };
  const tokens = new Map<string, string>();
  for (const post of targets.posts.slice(0, 30)) {
    const acct = accountForPost(platform, targets.accounts, post);
    if (!acct) { result.no_account += 1; continue; }
    result.posts += 1;
    if (!tokens.has(acct.id)) tokens.set(acct.id, await freshConnectionToken(db, acct.id));
    const { outcome, body } = await send(commentsRequest(platform, post.external_id, acct.external_id, tokens.get(acct.id)!));
    if (outcome.state !== 'sent') { result.failed += 1; continue; }
    for (const thread of parseComments(platform, body, { connectionId: acct.id, accountExternalId: acct.external_id, post: post.external_id }) as IngestThread[]) {
      const { data: ingested, error: ingestError } = await db.rpc('app_mkt_eng_ingest', { p: thread });
      if (ingestError) { result.failed += 1; continue; }
      result.threads += 1;
      result.added += ((ingested as { added: string[] }).added ?? []).length;
    }
  }
  return result;
}

async function sync(req: Request, body: Body): Promise<Response> {
  await requirePermission(req, [['marketing', 'engagement.inbox']]);
  const platform = body.platform as Platform;
  if (!(PLATFORMS as readonly string[]).includes(platform)) return jsonError(400, 'platform is required');
  if (!engagementPlatformOn(platform, 'comments')) return refuse(503, 'not_enabled', 'Reading comments from this platform is not switched on for this company.');
  try {
    return jsonOk(await syncPlatform(service(), platform));
  } catch (err) {
    if (err instanceof EngagementOff) return refuse(503, 'not_enabled', 'Reading comments from this platform is not switched on for this company.');
    console.error('[marketing-engagement] sync', platform, err instanceof Error ? err.message : String(err));
    return refuse(502, 'not_synced', 'Comments could not be read just now. Try again.');
  }
}

function bearerMatches(header: string | null, secret: string | undefined): boolean {
  if (!secret || !header?.startsWith('Bearer ')) return false;
  const a = new TextEncoder().encode(header.slice(7)); const b = new TextEncoder().encode(secret);
  if (a.length !== b.length) return false;
  let diff = 0; for (let i = 0; i < a.length; i += 1) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/**
 * The timer's call (app-mkt-eng-tick, only while app_mkt_eng_due()). Polls the switched-on platforms at most every 5
 * minutes and reads new arrivals (up to 3 batches of 40, none started after 50 s) while the company reads on arrival, then tells the timer when
 * to call again (tickNote). With the switch off it answers 503 and parks the timer for an hour.
 */
async function tick(req: Request): Promise<Response> {
  const started = Date.now();
  if (!bearerMatches(req.headers.get('authorization'), process.env[ENGAGEMENT_TICK_SECRET_ENV])) return jsonError(401, 'unauthorized');
  const db = service();
  const note = (outcome: Parameters<typeof tickNote>[0]) => db.rpc('app_mkt_eng_tick_note', { p: tickNote(outcome) });
  if (!engagementTickOn()) {
    await note({ switchOn: false, polled: false, pollingOn: false, read: 'off' });
    return refuse(503, 'not_enabled', 'The Engagement timer is not switched on for this company.');
  }
  const polling = PLATFORMS.filter((platform) => engagementPlatformOn(platform, 'comments'));
  const { data: state } = await db.from('app_mkt_eng_tick_state').select('synced_at').maybeSingle();
  const syncedAt = (state as { synced_at: string | null } | null)?.synced_at;
  const pollDue = polling.length > 0 && (!syncedAt || Date.now() - Date.parse(syncedAt) >= 5 * 60_000);
  const synced: Record<string, unknown> = {};
  if (pollDue) {
    for (const platform of polling) {
      try { synced[platform] = await syncPlatform(db, platform); } catch (err) {
        // People see a fixed reason; the message stays in the server log.
        console.error('[marketing-engagement] tick sync', platform, err instanceof Error ? err.message : String(err));
        synced[platform] = { error: 'failed' };
      }
    }
  }
  let read: Parameters<typeof tickNote>[0]['read'] = 'done';
  let readCount = 0;
  const { data: settings } = await db.from('app_mkt_eng_settings').select('analysis_enabled, analysis_on_arrival').eq('singleton', true).maybeSingle();
  const reads = Boolean((settings as { analysis_enabled?: boolean; analysis_on_arrival?: boolean } | null)?.analysis_enabled
    && (settings as { analysis_on_arrival?: boolean }).analysis_on_arrival);
  const client = reads ? anthropic(null, 'read_on_arrival') : null;
  if (!reads) read = 'done';
  else if (!client) read = 'off';
  else {
    try {
      // Up to 3 batches, none started 50 s after the request began (polling counts), so the call ends well inside 120 s.
      for (let round = 0; round < 3 && Date.now() - started < 50_000; round += 1) {
        const out = await readBatch(db, client, {}, db, true);
        if (out instanceof Response) { read = 'failed'; break; }
        readCount += out.read;
        // A batch the AI answered without a single reading rests like a failure.
        if (out.asked > 0 && out.read === 0) { read = 'failed'; break; }
        if (out.asked === 0 || out.remaining === 0) { read = 'done'; break; }
        read = 'more';
      }
    } catch (err) {
      read = isAiBudgetRefusal(err) ? 'budget' : 'failed';
      if (read === 'failed') console.error('[marketing-engagement] tick read', err instanceof Error ? err.message : String(err));
    }
  }
  await note({ switchOn: true, polled: pollDue, pollingOn: polling.length > 0, read, lastSync: synced });
  return jsonOk({ synced, read: { state: read, count: readCount } });
}

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  let body: Body;
  try { body = (await req.clone().json()) as Body; } catch { return jsonError(400, 'invalid JSON body'); }
  if (body.action === 'tick') return tick(req);
  return withAuth(req, async (user) => {
    switch (body.action) {
      case 'reply': return reply(req, body);
      case 'hide': return hide(req, body);
      case 'analyse': return analyse(req, body, user.userId);
      case 'summarise': return summarise(req, body, user.userId);
      case 'sync': return sync(req, body);
      default: return jsonError(400, 'unknown action');
    }
  });
}

export default isolatedHandler(nodeRoute(handler));

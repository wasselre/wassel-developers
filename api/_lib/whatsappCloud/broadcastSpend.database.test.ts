import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, PEOPLE, uuid } from '../../../scripts/lib/assistant-database.mjs';
import { prepareSignupDatabase } from './signupTestDatabase';

// Sales V1 S2 review round 1: route 3 shows Meta's list rate (no Wassel margin), and the people who send broadcasts
// see what Meta priced this month without the Technical usage permission.
let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const as = async <T>(user: string, run: () => Promise<T>): Promise<T> => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const MIGRATION = readFileSync('supabase/migrations/20261112701200_whatsapp_broadcast_spend.sql', 'utf8');

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await prepareSignupDatabase(db);
  await db.exec(MIGRATION);
  // A draft broadcast. The system owner passes every check; a person with no Sales role passes none.
  await db.query(`INSERT INTO app_whatsapp_broadcasts(id, name, session_name, template_name, template_language, params, audience, status, created_by)
    VALUES ($1, 'Visit', 'app_cloud_a', 'visit_reminder', 'ar', '[]', '{"include_tags":[],"exclude_tags":[],"wrote_within_days":30}', 'draft', $2)`, [uuid(901), PEOPLE.manager]).catch(async () => {
    await db.query(`INSERT INTO app_whatsapp_broadcasts(id, name, session_name, template_name, template_language, params, audience, status)
      VALUES ($1, 'Visit', 'app_cloud_a', 'visit_reminder', 'ar', '[]', '{"include_tags":[],"exclude_tags":[],"wrote_within_days":30}', 'draft')`, [uuid(901)]);
  });
  // Usage events: two statuses of one paid marketing message, a paid utility, a free reply, a second line's
  // message outside the month, and an unknown type.
  const event = (id: string, status: string, at: string, category: string, type: string, billable: boolean | null) => db.query(
    `INSERT INTO app_whatsapp_usage_events(message_id,status,line,happened_at,pricing_category,pricing_model,pricing_type,billable) VALUES ($1,$2,'app_cloud_a',$3,$4,'PMP',$5,$6)`,
    [id, status, at, category, type, billable]);
  await event('wamid.m1', 'sent', '2026-11-01T00:30:00Z', 'marketing', 'regular', true);
  await event('wamid.m1', 'delivered', '2026-11-01T00:31:00Z', 'marketing', 'regular', true);
  await event('wamid.u1', 'delivered', '2026-11-10T09:00:00Z', 'utility', 'regular', true);
  await event('wamid.s1', 'delivered', '2026-11-11T09:00:00Z', 'service', 'free_customer_service', false);
  await event('wamid.x1', 'delivered', '2026-11-12T09:00:00Z', 'marketing_lite', 'something_new', null);
  await event('wamid.old', 'delivered', '2026-10-31T20:00:00Z', 'marketing', 'regular', true); // 23:00 Riyadh: October
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('broadcast spend this month (route 3)', () => {
  it('counts each paid message once, by category, in the Riyadh month', async () => {
    const result = await as(PEOPLE.owner, () => scalar<Record<string, unknown>>('select public.app_whatsapp_broadcast_spend_month($1)', ['2026-11-16']));
    expect(result).toMatchObject({ month: '2026-11-01', paid: { marketing: 1, utility: 1, authentication: 0, other: 0 }, paid_total: 2, free_total: 1, unknown_total: 1 });
  });

  it('opens with broadcasts.view or broadcasts.send only', async () => {
    await expect(as(PEOPLE.agent, () => scalar('select public.app_whatsapp_broadcast_spend_month($1)', ['2026-11-16']))).rejects.toThrow(/Broadcast permission required/);
    await expect(as(PEOPLE.owner, () => scalar('select public.app_whatsapp_broadcast_spend_month(NULL)'))).rejects.toThrow(/month is required/);
  });
});

describe('broadcast estimate keeps the wallet fields and adds Meta’s list rate', () => {
  it('has no list rate without a price list', async () => {
    const estimate = await as(PEOPLE.owner, () => scalar<Record<string, unknown>>('select public.app_whatsapp_broadcast_estimate($1)', [uuid(901)]));
    expect(estimate).toMatchObject({ price_sar: 0.25, meta_price_usd: null, meta_price_sar: null, meta_total_sar: null });
  });

  it('uses the recorded USD cost and exchange rate, without margin or discount', async () => {
    await db.exec(`CREATE TABLE public.app_price_list(service_key text, cost_basis text, cost_amount numeric, cost_factor numeric, margin_pct numeric,
        is_active boolean, effective_from date);
      INSERT INTO public.app_price_list VALUES ('whatsapp_official_marketing','usd',0.05,1,30,true,'2026-01-01');
      CREATE TABLE public.app_ai_billing_settings(id boolean PRIMARY KEY DEFAULT true, usd_to_sar numeric);
      INSERT INTO public.app_ai_billing_settings(usd_to_sar) VALUES (3.75);`);
    const estimate = await as(PEOPLE.owner, () => scalar<Record<string, number>>('select public.app_whatsapp_broadcast_estimate($1)', [uuid(901)]));
    expect(Number(estimate.meta_price_usd)).toBe(0.05);
    expect(Number(estimate.meta_price_sar)).toBe(0.1875);
    expect(Number(estimate.meta_total_sar)).toBe(Math.round(estimate.count * 0.1875 * 100) / 100);
    expect(Number(estimate.price_sar)).toBe(0.25); // the wallet price is still there for route 1
  });

  it('replays', async () => {
    await db.exec(MIGRATION);
    expect(await scalar<number>("select count(*) from pg_proc where proname = 'app_whatsapp_broadcast_spend_month'")).toBe(1);
  });
});

describe('the estimate counts a draft as the person asking (migration 20261221800000)', () => {
  const NEXT = readFileSync('supabase/migrations/20261221800000_whatsapp_flows_marketing_estimate.sql', 'utf8');
  beforeAll(async () => {
    await db.exec(NEXT);
    // As on a company: signed-in people read the chat history under its row rules (the foundation leaves the grant out).
    await db.exec('GRANT SELECT ON public.chat_messages TO authenticated');
  });

  it('runs as the caller, so its count is the one scheduling takes, with the same fields as before', async () => {
    expect(await scalar<boolean>("select prosecdef from pg_proc where proname = 'app_whatsapp_broadcast_estimate'")).toBe(false);
    const estimate = await as(PEOPLE.owner, () => scalar<Record<string, number>>('select public.app_whatsapp_broadcast_estimate($1)', [uuid(901)]));
    const audience = await as(PEOPLE.owner, () => scalar<number>(`select count(*)::int from app_private.whatsapp_audience(
      (select audience from app_whatsapp_broadcasts where id = $1))`, [uuid(901)]));
    expect(estimate.count).toBe(audience);
    expect(estimate).toMatchObject({ price_sar: 0.25, currency: 'SAR' });
    expect(Number(estimate.meta_price_sar)).toBe(0.1875);
    expect(Number(estimate.meta_total_sar)).toBe(Math.round(audience * 0.1875 * 100) / 100);
  });

  it('still refuses without the broadcast permission, and counts all of a scheduled broadcast\'s recipients', async () => {
    await expect(as(PEOPLE.agent, () => scalar('select public.app_whatsapp_broadcast_estimate($1)', [uuid(901)]))).rejects.toThrow(/Broadcast permission required/);
    await q(`insert into app_whatsapp_broadcasts(id,name,session_name,template_name,template_language,status,audience) values ($1,'Sent','app_cloud_a','visit_reminder','ar','done','{}')`, [uuid(902)]);
    await q(`insert into app_whatsapp_broadcast_recipients(broadcast_id,chat_wid,status) values ($1,'966500000001@c.us','delivered'),($1,'966500000002@c.us','failed'),($1,'966500000003@c.us','skipped')`, [uuid(902)]);
    expect(await as(PEOPLE.owner, () => scalar<Record<string, number>>('select public.app_whatsapp_broadcast_estimate($1)', [uuid(902)]))).toMatchObject({ count: 2 });
  });

  it('adds what each flow skipped to its figures, and replays', async () => {
    await q(`insert into app_whatsapp_flows(id, name_ar, name_en) values ($1, 'ترحيب', 'Welcome')`, [uuid(903)]);
    await q(`insert into app_whatsapp_flow_runs(flow_id, flow_version, session_name, chat_wid, status, state, trigger, marketing_skipped)
      values ($1,1,'app_cloud_a','966500000009@c.us','done','{}','keyword',2), ($1,1,'app_cloud_a','966500000008@c.us','done','{}','keyword',0)`, [uuid(903)]);
    const stats = await as(PEOPLE.owner, () => scalar<Record<string, Record<string, number>>>('select public.app_whatsapp_flow_stats()'));
    expect(stats[uuid(903)]).toMatchObject({ started: 2, done: 2 });
    expect(Number(stats[uuid(903)]!.marketing_skipped)).toBe(2);
    // The runner adds one on the run it holds, and only there; nobody signed in may call it.
    const run = await scalar<string>("select id from app_whatsapp_flow_runs where chat_wid = '966500000008@c.us'");
    await q(`update app_whatsapp_flow_runs set lease_token = $2 where id = $1`, [run, uuid(904)]);
    await q('select public.app_whatsapp_flow_run_marketing_skipped($1, $2)', [run, uuid(905)]);
    await q('select public.app_whatsapp_flow_run_marketing_skipped($1, $2)', [run, uuid(904)]);
    expect(await scalar<number>('select marketing_skipped from app_whatsapp_flow_runs where id = $1', [run])).toBe(1);
    await expect(as(PEOPLE.owner, () => q('select public.app_whatsapp_flow_run_marketing_skipped($1, $2)', [run, uuid(904)]))).rejects.toThrow(/permission denied/);
    await expect(q("update app_whatsapp_flow_runs set marketing_skipped = -1")).rejects.toThrow(/marketing_skipped_check/);
    await db.exec(NEXT);
    expect(await scalar<number>("select count(*)::int from pg_proc where proname = 'app_whatsapp_broadcast_estimate'")).toBe(1);
  });
});

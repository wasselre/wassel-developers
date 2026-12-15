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


import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, PEOPLE } from '../../scripts/lib/assistant-database.mjs';

// 20261116800000: Wassel-line limits pushed from Wassel HQ, per number, then the company.
let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const as = async <T>(user: string, run: () => Promise<T>): Promise<T> => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const service = async <T>(run: () => Promise<T>): Promise<T> => {
  await db.exec('SET ROLE service_role');
  try { return await run(); } finally { await db.exec('RESET ROLE'); }
};
const limits = (over: Record<string, number> = {}) => ({
  new_contact_daily_cap: 20, gentle_period_days: 14, gentle_new_contact_daily_cap: 5,
  project_sends_per_hour: 30, included_proxy_gb: 5, grace_days: 7, ...over,
});
const apply = (version: number, caps: unknown) => service(() => scalar<{ applied: boolean; version: number }>(
  'select public.app_whatsapp_line_caps_apply($1,$2::jsonb)', [version, JSON.stringify(caps)]));
const lineCaps = (session: string) => scalar<Record<string, unknown>>('select app_private.wa_line_caps($1)', [session]);
const LINE = 'app_caps_line';
const OTHER = 'app_caps_other';

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await db.exec(`CREATE FUNCTION app_private.pm_property_contact(uuid,text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    ALTER TABLE app_whatsapp_connections ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'waha', ADD COLUMN IF NOT EXISTS owner_user_id uuid;
    CREATE TABLE IF NOT EXISTS public.whatsapp_numbers(device_id text PRIMARY KEY, is_active boolean NOT NULL DEFAULT true, updated_at timestamptz NOT NULL DEFAULT now());`);
  for (const file of ['20261112700000_whatsapp_line_orders.sql', '20261112700200_whatsapp_phone_reminder.sql', '20261112700300_whatsapp_line_failure_kind.sql',
    '20261112700400_whatsapp_line_restrictions.sql', '20261112700500_whatsapp_agent_block_reasons.sql', '20261112701100_whatsapp_line_service_fixes.sql']) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  }
  // A stand-in with the real signature, so the migration's guarded replacement can be checked.
  await db.exec(`CREATE FUNCTION public.app_project_send_prepare(p_user uuid, p_client uuid, p_task uuid, p_project uuid, p_lang text, p_body text, p_file_ids uuid[], p_reference text)
    RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
    CREATE TABLE IF NOT EXISTS public.app_project_sends(id uuid PRIMARY KEY, session_name text, created_at timestamptz, reference text, sent_by uuid);
    CREATE TABLE IF NOT EXISTS public.app_project_messages(id uuid PRIMARY KEY);`);
  await db.exec(readFileSync('supabase/migrations/20261116800000_whatsapp_line_caps.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261116950000_whatsapp_line_caps_round1.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261116960000_whatsapp_line_caps_recheck1.sql', 'utf8'));
  await q(`insert into public.app_whatsapp_connections(session_name,expected_phone,paired_phone,purpose,label_ar,label_en,pairing_enabled,inbound_enabled,provider) values
    ('${LINE}','+966551234567','+966551234567','sales','','',true,true,'waha'),
    ('${OTHER}','+966551234568',null,'sales','','',true,false,'waha')`);
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('Wassel-line limits from HQ', () => {
  it('keeps the owner-approved defaults until the first push', async () => {
    expect(await lineCaps(LINE)).toEqual({ ...limits(), source: 'company' });
  });

  it('stores a newer version: the company values, then one row per number that has its own', async () => {
    expect(await apply(3, { client: limits({ new_contact_daily_cap: 25, project_sends_per_hour: 12 }), numbers: [{ phone_e164: '+966551234567', caps: limits({ new_contact_daily_cap: 8 }) }] }))
      .toEqual({ applied: true, version: 3, numbers: 1 });
    expect(await lineCaps(LINE)).toMatchObject({ new_contact_daily_cap: 8, project_sends_per_hour: 30, source: 'number' });
    expect(await lineCaps(OTHER)).toMatchObject({ new_contact_daily_cap: 25, project_sends_per_hour: 12, source: 'company' });
    expect(await scalar('select caps_version from app_whatsapp_line_service_settings')).toBe(3);
  });

  it('ignores an older or repeated version, so a retry or a late delivery changes nothing', async () => {
    expect(await apply(3, { client: limits({ new_contact_daily_cap: 1 }), numbers: [] })).toEqual({ applied: false, version: 3 });
    expect(await apply(2, { client: limits({ new_contact_daily_cap: 1 }), numbers: [] })).toEqual({ applied: false, version: 3 });
    expect(await lineCaps(OTHER)).toMatchObject({ new_contact_daily_cap: 25 });
  });

  it('drops a number override that HQ cleared', async () => {
    expect(await apply(4, { client: limits({ new_contact_daily_cap: 25 }), numbers: [] })).toMatchObject({ applied: true });
    expect(await lineCaps(LINE)).toMatchObject({ new_contact_daily_cap: 25, source: 'company' });
  });

  it('refuses malformed limits without changing anything', async () => {
    await expect(apply(9, { client: limits({ grace_days: 61 }), numbers: [] })).rejects.toThrow(/invalid_caps/);
    await expect(apply(9, { client: { ...limits(), grace_days: '7' }, numbers: [] })).rejects.toThrow(/invalid_caps/);
    await expect(apply(9, { client: limits(), numbers: [{ phone_e164: '0551234567', caps: limits() }] })).rejects.toThrow(/invalid_caps/);
    await expect(apply(9, { client: limits() })).rejects.toThrow(/invalid_caps/);
    await expect(apply(0, { client: limits(), numbers: [] })).rejects.toThrow(/invalid_caps_version/);
    expect(await scalar('select caps_version from app_whatsapp_line_service_settings')).toBe(4);
  });

  it('is service-only: no signed-in person writes or reads the stored limits directly', async () => {
    await expect(as(PEOPLE.owner, () => scalar("select public.app_whatsapp_line_caps_apply(10, '{}'::jsonb)"))).rejects.toThrow(/permission denied/);
    await expect(as(PEOPLE.owner, () => q('select * from public.app_whatsapp_line_caps'))).rejects.toThrow(/permission denied/);
  });

  it('the new-contact gate counts against the line’s own cap', async () => {
    await apply(5, { client: limits({ new_contact_daily_cap: 25 }), numbers: [{ phone_e164: '+966551234567', caps: limits({ new_contact_daily_cap: 1 }) }] });
    const now = new Date().toISOString();
    await q(`insert into chat_messages(id, device_id, chat_wid, flow, kind, body, date) values
      ('caps-out-1', '${LINE}', '966500000001@c.us', 'out', 'text', 'x', $1)`, [now]);
    expect(await scalar('select app_private.wa_agent_new_contact_cap($1,$2,$3)', [LINE, '966500000002@c.us', now])).toBe(true);
    expect(await scalar('select app_private.wa_agent_new_contact_cap($1,$2,$3)', [OTHER, '966500000002@c.us', now])).toBe(false);
  });

  it('the order list carries each order’s own limits, and the project-send limit reads them', async () => {
    await q('update public.app_whatsapp_line_service_settings set ordering_enabled = true');
    await as(PEOPLE.owner, () => scalar("select public.app_whatsapp_line_order_create('wassel','+966551239999',true)"));
    await apply(6, { client: limits(), numbers: [{ phone_e164: '+966551234567', caps: limits({ new_contact_daily_cap: 1 }) }, { phone_e164: '+966551239999', caps: limits({ new_contact_daily_cap: 2 }) }] });
    const list = await as(PEOPLE.owner, () => scalar<{ line_caps: Record<string, { new_contact_daily_cap: number }>; settings: { project_sends_per_hour: number } }>('select public.app_whatsapp_line_orders_list()'));
    expect(list.settings.project_sends_per_hour).toBe(30);
    // Only numbers that have an order here are listed.
    expect(list.line_caps).toEqual({ '+966551239999': expect.objectContaining({ new_contact_daily_cap: 2 }) });
    const body = await scalar<string>("select prosrc from pg_proc where proname = 'app_project_send_prepare'");
    expect(body).toContain("app_private.wa_line_caps(line.session_name) ->> 'project_sends_per_hour'");
  });

  it('starts the gentle period at the first live event, else at the line\u2019s first WORKING time', async () => {
    const at = '2026-11-10T08:00:00Z';
    await q(`insert into public.app_whatsapp_line_state(session_name,status,status_at,source) values($1,'WORKING',$2,'webhook')`, [OTHER, at]);
    await q(`update public.app_whatsapp_line_state set status='STOPPED', status_at=now() where session_name=$1`, [OTHER]);
    // A line already working before (last_good_at set) is not given a first WORKING time on its next report.
    await q(`insert into public.app_whatsapp_line_state(session_name,status,status_at,source,last_good_at) values($1,'STOPPED',now(),'webhook',now()) on conflict (session_name) do nothing`, [LINE]);
    await q(`update public.app_whatsapp_line_state set status='WORKING', status_at=now() where session_name=$1`, [LINE]);
    expect(await scalar('select first_working_at from public.app_whatsapp_line_state where session_name=$1', [LINE])).toBeNull();
    expect(new Date(await scalar<string>('select app_private.wa_line_live_since($1)', [LINE])).toISOString()).toBe(new Date(await scalar<string>('select min(date) from chat_messages where device_id=$1', [LINE])).toISOString());
    expect(new Date(await scalar<string>('select first_working_at from public.app_whatsapp_line_state where session_name=$1', [OTHER])).toISOString()).toBe('2026-11-10T08:00:00.000Z');
    expect(new Date(await scalar<string>('select app_private.wa_line_live_since($1)', [OTHER])).toISOString()).toBe('2026-11-10T08:00:00.000Z');
    const order = await scalar<string>("select id from public.app_whatsapp_line_orders where phone_e164='+966551239999'");
    await q(`update public.app_whatsapp_line_orders set connection_session=$1 where id=$2`, [OTHER, order]);
    await q(`insert into public.app_whatsapp_line_order_events(order_id,event_id,state,created_at) values($1,'live-1','live','2026-11-12T09:00:00Z')`, [order]);
    expect(new Date(await scalar<string>('select app_private.wa_line_live_since($1)', [OTHER])).toISOString()).toBe('2026-11-12T09:00:00.000Z');
  });

  it('records which wrong PIN this was, never lowering it, service-only', async () => {
    const order = await scalar<string>("select id from public.app_whatsapp_line_orders where phone_e164='+966551239999'");
    expect(await service(() => scalar('select public.app_whatsapp_line_order_pin_attempt($1,$2)', [order, 1]))).toBe(1);
    expect(await service(() => scalar('select public.app_whatsapp_line_order_pin_attempt($1,$2)', [order, 1]))).toBe(1);
    await expect(service(() => scalar('select public.app_whatsapp_line_order_pin_attempt($1,$2)', [order, 0]))).rejects.toThrow(/invalid_attempt/);
    await expect(as(PEOPLE.owner, () => scalar('select public.app_whatsapp_line_order_pin_attempt($1,$2)', [order, 2]))).rejects.toThrow(/permission denied/);
  });

  it('makes the assistant wait once the wallet has been owed longer than the line\u2019s grace days', async () => {
    await db.exec(`CREATE TABLE IF NOT EXISTS public.app_subscriptions(ref text, state text, shadow boolean NOT NULL DEFAULT false);
      CREATE TABLE IF NOT EXISTS public.app_wallet(id boolean PRIMARY KEY DEFAULT true, grace_since timestamptz);
      CREATE OR REPLACE FUNCTION public.app_wallet_status() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;`);
    const order = await scalar<string>("select id from public.app_whatsapp_line_orders where phone_e164='+966551239999'");
    await q(`update public.app_whatsapp_line_orders set state='live' where id=$1`, [order]);
    await q(`insert into public.app_subscriptions(ref,state) values($1,'owed')`, [`wa_line:${order}`]);
    await q(`insert into public.app_wallet(id,grace_since) values(true, now() - interval '3 days') on conflict (id) do update set grace_since = excluded.grace_since`);
    const paused = () => scalar('select app_private.wa_agent_billing_paused($1,$2,now())', [OTHER, '966500000003@c.us']);
    await apply(7, { client: limits({ grace_days: 7 }), numbers: [] });
    expect(await paused()).toBe(false);
    await apply(8, { client: limits({ grace_days: 2 }), numbers: [] });
    expect(await paused()).toBe(true);
    await q(`update public.app_subscriptions set state='active'`);
    expect(await paused()).toBe(false);
  });

  it('lists a line whose grace days ran out for the banner, behind the line-status permissions', async () => {
    await q(`update public.app_whatsapp_connections set label_ar='خط المبيعات', label_en='Sales line' where session_name=$1`, [OTHER]);
    const waiting = () => as(PEOPLE.owner, () => q<{ session_name: string; label_en: string }>('select * from public.app_whatsapp_lines_billing_wait()'));
    await q(`update public.app_subscriptions set state='owed'`);
    expect((await waiting()).map((row) => row.session_name)).toEqual([OTHER]);
    await apply(9, { client: limits({ grace_days: 30 }), numbers: [] });
    expect(await waiting()).toEqual([]);
    expect(await scalar('select app_private.wa_agent_billing_paused($1,$2,now())', [OTHER, '966500000003@c.us'])).toBe(false);
    await expect(as(PEOPLE.other, () => q('select * from public.app_whatsapp_lines_billing_wait()'))).rejects.toThrow(/Permission required|WS403/);
  });

  it('starts the wrong-code and wrong-PIN counts again on a retry, service-only', async () => {
    const order = await scalar<string>("select id from public.app_whatsapp_line_orders where phone_e164='+966551239999'");
    await q(`update public.app_whatsapp_line_orders set state='waiting_for_code', attempts=3, wrong_pins=2 where id=$1`, [order]);
    const row = await service(() => scalar<{ attempts: number; wrong_pins: number }>('select public.app_whatsapp_line_order_reset_attempts($1)', [order]));
    expect([row.attempts, row.wrong_pins]).toEqual([0, 0]);
    await expect(as(PEOPLE.owner, () => scalar('select public.app_whatsapp_line_order_reset_attempts($1)', [order]))).rejects.toThrow(/permission denied/);
    await q(`update public.app_whatsapp_line_orders set state='live' where id=$1`, [order]);
    await expect(service(() => scalar('select public.app_whatsapp_line_order_reset_attempts($1)', [order]))).rejects.toThrow(/not waiting/);
  });

  it('rewords the wallet\u2019s 7-day notice for a Wassel line, and only where the wallet renewal exists', () => {
    const file = readFileSync('supabase/migrations/20261116960000_whatsapp_line_caps_recheck1.sql', 'utf8');
    expect(file).toContain("IF to_regprocedure('app_private.wallet_subscription_renew_on(date)') IS NOT NULL THEN");
    expect(file).toContain('رسائل المساعد الجديدة عليه حتى شحن المحفظة؛ الردود ورسائلكم أنتم مستمرة');
    expect(file).toContain("IF s.item = 'whatsapp_line_unofficial' THEN");
    expect(file).toContain('is still active while its payment is owed');
  });
});

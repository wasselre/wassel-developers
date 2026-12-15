/**
 * Migration 20261222200000_whatsapp_usage_section on the real migrations, in a throwaway database: a Meta message
 * counts once in the day's use however many receipts arrive, the old counts are rebuilt from the receipt log, and the
 * month's overview gives seats, paid messages by category and an amount only when every category has a rate.
 * Synthetic data only; nothing is sent.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, PEOPLE } from '../../../scripts/lib/assistant-database.mjs';
import { prepareSignupDatabase } from './signupTestDatabase';

const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8');
let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const as = async <T>(user: string, run: () => Promise<T>): Promise<T> => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const service = async <T>(run: () => Promise<T>): Promise<T> => { await db.exec('SET ROLE service_role'); try { return await run(); } finally { await db.exec('RESET ROLE'); } };
const receipt = (message: string, status: string, at: string, category = 'marketing', type = 'regular') => service(() => scalar(
  'select public.app_whatsapp_cloud_usage_prepare($1,$2,$3,$4,$5,$6,$7,$8)', [message, status, 'app_cloud_a', at, category, 'PMP', type, null]));
const day = (d: string) => q<{ meta_marketing: number; meta_utility: number; meta_service: number; billable_count: number }>(
  "select meta_marketing, meta_utility, meta_service, billable_count from app_whatsapp_usage where line='app_cloud_a' and day=$1", [d]);
const overview = (user: string, month = '2026-11-01') => as(user, () => scalar<Record<string, any>>('select public.app_whatsapp_usage_overview($1)', [month]));

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await prepareSignupDatabase(db);
  await db.exec(migration('20261112701000_whatsapp_broadcast_settle_late.sql'));
  // Before the fix: one message, three receipts, counted three times; another message once.
  await receipt('wamid.old1', 'sent', '2026-11-03T08:00:00Z');
  await receipt('wamid.old1', 'delivered', '2026-11-03T08:00:05Z');
  await receipt('wamid.old1', 'read', '2026-11-04T09:00:00Z');
  await receipt('wamid.old2', 'sent', '2026-11-03T10:00:00Z', 'service', 'free_customer_service');
  await q("update app_whatsapp_usage set cost = 1.5 where line='app_cloud_a' and day='2026-11-03'");
  // The WhatsApp workspace (20261218400000) is outside this chain: its kind stands in, with a role holding usage.
  await db.exec(`ALTER TABLE app_permission_catalog DROP CONSTRAINT IF EXISTS app_permission_catalog_workspace_kind_check;
    ALTER TABLE app_workspaces DROP CONSTRAINT IF EXISTS app_workspaces_kind_check;
    INSERT INTO app_workspaces(kind, name_en, name_ar) VALUES ('whatsapp', 'WhatsApp', 'واتساب');
    -- The key moved from Technical to WhatsApp there (20261218400000).
    UPDATE app_permission_catalog SET workspace_kind = 'whatsapp' WHERE key = 'whatsapp.usage.view';
    INSERT INTO public.app_whatsapp_connections(session_name,expected_phone,purpose,label_ar,label_en,pairing_enabled,inbound_enabled,provider,paired_phone)
      VALUES ('app_sara','+966500000001','sales','سارة','Sara',true,true,'waha','+966500000001'),
             ('app_new','+966500000002','sales','جديد','New',true,false,'waha',null);`);
  const wa = await scalar<string>("select id from app_workspaces where kind='whatsapp'");
  const role = await scalar<string>(`insert into app_workspace_roles(workspace_id, key, name_ar, name_en) values ($1, 'usage', 'الاستهلاك', 'Usage') returning id`, [wa]);
  await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'whatsapp.usage.view', 'all')`, [role]);
  await as(PEOPLE.owner, () => scalar('select public.app_access_save($1,$2,$3)', [wa, 'member_save', JSON.stringify({ user_id: PEOPLE.manager, role_ids: [role] })]));
  await db.exec(migration('20261222200000_whatsapp_usage_section.sql'));
}, 180_000);
afterAll(async () => { await db?.close(); });

describe('WhatsApp usage and costs (migration 20261222200000)', () => {
  it('rebuilds the old counts from the receipt log: each message once, on its first receipt, keeping the cost', async () => {
    expect(await day('2026-11-03')).toEqual([{ meta_marketing: 1, meta_utility: 0, meta_service: 1, billable_count: 1 }]);
    // The read receipt the next day had added a message to that day; now the day holds none.
    expect(await day('2026-11-04')).toEqual([{ meta_marketing: 0, meta_utility: 0, meta_service: 0, billable_count: 0 }]);
    expect(await scalar("select cost::text from app_whatsapp_usage where line='app_cloud_a' and day='2026-11-03'")).toBe('1.5');
  });

  it('counts a new message once however many receipts arrive, and a repeated receipt changes nothing', async () => {
    await receipt('wamid.new1', 'sent', '2026-11-10T08:00:00Z', 'utility');
    await receipt('wamid.new1', 'delivered', '2026-11-10T08:00:03Z', 'utility');
    const again = await receipt('wamid.new1', 'delivered', '2026-11-10T08:00:03Z', 'utility') as { recorded: boolean };
    await receipt('wamid.new1', 'read', '2026-11-11T08:00:00Z', 'utility');
    expect(again.recorded).toBe(false);
    expect(await day('2026-11-10')).toEqual([{ meta_marketing: 0, meta_utility: 1, meta_service: 0, billable_count: 1 }]);
    expect(await day('2026-11-11')).toEqual([]);
    // Every receipt keeps its own row.
    expect(await scalar<number>("select count(*)::int from app_whatsapp_usage_events where message_id='wamid.new1'")).toBe(3);
  });

  it('gives seats and paid messages by category, with no amount while a paid category has no rate', async () => {
    const view = await overview(PEOPLE.manager);
    expect(view.seats).toEqual({ employee: 2, employee_connected: 1, official: 2 });
    expect(view.paid).toEqual({ marketing: 1, utility: 1, authentication: 0, other: 0 });
    expect(view.paid_total).toBe(2);
    expect(view.free_total).toBe(1);
    expect(view.estimate_sar).toBeNull();
    // Without the key it is refused.
    await expect(overview(PEOPLE.agent)).rejects.toThrow(/Permission required: WhatsApp usage/);
  });

  it('prices the month at Meta list rate once every paid category has one', async () => {
    await db.exec(`CREATE TABLE public.app_price_list(service_key text, cost_amount numeric, cost_factor numeric, cost_basis text, is_active boolean, effective_from date);
      CREATE TABLE public.app_ai_billing_settings(usd_to_sar numeric);
      INSERT INTO public.app_ai_billing_settings VALUES (3.75);
      INSERT INTO public.app_price_list VALUES ('whatsapp_official_marketing', 0.05, 1, 'usd', true, '2026-01-01');`);
    expect((await overview(PEOPLE.manager)).estimate_sar).toBeNull();
    await q("INSERT INTO public.app_price_list VALUES ('whatsapp_official_utility', 0.01, 1, 'usd', true, '2026-01-01')");
    const view = await overview(PEOPLE.manager);
    expect(view.rates_sar).toEqual({ marketing: 0.1875, utility: 0.0375, authentication: null });
    expect(Number(view.estimate_sar)).toBe(0.23);
    // Another month has nothing paid, so its amount is zero, not unknown.
    expect(Number((await overview(PEOPLE.manager, '2026-10-01')).estimate_sar)).toBe(0);
  });
});

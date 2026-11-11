import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, PEOPLE, uuid } from '../../../scripts/lib/assistant-database.mjs';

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
const LINE_A = uuid(601);
const LINE_B = uuid(602);
const WABA = '1444133197851144';

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await db.exec(`CREATE TABLE IF NOT EXISTS public.whatsapp_numbers(device_id text PRIMARY KEY, phone text NOT NULL, friendly_name_ar text, friendly_name_en text,
    is_default boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
    provider text NOT NULL DEFAULT 'haberchat', session_name text, is_operations boolean NOT NULL DEFAULT false,
    CONSTRAINT whatsapp_numbers_provider_check CHECK (provider = ANY (ARRAY['haberchat'::text, 'waha'::text])));
    CREATE SCHEMA IF NOT EXISTS vault;
    CREATE TABLE vault.test_secrets(name text PRIMARY KEY, secret text NOT NULL, description text);
    CREATE FUNCTION vault.create_secret(p_secret text, p_name text, p_description text, p_id uuid DEFAULT NULL) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, vault AS $vault$
    BEGIN
      INSERT INTO vault.test_secrets(name, secret, description) VALUES(p_name, p_secret, p_description)
      ON CONFLICT (name) DO UPDATE SET secret = EXCLUDED.secret, description = EXCLUDED.description;
      RETURN coalesce(p_id, gen_random_uuid());
    END $vault$;
    CREATE OR REPLACE VIEW vault.decrypted_secrets AS SELECT name, secret AS decrypted_secret FROM vault.test_secrets;`);
  for (const file of ['20261101120000_whatsapp_lines_from_settings.sql', '20261103210000_whatsapp_official_lines.sql']) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  }
  await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort)
      VALUES ('lines.assign', 'sales', false, false, 'Assign lines', 'إسناد الخطوط', 45) ON CONFLICT (key) DO NOTHING;
    INSERT INTO app_workspace_role_permissions(role_id, permission_key, scope)
      SELECT r.id, 'lines.assign', 'all' FROM app_workspace_roles r JOIN app_workspaces w ON w.id = r.workspace_id WHERE w.kind = 'sales' AND r.key = 'manager'
      ON CONFLICT DO NOTHING;`);
  for (const file of [
    '20261103210100_whatsapp_official_inbox.sql',
    '20261103210200_whatsapp_broadcasts_flows.sql',
    '20261112400000_whatsapp_line_orders.sql',
    '20261112400100_whatsapp_usage.sql',
    '20261112400600_whatsapp_cloud_signup.sql',
    '20261112400700_whatsapp_cloud_bsuid_threads.sql',
  ]) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  }
  await db.exec(`CREATE TABLE public.test_wallet_calls(
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      action text NOT NULL, item text, amount numeric, ref text, meta jsonb, created_at timestamptz NOT NULL DEFAULT now());
    CREATE FUNCTION public.app_subscription_activate(p_item text, p_quantity integer, p_ref text, p_meta jsonb) RETURNS jsonb
    LANGUAGE plpgsql AS $wallet$ BEGIN
      INSERT INTO public.test_wallet_calls(action,item,amount,ref,meta) VALUES('activate',p_item,p_quantity,p_ref,p_meta);
      RETURN '{"ok":true,"mode":"shadow","charged_sar":0}'::jsonb;
    END $wallet$;
    CREATE FUNCTION public.app_subscription_end(p_ref text, p_immediate boolean) RETURNS jsonb
    LANGUAGE plpgsql AS $wallet$ BEGIN
      INSERT INTO public.test_wallet_calls(action,ref) VALUES('end',p_ref);
      RETURN '{"ok":true,"mode":"shadow","charged_sar":0}'::jsonb;
    END $wallet$;
    CREATE FUNCTION public.app_wallet_hold_settle(p_ref text, p_settled_total_sar numeric, p_final boolean, p_meta jsonb) RETURNS jsonb
    LANGUAGE plpgsql AS $wallet$ BEGIN
      INSERT INTO public.test_wallet_calls(action,amount,ref,meta) VALUES('settle',p_settled_total_sar,p_ref,p_meta);
      RETURN '{"ok":true,"mode":"shadow","charged_sar":0}'::jsonb;
    END $wallet$;
    CREATE OR REPLACE FUNCTION app_private.wa_wallet_price(p_item text) RETURNS numeric LANGUAGE sql AS $$ SELECT 0.25::numeric $$;`);
  const workspace = await scalar<string>("select id from app_workspaces where kind='technical'");
  const role = await scalar<string>("select id from app_workspace_roles where workspace_id=$1 and key='admin'", [workspace]);
  await as(PEOPLE.owner, () => scalar('select public.app_access_save($1,$2,$3)', [workspace, 'member_save', JSON.stringify({ user_id: PEOPLE.other, role_ids: [role] })]));
  await q(`INSERT INTO public.app_whatsapp_connections(session_name,expected_phone,purpose,label_ar,label_en,pairing_enabled,inbound_enabled,provider)
    VALUES ('app_cloud_a','+15551945085','sales','أ','A',false,false,'meta_cloud'),('app_cloud_b','+15551945086','sales','ب','B',false,false,'meta_cloud')`);
  await q(`INSERT INTO public.app_whatsapp_cloud_lines(id,session_name,phone_number_id,waba_id)
    VALUES ($1,'app_cloud_a','1417581324770534',$3),($2,'app_cloud_b','1417581324770535',$3)`, [LINE_A, LINE_B, WABA]);
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('official signup on the real migrations', () => {
  it('seeds the bilingual connect permission for connection managers', async () => {
    expect(await scalar('select label_en from app_permission_catalog where key=$1', ['whatsapp.official.connect'])).toBe('Connect an official WhatsApp line');
    expect(await scalar('select label_ar from app_permission_catalog where key=$1', ['whatsapp.official.connect'])).toBe('ربط واتساب الرسمي');
    expect(await as(PEOPLE.other, () => scalar<boolean>("select app_private.has('technical','whatsapp.official.connect')"))).toBe(true);
  });

  it('keeps tokens and PINs service-only and returns only the requested line token', async () => {
    await expect(as(PEOPLE.other, () => scalar('select public.app_whatsapp_cloud_token_store($1,$2)', [LINE_A, 'not-for-browser']))).rejects.toThrow(/permission denied/);
    await service(() => scalar('select public.app_whatsapp_cloud_token_store($1,$2)', [LINE_A, 'token-A']));
    await service(() => scalar('select public.app_whatsapp_cloud_token_store($1,$2)', [LINE_B, 'token-B']));
    await service(() => scalar('select public.app_whatsapp_cloud_pin_store($1,$2)', [LINE_A, '212834']));
    expect(await service(() => scalar('select public.app_whatsapp_cloud_token_read($1)', [LINE_A]))).toBe('token-A');
    expect(await service(() => scalar('select public.app_whatsapp_cloud_token_read($1)', [LINE_B]))).toBe('token-B');
    await expect(as(PEOPLE.other, () => scalar('select public.app_whatsapp_cloud_token_read($1)', [LINE_A]))).rejects.toThrow(/permission denied/);
    await expect(as(PEOPLE.other, () => q('select token_secret_name from app_whatsapp_cloud_lines where id=$1', [LINE_A]))).rejects.toThrow(/permission denied/);
    expect(await as(PEOPLE.other, () => q('select id,session_name,signup_state from app_whatsapp_cloud_lines order by session_name'))).toHaveLength(2);
  });

  it('treats an absent editions gate as on and refuses secret RPCs when the module is off', async () => {
    expect(await service(() => scalar('select public.app_whatsapp_cloud_token_read($1)', [LINE_A]))).toBe('token-A');
    await db.exec("CREATE FUNCTION app_private.module_on(p_module text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$");
    await expect(service(() => scalar('select public.app_whatsapp_cloud_token_read($1)', [LINE_A]))).rejects.toThrow(/not enabled/);
    await expect(service(() => scalar("select public.app_whatsapp_cloud_signup_state($1,'failed',null)", [LINE_A]))).rejects.toThrow(/not enabled/);
    await db.exec('DROP FUNCTION app_private.module_on(text)');
    expect(await service(() => scalar('select public.app_whatsapp_cloud_token_read($1)', [LINE_A]))).toBe('token-A');
  });
});


describe('provider usage and monthly line billing', () => {
  it('counts one Meta message status once, keeps agent attribution, and leaves free types unbillable', async () => {
    const message = 'wamid.DB-REGULAR';
    await q("insert into chat_messages(id,device_id,chat_wid,flow,send_source) values($1,'app_cloud_a','966511111111@c.us','out','agent')", [message]);
    const prepare = () => service(() => scalar<Record<string, unknown>>('select public.app_whatsapp_cloud_usage_prepare($1,$2,$3,$4,$5,$6,$7,$8)', [
      message, 'sent', 'app_cloud_a', '2026-11-03T00:00:00Z', 'marketing', 'PMP', 'regular', false,
    ]));
    expect(await prepare()).toMatchObject({ recorded: true, billable: true, meter: 'whatsapp_official_marketing', send_source: 'agent' });
    expect(await prepare()).toMatchObject({ recorded: false });
    expect(await scalar('select meta_marketing from app_whatsapp_usage where line=$1 and day=$2', ['app_cloud_a', '2026-11-03'])).toBe(1);
    expect(await scalar('select billable_count from app_whatsapp_usage where line=$1 and day=$2', ['app_cloud_a', '2026-11-03'])).toBe(1);
    expect(await scalar<number>('select count(*)::int from app_whatsapp_usage_events where message_id=$1', [message])).toBe(1);
    await service(() => scalar('select public.app_whatsapp_cloud_usage_wallet_done($1,$2,$3)', [message, 'sent', 0]));
    await service(() => scalar('select public.app_whatsapp_cloud_usage_wallet_done($1,$2,$3)', [message, 'sent', 0]));
    await service(() => scalar('select public.app_whatsapp_cloud_usage_prepare($1,$2,$3,$4,$5,$6,$7,$8)', [
      'wamid.DB-FREE', 'delivered', 'app_cloud_a', '2026-11-04T00:00:00Z', 'service', 'PMP', 'free_customer_service', true,
    ]));
    expect(await scalar('select billable from app_whatsapp_usage_events where message_id=$1', ['wamid.DB-FREE'])).toBe(false);
    expect(await scalar('select billable_count from app_whatsapp_usage where line=$1 and day=$2', ['app_cloud_a', '2026-11-04'])).toBe(0);
  });

  it('activates by one stable line reference, ignores temporary pauses, and ends once when permanent', async () => {
    await q('delete from test_wallet_calls');
    const activate = (session: string, phone: string, number: string) => service(() => scalar('select public.app_whatsapp_cloud_line_activate($1,$2,$3,$4)', [session, phone, number, '{}']));
    await q("update app_whatsapp_connections set pairing_enabled=true where session_name='app_cloud_a'");
    await activate('app_cloud_a', '+15551945085', '1417581324770534');
    await q("update app_whatsapp_connections set inbound_enabled=true where session_name='app_cloud_a'");
    expect((await q<{ action: string }>("select action from test_wallet_calls where action='activate'"))).toHaveLength(1);
    await q("update app_whatsapp_connections set inbound_enabled=false,pairing_enabled=true where session_name='app_cloud_a'");
    expect((await q("select action from test_wallet_calls where action='end'"))).toHaveLength(0);
    await activate('app_cloud_a', '+15551945085', '1417581324770534');
    await q("update app_whatsapp_connections set inbound_enabled=false,pairing_enabled=false where session_name='app_cloud_a'");
    await q("update app_whatsapp_connections set inbound_enabled=false,pairing_enabled=false where session_name='app_cloud_a'");
    const calls = await q<{ action: string; item: string; ref: string }>('select action,item,ref from test_wallet_calls');
    expect(calls.filter((row) => row.action === 'activate')).toHaveLength(2);
    expect(calls.filter((row) => row.action === 'activate')).toEqual([
      { action: 'activate', item: 'whatsapp_line_official', ref: `wa_line:${LINE_A}` },
      { action: 'activate', item: 'whatsapp_line_official', ref: `wa_line:${LINE_A}` },
    ]);
    expect(calls.filter((row) => row.action === 'end')).toEqual([{ action: 'end', item: null, ref: `wa_line:${LINE_A}` }]);
    await q("update app_whatsapp_connections set pairing_enabled=true where session_name='app_cloud_b'");
    await activate('app_cloud_b', '+15551945086', '1417581324770535');
    await q("delete from app_whatsapp_connections where session_name='app_cloud_b'");
    await q("delete from app_whatsapp_connections where session_name='app_cloud_b'");
    expect((await q<{ ref: string }>("select ref from test_wallet_calls where action='end' and ref=$1", [`wa_line:${LINE_B}`]))).toHaveLength(1);
  });
});

describe('broadcast settlement and hidden-number recipients', () => {
  const prepareBroadcast = async (id: string, message: string, amount: number) => {
    await q(`insert into app_whatsapp_broadcasts(id,name,session_name,template_name,template_language,status,wallet_hold_ref,wallet_hold_amount)
      values($1,'Metered','app_cloud_a','launch','ar','sending',$2,$3)`, [id, `wa_bcast:${id}`, amount]);
    await q(`insert into app_whatsapp_broadcast_recipients(broadcast_id,chat_wid,status,message_id) values
      ($1,'bsuid:US.13491208655302741918','sent',$2),
      ($1,'bsuid:US.ENT.11815799212886844830','skipped',null),
      ($1,'966511111111@c.us','failed',null)`, [id, message]);
  };

  it('settles after a terminal receipt when wallet recording arrived first, without charging failed or skipped recipients', async () => {
    const id = uuid(610);
    const message = 'wamid.DB-SETTLE-FIRST';
    await prepareBroadcast(id, message, 1);
    await service(() => scalar('select public.app_whatsapp_cloud_usage_prepare($1,$2,$3,$4,$5,$6,$7,$8)', [message, 'delivered', 'app_cloud_a', '2026-11-05T00:00:00Z', 'marketing', 'PMP', 'regular', true]));
    await service(() => scalar('select public.app_whatsapp_cloud_usage_wallet_done($1,$2,$3)', [message, 'delivered', 0.5]));
    expect((await q("select * from test_wallet_calls where action='settle' and ref=$1", [`wa_bcast:${id}`]))).toHaveLength(0);
    await service(() => scalar('select public.app_whatsapp_broadcast_ack($1,$2)', [message, 'delivered']));
    expect(Number(await scalar('select wallet_charge_total from app_whatsapp_broadcasts where id=$1', [id]))).toBe(0.5);
    expect(await scalar('select wallet_settled_at is not null from app_whatsapp_broadcasts where id=$1', [id])).toBe(true);
    await service(() => scalar('select public.app_whatsapp_cloud_settle_broadcast($1)', [id]));
    expect((await q("select * from test_wallet_calls where action='settle' and ref=$1", [`wa_bcast:${id}`]))).toHaveLength(1);
  });

  it('settles in the opposite arrival order and admits documented BSUID thread identities', async () => {
    const id = uuid(611);
    const message = 'wamid.DB-SETTLE-SECOND';
    await prepareBroadcast(id, message, 1);
    await service(() => scalar('select public.app_whatsapp_broadcast_ack($1,$2)', [message, 'delivered']));
    expect((await q("select * from test_wallet_calls where action='settle' and ref=$1", [`wa_bcast:${id}`]))).toHaveLength(0);
    await service(() => scalar('select public.app_whatsapp_cloud_usage_prepare($1,$2,$3,$4,$5,$6,$7,$8)', [message, 'delivered', 'app_cloud_a', '2026-11-05T00:00:00Z', 'marketing', 'PMP', 'regular', true]));
    await service(() => scalar('select public.app_whatsapp_cloud_usage_wallet_done($1,$2,$3)', [message, 'delivered', 0.75]));
    expect(Number(await scalar('select wallet_charge_total from app_whatsapp_broadcasts where id=$1', [id]))).toBe(0.75);
    expect((await q("select * from test_wallet_calls where action='settle' and ref=$1", [`wa_bcast:${id}`]))).toHaveLength(1);
    await expect(q("insert into app_whatsapp_broadcast_recipients(broadcast_id,chat_wid) values($1,'not-a-thread')", [id])).rejects.toThrow(/chat_wid_check/);
  });

  it('replays both new migrations without changing existing line data', async () => {
    const before = await scalar('select token_secret_name from app_whatsapp_cloud_lines where id=$1', [LINE_A]);
    for (const file of ['20261112400600_whatsapp_cloud_signup.sql', '20261112400700_whatsapp_cloud_bsuid_threads.sql']) {
      await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
    }
    expect(await scalar('select token_secret_name from app_whatsapp_cloud_lines where id=$1', [LINE_A])).toBe(before);
    expect(await service(() => scalar('select public.app_whatsapp_cloud_token_read($1)', [LINE_A]))).toBe('token-A');
  });
});

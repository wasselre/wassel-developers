import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, PEOPLE, uuid } from '../../../scripts/lib/assistant-database.mjs';
import { prepareSignupDatabase, OFFICIAL_LINE_ID_A, OFFICIAL_LINE_ID_B, SIGNUP_WABA } from './signupTestDatabase';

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
const LINE_A = OFFICIAL_LINE_ID_A;
const LINE_B = OFFICIAL_LINE_ID_B;
const WABA = SIGNUP_WABA;

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await prepareSignupDatabase(db);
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

  it('replays the sign-up migrations without changing existing line data', async () => {
    const before = await scalar('select token_secret_name from app_whatsapp_cloud_lines where id=$1', [LINE_A]);
    for (const file of ['20261112700600_whatsapp_cloud_signup.sql', '20261112700700_whatsapp_cloud_bsuid_threads.sql', '20261128150000_whatsapp_cloud_secret_retry.sql']) {
      await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
    }
    expect(await scalar('select token_secret_name from app_whatsapp_cloud_lines where id=$1', [LINE_A])).toBe(before);
    expect(await service(() => scalar('select public.app_whatsapp_cloud_token_read($1)', [LINE_A]))).toBe('token-A');
  });
});


describe('failed official signup retry', () => {
  it('closes pairing on failure and reuses only the failed row for the same number and account', async () => {
    const phoneNumberId = '199999999999999';
    const begin = (waba = WABA) => as(PEOPLE.other, () => scalar<{
      id: string; session_name: string; signup_state: string;
    }>('select public.app_whatsapp_cloud_signup_begin($1,$2,$3,$4)', [phoneNumberId, waba, '123456789', false]));
    const first = await begin();
    await service(() => scalar('select public.app_whatsapp_cloud_signup_state($1,$2,$3)', [first.id, 'failed', { reason: 'synthetic failure' }]));
    expect(await q('select pairing_enabled,inbound_enabled from app_whatsapp_connections where session_name=$1', [first.session_name]))
      .toEqual([{ pairing_enabled: false, inbound_enabled: false }]);
    expect(await scalar('select signup_state from app_whatsapp_cloud_lines where id=$1', [first.id])).toBe('failed');
    const retried = await begin();
    expect(retried).toMatchObject({ id: first.id, session_name: first.session_name, signup_state: 'exchanging' });
    expect(await q('select pairing_enabled,inbound_enabled from app_whatsapp_connections where session_name=$1', [first.session_name]))
      .toEqual([{ pairing_enabled: true, inbound_enabled: false }]);
    expect(await scalar<number>('select count(*)::int from app_whatsapp_cloud_lines where phone_number_id=$1', [phoneNumberId])).toBe(1);
    await service(() => scalar('select public.app_whatsapp_cloud_signup_state($1,$2,$3)', [first.id, 'failed', null]));
    await expect(begin('987654321')).rejects.toThrow(/already another line/);
  });

  it('stores the retry\'s new token and PIN on the reused line; Vault keeps one secret per name', async () => {
    const phoneNumberId = '188888888888888';
    const begin = () => as(PEOPLE.other, () => scalar<{ id: string }>(
      'select public.app_whatsapp_cloud_signup_begin($1,$2,$3,$4)', [phoneNumberId, WABA, '123456789', false]));
    const first = await begin();
    await service(() => scalar('select public.app_whatsapp_cloud_token_store($1,$2)', [first.id, 'first-attempt-token']));
    await service(() => scalar('select public.app_whatsapp_cloud_pin_store($1,$2)', [first.id, '111111']));
    // The failure comes after the token was stored, e.g. Meta refusing the number's registration.
    await service(() => scalar('select public.app_whatsapp_cloud_signup_state($1,$2,$3)', [first.id, 'failed', { reason: 'synthetic failure after storing' }]));
    const retried = await begin();
    expect(retried.id).toBe(first.id);
    await service(() => scalar('select public.app_whatsapp_cloud_token_store($1,$2)', [first.id, 'second-attempt-token']));
    await service(() => scalar('select public.app_whatsapp_cloud_pin_store($1,$2)', [first.id, '222222']));
    expect(await service(() => scalar('select public.app_whatsapp_cloud_token_read($1)', [first.id]))).toBe('second-attempt-token');
    expect(await q('select name, decrypted_secret from vault.decrypted_secrets where name like $1 order by name', [`%${first.id}`])).toEqual([
      { name: `whatsapp_cloud_pin_${first.id}`, decrypted_secret: '222222' },
      { name: `whatsapp_cloud_token_${first.id}`, decrypted_secret: 'second-attempt-token' },
    ]);
    // As in Supabase Vault, creating the same name again is refused, so only the update path makes the retry work.
    await expect(q("select vault.create_secret('x', $1, 'duplicate')", [`whatsapp_cloud_token_${first.id}`])).rejects.toThrow(/duplicate key|unique/);
    // The server reads the stored PIN back to reuse it; nobody signed in may.
    expect(await service(() => scalar('select public.app_whatsapp_cloud_pin_read($1)', [first.id]))).toBe('222222');
    await expect(as(PEOPLE.other, () => scalar('select public.app_whatsapp_cloud_pin_read($1)', [first.id]))).rejects.toThrow(/permission denied/);
  });

  it('lets a retry take over an attempt stuck mid-way for 10 minutes, never sooner and never an active line', async () => {
    const phoneNumberId = '177777777777777';
    const begin = () => as(PEOPLE.other, () => scalar<{ id: string; signup_state: string }>(
      'select public.app_whatsapp_cloud_signup_begin($1,$2,$3,$4)', [phoneNumberId, WABA, '123456789', false]));
    const stuck = await begin();
    await service(() => scalar('select public.app_whatsapp_cloud_signup_state($1,$2,$3)', [stuck.id, 'registering', null]));
    // A request cut off here leaves the line in progress; right away it still belongs to that attempt.
    await expect(begin()).rejects.toThrow(/already another line/);
    await q("update app_whatsapp_cloud_lines set updated_at = now() - interval '9 minutes' where id = $1", [stuck.id]);
    await expect(begin()).rejects.toThrow(/already another line/);
    await q("update app_whatsapp_cloud_lines set updated_at = now() - interval '11 minutes' where id = $1", [stuck.id]);
    const taken = await begin();
    expect(taken).toMatchObject({ id: stuck.id, signup_state: 'exchanging' });
    expect(await scalar<number>('select count(*)::int from app_whatsapp_cloud_lines where phone_number_id=$1', [phoneNumberId])).toBe(1);
    // Activation finished (the line receives) but its last state write was lost: still never taken over.
    await service(() => scalar('select public.app_whatsapp_cloud_signup_state($1,$2,$3)', [stuck.id, 'verifying', null]));
    const session = await service(() => scalar<string>('select public.app_whatsapp_cloud_signup_ready($1,$2)', [stuck.id, '+15551940001']));
    // What activation does once Meta confirms the number (receiving needs the paired phone to match).
    await q('update app_whatsapp_connections set paired_phone = expected_phone, inbound_enabled = true where session_name = $1', [session]);
    await q("update app_whatsapp_cloud_lines set updated_at = now() - interval '1 day' where id = $1", [stuck.id]);
    await expect(begin()).rejects.toThrow(/already another line/);
    expect(await q('select inbound_enabled from app_whatsapp_connections where session_name=$1', [session])).toEqual([{ inbound_enabled: true }]);
    await service(() => scalar('select public.app_whatsapp_cloud_signup_state($1,$2,$3)', [stuck.id, 'active', null]));
    await q("update app_whatsapp_cloud_lines set updated_at = now() - interval '1 day' where id = $1", [stuck.id]);
    await expect(begin()).rejects.toThrow(/already another line/);
  });
});

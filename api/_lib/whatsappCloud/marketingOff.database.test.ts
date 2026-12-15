/**
 * Migration 20261221200000_whatsapp_marketing_off on the real migrations, in a throwaway database: Meta's 131050
 * records that the customer turned marketing off in WhatsApp, a marketing broadcast skips them at their turn while a
 * utility one still reaches them, and START or a person brings them back. Synthetic data only; nothing is sent.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, PEOPLE } from '../../../scripts/lib/assistant-database.mjs';
import { prepareSignupDatabase, SIGNUP_WABA } from './signupTestDatabase';

const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8');
const LINE = 'app_cloud_a';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const as = async <T>(user: string, run: () => Promise<T>): Promise<T> => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const service = async <T>(run: () => Promise<T>): Promise<T> => { await db.exec('SET ROLE service_role'); try { return await run(); } finally { await db.exec('RESET ROLE'); } };

let seq = 100;
interface Customer { chat: string; wid: string }
async function customer(visible: string[] = [PEOPLE.manager]): Promise<Customer> {
  const n = seq++;
  const wid = `96650${String(n).padStart(7, '0')}@c.us`;
  const chat = crypto.randomUUID();
  await q('insert into records(id,model_id,data) select $1, id, $2::jsonb from models where name=$3', [chat, JSON.stringify({ wid, visible_to: visible }), 'chats']);
  return { chat, wid };
}
async function broadcast(template: string, people: Customer[], status = 'scheduled'): Promise<string> {
  const id = await scalar<string>(`insert into app_whatsapp_broadcasts(name, session_name, template_name, template_language, status, scheduled_at, total)
    values ('Launch', $1, $2, 'ar', $3, now() - interval '1 minute', $4) returning id`, [LINE, template, status, people.length]);
  for (const c of people) await q('insert into app_whatsapp_broadcast_recipients(broadcast_id, chat_wid, chat_record_id, name) values ($1,$2,$3,$4)', [id, c.wid, c.chat, 'Customer']);
  return id;
}
const claim = async () => (await service(() => q<{ chat_wid: string }>('select * from public.app_whatsapp_broadcast_claim(50)'))).map((r) => r.chat_wid);
const recipient = async (id: string, c: Customer) => (await q<{ status: string; error: unknown }>('select status, error from app_whatsapp_broadcast_recipients where broadcast_id=$1 and chat_wid=$2', [id, c.wid]))[0];
const offRow = async (c: Customer) => (await q<{ off_at: Date; back_at: Date | null; back_how: string | null; back_by: string | null }>(
  'select off_at, back_at, back_how, back_by from app_whatsapp_marketing_off where chat_wid=$1', [c.wid]))[0];
/** Meta refused the marketing message with 131050: from the send (meta_code) or a receipt (code). */
async function refused(c: Customer, via: 'send' | 'receipt' = 'receipt'): Promise<void> {
  const id = await broadcast('launch', [c], 'sending');
  await q(`update app_whatsapp_broadcast_recipients set status = 'sending', claimed_at = now() where broadcast_id = $1`, [id]);
  if (via === 'send') {
    await service(() => q(`select public.app_whatsapp_broadcast_sent($1,$2,null,'{"code":"RECIPIENT_UNAVAILABLE","meta_code":131050}'::jsonb,false)`, [id, c.wid]));
  } else {
    const message = `wamid.${seq++}`;
    await service(() => q('select public.app_whatsapp_broadcast_sent($1,$2,$3,null,false)', [id, c.wid, message]));
    await service(() => q(`select public.app_whatsapp_broadcast_ack($1,'failed','{"code":131050}'::jsonb)`, [message]));
  }
}

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await prepareSignupDatabase(db);
  for (const name of ['20261112701000_whatsapp_broadcast_settle_late.sql', '20261112701200_whatsapp_broadcast_spend.sql']) await db.exec(migration(name));
  const retired = migration('20261213120000_wa_agent_retired_client.sql');
  const from = retired.indexOf('CREATE OR REPLACE FUNCTION app_private.client_is_retired');
  const end = 'REVOKE ALL ON FUNCTION app_private.client_is_retired(uuid) FROM PUBLIC, anon, authenticated;';
  await db.exec(retired.slice(from, retired.indexOf(end) + end.length));
  await db.exec(migration('20261213170000_whatsapp_broadcasts_skip_retired.sql'));
  await db.exec(migration('20261219600000_whatsapp_broadcast_results.sql'));
  // The way back after a stop (20261214100000) needs the assistant's tables; its table and the chats of a chat stand in.
  await db.exec(`CREATE TABLE IF NOT EXISTS public.app_whatsapp_opt_backs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), chat_wid text NOT NULL,
      chat_record_id uuid, client_id uuid, how text NOT NULL, message_id text, done_by uuid, stopped_at timestamptz, back_at timestamptz NOT NULL);
    CREATE OR REPLACE FUNCTION app_private.wa_chat_records(p_chat text) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER AS
      $f$ SELECT coalesce(array_agg(r.id), '{}') FROM public.records r WHERE r.data->>'wid' = p_chat $f$;`);
  await db.exec(migration('20261221200000_whatsapp_marketing_off.sql'));
  await db.exec(`GRANT SELECT ON public.chat_messages TO authenticated;
    CREATE POLICY test_visible ON public.records FOR SELECT TO authenticated USING (data->'visible_to' ? auth.uid()::text);`);
  const sales = await scalar<string>("select id from app_workspaces where kind='sales'");
  const role = await scalar<string>('select id from app_workspace_roles where workspace_id=$1 and key=$2', [sales, 'manager']);
  await as(PEOPLE.owner, () => scalar('select public.app_access_save($1,$2,$3)', [sales, 'member_save', JSON.stringify({ user_id: PEOPLE.manager, role_ids: [role] })]));
  await q(`insert into app_whatsapp_templates(template_id, waba_id, name, language, category, status) values
    ('900001', $1, 'launch', 'ar', 'MARKETING', 'APPROVED'), ('900002', $1, 'reminder', 'ar', 'UTILITY', 'APPROVED')`, [SIGNUP_WABA]);
}, 180_000);
afterAll(async () => { await db?.close(); });

beforeEach(async () => {
  await db.exec('DELETE FROM app_whatsapp_broadcasts; DELETE FROM app_whatsapp_marketing_off; DELETE FROM app_whatsapp_opt_backs;');
});

describe('marketing turned off at WhatsApp', () => {
  it('is recorded from a receipt and from the send, once per chat', async () => {
    const [a, b] = [await customer(), await customer()];
    await refused(a, 'receipt');
    await refused(b, 'send');
    expect(await offRow(a)).toMatchObject({ back_at: null });
    expect(await offRow(b)).toMatchObject({ back_at: null });
    await refused(a, 'receipt');
    expect(await scalar<number>('select count(*)::int from app_whatsapp_marketing_off where chat_wid=$1', [a.wid])).toBe(1);
  });

  it('is not recorded for any other failure', async () => {
    const c = await customer();
    const id = await broadcast('launch', [c], 'sending');
    await q(`update app_whatsapp_broadcast_recipients set status = 'sending', claimed_at = now() where broadcast_id = $1`, [id]);
    await service(() => q(`select public.app_whatsapp_broadcast_sent($1,$2,null,'{"meta_code":131049}'::jsonb,false)`, [id, c.wid]));
    expect(await offRow(c)).toBeUndefined();
  });

  it('skips them for a marketing template and still reaches them with a utility one', async () => {
    const [off, on] = [await customer(), await customer()];
    await refused(off);
    const marketing = await broadcast('launch', [off, on]);
    const utility = await broadcast('reminder', [off]);
    const taken = await claim();
    expect(taken.filter((w) => w === on.wid)).toHaveLength(1);
    expect(await recipient(marketing, off)).toEqual({ status: 'skipped', error: { reason: 'marketing_off' } });
    expect(await recipient(utility, off)).toMatchObject({ status: 'sending' });
  });

  it('comes back with the customer\'s START, and a later refusal turns it off again', async () => {
    const c = await customer();
    await refused(c);
    await q(`insert into app_whatsapp_opt_backs(chat_wid, chat_record_id, how, message_id, back_at) values ($1,$2,'keyword','in.start', now())`, [c.wid, c.chat]);
    expect(await offRow(c)).toMatchObject({ back_how: 'keyword' });
    const id = await broadcast('launch', [c]);
    expect(await claim()).toEqual([c.wid]);
    await q(`update app_whatsapp_marketing_off set back_at = now() - interval '1 hour' where chat_wid = $1`, [c.wid]);
    await service(() => q('select public.app_whatsapp_broadcast_sent($1,$2,$3,null,false)', [id, c.wid, `wamid.again.${c.wid}`]));
    await service(() => q(`select public.app_whatsapp_broadcast_ack($1,'failed','{"code":131050}'::jsonb)`, [`wamid.again.${c.wid}`]));
    expect(await offRow(c)).toMatchObject({ back_at: null, back_how: null });
  });

  it('comes back through a person who can open the conversation and undo a stop, with their name', async () => {
    const c = await customer();
    await refused(c);
    const seen = await as(PEOPLE.manager, () => q('select chat_wid from app_whatsapp_marketing_off where chat_wid=$1', [c.wid]));
    expect(seen).toHaveLength(1);
    expect(await as(PEOPLE.manager, () => scalar<{ back: boolean }>('select public.app_wa_marketing_back($1)', [c.wid]))).toEqual({ back: true });
    expect(await offRow(c)).toMatchObject({ back_how: 'person', back_by: PEOPLE.manager });
  });

  it('refuses someone who cannot open the conversation, or has no conversations key', async () => {
    const c = await customer([PEOPLE.owner]);
    await refused(c);
    await expect(as(PEOPLE.manager, () => q('select public.app_wa_marketing_back($1)', [c.wid]))).rejects.toThrow(/access denied/);
    await expect(as(PEOPLE.other, () => q('select public.app_wa_marketing_back($1)', [c.wid]))).rejects.toThrow(/permission required/);
    expect(await as(PEOPLE.other, () => q('select * from app_whatsapp_marketing_off'))).toEqual([]);
    expect(await offRow(c)).toMatchObject({ back_at: null });
  });

  it('keeps the inner door and the triggers away from signed-in people', async () => {
    await expect(as(PEOPLE.manager, () => q(`insert into app_whatsapp_marketing_off(chat_wid, off_at) values ('x@c.us', now())`))).rejects.toThrow(/permission denied/);
    for (const fn of ['app_private.wa_marketing_off_record()', 'app_private.wa_marketing_back_on_start()', 'app_private.wa_broadcast_marketing(uuid)']) {
      expect(await scalar(`select has_function_privilege('authenticated', $1, 'execute')`, [fn])).toBe(false);
    }
  });
});

describe('flows and the estimate (migration 20261221800000)', () => {
  beforeAll(async () => { await db.exec(migration('20261221800000_whatsapp_flows_marketing_estimate.sql')); });

  it('counts a draft as the person asking, so the estimate is what scheduling takes', async () => {
    const tag = await scalar<string>(`insert into app_whatsapp_tags(key, label_ar, label_en) values ('fair', 'المعرض', 'Fair') returning id`);
    const seen = [await customer(), await customer()];
    const hidden = await customer([PEOPLE.owner]);
    for (const c of [...seen, hidden]) await q('insert into app_whatsapp_chat_tags(chat_record_id, chat_wid, tag_id) values ($1,$2,$3)', [c.chat, c.wid, tag]);
    const draft = await scalar<string>(`insert into app_whatsapp_broadcasts(name, session_name, template_name, template_language, status, audience)
      values ('Fair', $1, 'launch', 'ar', 'draft', $2) returning id`, [LINE, JSON.stringify({ include_tags: [tag], exclude_tags: [], wrote_within_days: null })]);
    expect(await scalar<boolean>("select prosecdef from pg_proc where proname = 'app_whatsapp_broadcast_estimate'")).toBe(false);
    const audience = await as(PEOPLE.manager, () => scalar<number>('select count(*)::int from app_private.whatsapp_audience($1)',
      [JSON.stringify({ include_tags: [tag], exclude_tags: [], wrote_within_days: null })]));
    const estimate = await as(PEOPLE.manager, () => scalar<Record<string, number>>('select public.app_whatsapp_broadcast_estimate($1)', [draft]));
    expect(estimate.count).toBe(2);
    expect(estimate.count).toBe(audience);
    expect(estimate).toMatchObject({ currency: 'SAR' });
    // The owner sees all three: the same draft counts three for them.
    expect((await as(PEOPLE.owner, () => scalar<Record<string, number>>('select public.app_whatsapp_broadcast_estimate($1)', [draft]))).count).toBe(3);
  });

  it('counts every recipient of a scheduled broadcast, and refuses without the permission', async () => {
    const sent = await broadcast('launch', [await customer(), await customer([PEOPLE.owner])], 'done');
    expect((await as(PEOPLE.manager, () => scalar<Record<string, number>>('select public.app_whatsapp_broadcast_estimate($1)', [sent]))).count).toBe(2);
    await expect(as(PEOPLE.agent, () => scalar('select public.app_whatsapp_broadcast_estimate($1)', [sent]))).rejects.toThrow(/permission required/);
  });

  it('records a flow\'s 131050 like a broadcast: keeps the links, and turns it off again after a way back', async () => {
    const c = await customer();
    const first = await broadcast('launch', [c], 'done');
    await q(`insert into app_whatsapp_marketing_off(chat_wid, chat_record_id, off_at, broadcast_id, back_at, back_how)
      values ($1, $2, now() - interval '2 days', $3, now() - interval '1 day', 'keyword')`, [c.wid, c.chat, first]);
    await service(() => q('select public.app_whatsapp_marketing_off_flow($1, null)', [c.wid]));
    expect((await q('select chat_record_id, broadcast_id, back_at, back_how from app_whatsapp_marketing_off where chat_wid = $1', [c.wid]))[0])
      .toEqual({ chat_record_id: c.chat, broadcast_id: first, back_at: null, back_how: null });
    await expect(as(PEOPLE.owner, () => q('select public.app_whatsapp_marketing_off_flow($1, null)', [c.wid]))).rejects.toThrow(/permission denied/);
  });

  it('adds what each flow skipped to its figures, counts only on the run it holds, and replays', async () => {
    const flow = await scalar<string>(`insert into app_whatsapp_flows(name_ar, name_en) values ('ترحيب', 'Welcome') returning id`);
    const lease = crypto.randomUUID();
    const run = await scalar<string>(`insert into app_whatsapp_flow_runs(flow_id, flow_version, session_name, chat_wid, status, state, trigger, lease_token)
      values ($1,1,$2,'966500000009@c.us','running','{}','keyword',$3) returning id`, [flow, LINE, lease]);
    await service(() => q('select public.app_whatsapp_flow_run_marketing_skipped($1, $2)', [run, crypto.randomUUID()]));
    await service(() => q('select public.app_whatsapp_flow_run_marketing_skipped($1, $2)', [run, lease]));
    await service(() => q('select public.app_whatsapp_flow_run_marketing_skipped($1, $2)', [run, lease]));
    expect(await scalar<number>('select marketing_skipped from app_whatsapp_flow_runs where id = $1', [run])).toBe(2);
    await expect(as(PEOPLE.owner, () => q('select public.app_whatsapp_flow_run_marketing_skipped($1, $2)', [run, lease]))).rejects.toThrow(/permission denied/);
    const stats = await as(PEOPLE.owner, () => scalar<Record<string, Record<string, number>>>('select public.app_whatsapp_flow_stats()'));
    expect(Number(stats[flow]!.marketing_skipped)).toBe(2);
    await expect(q('update app_whatsapp_flow_runs set marketing_skipped = -1')).rejects.toThrow(/marketing_skipped_check/);
    await db.exec(migration('20261221800000_whatsapp_flows_marketing_estimate.sql'));
    expect(await scalar<number>("select count(*)::int from pg_proc where proname = 'app_whatsapp_broadcast_estimate'")).toBe(1);
  });
});

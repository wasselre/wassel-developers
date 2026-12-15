/**
 * Migration 20261222100000_whatsapp_consent on the real migrations, in a throwaway database: a customer's agreement to
 * marketing is recorded with how, wording, who and when; a marketing broadcast reaches only those who agreed (the
 * count, the estimate, scheduling and the claim), a utility one everyone; STOP withdraws it and START records it.
 * Synthetic data only; nothing is sent.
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
let seededRequire: boolean | null = null;
const mode = async (require: boolean) => {
  const now = await as(PEOPLE.manager, () => scalar<{ version: number }>('select public.app_whatsapp_consent_mode()'));
  return as(PEOPLE.manager, () => scalar('select public.app_whatsapp_consent_mode_save($1,$2)', [require, now.version]));
};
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
  // The WhatsApp workspace (20261218400000) is outside this chain: its kind stands in, with a role for the manager.
  await db.exec(`ALTER TABLE app_permission_catalog DROP CONSTRAINT IF EXISTS app_permission_catalog_workspace_kind_check;
    ALTER TABLE app_workspaces DROP CONSTRAINT IF EXISTS app_workspaces_kind_check;
    ALTER TABLE app_workspace_roles ADD COLUMN IF NOT EXISTS follows_role_id uuid;
    INSERT INTO app_workspaces(kind, name_en, name_ar) VALUES ('whatsapp', 'WhatsApp', 'واتساب');`);
  await db.exec(migration('20261221100000_whatsapp_broadcast_resend.sql'));
  await db.exec(migration('20261221800000_whatsapp_flows_marketing_estimate.sql'));
  await db.exec(migration('20261222100000_whatsapp_consent.sql'));
  const wa = await scalar<string>("select id from app_workspaces where kind='whatsapp'");
  const waRole = await scalar<string>(`insert into app_workspace_roles(workspace_id, key, name_ar, name_en) values ($1, 'campaigns', 'الحملات', 'Campaigns') returning id`, [wa]);
  await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'whatsapp.consent.manage', 'all'), ($1, 'whatsapp.consent.view', 'all')`, [waRole]);
  await as(PEOPLE.owner, () => scalar('select public.app_access_save($1,$2,$3)', [wa, 'member_save', JSON.stringify({ user_id: PEOPLE.manager, role_ids: [waRole] })]));
  // This database already has lines and conversations, so the setting starts off; most tests run with it on.
  seededRequire = await scalar<boolean>('select require_opt_in from app_whatsapp_consent_settings');
  await mode(true);
}, 180_000);
afterAll(async () => { await db?.close(); });

beforeEach(async () => {
  await db.exec(`DELETE FROM app_whatsapp_broadcasts; DELETE FROM app_whatsapp_marketing_off; DELETE FROM app_whatsapp_opt_backs;
    DELETE FROM app_whatsapp_opt_outs; DELETE FROM app_whatsapp_opt_ins; DELETE FROM app_whatsapp_consent_log;`);
});

const agree = (c: Customer, how = 'call', wording = 'Offers on new projects by WhatsApp') =>
  as(PEOPLE.manager, () => scalar('select public.app_whatsapp_consent_record($1,$2,$3)', [c.wid, how, wording]));
async function draft(template: string, tag: string): Promise<string> {
  return scalar<string>(`insert into app_whatsapp_broadcasts(name, session_name, template_name, template_language, status, audience)
    values ('Fair', $1, $2, 'ar', 'draft', $3) returning id`, [LINE, template, JSON.stringify({ include_tags: [tag], exclude_tags: [], wrote_within_days: null })]);
}
async function tagged(people: Customer[]): Promise<string> {
  const tag = await scalar<string>(`insert into app_whatsapp_tags(key, label_ar, label_en) values ($1, 'معرض', 'Fair') returning id`, [`t${seq++}`]);
  for (const c of people) await q('insert into app_whatsapp_chat_tags(chat_record_id, chat_wid, tag_id) values ($1,$2,$3)', [c.chat, c.wid, tag]);
  return tag;
}
const reach = (tag: string, template: string) => as(PEOPLE.manager, () => scalar<Record<string, number | boolean>>(
  'select public.app_whatsapp_broadcast_reach($1,$2,$3,$4)', [JSON.stringify({ include_tags: [tag], exclude_tags: [], wrote_within_days: null }), LINE, template, 'ar']));

describe('consent to marketing (migration 20261222100000)', () => {
  it('seeds its two keys to whoever sends campaigns, and records each agreement with how, wording and who', async () => {
    expect(await scalar<number>("select count(*)::int from app_permission_catalog where key in ('whatsapp.consent.view','whatsapp.consent.manage')")).toBe(2);
    const c = await customer();
    await agree(c, 'in_person', 'Offers by WhatsApp, signed at the sales office');
    expect((await q('select how, wording, recorded_by, withdrawn_at from app_whatsapp_opt_ins where chat_wid=$1', [c.wid]))[0])
      .toEqual({ how: 'in_person', wording: 'Offers by WhatsApp, signed at the sales office', recorded_by: PEOPLE.manager, withdrawn_at: null });
    expect(await scalar<number>("select count(*)::int from app_whatsapp_consent_log where chat_wid=$1 and action='agreed'", [c.wid])).toBe(1);
    await expect(agree(c, 'call', 'x')).rejects.toThrow(/agreed to is required/);
    await expect(agree(c, 'import', 'Imported list')).rejects.toThrow(/How they agreed/);
    // Without the key, and for a conversation they cannot open, it is refused.
    await expect(as(PEOPLE.agent, () => q('select public.app_whatsapp_consent_record($1,$2,$3)', [c.wid, 'call', 'Offers please']))).rejects.toThrow(/denied|permission/i);
    const hidden = await customer([PEOPLE.owner]);
    await expect(agree(hidden)).rejects.toThrow(/Conversation access denied/);
    // Nobody writes the tables directly.
    await expect(as(PEOPLE.manager, () => q(`insert into app_whatsapp_opt_ins(chat_wid, how, wording) values ('x@c.us','call','Offers please')`))).rejects.toThrow(/permission denied/);
  });

  it('marketing reaches only those who agreed, in the count, the estimate, scheduling and the claim; utility reaches all', async () => {
    const [a, b, c] = [await customer(), await customer(), await customer()];
    const tag = await tagged([a, b, c]);
    await agree(a);
    await agree(b);
    expect(await reach(tag, 'launch')).toMatchObject({ count: 2, matched: 3, without_consent: 1, marketing: true });
    expect(await reach(tag, 'reminder')).toMatchObject({ count: 3, without_consent: 0, marketing: false });
    const d = await draft('launch', tag);
    expect((await as(PEOPLE.manager, () => scalar<Record<string, number>>('select public.app_whatsapp_broadcast_estimate($1)', [d]))).count).toBe(2);
    // The browser cannot ask for everyone: scheduling reads the template itself.
    await q(`update app_whatsapp_broadcasts set audience = audience || '{"consent_required":false}' where id=$1`, [d]);
    await as(PEOPLE.manager, () => q('select public.app_whatsapp_broadcast_schedule($1, null, 1)', [d]));
    expect(await scalar<number>('select count(*)::int from app_whatsapp_broadcast_recipients where broadcast_id=$1', [d])).toBe(2);
    // Withdrawn after scheduling: the claim leaves them out at their turn.
    await as(PEOPLE.manager, () => q('select public.app_whatsapp_consent_withdraw($1)', [b.wid]));
    expect((await claim()).sort()).toEqual([a.wid]);
    expect(await recipient(d, b)).toMatchObject({ status: 'skipped', error: { reason: 'no_consent' } });
    // A utility template still reaches someone who never agreed.
    const u = await broadcast('reminder', [c]);
    expect(await claim()).toEqual([c.wid]);
    expect(await recipient(u, c)).toMatchObject({ status: 'sending' });
  });

  it('starts off for a company that already has conversations; off, marketing reaches all but stops and 131050', async () => {
    expect(seededRequire).toBe(false);
    const [a, b, c] = [await customer(), await customer(), await customer()];
    await q(`insert into app_whatsapp_opt_outs(chat_wid, chat_record_id, source) values ($1,$2,'keyword')`, [b.wid, b.chat]);
    await q(`insert into app_whatsapp_marketing_off(chat_wid, chat_record_id, off_at) values ($1,$2,now())`, [c.wid, c.chat]);
    await mode(false);
    try {
      const shown = await as(PEOPLE.manager, () => scalar<Record<string, unknown>>('select public.app_whatsapp_consent_mode()'));
      expect(shown.require_opt_in).toBe(false);
      // The banner: conversations with no agreement and no stop (a and c here, among the ones the manager may open).
      expect(Number(shown.without_record)).toBeGreaterThanOrEqual(2);
      expect((await as(PEOPLE.manager, () => scalar<Record<string, unknown>>('select public.app_whatsapp_consent_of($1)', [a.wid])))).toMatchObject({ agreed: true, required: false });
      const tag = await tagged([a, b, c]);
      expect(await reach(tag, 'launch')).toMatchObject({ count: 1, without_consent: 1, consent_required: false });
      // Only the manage key changes it, and a stale version is refused.
      await expect(as(PEOPLE.agent, () => q('select public.app_whatsapp_consent_mode_save(true, 0)'))).rejects.toThrow(/permission/i);
      await expect(as(PEOPLE.manager, () => q('select public.app_whatsapp_consent_mode_save(true, 0)'))).rejects.toThrow(/version_mismatch/);
    } finally { await mode(true); }
    expect((await as(PEOPLE.manager, () => scalar<Record<string, unknown>>('select public.app_whatsapp_consent_of($1)', [a.wid])))).toMatchObject({ agreed: false, required: true });
  });

  it('off, a withdrawal or a "does not want marketing" record still leaves the customer out', async () => {
    const [a, b, c] = [await customer(), await customer(), await customer()];
    await agree(a);
    await mode(false);
    try {
      await as(PEOPLE.manager, () => q('select public.app_whatsapp_consent_withdraw($1)', [a.wid]));
      // No record at all: the person records that the customer does not want marketing.
      const declined = await as(PEOPLE.manager, () => scalar<Record<string, unknown>>('select public.app_whatsapp_consent_withdraw($1)', [b.wid]));
      expect(declined).toMatchObject({ how: 'declined', withdrawn_how: 'person' });
      await expect(as(PEOPLE.manager, () => q('select public.app_whatsapp_consent_withdraw($1)', [b.wid]))).rejects.toThrow(/Already recorded/);
      const tag = await tagged([a, b, c]);
      expect(await reach(tag, 'launch')).toMatchObject({ count: 1, without_consent: 2, consent_required: false });
      // Agreeing later replaces the refusal.
      await agree(b);
      expect(await reach(tag, 'launch')).toMatchObject({ count: 2 });
    } finally { await mode(true); }
  });

  it('a salesperson who sends in chats records consent with the Sales key, without the WhatsApp keys', async () => {
    const senders = await scalar<number>("select count(*)::int from app_workspace_role_permissions where permission_key='conversations.send'");
    expect(await scalar<number>("select count(*)::int from app_workspace_role_permissions where permission_key='conversations.consent_record'")).toBe(senders);
    // A Sales role that sends in chats and holds no WhatsApp key.
    const sales = await scalar<string>("select id from app_workspaces where kind='sales'");
    const seller = await scalar<string>(`select r.id from app_workspace_roles r join app_workspace_role_permissions p on p.role_id = r.id
      where r.workspace_id = $1 and p.permission_key = 'conversations.send' and r.key <> 'manager' limit 1`, [sales]);
    await as(PEOPLE.owner, () => scalar('select public.app_access_save($1,$2,$3)', [sales, 'member_save', JSON.stringify({ user_id: PEOPLE.agent, role_ids: [seller] })]));
    expect(await as(PEOPLE.agent, () => scalar<boolean>("select app_private.has('whatsapp','whatsapp.consent.manage')"))).toBe(false);
    const c = await customer([PEOPLE.agent]);
    const holds = await as(PEOPLE.agent, () => scalar<boolean>("select app_private.has('sales','conversations.consent_record')"));
    if (holds) {
      await as(PEOPLE.agent, () => q('select public.app_whatsapp_consent_record($1,$2,$3)', [c.wid, 'call', 'Offers on new projects']));
      expect(await scalar<string>('select recorded_by::text from app_whatsapp_opt_ins where chat_wid=$1', [c.wid])).toBe(PEOPLE.agent);
    } else {
      await expect(as(PEOPLE.agent, () => q('select public.app_whatsapp_consent_record($1,$2,$3)', [c.wid, 'call', 'Offers on new projects']))).rejects.toThrow(/permission/);
    }
    expect(holds).toBe(true);
  });

  it('STOP withdraws it, START records it, and a person cannot record one over a stop', async () => {
    const c = await customer();
    await agree(c);
    await q(`insert into app_whatsapp_opt_outs(chat_wid, chat_record_id, source) values ($1,$2,'keyword')`, [c.wid, c.chat]);
    expect((await q('select withdrawn_how from app_whatsapp_opt_ins where chat_wid=$1', [c.wid]))[0]).toEqual({ withdrawn_how: 'stop' });
    await expect(agree(c)).rejects.toThrow(/asked to stop/);
    await q('delete from app_whatsapp_opt_outs where chat_wid=$1', [c.wid]);
    await q(`insert into app_whatsapp_opt_backs(chat_wid, chat_record_id, how, message_id, back_at) values ($1,$2,'keyword','wamid.s',now())`, [c.wid, c.chat]);
    expect((await q('select how, withdrawn_at from app_whatsapp_opt_ins where chat_wid=$1', [c.wid]))[0]).toEqual({ how: 'keyword', withdrawn_at: null });
    expect(await scalar<string[]>('select array_agg(action order by id) from app_whatsapp_consent_log where chat_wid=$1', [c.wid])).toEqual(['agreed', 'withdrawn', 'agreed']);
    // Turned marketing off at WhatsApp: not agreed while it lasts.
    await q(`insert into app_whatsapp_marketing_off(chat_wid, chat_record_id, off_at) values ($1,$2,now())`, [c.wid, c.chat]);
    expect((await as(PEOPLE.manager, () => scalar<Record<string, unknown>>('select public.app_whatsapp_consent_of($1)', [c.wid]))).agreed).toBe(false);
  });

  it('lists each group with counts, only for conversations the person may open', async () => {
    const [a, b] = [await customer(), await customer()];
    const hidden = await customer([PEOPLE.owner]);
    await agree(a);
    await as(PEOPLE.owner, () => q('select public.app_whatsapp_consent_record($1,$2,$3)', [hidden.wid, 'chat', 'Offers please']));
    await q(`insert into app_whatsapp_opt_outs(chat_wid, chat_record_id, source) values ($1,$2,'keyword')`, [b.wid, b.chat]);
    const list = await as(PEOPLE.manager, () => scalar<{ rows: { chat_wid: string }[]; counts: Record<string, number> }>('select public.app_whatsapp_consent_list($1)', ['agreed']));
    expect(list.rows.map((r) => r.chat_wid)).toEqual([a.wid]);
    expect(list.counts).toMatchObject({ agreed: 1, stopped: 1, withdrawn: 0, marketing_off: 0 });
    await expect(as(PEOPLE.agent, () => q("select public.app_whatsapp_consent_list('agreed')"))).rejects.toThrow(/Permission required/);
  });

  it('saves the company\'s stop words with the built-in ones kept, and replays', async () => {
    const words = await as(PEOPLE.manager, () => scalar<{ opt_out_exact: string[]; opt_out_phrases: string[]; version: number }>('select public.app_whatsapp_consent_words()'));
    const saved = await as(PEOPLE.manager, () => scalar<{ opt_out_exact: string[]; version: number }>('select public.app_whatsapp_consent_words_save($1,$2,$3)',
      [words.opt_out_phrases, [...words.opt_out_exact, ' كفى '], words.version]));
    expect(saved.opt_out_exact).toContain('كفى');
    await expect(as(PEOPLE.manager, () => q('select public.app_whatsapp_consent_words_save($1,$2,$3)', [[], [], saved.version]))).rejects.toThrow(/opt_out_kept/);
    await expect(as(PEOPLE.manager, () => q('select public.app_whatsapp_consent_words_save($1,$2,$3)', [words.opt_out_phrases, words.opt_out_exact, words.version]))).rejects.toThrow(/version_mismatch/);
    await db.exec(migration('20261222100000_whatsapp_consent.sql'));
    expect(await scalar<number>("select count(*)::int from app_permission_catalog where key like 'whatsapp.consent.%'")).toBe(2);
  });
});

describe('a flow step skipped for no consent (migration 20261224500000)', () => {
  it('counts each reason, tells a person who may open the chat until consent is recorded, and replays', async () => {
    // Its header list part reads Meta's events (20261222300000), which this chain has not needed so far.
    await db.exec(migration('20261222300000_whatsapp_meta_alerts.sql'));
    await db.exec(migration('20261224500000_whatsapp_flow_skips_polish.sql'));
    const [c, hidden] = [await customer(), await customer([PEOPLE.owner])];
    const flow = await scalar<string>(`insert into app_whatsapp_flows(name_ar, name_en) values ('ترحيب', 'Welcome') returning id`);
    const lease = crypto.randomUUID();
    const run = async (who: Customer) => scalar<string>(`insert into app_whatsapp_flow_runs(flow_id, flow_version, session_name, chat_wid, chat_record_id, status, state, trigger, lease_token)
      values ($1,1,$2,$3,$4,'running','{}','keyword',$5) returning id`, [flow, LINE, who.wid, who.chat, lease]);
    const [r1, r2] = [await run(c), await run(hidden)];
    await service(() => q(`select public.app_whatsapp_flow_run_skipped($1, $2, 'no_consent')`, [r1, lease]));
    await service(() => q(`select public.app_whatsapp_flow_run_skipped($1, $2, 'marketing_off')`, [r1, lease]));
    await service(() => q(`select public.app_whatsapp_flow_run_skipped($1, $2, 'no_consent')`, [r1, crypto.randomUUID()]));
    await service(() => q(`select public.app_whatsapp_flow_run_skipped($1, $2, 'no_consent')`, [r2, lease]));
    await expect(service(() => q(`select public.app_whatsapp_flow_run_skipped($1, $2, 'other')`, [r1, lease]))).rejects.toThrow(/Unknown skip reason/);
    await expect(as(PEOPLE.owner, () => q(`select public.app_whatsapp_flow_run_skipped($1, $2, 'no_consent')`, [r1, lease]))).rejects.toThrow(/permission denied/);
    await service(() => q(`select public.app_whatsapp_flow_run_skipped($1, $2, 'stopped')`, [r2, lease]));
    expect((await q('select marketing_skipped, consent_skipped, off_skipped, last_skip_reason from app_whatsapp_flow_runs where id = $1', [r1]))[0])
      .toEqual({ marketing_skipped: 2, consent_skipped: 1, off_skipped: 1, last_skip_reason: 'marketing_off' });
    const stats = await as(PEOPLE.owner, () => scalar<Record<string, Record<string, number>>>('select public.app_whatsapp_flow_stats()'));
    expect([stats[flow]!.marketing_skipped, stats[flow]!.consent_skipped, stats[flow]!.off_skipped].map(Number)).toEqual([4, 2, 1]);

    // The chat's line follows the newest skip for no consent only: r1's last skip was for marketing off.
    const line = (who: string, wid: string) => as(who, () => scalar<Record<string, unknown> | null>('select public.app_whatsapp_chat_flow_skip($1)', [wid]));
    expect(await line(PEOPLE.manager, c.wid)).toBeNull();
    await service(() => q(`select public.app_whatsapp_flow_run_skipped($1, $2, 'no_consent')`, [r1, lease]));
    expect(await line(PEOPLE.manager, c.wid)).toMatchObject({ reason: 'no_consent', flow_name_ar: 'ترحيب', flow_name_en: 'Welcome' });
    expect(await line(PEOPLE.manager, hidden.wid)).toBeNull();
    expect(await line(PEOPLE.other, c.wid)).toBeNull();
    await agree(c);
    expect(await line(PEOPLE.manager, c.wid)).toBeNull();
    await expect(q("update app_whatsapp_flow_runs set consent_skipped = marketing_skipped + 1 where id = $1", [r1])).rejects.toThrow(/consent_skipped_check/);
    await expect(q("update app_whatsapp_flow_runs set off_skipped = marketing_skipped where id = $1", [r1])).rejects.toThrow(/consent_skipped_check/);

    await db.exec(migration('20261224500000_whatsapp_flow_skips_polish.sql'));
    expect(await scalar<number>("select count(*)::int from pg_proc where proname = 'app_whatsapp_chat_flow_skip'")).toBe(1);
  });

  it("gives the runner the real reason marketing may not go: a stop, then marketing off, then no consent", async () => {
    await db.exec(migration('20261224500000_whatsapp_flow_skips_polish.sql'));
    const c = await customer();
    const reason = () => service(() => scalar<string | null>('select public.app_whatsapp_marketing_block($1)', [c.wid]));
    expect(await reason()).toBe('no_consent');
    await agree(c);
    expect(await reason()).toBeNull();
    await q(`insert into app_whatsapp_marketing_off(chat_wid, chat_record_id, off_at) values ($1,$2,now())`, [c.wid, c.chat]);
    expect(await reason()).toBe('marketing_off');
    await q(`insert into app_whatsapp_opt_outs(chat_wid, chat_record_id, source) values ($1,$2,'keyword')`, [c.wid, c.chat]);
    expect(await reason()).toBe('stopped');
    await expect(as(PEOPLE.owner, () => q('select public.app_whatsapp_marketing_block($1)', [c.wid]))).rejects.toThrow(/permission denied/);
  });

  it('lists the conversations with no recorded consent as their own group, as the setting counts them', async () => {
    await db.exec(migration('20261224500000_whatsapp_flow_skips_polish.sql'));
    const [c, hidden] = [await customer(), await customer([PEOPLE.owner])];
    const list = (view: string, search: string) => as(PEOPLE.manager, () => scalar<{ rows: Array<{ chat_wid: string; how: string }>; counts: Record<string, number> }>(
      'select public.app_whatsapp_consent_list($1, $2)', [view, search]));
    const mine = await list('none', c.wid);
    expect(mine.rows).toMatchObject([{ chat_wid: c.wid, how: 'none' }]);
    expect(mine.counts.none).toBe(1);
    expect((await list('none', hidden.wid)).rows).toEqual([]);
    await agree(c);
    expect((await list('none', c.wid)).rows).toEqual([]);
    expect((await list('agreed', c.wid)).rows).toHaveLength(1);
    await expect(as(PEOPLE.manager, () => q("select public.app_whatsapp_consent_list('other', null)"))).rejects.toThrow(/Unknown list/);
    // A record the person's row security cannot see (no chat record on it) still keeps the customer out of the group.
    const d = await customer();
    await q(`insert into app_whatsapp_opt_ins(chat_wid, chat_record_id, how, wording) values ($1, null, 'call', 'Offers by WhatsApp')`, [d.wid]);
    expect((await list('none', d.wid)).rows).toEqual([]);
  });
});

describe("the header's WhatsApp list says which Meta news is good (migration 20261224500000)", () => {
  it('marks approved and back-to-high as good, a rejection and a line down as not', async () => {
    await q('update app_whatsapp_line_alert_settings set recipient_user_ids = $1', [[PEOPLE.manager]]);
    const record = (field: string, value: Record<string, unknown>) => service(() => scalar(
      'select public.app_whatsapp_meta_event_record($1,$2,$3,$4)', [SIGNUP_WABA, field, JSON.stringify(value), '2026-12-15T09:00:00Z']));
    await record('message_template_status_update', { event: 'APPROVED', message_template_id: 900101, message_template_name: 'offer', message_template_language: 'ar' });
    await record('message_template_status_update', { event: 'REJECTED', message_template_id: 900102, message_template_name: 'promo', message_template_language: 'ar' });
    await record('message_template_quality_update', { new_quality_score: 'GREEN', previous_quality_score: 'RED', message_template_id: 900103, message_template_name: 'hello', message_template_language: 'ar' });
    await q(`insert into notifications(user_id, kind, title_ar, title_en, url) values ($1, 'whatsapp_line_down', 'خط المبيعات متوقف', 'Sales line is down', '/whatsapp-workspace/lines')`, [PEOPLE.manager]);
    const list = await as(PEOPLE.manager, () => scalar<Array<{ kind: string; title_en: string; good: boolean }>>('select public.app_whatsapp_line_notices()'));
    const good = Object.fromEntries(list.map((n) => [n.title_en, n.good]));
    expect(good).toEqual({
      'Template "offer" (ar) was approved': true,
      'Template "promo" (ar) was rejected': false,
      'Template "hello" (ar): quality is high again': true,
      'Sales line is down': false,
    });
    await q("delete from notifications where kind in ('whatsapp_line_down', 'whatsapp_meta_alert')");
  });
});

/** One function of a migration this chain does not load whole, from its head to the end of its body. */
const statement = (name: string, head: string) => {
  const text = migration(name);
  const start = text.indexOf(head);
  if (start < 0) throw new Error(`${head} not in ${name}`);
  const close = text.indexOf('$$', text.indexOf('$$', start) + 2);
  return text.slice(start, text.indexOf(';', close) + 1);
};

describe('the inbox key opens chat rows, and template news reaches template managers (migration 20261225300000)', () => {
  let wa = '';
  let twin = '';
  let waManager = '';
  let waDefault = '';
  const chats: Record<string, string> = {};
  const seen = async (who: string) => (await as(who, () => q<{ id: string }>(
    'select id from records where id = any($1::uuid[]) order by id', [Object.values(chats)]))).map((r) => r.id);
  const messages = async (who: string) => (await as(who, () => q<{ id: string }>('select id from chat_messages where id like $1 order by id', ['inbox.%']))).map((r) => r.id);
  const named = (...names: string[]) => names.map((n) => chats[n]!).sort();
  const before: Record<string, [string[], string[]]> = {};

  beforeAll(async () => {
    // 20261222300000 and 20261224500000, unless the describes above loaded them.
    if (!(await scalar('select to_regclass($1)', ['public.app_whatsapp_meta_events']))) await db.exec(migration('20261222300000_whatsapp_meta_alerts.sql'));
    await db.exec(migration('20261224500000_whatsapp_flow_skips_polish.sql'));
    // The pieces of 20261218400000 and 20261223200000 this chain leaves out stand in: the keys, the moves, a twin.
    await db.exec(`CREATE TABLE IF NOT EXISTS app_private.permission_moves (from_kind text NOT NULL, from_key text NOT NULL, to_kind text NOT NULL,
        to_key text NOT NULL REFERENCES public.app_permission_catalog(key), PRIMARY KEY (from_kind, from_key));
      INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
        ('whatsapp.inbox.view', 'whatsapp', false, false, 'Open the chats in the WhatsApp workspace', 'فتح المحادثات في مساحة واتساب', 10),
        ('whatsapp.alerts.manage', 'whatsapp', false, false, 'Choose who is told when a WhatsApp line drops', 'اختيار من يُبلَّغ عند انقطاع خط واتساب', 24),
        ('whatsapp.templates.manage', 'whatsapp', false, false, 'Create and delete WhatsApp message templates', 'إنشاء قوالب رسائل واتساب وحذفها', 49)
      ON CONFLICT (key) DO NOTHING;
      INSERT INTO app_private.permission_moves VALUES ('technical', 'connections.alerts.manage', 'whatsapp', 'whatsapp.alerts.manage') ON CONFLICT DO NOTHING;
      ${statement('20261206210000_access_speed.sql', 'CREATE OR REPLACE FUNCTION app_private.can_in(')}
      ${statement('20261206210000_access_speed.sql', 'CREATE OR REPLACE FUNCTION app_private.can(p_kind text, p_key text)')}
      ALTER TABLE app_whatsapp_flow_runs ADD COLUMN IF NOT EXISTS held_input jsonb;
      CREATE OR REPLACE FUNCTION app_private.whatsapp_line_held(p text) RETURNS boolean LANGUAGE sql AS $f$ SELECT false $f$;
      CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_health_due() RETURNS SETOF text LANGUAGE sql AS $f$ SELECT NULL::text WHERE false $f$;
      CREATE OR REPLACE FUNCTION app_private.module_on(p text) RETURNS boolean LANGUAGE sql AS $f$ SELECT true $f$;
      CREATE OR REPLACE FUNCTION app_private.sales_latest_result_by(p_client text, p_people text[]) RETURNS boolean LANGUAGE sql STABLE AS $f$ SELECT false $f$;
      ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
      GRANT EXECUTE ON FUNCTION app_private.sales_id(jsonb) TO authenticated;`);
    await db.exec(migration('20261223200000_whatsapp_meta_alerts_from_reads.sql'));
    await db.exec(migration('20261223600000_whatsapp_meta_alerts_in_app.sql'));
    wa = await scalar<string>("select id from app_workspaces where kind='whatsapp'");
    const sales = await scalar<string>("select id from app_workspaces where kind='sales'");
    const agentRole = await scalar<string>('select id from app_workspace_roles where workspace_id=$1 and key=$2', [sales, 'agent']);
    await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'conversations.view', 'own')
      on conflict (role_id, permission_key) do update set scope = 'own'`, [agentRole]);
    // The twin of the Sales agent role was given the inbox at «all» (20261218400000); its Sales role sees its own chats.
    twin = await scalar<string>(`insert into app_workspace_roles(workspace_id, key, name_ar, name_en, follows_role_id) values ($1, 'agent', 'موظف', 'Agent', $2) returning id`, [wa, agentRole]);
    // A role made in this workspace: its manager, with the inbox at «all» and templates; the reason for the change.
    waManager = await scalar<string>(`insert into app_workspace_roles(workspace_id, key, name_ar, name_en) values ($1, 'wa_manager', 'مدير واتساب', 'WhatsApp manager') returning id`, [wa]);
    await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'whatsapp.inbox.view', 'all'),
      ($2, 'whatsapp.inbox.view', 'all'), ($2, 'whatsapp.templates.manage', 'all')`, [twin, waManager]);
    const techAdmin = await scalar<string>(`insert into app_workspace_roles(workspace_id, key, name_ar, name_en) values ($1, 'tech', 'تقني', 'Technical') returning id`, [wa]);
    await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'whatsapp.alerts.manage', 'all')`, [techAdmin]);
    await as(PEOPLE.owner, () => scalar('select public.app_access_save($1,$2,$3)', [wa, 'member_save', JSON.stringify({ user_id: PEOPLE.agent, role_ids: [twin] })]));
    await as(PEOPLE.owner, () => scalar('select public.app_access_save($1,$2,$3)', [wa, 'member_save', JSON.stringify({ user_id: PEOPLE.other, role_ids: [waManager, techAdmin] })]));
    // Chats: one with a client the agent owns, one with someone else's client, one with no client.
    const client = async (owner: string) => scalar<string>("insert into records(model_id, data) select id, $1::jsonb from models where name='clients' returning id",
      [JSON.stringify({ client_owner: owner })]);
    const [mine, theirs] = [await client(PEOPLE.agent), await client(PEOPLE.owner)];
    for (const [name, link] of [['agents', mine], ['others', theirs], ['unlinked', null]] as const) {
      const wid = `9665${String(seq++).padStart(8, '0')}@c.us`;
      chats[name] = await scalar<string>("insert into records(model_id, data) select id, $1::jsonb from models where name='chats' returning id",
        [JSON.stringify({ wid, client_link: link, visible_to: [] })]);
      // Read by the chat's number, as Sales reads them: an older message has no conversation_record_id.
      await q(`insert into chat_messages(id, chat_wid, conversation_record_id, flow, body, date) values ($1, $2, null, 'in', 'hi', now())`, [`inbox.${name}`, wid]);
    }
    // The workspace's default role is the Sales default's twin, unlinked, given the inbox at «all» (20261218400000);
    // the Sales default role reads its own chats.
    let salesDefault = await scalar<string | null>('select default_role_id from app_workspaces where id=$1', [sales]);
    if (!salesDefault) {
      salesDefault = await scalar<string>(`insert into app_workspace_roles(workspace_id, key, name_ar, name_en) values ($1, 'member', 'عضو', 'Member') returning id`, [sales]);
      await q('update app_workspaces set default_role_id=$1 where id=$2', [salesDefault, sales]);
    }
    await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'conversations.view', 'own')
      on conflict (role_id, permission_key) do update set scope = 'own'`, [salesDefault]);
    waDefault = await scalar<string>(`insert into app_workspace_roles(workspace_id, key, name_ar, name_en) values ($1, 'member', 'عضو', 'Member') returning id`, [wa]);
    await q('update app_workspaces set default_role_id=$1 where id=$2', [waDefault, wa]);
    await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'whatsapp.inbox.view', 'all')`, [waDefault]);
    before.agent = [await seen(PEOPLE.agent), await messages(PEOPLE.agent)];
    before.other = [await seen(PEOPLE.other), await messages(PEOPLE.other)];
    await db.exec(migration('20261225300000_whatsapp_inbox_rows_alert_keys.sql'));
  }, 180_000);

  it('a twin keeps its Sales role\'s chats; the WhatsApp manager now opens every chat and its messages', async () => {
    expect(await scalar<string>("select scope from app_workspace_role_permissions where role_id=$1 and permission_key='whatsapp.inbox.view'", [twin])).toBe('own');
    // The default role reaches everyone: it takes the Sales default's «own», not the «all» it was seeded with.
    expect(await scalar<string>("select scope from app_workspace_role_permissions where role_id=$1 and permission_key='whatsapp.inbox.view'", [waDefault])).toBe('own');
    expect(await scalar<boolean>("select scoped from app_permission_catalog where key='whatsapp.inbox.view'")).toBe(true);
    // The agent's twin follows their Sales «own»: what they saw before, their own client's chat among it, and no more.
    expect(await seen(PEOPLE.agent)).toEqual(before.agent![0]);
    // Their messages are those of the chats they can open (this chain has no other rule on messages).
    const byChat = Object.fromEntries(Object.entries(chats).map(([name, id]) => [id, `inbox.${name}`]));
    expect(await messages(PEOPLE.agent)).toEqual(before.agent![0].map((id) => byChat[id]).sort());
    expect(before.agent![0]).toContain(chats.agents);
    expect(before.agent![0]).not.toContain(chats.unlinked);
    // The WhatsApp manager saw none of these chats before; now every client's chat, as a Sales «all» does. A chat with
    // no client (a relative, another department's line) stays out, at any scope.
    expect(before.other).toEqual([[], []]);
    expect(await seen(PEOPLE.other)).toEqual(named('agents', 'others'));
    expect(await messages(PEOPLE.other)).toEqual(['inbox.agents', 'inbox.others']);
    // What the conversation reads beside its messages opens with it.
    expect((await q<{ tablename: string }>("select tablename from pg_policies where policyname like '%_inbox_read' and tablename <> 'records' order by 1")).map((r) => r.tablename))
      .toEqual(expect.arrayContaining(['app_whatsapp_flow_runs', 'app_whatsapp_marketing_off', 'app_whatsapp_opt_ins']));
    // Without the key: nothing more than before.
    await q("delete from app_workspace_role_permissions where role_id=$1 and permission_key='whatsapp.inbox.view'", [waManager]);
    expect(await seen(PEOPLE.other)).toEqual([]);
    expect(await messages(PEOPLE.other)).toEqual([]);
    await q("insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'whatsapp.inbox.view', 'team')", [waManager]);
    // «team» with no Sales team is the person's own: no client of theirs here.
    expect(await seen(PEOPLE.other)).toEqual([]);
    expect(await messages(PEOPLE.other)).toEqual([]);
    await q("update app_workspace_role_permissions set scope='all' where role_id=$1 and permission_key='whatsapp.inbox.view'", [waManager]);
  });

  it('renames the alerts key with every grant, and the old names still answer', async () => {
    expect(await scalar<number>("select count(*)::int from app_permission_catalog where key='whatsapp.alerts.manage'")).toBe(0);
    expect(await scalar<string>("select label_ar from app_permission_catalog where key='whatsapp.alerts.recipients'")).toBe('اختيار من يُبلَّغ بتنبيهات واتساب');
    const answers: Record<string, string> = {};
    for (const [kind, key] of [['whatsapp', 'whatsapp.alerts.recipients'], ['whatsapp', 'whatsapp.alerts.manage'], ['technical', 'connections.alerts.manage']]) {
      answers[`other ${kind}/${key}`] = await as(PEOPLE.other, () => scalar<string>('select app_private.can($1,$2)', [kind, key]));
      answers[`agent ${kind}/${key}`] = await as(PEOPLE.agent, () => scalar<string>('select app_private.can($1,$2)', [kind, key]));
    }
    expect(answers).toEqual({
      'other whatsapp/whatsapp.alerts.recipients': 'all', 'agent whatsapp/whatsapp.alerts.recipients': 'none',
      'other whatsapp/whatsapp.alerts.manage': 'all', 'agent whatsapp/whatsapp.alerts.manage': 'none',
      'other technical/connections.alerts.manage': 'all', 'agent technical/connections.alerts.manage': 'none',
    });
  });

  it("tells a template's news to template managers as well as the chosen people; a number's only to the chosen", async () => {
    await q('update app_whatsapp_line_alert_settings set recipient_user_ids = $1', [[PEOPLE.manager]]);
    await q("delete from notifications where kind='whatsapp_meta_alert'");
    await service(() => q('select public.app_whatsapp_meta_event_record($1,$2,$3,now())', [SIGNUP_WABA, 'message_template_status_update',
      JSON.stringify({ event: 'APPROVED', message_template_id: '900001', message_template_name: 'launch', message_template_language: 'ar' })]));
    await service(() => q('select public.app_whatsapp_meta_event_record($1,$2,$3,now())', [SIGNUP_WABA, 'phone_number_quality_update',
      JSON.stringify({ event: 'FLAGGED', display_phone_number: '+966 50 000 0999', current_limit: 'TIER_1K' })]));
    const told = await q<{ user_id: string; title_en: string }>("select user_id, title_en from notifications where kind='whatsapp_meta_alert' order by title_en, user_id");
    const template = told.filter((n) => n.title_en.includes('launch')).map((n) => n.user_id).sort();
    // A system owner passes every check, but is told only when chosen (BW-5).
    expect(template).toEqual([PEOPLE.manager, PEOPLE.other].sort());
    expect(told.filter((n) => !n.title_en.includes('launch')).map((n) => n.user_id)).toEqual([PEOPLE.manager]);
  });

  it('names a number on the account\'s only line even when no line carries its phone', async () => {
    const lines = await q<{ phone_number_id: string }>('select phone_number_id from app_whatsapp_cloud_lines where waba_id = $1', [SIGNUP_WABA]);
    // Two lines on the account: no guess.
    expect(lines).toHaveLength(2);
    expect(await scalar<string>('select app_private.wa_meta_number_subject($1, $2)', [SIGNUP_WABA, '+1 555 000 0000'])).toBe('phone:15550000000');
    await q('update app_whatsapp_cloud_lines set waba_id = $1 where phone_number_id = $2', ['999000111222333', lines[1]!.phone_number_id]);
    try {
      expect(await scalar<string>('select app_private.wa_meta_number_subject($1, $2)', [SIGNUP_WABA, '+1 555 000 0000'])).toBe(`number:${lines[0]!.phone_number_id}`);
    } finally {
      await q('update app_whatsapp_cloud_lines set waba_id = $1 where phone_number_id = $2', [SIGNUP_WABA, lines[1]!.phone_number_id]);
    }
    expect(await scalar<string>('select app_private.wa_meta_number_subject($1, $2)', ['other-account', '+1 555 000 0000'])).toBe('phone:15550000000');
  });

  it('counts a skip for a stop on its own, and «إخفاء الكل» marks only the person\'s own Meta notices', async () => {
    const flow = await scalar<string>(`insert into app_whatsapp_flows(name_ar, name_en) values ('تذكير', 'Reminder') returning id`);
    const lease = crypto.randomUUID();
    const c = await customer();
    const run = await scalar<string>(`insert into app_whatsapp_flow_runs(flow_id, flow_version, session_name, chat_wid, chat_record_id, status, state, trigger, lease_token)
      values ($1,1,$2,$3,$4,'running','{}','keyword',$5) returning id`, [flow, LINE, c.wid, c.chat, lease]);
    await service(() => q(`select public.app_whatsapp_flow_run_skipped($1, $2, 'stopped')`, [run, lease]));
    const stats = await as(PEOPLE.owner, () => scalar<Record<string, Record<string, number>>>('select public.app_whatsapp_flow_stats()'));
    expect([stats[flow]!.marketing_skipped, stats[flow]!.stop_skipped].map(Number)).toEqual([1, 1]);
    await expect(q("update app_whatsapp_flow_runs set stop_skipped = marketing_skipped + 1 where id = $1", [run])).rejects.toThrow(/skip_parts_check/);

    const open = async (who: string) => scalar<number>("select count(*)::int from notifications where user_id=$1 and kind in ('whatsapp_meta_alert','whatsapp_line_down') and read_at is null", [who]);
    await q(`insert into notifications(user_id, kind, title_ar, title_en) values ($1,'whatsapp_line_down','خط','Line')`, [PEOPLE.manager]);
    const before = await open(PEOPLE.manager);
    const others = await open(PEOPLE.other);
    // One that came after the list was drawn stays (BW-6).
    const shown = await scalar<string>("select max(created_at)::text from notifications where user_id=$1 and kind='whatsapp_meta_alert'", [PEOPLE.manager]);
    await q(`insert into notifications(user_id, kind, title_ar, title_en, created_at) values ($1,'whatsapp_meta_alert','جديد','New', now() + interval '1 minute')`, [PEOPLE.manager]);
    expect(await as(PEOPLE.manager, () => scalar<number>('select public.app_whatsapp_line_notices_read_meta($1)', [shown]))).toBe(before - 1);
    expect(await open(PEOPLE.manager)).toBe(2);
    expect(await open(PEOPLE.other)).toBe(others);
  });

  it('replays', async () => {
    await db.exec(migration('20261225300000_whatsapp_inbox_rows_alert_keys.sql'));
    expect(await scalar<number>("select count(*)::int from app_workspace_role_permissions where permission_key='whatsapp.alerts.recipients'")).toBe(1);
  });
});

describe('linked clients the inbox list cannot load, and the line owner choices (migration 20261228100000)', () => {
  const ids: Record<string, string> = {};
  const states = async (who: string, asked: string[]) => Object.fromEntries((await as(who, () => q<{ client_id: string; waiting: boolean }>(
    'select client_id, waiting from public.app_whatsapp_chat_clients($1)', [asked]))).map((r) => [r.client_id, r.waiting]));

  beforeAll(async () => {
    // Sales' own chat scope (20261019130454, 20261025170000), outside this chain unless loaded above.
    if (!(await scalar("select to_regprocedure('app_private.sales_scope_all(text)')"))) {
      await db.exec(`CREATE OR REPLACE FUNCTION app_private.sales_scope_all(p_key text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
          SET search_path = pg_catalog, public, app_private, pg_temp AS $f$ SELECT app_private.is_foundation_administrator() OR app_private.can('sales', p_key) = 'all' $f$;
        GRANT EXECUTE ON FUNCTION app_private.sales_scope_all(text) TO authenticated;
        ${statement('20261025170000_sales_scope_latest_result.sql', 'CREATE OR REPLACE FUNCTION app_private.sales_scope_client_ids(p_key text)')}`);
    }
    await db.exec(migration('20261228100000_whatsapp_inbox_client_states.sql'));
    await db.exec(migration('20261228200000_whatsapp_inbox_chat_client.sql'));
    const client = async (owner: string) => scalar<string>("insert into records(model_id, data) select id, $1::jsonb from models where name='clients' returning id",
      [JSON.stringify({ client_owner: owner })]);
    ids.agents = await client(PEOPLE.agent);
    await q("update records set data = data || '{\"client_name\":\"Noura\",\"notes\":\"private\"}'::jsonb where id = $1", [ids.agents]);
    // A new client's first call is routed to the agent on duty, which would make it theirs: this one is inserted without
    // the routing triggers, so it stays the owner's alone.
    await db.exec("SET session_replication_role = replica");
    try { ids.others = await client(PEOPLE.owner); } finally { await db.exec("SET session_replication_role = origin"); }
    ids.deleted = crypto.randomUUID();
    ids.unlinked = await client(PEOPLE.agent);
    // Chats link the agent's client, the other client and a client since deleted; no chat links `unlinked`.
    for (const link of [ids.agents, ids.others, ids.deleted]) {
      await q("insert into records(model_id, data) select id, $1::jsonb from models where name='chats'",
        [JSON.stringify({ wid: `9665${String(seq++).padStart(8, '0')}@c.us`, client_link: link, visible_to: [] })]);
    }
    const followup = (clientId: string, data: Record<string, unknown>) => q("insert into records(model_id, data) select id, $1::jsonb from models where name='followups'",
      [JSON.stringify({ client_id: [clientId], ...data })]);
    // The agent's client waits on the customer; the other client has answered.
    await followup(ids.agents!, { whatsapp_state: 'message_sent_waiting_response', followup_status: 'open' });
    await db.exec("SET session_replication_role = replica");
    try { await followup(ids.others!, { whatsapp_state: 'customer_replied', followup_status: 'open', sales_rep: PEOPLE.owner }); }
    finally { await db.exec("SET session_replication_role = origin"); }
  });

  it('tells the WhatsApp manager which linked clients live and which wait, and leaves out a deleted one', async () => {
    // PEOPLE.other holds the inbox at «all» in the WhatsApp workspace only (the describe above), no Sales client access.
    expect(await as(PEOPLE.other, () => scalar<string>("select app_private.can('sales','clients.view')"))).toBe('none');
    expect(await states(PEOPLE.other, [ids.agents!, ids.others!, ids.deleted!, 'not-an-id'])).toEqual({ [ids.agents!]: true, [ids.others!]: false });
  });

  it('answers only for clients a chat links to, and refuses more than 1000 ids rather than cutting them (review BW-3, M1)', async () => {
    expect(await states(PEOPLE.other, [ids.unlinked!])).toEqual({});
    const many = Array.from({ length: 1001 }, () => crypto.randomUUID());
    await expect(as(PEOPLE.other, () => q('select * from public.app_whatsapp_chat_clients($1)', [many]))).rejects.toThrow(/At most 1000/);
    expect(await states(PEOPLE.other, [...many.slice(0, 999), ids.agents!])).toEqual({ [ids.agents!]: true });
  });

  it('gives the conversation its linked client\'s name only, within the person\'s chat scope (migration 20261228200000)', async () => {
    const card = (who: string, id: string) => as(who, () => q<Record<string, unknown>>('select * from public.app_whatsapp_chat_client($1)', [id]));
    expect(await card(PEOPLE.other, ids.agents!.toUpperCase())).toEqual([{ client_id: ids.agents, client_name: 'Noura' }]);
    expect(await card(PEOPLE.agent, ids.others!)).toEqual([]);
    expect(await card(PEOPLE.other, ids.unlinked!)).toEqual([]);
    expect(await card(PEOPLE.other, ids.deleted!)).toEqual([]);
    expect(await card(PEOPLE.other, 'not-an-id')).toEqual([]);
  });

  it('answers only for clients within the person\'s own chat scope', async () => {
    // The agent opens chats of their own clients (Sales «own», the twin «own»): the other client is not theirs to ask about.
    expect(await states(PEOPLE.agent, [ids.agents!, ids.others!])).toEqual({ [ids.agents!]: true });
  });

  it('is not open to a visitor', async () => {
    await db.exec('SET ROLE anon');
    try {
      await expect(q('select * from public.app_whatsapp_chat_clients($1)', [[ids.agents]])).rejects.toThrow(/permission denied/);
      await expect(q('select * from public.app_whatsapp_chat_client($1)', [ids.agents])).rejects.toThrow(/permission denied/);
    }
    finally { await db.exec('RESET ROLE'); }
  });

  it('lists the people a sales line may belong to, for line owner choosers only', async () => {
    const sales = await scalar<string>("select id from app_workspaces where kind='sales'");
    const choosers = await as(PEOPLE.manager, () => scalar<boolean>("select app_private.has('sales','lines.assign')"));
    expect(choosers).toBe(true);
    const members = (await q<{ user_id: string }>("select m.user_id from app_workspace_members m join users u on u.id = m.user_id and u.is_active where m.workspace_id=$1 and m.status='active'", [sales])).map((r) => r.user_id).sort();
    const listed = (await as(PEOPLE.manager, () => q<{ user_id: string }>('select user_id from public.app_whatsapp_line_owner_choices()'))).map((r) => r.user_id).sort();
    expect(listed).toEqual(members);
    expect(listed.length).toBeGreaterThan(0);
    // The WhatsApp manager without Sales `lines.assign`, and an agent, are refused: the picker grants nothing more.
    await expect(as(PEOPLE.other, () => q('select * from public.app_whatsapp_line_owner_choices()'))).rejects.toThrow(/Sales manager required/);
    await expect(as(PEOPLE.agent, () => q('select * from public.app_whatsapp_line_owner_choices()'))).rejects.toThrow(/Sales manager required/);
  });

  it('replays', async () => {
    await db.exec(migration('20261228100000_whatsapp_inbox_client_states.sql'));
    await db.exec(migration('20261228200000_whatsapp_inbox_chat_client.sql'));
    expect(await states(PEOPLE.other, [ids.agents!])).toEqual({ [ids.agents!]: true });
  });
});

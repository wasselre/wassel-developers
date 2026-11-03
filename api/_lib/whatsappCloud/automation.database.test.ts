/**
 * Templates, tags, broadcasts and flows on the real migrations, in a throwaway database: the
 * gateway leaves official lines alone, each part needs its own permission, and everything
 * that names a customer follows the conversation's own row security.
 */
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
const service = async <T>(run: () => Promise<T>): Promise<T> => { await db.exec('SET ROLE service_role'); try { return await run(); } finally { await db.exec('RESET ROLE'); } };
/** Supabase's service role bypasses row security and this database's does not, so the server's direct writes run as the owner here. */
const owner = <T>(run: () => Promise<T>): Promise<T> => run();

const SEEN = uuid(501);
const HIDDEN = uuid(502);
const SEEN_WID = '966511111111@c.us';
const HIDDEN_WID = '966522222222@c.us';
const ACCOUNT = '1444133197851144';

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await db.exec(`CREATE TABLE IF NOT EXISTS public.whatsapp_numbers(device_id text PRIMARY KEY, phone text NOT NULL, friendly_name_ar text, friendly_name_en text,
    is_default boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
    provider text NOT NULL DEFAULT 'haberchat', session_name text, is_operations boolean NOT NULL DEFAULT false,
    CONSTRAINT whatsapp_numbers_provider_check CHECK (provider = ANY (ARRAY['haberchat'::text, 'waha'::text])));`);
  for (const file of ['20261101120000_whatsapp_lines_from_settings.sql', '20261103050000_whatsapp_official_lines.sql']) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  }
  // The Sales manager assigns lines, as in a company's real roles, so the new parts' seeding
  // has someone to reach. That permission arrives in a migration this test chain leaves out.
  await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort)
      VALUES ('lines.assign', 'sales', false, false, 'Assign lines', 'إسناد الخطوط', 45) ON CONFLICT (key) DO NOTHING;
    INSERT INTO app_workspace_role_permissions(role_id, permission_key, scope)
      SELECT r.id, 'lines.assign', 'all' FROM app_workspace_roles r JOIN app_workspaces w ON w.id = r.workspace_id WHERE w.kind = 'sales' AND r.key = 'manager'
      ON CONFLICT DO NOTHING;`);
  for (const file of ['20261103050100_whatsapp_official_inbox.sql', '20261103050200_whatsapp_broadcasts_flows.sql']) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  }
  // Which conversations each person can open is the records table's business; here a
  // conversation says who may see it.
  // As in production, people read messages through chat_messages' own policies.
  await db.exec('GRANT SELECT ON public.chat_messages TO authenticated');
  await db.exec(`CREATE POLICY test_chat_visible ON public.records FOR SELECT TO authenticated USING (data->>'visible_to' = auth.uid()::text);
    INSERT INTO records(id, model_id, data) SELECT '${SEEN}', id, jsonb_build_object('wid','${SEEN_WID}','visible_to','${PEOPLE.agent}') FROM models WHERE name='chats';
    INSERT INTO records(id, model_id, data) SELECT '${HIDDEN}', id, jsonb_build_object('wid','${HIDDEN_WID}','visible_to','${uuid(999)}') FROM models WHERE name='chats';
    INSERT INTO app_whatsapp_connections(session_name, expected_phone, purpose, pairing_enabled, paired_phone, inbound_enabled)
      VALUES ('app_sales','+966500000000','sales',true,'+966500000000',true);`);
  const roleWith = (kind: string, key: string) => scalar<string>(`select r.id from app_workspace_roles r join app_workspaces w on w.id=r.workspace_id
    join app_workspace_role_permissions p on p.role_id=r.id where w.kind=$1 and p.permission_key=$2 order by r.key limit 1`, [kind, key]);
  const role = (kind: string, key: string) => scalar<string>('select r.id from app_workspace_roles r join app_workspaces w on w.id=r.workspace_id where w.kind=$1 and r.key=$2', [kind, key]);
  const workspace = (kind: string) => scalar<string>('select id from app_workspaces where kind=$1', [kind]);
  const managerRole = await roleWith('sales', 'lines.assign');
  await as(PEOPLE.owner, async () => {
    await scalar('select public.app_access_save($1,$2,$3)', [await workspace('technical'), 'member_save', JSON.stringify({ user_id: PEOPLE.other, role_ids: [await role('technical', 'admin')] })]);
    await scalar('select public.app_access_save($1,$2,$3)', [await workspace('sales'), 'member_save', JSON.stringify({ user_id: PEOPLE.agent, role_ids: [await role('sales', 'agent')] })]);
    await scalar('select public.app_access_save($1,$2,$3)', [await workspace('sales'), 'member_save', JSON.stringify({ user_id: PEOPLE.manager, role_ids: [managerRole] })]);
  });
  await as(PEOPLE.other, () => scalar('select public.app_whatsapp_cloud_line_save($1::jsonb)', [JSON.stringify({
    session_name: 'app_official', expected_phone: '+15551945085', purpose: 'sales', label_ar: 'رسمي', label_en: 'Official', phone_number_id: '1417581324770534', waba_id: ACCOUNT, version: 0,
  })]));
}, 120_000);
afterAll(async () => { await db?.close(); });

describe('the gateway and official lines', () => {
  it('refuses a gateway draft under an official line\'s name', async () => {
    await expect(as(PEOPLE.other, () => scalar('select public.app_whatsapp_save_draft($1::jsonb)', [JSON.stringify({ session_name: 'app_official', expected_phone: '+15551945085', purpose: 'sales', label_ar: 'x', label_en: 'x', version: 1 })])))
      .rejects.toThrow(/official line/);
  });

  it('never activates an official line as a gateway line', async () => {
    const version = await scalar<number>("select version from app_whatsapp_connections where session_name='app_official'");
    await as(PEOPLE.other, () => scalar("select public.app_whatsapp_pairing_set('app_official', true, $1)", [version]));
    await expect(service(() => scalar("select public.app_whatsapp_line_activate('app_official', '+15551945085')"))).rejects.toThrow(/Meta activates/);
  });
});

describe('permissions', () => {
  it('adds each part to the catalogue and seeds managers and senders', async () => {
    const keys = await q<{ key: string }>("select key from app_permission_catalog where key in ('conversations.tag','tags.manage','templates.manage','automations.view','automations.manage','broadcasts.view','broadcasts.send') order by key");
    expect(keys).toHaveLength(7);
    expect(await as(PEOPLE.manager, () => scalar<boolean>("select app_private.has('sales','broadcasts.send') and app_private.has('sales','templates.manage')"))).toBe(true);
    expect(await as(PEOPLE.agent, () => scalar<boolean>("select app_private.has('sales','broadcasts.send')"))).toBe(false);
  });
});

describe('tags', () => {
  let tag = '';
  it('are managed only with the permission', async () => {
    await expect(as(PEOPLE.agent, () => scalar('select public.app_whatsapp_tag_save($1::jsonb)', [JSON.stringify({ key: 'hot', label_ar: 'مهتم', label_en: 'Hot' })]))).rejects.toThrow(/permission/i);
    const saved = await as(PEOPLE.manager, () => scalar<{ id: string; version: number }>('select public.app_whatsapp_tag_save($1::jsonb)', [JSON.stringify({ key: 'hot', label_ar: 'مهتم', label_en: 'Hot', color: '#AA3300' })]));
    tag = saved.id;
    await expect(as(PEOPLE.manager, () => scalar('select public.app_whatsapp_tag_save($1::jsonb)', [JSON.stringify({ id: tag, label_ar: 'x', label_en: 'x', version: 9 })]))).rejects.toThrow(/version_mismatch/);
  });

  it('go only on conversations the person can open, and only those show', async () => {
    const canTag = await as(PEOPLE.agent, () => scalar<boolean>("select app_private.has('sales','conversations.tag')"));
    if (!canTag) await db.exec(`INSERT INTO app_workspace_role_permissions(role_id, permission_key, scope)
      SELECT r.id, 'conversations.tag', 'all' FROM app_workspace_roles r JOIN app_workspaces w ON w.id=r.workspace_id WHERE w.kind='sales' AND r.key='agent'`);
    expect(await as(PEOPLE.agent, () => scalar('select public.app_whatsapp_chat_tag_set($1,$2,true)', [SEEN, tag]))).toEqual([tag]);
    await expect(as(PEOPLE.agent, () => scalar('select public.app_whatsapp_chat_tag_set($1,$2,true)', [HIDDEN, tag]))).rejects.toThrow(/not found/);
    await q('insert into app_whatsapp_chat_tags(chat_record_id, tag_id, chat_wid) values ($1,$2,$3)', [HIDDEN, tag, HIDDEN_WID]);
    expect(await as(PEOPLE.agent, () => q('select chat_wid from app_whatsapp_chat_tags'))).toEqual([{ chat_wid: SEEN_WID }]);
  });
});

describe('broadcasts', () => {
  let id = '';
  let version = 0;
  const tagId = () => scalar<string>("select id from app_whatsapp_tags where key='hot'");

  it('are drafted on an official line only', async () => {
    const audience = { include_tags: [await tagId()] };
    await expect(as(PEOPLE.manager, () => scalar('select public.app_whatsapp_broadcast_save($1::jsonb)', [JSON.stringify({ name: 'Launch', session_name: 'app_sales', template_name: 'launch', template_language: 'ar', audience })])))
      .rejects.toThrow(/official line/);
    const saved = await as(PEOPLE.manager, () => scalar<{ id: string; version: number }>('select public.app_whatsapp_broadcast_save($1::jsonb)', [JSON.stringify({ name: 'Launch', session_name: 'app_official', template_name: 'launch', template_language: 'ar', params: ['{{name}}'], audience })]));
    id = saved.id;
    version = saved.version;
  });

  it('wait for an approved template, then reach only conversations the sender can open', async () => {
    // The manager sees the visible conversation too.
    await db.exec(`UPDATE records SET data = data || jsonb_build_object('visible_to', '${PEOPLE.manager}') WHERE id = '${SEEN}'`);
    await expect(as(PEOPLE.manager, () => scalar('select public.app_whatsapp_broadcast_schedule($1, now(), $2)', [id, version]))).rejects.toThrow(/not approved/);
    await owner(() => q(`insert into app_whatsapp_templates(template_id, waba_id, name, language, category, status) values ('900001', '${ACCOUNT}', 'launch', 'ar', 'MARKETING', 'APPROVED')`));
    const tag = await tagId();
    expect(await as(PEOPLE.manager, () => scalar('select public.app_whatsapp_broadcast_audience($1::jsonb)', [JSON.stringify({ include_tags: [tag] })]))).toMatchObject({ count: 1 });
    const scheduled = await as(PEOPLE.manager, () => scalar<{ status: string; total: number }>('select public.app_whatsapp_broadcast_schedule($1, now(), $2)', [id, version]));
    expect(scheduled).toMatchObject({ status: 'scheduled', total: 1 });
    expect(await q('select chat_wid from app_whatsapp_broadcast_recipients')).toEqual([{ chat_wid: SEEN_WID }]);
  });

  it('are sent by the timer, once, with receipts moving only forward', async () => {
    expect(await service(() => scalar<boolean>('select public.app_whatsapp_cloud_due()'))).toBe(true);
    const claimed = await service(() => q<{ chat_wid: string; template_name: string }>('select * from public.app_whatsapp_broadcast_claim(50)'));
    expect(claimed).toMatchObject([{ chat_wid: SEEN_WID, template_name: 'launch' }]);
    expect(await service(() => q('select * from public.app_whatsapp_broadcast_claim(50)'))).toEqual([]);
    await service(() => q("select public.app_whatsapp_broadcast_sent($1, $2, 'wamid.ONE', null)", [id, SEEN_WID]));
    expect(await scalar('select status from app_whatsapp_broadcasts where id=$1', [id])).toBe('done');
    await service(() => q("select public.app_whatsapp_broadcast_ack('wamid.ONE', 'read')"));
    await service(() => q("select public.app_whatsapp_broadcast_ack('wamid.ONE', 'delivered')"));
    expect(await scalar("select status from app_whatsapp_broadcast_recipients where message_id='wamid.ONE'")).toBe('read');
  });

  it('skip customers who opted out', async () => {
    await as(PEOPLE.manager, async () => {
      await expect(scalar('select public.app_whatsapp_broadcast_audience($1::jsonb)', [JSON.stringify({})])).resolves.toMatchObject({ count: 0 });
    });
    await owner(() => q(`insert into app_whatsapp_opt_outs(chat_wid, chat_record_id, source) values ('${SEEN_WID}', '${SEEN}', 'keyword')`));
    expect(await as(PEOPLE.manager, async () => scalar('select public.app_whatsapp_broadcast_audience($1::jsonb)', [JSON.stringify({ include_tags: [await tagId()] })]))).toMatchObject({ count: 0 });
  });
});

describe('flows', () => {
  let id = '';
  const graph = { version: 1, start: 'a', nodes: [{ id: 'a', type: 'text', text: 'Hi', next: null }] };

  it('are built with the permission and switched on by the server', async () => {
    await expect(as(PEOPLE.agent, () => scalar('select public.app_whatsapp_flow_save($1::jsonb)', [JSON.stringify({ name_en: 'Welcome', graph })]))).rejects.toThrow(/permission/i);
    await expect(as(PEOPLE.manager, () => scalar('select public.app_whatsapp_flow_save($1::jsonb)', [JSON.stringify({ name_en: 'Welcome', sessions: ['app_sales'] })]))).rejects.toThrow(/official lines/);
    const saved = await as(PEOPLE.manager, () => scalar<{ id: string; version: number }>('select public.app_whatsapp_flow_save($1::jsonb)', [JSON.stringify({ name_en: 'Welcome', graph, triggers: [{ type: 'first_message' }] })]));
    id = saved.id;
    await expect(as(PEOPLE.manager, () => scalar("select public.app_whatsapp_flow_set_status($1, 'active')", [id]))).rejects.toThrow(/builder first/);
    const published = await service(() => scalar<{ status: string; published_version: number }>('select public.app_whatsapp_flow_publish($1, $2, $3)', [id, saved.version, PEOPLE.manager]));
    expect(published).toMatchObject({ status: 'active', published_version: saved.version });
  });

  it('keep one live run per customer, leased to one runner at a time', async () => {
    const insert = (wid: string, chat: string) => owner(() => scalar<string>(`insert into app_whatsapp_flow_runs(flow_id, flow_version, session_name, chat_wid, chat_record_id, trigger, status, state, wake_at)
      values ($1, 1, 'app_official', $2, $3, 'first_message', 'waiting_timer', '{}'::jsonb, now() - interval '1 minute') returning id`, [id, wid, chat]));
    const run = await insert(SEEN_WID, SEEN);
    await expect(insert(SEEN_WID, SEEN)).rejects.toThrow();
    const due = await service(() => q<{ id: string }>('select * from public.app_whatsapp_flow_runs_due(10)'));
    expect(due.map((d) => d.id)).toEqual([run]);
    expect(await service(() => scalar('select public.app_whatsapp_flow_run_lease($1)', [run]))).toBeNull();
  });

  it('are stopped by a person only in conversations they can open', async () => {
    const hidden = await owner(() => scalar<string>(`insert into app_whatsapp_flow_runs(flow_id, flow_version, session_name, chat_wid, chat_record_id, trigger, status, state)
      values ($1, 1, 'app_official', $2, $3, 'first_message', 'waiting_reply', '{}'::jsonb) returning id`, [id, HIDDEN_WID, HIDDEN]));
    await expect(as(PEOPLE.agent, () => scalar('select public.app_whatsapp_flow_run_stop($1)', [hidden]))).rejects.toThrow(/No running flow/);
    const seen = await scalar<string>("select id from app_whatsapp_flow_runs where chat_wid=$1", [SEEN_WID]);
    // The broadcasts above handed this conversation to the manager, so only the manager sees it now.
    await expect(as(PEOPLE.agent, () => scalar('select public.app_whatsapp_flow_run_stop($1)', [seen]))).rejects.toThrow(/No running flow/);
    await as(PEOPLE.manager, () => scalar('select public.app_whatsapp_flow_run_stop($1)', [seen]));
    expect(await scalar('select status from app_whatsapp_flow_runs where id=$1', [seen])).toBe('stopped');
  });

  it('pausing ends the live runs', async () => {
    await as(PEOPLE.manager, () => scalar("select public.app_whatsapp_flow_set_status($1, 'paused')", [id]));
    expect(await q("select status from app_whatsapp_flow_runs where flow_id=$1 and status in ('running','waiting_reply','waiting_timer')", [id])).toEqual([]);
  });
});

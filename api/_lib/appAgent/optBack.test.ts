/**
 * Migration 20261214100000_wa_agent_opt_back on the assistant's test database: whatever a stop covers, the way back
 * clears, by START or by a person, and an older stop that arrives late is over.
 * Synthetic data only; no model is called.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
import { planAgentTurn, type Generate } from './brain';
import { contextFromSnapshot } from './runtime';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types';
import { DEFAULT_ASSISTANT_SETTINGS } from '../../../src/lib/whatsappAgent/settings';
import { readAssistantRules } from '../../../src/lib/whatsappAgent/rules';
import { STOP_CONFIRMATION_TEXT } from '../../../src/lib/whatsappAgent/builtInWords';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantLatestDatabase, PEOPLE, uuid } from '../../../scripts/lib/assistant-database.mjs';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const json = (v: unknown) => (v && typeof v === 'object' ? JSON.stringify(v) : v);
const role = async <T>(name: string, user: string, run: () => Promise<T>): Promise<T> => {
  await db.exec(`SET ROLE ${name}; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const as = <T>(user: string, run: () => Promise<T>) => role('authenticated', user, run);
const service = <T>(run: () => Promise<T>) => role('service_role', '', run);
const call = (name: string, ...args: unknown[]) => scalar(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args.map(json));
const insert = async (name: string, data: unknown, id: string = crypto.randomUUID()) => {
  await q('insert into records(id,model_id,data) values($1,(select id from models where name=$2),$3)', [id, name, JSON.stringify(data)]);
  return id;
};

const LINE = 'app_sales';
const SECOND = 'app_second';
const T0 = Date.now() - 3_600_000;
/** Minutes (and seconds) after a fixed moment an hour ago. */
const at = (minutes: number, seconds = 0) => new Date(T0 + minutes * 60_000 + seconds * 1000).toISOString();

let seq = 100;
const wid = () => `1202555${String(++seq).padStart(4, '0')}@c.us`;
interface Person { client: string; chats: string[] }
/** A client with `n` chats by their link; `seen` is the one colleague whose row security shows them. */
async function person(n = 1, seen: string | string[] = PEOPLE.agent, owner: string = PEOPLE.agent): Promise<Person> {
  const client = await insert('clients', { client_name: `Client ${seq}`, phone_number: `+1202556${String(seq).padStart(4, '0')}`, initial_action: 'none', client_owner: owner });
  const chats: string[] = [];
  for (let i = 0; i < n; i++) {
    const chat = wid();
    await insert('chats', { wid: chat, client_link: client, visible_to: Array.isArray(seen) ? seen[i] : seen });
    chats.push(chat);
  }
  return { client, chats };
}
const message = async (chat: string, body: string, when: string, flow: 'in' | 'out' = 'in', source: string | null = null, line = LINE) => {
  const id = `m-${crypto.randomUUID()}`;
  await q(`insert into chat_messages(id,device_id,chat_wid,conversation_record_id,flow,kind,body,date,send_source)
    values($1,$2,$3,(select id from records where data->>'wid'=$3 limit 1),$4,'text',$5,$6,$7)`, [id, line, chat, flow, body, when, source]);
  return id;
};
const enqueue = (id: string, line = LINE) => service(() => call('app_wa_agent_enqueue', line, id)) as Promise<{ queued: boolean; blocked_by?: string }>;
/**
 * Claims this chat's job, and only it. The claim takes any job that is due, and an earlier test can leave a job
 * queued; on a busy machine that job falls due first and was claimed instead, so a test checked another chat's turn
 * (Cloud's local checks, GO 45 and GO 51, 16 Dec). Every other queued job now waits an hour.
 */
const claim = async (chat: string) => {
  await q(`update app_wa_agent_jobs set run_after=case when chat_wid=$1 then now()-interval '1 second' else greatest(run_after, now()+interval '1 hour') end
    where status='queued'`, [chat]);
  const job = await service(() => call('app_wa_agent_claim')) as { id: string; token: string };
  expect(await scalar('select chat_wid from app_wa_agent_jobs where id=$1', [job.id])).toBe(chat);
  return job;
};
const STOP = { reply: null, actions: [{ kind: 'stop', reason: 'customer_opt_out' }], language: 'ar' };
type Committed = { committed: boolean; stopped?: boolean; reason?: string };
const commit = (job: { id: string; token: string }, plan: unknown = STOP) => service(() => call('app_wa_agent_commit', job.id, job.token, plan)) as Promise<Committed>;
/** The customer's stop, said at `when`, through intake, the claim and the commit. */
const stop = async (chat: string, when: string, line = LINE) => { await enqueue(await message(chat, 'إيقاف', when, 'in', null, line), line); return commit(await claim(chat)); };
const start = (chat: string, when: string, id: string = `s-${crypto.randomUUID()}`) => service(() => call('app_wa_opt_back_keyword', chat, id, when)) as Promise<{ back: boolean; chats: string[]; repeated?: boolean }>;
const undo = (chat: string, user: string = PEOPLE.agent) => as(user, () => call('app_wa_opt_back_staff', chat)) as Promise<{ back: boolean; chat_count: number }>;
const outs = (p: Person) => q<{ chat_wid: string; at: string }>(`select chat_wid, opted_out_at at from app_whatsapp_opt_outs where chat_wid=any($1) order by chat_wid`, [p.chats]);
const backs = (p: Person) => q<{ chat_wid: string; how: string; message_id: string | null; done_by: string | null; stopped_at: Date | null; back_at: Date; client_id: string }>(
  `select chat_wid, how, message_id, done_by, stopped_at, back_at, client_id from app_whatsapp_opt_backs where chat_wid=any($1) order by back_at, chat_wid`, [p.chats]);
const block = (chat: string, line = LINE) => scalar<string | null>('select app_private.wa_agent_block($1,$2)', [line, chat]);
const status = (chat: string) => scalar<string>('select status from app_wa_agent_conversations where chat_wid=$1', [chat]);
const clientChats = (chat: string) => service(() => q<{ x: string }>('select x from app_private.wa_client_chats($1) x', [chat])).then((r) => r.map((x) => x.x));
const sorted = (p: Person) => [...p.chats].sort();

beforeAll(async () => {
  db = await bootAssistantLatestDatabase('./');
  await db.exec(`INSERT INTO app_whatsapp_connections(session_name,expected_phone,purpose,pairing_enabled,paired_phone,inbound_enabled) VALUES
    ('${LINE}','+12025550100','sales',true,'+12025550100',true),('${SECOND}','+12025550101','sales',true,'+12025550101',true);
    CREATE POLICY test_chat_visible ON public.records FOR SELECT TO authenticated USING (data->>'visible_to' = auth.uid()::text);`);
  await as(PEOPLE.owner, async () => {
    const sales = await scalar<string>(`select id from app_workspaces where kind='sales'`);
    for (const [user, key] of [[PEOPLE.manager, 'manager'], [PEOPLE.agent, 'agent']] as const)
      await scalar('select public.app_access_save($1,$2,$3)', [sales, 'member_save', JSON.stringify({ user_id: user, role_ids: [await scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [sales, key])] })]);
  });
  await insert('all_projects', { project_name: 'Synthetic Heights' }, uuid(3300));
  await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true)', [uuid(3300)]);
  await q(`update app_wa_agent_policy set config=config||'{"mode":"on","schedule_mode":"always","max_turns":40}'`);
}, 240_000);
afterAll(async () => { await db?.close(); });

describe('the client\'s chats', () => {
  it('are the chat itself, the assistant\'s conversations and the linked conversations, once each and sorted', async () => {
    const p = await person(3);
    await enqueue(await message(p.chats[2]!, 'Hello', at(0)));
    expect(await clientChats(p.chats[1]!)).toEqual(sorted(p));
  });
  it('read a link kept as a list or an object, and an upper-case id', async () => {
    const p = await person(1);
    for (const link of [[p.client], { id: p.client }, p.client.toUpperCase()]) {
      const chat = wid();
      await insert('chats', { wid: chat, client_link: link });
      p.chats.push(chat);
    }
    for (const chat of p.chats) expect(await clientChats(chat)).toEqual(sorted(p));
  });
  it('with no client or a bad link are only the chat itself, never every chat without a client', async () => {
    const links = [undefined, null, '', 'not-an-id', [], ['not-an-id'], {}, 7];
    const chats: string[] = [];
    // Sales refuses a link that is no id, so these rows are written past its trigger, and removed again below.
    await db.exec('SET session_replication_role=replica');
    for (const link of links) { const chat = wid(); await insert('chats', { wid: chat, client_link: link }); chats.push(chat); }
    await db.exec('SET session_replication_role=origin');
    for (const chat of chats) expect(await clientChats(chat)).toEqual([chat]);
    expect(await clientChats('12025559999@c.us')).toEqual(['12025559999@c.us']);
    // The same through the way back: one such chat stopped and back, the others' stops untouched.
    await q(`insert into app_whatsapp_opt_outs(chat_wid,source,opted_out_at) select x,'keyword',$2 from unnest($1::text[]) x`, [chats, at(0)]);
    expect(await start(chats[0]!, at(1))).toEqual({ back: true, chats: [chats[0]] });
    expect(await outs({ client: '', chats })).toHaveLength(links.length - 1);
    await q(`delete from records where data->>'wid'=any($1)`, [chats]);
  });
  it('are closed to signed-in people', async () => {
    await expect(as(PEOPLE.manager, () => q(`select app_private.wa_client_chats('12025550100@c.us')`))).rejects.toThrow(/permission denied/);
  });
});

describe('START', () => {
  it('stop, START, stop: each one holds until the next', async () => {
    const p = await person(1); const chat = p.chats[0]!;
    expect(await stop(chat, at(0))).toMatchObject({ committed: true, stopped: true });
    expect(new Date((await outs(p))[0]!.at).toISOString()).toBe(at(0));
    expect([await status(chat), await block(chat)]).toEqual(['stopped', 'opted_out']);
    expect(await start(chat, at(1), 'start-1')).toEqual({ back: true, chats: [chat] });
    expect([await status(chat), await block(chat), (await outs(p)).length]).toEqual(['active', null, 0]);
    expect(await backs(p)).toMatchObject([{ chat_wid: chat, how: 'keyword', message_id: 'start-1', done_by: null, client_id: p.client }]);
    expect((await backs(p))[0]!.stopped_at?.toISOString()).toBe(at(0));
    expect((await backs(p))[0]!.back_at.toISOString()).toBe(at(1));
    expect(await stop(chat, at(2))).toMatchObject({ stopped: true });
    expect(await block(chat)).toBe('opted_out');
  });
  it('finds a customer the list alone has stopped: blocked in every chat until START', async () => {
    const p = await person(2);
    for (const chat of p.chats) await enqueue(await message(chat, 'Hello', at(0)));
    expect(await block(p.chats[0]!)).toBeNull();
    // On the other chat only, and no conversation is marked stopped.
    await q(`insert into app_whatsapp_opt_outs(chat_wid,source,opted_out_at) values($1,'keyword',$2)`, [p.chats[1], at(1)]);
    expect([await status(p.chats[0]!), await block(p.chats[0]!), await block(p.chats[1]!)]).toEqual(['active', 'opted_out', 'opted_out']);
    await start(p.chats[0]!, at(2));
    expect([await block(p.chats[0]!), await block(p.chats[1]!)]).toEqual([null, null]);
  });
  it('clears every chat of the client, also one with no assistant conversation, with one row each', async () => {
    const p = await person(3);
    await enqueue(await message(p.chats[1]!, 'Hello', at(0)));
    await stop(p.chats[0]!, at(1));
    expect((await outs(p)).map((o) => o.chat_wid)).toEqual(sorted(p));
    for (const chat of p.chats.slice(0, 2)) expect(await block(chat)).toBe('opted_out');
    // Sent from the chat the assistant has never been in.
    expect(await start(p.chats[2]!, at(2), 'start-many')).toEqual({ back: true, chats: sorted(p) });
    expect(await outs(p)).toEqual([]);
    const rows = await backs(p);
    expect(rows.map((b) => b.chat_wid)).toEqual(sorted(p));
    expect(new Set(rows.map((b) => `${b.back_at.toISOString()} ${b.how} ${b.message_id}`)).size).toBe(1);
    for (const chat of p.chats.slice(0, 2)) expect(await block(chat)).toBeNull();
  });
  it('gives a chat of the client with no stop of its own a row with no stop time', async () => {
    const p = await person(2);
    await q(`insert into app_whatsapp_opt_outs(chat_wid,source,opted_out_at) values($1,'keyword',$2)`, [p.chats[0], at(0)]);
    await start(p.chats[0]!, at(1));
    expect((await backs(p)).map((b) => b.stopped_at === null)).toEqual([false, true]);
  });
  it('with no stop answers false and is remembered on every chat, so an older stop arriving late on any is over', async () => {
    const p = await person(2);
    expect(await start(p.chats[0]!, at(5))).toEqual({ back: false, chats: [] });
    expect((await backs(p)).map((b) => [b.chat_wid, b.stopped_at])).toEqual(sorted(p).map((chat) => [chat, null]));
    for (const chat of p.chats) expect(await stop(chat, at(4))).toMatchObject({ committed: true, stopped: false });
    expect([await status(p.chats[0]!), await status(p.chats[1]!), (await outs(p)).length]).toEqual(['active', 'active', 0]);
  });
  it('on one chat, then a late older stop on another, stops nobody; a newer one does', async () => {
    const p = await person(2);
    await stop(p.chats[0]!, at(0));
    await start(p.chats[0]!, at(5));
    expect(await stop(p.chats[1]!, at(4))).toMatchObject({ committed: true, stopped: false });
    expect([await outs(p), await block(p.chats[0]!), await block(p.chats[1]!)]).toEqual([[], null, null]);
    expect(await stop(p.chats[1]!, at(6))).toMatchObject({ stopped: true });
    expect(await outs(p)).toHaveLength(2);
    expect(await block(p.chats[0]!)).toBe('opted_out');
  });
  it('older than the current stop does nothing and writes nothing', async () => {
    const p = await person(2);
    await stop(p.chats[1]!, at(5));
    expect(await start(p.chats[0]!, at(4))).toEqual({ back: false, chats: [] });
    expect([await backs(p), (await outs(p)).length, await status(p.chats[1]!)]).toEqual([[], 2, 'stopped']);
  });
  it('in the same second as the stop brings them back', async () => {
    const p = await person(1);
    await stop(p.chats[0]!, at(3));
    expect(await start(p.chats[0]!, at(3))).toMatchObject({ back: true });
  });
  it('delivered twice writes once, and never undoes a later stop', async () => {
    const p = await person(2);
    await stop(p.chats[0]!, at(0));
    await start(p.chats[0]!, at(1), 'start-twice');
    expect(await start(p.chats[0]!, at(1), 'start-twice')).toEqual({ back: false, chats: [], repeated: true });
    expect(await backs(p)).toHaveLength(2);
    await stop(p.chats[0]!, at(2));
    expect(await start(p.chats[0]!, at(1), 'start-twice')).toMatchObject({ back: false });
    expect(await block(p.chats[0]!)).toBe('opted_out');
  });
  it('dated in the future counts as now, so a stop sent after it still works', async () => {
    const p = await person(1);
    await start(p.chats[0]!, new Date(Date.now() + 86_400_000).toISOString());
    expect((await backs(p))[0]!.back_at.getTime()).toBeLessThanOrEqual(Date.now());
    expect(await stop(p.chats[0]!, new Date(Date.now() + 1000).toISOString())).toMatchObject({ stopped: true });
    // A stop dated ahead is kept as now too.
    expect(new Date((await outs(p))[0]!.at).getTime()).toBeLessThanOrEqual(Date.now());
  });
  it('lifts a conversation stopped before stops were written down', async () => {
    const p = await person(1);
    await enqueue(await message(p.chats[0]!, 'Hello', at(0)));
    await q(`update app_wa_agent_conversations set status='stopped' where chat_wid=$1`, [p.chats[0]]);
    expect(await start(p.chats[0]!, at(1))).toMatchObject({ back: true });
    expect(await status(p.chats[0]!)).toBe('active');
  });
  it('leaves a chat a colleague has with the colleague', async () => {
    const p = await person(3);
    const [mine, theirs, wrote] = p.chats as [string, string, string];
    for (const chat of p.chats) await enqueue(await message(chat, 'Hello', at(0)));
    await service(async () => call('app_wa_agent_human', LINE, await role('postgres', '', () => message(theirs, 'A colleague here', at(1), 'out', 'composer'))));
    await stop(wrote, at(2));
    // Someone wrote in the stopped chat itself.
    await message(wrote, 'Sorry to see you go', at(3), 'out', 'composer');
    await start(mine, at(4));
    expect([await status(mine), await status(theirs), await status(wrote)]).toEqual(['active', 'human', 'human']);
    expect([await block(mine), await block(theirs), await block(wrote)]).toEqual([null, 'human', 'human']);
  });
  it('keeps the chat used last as the one follow-ups go to', async () => {
    const p = await person(2);
    for (const [i, chat] of p.chats.entries()) { await enqueue(await message(chat, 'Hello', at(0))); await q(`update app_wa_agent_conversations set status='stopped', updated_at=$2 where chat_wid=$1`, [chat, at(i)]); }
    await start(p.chats[0]!, at(5));
    expect(await scalar('select chat_wid from app_wa_agent_conversations where client_id=$1 order by updated_at desc limit 1', [p.client])).toBe(p.chats[0]);
    expect(new Date(await scalar<string>('select updated_at from app_wa_agent_conversations where chat_wid=$1', [p.chats[1]])).toISOString()).toBe(at(1));
  });
  it('needs a message id and is closed to people', async () => {
    const p = await person(1);
    await expect(service(() => call('app_wa_opt_back_keyword', p.chats[0], null, at(0)))).rejects.toMatchObject({ code: 'WS422' });
    await expect(service(() => scalar(`select app_private.wa_opt_back($1,null,'x',null,now())`, [p.chats[0]]))).rejects.toMatchObject({ code: 'WS422' });
    for (const who of ['authenticated', 'anon']) await expect(role(who, PEOPLE.manager, () => call('app_wa_opt_back_keyword', p.chats[0], 'x', at(0)))).rejects.toThrow(/permission denied/);
  });
});

describe('a person undoing the stop', () => {
  it('clears every chat, says how many and never which, and is written down with their name', async () => {
    const p = await person(3, [PEOPLE.agent, PEOPLE.manager, PEOPLE.manager]);
    await stop(p.chats[0]!, at(0));
    const answer = await undo(p.chats[0]!);
    expect(answer).toEqual({ back: true, chat_count: 3 });
    expect(await outs(p)).toEqual([]);
    const me = await scalar<string>('select id from users where auth_uid=$1', [PEOPLE.agent]);
    expect((await backs(p)).map((b) => [b.how, b.done_by, b.message_id])).toEqual(Array(3).fill(['person', me, null]));
    expect(await block(p.chats[0]!)).toBeNull();
    // Each row carries its own conversation, and a person reads the rows of those they can open.
    expect(await scalar(`select bool_and(b.chat_record_id=r.id) from app_whatsapp_opt_backs b join records r on r.data->>'wid'=b.chat_wid where b.chat_wid=any($1)`, [p.chats])).toBe(true);
  });
  it('with no stop answers false and writes nothing', async () => {
    const p = await person(1);
    expect(await undo(p.chats[0]!)).toEqual({ back: false, chat_count: 0 });
    expect(await backs(p)).toEqual([]);
  });
  it('a retry of the undone stop stops nobody; a newer one sent before the click and filed after it does', async () => {
    const p = await person(2);
    await stop(p.chats[0]!, at(10, 0.4));
    await undo(p.chats[0]!);
    expect((await backs(p)).map((b) => b.back_at.toISOString())).toEqual(Array(2).fill(new Date((Math.floor(new Date(at(10, 0.4)).getTime() / 1000) + 1) * 1000).toISOString()));
    expect(await stop(p.chats[1]!, at(10, 0.4))).toMatchObject({ stopped: false });
    expect(await outs(p)).toEqual([]);
    expect(await stop(p.chats[1]!, at(10, 2))).toMatchObject({ stopped: true });
    expect(await outs(p)).toHaveLength(2);
  });
  it('is refused without the permission, without access to the chat, and to anyone not signed in', async () => {
    const p = await person(1, PEOPLE.manager, PEOPLE.manager);
    await stop(p.chats[0]!, at(0));
    // Holds the permission, but this conversation is not theirs to open.
    await expect(undo(p.chats[0]!, PEOPLE.agent)).rejects.toMatchObject({ code: '42501', message: 'Conversation access denied' });
    // A chat that does not exist gets the very same answer.
    await expect(undo('12025559998@c.us', PEOPLE.agent)).rejects.toMatchObject({ code: '42501', message: 'Conversation access denied' });
    // Can open it, but holds no permission to send.
    const q2 = await person(1, PEOPLE.other, PEOPLE.manager);
    await q(`insert into app_whatsapp_opt_outs(chat_wid,source) values($1,'keyword')`, [q2.chats[0]]);
    await expect(undo(q2.chats[0]!, PEOPLE.other)).rejects.toMatchObject({ code: '42501' });
    await expect(role('anon', '', () => call('app_wa_opt_back_staff', p.chats[0]))).rejects.toThrow(/permission denied/);
    expect([(await outs(p)).length, (await outs(q2)).length, await backs(p)]).toEqual([1, 1, []]);
  });
  it('no longer deletes a stop directly, and reads but never writes the record of ways back', async () => {
    const p = await person(1);
    await stop(p.chats[0]!, at(0));
    await expect(as(PEOPLE.agent, () => q('delete from app_whatsapp_opt_outs where chat_wid=$1', [p.chats[0]]))).rejects.toThrow(/permission denied/);
    await undo(p.chats[0]!);
    expect(await as(PEOPLE.agent, () => q('select how from app_whatsapp_opt_backs where chat_wid=$1', [p.chats[0]]))).toEqual([{ how: 'person' }]);
    expect(await as(PEOPLE.other, () => q('select how from app_whatsapp_opt_backs where chat_wid=$1', [p.chats[0]]))).toEqual([]);
    for (const sql of [`insert into app_whatsapp_opt_backs(chat_wid,how,back_at) values('x-y','person',now())`, `update app_whatsapp_opt_backs set how='person'`, 'delete from app_whatsapp_opt_backs'])
      await expect(as(PEOPLE.manager, () => q(sql))).rejects.toThrow(/permission denied/);
  });
});

describe('the assistant\'s stop', () => {
  it('renews an older stop and never moves a newer one back', async () => {
    const p = await person(2);
    // Filed for the other chat by something else while this turn was being thought out: the turn is already past its check.
    await enqueue(await message(p.chats[0]!, 'إيقاف', at(5)));
    const job = await claim(p.chats[0]!);
    const gate = await scalar<string>(`select pg_get_functiondef('app_private.wa_agent_gate_or_line_down(text,text,timestamptz,boolean,boolean)'::regprocedure)`);
    await db.exec(`CREATE OR REPLACE FUNCTION app_private.wa_agent_gate_or_line_down(p_session text,p_chat text,p_at timestamptz DEFAULT now(),p_delivery boolean DEFAULT false,p_handoff boolean DEFAULT false) RETURNS boolean LANGUAGE sql STABLE AS 'select true'`);
    await q(`insert into app_whatsapp_opt_outs(chat_wid,source,note,opted_out_at) values($1,'person','By phone',$2),($3,'keyword',null,$4)`, [p.chats[0], at(1), p.chats[1], at(9)]);
    try { expect(await commit(job)).toMatchObject({ stopped: true }); } finally { await db.exec(gate); }
    expect(await q(`select source, note, opted_out_at=$2::timestamptz renewed from app_whatsapp_opt_outs where chat_wid=$1`, [p.chats[0], at(5)])).toEqual([{ source: 'person', note: 'By phone', renewed: true }]);
    // The other chat's newer stop keeps its time, and gets the conversation record it lacked, so staff see it.
    expect(await q(`select opted_out_at=$2::timestamptz kept, chat_record_id=(select id from records where data->>'wid'=$1) seen from app_whatsapp_opt_outs where chat_wid=$1`, [p.chats[1], at(9)])).toEqual([{ kept: true, seen: true }]);
  });
  it('answers stopped: false for an ordinary turn', async () => {
    const p = await person(1);
    await enqueue(await message(p.chats[0]!, 'Hello', at(0)));
    expect(await commit(await claim(p.chats[0]!), { reply: 'Welcome.', actions: [], language: 'en' })).toMatchObject({ committed: true, stopped: false });
  });
});

describe('the confirmation of a stop', () => {
  it('is not a colleague writing: its echo takes no chat, and after START the assistant answers', async () => {
    const p = await person(1); const chat = p.chats[0]!;
    await stop(chat, at(0));
    const echo = await message(chat, 'confirmation', at(0, 5), 'out', 'opt_out');
    await service(() => call('app_wa_agent_human', LINE, echo));
    await start(chat, at(1));
    expect([await status(chat), await block(chat), await scalar('select app_private.wa_agent_block_unstopped($1,$2)', [LINE, chat])]).toEqual(['active', null, null]);
    await service(() => call('app_wa_agent_human', LINE, echo));
    expect(await status(chat)).toBe('active');
    expect(await enqueue(await message(chat, 'كم السعر؟', at(2)))).toMatchObject({ queued: true });
    // A colleague's own message still holds it.
    await service(async () => call('app_wa_agent_human', LINE, await role('postgres', '', () => message(chat, 'A colleague here', at(3), 'out', 'composer'))));
    expect(await block(chat)).toBe('human');
  });
});

/** The turn itself, as the assistant runs it: the saved context, the real rules, and a model that must not be asked unless given. */
const never = vi.fn<Generate>(async () => { throw new Error('The model must not be called'); });
async function turn(chat: string, generate: Generate = never, rules: Record<string, unknown> = {}) {
  const job = await claim(chat);
  const snapshot = await service(() => call('app_wa_agent_context', job.id, job.token)) as AgentContext;
  const ctx: AgentContext = { ...contextFromSnapshot(snapshot), settings: DEFAULT_ASSISTANT_SETTINGS, rules: readAssistantRules({ rules }) };
  const planned = await planAgentTurn(ctx, generate);
  return { ctx, planned, saved: await commit(job, planned) };
}
const GREETING = 'حياك الله، كيف أقدر أخدمك؟';
const policy = (patch: Record<string, unknown>) => q('update app_wa_agent_policy set config=config||$1::jsonb', [JSON.stringify(patch)]);
const outbox = (chat: string) => q<{ text: string; status: string }>(`select payload->>'text' as text, status from app_wa_agent_outbox where chat_wid=$1 order by created_at, sequence`, [chat]);
/** The stop as the server files it (20261214100100, not on this branch): one row per chat, at the message's time. */
const file = (chat: string, when: string) => q(`insert into app_whatsapp_opt_outs(chat_wid,chat_record_id,source,opted_out_at) select x,(select id from records where data->>'wid'=x limit 1),'keyword',$2 from app_private.wa_client_chats($1) x on conflict(chat_wid) do update set opted_out_at=excluded.opted_out_at`, [chat, when]);
/** START as the server files it: the way back first, then the assistant's queue. */
const says = async (chat: string, when: string, body = 'اشتراك') => { const id = await message(chat, body, when); return { back: await start(chat, when, id), queue: await enqueue(id) }; };

describe('the turn that answers START', () => {
  it('stop and START before the assistant answered: one turn, the greeting, and the customer is active', async () => {
    const p = await person(1); const chat = p.chats[0]!;
    await enqueue(await message(chat, 'إيقاف', at(0)));
    await file(chat, at(0));
    expect(await says(chat, at(1))).toMatchObject({ back: { back: true }, queue: { queued: true } });
    const { planned, saved } = await turn(chat);
    expect(planned).toMatchObject({ reply: GREETING, actions: [], model_used: false });
    expect(saved).toMatchObject({ committed: true, stopped: false });
    expect([await status(chat), await block(chat), (await outbox(chat)).map((o) => o.text)]).toEqual(['active', null, [GREETING]]);
  });
  it('greets again after a stop in a chat it already greeted today', async () => {
    const p = await person(1); const chat = p.chats[0]!;
    await enqueue(await message(chat, 'Hello', at(0)));
    await commit(await claim(chat), { reply: 'Welcome.', actions: [], language: 'en' });
    await stop(chat, at(1));
    await says(chat, at(2), 'START');
    expect((await turn(chat)).planned.reply).toBe('Welcome. How can I help you?');
  });
  it('from someone who never stopped: the greeting, one row per chat, nothing else', async () => {
    const p = await person(2); const chat = p.chats[0]!;
    expect((await says(chat, at(0))).back).toEqual({ back: false, chats: [] });
    const { planned } = await turn(chat);
    expect(planned).toMatchObject({ reply: GREETING, actions: [] });
    expect([(await backs(p)).length, await outs(p), await status(chat)]).toEqual([2, [], 'active']);
  });
  it('with greetings off the model answers, without the tool that stops; calling it anyway stops nobody', async () => {
    const p = await person(1); const chat = p.chats[0]!;
    await stop(chat, at(0));
    await says(chat, at(1));
    const generate = vi.fn<Generate>()
      .mockResolvedValueOnce({ content: [{ type: 'tool_use', id: 't1', name: 'end_conversation', input: { reason: 'customer_opt_out' } }] })
      .mockResolvedValueOnce({ content: [{ type: 'text', text: 'حياك الله من جديد.' }] });
    const { planned, saved } = await turn(chat, generate, { greeting: { enabled: false } });
    const asked = generate.mock.calls[0]![0];
    expect(asked.tools.map((t) => t.name)).not.toContain('end_conversation');
    expect(asked.tools.length).toBeGreaterThan(5);
    expect(planned).toMatchObject({ reply: 'حياك الله من جديد.', actions: [] });
    expect([saved.stopped, await status(chat)]).toEqual([false, 'active']);
  });
  it('the database refuses a stop said by the turn that answers START, and takes the next message\'s', async () => {
    const p = await person(1); const chat = p.chats[0]!;
    await stop(chat, at(0));
    await says(chat, at(1));
    expect(await commit(await claim(chat))).toMatchObject({ committed: true, stopped: false });
    expect([await outs(p), await status(chat)]).toEqual([[], 'active']);
    // Their next message, in the very same second.
    expect(await stop(chat, at(1))).toMatchObject({ stopped: true });
    expect(await status(chat)).toBe('stopped');
  });
});

describe('START when the assistant would not answer', () => {
  it.each([['off', { mode: 'off' }], ['test mode, another number', { mode: 'test', test_phones: ['+12025550199'] }]])('%s: the stop is cleared and nothing is sent', async (_name, patch) => {
    const p = await person(1); const chat = p.chats[0]!;
    await stop(chat, at(0));
    await policy(patch);
    try {
      expect(await says(chat, at(1))).toMatchObject({ back: { back: true }, queue: { queued: false } });
      expect([await outs(p), await outbox(chat)]).toEqual([[], []]);
    } finally { await policy({ mode: 'on' }); }
    expect(await block(chat)).toBeNull();
  });
  it('the emergency stop: the stop is cleared and nothing is sent', async () => {
    const p = await person(1); const chat = p.chats[0]!;
    await stop(chat, at(0));
    await q('update app_wa_agent_policy set runtime_enabled=false');
    try {
      expect(await says(chat, at(1))).toMatchObject({ back: { back: true }, queue: { queued: false, blocked_by: 'emergency_stop' } });
      expect([await outs(p), await outbox(chat)]).toEqual([[], []]);
    } finally { await q('update app_wa_agent_policy set runtime_enabled=true'); }
  });
  it('a colleague has the chat: the stop is cleared, the chat stays theirs and the assistant is silent', async () => {
    const p = await person(1); const chat = p.chats[0]!;
    await enqueue(await message(chat, 'Hello', at(0)));
    const id = await message(chat, 'A colleague here', at(1), 'out', 'composer');
    await service(() => call('app_wa_agent_human', LINE, id));
    await file(chat, at(2));
    expect(await says(chat, at(3))).toMatchObject({ back: { back: true }, queue: { queued: false, blocked_by: 'human' } });
    expect([await outs(p), await status(chat), await outbox(chat)]).toEqual([[], 'human', []]);
  });
});

describe('what waited before the stop', () => {
  const followups = { enabled: true, gaps_days: [1, 3], appointment_reminders: true, after_visit: true };
  // Saved as a manager saves it, which also writes the rounds into the sales sequence.
  const save = async () => { const version = await scalar('select version from app_wa_agent_policy'); return as(PEOPLE.manager, () => call('app_wa_agent_save', { followups }, [{ id: uuid(3300), enabled: true, knowledge: {} }], version)); };
  const held = (p: Person) => q<{ status: string; cancel_reason: string | null }>('select status, cancel_reason from app_customer_outbox where client_id=$1 order by created_at, scheduled_for', [p.client]);
  const answered = async (chat: string, when: string) => { await enqueue(await message(chat, 'Tell me more', when)); return commit(await claim(chat), { reply: 'Sure.', actions: [], language: 'en' }); };
  it('follow-ups do not come back with START; a new round starts with the assistant\'s next reply', async () => {
    await save();
    const p = await person(1); const chat = p.chats[0]!;
    await answered(chat, at(0));
    expect((await held(p)).map((h) => h.status)).toEqual(['held_capability_off', 'held_capability_off']);
    await stop(chat, at(1));
    await start(chat, at(2));
    expect((await held(p)).map((h) => h.status)).toEqual(['cancelled', 'cancelled']);
    await answered(chat, at(3));
    expect((await held(p)).map((h) => h.status).sort()).toEqual(['cancelled', 'cancelled', 'held_capability_off', 'held_capability_off']);
  });
  it('messages ended by retiring the client do not come back with START', async () => {
    await save();
    const p = await person(1); const chat = p.chats[0]!;
    await answered(chat, at(0));
    await q('select app_private.client_retired_stop_messages($1)', [p.client]);
    await q(`update records set data=data||'{"is_retired":true}' where id=$1`, [p.client]);
    const before = [await held(p), await outbox(chat)];
    expect((before[0] as { cancel_reason: string }[]).map((h) => h.cancel_reason)).toEqual(['client_retired', 'client_retired']);
    await file(chat, at(1));
    await start(chat, at(2));
    expect([await held(p), await outbox(chat)]).toEqual(before);
    expect(await service(() => call('app_wa_agent_followup_tick'))).toMatchObject({ queued: 0 });
  });
});

describe('the confirmation in the assistant\'s own reading', () => {
  it('is on the assistant\'s side of the history, and is not its first reply nor today\'s greeting', async () => {
    const p = await person(1); const chat = p.chats[0]!;
    await stop(chat, at(0));
    await message(chat, STOP_CONFIRMATION_TEXT, at(0, 5), 'out', 'opt_out');
    await start(chat, at(1));
    await enqueue(await message(chat, 'السلام عليكم', at(2)));
    const { ctx, planned } = await turn(chat);
    expect(ctx.messages.map((m) => m.role)).toEqual(['customer', 'agent', 'customer']);
    expect(planned).toMatchObject({ reply: GREETING, model_used: false });
  });
});

it('the private door of a person is out of reach: signed-in people only reach the public schema', async () => {
  // The data API logs in as authenticator and serves these schemas only (scripts/fleet/lib/roles.mjs); the role itself cannot log in.
  const { EXPOSED_SCHEMAS } = await import('../../../scripts/fleet/lib/roles.mjs');
  expect(EXPOSED_SCHEMAS).not.toContain('app_private');
  // Even there: no permission, no undo; and someone else's client is refused by the client's own scope.
  const p = await person(1, PEOPLE.manager, PEOPLE.manager);
  await file(p.chats[0]!, at(0));
  for (const user of [PEOPLE.other, PEOPLE.agent]) await expect(as(user, () => scalar('select app_private.wa_opt_back_person($1)', [p.chats[0]]))).rejects.toMatchObject({ code: '42501' });
  expect(await outs(p)).toHaveLength(1);
});

it('the migration runs twice', async () => {
  // On a database of its own: a later migration has changed the same functions again since.
  const name = '20261214100000_wa_agent_opt_back.sql';
  const alone = await bootAssistantLatestDatabase('./', name) as PGlite;
  try { await alone.exec(readFileSync(`supabase/migrations/${name}`, 'utf8')); } finally { await alone.close(); }
}, 120_000);

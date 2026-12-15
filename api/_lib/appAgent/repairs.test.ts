/**
 * Migration 20261228400000_wa_agent_repairs on the assistant's test database: a refused turn keeps the customer's
 * stop, a hand-over that fails is tried again without a second task, and only a turn that writes to sales takes the
 * sales lock. Synthetic data only; no model is called.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
vi.mock('../whatsappStop.js', () => ({ confirmStop: vi.fn(async () => undefined) }));
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantLatestDatabase, PEOPLE, uuid } from '../../../scripts/lib/assistant-database.mjs';
import { runClaimedAgent } from './runtime';
import { confirmStop } from '../whatsappStop.js';
import type { Generate } from './brain';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const json = (v: unknown) => (v && typeof v === 'object' ? JSON.stringify(v) : v);
const role = async <T>(name: string, user: string, run: () => Promise<T>): Promise<T> => {
  await db.exec(`SET ROLE ${name}; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const service = <T>(run: () => Promise<T>) => role('service_role', '', run);
const call = (name: string, ...args: unknown[]) => scalar(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args.map(json));
const insert = async (name: string, data: unknown, id: string = crypto.randomUUID()) => {
  await q('insert into records(id,model_id,data) values($1,(select id from models where name=$2),$3)', [id, name, JSON.stringify(data)]);
  return id;
};
const LINE = 'app_sales';
const T0 = Date.now() - 3_600_000;
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
let seq = 100;
async function person(n = 1) {
  const i = ++seq;
  const client = await insert('clients', { client_name: `Client ${i}`, phone_number: `+1202557${String(i).padStart(4, '0')}`, initial_action: 'none', client_owner: await scalar('select id from users where auth_uid=$1', [PEOPLE.agent]) });
  const chats: string[] = [];
  for (let k = 0; k < n; k++) { const wid = `1202555${k}${String(i).padStart(3, '0')}@c.us`; await insert('chats', { wid, client_link: client }); chats.push(wid); }
  return { client, chats, chat: chats[0]! };
}
const message = async (chat: string, body: string, when: string, flow: 'in' | 'out' = 'in', source: string | null = null) => {
  const id = `m-${crypto.randomUUID()}`;
  await q(`insert into chat_messages(id,device_id,chat_wid,conversation_record_id,flow,kind,body,date,send_source) values($1,$2,$3,(select id from records where data->>'wid'=$3 limit 1),$4,'text',$5,$6,$7)`, [id, LINE, chat, flow, body, when, source]);
  return id;
};
type Job = { id: string; token: string };
const enqueue = (id: string) => service(() => call('app_wa_agent_enqueue', LINE, id));
// Only this chat's: a turn another test left waiting keeps waiting.
const claim = async (chat: string) => { await q(`update app_wa_agent_jobs set run_after=now()+case when chat_wid=$1 then interval '-1 second' else interval '1 day' end where status='queued'`, [chat]); return service(() => call('app_wa_agent_claim')) as Promise<Job>; };
/** A customer message read by a turn that has not been saved yet. */
const reading = async (chat: string, when: string, body = 'وقف الرسائل لو سمحت') => { const id = await message(chat, body, when); await enqueue(id); return { id, job: await claim(chat) }; };
const STOP = { kind: 'stop', reason: 'customer_opt_out' };
const commit = (job: Job, plan: Record<string, unknown>) => service(() => call('app_wa_agent_commit', job.id, job.token, { reply: null, language: 'ar', ...plan })) as Promise<{ committed: boolean; stopped?: boolean; reason?: string }>;
const outs = (chats: string[]) => q<{ chat_wid: string; at: Date }>(`select chat_wid, opted_out_at at from app_whatsapp_opt_outs where chat_wid=any($1) order by chat_wid`, [chats]).then((r) => r.map((x) => [x.chat_wid, x.at.toISOString()]));
const left = async (client: string) => ({ outbox: await scalar('select count(*)::int from app_wa_agent_outbox where client_id=$1', [client]), review: await scalar('select count(*)::int from app_wa_agent_review where client_id=$1', [client]), tasks: await scalar(`select count(*)::int from records where data->>'client_id'=$1`, [client]) });
const NOTHING = { outbox: 0, review: 0, tasks: 0 };

beforeAll(async () => {
  db = await bootAssistantLatestDatabase('./');
  await db.exec(`INSERT INTO app_whatsapp_connections(session_name,expected_phone,purpose,pairing_enabled,paired_phone,inbound_enabled) VALUES ('${LINE}','+12025550100','sales',true,'+12025550100',true)`);
  await role('authenticated', PEOPLE.owner, async () => {
    const sales = await scalar<string>(`select id from app_workspaces where kind='sales'`);
    for (const [user, key] of [[PEOPLE.manager, 'manager'], [PEOPLE.agent, 'agent']] as const)
      await scalar('select public.app_access_save($1,$2,$3)', [sales, 'member_save', JSON.stringify({ user_id: user, role_ids: [await scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [sales, key])] })]);
  });
  await insert('all_projects', { project_name: 'Synthetic Heights' }, uuid(3500));
  await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true)', [uuid(3500)]);
  await q(`update app_wa_agent_policy set config=config||'{"mode":"on","schedule_mode":"always","max_turns":40}'`);
}, 240_000);
afterAll(async () => { await db?.close(); });

describe('a turn refused at saving', () => {
  const refusals: Array<[string, (chat: string, client: string) => Promise<unknown>]> = [
    ['a newer message', async (chat) => enqueue(await message(chat, 'كم السعر؟', at(9)))],
    ['a colleague who took the chat', async (chat) => { const id = await message(chat, 'A colleague here', at(9), 'out', 'composer'); return service(() => call('app_wa_agent_human', LINE, id)); }],
    ['changed settings', () => q('update app_wa_agent_policy set version=version+1')],
    ['a changed client', (_chat, client) => q(`update records set data=data||'{"client_name":"Renamed"}' where id=$1`, [client])],
  ];
  it.each(refusals)('keeps the stop, and nothing else of the turn: %s', async (_name, meanwhile) => {
    const p = await person(2);
    const { id, job } = await reading(p.chat, at(5));
    await meanwhile(p.chat, p.client);
    const before = await left(p.client);
    const r = await commit(job, { answered_message_id: id, actions: [{ kind: 'handoff', reason: 'person_ask', note: 'x' }, STOP] });
    expect(r).toEqual({ committed: false, reason: 'changed_or_paused', stopped: true });
    // Every chat of the client, at the time of the message this turn answered.
    expect(await outs(p.chats)).toEqual([...p.chats].sort().map((c) => [c, at(5)]));
    expect(await left(p.client)).toEqual(before);
    expect(await scalar('select app_private.wa_agent_block($1,$2)', [LINE, p.chat])).toBe('opted_out');
  });
  it('never overrules a START the customer sent after it', async () => {
    const p = await person(2);
    const { id, job } = await reading(p.chat, at(5));
    await service(() => call('app_wa_opt_back_keyword', p.chats[1], `s-${seq}`, at(6)));
    await enqueue(await message(p.chat, 'كم السعر؟', at(7)));
    expect(await commit(job, { answered_message_id: id, actions: [STOP] })).toEqual({ committed: false, reason: 'changed_or_paused' });
    expect(await outs(p.chats)).toEqual([]);
  });
  it('renews an older stop and leaves a newer one', async () => {
    const p = await person(2);
    const { id, job } = await reading(p.chat, at(5));
    await q(`insert into app_whatsapp_opt_outs(chat_wid,source,opted_out_at) values($1,'keyword',$2),($3,'keyword',$4)`, [p.chats[0], at(1), p.chats[1], at(8)]);
    expect(await commit(job, { answered_message_id: id, actions: [STOP] })).toMatchObject({ committed: false, stopped: true });
    expect(new Map(await outs(p.chats) as [string, string][])).toEqual(new Map([[p.chats[0], at(5)], [p.chats[1], at(8)]]));
  });
  it('writes nothing without a stop, without the message, or with one that is not this customer\'s', async () => {
    const other = await person();
    const theirs = await message(other.chat, 'x', at(1));
    for (const make of [async () => undefined, async () => 'no-such-message', async () => theirs, async (chat: string) => message(chat, 'ours', at(2), 'out', 'composer'), async (chat: string) => message(chat, 'ahead', new Date(Date.now() + 600_000).toISOString())]) {
      const p = await person();
      const { job } = await reading(p.chat, at(5));
      const named = await make(p.chat);
      await q('update app_wa_agent_policy set version=version+1');
      expect(await commit(job, { ...(named ? { answered_message_id: named } : {}), actions: [STOP] })).toEqual({ committed: false, reason: 'changed_or_paused' });
      expect(await outs(p.chats)).toEqual([]);
    }
    const p = await person();
    const { id, job } = await reading(p.chat, at(5));
    await q('update app_wa_agent_policy set version=version+1');
    expect(await commit(job, { answered_message_id: id, actions: [] })).toEqual({ committed: false, reason: 'changed_or_paused' });
    expect(await outs(p.chats)).toEqual([]);
  });
  it('a job that is not ours writes nothing', async () => {
    const p = await person();
    const { id, job } = await reading(p.chat, at(5));
    await expect(commit({ id: job.id, token: crypto.randomUUID() }, { answered_message_id: id, actions: [STOP] })).rejects.toMatchObject({ code: 'WS409' });
    expect(await outs(p.chats)).toEqual([]);
  });
});

describe('a turn that is saved', () => {
  it('dates its stop by the message it answered, and by the conversation\'s last when the server names none', async () => {
    for (const named of [true, false]) {
      const p = await person(2);
      const { id, job } = await reading(p.chat, at(5));
      expect(await commit(job, { ...(named ? { answered_message_id: id } : {}), actions: [STOP] })).toMatchObject({ committed: true, stopped: true });
      expect(await outs(p.chats)).toEqual([...p.chats].sort().map((c) => [c, at(5)]));
      expect(await scalar('select status from app_wa_agent_conversations where chat_wid=$1', [p.chat])).toBe('stopped');
    }
  });
});

describe('the server saving a turn', () => {
  const svc = (answer: Record<string, unknown>, text = 'وقف الرسائل لو سمحت') => {
    const plans: Array<Record<string, unknown>> = [];
    return { plans, client: { from: () => { throw new Error('no table'); }, rpc: async (name: string, args: Record<string, unknown> = {}) => {
      if (name === 'app_wa_agent_context') return { data: { session: LINE, chat_wid: 'c@c.us', client_id: 'c', now: at(6), messages: [{ id: 'asked', role: 'customer', text, at: at(5) }], profiles: [], calls: [], commitments: [], asked: [], sent_projects: [], pending_questions: [], colleague_answers: [], projects: [], units: [], original_attribution: {}, main_project: null }, error: null };
      if (name === 'app_wa_agent_turn_policy') return { data: { settings: {}, inside_team_hours: true, resumed_at: null }, error: null };
      if (name !== 'app_wa_agent_commit') return { data: {}, error: null };
      plans.push(args.p_plan as Record<string, unknown>);
      return { data: answer, error: null };
    } } as unknown as SupabaseClient };
  };
  const never = vi.fn<Generate>(async () => { throw new Error('The model must not be called'); });
  it('names the customer message the turn answered', async () => {
    const { plans, client } = svc({ committed: true, stopped: true });
    await runClaimedAgent(client, { id: 'j', token: 't' }, never);
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ answered_message_id: 'asked', actions: [STOP] });
    expect(vi.mocked(confirmStop)).toHaveBeenLastCalledWith(LINE, 'c@c.us', 'asked');
  });
  it('confirms the stop of a turn the database refused', async () => {
    vi.mocked(confirmStop).mockClear();
    const { client } = svc({ committed: false, reason: 'changed_or_paused', stopped: true });
    await runClaimedAgent(client, { id: 'j', token: 't' }, never);
    expect(vi.mocked(confirmStop).mock.calls).toEqual([[LINE, 'c@c.us', 'asked']]);
  });
  it('a stop the AI recognised clears every other action of the turn, so the stop is never lost with one of them', async () => {
    const { plans, client } = svc({ committed: true, stopped: true }, 'خلاص ما يحتاج شي ثاني');
    const generate = vi.fn<Generate>().mockResolvedValueOnce({ content: [{ type: 'tool_use', id: '1', name: 'ask_rep', input: { question: 'x', project_id: null } }, { type: 'tool_use', id: '2', name: 'end_conversation', input: { reason: 'customer_opt_out' } }] }).mockResolvedValue({ content: [{ type: 'text', text: '<no_reply>' }] });
    await runClaimedAgent(client, { id: 'j', token: 't' }, generate);
    expect(plans[0]!.actions).toEqual([STOP]);
  });
});

describe('a hand-over whose task could not be made', () => {
  const retry = () => service(() => call('app_wa_agent_task_retry')) as Promise<boolean>;
  const rows = (client: string) => q<{ attempts: number; outcome: string | null; done: boolean; wait: number; error: string }>(`select attempts, outcome, done_at is not null done, round(extract(epoch from next_at-now())/60)::int wait, error from app_wa_agent_task_retries where client_id=$1`, [client]);
  const alerts = (kind: string, client: string) => scalar<number>(`select count(*)::int from system_alerts where kind=$1 and detail->>'client_id'=$2`, [kind, client]);
  const tasks = (client: string) => q<{ key: string }>(`select data->>'sales_event_key' as key from records where data->>'client_id'=$1 and data->>'assistant_handover'='true'`, [client]);
  const now = (client: string) => q(`update app_wa_agent_task_retries set next_at=now() where client_id=$1`, [client]);
  /** Sales refuses every task meanwhile, as a lock clash would. */
  async function broken<T>(run: () => Promise<T>): Promise<T> {
    const was = await scalar<string>(`select pg_get_functiondef('app_private.sales_task(uuid,text,timestamptz,text,jsonb)'::regprocedure)`);
    await db.exec(`CREATE OR REPLACE FUNCTION app_private.sales_task(p_client uuid,p_type text,p_due timestamptz,p_event text,p_extra jsonb DEFAULT '{}') RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'deadlock detected' USING ERRCODE='40P01'; END $$`);
    try { return await run(); } finally { await db.exec(was); }
  }
  async function failed() {
    const p = await person();
    const { id, job } = await reading(p.chat, at(5), 'ابي اكلم موظف');
    const saved = await broken(() => commit(job, { reply: 'زميلي بيكلمك.', answered_message_id: id, actions: [{ kind: 'handoff', reason: 'person_ask', note: 'The customer wrote: x' }] }));
    expect(saved).toMatchObject({ committed: true });
    return { ...p, job };
  }
  it('leaves the reply and the pause saved, one alert, and is made by the next try, once', async () => {
    const p = await failed();
    expect(await q(`select payload->>'text' text from app_wa_agent_outbox where client_id=$1`, [p.client])).toEqual([{ text: 'زميلي بيكلمك.' }]);
    expect(await scalar('select status from app_wa_agent_conversations where chat_wid=$1', [p.chat])).toBe('human');
    expect([await tasks(p.client), await alerts('assistant_handover_failed', p.client)]).toEqual([[], 1]);
    expect(await rows(p.client)).toMatchObject([{ attempts: 0, outcome: null, error: 'deadlock detected' }]);
    // Not before its time; then the timer is called for it.
    await q(`update app_wa_agent_task_retries set next_at=now()+interval '1 hour' where client_id=$1`, [p.client]);
    expect(await retry()).toBe(false);
    await now(p.client);
    expect(await scalar('select public.app_wa_agent_due()')).toBe(true);
    expect([await retry(), await retry()]).toEqual([true, false]);
    expect(await tasks(p.client)).toEqual([{ key: `assistant-handover:${p.job.id}` }]);
    expect(await rows(p.client)).toMatchObject([{ attempts: 1, outcome: 'made', done: true }]);
    await q(`update app_wa_agent_task_retries set done_at=null, next_at=now() where client_id=$1`, [p.client]);
    await retry();
    expect(await tasks(p.client)).toHaveLength(1);
  });
  it('waits longer each time, and after the tenth try gives up with one clear alert', async () => {
    const p = await failed();
    const waits: number[] = [];
    await broken(async () => { for (let i = 0; i < 10; i++) { await now(p.client); expect(await retry()).toBe(true); waits.push((await rows(p.client))[0]!.wait); } });
    expect(waits.slice(0, 9)).toEqual([1, 2, 5, 10, 20, 30, 60, 240, 720]);
    expect(await rows(p.client)).toMatchObject([{ attempts: 10, outcome: 'failed', done: true }]);
    expect([await alerts('assistant_handover_failed', p.client), await alerts('assistant_task_lost', p.client)]).toEqual([1, 1]);
    expect(await retry()).toBe(false);
  });
  it('one that fails again does not hold up the next', async () => {
    const [a, b] = [await failed(), await failed()];
    await broken(async () => { await now(a.client); await retry(); });
    await now(b.client);
    expect(await retry()).toBe(true);
    expect([await tasks(a.client), (await tasks(b.client)).length]).toEqual([[], 1]);
    await q(`update app_wa_agent_task_retries set done_at=now() where client_id=$1`, [a.client]);
  });
  it('opens nothing for a client retired meanwhile, or one that no longer exists', async () => {
    const p = await failed();
    await q(`update records set data=data||'{"is_retired":true}' where id=$1`, [p.client]);
    await now(p.client);
    await retry();
    expect([await tasks(p.client), (await rows(p.client))[0]!.outcome]).toEqual([[], 'client_retired']);
    const gone = crypto.randomUUID();
    await q(`insert into app_wa_agent_task_retries(event,kind,client_id,next_at) values('e-gone','handover',$1,now())`, [gone]);
    await retry();
    expect((await rows(gone))[0]!.outcome).toBe('client_gone');
  });
  it('is closed to people', async () => {
    for (const who of ['authenticated', 'anon']) {
      await expect(role(who, PEOPLE.manager, () => q('select data from app_wa_agent_task_retries'))).rejects.toThrow(/permission denied/);
      await expect(role(who, PEOPLE.manager, () => call('app_wa_agent_task_retry'))).rejects.toThrow(/permission denied/);
    }
  });
});

describe('a second try', () => {
  const PLAN = (id: string, more: Record<string, unknown> = {}) => ({ reply: 'Sure.', language: 'en', answered_message_id: id, actions: [], ...more });
  const jobs = (chat: string) => q<{ id: string; status: string; second_try_of: string | null }>('select id, status, second_try_of from app_wa_agent_jobs where chat_wid=$1 order by created_at, (second_try_of is not null)', [chat]);
  const sent = (chat: string) => scalar<number>(`select count(*)::int from app_wa_agent_outbox where chat_wid=$1 and status<>'cancelled'`, [chat]);
  const handed = (client: string) => scalar<number>(`select count(*)::int from records where data->>'client_id'=$1 and data->>'assistant_handover'='true'`, [client]);
  const status = (chat: string) => scalar<string>('select status from app_wa_agent_conversations where chat_wid=$1', [chat]);
  const change = (client: string, patch: Record<string, unknown>) => q('update records set data=data||$2 where id=$1', [client, JSON.stringify(patch)]);
  /** The client's data changed while the assistant was answering. */
  const refused = async () => {
    const p = await person();
    const { id, job } = await reading(p.chat, at(5), 'كم السعر؟');
    await change(p.client, { client_name: 'Renamed', main_project_id: uuid(3500) });
    expect(await commit(job, PLAN(id))).toEqual({ committed: false, reason: 'changed_or_paused' });
    return { ...p, id, job };
  };
  it('answers with the new data, once', async () => {
    const p = await refused();
    expect(await jobs(p.chat)).toMatchObject([{ status: 'suppressed', second_try_of: null }, { status: 'queued', second_try_of: p.job.id }]);
    expect(await scalar<boolean>(`select run_after between now()+interval '2 seconds' and now()+interval '10 seconds' from app_wa_agent_jobs where chat_wid=$1 and status='queued'`, [p.chat])).toBe(true);
    expect([await sent(p.chat), await handed(p.client)]).toEqual([0, 0]);
    const second = await claim(p.chat);
    const context = await service(() => call('app_wa_agent_context', second.id, second.token)) as { main_project: unknown; messages: Array<{ id: string }> };
    expect(JSON.stringify(context.main_project)).toContain(uuid(3500));
    expect(context.messages.at(-1)!.id).toBe(p.id);
    expect(await commit(second, PLAN(p.id))).toMatchObject({ committed: true });
    expect([await sent(p.chat), await handed(p.client), (await jobs(p.chat)).length]).toEqual([1, 0, 2]);
  });
  it('answers by the new settings when they were saved meanwhile, once', async () => {
    const p = await person();
    const { id, job } = await reading(p.chat, at(5), 'كم السعر؟');
    const name = (n: string) => q('update app_wa_agent_policy set version=version+1, config=config||$1', [JSON.stringify({ assistant_name_en: n })]);
    await name('New name');
    expect(await commit(job, PLAN(id))).toEqual({ committed: false, reason: 'changed_or_paused' });
    const second = await claim(p.chat);
    const policy = await service(() => call('app_wa_agent_turn_policy', second.id, second.token)) as { settings: { assistant_name_en?: string } };
    expect(policy.settings.assistant_name_en).toBe('New name');
    expect(await commit(second, PLAN(id))).toMatchObject({ committed: true });
    expect([await sent(p.chat), await handed(p.client), (await jobs(p.chat)).length]).toEqual([1, 0, 2]);
  });
  const delivered = async (chat: string) => { await q(`update app_wa_agent_outbox set status='cancelled' where status='pending' and chat_wid<>$1`, [chat]); return await service(() => call('app_wa_agent_delivery_claim')) as { payload: Record<string, unknown> } | null; };
  const twice = async () => { const p = await refused(); const second = await claim(p.chat); await change(p.client, { client_name: 'Again' }); await commit(second, PLAN(p.id)); return p; };
  it('after two refusals the customer gets the reply limit\'s line, unless the chat is closed to the assistant by then', async () => {
    const told = await twice();
    const line = await delivered(told.chat);
    // In the language of the customer's own message (here English), also on a first turn with no memory yet (review R5).
    expect(line?.payload).toEqual({ kind: 'text', fixed: 'handover', handoff_ack: true, relayed_question_ids: [], language: 'en' });
    for (const meanwhile of [(chat: string) => q(`insert into app_whatsapp_opt_outs(chat_wid,source,opted_out_at) values($1,'keyword',now())`, [chat]), () => q('update app_wa_agent_policy set runtime_enabled=false'),
      async (chat: string) => { const id = await message(chat, 'A colleague here', at(9), 'out', 'composer'); return service(() => call('app_wa_agent_human', LINE, id)); }]) {
      const p = await twice();
      await meanwhile(p.chat);
      try { expect(await delivered(p.chat)).toBeNull(); } finally { await q('update app_wa_agent_policy set runtime_enabled=true'); }
      expect([await sent(p.chat), await handed(p.client)]).toEqual([0, 1]);
    }
  });
  const again: Array<[string, (client: string) => Promise<unknown>]> = [['the client both times', (client) => change(client, { client_name: 'Again' })], ['the client, then the settings', () => q('update app_wa_agent_policy set version=version+1')]];
  it.each(again)('refused twice, gives the chat to a person with one line to the customer, and is not tried a third time: %s', async (_name, meanwhile) => {
    const p = await refused();
    const second = await claim(p.chat);
    await meanwhile(p.client);
    expect(await commit(second, PLAN(p.id))).toEqual({ committed: false, reason: 'changed_or_paused' });
    expect([await sent(p.chat), await handed(p.client), await status(p.chat), (await jobs(p.chat)).map((j) => j.status).sort()]).toEqual([1, 1, 'human', ['done', 'suppressed', 'suppressed']]);
    expect(await q(`select count(*)::int tries, count(r.id)::int to_a_person from app_wa_agent_jobs j left join app_wa_agent_review r on r.job_id=j.id and r.kind='handoff' and r.payload->>'reason'='client_changed' where j.second_try_of is not null and j.chat_wid=$1`, [p.chat])).toEqual([{ tries: 1, to_a_person: 1 }]);
    await expect(commit(second, PLAN(p.id))).rejects.toMatchObject({ code: 'WS409' });
    expect(await handed(p.client)).toBe(1);
  });
  const others: Array<[string, (p: { chat: string; client: string }) => Promise<unknown>]> = [
    ['a newer customer message', async (p) => enqueue(await message(p.chat, 'وأين الموقع؟', at(9)))],
    ['a colleague in the chat', async (p) => { const id = await message(p.chat, 'A colleague here', at(9), 'out', 'composer'); return service(() => call('app_wa_agent_human', LINE, id)); }],
    ['settings that switch the assistant off', () => q(`update app_wa_agent_policy set version=version+1, config=config||'{"mode":"off"}'`)],
    ['settings that leave this number out', () => q(`update app_wa_agent_policy set version=version+1, config=config||'{"mode":"test","test_phones":[]}'`)],
    ['the emergency stop', () => q('update app_wa_agent_policy set runtime_enabled=false')],
    ['a stop on file', (p) => q(`insert into app_whatsapp_opt_outs(chat_wid,source,opted_out_at) values($1,'keyword',now())`, [p.chat])],
    ['a paused chat', (p) => q(`update app_wa_agent_conversations set status='paused' where chat_wid=$1`, [p.chat])],
  ];
  it.each(others)('is not made when there was also: %s', async (_name, meanwhile) => {
    const p = await person();
    const { id, job } = await reading(p.chat, at(5), 'كم السعر؟');
    await change(p.client, { client_name: 'Renamed' });
    await meanwhile(p);
    try { expect(await commit(job, PLAN(id))).toMatchObject({ committed: false }); } finally { await q(`update app_wa_agent_policy set runtime_enabled=true, config=config||'{"mode":"on"}'`); }
    expect((await jobs(p.chat)).filter((j) => j.second_try_of)).toEqual([]);
    expect([await sent(p.chat), await handed(p.client)]).toEqual([0, 0]);
  });
  it('is not made after a stop that counted, nor for a job that is not ours', async () => {
    const p = await person();
    const { id, job } = await reading(p.chat, at(5));
    await change(p.client, { client_name: 'Renamed' });
    await expect(commit({ id: job.id, token: crypto.randomUUID() }, PLAN(id))).rejects.toMatchObject({ code: 'WS409' });
    expect(await jobs(p.chat)).toMatchObject([{ status: 'running' }]);
    expect(await commit(job, PLAN(id, { reply: null, actions: [STOP] }))).toMatchObject({ committed: false, stopped: true });
    expect(await jobs(p.chat)).toMatchObject([{ status: 'suppressed' }]);
  });
  it('is not added when a turn of that chat already waits', async () => {
    const p = await person();
    const { id, job } = await reading(p.chat, at(5), 'كم السعر؟');
    await q(`insert into app_wa_agent_jobs(session,chat_wid) values($1,$2)`, [LINE, p.chat]);
    await change(p.client, { client_name: 'Renamed' });
    await commit(job, PLAN(id));
    expect((await jobs(p.chat)).filter((j) => j.status === 'queued')).toMatchObject([{ second_try_of: null }]);
  });
  it('a customer who writes between the two tries gets one answer', async () => {
    const p = await refused();
    const next = await message(p.chat, 'وأين الموقع؟', at(9));
    await enqueue(next);
    expect((await jobs(p.chat)).filter((j) => j.status === 'queued')).toHaveLength(1);
    expect(await commit(await claim(p.chat), PLAN(next))).toMatchObject({ committed: true });
    expect([await sent(p.chat), (await jobs(p.chat)).filter((j) => j.status === 'queued').length]).toEqual([1, 0]);
  });
  it('a stop, or a colleague, between the two tries means no answer from the assistant', async () => {
    for (const meanwhile of [(chat: string) => q(`insert into app_whatsapp_opt_outs(chat_wid,source,opted_out_at) values($1,'keyword',now())`, [chat]),
      async (chat: string) => { const id = await message(chat, 'A colleague here', at(9), 'out', 'composer'); return service(() => call('app_wa_agent_human', LINE, id)); }]) {
      const p = await refused();
      await meanwhile(p.chat);
      expect(await claim(p.chat)).toBeNull();
      expect([await sent(p.chat), await handed(p.client), (await jobs(p.chat)).map((j) => j.status)]).toEqual([0, 0, ['suppressed', 'suppressed']]);
    }
  });
  it('a refused turn that promised things makes them once, by the second try', async () => {
    const p = await person();
    const { id, job } = await reading(p.chat, at(5), 'ابي اكلم موظف');
    const plan = PLAN(id, { actions: [{ kind: 'handoff', reason: 'person_ask', note: 'x' }] });
    await change(p.client, { client_name: 'Renamed' });
    await commit(job, plan);
    expect(await handed(p.client)).toBe(0);
    expect(await commit(await claim(p.chat), plan)).toMatchObject({ committed: true });
    expect([await handed(p.client), await sent(p.chat), await status(p.chat)]).toEqual([1, 1, 'human']);
  });
});

describe('the chat of a person linked to the client', () => {
  const link = (client: string, chat: string) => q(`insert into app_client_people(client_id,name,phone,relationship) values($1,'A relative',split_part($2,'@',1),'relative')`, [client, chat]);
  const PLAN = (id: string, actions: unknown[] = []) => ({ reply: 'Sure.', language: 'en', answered_message_id: id, actions });
  const rename = (client: string, name: string) => q('update records set data=data||$2 where id=$1', [client, JSON.stringify({ client_name: name })]);
  const state = async (p: { chat: string; client: string }) => ({ tries: await scalar('select count(*)::int from app_wa_agent_jobs where chat_wid=$1 and second_try_of is not null', [p.chat]), sent: await scalar(`select count(*)::int from app_wa_agent_outbox where chat_wid=$1 and status<>'cancelled'`, [p.chat]), tasks: await scalar(`select count(*)::int from records where data->>'client_id'=$1`, [p.client]) });
  const HANDOFF = { kind: 'handoff', reason: 'person_ask', note: 'x' };
  it('gets no second try, no hand-over and no line, whenever the link was made', async () => {
    for (const when of ['first', 'between', 'second']) {
      const p = await person();
      const { id, job } = await reading(p.chat, at(5), 'hello');
      await rename(p.client, 'Renamed');
      if (when === 'first') await link(p.client, p.chat);
      await commit(job, PLAN(id));
      if (when !== 'first') {
        if (when === 'between') await link(p.client, p.chat);
        const second = await claim(p.chat);
        if (when === 'between') expect(second).toBeNull();
        else { await link(p.client, p.chat); await rename(p.client, 'Again'); expect(await commit(second, PLAN(id))).toMatchObject({ committed: false }); }
      }
      expect(await state(p), when).toEqual({ tries: when === 'first' ? 0 : 1, sent: 0, tasks: 0 });
    }
  });
  it('is not sent the line that was already waiting', async () => {
    const p = await person();
    const { id, job } = await reading(p.chat, at(5), 'hello');
    await rename(p.client, 'Renamed'); await commit(job, PLAN(id));
    const second = await claim(p.chat);
    await rename(p.client, 'Again'); await commit(second, PLAN(id));
    expect(await state(p)).toEqual({ tries: 1, sent: 1, tasks: 1 });
    await link(p.client, p.chat);
    await q(`update app_wa_agent_outbox set status='cancelled' where status='pending' and chat_wid<>$1`, [p.chat]);
    expect(await service(() => call('app_wa_agent_delivery_claim'))).toBeNull();
    expect((await state(p)).sent).toBe(0);
  });
  it('keeps a stop said there to that chat, also from a refused turn', async () => {
    const p = await person(2);
    const { id, job } = await reading(p.chat, at(5));
    await link(p.client, p.chat);
    expect(await commit(job, { answered_message_id: id, actions: [STOP] })).toMatchObject({ committed: false, stopped: true });
    expect(await outs(p.chats)).toEqual([[p.chat, at(5)]]);
  });
  it('a kept task stays the client\'s, and what the relative writes does not drop the client\'s check-in', async () => {
    const was = await Promise.all(['sales_task'].map(() => scalar<string>(`select pg_get_functiondef('app_private.sales_task(uuid,text,timestamptz,text,jsonb)'::regprocedure)`)));
    for (const [action, kind] of [[HANDOFF, 'handover'], [{ kind: 'lead_status', status: 'not_now', reason: 'x' }, 'recontact']] as const) {
      const p = await person(2);
      const [relative, own] = [...p.chats].sort() as [string, string];
      await enqueue(await message(relative, 'hello', at(2)));
      const { id, job } = await reading(own, at(5), 'hello');
      await db.exec(`CREATE OR REPLACE FUNCTION app_private.sales_task(p_client uuid,p_type text,p_due timestamptz,p_event text,p_extra jsonb DEFAULT '{}') RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'busy' USING ERRCODE='55P03'; END $$`);
      try { expect(await commit(job, PLAN(id, [action]))).toMatchObject({ committed: true }); } finally { await db.exec(was[0]!); }
      await link(p.client, relative);
      await message(relative, 'I am his brother', new Date(Date.now() + 1000).toISOString());
      await q('update app_wa_agent_task_retries set next_at=now() where client_id=$1', [p.client]);
      await service(() => call('app_wa_agent_task_retry'));
      expect(await q('select kind, outcome from app_wa_agent_task_retries where client_id=$1', [p.client])).toEqual([{ kind, outcome: 'made' }]);
      expect((await state({ chat: own, client: p.client })).tasks).toBe(1);
    }
  });
});

describe('every sales task a turn promises', () => {
  const KINDS: Array<[string, string, Record<string, unknown>]> = [
    ['handover', 'handover', { kind: 'handoff', reason: 'person_ask', note: 'x' }],
    ['callback', 'callback', { kind: 'callback_request', at: new Date(Date.now() + 86_400_000).toISOString(), note: 'x', customer_evidence: 'Call me' }],
    ['financing', 'financing', { kind: 'financing', customer_evidence: 'A loan?' }],
    ['hot lead', 'hot_lead', { kind: 'lead_status', status: 'hot', customer_evidence: 'I want it' }],
    ['check-in later', 'recontact', { kind: 'lead_status', status: 'not_now', recontact_at: new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10), reason: 'x' }],
    ['question', 'review', { kind: 'question', question: 'Is there a gym?', project_id: uuid(3500) }],
    ['visit request', 'review', { kind: 'visit_request', at: new Date(Date.now() + 2 * 86_400_000).toISOString(), project_id: uuid(3500), customer_evidence: 'x' }],
    ['visit report', 'review', { kind: 'visit_report', at: new Date(Date.now() - 86_400_000).toISOString(), project_id: uuid(3500), customer_evidence: 'x' }],
  ];
  /** Sales cannot be reached, as when somebody else sits on its lock. */
  async function unreachable<T>(run: () => Promise<T>): Promise<T> {
    const names = ['sales_task', 'sales_task_distinct'];
    const was = await Promise.all(names.map((n) => scalar<string>(`select pg_get_functiondef('app_private.${n}(uuid,text,timestamptz,text,jsonb)'::regprocedure)`)));
    for (const n of names) await db.exec(`CREATE OR REPLACE FUNCTION app_private.${n}(p_client uuid,p_type text,p_due timestamptz,p_event text,p_extra jsonb DEFAULT '{}') RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'canceling statement due to lock timeout' USING ERRCODE='55P03'; END $$`);
    try { return await run(); } finally { for (const d of was) await db.exec(d); }
  }
  const turn = async (action: Record<string, unknown>, broken = true) => {
    const p = await person();
    const { id, job } = await reading(p.chat, at(5), 'hello');
    const save = () => commit(job, { reply: 'Sure.', language: 'en', answered_message_id: id, actions: [action] });
    expect(await (broken ? unreachable(save) : save())).toMatchObject({ committed: true });
    return p;
  };
  const row = async (client: string) => (await q<{ kind: string; outcome: string | null; attempts: number; task_id: string | null }>('select kind, outcome, attempts, task_id from app_wa_agent_task_retries where client_id=$1', [client]));
  const due = (client: string) => q('update app_wa_agent_task_retries set next_at=now() where client_id=$1 and done_at is null', [client]);
  const retry = () => service(() => call('app_wa_agent_task_retry')) as Promise<boolean>;
  const tasks = (client: string) => q<{ id: string; data: Record<string, unknown> }>(`select r.id, r.data from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'client_id'=$1`, [client]);
  const open = (client: string) => scalar<number>(`select count(*)::int from system_alerts where detail->>'client_id'=$1 and resolved_at is null and kind like '%failed'`, [client]);
  /** What differs from one making to the next: ids, names, numbers and the clock. */
  const same = (d: Record<string, unknown>) => Object.fromEntries(Object.entries(d).filter(([k]) => !['client_id', 'client_name', 'client_phone', 'sales_event_key', 'assistant_review_id', 'scheduled_datetime', 'original_due_at', 'allocation_day'].includes(k) && !/_at$/.test(k)).sort());
  it.each(KINDS)('is made exactly once later, the same as at once, and its alert closes: %s', async (_name, kind, action) => {
    const p = await turn(action);
    expect(await row(p.client)).toEqual([{ kind, outcome: null, attempts: 0, task_id: null }]);
    expect([await tasks(p.client), await open(p.client)]).toEqual([[], 1]);
    expect(await scalar('select status from app_wa_agent_conversations where chat_wid=$1', [p.chat])).toBe(kind === 'handover' ? 'human' : 'active');
    await due(p.client);
    expect([await retry(), await retry()]).toEqual([true, false]);
    const [made, ...more] = await tasks(p.client);
    expect(more).toEqual([]);
    expect(await row(p.client)).toEqual([{ kind, outcome: 'made', attempts: 1, task_id: made!.id }]);
    expect(await open(p.client)).toBe(0);
    expect(same(made!.data)).toEqual(same((await tasks((await turn(action, false)).client))[0]!.data));
    await q('update app_wa_agent_task_retries set done_at=null, outcome=null, next_at=now() where client_id=$1', [p.client]);
    await retry();
    expect(await tasks(p.client)).toHaveLength(1);
  });
  it.each(KINDS)('opens nothing for a client retired meanwhile: %s', async (_name, kind, action) => {
    const p = await turn(action);
    await q(`update records set data=data||'{"is_retired":true}' where id=$1`, [p.client]);
    await due(p.client);
    expect(await retry()).toBe(true);
    expect([await tasks(p.client), await row(p.client), await open(p.client)]).toMatchObject([[], [{ kind, outcome: 'client_retired' }], 0]);
  });
  it('a check-in is dropped once the customer wrote again, and it or a hot lead after a day; a call-back never', async () => {
    for (const [name, , action] of KINDS.filter(([n]) => ['hot lead', 'check-in later', 'callback'].includes(n))) {
      const gone = name !== 'callback', back = name === 'check-in later';
      const wrote = await turn(action);
      await message(wrote.chat, 'one more thing', new Date(Date.now() + 1000).toISOString());
      await due(wrote.client); await retry();
      expect([(await row(wrote.client))[0]!.outcome, (await tasks(wrote.client)).length], name).toEqual(back ? ['customer_wrote', 0] : ['made', 1]);
      const old = await turn(action);
      await q(`update app_wa_agent_task_retries set created_at=now()-interval '25 hours' where client_id=$1`, [old.client]);
      await due(old.client); await retry();
      expect([(await row(old.client))[0]!.outcome, (await tasks(old.client)).length, await open(old.client)], name).toEqual(gone ? ['too_old', 0, 1] : ['made', 1, 0]);
    }
  });
  it.each([['question', 'answered'], ['hot lead', 'handled']])('a %s somebody dealt with meanwhile makes no task', async (name, status) => {
    const p = await turn(KINDS.find(([n]) => n === name)![2]);
    await q(`update app_wa_agent_review set status=$2 where client_id=$1`, [p.client, status]);
    await due(p.client); await retry();
    expect([await tasks(p.client), (await row(p.client))[0]!.outcome]).toEqual([[], 'handled']);
  });
  it('one that fails outside the steps\' own handlers counts the try and waits, and the next row still goes (review R4)', async () => {
    const [bad, good] = [await person(), await turn(KINDS[0]![2])];
    await q(`insert into app_wa_agent_task_retries(event,kind,client_id,data,next_at) values($1,'review',$2,'{"review_id":"not-an-id"}',now()-interval '1 hour')`, [`bad-${bad.client}`, bad.client]);
    await due(good.client);
    expect(await retry()).toBe(true);
    const [kept] = await q<{ attempts: number; outcome: string | null; error: string; later: boolean }>('select attempts, outcome, error, next_at > now() later from app_wa_agent_task_retries where client_id=$1', [bad.client]);
    expect(kept).toMatchObject({ attempts: 1, outcome: null, later: true });
    expect(kept!.error).toMatch(/uuid/);
    expect(await retry()).toBe(true);
    expect(await row(good.client)).toMatchObject([{ outcome: 'made' }]);
  });
  it.each([['handover', 'handoff'], ['callback', 'callback_request']])('a %s a person already dealt with makes no task (review R6)', async (name, reviewKind) => {
    const p = await turn(KINDS.find(([n]) => n === name)![2]);
    await q(`update app_wa_agent_review set status='handled' where client_id=$1 and kind=$2`, [p.client, reviewKind]);
    await due(p.client); await retry();
    expect([(await row(p.client))[0]!.outcome, (await tasks(p.client)).filter((t) => t.data.assistant_handover || t.data.assistant_callback).length]).toEqual(['handled', 0]);
  });
  it('every new function runs with pg_temp last on its search path (review R7)', async () => {
    const paths = await q<{ name: string; path: string }>(`select proname name, array_to_string(proconfig,',') path from pg_proc where proname in ('wa_agent_sales_step','wa_agent_sales_lock','wa_agent_task_retry','wa_agent_stop_write') order by 1`);
    for (const x of paths) expect(x.path, x.name).toMatch(/search_path=.*pg_temp/);
  });
  it('a call-back brings the open call task forward instead of adding one, also later', async () => {
    const p = await person();
    await scalar(`select app_private.sales_task($1,'appointment_booking_call',now()+interval '9 days',$2,'{"due_explicit":true}')`, [p.client, `open-${p.client}`]);
    const { id, job } = await reading(p.chat, at(5), 'hello');
    const action = KINDS.find(([n]) => n === 'callback')![2];
    await db.exec(`CREATE FUNCTION public.no_calls() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.data ? 'assistant_callback' THEN RAISE EXCEPTION 'busy' USING ERRCODE='55P03'; END IF; RETURN NEW; END $$; CREATE TRIGGER no_calls BEFORE UPDATE ON records FOR EACH ROW EXECUTE FUNCTION no_calls();`);
    try { await commit(job, { reply: 'Sure.', language: 'en', answered_message_id: id, actions: [action] }); } finally { await db.exec('DROP TRIGGER no_calls ON records; DROP FUNCTION public.no_calls();'); }
    expect(await row(p.client)).toMatchObject([{ kind: 'callback', outcome: null }]);
    await due(p.client); await retry();
    const all = await tasks(p.client);
    expect(all).toHaveLength(1);
    expect(all[0]!.data).toMatchObject({ assistant_callback: true, followup_type: ['appointment_booking_call'] });
    expect(new Date(all[0]!.data.scheduled_datetime as string).toISOString()).toBe(action.at);
  });
});

describe('the sales lock', () => {
  const held = () => scalar<number>(`select count(*)::int from pg_locks where locktype='advisory' and granted and (classid::bigint<<32|objid::bigint)=hashtextextended('app-sales-transaction',0)`);
  const inTurn = async (plan: Record<string, unknown>) => {
    const p = await person();
    const { id, job } = await reading(p.chat, at(5), 'hello');
    await db.exec('BEGIN');
    try { const r = await scalar('select public.app_wa_agent_commit($1,$2,$3)', [job.id, job.token, JSON.stringify({ reply: 'Sure.', language: 'en', answered_message_id: id, ...plan })]); return { r, held: await held() }; } finally { await db.exec('ROLLBACK'); }
  };
  const followups = async (enabled: boolean) => {
    const version = await scalar('select version from app_wa_agent_policy');
    await role('authenticated', PEOPLE.manager, () => call('app_wa_agent_save', { followups: { enabled, gaps_days: [1, 3], appointment_reminders: true, after_visit: true } }, [{ id: uuid(3500), enabled: true, knowledge: {} }], version));
  };
  it('is taken first by every turn that will touch sales, and by no other (review R1)', async () => {
    await followups(false);
    expect(await inTurn({ actions: [] })).toMatchObject({ r: { committed: true }, held: 0 });
    // A reply starts the follow-ups, a stop and a hand-over end them: each reaches sales records.
    await followups(true);
    expect(await inTurn({ actions: [] })).toMatchObject({ r: { committed: true }, held: 1 });
    expect(await inTurn({ reply: null, actions: [STOP] })).toMatchObject({ r: { stopped: true }, held: 1 });
    expect(await inTurn({ actions: [{ kind: 'handoff', reason: 'person_ask', task: false }] })).toMatchObject({ r: { committed: true }, held: 1 });
    expect(await inTurn({ reply: null, actions: [] })).toMatchObject({ r: { committed: true }, held: 0 });
  });
  it('knows which plans touch sales', async () => {
    await followups(true);
    const touches = (plan: unknown) => scalar('select app_private.wa_agent_plan_touches_sales($1)', [JSON.stringify(plan)]);
    for (const plan of [{ reply: 'x', actions: [] }, { reply: null, actions: [{ kind: 'stop' }] }, { reply: null, actions: [{ kind: 'handoff', task: false }] }, { reply: null, actions: [{ kind: 'lead_status', status: 'warm' }] }, { reply: null, actions: [{ kind: 'question' }] }]) expect(await touches(plan), JSON.stringify(plan)).toBe(true);
    for (const plan of [{ reply: null, actions: [] }, { reply: '', actions: [{ kind: 'preferences' }] }]) expect(await touches(plan), JSON.stringify(plan)).toBe(false);
    await followups(false);
    expect(await touches({ reply: 'x', actions: [] })).toBe(false);
  });
  it('a reply whose follow-ups cannot start is still saved, with one warning (review R1)', async () => {
    await followups(true);
    const p = await person();
    const { id, job } = await reading(p.chat, at(5), 'hello');
    const was = await scalar<string>(`select pg_get_functiondef('app_private.sales_sequence_start(uuid,text,timestamptz,text,uuid)'::regprocedure)`);
    await db.exec(`CREATE OR REPLACE FUNCTION app_private.sales_sequence_start(p_client uuid, p_key text, p_now timestamptz, p_rule text, p_task uuid) RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'deadlock detected' USING ERRCODE='40P01'; END $$`);
    try { expect(await commit(job, { reply: 'Sure.', language: 'en', answered_message_id: id, actions: [] })).toMatchObject({ committed: true }); } finally { await db.exec(was); }
    expect(await scalar('select count(*)::int from app_wa_agent_outbox where client_id=$1', [p.client])).toBe(1);
    expect(await scalar(`select count(*)::int from system_alerts where kind='assistant_followup_start_failed' and detail->>'client_id'=$1`, [p.client])).toBe(1);
  });
  it('is taken by a message at the reply limit only where it hands over (review R3)', async () => {
    for (const [state, expected] of [['active', 1], ['human', 0], ['paused', 0]] as const) {
      const p = await person();
      await reading(p.chat, at(5), 'hello');
      await q('update app_wa_agent_conversations set turns=40, status=$2 where chat_wid=$1', [p.chat, state]);
      const next = await message(p.chat, 'again', at(6));
      await db.exec('BEGIN');
      try { await service(() => call('app_wa_agent_enqueue', LINE, next)); expect(await held(), state).toBe(expected); } finally { await db.exec('ROLLBACK'); }
    }
  });
  it('is not kept by a try that could not get a row beside it', async () => {
    const p = await person();
    await db.exec(`BEGIN; SET LOCAL lock_timeout='8s'; CREATE SEQUENCE tries; CREATE OR REPLACE FUNCTION app_private.lz_uuid(p text) RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN PERFORM nextval('public.tries'); RAISE EXCEPTION 'busy row' USING ERRCODE='55P03'; END $$`);
    try {
      expect(await scalar('select app_private.wa_agent_sales_lock($1,$2)', [p.client, [uuid(1)]])).toBe(false);
      expect(await scalar<number>('select last_value::int from tries')).toBeGreaterThan(1);
      expect([await held(), await scalar(`select current_setting('lock_timeout')`)]).toEqual([0, '8s']);
    } finally { await db.exec('ROLLBACK'); }
  });
  it('is asked for by exactly the actions that write to sales', async () => {
    const sells = (a: unknown) => scalar('select app_private.wa_agent_plan_sells($1)', [JSON.stringify({ actions: [a] })]);
    for (const a of [{ kind: 'handoff' }, { kind: 'handoff', task: true }, { kind: 'question' }, { kind: 'visit_request' }, { kind: 'visit_report' }, { kind: 'callback_request' }, { kind: 'financing' }, { kind: 'reserve_request' }, { kind: 'lead_status', status: 'hot' }, { kind: 'lead_status', status: 'not_now' }]) expect(await sells(a), JSON.stringify(a)).toBe(true);
    for (const a of [{ kind: 'handoff', task: false }, { kind: 'stop' }, { kind: 'preferences' }, { kind: 'project' }, { kind: 'brochure' }, { kind: 'lead_status', status: 'warm' }, { kind: 'lead_status', status: 'lost' }]) expect(await sells(a), JSON.stringify(a)).toBe(false);
    for (const bad of ['null', '{}', '{"actions":7}', '[]']) expect(await scalar('select app_private.wa_agent_plan_sells($1)', [bad])).toBe(false);
  });
});

describe('a busy sales lock', () => {
  const REST = [{ kind: 'callback_request', at: new Date(Date.now() + 86_400_000).toISOString(), note: 'x', customer_evidence: 'x' }, { kind: 'financing', customer_evidence: 'x' }, { kind: 'lead_status', status: 'hot', customer_evidence: 'x' }, { kind: 'lead_status', status: 'not_now', reason: 'x' }, { kind: 'question', question: 'x', project_id: uuid(3500) }, { kind: 'handoff', reason: 'person_ask', note: 'x' }];
  /** Saves a turn as if the lock could not be had. Every sales step and the outbox note the wait they ran with. */
  const waits = async (fails: boolean) => {
    const p = await person();
    const { id, job } = await reading(p.chat, at(5), 'hello');
    await db.exec(`BEGIN; SET LOCAL lock_timeout='8s'; CREATE SEQUENCE short_steps; CREATE SEQUENCE full_steps; CREATE SEQUENCE full_rest; CREATE SEQUENCE short_rest;
      CREATE OR REPLACE FUNCTION app_private.wa_agent_sales_lock(p_client uuid DEFAULT NULL, p_units text[] DEFAULT '{}') RETURNS boolean LANGUAGE plpgsql AS $$ BEGIN PERFORM set_config('alk.wa_sales_busy',current_setting('lock_timeout'),true); RETURN false; END $$;
      ALTER FUNCTION app_private.sales_task(uuid,text,timestamptz,text,jsonb) RENAME TO sales_task_was;
      CREATE FUNCTION app_private.sales_task(p_client uuid,p_type text,p_due timestamptz,p_event text,p_extra jsonb DEFAULT '{}') RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN
        PERFORM nextval(CASE WHEN current_setting('lock_timeout')='250ms' THEN 'public.short_steps' ELSE 'public.full_steps' END::regclass);
        IF ${fails} THEN RAISE EXCEPTION 'canceling statement due to lock timeout' USING ERRCODE='55P03'; END IF; RETURN app_private.sales_task_was(p_client,p_type,p_due,p_event,p_extra); END $$;
      CREATE FUNCTION public.note_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM nextval(CASE WHEN current_setting('lock_timeout')='8s' THEN 'public.full_rest' ELSE 'public.short_rest' END::regclass); RETURN NEW; END $$;
      CREATE TRIGGER note_wait BEFORE INSERT ON app_wa_agent_outbox FOR EACH ROW EXECUTE FUNCTION note_wait(); CREATE TRIGGER note_wait BEFORE INSERT OR UPDATE ON app_wa_agent_review FOR EACH ROW WHEN (NEW.payload->>'task_id' IS NULL) EXECUTE FUNCTION note_wait();
      CREATE TRIGGER note_wait BEFORE UPDATE ON app_wa_agent_conversations FOR EACH ROW EXECUTE FUNCTION note_wait();`);
    try {
      const r = await scalar('select public.app_wa_agent_commit($1,$2,$3)', [job.id, job.token, JSON.stringify({ reply: 'Sure.', language: 'en', answered_message_id: id, actions: REST })]);
      const used = (name: string) => scalar<boolean>(`select is_called from ${name}`);
      return { r, short: await used('short_steps'), full: await used('full_steps'), rest: await used('full_rest'), restShort: await used('short_rest'), after: await scalar(`select current_setting('lock_timeout')`), status: await scalar('select status from app_wa_agent_conversations where chat_wid=$1', [p.chat]), reply: await scalar(`select payload->>'text' from app_wa_agent_outbox where client_id=$1`, [p.client]), retry: await scalar<number>('select count(*)::int from app_wa_agent_task_retries where client_id=$1', [p.client]) };
    } finally { await db.exec('ROLLBACK'); }
  };
  it.each([[true, 5], [false, 0]])('shortens the wait only inside the steps that catch their failure (failing: %s)', async (fails, retry) => {
    expect(await waits(fails)).toEqual({ r: expect.objectContaining({ committed: true }), short: true, full: false, rest: true, restShort: false, after: '8s', status: 'human', reply: 'Sure.', retry });
  });
});

describe('the undo in a chat with no client', () => {
  let n = 9000;
  const stopped = async (creator: string | null = null) => {
    const chat = `1202555${++n}@c.us`;
    const id = await insert('chats', { wid: chat });
    await q('update records set created_by_user_id=$2 where id=$1', [id, creator]);
    await q(`insert into app_whatsapp_opt_outs(chat_wid,chat_record_id,source,opted_out_at) values($1,$2,'keyword',$3)`, [chat, id, at(0)]);
    return chat;
  };
  const inner = (user: string, chat: string) => role('authenticated', user, () => scalar('select app_private.wa_opt_back_person($1)', [chat]));
  const screen = (user: string, chat: string) => role('authenticated', user, () => call('app_wa_opt_back_staff', chat));
  const sees = (user: string) => role('authenticated', user, () => scalar(`select app_private.can('sales','conversations.view')`));
  const BACK = { back: true, chat_count: 1 };
  const agentId = () => scalar<string>('select id from users where auth_uid=$1', [PEOPLE.agent]);
  /** The salesperson's role gets a permission of this reach, and a grant on chats hangs on it, not on a client. */
  async function granted<T>(scope: string, run: () => Promise<T>): Promise<T> {
    const sales = await scalar<string>(`select id from app_workspaces where kind='sales'`);
    const agentRole = await scalar<string>('select id from app_workspace_roles where workspace_id=$1 and key=$2', [sales, 'agent']);
    const was = (await q<{ view_key: string; client_field: string }>(`select view_key, client_field from app_model_grants where model_name='chats'`))[0]!;
    const had = await q<{ scope: string }>(`select scope from app_workspace_role_permissions where role_id=$1 and permission_key='broadcasts.view'`, [agentRole]);
    await q(`delete from app_workspace_role_permissions where role_id=$1 and permission_key='broadcasts.view'`, [agentRole]);
    await db.exec('SET session_replication_role = replica');
    await q(`insert into app_workspace_role_permissions(role_id,permission_key,scope) values($1,'broadcasts.view',$2)`, [agentRole, scope]);
    await q(`update app_model_grants set view_key='broadcasts.view', client_field=null where model_name='chats'`);
    await db.exec('SET session_replication_role = origin');
    try { return await run(); } finally {
      await q(`update app_model_grants set view_key=$1, client_field=$2 where model_name='chats'`, [was.view_key, was.client_field]);
      await q(`delete from app_workspace_role_permissions where role_id=$1 and permission_key='broadcasts.view'`, [agentRole]);
      for (const h of had) await q(`insert into app_workspace_role_permissions(role_id,permission_key,scope) values($1,'broadcasts.view',$2)`, [agentRole, h.scope]);
    }
  }
  it('is open to an administrator and to someone who sees every conversation', async () => {
    expect(await inner(PEOPLE.owner, await stopped())).toEqual(BACK);
    expect(await sees(PEOPLE.manager)).toBe('all');
    expect(await inner(PEOPLE.manager, await stopped())).toEqual(BACK);
  });
  it('is open to someone with a model grant on all chats', async () => {
    const chat = await stopped();
    await granted('all', async () => {
      expect(await sees(PEOPLE.agent)).not.toBe('all');
      expect(await screen(PEOPLE.agent, chat)).toEqual(BACK);
    });
  });
  it('follows the condition of a model grant', async () => {
    const [mine, theirs] = [await stopped(await agentId()), await stopped()];
    await granted('own', async () => {
      expect(await screen(PEOPLE.agent, mine)).toEqual(BACK);
      await expect(inner(PEOPLE.agent, theirs)).rejects.toMatchObject({ code: '42501' });
    });
    expect(await outs([mine, theirs])).toHaveLength(1);
  });
  it('is refused to an ordinary salesperson, also when they can open the chat for another reason', async () => {
    const chat = await stopped();
    await expect(inner(PEOPLE.agent, chat)).rejects.toMatchObject({ code: '42501' });
    await db.exec('CREATE POLICY open_reply ON records FOR SELECT TO authenticated USING (true)');
    try {
      expect(await role('authenticated', PEOPLE.agent, () => scalar(`select count(*)::int from records where data->>'wid'=$1`, [chat]))).toBe(1);
      await expect(screen(PEOPLE.agent, chat)).rejects.toMatchObject({ code: '42501' });
    } finally { await db.exec('DROP POLICY open_reply ON records'); }
    expect(await outs([chat])).toHaveLength(1);
  });
  it('still needs the right to send', async () => {
    const chat = await stopped();
    await granted('all', async () => {
      const sends = await q<{ role_id: string; scope: string }>(`delete from app_workspace_role_permissions where permission_key='conversations.send' and role_id in (select id from app_workspace_roles where key='agent') returning role_id, scope`);
      expect(sends.length).toBeGreaterThan(0);
      try { await expect(inner(PEOPLE.agent, chat)).rejects.toThrow(/send in conversations/); } finally { for (const x of sends) await q(`insert into app_workspace_role_permissions(role_id,permission_key,scope) values($1,'conversations.send',$2)`, [x.role_id, x.scope]); }
    });
  });
});

it('the migration runs twice', async () => { await db.exec(readFileSync('supabase/migrations/20261228400000_wa_agent_repairs.sql', 'utf8')); });

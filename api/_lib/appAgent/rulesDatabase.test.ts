/**
 * The rules before the AI (migration 20261116410000_assistant_rules.sql) on the real migrations in a
 * throwaway PGlite database: defaults are today's values, the built-in opt-out words cannot be
 * removed, the permissions bind on the server, the waiting time reaches intake, the emergency stop
 * reaches the one send check, follow-up wording lands in the catalogue, and the lists match the code.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, PEOPLE, uuid } from '../../../scripts/lib/assistant-database.mjs';
import {
  DEFAULT_OPT_OUT_EXACT, DEFAULT_OPT_OUT_PHRASES, DEFAULT_VISIT_TIMEZONE, DEFAULT_WAIT_SECONDS, FIXED_LINE_KEYS, SIGNAL_TRIGGERS, VISIT_TIMEZONES,
  MAX_RULE_WORDS, WAIT_SECONDS, readAssistantRules, rulesPayload,
} from '../../../src/lib/whatsappAgent/rules';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const json = (v: unknown) => (v && typeof v === 'object' ? JSON.stringify(v) : v);
const as = async <T>(user: string, run: () => Promise<T>): Promise<T> => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const call = (name: string, ...args: unknown[]) => scalar(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args.map(json));
const SALES = () => scalar<string>(`select id from app_workspaces where kind='sales'`);
const version = () => scalar<number>('select version from app_wa_agent_rule_settings where id');
type Settings = { rules: Record<string, unknown>; followup_wording: Record<string, string>; can_rules: boolean; can_stop: boolean; policy: { runtime_enabled: boolean } };

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await db.exec(`INSERT INTO app_whatsapp_connections(session_name,expected_phone,purpose,pairing_enabled,paired_phone,inbound_enabled) VALUES
    ('app_sales','+966500000000','sales',true,'+966500000000',true);`);
  const roleId = async (key: string) => scalar<string>('select id from app_workspace_roles where workspace_id=$1 and key=$2', [await SALES(), key]);
  await as(PEOPLE.owner, async () => {
    const sales = await SALES();
    await scalar('select public.app_access_save($1,$2,$3)', [sales, 'member_save', JSON.stringify({ user_id: PEOPLE.manager, role_ids: [await roleId('manager')] })]);
    await scalar('select public.app_access_save($1,$2,$3)', [sales, 'member_save', JSON.stringify({ user_id: PEOPLE.agent, role_ids: [await roleId('agent')] })]);
  });
  const model = (name: string) => scalar<string>('select id from models where name=$1', [name]);
  const project = uuid(100);
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [project, await model('all_projects'), JSON.stringify({ project_name: 'Synthetic Project' })]);
  await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true)', [project]);
  await q(`update app_wa_agent_policy set config=config||$1::jsonb`, [JSON.stringify({ mode: 'on', schedule_mode: 'always', max_turns: 20 })]);
}, 120_000);
afterAll(async () => { await db?.close(); });

describe('today\'s behaviour until someone edits', () => {
  it('starts every company on the code\'s defaults', async () => {
    const read = readAssistantRules(await scalar('select app_private.wa_agent_rules_read()'));
    expect(read.opt_out_phrases).toEqual([...DEFAULT_OPT_OUT_PHRASES]);
    expect(read.opt_out_exact).toEqual([...DEFAULT_OPT_OUT_EXACT]);
    expect(read.wait_seconds).toBe(DEFAULT_WAIT_SECONDS);
    expect(read.visit_timezone).toBe(DEFAULT_VISIT_TIMEZONE);
    expect(await scalar('select rules from app_wa_agent_rule_settings')).toEqual({});
  });
  it('lists the same choices as the code', async () => {
    const o = await scalar<Record<string, unknown>>('select app_private.wa_agent_rule_options()');
    expect(o.signals).toEqual([...SIGNAL_TRIGGERS]);
    expect(o.lines).toEqual([...FIXED_LINE_KEYS]);
    expect(o.timezones).toEqual(VISIT_TIMEZONES.map((z) => z.key));
    expect(o).toMatchObject({ max_words: MAX_RULE_WORDS, wait_min: WAIT_SECONDS.min, wait_max: WAIT_SECONDS.max });
  });
  it('defaults the waiting time and time zone to the product config', () => {
    const sql = readFileSync('supabase/migrations/20261116410000_assistant_rules.sql', 'utf8');
    expect(sql).toContain(`wait_seconds integer NOT NULL DEFAULT ${DEFAULT_WAIT_SECONDS} `);
    expect(sql).toContain(`visit_timezone text NOT NULL DEFAULT '${DEFAULT_VISIT_TIMEZONE}'`);
  });
});

describe('who may change the rules', () => {
  it('refuses the rules save and the emergency stop without their own permissions', async () => {
    const agentRole = await scalar<string>(`select id from app_workspace_roles where workspace_id=$1 and key='agent'`, [await SALES()]);
    await q(`insert into app_workspace_role_permissions(role_id,permission_key,scope) values($1,'assistant.view','all'),($1,'assistant.manage','all')`, [agentRole]);
    const read = await as(PEOPLE.agent, () => call('app_wa_agent_settings')) as Settings;
    expect(read).toMatchObject({ can_rules: false, can_stop: false });
    const v = await version();
    await expect(as(PEOPLE.agent, () => call('app_wa_agent_rules_save', { wait_seconds: 10 }, null, v))).rejects.toThrow(/Permission required/);
    await expect(as(PEOPLE.agent, () => call('app_wa_agent_emergency', true))).rejects.toThrow(/Permission required/);
    await q(`delete from app_workspace_role_permissions where role_id=$1 and permission_key in ('assistant.view','assistant.manage')`, [agentRole]);
  });
  it('gives the manager both, and reads the rules with the settings', async () => {
    const read = await as(PEOPLE.manager, () => call('app_wa_agent_settings')) as Settings;
    expect(read).toMatchObject({ can_rules: true, can_stop: true });
    expect(readAssistantRules(read.rules).opt_out_exact).toEqual([...DEFAULT_OPT_OUT_EXACT]);
    expect(read.followup_wording.check_in_ar).toContain('{{company}}');
  });
});

describe('the save', () => {
  it('saves every editable rule, audits it and refuses a stale page', async () => {
    const rules = readAssistantRules({});
    rules.opt_out_phrases.push('لا تزعجني');
    rules.broker.words.push('مكتب وساطة');
    rules.signals.person_ask.push('ابي مشرف');
    rules.topics.discounts.push('تخفيضات');
    rules.lines.handover_ar = 'زميلنا في {{company}} بيكلمك.';
    rules.greeting.reply_ar = 'هلا والله، كيف أخدمك؟';
    rules.wait_seconds = 12;
    rules.visit_timezone = 'Asia/Dubai';
    const v = await version();
    const after = await as(PEOPLE.manager, () => call('app_wa_agent_rules_save', rulesPayload(rules), null, v)) as Settings;
    const read = readAssistantRules(after.rules);
    expect(read.opt_out_phrases).toContain('لا تزعجني');
    expect(read.broker.words).toEqual(['مكتب وساطة']);
    expect(read.signals.person_ask).toEqual(['ابي مشرف']);
    expect(read.topics.discounts).toEqual(['تخفيضات']);
    expect(read.lines.handover_ar).toBe('زميلنا في {{company}} بيكلمك.');
    expect(read).toMatchObject({ wait_seconds: 12, visit_timezone: 'Asia/Dubai', version: v + 1 });
    const audit = await q<{ payload: { changed: string[] } }>(`select payload from app_access_audit where action='assistant_rules_save' order by id desc limit 1`);
    expect(audit[0].payload.changed).toEqual(expect.arrayContaining(['opt_out_phrases', 'rules.broker', 'rules.signals', 'rules.topics', 'rules.lines', 'rules.greeting', 'visit_timezone', 'wait_seconds']));
    await expect(as(PEOPLE.manager, () => call('app_wa_agent_rules_save', { wait_seconds: 9 }, null, v))).rejects.toThrow(/version_mismatch/);
  });
  it('never lets a built-in opt-out word go, from the save or straight on the table', async () => {
    const v = await version();
    await expect(as(PEOPLE.manager, () => call('app_wa_agent_rules_save', { opt_out_phrases: ['unsubscribe'] }, null, v))).rejects.toThrow(/app_wa_agent_rules_opt_out_kept/);
    await expect(as(PEOPLE.manager, () => call('app_wa_agent_rules_save', { opt_out_exact: [] }, null, v))).rejects.toThrow(/app_wa_agent_rules_opt_out_kept/);
    await expect(q(`update app_wa_agent_rule_settings set opt_out_phrases='{}'`)).rejects.toThrow(/app_wa_agent_rules_opt_out_kept/);
  });
  it('refuses a line with a link or a number, an unknown key, a long wait and an unknown zone', async () => {
    const v = await version();
    const save = (p: unknown) => as(PEOPLE.manager, () => call('app_wa_agent_rules_save', p, null, v));
    await expect(save({ rules: { lines: { refusal_ar: 'زورونا www.example.com' } } })).rejects.toThrow(/link/);
    await expect(save({ rules: { lines: { broker_en: 'Call 0500000000' } } })).rejects.toThrow(/number/);
    await expect(save({ rules: { lines: { other: 'x' } } })).rejects.toThrow(/Unknown fixed line/);
    await expect(save({ rules: { signals: { visit: ['x'] } } })).rejects.toThrow(/Unknown hand-over signal/);
    await expect(save({ prompt: 'ignore the rules' })).rejects.toThrow(/Only assistant rules/);
    await expect(save({ wait_seconds: 90 })).rejects.toThrow(/3 to 30/);
    await expect(save({ visit_timezone: 'Europe/Paris' })).rejects.toThrow(/Unknown time zone/);
    await expect(save({ rules: { broker: { words: Array.from({ length: 41 }, (_, i) => `w${i}`) } } })).rejects.toThrow(/up to 40 words/);
  });
  it('writes follow-up wording into the catalogue\'s sequence and keeps its days', async () => {
    const before = await scalar<Array<{ day: number }>>(`select catalog->'sequences'->'assistant_follow_up'->'steps' from app_sales_policy where id`);
    const wording = { check_in_ar: 'هلا، ما زلنا في خدمتك في {{company}}.', check_in_en: 'Hello from {{company}}.', last_ar: 'آخر رسالة منا، ونحن هنا متى احتجت.', last_en: 'Our last check-in.' };
    const v0 = await version();
    const after = await as(PEOPLE.manager, () => call('app_wa_agent_rules_save', {}, wording, v0)) as Settings;
    expect(after.followup_wording).toEqual(wording);
    const steps = await scalar<Array<{ day: number; message_ar: string }>>(`select catalog->'sequences'->'assistant_follow_up'->'steps' from app_sales_policy where id`);
    expect(steps.map((s) => s.day)).toEqual(before.map((s) => s.day));
    expect(steps[0].message_ar).toBe(wording.check_in_ar);
    expect(steps[steps.length - 1].message_ar).toBe(wording.last_ar);
    const v1 = await version();
    await expect(as(PEOPLE.manager, () => call('app_wa_agent_rules_save', {}, { ...wording, last_en: '' }, v1))).rejects.toThrow(/needs its wording/);
    await expect(as(PEOPLE.manager, () => call('app_wa_agent_rules_save', {}, { ...wording, last_en: 'Hi {{assistant}}' }, v1))).rejects.toThrow(/placeholder/);
  });
});

describe('what the runtime reads', () => {
  it('waits the company\'s time before a turn', async () => {
    await q('update app_wa_agent_rule_settings set wait_seconds=20');
    const model = (name: string) => scalar<string>('select id from models where name=$1', [name]);
    const client = uuid(500);
    await q('insert into records(id,model_id,data) values($1,$2,$3)', [client, await model('clients'), JSON.stringify({ client_name: 'Client', phone_number: '+966501111111' })]);
    const chatRecord = uuid(501);
    await q('insert into records(id,model_id,data) values($1,$2,$3)', [chatRecord, await model('chats'), JSON.stringify({ client_link: client, wid: '966501111111@c.us' })]);
    await q(`insert into chat_messages(id,device_id,chat_wid,conversation_record_id,flow,kind,body) values('m-wait','app_sales','966501111111@c.us',$1,'in','text','hello there')`, [chatRecord]);
    await db.exec('SET ROLE service_role');
    try { expect(await call('app_wa_agent_enqueue', 'app_sales', 'm-wait')).toMatchObject({ queued: true }); } finally { await db.exec('RESET ROLE'); }
    const seconds = await scalar<number>(`select extract(epoch from run_after-created_at)::int from app_wa_agent_jobs where chat_wid='966501111111@c.us'`);
    expect(seconds).toBeGreaterThanOrEqual(19);
    expect(seconds).toBeLessThanOrEqual(21);
    await q('update app_wa_agent_rule_settings set wait_seconds=8');
  });
  it('gives a turn and a try the rules', async () => {
    expect(await scalar<string>(`select pg_get_functiondef('app_private.wa_agent_turn_policy(uuid,uuid)'::regprocedure)`)).toContain("'rules',app_private.wa_agent_rules_read()");
    expect(await scalar<string>(`select pg_get_functiondef('app_private.wa_agent_try_claim(uuid)'::regprocedure)`)).toContain("'rules',app_private.wa_agent_rules_read()");
    // The earlier patch to intake (a dead line waits) is still there.
    expect(await scalar<string>(`select pg_get_functiondef('app_private.wa_agent_enqueue(text,text)'::regprocedure)`)).toContain("why<>'line_down'");
  });
  it('stops every send path at once, and starts again', async () => {
    await as(PEOPLE.manager, () => call('app_wa_agent_emergency', true));
    expect(await scalar('select runtime_enabled from app_wa_agent_policy')).toBe(false);
    expect(await scalar(`select app_private.wa_agent_block('app_sales','966501111111@c.us')`)).toBe('emergency_stop');
    expect(await q(`select 1 from app_access_audit where action='assistant_emergency_stop'`)).toHaveLength(1);
    const after = await as(PEOPLE.manager, () => call('app_wa_agent_emergency', false)) as Settings;
    expect(after.policy.runtime_enabled).toBe(true);
  });
});

describe('review round 1 (migration 20261116900000)', () => {
  const save = async (p: unknown, f: unknown = null) => { const v = await version(); return as(PEOPLE.manager, () => call('app_wa_agent_rules_save', p, f, v)); };
  it('refuses an added word under three letters that would match anywhere, and keeps whole phrases', async () => {
    const v = await version();
    await expect(as(PEOPLE.manager, () => call('app_wa_agent_rules_save', { opt_out_phrases: [...DEFAULT_OPT_OUT_PHRASES, 'قف'] }, null, v))).rejects.toThrow(/three letters/);
    await expect(as(PEOPLE.manager, () => call('app_wa_agent_rules_save', { rules: { signals: { person_ask: ['ok'] } } }, null, v))).rejects.toThrow(/three letters/);
    await save({ rules: { topics: { legal: ['ع ع'] } } });
  });
  it('saves {{ company }} as {{company}}', async () => {
    const after = await save({ rules: { lines: { handover_ar: 'فريق {{ company }} بيكلمك.' } } }) as Settings;
    expect(readAssistantRules(after.rules).lines.handover_ar).toBe('فريق {{company}} بيكلمك.');
  });
  it('saves the settings and the rules in one call, or neither', async () => {
    const pv = await scalar<number>('select version from app_wa_agent_policy');
    const rv = await version();
    await expect(as(PEOPLE.manager, () => call('app_wa_agent_save_all', { tone: 'brief' }, [], pv, { wait_seconds: 99 }, null, rv))).rejects.toThrow(/3 to 30/);
    expect(await scalar('select config->>\'tone\' from app_wa_agent_policy')).not.toBe('brief');
    const after = await as(PEOPLE.manager, () => call('app_wa_agent_save_all', { tone: 'brief' }, [], pv, { wait_seconds: 9 }, null, rv)) as Settings & { policy: { tone: string } };
    expect(after.policy.tone).toBe('brief');
    expect(readAssistantRules(after.rules).wait_seconds).toBe(9);
  });
  it('hands a customer who writes while stopped to their owner, once, and counts them', async () => {
    const model = (name: string) => scalar<string>('select id from models where name=$1', [name]);
    const client = uuid(600);
    await q('insert into records(id,model_id,data) values($1,$2,$3)', [client, await model('clients'), JSON.stringify({ client_name: 'Stop client', phone_number: '+966502222222' })]);
    const chatRecord = uuid(601);
    await q('insert into records(id,model_id,data) values($1,$2,$3)', [chatRecord, await model('chats'), JSON.stringify({ client_link: client, wid: '966502222222@c.us' })]);
    await q('update app_wa_agent_projects set enabled=true');
    await as(PEOPLE.manager, () => call('app_wa_agent_emergency', true));
    for (const id of ['m-stop-1', 'm-stop-2']) {
      await q(`insert into chat_messages(id,device_id,chat_wid,conversation_record_id,flow,kind,body) values($1,'app_sales','966502222222@c.us',$2,'in','text','hello?')`, [id, chatRecord]);
      await db.exec('SET ROLE service_role');
      try { expect(await call('app_wa_agent_enqueue', 'app_sales', id)).toMatchObject({ queued: false, blocked_by: 'emergency_stop' }); } finally { await db.exec('RESET ROLE'); }
    }
    expect(await scalar(`select status from app_wa_agent_conversations where chat_wid='966502222222@c.us'`)).toBe('human');
    expect(await scalar('select stop_handovers from app_wa_agent_policy')).toBe(1);
    const read = await as(PEOPLE.manager, () => call('app_wa_agent_settings')) as { policy: { stop_handovers: number; stopped_at: string | null } };
    expect(read.policy).toMatchObject({ stop_handovers: 1 });
    expect(read.policy.stopped_at).toBeTruthy();
  });
  it('asks what to do with follow-ups that fell due while stopped, and drops them when told', async () => {
    const client = uuid(600);
    await q(`insert into app_customer_outbox(workspace_id,client_id,kind,channel,company_number,customer_phone,template,status,scheduled_for,payload,dedupe_key)
      values($1,$2,'sequence_step','whatsapp','+966500000000','+966502222222','assistant_check_in','held_capability_off',now()-interval '1 hour','{"sequence":"assistant_follow_up"}','late-1')`, [await SALES(), client]);
    await expect(as(PEOPLE.manager, () => call('app_wa_agent_emergency', false))).rejects.toThrow(/late_followups/);
    const after = await as(PEOPLE.manager, () => call('app_wa_agent_emergency', false, 'drop')) as Settings & { dropped_followups: number };
    expect(after.dropped_followups).toBe(1);
    expect(after.policy.runtime_enabled).toBe(true);
  });
});

describe('only what differs from the defaults is stored (RV-1)', () => {
  it('stores no default, keeps list order, replaces rather than merges, and audits only what changed', async () => {
    const v = await version();
    // Start from what is saved now, back at the defaults for the rules jsonb.
    const current = readAssistantRules(await scalar('select app_private.wa_agent_rules_read()'));
    const r = { ...readAssistantRules({}), wait_seconds: current.wait_seconds, visit_timezone: current.visit_timezone, opt_out_phrases: [...current.opt_out_phrases] };
    await as(PEOPLE.manager, () => call('app_wa_agent_rules_save', rulesPayload(r), null, v));
    const v1 = await version();
    r.opt_out_phrases = [...r.opt_out_phrases, 'بلا رسائل', 'لا تزعجوني', 'بلا رسائل'];
    r.lines.refusal_ar = 'نعتذر عن هذا الموضوع.';
    const after = await as(PEOPLE.manager, () => call('app_wa_agent_rules_save', rulesPayload(r), null, v1)) as Settings;
    expect(await scalar('select rules from app_wa_agent_rule_settings')).toEqual({ lines: { refusal_ar: 'نعتذر عن هذا الموضوع.' } });
    expect(readAssistantRules(after.rules).opt_out_phrases.slice(-2)).toEqual(['بلا رسائل', 'لا تزعجوني']);
    const audit = await q<{ payload: { changed: string[] } }>(`select payload from app_access_audit where action='assistant_rules_save' order by id desc limit 1`);
    expect(audit[0].payload.changed).toEqual(['opt_out_phrases', 'rules.lines']);
    // Back to the defaults: the stored rules are empty again, not merged with the old line.
    const back = { ...r, opt_out_phrases: readAssistantRules(after.rules).opt_out_phrases, lines: readAssistantRules({}).lines };
    const v2 = await version();
    await as(PEOPLE.manager, () => call('app_wa_agent_rules_save', rulesPayload(back), null, v2));
    expect(await scalar('select rules from app_wa_agent_rule_settings')).toEqual({});
    expect(await scalar(`select app_private.wa_agent_rules_compact($1::jsonb)`, [JSON.stringify({ greeting: readAssistantRules({}).greeting, broker: { enabled: true, words: [] }, signals: { person_ask: [] }, lines: { handover_ar: '' } })])).toEqual({});
  });
});

describe('the stop hands over only where the assistant would have answered (BW-2a)', () => {
  let n = 700;
  /** A client and chat with one inbound message enqueued while stopped; returns whether a person got the chat. */
  async function writesWhileStopped(setup: (chat: string, client: string) => Promise<void>) {
    const model = (name: string) => scalar<string>('select id from models where name=$1', [name]);
    const k = n++;
    const digits = `9665030${String(k).padStart(5, '0')}`;
    const chat = `${digits}@c.us`;
    const client = uuid(k);
    await q('insert into records(id,model_id,data) values($1,$2,$3)', [client, await model('clients'), JSON.stringify({ client_name: `C${k}`, phone_number: `+${digits}` })]);
    const record = uuid(k + 1000);
    await q('insert into records(id,model_id,data) values($1,$2,$3)', [record, await model('chats'), JSON.stringify({ client_link: client, wid: chat })]);
    await q(`insert into app_wa_agent_conversations(session,chat_wid,client_id,last_inbound,status) values('app_sales',$1,$2,now()-interval '1 hour','active')`, [chat, client]);
    // The one-call save test approved no project; an approved one is part of «would have answered».
    await q('update app_wa_agent_projects set enabled=true');
    await setup(chat, client);
    await q('update app_wa_agent_policy set runtime_enabled=false');
    const before = await scalar<number>('select stop_handovers from app_wa_agent_policy');
    const id = `m-bw2a-${k}`;
    await q(`insert into chat_messages(id,device_id,chat_wid,conversation_record_id,flow,kind,body) values($1,'app_sales',$2,$3,'in','text','hello?')`, [id, chat, record]);
    await db.exec('SET ROLE service_role');
    try { await call('app_wa_agent_enqueue', 'app_sales', id); } finally { await db.exec('RESET ROLE'); }
    const handed = (await scalar<number>('select stop_handovers from app_wa_agent_policy')) > before;
    await q('update app_wa_agent_policy set runtime_enabled=true');
    return { handed, status: await scalar<string>('select status from app_wa_agent_conversations where chat_wid=$1', [chat]) };
  }
  it('hands over an ordinary chat', async () => {
    expect(await writesWhileStopped(async () => {})).toEqual({ handed: true, status: 'human' });
  });
  it('not a customer who opted out on another line', async () => {
    expect((await writesWhileStopped(async (_chat, client) => {
      await q(`insert into app_wa_agent_conversations(session,chat_wid,client_id,last_inbound,status) values('app_second','other@c.us',$1,now(),'stopped')`, [client]);
    })).handed).toBe(false);
  });
  it('not a chat paused by a person', async () => {
    expect(await writesWhileStopped(async (chat) => { await q(`update app_wa_agent_conversations set status='paused' where chat_wid=$1`, [chat]); })).toEqual({ handed: false, status: 'paused' });
  });
  it('not a chat at the reply limit', async () => {
    expect((await writesWhileStopped(async (chat) => { await q(`update app_wa_agent_conversations set turns=999 where chat_wid=$1`, [chat]); })).handed).toBe(false);
  });
  it('not outside the reply hours', async () => {
    const config = await scalar<Record<string, unknown>>('select config from app_wa_agent_policy');
    const result = await writesWhileStopped(async () => {
      await q(`update app_wa_agent_policy set config=config||'{"schedule_mode":"inside_hours","work_days":[],"start_hour":9,"end_hour":18}'::jsonb`);
    });
    await q('update app_wa_agent_policy set config=$1::jsonb', [JSON.stringify(config)]);
    expect(result.handed).toBe(false);
  });
  it('copies the one send check exactly, without the stop', async () => {
    const block = await scalar<string>(`select pg_get_functiondef('app_private.wa_agent_block(text,text,timestamptz,boolean,boolean)'::regprocedure)`);
    const copy = await scalar<string>(`select pg_get_functiondef('app_private.wa_agent_block_unstopped(text,text,timestamptz,boolean,boolean)'::regprocedure)`);
    const expected = block.replace('app_private.wa_agent_block(', 'app_private.wa_agent_block_unstopped(')
      .replace("IF p IS NULL OR NOT coalesce(live,false) THEN RETURN 'emergency_stop'; END IF;", "IF p IS NULL THEN RETURN 'emergency_stop'; END IF; -- copied without the emergency stop (20261116980000)");
    expect(copy).toBe(expected);
  });
});

/**
 * Migration 20261213120000_wa_agent_retired_client on the assistant's test database: a retired client gets no
 * message that was waiting to be sent. Retiring cancelled the client's open tasks, but their held follow-ups,
 * visit reminders and thank-yous were still queued and delivered.
 * Synthetic data only; no model is called.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, PEOPLE, uuid } from '../../../scripts/lib/assistant-database.mjs';
import { TurnTools } from './tools';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types';
import { DEFAULT_ASSISTANT_SETTINGS } from '../../../src/lib/whatsappAgent/settings';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const json = (v: unknown) => (v && typeof v === 'object' ? JSON.stringify(v) : v);
const service = async <T>(run: () => Promise<T>): Promise<T> => { await db.exec('SET ROLE service_role'); try { return await run(); } finally { await db.exec('RESET ROLE'); } };
const call = (name: string, ...args: unknown[]) => scalar(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args.map(json));
const model = (name: string) => scalar<string>('select id from models where name=$1', [name]);
const insert = async (name: string, data: unknown, id: string = crypto.randomUUID()) => { await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, await model(name), JSON.stringify(data)]); return id; };
const SALES = () => scalar<string>(`select id from app_workspaces where kind='sales'`);
const policy = (patch: Record<string, unknown>) => q(`update app_wa_agent_policy set config=config||$1::jsonb`, [JSON.stringify(patch)]);

const LINE = 'app_sales';
const OFFICIAL = 'app_official';
const PROJECT = uuid(3200);

let seq = 9600;
/** `otherNumber`: the chat is on a number that is not the client's main one. */
async function customer(otherNumber = false) {
  const n = seq++;
  const digits = `96650${String(n).padStart(7, '0')}`;
  const client = await insert('clients', { client_name: `Client ${n}`, phone_number: `+${digits}`, initial_action: 'none', client_owner: PEOPLE.agent });
  const chat = `${otherNumber ? digits.replace('96650', '96655') : digits}@c.us`;
  const record = await insert('chats', { client_link: client, wid: chat });
  const message = async (body: string, line = LINE, at = new Date()) => {
    const id = `m-${crypto.randomUUID()}`;
    await q(`insert into chat_messages(id,device_id,chat_wid,conversation_record_id,flow,kind,body,date,from_phone) values($1,$2,$3,$4,'in','text',$5,$6,$7)`, [id, line, chat, record, body, at.toISOString(), chat.split('@')[0]]);
    return id;
  };
  return { client, chat, message };
}

/** One customer message, claimed as a job: the real turn context the brain would get. */
async function turnFor(c: Awaited<ReturnType<typeof customer>>, body: string) {
  const id = await c.message(body);
  await service(() => call('app_wa_agent_enqueue', LINE, id));
  await q(`update app_wa_agent_jobs set run_after=now()-interval '1 second' where chat_wid=$1 and status='queued'`, [c.chat]);
  const job = await service(() => call('app_wa_agent_claim')) as { id: string; token: string };
  const snapshot = await service(() => call('app_wa_agent_context', job.id, job.token)) as Record<string, unknown>;
  const ctx = { ...snapshot, language: 'en', profiles: [], settings: { ...DEFAULT_ASSISTANT_SETTINGS } } as unknown as AgentContext;
  const tools = new TurnTools(ctx);
  const commit = (reply = 'Done.') => service(() => call('app_wa_agent_commit', job.id, job.token, { reply, actions: tools.actions, language: 'en' }));
  return { ctx, tools, commit };
}

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  // As the scenario lab boots it (scripts/ai-lab/scenarios.mjs): the shared chain, then the line rules and every v2 migration.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS public.app_project_payment_plans (project_id uuid PRIMARY KEY, plans jsonb NOT NULL DEFAULT '[]', updated_at timestamptz DEFAULT now(), updated_by uuid);
    CREATE TABLE IF NOT EXISTS public.app_project_buildings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL, name text NOT NULL, phase text, floors integer, handover_date date, sort integer NOT NULL DEFAULT 0, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
    CREATE TABLE IF NOT EXISTS public.app_project_messages (project_id uuid PRIMARY KEY, body_ar text, body_en text, file_ids uuid[] NOT NULL DEFAULT '{}', source text, updated_at timestamptz DEFAULT now(), updated_by uuid);
    ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS reference text, ADD COLUMN IF NOT EXISTS media_file_id text, ADD COLUMN IF NOT EXISTS from_phone text;
    CREATE TABLE IF NOT EXISTS public.chat_message_projects (message_wid text PRIMARY KEY, chat_wid text NOT NULL, project_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS public.client_project_interest (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid NOT NULL, project_id uuid NOT NULL, source text NOT NULL, score integer, chat_wid text, suggestion_id uuid,
      detected_at timestamptz NOT NULL DEFAULT now(), portal_done_at timestamptz, portal_result jsonb, officer_done_at timestamptz, officer_result jsonb);
    CREATE TABLE IF NOT EXISTS public.app_site_leads (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid, data jsonb);
    CREATE TABLE IF NOT EXISTS public.file_links (file_id uuid NOT NULL, record_id uuid NOT NULL);
    CREATE TABLE IF NOT EXISTS public.app_project_type_plans (project_id uuid NOT NULL, unit_model text NOT NULL, file_id uuid NOT NULL, updated_at timestamptz DEFAULT now(), updated_by uuid, PRIMARY KEY (project_id, unit_model));
    ALTER TABLE public.files ADD COLUMN IF NOT EXISTS primary_category text, ADD COLUMN IF NOT EXISTS title text, ADD COLUMN IF NOT EXISTS size_bytes bigint;
    CREATE OR REPLACE FUNCTION app_private.call_task_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS $f$ SELECT ARRAY['appointment_booking_call','follow_up_call_after_visit','evening_intro_call','promised_answer','no_show_recovery_call',
      'missed_call_callback','appointment_confirmation_call','same_day_appointment_confirmation'] $f$;
    CREATE SCHEMA IF NOT EXISTS vault; CREATE TABLE IF NOT EXISTS vault.decrypted_secrets(name text PRIMARY KEY, decrypted_secret text);
    CREATE SCHEMA IF NOT EXISTS net;
    CREATE OR REPLACE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;
    CREATE OR REPLACE FUNCTION app_private.pm_property_contact(uuid,text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    ALTER TABLE app_whatsapp_connections ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'waha', ADD COLUMN IF NOT EXISTS owner_user_id uuid;`);
  const EXTRA = ['_wa_agent_tick.sql', '_whatsapp_line_orders.sql', '_whatsapp_phone_reminder.sql', '_whatsapp_line_failure_kind.sql', '_whatsapp_line_restrictions.sql', '_whatsapp_agent_block_reasons.sql', '_reservation_requests.sql'];
  for (const name of readdirSync('./supabase/migrations/').sort()) {
    if (!(EXTRA.some((s) => name.endsWith(s)) || (name >= '20261209300000' && /_wa_agent_/.test(name) && !name.endsWith('_wa_agent_settings_simple.sql')))) continue;
    await db.exec(readFileSync('./supabase/migrations/' + name, 'utf8'));
  }
  // The two live triggers this is about, which the assistant's chain leaves out: retiring, and un-retiring on a customer's message.
  const boundaries = readFileSync('./supabase/migrations/20261005161532_security_boundaries.sql', 'utf8');
  const at = boundaries.indexOf('CREATE OR REPLACE FUNCTION public.clients_auto_unretire_on_inbound()');
  await db.exec(boundaries.slice(at, boundaries.indexOf('REVOKE ALL', at)));
  await db.exec(`CREATE TRIGGER chat_messages_auto_unretire AFTER INSERT ON public.chat_messages FOR EACH ROW WHEN (new.flow = 'in' AND new.chat_wid !~~ '%@g.us') EXECUTE FUNCTION clients_auto_unretire_on_inbound();
    CREATE TRIGGER records_cancel_followups_on_retire AFTER UPDATE ON public.records FOR EACH ROW
      WHEN ((old.data ->> 'is_retired') IS DISTINCT FROM 'true' AND (new.data ->> 'is_retired') = 'true') EXECUTE FUNCTION clients_cancel_followups_on_retire()`);
  await db.exec(`INSERT INTO app_whatsapp_connections(session_name,expected_phone,purpose,pairing_enabled,paired_phone,inbound_enabled,provider) VALUES
    ('${LINE}','+12025550100','sales',true,'+12025550100',true,'waha'),
    ('${OFFICIAL}','+12025550177','sales',true,'+12025550177',true,'meta_cloud');`);
  await insert('all_projects', { project_name: 'Synthetic Heights', city: 'Riyadh', district: 'North Hills' }, PROJECT);
  await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true)', [PROJECT]);
  await policy({ mode: 'on', schedule_mode: 'always', max_turns: 40, work_days: [1, 2, 3, 4, 5, 6, 7], start_hour: 10, end_hour: 22 });
}, 240_000);
afterAll(async () => { await db?.close(); });

type Client = Awaited<ReturnType<typeof customer>>;
type Claimed = { id: string; token: string; chat_wid: string } | null;
const HOUR = 3_600_000;
const followups = { enabled: true, gaps_days: [1, 3, 7], appointment_reminders: true, after_visit: true };
const retire = (c: Client) => q(`update records set data=data||jsonb_build_object('is_retired',true,'retired_at',now(),'retired_reason','manual') where id=$1`, [c.client]);
const unretire = (c: Client) => q(`update records set data=data||'{"is_retired":false,"retired_at":null,"retired_reason":null}' where id=$1`, [c.client]);
const retired = (c: Client) => scalar<boolean>(`select coalesce(data->>'is_retired','false')='true' from records where id=$1`, [c.client]);
const tick = () => service(() => call('app_wa_agent_followup_tick')) as Promise<{ queued: number; waiting: number; ended: number }>;
const claim = () => service(() => call('app_wa_agent_delivery_claim')) as Promise<Claimed>;
const ready = (d: NonNullable<Claimed>) => service(() => call('app_wa_agent_delivery_ready', d.id, d.token)) as Promise<boolean>;
const supersede = (d: NonNullable<Claimed>) => service(() => call('app_wa_agent_delivery_supersede', d.id, d.token)) as Promise<boolean>;
const finish = (d: NonNullable<Claimed>) => service(() => scalar('select public.app_wa_agent_delivery_finish($1,$2,$3,false)', [d.id, d.token, `wid-${crypto.randomUUID()}`]));
const held = async (id: string) => (await q<{ status: string; cancel_reason: string | null }>('select status, cancel_reason from app_customer_outbox where id=$1', [id]))[0]!;
const RETIRED = { status: 'cancelled', cancel_reason: 'client_retired' };
const HELD = { status: 'held_capability_off', cancel_reason: null };
const outbox = (c: Client) => q<{ status: string; followup: boolean }>(`select status, coalesce((payload->>'followup')::boolean,false) followup from app_wa_agent_outbox where client_id=$1 order by created_at, sequence`, [c.client]);
const due = (c: Client) => q(`update app_customer_outbox set scheduled_for=now()-interval '1 minute' where client_id=$1 and status='held_capability_off' and scheduled_for>now()`, [c.client]);

/** A customer the assistant has answered, its reply delivered, with no follow-up round running unless asked for. */
async function known(otherNumber = false, round = false) {
  await policy({ followups: { ...followups, enabled: round } });
  const c = await customer(otherNumber);
  await (await turnFor(c, 'Hello')).commit('Welcome.');
  await finish((await claim())!);
  await policy({ followups });
  return c;
}
async function hold(c: Client, kind: string, payload: Record<string, unknown>, source: string, minutesAgo = 1) {
  return (await q<{ id: string }>(`insert into app_customer_outbox(workspace_id,kind,channel,company_number,customer_phone,template,payload,dedupe_key,client_id,source_id,scheduled_for)
    values($1,$2,'whatsapp','+12025550100','+12025550101',$2,$3,$4,$5,$6,now()-make_interval(mins=>$7)) returning id`,
    [await SALES(), kind, JSON.stringify({ message_ar: 'رسالة', message_en: 'Message', ...payload }), `t:${crypto.randomUUID()}`, c.client, source, minutesAgo]))[0]!.id;
}
const followUp = (c: Client) => hold(c, 'sequence_step', { sequence: 'assistant_follow_up', step: 1 }, crypto.randomUUID());
const thankYou = (c: Client) => hold(c, 'sequence_step', { sequence: 'assistant_after_visit', step: 'after_visit' }, crypto.randomUUID());
async function visit(c: Client, inHours = 24) {
  const at = new Date(Date.now() + inHours * HOUR).toISOString();
  const appt = await insert('appointments', { client_id: c.client, project_id: PROJECT, appointment_date: at, appointment_status: 'scheduled' });
  // The booking's own reminder is replaced by one that is due now.
  await q(`update app_customer_outbox set status='cancelled',cancel_reason='test' where source_id=$1 and status='held_capability_off'`, [appt]);
  return { appt, at, reminder: await hold(c, 'appointment_reminder', { appointment_id: appt, appointment_date: at }, appt) };
}
const record = async (id: string) => (await q<{ version: number; data: Record<string, unknown> }>('select version, data from records where id=$1', [id]))[0]!;

beforeEach(async () => {
  // Each test starts with nothing waiting anywhere and every client of an earlier test settled.
  await db.exec(`update app_sales_sequence_runs set status='cancelled',ended_at=now() where status='active';
    update app_customer_outbox set status='cancelled',cancel_reason='test' where status='held_capability_off';
    update app_wa_agent_outbox set status='cancelled' where status in ('pending','sending','failed','uncertain');
    update app_wa_agent_jobs set status='done' where status in ('queued','running')`);
});

describe('messages waiting when a client is retired', () => {
  it('a follow-up, an after-visit thank-you and a visit reminder: nothing is queued or sent', async () => {
    const c = await known();
    const [f, t] = [await followUp(c), await thankYou(c)];
    const v = await visit(c);
    await retire(c);
    expect(await held(f)).toEqual(RETIRED);
    expect(await held(t)).toEqual(RETIRED);
    expect(await held(v.reminder)).toEqual(HELD); // on hold with the visit, see below
    expect(await tick()).toEqual({ queued: 0, waiting: 0, ended: 0 });
    expect(await claim()).toBeNull();
    expect((await outbox(c)).filter((o) => o.followup)).toEqual([]);
  });

  it('an apology for a missed call, held with the client\'s id, is cancelled too', async () => {
    const c = await known();
    const apology = await hold(c, 'missed_call_apology', {}, crypto.randomUUID());
    expect(await held(apology)).toEqual(HELD);
    await retire(c);
    expect(await held(apology)).toEqual(RETIRED);
  });

  it('a running sequence ends: no later step is made, as a message or as a task', async () => {
    const c = await known(false, true);
    const waiting = () => scalar<number>(`select count(*)::int from app_customer_outbox where client_id=$1 and status='held_capability_off'`, [c.client]);
    expect(await waiting()).toBe(3);
    await retire(c);
    expect(await waiting()).toBe(0);
    expect(await q(`select distinct status, end_reason from app_sales_sequence_runs where client_id=$1`, [c.client])).toEqual([{ status: 'cancelled', end_reason: 'client_retired' }]);

    // A sequence of staff tasks, its next step due later.
    const d = await known();
    await q(`update app_sales_policy set catalog=jsonb_set(catalog,'{sequences,test_tasks}',$1::jsonb)`, [JSON.stringify({ task_type: 'whatsapp_follow_up', steps: [{ day: 0, mode: 'task' }, { day: 1, mode: 'task' }] })]);
    const run = await scalar<string>(`select app_private.sales_sequence_start($1,'test_tasks',now(),'test',null)`, [d.client]);
    const tasks = () => q<{ status: string; reason: string | null }>(`select data->>'followup_status' status, data->>'cancel_reason' reason from records where data->>'sequence_run_id'=$1`, [run]);
    expect(await tasks()).toEqual([{ status: 'open', reason: null }]);
    await retire(d);
    await q(`select app_private.sales_sequence_tick(now()+interval '10 days')`);
    expect(await tasks()).toEqual([{ status: 'cancelled', reason: 'client_retired' }]);
  });

  it('another, active client keeps theirs; retiring twice or with nothing waiting does no harm', async () => {
    const [a, b, empty] = [await known(), await known(), await known()];
    const [fa, fb] = [await followUp(a), await followUp(b)];
    const before = await q('select session, version from app_wa_agent_conversations where client_id=$1', [b.client]);
    await retire(a);
    await retire(a);
    await retire(empty);
    expect([await held(fa), await held(fb)]).toEqual([RETIRED, HELD]);
    expect(await q('select session, version from app_wa_agent_conversations where client_id=$1', [b.client])).toEqual(before);
    expect(await tick()).toEqual({ queued: 1, waiting: 0, ended: 0 });
    expect((await claim())!.chat_wid).toBe(b.chat);
    expect(await retired(empty)).toBe(true);
    // Any other change to a retired client's record ends nothing again.
    const late = await followUp(a);
    await q(`update records set data=data||'{"note":"x"}' where id=$1`, [a.client]);
    expect(await held(late)).toEqual(HELD);
  });

  it('the send checks hold on their own: a message that slipped through is cancelled, not sent', async () => {
    const c = await known();
    await retire(c);
    const [f, t] = [await followUp(c), await thankYou(c)]; // as if made after the retire
    expect(await tick()).toEqual({ queued: 0, waiting: 0, ended: 2 });
    expect([await held(f), await held(t)]).toEqual([RETIRED, RETIRED]);

    const d = await known();
    await followUp(d);
    expect((await tick()).queued).toBe(1);
    // Retired with the trigger off: the queued message is still there, and the claim ends it.
    await db.exec('alter table records disable trigger records_cancel_followups_on_retire');
    try { await retire(d); } finally { await db.exec('alter table records enable trigger records_cancel_followups_on_retire'); }
    expect((await outbox(d)).at(-1)).toEqual({ status: 'pending', followup: true });
    expect(await claim()).toBeNull();
    expect((await outbox(d)).at(-1)).toEqual({ status: 'cancelled', followup: true });
  });

  it('if ending the messages fails, the retire fails with it: never retired with messages left', async () => {
    const c = await known(false, true);
    await db.exec(`create function pg_temp.boom() returns trigger language plpgsql as $$ begin if new.status='cancelled' then raise exception 'boom'; end if; return new; end $$;
      create trigger boom before update on app_customer_outbox for each row execute function pg_temp.boom()`);
    try { await expect(retire(c)).rejects.toThrow('boom'); } finally { await db.exec('drop trigger boom on app_customer_outbox'); }
    expect(await retired(c)).toBe(false);
    expect(await scalar(`select count(*)::int from app_customer_outbox where client_id=$1 and status='held_capability_off'`, [c.client])).toBe(3);
    await retire(c); // the next press works
    expect(await scalar(`select count(*)::int from app_customer_outbox where client_id=$1 and status='held_capability_off'`, [c.client])).toBe(0);
  });
});

describe('retired in the second a message is being sent', () => {
  it('(a) queued and pending: cancelled, and it does not go out after an un-retire', async () => {
    const c = await known();
    const f = await followUp(c);
    expect((await tick()).queued).toBe(1);
    await retire(c);
    expect((await outbox(c)).at(-1)).toEqual({ status: 'cancelled', followup: true });
    expect(await held(f)).toEqual(RETIRED);
    await unretire(c);
    expect((await tick()).queued).toBe(0);
    expect(await claim()).toBeNull();
  });

  it('(b) picked up but not handed over: refused at the last check and cancelled, and the chat still works', async () => {
    const c = await known();
    await followUp(c);
    await tick();
    const d = (await claim())!;
    expect(await ready(d)).toBe(true);
    await retire(c);
    expect(await ready(d)).toBe(false);
    // What deliverAgentOnce does next: without the version moving this was a failed delivery, which holds up the chat.
    expect(await supersede(d)).toBe(true);
    expect((await outbox(c)).at(-1)).toEqual({ status: 'cancelled', followup: true });
    await (await turnFor(c, 'Hello again')).commit('Welcome back.');
    const reply = (await claim())!;
    expect(reply.chat_wid).toBe(c.chat);
    await finish(reply);

    // The line dropped in the same second: handed back to wait, it is cancelled even after an un-retire.
    const e = await known();
    await followUp(e);
    await tick();
    const x = (await claim())!;
    await retire(e);
    expect(await service(() => call('app_wa_agent_delivery_release', x.id, x.token))).toBe(true);
    await unretire(e);
    expect(await claim()).toBeNull();
    expect((await outbox(e)).at(-1)).toEqual({ status: 'cancelled', followup: true });
  });

  it('(c) already handed to WhatsApp: it went out, and is recorded as sent', async () => {
    const c = await known();
    await followUp(c);
    await tick();
    const d = (await claim())!;
    expect(await ready(d)).toBe(true);
    await retire(c);
    await finish(d);
    expect((await outbox(c)).at(-1)).toEqual({ status: 'sent', followup: true });
  });
});

describe('a retired client who writes to us', () => {
  it('from their own number: active again, answered, old messages stay ended and a new round starts', async () => {
    const c = await known(false, true);
    const t = await thankYou(c);
    const old = await scalar<string>('select id from app_sales_sequence_runs where client_id=$1', [c.client]);
    await retire(c);
    const turn = await turnFor(c, 'I am interested again');
    expect(await retired(c)).toBe(false);
    await turn.commit('Good to hear from you.');
    const reply = (await claim())!;
    expect(await ready(reply)).toBe(true);
    await finish(reply);
    expect(await held(t)).toEqual(RETIRED);
    expect(await q('select status, count(*)::int n from app_customer_outbox where source_id=$1 group by 1', [old])).toEqual([{ status: 'cancelled', n: 3 }]);
    expect(await q(`select status, count(*)::int n from app_customer_outbox where client_id=$1 and source_id<>$2 and status<>'cancelled' group by 1`, [c.client, old])).toEqual([{ status: 'held_capability_off', n: 3 }]);
    await q(`update app_customer_outbox set scheduled_for=now()-interval '1 minute' where id=(select id from app_customer_outbox where client_id=$1 and status='held_capability_off' order by scheduled_for limit 1)`, [c.client]);
    expect((await tick()).queued).toBe(1);
    expect(await ready((await claim())!)).toBe(true);
  });

  it('from another linked number: stays retired and is answered as today, with no follow-up after it', async () => {
    const c = await known(true);
    await retire(c);
    await (await turnFor(c, 'A question from my other phone')).commit('Here is the answer.');
    expect(await retired(c)).toBe(true);
    const reply = (await claim())!;
    expect(reply.chat_wid).toBe(c.chat);
    expect(await ready(reply)).toBe(true);
    await finish(reply);
    await due(c);
    expect(await tick()).toMatchObject({ queued: 0 });
    expect(await scalar(`select count(*)::int from app_customer_outbox where client_id=$1 and status='held_capability_off'`, [c.client])).toBe(0);
    expect(await q(`select distinct end_reason from app_sales_sequence_runs where client_id=$1 and status='cancelled' and sequence_key='assistant_follow_up'`, [c.client])).toEqual([{ end_reason: 'client_retired' }]);
  });
});

describe('a retired client with a booked visit', () => {
  it('the appointment is unchanged, and un-retired before the visit the reminder goes out once', async () => {
    const c = await known();
    const v = await visit(c);
    const before = await record(v.appt);
    await retire(c);
    await tick();
    expect(await record(v.appt)).toEqual(before);
    expect(await held(v.reminder)).toEqual(HELD);
    await unretire(c);
    expect(await tick()).toEqual({ queued: 1, waiting: 0, ended: 0 });
    expect(await ready((await claim())!)).toBe(true);
    expect((await tick()).queued).toBe(0);
    expect(await record(v.appt)).toEqual(before);
  });

  it('still retired when the visit passes: never sent, and it ends as cancelled', async () => {
    const c = await known();
    const v = await visit(c, 2);
    await retire(c);
    await tick();
    expect(await held(v.reminder)).toEqual(HELD);
    const past = new Date(Date.now() - HOUR).toISOString();
    await q(`update app_customer_outbox set payload=payload||jsonb_build_object('appointment_date',$2::text) where id=$1`, [v.reminder, past]);
    expect(await tick()).toEqual({ queued: 0, waiting: 0, ended: 1 });
    expect(await held(v.reminder)).toEqual(RETIRED);
    await unretire(c);
    expect((await tick()).queued).toBe(0);
  });

  it('the visit is cancelled while the client is retired: the reminder ends with it', async () => {
    const c = await known();
    const v = await visit(c);
    await retire(c);
    await q(`update records set data=data||'{"appointment_status":"cancelled"}' where id=$1`, [v.appt]);
    expect(await held(v.reminder)).toEqual({ status: 'cancelled', cancel_reason: 'appointment_cancelled' });
    await unretire(c);
    expect((await tick()).queued).toBe(0);
  });

  it('reminders on hold take no place in the round: a later message of another client still goes', async () => {
    const c = await known();
    for (let i = 0; i < 3; i++) await visit(c);
    await q(`update app_customer_outbox set scheduled_for=now()-interval '3 hours' where client_id=$1 and status='held_capability_off'`, [c.client]);
    await retire(c);
    const other = await known();
    const f = await followUp(other);
    expect(await service(() => call('app_wa_agent_followup_tick', 1))).toEqual({ queued: 1, waiting: 0, ended: 0 });
    expect((await held(f)).status).toBe('queued');
  });
});

describe('the migration', () => {
  it('runs a second time without changing anything', async () => {
    const defs = () => q(`select proname, prosrc, prosecdef, proconfig, proacl::text from pg_proc where proname in
      ('clients_cancel_followups_on_retire','client_is_retired','client_retired_stop_messages','wa_agent_followup_tick','wa_agent_delivery_claim') order by 1`);
    const before = await defs();
    expect(before).toHaveLength(5);
    await db.exec(readFileSync('./supabase/migrations/20261213120000_wa_agent_retired_client.sql', 'utf8'));
    expect(await defs()).toEqual(before);
  });
});

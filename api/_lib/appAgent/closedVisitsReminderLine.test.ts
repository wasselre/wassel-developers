/**
 * Migration 20261212431000_wa_agent_closed_visits_reminder_line on the assistant's test database, with the line
 * rules live has (block reasons: an official line's 24-hour window). Two findings of the 12 Dec live test:
 *   1. a visit request the team marked handled was still described as "with the team";
 *   2. a visit reminder waited forever on an official chat whose window had closed, though the
 *      customer's other line could send it.
 * Synthetic data only; no model is called.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
const PROJECT = uuid(3100);

let seq = 9300;
async function customer() {
  const n = seq++;
  const digits = `96650${String(n).padStart(7, '0')}`;
  const client = await insert('clients', { client_name: `Client ${n}`, phone_number: `+${digits}`, initial_action: 'none', client_owner: PEOPLE.agent });
  const chat = `${digits}@c.us`;
  const record = await insert('chats', { client_link: client, wid: chat });
  const message = async (body: string, line = LINE, at = new Date()) => {
    const id = `m-${crypto.randomUUID()}`;
    await q(`insert into chat_messages(id,device_id,chat_wid,conversation_record_id,flow,kind,body,date) values($1,$2,$3,$4,'in','text',$5,$6)`, [id, line, chat, record, body, at.toISOString()]);
    return id;
  };
  return { client, chat, message };
}

/** One customer message, claimed as a job: the real turn context the brain would get. */
async function turnFor(c: Awaited<ReturnType<typeof customer>>, body: string) {
  const id = await c.message(body);
  await service(() => call('app_wa_agent_enqueue', LINE, id));
  await q(`update app_wa_agent_jobs set run_after=case when chat_wid=$1 then now()-interval '1 second' else greatest(run_after, now()+interval '1 hour') end where status='queued'`, [c.chat]);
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
    ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS reference text, ADD COLUMN IF NOT EXISTS media_file_id text;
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
  await db.exec(`INSERT INTO app_whatsapp_connections(session_name,expected_phone,purpose,pairing_enabled,paired_phone,inbound_enabled,provider) VALUES
    ('${LINE}','+966500000000','sales',true,'+966500000000',true,'waha'),
    ('${OFFICIAL}','+966500000077','sales',true,'+966500000077',true,'meta_cloud');`);
  await insert('all_projects', { project_name: 'Synthetic Gardens', city: 'Riyadh', district: 'North Hills' }, PROJECT);
  await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true)', [PROJECT]);
  await policy({ mode: 'on', schedule_mode: 'always', max_turns: 20, work_days: [1, 2, 3, 4, 5, 6, 7], start_hour: 10, end_hour: 22 });
}, 240_000);
afterAll(async () => { await db?.close(); });

describe('a visit request the team closed (12 Dec live test)', () => {
  it('my_appointments says the team dealt with it, then points to the appointment booked from it', async () => {
    const riyadh = new Date(Date.now() + 3 * 3_600_000);
    const toMon = ((1 - riyadh.getUTCDay() + 7) % 7) || 7;
    const MON = `${new Date(Date.UTC(riyadh.getUTCFullYear(), riyadh.getUTCMonth(), riyadh.getUTCDate() + toMon)).toISOString().slice(0, 10)}T17:00:00+03:00`;
    const ASK = 'يوم الاثنين الساعة 5 مناسب لي أزور المشروع';
    const c = await customer();
    let t = await turnFor(c, ASK);
    await expect(t.tools.execute('book_visit', { project_id: PROJECT, at: MON, customer_evidence: ASK })).resolves.toMatchObject({ status: 'request_only' });
    await t.commit('رفعت طلبك للفريق.');
    t = await turnFor(c, 'تمام');
    await expect(t.tools.execute('my_appointments', {})).resolves.toMatchObject({ requested_visits: [{ status: 'waiting_for_team' }] });
    await t.commit('Done.');

    // The team marks it reviewed (as "Mark reviewed" does): it leaves the open list and shows as dealt with.
    await q(`update app_wa_agent_review set status='handled',updated_at=now() where client_id=$1 and kind='visit_request'`, [c.client]);
    t = await turnFor(c, 'وش صار على طلب الزيارة؟');
    expect(t.ctx.visit_requests).toEqual([]);
    expect(t.ctx.closed_visit_requests).toMatchObject([{ project_id: PROJECT, at: MON, status: 'handled', appointment: null }]);
    let out = await t.tools.execute('my_appointments', {}) as Record<string, unknown>;
    expect(out).toMatchObject({ appointments: [], closed_requests: [{ project: 'Synthetic Gardens', asked_at: MON, status: 'team_dealt_with_it', appointment: null }] });
    expect(out).not.toHaveProperty('requested_visits');
    expect(String(out.next)).toMatch(/dealt with the earlier request and will be in touch/);
    expect(JSON.stringify(out)).not.toMatch(/waiting_for_team|waiting for the team/);
    await t.commit('الفريق تعامل مع طلبك وبيتواصلون معك.');

    // Staff book the appointment: the closed request points to it.
    const appt = await insert('appointments', { client_id: c.client, project_id: PROJECT, appointment_date: MON, appointment_status: 'scheduled' });
    t = await turnFor(c, 'طيب متى موعدي؟');
    out = await t.tools.execute('my_appointments', {}) as Record<string, unknown>;
    expect(out).toMatchObject({ appointments: [{ appointment_id: appt }], closed_requests: [{ appointment: { appointment_id: appt, status: 'scheduled' } }] });
    await t.commit('Done.');

    // Closed more than 14 days ago: no longer carried.
    await q(`update app_wa_agent_review set updated_at=now()-interval '15 days' where client_id=$1 and kind='visit_request'`, [c.client]);
    t = await turnFor(c, 'شكراً');
    expect(t.ctx.closed_visit_requests).toEqual([]);
    await t.commit('Done.');
  });
});

describe('the line a visit reminder goes out on (12 Dec live test)', () => {
  it('goes out on another chat when the latest official chat\'s window has closed, waits when none can send, and a person still ends it', async () => {
    await db.exec(`update app_customer_outbox set status='cancelled' where status='held_capability_off'`);
    const c = await customer();
    await (await turnFor(c, 'Hello')).commit('Welcome.');
    // The customer last wrote on the official line two days ago, so that chat is the latest one, its window closed.
    const old = new Date(Date.now() - 2 * 86400_000);
    const id = await c.message('Hi from the official line', OFFICIAL, old);
    await service(() => call('app_wa_agent_enqueue', OFFICIAL, id));
    await db.exec(`update app_wa_agent_jobs set status='done' where status in ('queued','running')`);
    await q(`update app_wa_agent_conversations set updated_at=now()+interval '1 minute' where session=$1 and chat_wid=$2`, [OFFICIAL, c.chat]);
    expect(await scalar('select app_private.wa_agent_block($1,$2)', [OFFICIAL, c.chat])).toBe('window_closed');
    expect(await scalar('select app_private.wa_agent_block($1,$2)', [LINE, c.chat])).toBeNull();

    const at = new Date(Date.now() + 86400_000);
    const appt = await insert('appointments', { client_id: c.client, project_id: PROJECT, appointment_date: at.toISOString(), appointment_status: 'scheduled' });
    const reminder = async () => (await q<{ id: string }>(`insert into app_customer_outbox(workspace_id,kind,channel,company_number,customer_phone,template,payload,dedupe_key,client_id,source_id,scheduled_for)
      values($1,'appointment_reminder','whatsapp','+966500000000','+966500000001','appointment_reminder',$2,$3,$4,$5,now()-interval '1 minute') returning id`,
      [await SALES(), JSON.stringify({ appointment_id: appt, appointment_date: at.toISOString(), message_ar: 'تذكير {{project}} {{time}}', message_en: 'Reminder: {{project}} at {{time}}' }), `t:${crypto.randomUUID()}`, c.client, appt]))[0]!.id;
    await policy({ followups: { enabled: false, gaps_days: [1], appointment_reminders: true } });
    const status = (rid: string) => q<{ status: string; cancel_reason: string | null }>('select status, cancel_reason from app_customer_outbox where id=$1', [rid]);

    const first = await reminder();
    expect(await service(() => call('app_wa_agent_followup_tick'))).toMatchObject({ queued: 1, waiting: 0 });
    expect(await status(first)).toEqual([{ status: 'queued', cancel_reason: null }]);
    expect(await q(`select session from app_wa_agent_outbox where chat_wid=$1 and payload->>'followup'='true'`, [c.chat])).toEqual([{ session: LINE }]);

    // No chat can send (this line is not answering either): it waits, untouched.
    await q(`update app_whatsapp_connections set inbound_enabled=false where session_name=$1`, [LINE]);
    const second = await reminder();
    await service(() => call('app_wa_agent_followup_tick'));
    expect(await status(second)).toEqual([{ status: 'held_capability_off', cancel_reason: null }]);

    // A person on the latest chat still ends it, though the other line could send again.
    await q(`update app_whatsapp_connections set inbound_enabled=true where session_name=$1`, [LINE]);
    await q(`update app_wa_agent_conversations set status='human' where session=$1 and chat_wid=$2`, [OFFICIAL, c.chat]);
    await service(() => call('app_wa_agent_followup_tick'));
    expect(await status(second)).toEqual([{ status: 'cancelled', cancel_reason: 'assistant_human' }]);
  });

  it('prefers the chat where the appointment was asked for when both can send', async () => {
    await db.exec(`update app_customer_outbox set status='cancelled' where status='held_capability_off'`);
    const c = await customer();
    await (await turnFor(c, 'Hello')).commit('Welcome.');
    // A request on this line, then the customer writes (recently) on the official line, which can send too.
    const at = new Date(Date.now() + 86400_000);
    const job = await scalar<string>(`select id from app_wa_agent_jobs where chat_wid=$1 and session=$2 limit 1`, [c.chat, LINE]);
    await q(`insert into app_wa_agent_review(job_id,session,chat_wid,client_id,kind,payload,created_at) values($1,$2,$3,$4,'visit_request',$5,now()-interval '1 hour')`,
      [job, LINE, c.chat, c.client, JSON.stringify({ project_id: PROJECT, at: at.toISOString() })]);
    const appt = await insert('appointments', { client_id: c.client, project_id: PROJECT, appointment_date: at.toISOString(), appointment_status: 'scheduled' });
    const id = await c.message('Hi from the official line', OFFICIAL);
    await service(() => call('app_wa_agent_enqueue', OFFICIAL, id));
    await db.exec(`update app_wa_agent_jobs set status='done' where status in ('queued','running')`);
    await q(`update app_wa_agent_conversations set updated_at=now()+interval '1 minute' where session=$1 and chat_wid=$2`, [OFFICIAL, c.chat]);
    expect(await scalar('select app_private.wa_agent_block($1,$2)', [OFFICIAL, c.chat])).toBeNull();
    expect(await scalar(`select (app_private.wa_agent_followup_chat($1,$2)).session`, [c.client, appt])).toBe(LINE);
    // A thank-you after a visit names no appointment: the latest chat that can send.
    expect(await scalar(`select (app_private.wa_agent_followup_chat($1,null)).session`, [c.client])).toBe(OFFICIAL);
    await policy({ followups: { enabled: false, gaps_days: [1], appointment_reminders: false } });
  });
});

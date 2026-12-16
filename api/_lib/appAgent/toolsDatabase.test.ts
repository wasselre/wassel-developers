/**
 * Migration 20261210300000_wa_agent_tools on the assistant's test database, end to end: the agent's own tool
 * code (TurnTools) stages an action from a real turn context and catalogue, the real commit makes it real, and
 * the row a person sees (or the file that is sent) is checked. Synthetic data only; no model is called.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase, PEOPLE, uuid } from '../../../scripts/lib/assistant-database.mjs';
import { TurnTools } from './tools';
import { planAgentTurn } from './brain';
import { registryTool } from './registry';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types';
import { DEFAULT_ASSISTANT_SETTINGS } from '../../../src/lib/whatsappAgent/settings';

let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const scalar = async <T = unknown>(sql: string, args: unknown[] = []): Promise<T> => Object.values((await q<Record<string, T>>(sql, args))[0] ?? { v: null })[0] as T;
const json = (v: unknown) => (v && typeof v === 'object' ? JSON.stringify(v) : v);
const as = async <T>(user: string, run: () => Promise<T>): Promise<T> => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const service = async <T>(run: () => Promise<T>): Promise<T> => { await db.exec('SET ROLE service_role'); try { return await run(); } finally { await db.exec('RESET ROLE'); } };
const call = (name: string, ...args: unknown[]) => scalar(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args.map(json));
const model = (name: string) => scalar<string>('select id from models where name=$1', [name]);
const insert = async (name: string, data: unknown, id: string = crypto.randomUUID()) => { await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, await model(name), JSON.stringify(data)]); return id; };
const SALES = () => scalar<string>(`select id from app_workspaces where kind='sales'`);
const policy = (patch: Record<string, unknown>) => q(`update app_wa_agent_policy set config=config||$1::jsonb`, [JSON.stringify(patch)]);

const LINE = 'app_sales';
const [PROJECT, OTHER, HIDDEN] = [uuid(2100), uuid(2101), uuid(2102)];
const [U1, U2, U3, SOLD, OTHER_UNIT] = [uuid(2110), uuid(2111), uuid(2112), uuid(2113), uuid(2114)];
const [BROCHURE, PRICES] = [uuid(2120), uuid(2121)];

let seq = 9100;
async function customer() {
  const n = seq++;
  const digits = `96650${String(n).padStart(7, '0')}`;
  const client = await insert('clients', { client_name: `Client ${n}`, phone_number: `+${digits}`, initial_action: 'none', client_owner: PEOPLE.agent });
  const chat = `${digits}@c.us`;
  const record = await insert('chats', { client_link: client, wid: chat });
  const message = async (body: string) => {
    const id = `m-${crypto.randomUUID()}`;
    await q(`insert into chat_messages(id,device_id,chat_wid,conversation_record_id,flow,kind,body,date) values($1,$2,$3,$4,'in','text',$5,now())`, [id, LINE, chat, record, body]);
    return id;
  };
  return { client, chat, message };
}

/** One customer message, claimed as a job: the real turn context and catalogue the brain would get. */
async function turnFor(c: Awaited<ReturnType<typeof customer>>, body: string) {
  const id = await c.message(body);
  await service(() => call('app_wa_agent_enqueue', LINE, id));
  await q(`update app_wa_agent_jobs set run_after=case when chat_wid=$1 then now()-interval '1 second' else greatest(run_after, now()+interval '1 hour') end where status='queued'`, [c.chat]);
  const job = await service(() => call('app_wa_agent_claim')) as { id: string; token: string };
  const snapshot = await service(() => call('app_wa_agent_context', job.id, job.token)) as Record<string, unknown>;
  const ctx = { ...snapshot, language: 'en', profiles: [], settings: { ...DEFAULT_ASSISTANT_SETTINGS, financing_estimates: true } } as unknown as AgentContext;
  const tools = new TurnTools(ctx);
  const commit = (reply = 'Done.') => service(() => call('app_wa_agent_commit', job.id, job.token, { reply, actions: tools.actions, language: 'en' })) as Promise<{ committed: boolean }>;
  return { ctx, tools, commit, job };
}

beforeAll(async () => {
  db = await bootAssistantDatabase('./');
  await db.exec(`
    CREATE TABLE IF NOT EXISTS public.app_project_payment_plans (project_id uuid PRIMARY KEY, plans jsonb NOT NULL DEFAULT '[]', updated_at timestamptz DEFAULT now(), updated_by uuid);
    CREATE TABLE IF NOT EXISTS public.app_project_buildings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL, name text NOT NULL, phase text, floors integer, handover_date date, sort integer NOT NULL DEFAULT 0, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
    CREATE TABLE IF NOT EXISTS public.app_project_messages (project_id uuid PRIMARY KEY, body_ar text, body_en text, file_ids uuid[] NOT NULL DEFAULT '{}', source text, updated_at timestamptz DEFAULT now(), updated_by uuid);
    ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS reference text, ADD COLUMN IF NOT EXISTS media_file_id text;
    CREATE TABLE IF NOT EXISTS public.chat_message_projects (message_wid text PRIMARY KEY, chat_wid text NOT NULL, project_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS public.client_project_interest (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid NOT NULL, project_id uuid NOT NULL, source text NOT NULL, score integer, chat_wid text, suggestion_id uuid,
      detected_at timestamptz NOT NULL DEFAULT now(), portal_done_at timestamptz, portal_result jsonb, officer_done_at timestamptz, officer_result jsonb);
    CREATE TABLE IF NOT EXISTS public.file_links (file_id uuid NOT NULL, record_id uuid NOT NULL);
    -- As 20261116700000_projects_inventory_v1.sql creates it (outside this chain): one plan per unit type.
    CREATE TABLE IF NOT EXISTS public.app_project_type_plans (project_id uuid NOT NULL, unit_model text NOT NULL, file_id uuid NOT NULL, updated_at timestamptz DEFAULT now(), updated_by uuid, PRIMARY KEY (project_id, unit_model));
    ALTER TABLE public.files ADD COLUMN IF NOT EXISTS primary_category text, ADD COLUMN IF NOT EXISTS title text, ADD COLUMN IF NOT EXISTS size_bytes bigint;
    -- The call task types, as 20261101100000_remove_manychat.sql defines them (that migration is outside this chain).
    CREATE OR REPLACE FUNCTION app_private.call_task_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS $f$ SELECT ARRAY['appointment_booking_call','follow_up_call_after_visit','evening_intro_call','promised_answer','no_show_recovery_call',
      'missed_call_callback','appointment_confirmation_call','same_day_appointment_confirmation'] $f$;`);
  for (const suffix of ['_wa_agent_tick.sql', '_wa_agent_project_extras.sql', '_wa_agent_memory.sql', '_wa_agent_location_view.sql', '_wa_agent_media_plans.sql', '_wa_agent_catalog_real_fields.sql',
    '_wa_agent_appointments.sql', '_wa_agent_unit_status_offers.sql', '_wa_agent_staff_sends.sql', '_wa_agent_context_voice.sql', '_reservation_requests.sql', '_wa_agent_tools.sql', '_wa_agent_type_plan_fallback.sql', '_wa_agent_visit_request_update.sql']) {
    const name = readdirSync('./supabase/migrations/').find((n) => n.endsWith(suffix))!;
    await db.exec(readFileSync('./supabase/migrations/' + name, 'utf8'));
  }
  await db.exec(`INSERT INTO app_whatsapp_connections(session_name,expected_phone,purpose,pairing_enabled,paired_phone,inbound_enabled) VALUES ('${LINE}','+966500000000','sales',true,'+966500000000',true);`);
  const role = await scalar<string>(`select id from app_workspace_roles where workspace_id=$1 and key='agent'`, [await SALES()]);
  await as(PEOPLE.owner, async () => scalar('select public.app_access_save($1,$2,$3)', [await SALES(), 'member_save', JSON.stringify({ user_id: PEOPLE.agent, role_ids: [role] })]));
  await db.exec(`SET app.inventory_action = 'on'`);
  await insert('all_projects', { project_name: 'Synthetic Gardens', city: 'Riyadh', district: 'North Hills' }, PROJECT);
  await insert('all_projects', { project_name: 'Synthetic Heights', city: 'Riyadh', district: 'North Hills' }, OTHER);
  await insert('all_projects', { project_name: 'Not Approved' }, HIDDEN);
  await q('insert into app_wa_agent_projects(project_id,enabled) values($1,true),($2,true),($3,false)', [PROJECT, OTHER, HIDDEN]);
  const unit = (id: string, project: string, code: string, status: string, extra: Record<string, unknown> = {}) =>
    insert('units', { project_id: project, unit_code: code, unit_status: status, unit_type: 'شقة', bedrooms: 3, unit_area: 150, total_price: 900000, ...extra }, id);
  await unit(U1, PROJECT, 'G-101', 'available');
  await unit(U2, PROJECT, 'G-102', 'available', { unit_area: 160, total_price: 950000 });
  await unit(U3, PROJECT, 'G-103', 'available', { bedrooms: 2, unit_area: 110, total_price: 700000 });
  await unit(SOLD, PROJECT, 'G-104', 'sold', { unit_area: 152 });
  await unit(OTHER_UNIT, OTHER, 'H-201', 'available', { unit_area: 149, total_price: 880000 });
  // A brochure and a price list, both PDFs linked to the project; only the brochure may be sent.
  await q(`insert into files(id,mime_type,record_id,storage_path,original_name,primary_category,size_bytes) values
    ($1,'application/pdf',$3,'p/brochure.pdf','Synthetic Gardens brochure.pdf','brochure',2000000),($2,'application/pdf',$3,'p/prices.pdf','Price list.pdf','brochure',100000)`, [BROCHURE, PRICES, PROJECT]);
  await q('insert into file_links(file_id,record_id) values($1,$3),($2,$3)', [BROCHURE, PRICES, PROJECT]);
  await policy({ mode: 'on', schedule_mode: 'always', max_turns: 20, work_days: [1, 2, 3, 4, 5, 6, 7], start_hour: 10, end_hour: 22 });
}, 180_000);
afterAll(async () => { await db?.close(); });

describe('read tools on the real turn context', () => {
  it('visit_times: offers free times in the team hours and skips a booked hour of that project', async () => {
    const c = await customer();
    const tomorrow = new Date(Date.now() + 86400_000 + 3 * 3600_000).toISOString().slice(0, 10);
    await insert('clients', { client_name: 'Someone else', phone_number: '+966500009999', initial_action: 'none', client_owner: PEOPLE.agent }, uuid(2190));
    // The project already has a visit tomorrow at 19:00 Riyadh time (another client's; only the time is visible).
    await insert('appointments', { client_id: uuid(2190), project_id: PROJECT, appointment_date: `${tomorrow}T19:00:00+03:00`, appointment_status: 'scheduled' });
    await insert('appointments', { client_id: uuid(2190), project_id: HIDDEN, appointment_date: `${tomorrow}T18:00:00+03:00`, appointment_status: 'scheduled' });
    const { ctx } = await turnFor(c, 'I want to visit, when can I come?');
    expect(ctx.team_hours).toEqual({ work_days: [1, 2, 3, 4, 5, 6, 7], start_hour: 10, end_hour: 22 });
    expect(ctx.booked_visits).toEqual([{ project_id: PROJECT, at: expect.any(String) }]);
    expect(JSON.stringify(ctx.booked_visits)).not.toContain(uuid(2190));
    const out = registryTool('visit_times')!.run(ctx, { project_id: PROJECT, day: tomorrow }) as { slots: Array<{ at: string; time: string }> };
    expect(out.slots.map((s) => s.time)).toEqual(['20:00', '18:00', '21:00']); // 19:00 is taken; nearest to 19:00 next
    expect(out.slots[0]!.at).toBe(`${tomorrow}T20:00:00+03:00`);
    const spread = registryTool('visit_times')!.run(ctx, { project_id: PROJECT }) as { slots: Array<{ at: string }> };
    expect(new Set(spread.slots.map((s) => s.at.slice(0, 10))).size).toBe(3);
    // Offering times books nothing: book_visit waits for the customer's pick (11 Dec, live test).
    const tools = new TurnTools(ctx);
    await expect(tools.execute('book_visit', { project_id: PROJECT, at: out.slots[0]!.at, customer_evidence: 'I want to visit, when can I come?' })).rejects.toThrow(/has not chosen this time/);
  });

  it('similar_units: a sold unit gets the closest available ones, same project first, sendable', async () => {
    const c = await customer();
    const { tools } = await turnFor(c, 'Is G-104 still available?');
    const out = await tools.execute('similar_units', { project_id: PROJECT, unit_code: 'G-104' }) as { reference: { status: string }; similar_available: Array<{ code: string; same_project: boolean }> };
    expect(out.reference.status).toBe('sold');
    // Same bedrooms first (this project, then the same district), the two-bedroom one last.
    expect(out.similar_available.map((u) => u.code)).toEqual(['G-101', 'G-102', 'H-201', 'G-103']);
    await expect(tools.execute('send_units', { project_id: PROJECT, unit_ids: [U1, U2] })).resolves.toMatchObject({ status: 'staged' });
  });

  it('financing_estimate: the calculator numbers for a catalogue unit, labelled an estimate', async () => {
    const c = await customer();
    const { ctx } = await turnFor(c, 'How much monthly for G-101?');
    const out = registryTool('financing_estimate')!.run(ctx, { unit_id: U1, down_payment_percent: 10, years: 25 }) as Record<string, number | string | boolean>;
    expect(out).toMatchObject({ estimate: true, price: 900000, down_payment: 90000, loan: 810000, years: 25 });
    // Flat rate: (810,000 + 810,000 × rate × 25) / 300, lowest and highest bank rate for 25 years.
    expect(out.monthly_from).toBe(Math.round((810000 + 810000 * 0.036 * 25) / 300));
    expect(out.monthly_to).toBe(Math.round((810000 + 810000 * 0.0696 * 25) / 300));
    expect(String(out.must_say)).toMatch(/estimate/i);
    expect(() => registryTool('financing_estimate')!.run({ ...ctx, settings: DEFAULT_ASSISTANT_SETTINGS }, { unit_id: U1 })).toThrow(/off/);
    expect(() => registryTool('financing_estimate')!.run(ctx, { price: 1234567 })).toThrow(/price must be/);
  });
});

describe('actions made real by the commit', () => {
  it('reserve_request: a reservation request with the unit, a task for the owner, and the chat handed over', async () => {
    const c = await customer();
    const { tools, commit, ctx } = await turnFor(c, 'I want to reserve G-101');
    await tools.execute('search', { project_id: PROJECT, unit_code: 'G-101' });
    const staged = await tools.execute('reserve_request', { project_id: PROJECT, unit_id: U1, customer_evidence: 'I want to reserve G-101' });
    expect(staged).toMatchObject({ status: 'request_only', reserved: false, human_required: true });
    expect(tools.actions.map((a) => a.kind)).toEqual(['reserve_request', 'handoff']);
    expect(ctx.client_id).toBe(c.client);
    expect(await commit('I passed your request to the team.')).toMatchObject({ committed: true });
    const req = (await q<{ source: string; unit_id: string; project_id: string; status: string; task_id: string | null; submitted: { message: string } }>(
      'select source,unit_id,project_id,status,task_id,submitted from app_reservation_requests where client_id=$1', [c.client]));
    expect(req).toHaveLength(1);
    expect(req[0]).toMatchObject({ source: 'whatsapp_assistant', unit_id: U1, project_id: PROJECT, status: 'new', submitted: { message: 'I want to reserve G-101' } });
    expect(req[0]!.task_id).toBeTruthy();
    const tasks = await q<{ t: string }>(`select r.data->'followup_type'->>0 t from records r join models m on m.id=r.model_id and m.name='followups' where r.data->>'client_id'=$1`, [c.client]);
    expect(tasks.map((t) => t.t)).toEqual(['sales_request']); // the hand-over joined the request's task
    expect(await scalar(`select count(*)::int from app_wa_agent_review where client_id=$1 and kind='reserve_request'`, [c.client])).toBe(1);
    expect(await scalar('select status from app_wa_agent_conversations where chat_wid=$1', [c.chat])).toBe('human');
  });

  it('reserve_request: a unit sold meanwhile keeps the request as unit_unavailable', async () => {
    const c = await customer();
    const { tools, commit } = await turnFor(c, 'Book it, I will take G-102');
    await tools.execute('search', { project_id: PROJECT, unit_code: 'G-102' });
    await tools.execute('reserve_request', { project_id: PROJECT, unit_id: U2, customer_evidence: 'Book it, I will take G-102' });
    await q(`update records set data=data||'{"unit_status":"sold"}' where id=$1`, [U2]);
    await commit();
    expect(await scalar('select status from app_reservation_requests where client_id=$1', [c.client])).toBe('unit_unavailable');
    await q(`update records set data=data||'{"unit_status":"available"}' where id=$1`, [U2]);
  });

  it('reserve_request: refuses a unit nobody searched and a customer who never asked to reserve', async () => {
    const c = await customer();
    const { tools } = await turnFor(c, 'What is the area of G-101?');
    await expect(tools.execute('reserve_request', { project_id: PROJECT, unit_id: U1, customer_evidence: 'What is the area of G-101?' })).rejects.toThrow(/search first/);
    await tools.execute('search', { project_id: PROJECT, unit_code: 'G-101' });
    await expect(tools.execute('reserve_request', { project_id: PROJECT, unit_id: U1, customer_evidence: 'What is the area of G-101?' })).rejects.toThrow(/Reservation intent/);
  });

  it('callback_request: a call task for the rep at the asked local time, and the rep is told', async () => {
    const c = await customer();
    const { tools, commit } = await turnFor(c, 'Call me tomorrow at 8 pm please');
    const day = new Date(Date.now() + 86400_000 + 3 * 3600_000).toISOString().slice(0, 10);
    const at = `${day}T20:00:00+03:00`;
    await expect(tools.execute('callback_request', { at, note: 'Wants a call about three bedrooms', customer_evidence: 'Call me tomorrow at 8 pm please' })).resolves.toMatchObject({ status: 'request_only', confirmed: false });
    expect(await commit('The team will call you then.')).toMatchObject({ committed: true });
    const task = (await q<{ d: Record<string, unknown> }>(`select r.data d from records r join models m on m.id=r.model_id and m.name='followups' where r.data->>'client_id'=$1`, [c.client]))[0]!.d;
    expect(task.followup_type).toEqual(['missed_call_callback']);
    expect(Date.parse(String(task.scheduled_datetime))).toBe(Date.parse(at));
    expect(task).toMatchObject({ assistant_callback: true, assistant_callback_note: 'Wants a call about three bedrooms', followup_status: 'open' });
    const review = await scalar<{ task_id: string }>(`select payload from app_wa_agent_review where client_id=$1 and kind='callback_request'`, [c.client]);
    expect(review.task_id).toBeTruthy();
    expect(await scalar('select status from app_wa_agent_conversations where chat_wid=$1', [c.chat])).toBe('active');
  });

  it('lead_status not_now: a review item, a follow-up task on the recontact date, and the assistant follow-ups stopped', async () => {
    await policy({ followups: { enabled: true, gaps_days: [1, 3] } });
    const c = await customer();
    const first = await turnFor(c, 'Hello, any three bedroom units?');
    await first.commit('Yes, we have some.');
    expect(await scalar(`select count(*)::int from app_sales_sequence_runs where client_id=$1 and status='active' and sequence_key='assistant_follow_up'`, [c.client])).toBe(1);
    const { tools, commit } = await turnFor(c, 'Not now, maybe after Ramadan');
    const later = new Date(Date.now() + 60 * 86400_000).toISOString().slice(0, 10);
    await tools.execute('lead_status', { status: 'not_now', reason: 'Wants to wait', recontact_at: later, customer_evidence: 'Not now, maybe after Ramadan' });
    await commit('Of course, we will be in touch.');
    expect(await scalar(`select count(*)::int from app_sales_sequence_runs where client_id=$1 and status='active' and sequence_key='assistant_follow_up'`, [c.client])).toBe(0);
    const review = await scalar<{ status: string; task_id: string }>(`select payload from app_wa_agent_review where client_id=$1 and kind='lead_status'`, [c.client]);
    expect(review.status).toBe('not_now');
    const task = (await q<{ d: Record<string, unknown> }>('select data d from records where id=$1', [review.task_id]))[0]!.d;
    expect(task.followup_type).toEqual(['whatsapp_follow_up']);
    expect(String(task.scheduled_datetime).slice(0, 10)).toBe(later);
    expect(task.assistant_recontact).toBe(true);
    await policy({ followups: { enabled: false, gaps_days: [1, 3] } });
  });

  it('lead_status lost: follow-ups stop and nothing about the client is written', async () => {
    await policy({ followups: { enabled: true, gaps_days: [1, 3] } });
    const c = await customer();
    await (await turnFor(c, 'Hello')).commit('Welcome.');
    const before = await scalar<number>('select version from records where id=$1', [c.client]);
    const { tools, commit } = await turnFor(c, 'We bought elsewhere, thanks');
    await tools.execute('lead_status', { status: 'lost', reason: 'Bought elsewhere', customer_evidence: 'We bought elsewhere, thanks' });
    await commit('Congratulations, all the best.');
    expect(await scalar(`select count(*)::int from app_sales_sequence_runs where client_id=$1 and status='active' and sequence_key='assistant_follow_up'`, [c.client])).toBe(0);
    expect(await scalar<number>('select version from records where id=$1', [c.client])).toBe(before);
    expect(await scalar(`select payload->>'status' from app_wa_agent_review where client_id=$1 and kind='lead_status'`, [c.client])).toBe('lost');
    await policy({ followups: { enabled: false, gaps_days: [1, 3] } });
  });

  it('send_brochure: stages the brochure PDF itself, never the price list, and the delivery check accepts it', async () => {
    const cat = await service(() => call('app_wa_agent_catalog')) as { projects: Array<{ id: string; media: { brochure_file: boolean } }> };
    expect(cat.projects.find((p) => p.id === PROJECT)!.media.brochure_file).toBe(true);
    expect(cat.projects.find((p) => p.id === OTHER)!.media.brochure_file).toBe(false);
    const c = await customer();
    const { tools, commit } = await turnFor(c, 'Send me the brochure');
    await expect(tools.execute('send_brochure', { project_id: PROJECT })).resolves.toMatchObject({ status: 'staged', file: 'brochure_pdf' });
    await commit('Sending it now.');
    const media = await q<{ payload: Record<string, string> }>(`select payload from app_wa_agent_outbox where chat_wid=$1 and payload->>'kind'='media'`, [c.chat]);
    expect(media.map((m) => [m.payload.source, m.payload.file_id])).toEqual([['brochure', BROCHURE]]);
    expect(await scalar('select app_private.wa_agent_media_ok($1)', [JSON.stringify(media[0]!.payload)])).toBe(true);
    // A brochure that is no longer linked is not sent.
    await q('delete from file_links where file_id=$1', [BROCHURE]);
    expect(await scalar('select app_private.wa_agent_media_ok($1)', [JSON.stringify(media[0]!.payload)])).toBe(false);
    await q('insert into file_links(file_id,record_id) values($1,$2)', [BROCHURE, PROJECT]);
  });

  it('send_unit_plan: a unit with no plan of its own sends its unit type plan; its own plan wins', async () => {
    const [TYPE_PLAN, OWN_PLAN] = [uuid(2130), uuid(2131)];
    const [TYPED, OWNED, NONE] = [uuid(2132), uuid(2133), uuid(2134)];
    await q(`insert into files(id,mime_type,record_id,storage_path,original_name) values($1,'image/png',$3,'p/type-c.png','type C.png'),($2,'image/png',$3,'p/own.png','own.png')`, [TYPE_PLAN, OWN_PLAN, PROJECT]);
    await q('insert into app_project_type_plans(project_id,unit_model,file_id) values($1,$2,$3)', [PROJECT, 'نموذج C', TYPE_PLAN]);
    const unit = (id: string, code: string, extra: Record<string, unknown>) =>
      insert('units', { project_id: PROJECT, unit_code: code, unit_status: 'available', unit_type: 'شقة', bedrooms: 4, unit_area: 200, total_price: 1200000, ...extra }, id);
    await unit(TYPED, 'T-301', { unit_model: ' نموذج C ' });
    await unit(OWNED, 'T-302', { unit_model: 'نموذج C', unit_plan: OWN_PLAN });
    await unit(NONE, 'T-303', { unit_model: 'نموذج D' });
    const cat = await service(() => call('app_wa_agent_catalog')) as { units: Array<{ id: string; has_plan: boolean }> };
    const has = (id: string) => cat.units.find((u) => u.id === id)!.has_plan;
    expect([has(TYPED), has(OWNED), has(NONE)]).toEqual([true, true, false]);
    const c = await customer();
    const { tools, commit } = await turnFor(c, 'Send me the plans of the 4-bedroom units');
    await tools.execute('search', { project_id: PROJECT, bedrooms: 4 });
    await expect(tools.execute('send_unit_plan', { project_id: PROJECT, unit_ids: [NONE] })).rejects.toThrow(/no floor plan file/);
    await tools.execute('send_unit_plan', { project_id: PROJECT, unit_ids: [TYPED, OWNED] });
    await commit('Here are the plans.');
    const media = await q<{ payload: Record<string, string> }>(`select payload from app_wa_agent_outbox where chat_wid=$1 and payload->>'kind'='media' order by sequence`, [c.chat]);
    expect(media.map((m) => [m.payload.source, m.payload.unit_id, m.payload.file_id])).toEqual([['unit_plan', TYPED, TYPE_PLAN], ['unit_plan', OWNED, OWN_PLAN]]);
    for (const m of media) expect(await scalar('select app_private.wa_agent_media_ok($1)', [JSON.stringify(m.payload)])).toBe(true);
    // The type plan changed after staging: the staged file is no longer the unit's plan, so it is not sent.
    await q('update app_project_type_plans set file_id=$1 where project_id=$2', [OWN_PLAN, PROJECT]);
    expect(await scalar('select app_private.wa_agent_media_ok($1)', [JSON.stringify(media[0]!.payload)])).toBe(false);
  });

  it('book_visit: the customer picks the time, and a new time moves their open request instead of adding one (11 Dec)', async () => {
    // The next Monday and Tuesday in Riyadh, 5 pm, from the real clock (the context's now is the database's).
    const riyadh = new Date(Date.now() + 3 * 3_600_000);
    const toMon = ((1 - riyadh.getUTCDay() + 7) % 7) || 7;
    const day = (plus: number) => new Date(Date.UTC(riyadh.getUTCFullYear(), riyadh.getUTCMonth(), riyadh.getUTCDate() + plus)).toISOString().slice(0, 10);
    const [MON, TUE, WED] = [`${day(toMon)}T17:00:00+03:00`, `${day(toMon + 1)}T17:00:00+03:00`, `${day(toMon + 2)}T17:00:00+03:00`];
    const c = await customer();
    const open = () => q<{ at: string; previous_at: string | null; task_id: string | null }>(
      `select payload->>'at' "at", payload->>'previous_at' previous_at, payload->>'task_id' task_id from app_wa_agent_review where client_id=$1 and kind='visit_request' and status='open'`, [c.client]);

    // A bare yes after several possible times books nothing (the live bug).
    let t = await turnFor(c, 'أبي أحجز زيارة');
    await expect(t.tools.execute('book_visit', { project_id: PROJECT, at: TUE, customer_evidence: 'أبي أحجز زيارة' })).rejects.toThrow(/has not chosen this time/);
    await t.commit('Which day suits you?');
    expect(await open()).toEqual([]);

    // The customer names Monday: one request.
    t = await turnFor(c, 'يوم الاثنين الساعة 5 مناسب لي');
    await expect(t.tools.execute('book_visit', { project_id: PROJECT, at: MON, customer_evidence: 'يوم الاثنين الساعة 5 مناسب لي' })).resolves.toMatchObject({ status: 'request_only' });
    await t.commit('Asked the team.');
    const first = await open();
    expect(first.map((r) => r.at)).toEqual([MON]);

    // The assistant now sees it: the same time is not requested again.
    t = await turnFor(c, 'يعني موعدي الاثنين؟');
    await expect(t.tools.execute('my_appointments', {})).resolves.toMatchObject({ requested_visits: [{ project_id: PROJECT, at: MON, status: 'waiting_for_team' }] });
    await expect(t.tools.execute('book_visit', { project_id: PROJECT, at: MON, customer_evidence: 'يعني موعدي الاثنين؟' })).resolves.toMatchObject({ status: 'already_requested' });
    expect(t.tools.actions.filter((a) => a.kind === 'visit_request')).toEqual([]);
    await t.commit('The team will confirm Monday.');

    // A change of day moves the same request (and keeps its task); a named other hour is refused.
    t = await turnFor(c, 'خلها الثلاثاء أحسن');
    await expect(t.tools.execute('book_visit', { project_id: PROJECT, at: WED, customer_evidence: 'خلها الثلاثاء أحسن' })).rejects.toThrow(/has not chosen this time/);
    await expect(t.tools.execute('book_visit', { project_id: PROJECT, at: TUE, customer_evidence: 'خلها الثلاثاء أحسن' })).resolves.toMatchObject({ status: 'request_updated', previous_at: MON, at: TUE });
    await t.commit('Asked the team to move it.');
    const moved = await open();
    expect(moved.map((r) => [r.at, r.previous_at])).toEqual([[TUE, MON]]);
    expect(moved[0]!.task_id).toBe(first[0]!.task_id);
  });

  it('send_brochure: a project without a brochure file gives its link instead, or says it has none', async () => {
    const c = await customer();
    const { tools, ctx } = await turnFor(c, 'Brochure for Synthetic Heights?');
    const withLink = { ...ctx.projects.find((p) => p.id === OTHER)!, media: { photo_count: 0, video_links: [], brochure_link: 'https://example.test/heights.pdf', brochure_file: false } };
    const t2 = new TurnTools({ ...ctx, projects: [withLink] });
    await expect(t2.execute('send_brochure', { project_id: OTHER })).resolves.toMatchObject({ status: 'link_only', brochure_link: 'https://example.test/heights.pdf' });
    expect(t2.actions).toEqual([]);
    await expect(tools.execute('send_brochure', { project_id: OTHER })).rejects.toThrow(/no brochure/);
  });

  it('financing_estimates is a boolean setting the manager may save', async () => {
    await expect(q(`select app_private.wa_agent_settings_check(config||'{"financing_estimates":true}'::jsonb) from app_wa_agent_policy`)).resolves.toBeTruthy();
    await expect(q(`select app_private.wa_agent_settings_check(config||'{"financing_estimates":"yes"}'::jsonb) from app_wa_agent_policy`)).rejects.toThrow(/Invalid financing setting/);
  });

  it('the team sees the new kinds in the assistant review feed', async () => {
    const owner = (await q<{ client_id: string }>(`select client_id from app_wa_agent_review where kind='callback_request' limit 1`))[0]!.client_id;
    const feed = await as(PEOPLE.owner, () => call('app_wa_agent_feed', owner)) as { review: Array<{ kind: string }> };
    expect(feed.review.map((r) => r.kind)).toContain('callback_request');
  });

  it('callback_request: an open call task is brought forward and labelled, never a second task', async () => {
    const c = await customer();
    const due = new Date(Date.now() + 5 * 86400_000).toISOString();
    const open = await insert('followups', { client_id: c.client, followup_type: ['appointment_booking_call'], followup_status: 'open', scheduled_datetime: due });
    const { tools, commit } = await turnFor(c, 'Please call me tomorrow at 6 pm');
    const day = new Date(Date.now() + 86400_000 + 3 * 3600_000).toISOString().slice(0, 10);
    await tools.execute('callback_request', { at: `${day}T18:00:00+03:00`, note: 'Asked for a call', customer_evidence: 'Please call me tomorrow at 6 pm' });
    await commit();
    const tasks = await q<{ id: string; d: Record<string, unknown> }>(`select r.id,r.data d from records r join models m on m.id=r.model_id and m.name='followups' where r.data->>'client_id'=$1`, [c.client]);
    expect(tasks.map((t) => t.id)).toEqual([open]);
    const d = tasks[0]!.d;
    expect(Date.parse(String(d.scheduled_datetime))).toBe(Date.parse(`${day}T18:00:00+03:00`));
    expect(Date.parse(String(d.original_due_at))).toBe(Date.parse(due));
    expect(d).toMatchObject({ assistant_callback: true, priority: 'high' });
    expect(String(d.call_list_badge)).toMatch(/طلب اتصال/);
  });

  it('visit_times: uses the company visit calendar when it is set up', async () => {
    const day = new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10);
    // Stand-in for the website module's app_private.site_slots (not in this test chain): two free slots that day, in UTC.
    await db.exec(`CREATE OR REPLACE FUNCTION app_private.site_slots(p_now timestamptz DEFAULT now()) RETURNS jsonb LANGUAGE sql STABLE AS $f$
      SELECT jsonb_build_array(jsonb_build_object('date','${day}','slots',jsonb_build_array(
        jsonb_build_object('at','${day}T13:00:00Z','date','${day}','time','16:00','left',1),
        jsonb_build_object('at','${day}T16:30:00Z','date','${day}','time','19:30','left',2)))) $f$;`);
    try {
      const { ctx } = await turnFor(await customer(), 'When can I visit?');
      expect(ctx.visit_slots).toHaveLength(1);
      const out = registryTool('visit_times')!.run(ctx, { project_id: PROJECT, day }) as { source: string; slots: Array<{ at: string }> };
      expect(out.source).toBe('visit_calendar');
      expect(out.slots.map((s) => s.at)).toEqual([`${day}T19:30:00+03:00`, `${day}T16:00:00+03:00`]);
    } finally {
      await db.exec('DROP FUNCTION app_private.site_slots(timestamptz)');
    }
  });

  it('the commit refuses an unknown lead status, a call with no time and a reservation with no project', async () => {
    const c = await customer();
    const { job } = await turnFor(c, 'Hi');
    await expect(service(() => call('app_wa_agent_commit', job.id, job.token, { reply: 'Hi', actions: [{ kind: 'lead_status', status: 'cold', reason: 'x', customer_evidence: 'Hi' }], language: 'en' }))).rejects.toThrow(/Invalid lead status/);
    await expect(service(() => call('app_wa_agent_commit', job.id, job.token, { reply: 'Hi', actions: [{ kind: 'callback_request', project_id: null, note: 'n', customer_evidence: 'Hi' }], language: 'en' }))).rejects.toThrow(/Invalid call time/);
    await expect(service(() => call('app_wa_agent_commit', job.id, job.token, { reply: 'Hi', actions: [{ kind: 'reserve_request', unit_id: U1, customer_evidence: 'Hi' }], language: 'en' }))).rejects.toThrow(/Project required/);
  });
});

describe('what the assistant leaves for the team reaches a person (head-session scope, 10 Dec)', () => {
  const tasksOf = (client: string) => q<{ id: string; d: Record<string, unknown> }>(`select r.id,r.data d from records r join models m on m.id=r.model_id and m.name='followups' where r.data->>'client_id'=$1 order by r.created_at`, [client]);
  const noticesFor = (kind: string) => scalar<number>(`select count(*)::int from notifications where user_id=$1 and kind=$2`, [PEOPLE.agent, kind]);
  const reviewOf = (client: string, kind: string) => scalar<Record<string, unknown>>(`select payload from app_wa_agent_review where client_id=$1 and kind=$2`, [client, kind]);

  it('ask_rep: a promised_answer task with the question, a notice, and the review row still open for the answer', async () => {
    const before = await noticesFor('assistant_question');
    const c = await customer();
    const { tools, commit } = await turnFor(c, 'Is there a maid room in G-101?');
    await tools.execute('ask_rep', { question: 'Does G-101 have a maid room?', project_id: PROJECT });
    await commit('I will check with the team.');
    const tasks = await tasksOf(c.client);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.d).toMatchObject({ followup_type: ['promised_answer'], followup_status: 'open', assistant_question: 'Does G-101 have a maid room?', call_list_badge: 'واتساب: سؤال من العميل' });
    expect(await noticesFor('assistant_question')).toBe(before + 1);
    const review = (await q<{ status: string; payload: Record<string, unknown> }>(`select status,payload from app_wa_agent_review where client_id=$1 and kind='question'`, [c.client]))[0]!;
    expect(review).toMatchObject({ status: 'open', payload: { question: 'Does G-101 have a maid room?', task_id: tasks[0]!.id } });
  });

  it('book_visit: an appointment booking call due now, labelled with the asked time, and no booking', async () => {
    const c = await customer();
    const day = new Date(Date.now() + 86400_000 + 3 * 3600_000).toISOString().slice(0, 10);
    const { tools, commit } = await turnFor(c, 'I want to visit tomorrow at 5 pm');
    await tools.execute('book_visit', { project_id: PROJECT, at: `${day}T17:00:00+03:00`, customer_evidence: 'I want to visit tomorrow at 5 pm' });
    await commit('I asked the team to confirm.');
    const tasks = await tasksOf(c.client);
    expect(tasks).toHaveLength(1);
    const d = tasks[0]!.d;
    expect(d.followup_type).toEqual(['appointment_booking_call']);
    expect(Date.parse(String(d.scheduled_datetime))).toBeLessThanOrEqual(Date.now() + 1000);
    expect(Date.parse(String(d.assistant_visit_at))).toBe(Date.parse(`${day}T17:00:00+03:00`));
    expect(d.call_list_badge).toBe(`واتساب: طلب زيارة ${day} 17:00 · Synthetic Gardens`);
    expect(await scalar(`select count(*)::int from records r join models m on m.id=r.model_id and m.name='appointments' where r.data->>'client_id'=$1`, [c.client])).toBe(0);
  });

  it('book_visit: an open call task is brought forward and labelled, not doubled', async () => {
    const c = await customer();
    const open = await insert('followups', { client_id: c.client, followup_type: ['evening_intro_call'], followup_status: 'scheduled', scheduled_datetime: new Date(Date.now() + 4 * 86400_000).toISOString() });
    // The next Sunday in Riyadh, so «Sunday at 6» names the requested day and hour.
    const riyadh = new Date(Date.now() + 3 * 3_600_000);
    const day = new Date(Date.UTC(riyadh.getUTCFullYear(), riyadh.getUTCMonth(), riyadh.getUTCDate() + ((7 - riyadh.getUTCDay()) % 7 || 7))).toISOString().slice(0, 10);
    const { tools, commit } = await turnFor(c, 'Can I visit on Sunday at 6?');
    await tools.execute('book_visit', { project_id: PROJECT, at: `${day}T18:00:00+03:00`, customer_evidence: 'Can I visit on Sunday at 6?' });
    await commit();
    const tasks = await tasksOf(c.client);
    expect(tasks.map((t) => t.id)).toEqual([open]);
    expect(Date.parse(String(tasks[0]!.d.scheduled_datetime))).toBeLessThanOrEqual(Date.now() + 1000);
    expect(String(tasks[0]!.d.call_list_badge)).toMatch(/طلب زيارة/);
    expect((await reviewOf(c.client, 'visit_request')).task_id).toBe(open);
  });

  it('change_visit: an appointment confirmation call naming the appointment and the change', async () => {
    const c = await customer();
    const appt = await insert('appointments', { client_id: c.client, project_id: PROJECT, appointment_date: new Date(Date.now() + 3 * 86400_000).toISOString(), appointment_status: 'scheduled' });
    const before = (await tasksOf(c.client)).map((t) => t.id);
    const { tools, commit } = await turnFor(c, 'Please cancel my visit');
    await tools.execute('change_visit', { appointment_id: appt, change: 'cancel', customer_evidence: 'Please cancel my visit' });
    await commit('I asked the team.');
    const added = (await tasksOf(c.client)).filter((t) => !before.includes(t.id));
    expect(added).toHaveLength(1);
    expect(added[0]!.d).toMatchObject({ followup_type: ['appointment_confirmation_call'], appointment_id: appt, assistant_visit_change: 'cancel' });
    expect(String(added[0]!.d.call_list_badge)).toMatch(/طلب إلغاء موعد/);
    expect(await scalar('select data->>\'appointment_status\' from records where id=$1', [appt])).toBe('scheduled');
  });

  it('record_visit: a call after the visit, labelled with the reported time', async () => {
    const c = await customer();
    const { tools, commit } = await turnFor(c, 'I visited the project yesterday at 4 pm');
    const yesterday = new Date(Date.now() - 86400_000 + 3 * 3600_000).toISOString().slice(0, 10);
    await tools.execute('record_visit', { project_id: PROJECT, at: `${yesterday}T16:00:00+03:00`, customer_evidence: 'I visited the project yesterday at 4 pm' });
    await commit();
    const tasks = await tasksOf(c.client);
    expect(tasks.map((t) => t.d.followup_type)).toEqual([['follow_up_call_after_visit']]);
    expect(String(tasks[0]!.d.call_list_badge)).toContain(`${yesterday} 16:00`);
  });

  it('record_visit: a past visit the customer reports needs no earlier visit talk; book_visit still does', async () => {
    const c = await customer();
    const said = 'زرت المشروع أمس الساعة ٦ وعجبتني الشقق';
    const { tools, commit } = await turnFor(c, said);
    const yesterday = new Date(Date.now() - 86400_000 + 3 * 3600_000).toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 86400_000 + 3 * 3600_000).toISOString().slice(0, 10);
    await expect(tools.execute('book_visit', { project_id: PROJECT, at: `${tomorrow}T18:00:00+03:00`, customer_evidence: said })).rejects.toThrow(/Visit intent required/);
    await tools.execute('record_visit', { project_id: PROJECT, at: `${yesterday}T18:00:00+03:00`, customer_evidence: said });
    await commit();
    const tasks = await tasksOf(c.client);
    expect(tasks.map((t) => t.d.followup_type)).toEqual([['follow_up_call_after_visit']]);
    expect(String(tasks[0]!.d.call_list_badge)).toContain(`${yesterday} 18:00`);
  });

  it('reserve_request: the rep task and the review item name the unit code', async () => {
    const c = await customer();
    const { tools, commit } = await turnFor(c, 'ابي احجز G-102');
    await tools.execute('search', { project_id: PROJECT, unit_code: 'G-102' });
    await tools.execute('reserve_request', { project_id: PROJECT, unit_id: U2, customer_evidence: 'ابي احجز G-102' });
    await commit();
    const review = await reviewOf(c.client, 'reserve_request');
    expect(review.unit_code).toBe('G-102');
    const task = (await q<{ d: Record<string, unknown> }>('select data d from records where id=$1', [review.task_id]))[0]!.d;
    expect(task.assistant_reserve_unit_code).toBe('G-102');
    expect(String(task.call_list_badge)).toContain('طلب حجز G-102');
  });

  it('the reservation rule files the request for a unit the customer names, with no model call', async () => {
    const c = await customer();
    await (await turnFor(c, 'عجبتني الشقة G-103')).commit('ممتاز.');
    const { ctx, job } = await turnFor(c, 'ابي أحجزها، كيف الطريقة؟');
    const plan = await planAgentTurn({ ...ctx, language: 'ar' }, async () => { throw new Error('The model must not be called'); });
    expect(plan.model_used).toBe(false);
    expect(plan.actions.map((a) => a.kind)).toEqual(['reserve_request', 'handoff']);
    await service(() => call('app_wa_agent_commit', job.id, job.token, { reply: plan.reply, actions: plan.actions, language: 'ar' }));
    const req = await q<{ unit_id: string; source: string }>('select unit_id,source from app_reservation_requests where client_id=$1', [c.client]);
    expect(req).toEqual([{ unit_id: U3, source: 'whatsapp_assistant' }]);
    expect((await reviewOf(c.client, 'reserve_request')).unit_code).toBe('G-103');
    const task = (await tasksOf(c.client)).find((t) => t.d.assistant_reserve_unit_code === 'G-103');
    expect(String(task?.d.call_list_badge)).toContain('طلب حجز G-103');
  });

  it('the reservation rule without a unit, or with a sold one, hands over as before', async () => {
    const c = await customer();
    const { ctx } = await turnFor(c, 'ابي احجز G-104');
    const plan = await planAgentTurn({ ...ctx, language: 'ar' }, async () => { throw new Error('The model must not be called'); });
    expect(plan.actions.map((a) => a.kind)).toEqual(['handoff']);
  });

  it('financing: a Sakani or loan question gets the estimate and one financing follow-up for the rep; a bare monthly question none', async () => {
    const c = await customer();
    const said = 'أنا مستفيد سكني، أقدر آخذ تمويل؟ وكم القسط الشهري تقريباً على G-101؟';
    const first = await turnFor(c, said);
    await first.tools.execute('financing_estimate', { unit_id: U1 });
    expect(first.tools.actions).toEqual([{ kind: 'financing', customer_evidence: said }]);
    await first.commit('هذا تقدير، وأهلية سكني ومبلغ التمويل يحددها البنك. زميلنا بيتابع معك خطوات التمويل.');
    const second = await turnFor(c, 'طيب والتمويل من بنك ثاني؟');
    await second.tools.execute('financing_estimate', { unit_id: U1, years: 20 });
    await second.commit('Done.');
    const tasks = await tasksOf(c.client);
    expect(tasks.map((t) => t.d.followup_type)).toEqual([['financing_follow_up']]);
    expect(tasks[0]!.d.assistant_financing).toBe(true);
    expect(String(tasks[0]!.d.call_list_badge)).toContain('سؤال تمويل');
    expect(await scalar('select status from app_wa_agent_conversations where chat_wid=$1', [c.chat])).toBe('active');
    const other = await customer();
    const bare = await turnFor(other, 'How much monthly for G-101?');
    await bare.tools.execute('financing_estimate', { unit_id: U1 });
    expect(bare.tools.actions).toEqual([]);
  });

  it('lead_status not_now: the check-in task carries the date the customer named', async () => {
    const c = await customer();
    const said = 'بس مو الحين، يمكن بعد ٣ شهور';
    const { tools, commit } = await turnFor(c, said);
    const later = new Date(Date.now() + 90 * 86400_000).toISOString().slice(0, 10);
    await tools.execute('lead_status', { status: 'not_now', reason: 'Later', recontact_at: later, customer_evidence: said });
    await commit();
    const review = await reviewOf(c.client, 'lead_status');
    const task = (await q<{ d: Record<string, unknown> }>('select data d from records where id=$1', [review.task_id]))[0]!.d;
    expect(task.assistant_recontact_at).toBe(later);
    expect(String(task.scheduled_datetime).slice(0, 10)).toBe(later);
  });

  it('lead_status: proposes the Sales result a rep would record, and a hot lead notifies the rep', async () => {
    const before = await noticesFor('assistant_hot_lead');
    const c = await customer();
    const { tools, commit } = await turnFor(c, 'I am ready, I want to buy this month');
    await tools.execute('lead_status', { status: 'hot', reason: 'Buying this month', customer_evidence: 'I am ready, I want to buy this month' });
    await commit();
    expect((await reviewOf(c.client, 'lead_status')).suggested_outcome).toBe('interested');
    expect(await noticesFor('assistant_hot_lead')).toBe(before + 1);
    // Scenario lab N6: the rep gets a call due now in the work queue, not only a notice.
    const tasks = await tasksOf(c.client);
    expect(tasks.map((t) => t.d.followup_type)).toEqual([['appointment_booking_call']]);
    expect(tasks[0]!.d.assistant_hot_lead).toBe(true);
    expect(Date.parse(String(tasks[0]!.d.scheduled_datetime))).toBeLessThanOrEqual(Date.now() + 1000);
    expect((await reviewOf(c.client, 'lead_status')).task_id).toBe(tasks[0]!.id);
  });

  it('the visit-day reminder writes the time only, 12-hour, in the company time zone', async () => {
    const c = await customer();
    await (await turnFor(c, 'Hello')).commit('Welcome.');
    const at = new Date(Date.now() + 86400_000);
    at.setUTCHours(11, 40, 0, 0); // 14:40 in Riyadh
    const appt = await insert('appointments', { client_id: c.client, project_id: PROJECT, appointment_date: at.toISOString(), appointment_status: 'scheduled' });
    await q(`insert into app_customer_outbox(workspace_id,kind,channel,company_number,customer_phone,template,payload,dedupe_key,client_id,source_id,scheduled_for)
      values($1,'appointment_reminder','whatsapp','+966500000000','+966500000001','appointment_reminder',$2,$3,$4,$5,now()-interval '1 minute')`,
      [await SALES(), JSON.stringify({ appointment_id: appt, appointment_date: at.toISOString(), message_ar: 'نذكّرك بموعد زيارتك اليوم في {{project}} الساعة {{time}}', message_en: 'Reminder: {{project}} at {{time}}' }), `t:${crypto.randomUUID()}`, c.client, appt]);
    await policy({ followups: { enabled: false, gaps_days: [1], appointment_reminders: true } });
    await service(() => call('app_wa_agent_followup_tick'));
    // This chat is in English, so the English line goes out.
    const text = await scalar<string>(`select payload->>'text' from app_wa_agent_outbox where chat_wid=$1 and payload->>'followup'='true' order by created_at desc limit 1`, [c.chat]);
    expect(text).toBe('Reminder: Synthetic Gardens at 2:40 pm');
    // The Arabic line, as an Arabic chat gets it: «… الساعة 2:40 مساءً», never the date or 24-hour time.
    expect(await scalar('select app_private.wa_agent_clock($1,$2)', [at.toISOString(), 'ar'])).toBe('2:40 مساءً');
    const morning = new Date(at); morning.setUTCHours(6, 5);
    expect(await scalar('select app_private.wa_agent_clock($1,$2)', [at.toISOString(), 'en'])).toBe('2:40 pm');
    expect(await scalar('select app_private.wa_agent_clock($1,$2)', [morning.toISOString(), 'en'])).toBe('9:05 am');
    expect(await scalar('select app_private.wa_agent_clock($1,$2)', [morning.toISOString(), 'ar'])).toBe('9:05 صباحاً');
    await policy({ followups: { enabled: false, gaps_days: [1], appointment_reminders: false } });
  });

  it('the timer wakes for a due appointment reminder or after-visit message, only under its switch', async () => {
    const c = await customer();
    await (await turnFor(c, 'Hello')).commit('Welcome.');
    await db.exec(`update app_wa_agent_outbox set status='cancelled' where status in ('pending','sending');
      update app_wa_agent_jobs set status='done' where status in ('queued','running');
      update app_customer_outbox set status='cancelled' where status='held_capability_off';
      update app_wa_agent_tick_state set followups_checked_at=null, sending_off_until=null;`);
    const due = () => service(() => call('app_wa_agent_due')) as Promise<boolean>;
    await policy({ followups: { enabled: false, gaps_days: [1], appointment_reminders: false, after_visit: false } });
    expect(await due()).toBe(false);
    const ws = await SALES();
    await q(`insert into app_customer_outbox(workspace_id,kind,channel,company_number,customer_phone,template,payload,dedupe_key,client_id,source_id,scheduled_for)
      values($1,'appointment_reminder','whatsapp','+966500000000','+966500000001','appointment_reminder','{}',$2,$3,$4,now()-interval '1 minute')`, [ws, `t:${crypto.randomUUID()}`, c.client, crypto.randomUUID()]);
    expect(await due()).toBe(false); // reminders switched off
    await policy({ followups: { enabled: false, gaps_days: [1], appointment_reminders: true, after_visit: false } });
    expect(await due()).toBe(true);
    await db.exec(`update app_customer_outbox set status='cancelled' where status='held_capability_off'`);
    await q(`insert into app_customer_outbox(workspace_id,kind,channel,company_number,customer_phone,template,payload,dedupe_key,client_id,source_id,scheduled_for)
      values($1,'sequence_step','whatsapp','+966500000000','+966500000001','assistant_after_visit','{"sequence":"assistant_after_visit"}',$2,$3,$4,now()-interval '1 minute')`, [ws, `t:${crypto.randomUUID()}`, c.client, crypto.randomUUID()]);
    expect(await due()).toBe(false); // after-visit switched off
    await policy({ followups: { enabled: false, gaps_days: [1], appointment_reminders: false, after_visit: true } });
    expect(await due()).toBe(true);
    await db.exec(`update app_customer_outbox set status='cancelled' where status='held_capability_off'`);
    await policy({ followups: { enabled: false, gaps_days: [1], appointment_reminders: false, after_visit: false } });
  });
});

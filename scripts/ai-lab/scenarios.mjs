#!/usr/bin/env node
// Scenario lab (10 Dec 2026): run scripted customer scenarios through the REAL WhatsApp agent turn
// (runtime.runClaimedAgent: context SQL, planAgentTurn with its tools and guards, app_wa_agent_commit) on a
// throwaway PGlite database with the real migration chain, the v2 migrations and the company's real catalogue.
// Every action really lands: outbox rows are delivered (captured, not sent to WhatsApp), review rows, tasks,
// opt-outs and follow-ups are read back from the database. Time jumps move the rows' own timestamps back,
// then the follow-up tick runs, so reminders, after-visit messages and nudges really fire.
//
// The scenarios file is local and outside the repo (real project names): it exports
//   export default [{ id, title, steps: [ ...step ], expect?: (db) => [...] }]
// Steps:
//   { customer: 'text' }                 a customer message, then one agent turn, then delivery
//   { rep_answers: 'text' }              the client's rep answers the agent's latest open question in the app
//   { rep_says: 'text' }                 a rep writes in the chat by hand (the agent must go quiet)
//   { resume: true }                     a person hands the chat back to the agent
//   { appointment: { project, in_hours } } the team books an appointment for the client (sales records)
//   { advance_hours: N }                 move every waiting time N hours closer, then run the follow-up tick and deliver
//   { check: 'name' }                    record a named snapshot of the database for the report
//
// Usage (repo root):
//   node scripts/ai-lab/scenarios.mjs --scenarios D:/…/scenarios.mjs --fake-model            # $0 plumbing check
//   APP_ANTHROPIC_API_KEY=… node scripts/ai-lab/scenarios.mjs --scenarios … --only B1,B2 --max-usd 3
// Output: <out>/<tag>/<id>.json per scenario + summary.json. Model: config/whatsapp-agent.json (Opus).
import Anthropic from '@anthropic-ai/sdk';
import { trackedAnthropic } from '../lib/aiUsage.mjs';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { bootAssistantDatabase, PEOPLE, uuid } from '../lib/assistant-database.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]] : acc), []));
const liveConfig = JSON.parse(readFileSync(join(ROOT, 'config', 'whatsapp-agent.json'), 'utf8'));
const fake = args['fake-model'] === true;
const model = fake ? 'fake' : String(args.model || liveConfig.model);
const tag = String(args.tag || (fake ? 'dry' : model));
const maxUsd = Number(args['max-usd'] ?? 2);
const OUT = join(String(args.out || 'D:/wassel-dammam/ai-lab-out/scenarios'), tag);
const RECORDS = String(args.records || 'D:/wassel-dammam/ai-lab-out/real-catalog/records.json');
const FILES = String(args.files || 'D:/wassel-dammam/crm-data/export/files.csv');
if (!args.scenarios) throw new Error('Give --scenarios <file.mjs> (local, outside the repo).');
const scenarios = (await import(pathToFileURL(resolve(String(args.scenarios))).href)).default
  .filter((s) => !args.only || String(args.only).split(',').includes(s.id));

// ---------- money: same table as replay.mjs
const PRICES = { 'claude-opus-5-5': [4, 20, 0.2, 5], 'claude-sonnet-5-5': [2, 10, 0.1, 2.5], 'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125] };
let spent = 0;
const charge = (m, u = {}) => { const p = PRICES[m]; const c = ((u.input_tokens || 0) * p[0] + (u.output_tokens || 0) * p[1] + (u.cache_read_input_tokens || 0) * p[2] + (u.cache_creation_input_tokens || 0) * p[3]) / 1e6; spent += c; return c; };
const headroom = (m) => (60_000 * PRICES[m][0] + 2_000 * PRICES[m][1]) / 1e6;
let client = null;
if (!fake) {
  const key = process.env.APP_ANTHROPIC_API_KEY;
  if (!key) throw new Error('Set APP_ANTHROPIC_API_KEY in the shell (never printed), or use --fake-model.');
  client = trackedAnthropic(new Anthropic({ apiKey: key, maxRetries: 8, timeout: 180_000 }), {
    area: 'sales', callSite: 'scripts/ai-lab/scenarios', operation: 'ai_lab', feature: 'whatsapp_assistant',
    meta: { run_kind: 'operator_script', wassel_own: 'true' },
  });
}
const cacheConversation = (messages) => {
  if (!messages.length) return messages;
  const out = messages.slice(); const last = out[out.length - 1];
  const blocks = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : last.content.slice();
  if (!blocks.length) return messages;
  blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: { type: 'ephemeral' } };
  out[out.length - 1] = { ...last, content: blocks };
  return out;
};
function generator(sink) {
  if (fake) return async (request) => {
    sink.calls += 1;
    const toolDone = request.messages.some((m) => Array.isArray(m.content) && m.content.some((b) => b.type === 'tool_result'));
    if (!toolDone) return { content: [{ type: 'tool_use', id: `fake-${sink.calls}`, name: 'search', input: {} }], usage: {} };
    return { content: [{ type: 'text', text: 'حياك الله، وش الميزانية اللي تناسبك؟' }], usage: {} };
  };
  return async (request) => {
    if (spent + headroom(model) > maxUsd) throw Object.assign(new Error(`Budget cap $${maxUsd} reached (spent $${spent.toFixed(3)})`), { budget: true });
    const req = { model, max_tokens: 4000, system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }], tools: request.tools, messages: cacheConversation(request.messages) };
    if (/-5-5$/.test(model)) req.output_config = { effort: liveConfig.effort || 'low' };
    const r = await client.messages.create(req);
    sink.calls += 1; sink.cost += charge(model, r.usage);
    sink.tools.push(...r.content.filter((b) => b.type === 'tool_use').map((b) => ({ name: b.name, input: b.input })));
    if (r.stop_reason === 'refusal' || r.stop_reason === 'max_tokens') throw new Error(`Model stopped: ${r.stop_reason}`);
    return { content: r.content.map((b) => b.type === 'text' ? { type: 'text', text: b.text } : b.type === 'tool_use' ? { type: 'tool_use', id: b.id, name: b.name, input: b.input } : { type: 'other', block: b }), usage: r.usage };
  };
}

// ---------- the database
const LINE = 'app_sales';
const COMPANY_PHONE = '+966500000000';
const db = await bootAssistantDatabase(ROOT + '/');
const q = async (sql, a = []) => (await db.query(sql, a)).rows;
const one = async (sql, a = []) => Object.values((await q(sql, a))[0] ?? { v: null })[0];
const j = (v) => (v && typeof v === 'object' ? JSON.stringify(v) : v);
const asService = async (run) => { await db.exec('SET ROLE service_role'); try { return await run(); } finally { await db.exec('RESET ROLE'); } };
const asUser = async (user, run) => { await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`); try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); } };
const call = (name, ...a) => one(`select public.${name}(${a.map((_, i) => `$${i + 1}`).join(',')})`, a.map(j));
const modelId = (name) => one('select id from models where name=$1', [name]);
const insert = async (name, data, id = crypto.randomUUID()) => { await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, await modelId(name), JSON.stringify(data)]); return id; };

// The migrations outside the shared test chain, in file order (tick, block reasons, every v2 one).
const migrations = readdirSync(join(ROOT, 'supabase/migrations')).sort();
const EXTRA = ['_wa_agent_tick.sql', '_whatsapp_line_orders.sql', '_whatsapp_phone_reminder.sql', '_whatsapp_line_failure_kind.sql', '_whatsapp_line_restrictions.sql', '_whatsapp_agent_block_reasons.sql', '_reservation_requests.sql'];
await db.exec(`CREATE TABLE IF NOT EXISTS public.app_project_payment_plans (project_id uuid PRIMARY KEY, plans jsonb NOT NULL DEFAULT '[]', updated_at timestamptz DEFAULT now(), updated_by uuid);
  CREATE TABLE IF NOT EXISTS public.app_project_buildings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL, name text NOT NULL, phase text, floors integer, handover_date date, sort integer NOT NULL DEFAULT 0, created_at timestamptz DEFAULT now());
  CREATE TABLE IF NOT EXISTS public.app_project_messages (project_id uuid PRIMARY KEY, body_ar text, body_en text, file_ids uuid[] NOT NULL DEFAULT '{}', source text, updated_at timestamptz DEFAULT now(), updated_by uuid);
  ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS reference text, ADD COLUMN IF NOT EXISTS media_file_id text;
  CREATE TABLE IF NOT EXISTS public.chat_message_projects (message_wid text PRIMARY KEY, chat_wid text NOT NULL, project_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE IF NOT EXISTS public.client_project_interest (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid NOT NULL, project_id uuid NOT NULL, source text NOT NULL, score integer, chat_wid text, suggestion_id uuid, detected_at timestamptz NOT NULL DEFAULT now(), portal_done_at timestamptz, portal_result jsonb, officer_done_at timestamptz, officer_result jsonb);
  CREATE TABLE IF NOT EXISTS public.app_site_leads (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid, data jsonb);
  CREATE TABLE IF NOT EXISTS public.file_links (file_id uuid NOT NULL, record_id uuid NOT NULL);
  ALTER TABLE public.files ADD COLUMN IF NOT EXISTS primary_category text, ADD COLUMN IF NOT EXISTS title text, ADD COLUMN IF NOT EXISTS size_bytes bigint;
  CREATE OR REPLACE FUNCTION app_private.call_task_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS $f$ SELECT ARRAY['appointment_booking_call','follow_up_call_after_visit','evening_intro_call','promised_answer','no_show_recovery_call','missed_call_callback','appointment_confirmation_call','same_day_appointment_confirmation'] $f$;
  CREATE SCHEMA IF NOT EXISTS vault; CREATE TABLE IF NOT EXISTS vault.decrypted_secrets(name text PRIMARY KEY, decrypted_secret text);
  CREATE SCHEMA IF NOT EXISTS net; CREATE TABLE IF NOT EXISTS public.net_posts(url text, headers jsonb, body jsonb);
  CREATE OR REPLACE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000) RETURNS bigint LANGUAGE sql AS $$ INSERT INTO public.net_posts VALUES (url, headers, body); SELECT 1::bigint $$;`);
await db.exec(`CREATE OR REPLACE FUNCTION app_private.pm_property_contact(uuid,text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$; ALTER TABLE app_whatsapp_connections ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'waha', ADD COLUMN IF NOT EXISTS owner_user_id uuid;`);
const loaded = [];
for (const name of migrations) {
  const extra = EXTRA.some((s) => name.endsWith(s)) || (name >= '20261209300000' && /_wa_agent_/.test(name) && !name.endsWith('_wa_agent_settings_simple.sql'));
  if (!extra) continue;
  await db.exec(readFileSync(join(ROOT, 'supabase/migrations', name), 'utf8'));
  loaded.push(name);
}
await db.exec(`INSERT INTO app_whatsapp_connections(session_name,expected_phone,purpose,pairing_enabled,paired_phone,inbound_enabled) VALUES ('${LINE}','${COMPANY_PHONE}','sales',true,'${COMPANY_PHONE}',true)`);
{
  const sales = await one(`select id from app_workspaces where kind='sales'`);
  const roleId = async (key) => one('select id from app_workspace_roles where workspace_id=$1 and key=$2', [sales, key]);
  await asUser(PEOPLE.owner, async () => {
    await one('select public.app_access_save($1,$2,$3)', [sales, 'member_save', JSON.stringify({ user_id: PEOPLE.manager, role_ids: [await roleId('manager')] })]);
    await one('select public.app_access_save($1,$2,$3)', [sales, 'member_save', JSON.stringify({ user_id: PEOPLE.agent, role_ids: [await roleId('agent')] })]);
  });
}
// The real catalogue, loaded as real-catalog.mjs does.
{
  const recs = JSON.parse(readFileSync(RECORDS, 'utf8'));
  const ours = new Set(recs.filter((r) => r.model === 'our_projects').map((r) => r.data.project).filter(Boolean));
  const pid = (x) => (typeof x === 'string' ? x : x?.id ?? null);
  const projects = recs.filter((r) => r.model === 'all_projects' && ours.has(r.id));
  const units = recs.filter((r) => r.model === 'units' && ours.has(pid(r.data.project_id)));
  await db.exec(`SET app.inventory_action = 'on'`);
  for (const [name, rows] of [['all_projects', projects], ['units', units]]) {
    const m = await modelId(name);
    for (let i = 0; i < rows.length; i += 500) {
      const part = rows.slice(i, i + 500).map((r) => ({ id: r.id, data: r.data, version: r.version }));
      await q(`insert into records(id,model_id,data,version) select (x->>'id')::uuid,$1,x->'data',coalesce((x->>'version')::int,1) from jsonb_array_elements($2::jsonb) x`, [m, JSON.stringify(part)]);
    }
  }
  await db.exec(`ALTER TABLE public.files ADD COLUMN IF NOT EXISTS primary_category text`);
  const t = readFileSync(FILES, 'utf8'); const rows = []; let f = []; let v = ''; let inq = false;
  for (let i = 0; i < t.length; i++) { const c = t[i]; if (inq) { if (c === '"') { if (t[i + 1] === '"') { v += '"'; i++; } else inq = false; } else v += c; } else if (c === '"') inq = true; else if (c === ',') { f.push(v); v = ''; } else if (c === '\n') { f.push(v); rows.push(f); f = []; v = ''; } else if (c !== '\r') v += c; }
  const head = rows.shift(); const col = (n) => head.indexOf(n);
  const want = new Set([...projects.flatMap((p) => [p.data.main_image, ...(Array.isArray(p.data.project_images) ? p.data.project_images : [])]), ...units.map((u) => u.data.unit_plan)].filter(Boolean));
  for (const r of rows) if (want.has(r[col('id')])) await q('insert into files(id,mime_type,storage_bucket,status,primary_category) values($1,$2,$3,$4,$5) on conflict do nothing', [r[col('id')], r[col('mime_type')], r[col('storage_bucket')], r[col('status')], r[col('primary_category')]]).catch(() => {});
  await q(`select app_private.wa_agent_enable_all_projects()`);
  const src = (await q(`select pg_get_functiondef('app_private.wa_agent_catalog()'::regprocedure) d`))[0].d;
  if (src.includes('IF n>')) await db.exec(src.replace(/IF n>\d+ THEN/, 'IF n>50000 THEN'));
}
// The assistant on, any hour, with follow-ups, reminders and after-visit messages on.
{
  const followups = { enabled: true, gaps_days: [1, 3, 7], appointment_reminders: true, after_visit: true };
  await q(`update app_wa_agent_policy set runtime_enabled=true, config=config||$1::jsonb`, [JSON.stringify({ mode: 'on', schedule_mode: 'always', max_turns: 40, followups, financing_estimates: true })]);
  await q(`select app_private.wa_agent_followups_store($1::jsonb,$2)`, [JSON.stringify(followups.gaps_days), PEOPLE.manager]).catch((e) => console.error('followups store:', e.message));
}
// Sales: the day-of WhatsApp visit reminder goes out by itself ("auto"), not as a task for the rep.
await q(`update app_sales_policy set catalog=jsonb_set(catalog,'{appointment,reminders}',(select jsonb_agg(case when r->>'key'='day_whatsapp' then r||'{"mode":"auto"}'::jsonb else r end) from jsonb_array_elements(catalog->'appointment'->'reminders') r))`).catch((e) => console.error('reminder auto:', e.message));
const hasFn = async (name) => Number(await one(`select count(*) from pg_proc where proname=$1`, [name])) > 0;
if (!(await hasFn('app_company_profile_public'))) {
  await db.exec(`CREATE FUNCTION public.app_company_profile_public() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"name_ar":"الشركة","name_en":"The Company"}'::jsonb $$; GRANT EXECUTE ON FUNCTION public.app_company_profile_public() TO service_role;`);
}

// A Supabase-shaped client over PGlite, rpc only (all the turn's database work goes through rpc).
const svc = {
  async rpc(name, params = {}) {
    const keys = Object.keys(params);
    try {
      const data = await asService(() => one(`select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(',')})`, keys.map((k) => j(params[k]))));
      return { data, error: null };
    } catch (e) { if (process.env.LAB_DEBUG) console.error(`rpc ${name}:`, e.message); return { data: null, error: { message: e.message } }; }
  },
};

// ---------- the real turn code, loaded as the server runs it
const server = await createServer({ root: ROOT, configFile: false, envFile: false, logLevel: 'silent', resolve: { alias: { '@': resolve(ROOT, 'src') } }, optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true }, appType: 'custom' });
const runtime = await server.ssrLoadModule('/api/_lib/appAgent/runtime.ts');

// ---------- a scenario's customer, chat and moves
let seq = 0;
async function newCustomer(s) {
  const n = ++seq;
  const digits = `9665${String(80000000 + n)}`;
  const clientId = await insert('clients', { client_name: s.client_name || `عميل تجربة ${n}`, phone_number: `+${digits}`, initial_action: 'none', client_owner: PEOPLE.agent, ...(s.client || {}) });
  const chat = `${digits}@c.us`;
  const record = await insert('chats', { client_link: clientId, wid: chat });
  return { clientId, chat, record, digits };
}
async function message(c, flow, body, source = null, kind = 'text') {
  const id = `m-${crypto.randomUUID()}`;
  await q('insert into chat_messages(id,device_id,chat_wid,conversation_record_id,flow,kind,body,transcript,date,send_source) values($1,$2,$3,$4,$5,$6,$7,$8,now(),$9)', [id, LINE, c.chat, c.record, flow, kind, kind === 'audio' ? '' : body, kind === 'audio' ? body : null, source]);
  return id;
}
/** Deliver every pending outbox row of this chat as the worker would (captured here, never sent). */
async function deliver(c, log) {
  const sent = [];
  await q(`update app_wa_agent_outbox set status='cancelled' where status='pending' and chat_wid<>$1`, [c.chat]);
  for (let i = 0; i < 30; i++) {
    const d = await asService(() => call('app_wa_agent_delivery_claim'));
    if (!d) break;
    const row = (await q('select payload from app_wa_agent_outbox where id=$1', [d.id]))[0];
    const payload = row?.payload ?? d.payload ?? {};
    const wid = `ai-${crypto.randomUUID()}`;
    const body = payload.kind === 'text' ? payload.text : payload.kind === 'project' ? `[project ${payload.project_id} units ${(payload.unit_ids || []).join(',')}]` : `[media ${payload.source || ''} file ${payload.file_id}]`;
    await q('insert into chat_messages(id,device_id,chat_wid,conversation_record_id,flow,kind,body,date,send_source) values($1,$2,$3,$4,$5,$6,$7,now(),$8)', [wid, LINE, c.chat, c.record, 'out', payload.kind === 'media' ? 'image' : 'text', body, 'ai']);
    await asService(() => call('app_wa_agent_delivery_finish', d.id, d.token, wid, false));
    sent.push({ kind: payload.kind, text: payload.text, project_id: payload.project_id, unit_ids: payload.unit_ids, file_id: payload.file_id, source: payload.source, followup: payload.followup === true, handoff_ack: payload.handoff_ack === true });
  }
  log.push(...sent.map((x) => ({ sent: x })));
  return sent;
}
async function agentTurn(c, sink) {
  await q(`update app_wa_agent_jobs set run_after=now()-interval '1 second' where chat_wid=$1 and status='queued'`, [c.chat]);
  const job = await asService(() => call('app_wa_agent_claim'));
  if (!job) return { ran: false };
  const before = { calls: sink.calls, cost: sink.cost, tools: sink.tools.length };
  let result; let error = null;
  try { result = await runtime.runClaimedAgent(svc, job, generator(sink), async () => '{}'); } catch (e) { error = e.message; if (e.budget) throw e; }
  return { ran: true, result, error, calls: sink.calls - before.calls, cost: +(sink.cost - before.cost).toFixed(4), tools: sink.tools.slice(before.tools) };
}
/** Everything a rep would see about this client, straight from the tables. */
async function snapshot(c) {
  const review = await q(`select kind,status,payload,answer from app_wa_agent_review where chat_wid=$1 order by created_at`, [c.chat]).catch(() => []);
  const tasks = await q(`select r.data from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'client_id'=$1`, [c.clientId]);
  const conv = (await q(`select status,turns from app_wa_agent_conversations where chat_wid=$1`, [c.chat]))[0] ?? null;
  const outbox = await q(`select kind,status,scheduled_for,cancel_reason,payload->>'reminder' reminder from app_customer_outbox where client_id=$1 order by scheduled_for`, [c.clientId]).catch(() => []);
  const optOut = Number(await one(`select count(*) from app_whatsapp_opt_outs where chat_wid=$1`, [c.chat]).catch(() => 0));
  const reservations = await q(`select status,unit_id,task_id is not null has_task from app_reservation_requests where client_id=$1`, [c.clientId]).catch(() => []);
  const client = (await q(`select data->>'client_status' status, data->>'client_stage' stage from records where id=$1`, [c.clientId]))[0];
  return { client, reservations, conversation: conv, review: review.map((r) => ({ kind: r.kind, status: r.status, payload: r.payload, answer: r.answer })), tasks: tasks.map((t) => ({ type: t.data.followup_type, note: (t.data.notes ?? t.data.description ?? t.data.task_note ?? '').toString().slice(0, 160), reason: t.data.assistant_handover_reason, due: t.data.due_date ?? t.data.followup_date, status: t.data.task_status ?? t.data.status, title: t.data.title ?? t.data.task_title })), followups: outbox, opted_out: optOut > 0 };
}
/** A time jump: every waiting row moves N hours closer, then the follow-up tick runs and its rows are delivered. */
async function advance(c, hours, log) {
  const iv = `${hours} hours`;
  await q(`update app_customer_outbox set scheduled_for=scheduled_for-$1::interval where client_id=$2 and status in ('held_capability_off','scheduled','pending')`, [iv, c.clientId]).catch((e) => log.push({ note: 'outbox shift: ' + e.message }));
  await q(`update app_wa_agent_conversations set last_inbound=last_inbound-$1::interval, resumed_at=resumed_at-$1::interval where chat_wid=$2`, [iv, c.chat]).catch(() => {});
  await q(`update chat_messages set date=date-$1::interval where chat_wid=$2`, [iv, c.chat]);
  await q(`update app_wa_agent_tick_state set followups_checked_at=null, sending_off_until=null`).catch(() => {});
  const due = await asService(() => call('app_wa_agent_due')).catch(() => null);
  const tick = await asService(() => call('app_wa_agent_followup_tick')).catch((e) => ({ error: e.message }));
  log.push({ advance_hours: hours, timer_would_wake: due, tick });
  await deliver(c, log);
}

// ---------- run
mkdirSync(OUT, { recursive: true });
const summary = { tag, model, started: new Date().toISOString(), migrations_loaded: loaded.length, scenarios: [] };
for (const s of scenarios) {
  const sink = { calls: 0, cost: 0, tools: [] };
  const c = await newCustomer(s);
  const log = [];
  let stopped = null;
  try {
    for (const step of s.steps) {
      if (step.customer !== undefined) {
        const id = await message(c, 'in', step.customer, null, step.kind || 'text');
        const enq = await asService(() => call('app_wa_agent_enqueue', LINE, id));
        log.push({ customer: step.customer, queued: enq?.queued ?? enq, blocked_by: enq?.blocked_by ?? enq?.reason ?? null });
        if (enq?.queued !== false) {
          const t = await agentTurn(c, sink);
          log.push({ turn: { ran: t.ran, committed: t.result?.committed, reason: t.result?.reason, error: t.error, calls: t.calls, cost: t.cost, tools: t.tools } });
          await deliver(c, log);
        }
      } else if (step.rep_answers !== undefined) {
        const open = (await q(`select id from app_wa_agent_review where chat_wid=$1 and kind='question' and status='open' order by created_at desc limit 1`, [c.chat]))[0];
        if (!open) { log.push({ rep_answers: step.rep_answers, error: 'no open question to answer' }); continue; }
        const r = await asUser(PEOPLE.agent, () => call('app_wa_agent_review', open.id, 'answer', step.rep_answers)).catch((e) => ({ error: e.message }));
        log.push({ rep_answers: step.rep_answers, result: r });
        const t = await agentTurn(c, sink);
        log.push({ turn: { trigger: 'colleague_answer', ran: t.ran, committed: t.result?.committed, error: t.error, calls: t.calls, cost: t.cost, tools: t.tools } });
        await deliver(c, log);
      } else if (step.rep_says !== undefined) {
        const id = await message(c, 'out', step.rep_says, 'human');
        const r = await asService(() => call('app_wa_agent_human', LINE, c.chat)).catch((e) => ({ error: e.message }));
        log.push({ rep_says: step.rep_says, message: id, human_mark: r });
      } else if (step.resume) {
        const r = await asUser(PEOPLE.manager, () => call('app_wa_agent_control', LINE, c.chat, 'resume')).catch((e) => ({ error: e.message }));
        log.push({ resume: r });
      } else if (step.appointment) {
        const project = await one(`select id from records where model_id=(select id from models where name='all_projects') and data->>'project_name' ilike $1 limit 1`, [`%${step.appointment.project}%`]);
        const at = new Date(Date.now() + (step.appointment.in_hours ?? 48) * 3600e3).toISOString();
        const id = await insert('appointments', { client_id: c.clientId, project_id: project, appointment_date: at, status: 'scheduled', sales_rep: PEOPLE.agent }).catch((e) => ({ error: e.message }));
        log.push({ appointment: { project, at, id } });
      } else if (step.visit) {
        const project = await one(`select id from records where model_id=(select id from models where name='all_projects') and data->>'project_name' ilike $1 limit 1`, [`%${step.visit.project}%`]);
        const id = await insert('visits', { client_id: c.clientId, project_id: project, scheduled_datetime: new Date().toISOString(), visit_status: 'completed', sales_rep: PEOPLE.agent }).catch((e) => ({ error: e.message }));
        log.push({ visit: { project, id } });
      } else if (step.advance_hours) {
        await advance(c, step.advance_hours, log);
      } else if (step.check) {
        log.push({ check: step.check, db: await snapshot(c) });
      }
    }
  } catch (e) { stopped = e.message; if (e.budget) { log.push({ stopped }); } else log.push({ error: e.stack?.split('\n').slice(0, 3).join(' | ') }); }
  const final = await snapshot(c);
  const rec = { id: s.id, title: s.title, cost: +sink.cost.toFixed(4), calls: sink.calls, log, final };
  writeFileSync(join(OUT, `${s.id}.json`), JSON.stringify(rec, null, 2));
  summary.scenarios.push({ id: s.id, title: s.title, cost: rec.cost, calls: rec.calls, stopped });
  console.log(`${s.id}  $${rec.cost.toFixed(3)}  calls ${rec.calls}  ${stopped ? 'STOPPED ' + stopped : ''}`);
  if (stopped && /Budget cap/.test(stopped)) break;
}
summary.spent = +spent.toFixed(4);
writeFileSync(join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(`spent $${spent.toFixed(3)} on ${summary.scenarios.length} scenarios -> ${OUT}`);
await server.close(); await db.close();

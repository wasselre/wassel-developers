// Local PGlite checks for 20261012160000_alkhoyool_overdue_tick_pending_only.sql.
// The previous sales_overdue_tick (from 20261010033907_alkhoyool_level_zero_monitoring.sql)
// and the new one run side by side on identical synthetic data and must remind
// exactly the same people, with the same keys, events and results. The new one
// must not call lz_notify or ws_supervisor for tasks already reminded.
// lz_notify mirrors the live function (20261012150200); the workspace helpers
// are stubbed to their contracts. The full Level Zero chain runs in
// test-level-zero-report-database.mjs. Synthetic data only.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const migration = suffix => readFileSync('supabase/migrations/' + readdirSync('supabase/migrations').find(n => n.endsWith(suffix)), 'utf8');
const monitoring = migration('_alkhoyool_level_zero_monitoring.sql');
const start = monitoring.indexOf('CREATE OR REPLACE FUNCTION alkhoyool_private.sales_overdue_tick');
// Ties on the due time were in no particular order; give the old one the same
// tie-break as the new one so results at the cap boundary compare exactly.
const ORDER = "ORDER BY (r.data->>'scheduled_datetime')::timestamptz LOOP";
const OLD = monitoring.slice(start, monitoring.indexOf('END $$;', start) + 'END $$;'.length).replace(ORDER, ORDER.replace(' LOOP', ', r.id LOOP'));
const NEW = migration('_alkhoyool_overdue_tick_pending_only.sql');
assert.ok(start > 0 && OLD.includes('ws_supervisor') && OLD.includes(', r.id LOOP'), 'previous function found');

const SUP = '00000000-0000-4000-8000-0000000000aa', FOLLOWUPS = '00000000-0000-4000-8000-0000000000f0';
const REPS = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003'];
const SCHEMA = `
CREATE SCHEMA alkhoyool_private;
CREATE TABLE public.models(id uuid PRIMARY KEY, name text);
INSERT INTO public.models VALUES ('${FOLLOWUPS}', 'followups');
CREATE TABLE public.records(id uuid PRIMARY KEY, model_id uuid, data jsonb NOT NULL);
CREATE TABLE public.alk_escalation_log(id bigserial PRIMARY KEY, workspace_id uuid, at timestamptz, kind text, user_id uuid, mode text, notified boolean,
  title_en text, title_ar text, body_en text, body_ar text, url text, dedupe_key text UNIQUE);
CREATE TABLE public.notifications(id bigserial PRIMARY KEY, user_id uuid, workspace text, kind text, title_ar text, title_en text, body_ar text, body_en text,
  url text, dedupe_key text, created_at timestamptz);
CREATE UNIQUE INDEX notifications_dedupe_idx ON public.notifications(dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE TABLE public.alk_next_action_events(id bigserial PRIMARY KEY, at timestamptz, client_id uuid, task_id uuid, kind text, rule text, detail jsonb);
CREATE TABLE public.test_settings(mode text, has_supervisor boolean, cap int);
INSERT INTO public.test_settings VALUES ('log_only', true, 100);
CREATE TABLE public.test_calls(fn text);
CREATE FUNCTION alkhoyool_private.sales_config() RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('overdue_notify_enabled', true, 'overdue_notify_assignee_minutes', 30, 'overdue_escalate_minutes', 240, 'overdue_max_per_tick', cap) FROM public.test_settings $$;
CREATE FUNCTION alkhoyool_private.workspace_of_kind(text) RETURNS uuid LANGUAGE sql AS $$ SELECT '00000000-0000-4000-8000-0000000000ee'::uuid $$;
CREATE FUNCTION alkhoyool_private.ws_tz(uuid) RETURNS text LANGUAGE sql AS $$ SELECT 'Asia/Riyadh' $$;
CREATE FUNCTION alkhoyool_private.ws_ops(uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('escalation', jsonb_build_object('mode', mode)) FROM public.test_settings $$;
CREATE FUNCTION alkhoyool_private.ws_supervisor(p_ws uuid, p_user uuid) RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN INSERT INTO public.test_calls VALUES ('ws_supervisor');
  RETURN (SELECT CASE WHEN has_supervisor THEN '${SUP}'::uuid END FROM public.test_settings); END $$;
CREATE FUNCTION alkhoyool_private.lz_escalation_kinds() RETURNS text[] LANGUAGE sql IMMUTABLE AS
  $$ SELECT ARRAY['level_zero_backup_warning','level_zero_due_soon','level_zero_late','level_zero_digest','level_zero_overdue','level_zero_overdue_escalation'] $$;
CREATE FUNCTION alkhoyool_private.lz_uuid(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS
  $$ SELECT CASE WHEN p ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p::uuid END $$;
CREATE FUNCTION alkhoyool_private.sales_id(p jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS
  $$ SELECT CASE jsonb_typeof(p) WHEN 'array' THEN p->>0 WHEN 'object' THEN coalesce(p->>'user_id',p->>'id') ELSE p#>>'{}' END $$;
-- The live lz_notify (20261012150200), counting its calls.
CREATE FUNCTION alkhoyool_private.lz_notify(p_user uuid, p_kind text, p_title_en text, p_title_ar text, p_body_en text, p_body_ar text, p_url text, p_dedupe text, p_at timestamptz)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE ws uuid; mode text;
BEGIN
  INSERT INTO public.test_calls VALUES ('lz_notify');
  IF p_user IS NULL THEN RETURN false; END IF;
  IF p_kind = ANY (alkhoyool_private.lz_escalation_kinds()) THEN
    IF p_dedupe IS NOT NULL AND EXISTS (SELECT 1 FROM public.alk_escalation_log l WHERE l.dedupe_key = p_dedupe) THEN RETURN false; END IF;
    ws := alkhoyool_private.workspace_of_kind('sales');
    mode := coalesce(alkhoyool_private.ws_ops(ws)->'escalation'->>'mode', 'log_only');
    INSERT INTO public.alk_escalation_log(workspace_id, at, kind, user_id, mode, notified, title_en, title_ar, body_en, body_ar, url, dedupe_key)
    VALUES (ws, coalesce(p_at, now()), p_kind, p_user, mode, mode = 'live', p_title_en, p_title_ar, p_body_en, p_body_ar, p_url, p_dedupe)
    ON CONFLICT (dedupe_key) DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    IF mode = 'log_only' THEN RETURN true; END IF;
  END IF;
  INSERT INTO public.notifications(user_id, workspace, kind, title_ar, title_en, body_ar, body_en, url, dedupe_key, created_at)
  VALUES (p_user, 'sales', p_kind, p_title_ar, p_title_en, p_body_ar, p_body_en, p_url, p_dedupe, coalesce(p_at, now()))
  ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  RETURN FOUND;
END $$;`;

async function database(fn) { const db = new PGlite(); await db.exec(SCHEMA); await db.exec(fn); return db; }
const oldDb = await database(OLD), newDb = await database(NEW), both = [oldDb, newDb];
const q = async (db, sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (db, sql, args = []) => Object.values((await q(db, sql, args))[0] ?? { v: null })[0];
const exec = async (sql, args = []) => { for (const db of both) await db.query(sql, args); };
const tick = async (db, at) => scalar(db, 'select alkhoyool_private.sales_overdue_tick($1)', [at]);
const calls = async (db, fn) => scalar(db, `select count(*)::int from test_calls where fn = $1`, [fn]);
const resetCalls = async () => exec('delete from test_calls');
// Everything a reminder leaves behind, without generated ids.
const state = async db => JSON.stringify({
  log: await q(db, 'select kind, user_id, mode, notified, title_en, title_ar, body_en, body_ar, url, dedupe_key, at from alk_escalation_log order by dedupe_key'),
  notifications: await q(db, 'select user_id, kind, title_en, title_ar, body_en, body_ar, url, dedupe_key, created_at from notifications order by dedupe_key'),
  events: await q(db, 'select at, client_id, task_id, kind, rule, detail from alk_next_action_events order by task_id, kind, at'),
});
const minutes = n => n * 60000;
const T0 = Date.parse('2026-10-12T06:00:00Z');
const at = m => new Date(T0 + minutes(m)).toISOString();

// Deterministic synthetic tasks: assigned, unassigned, malformed rep, object rep,
// waiting-for-WhatsApp, completed, no due time.
let seed = 7; const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const uuid = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
async function addTasks(from, count, { dueFrom = -600, dueSpan = 900 } = {}) {
  const rows = [];
  for (let i = from; i < from + count; i++) {
    const r = rand(), rep = r < 0.15 ? null : r < 0.2 ? 'not-a-uuid' : r < 0.3 ? { id: REPS[i % 3] } : REPS[i % 3];
    const data = { client_name: i % 4 ? 'Synthetic ' + i : '', client_phone: '9665000' + String(i).padStart(5, '0'), client_id: uuid(900000 + i),
      followup_status: rand() < 0.1 ? 'completed' : rand() < 0.5 ? 'open' : 'in_progress', sales_rep: rep,
      scheduled_datetime: rand() < 0.05 ? '' : at(dueFrom + Math.floor(rand() * dueSpan)) };
    if (rand() < 0.08) data.whatsapp_state = 'message_sent_waiting_response';
    rows.push({ id: uuid(i), data });
  }
  await exec(`insert into records(id, model_id, data) select (r->>'id')::uuid, '${FOLLOWUPS}', r->'data' from jsonb_array_elements($1::jsonb) r`, [JSON.stringify(rows)]);
}

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('PASS', name); };

await test('identical reminders, keys, events and results over a day with a growing backlog, a mode switch and reschedules', async () => {
  await addTasks(0, 400);
  for (let m = 0; m <= 24 * 60; m += 5) {
    if (m === 300) await addTasks(400, 300, { dueFrom: 200, dueSpan: 600 });
    if (m === 600) await exec(`update test_settings set mode = 'live'`);
    if (m === 700) await exec(`update records set data = data || jsonb_build_object('scheduled_datetime', $1::text) where id in (select id from records order by id limit 40)`, [at(650)]);
    if (m === 800) await exec(`update records set data = data || '{"followup_status":"completed"}' where id in (select id from records order by id desc limit 50)`);
    if (m === 900) await exec(`update test_settings set has_supervisor = false`);
    if (m === 1000) await exec(`update test_settings set has_supervisor = true`);
    const [a, b] = [await tick(oldDb, at(m)), await tick(newDb, at(m))];
    assert.deepEqual(b, a, `result at minute ${m}`);
  }
  assert.equal(await state(newDb), await state(oldDb));
  const sent = await scalar(newDb, 'select count(*)::int from alk_escalation_log');
  assert.ok(sent > 500, `exercised many reminders (${sent})`);
  assert.ok(await scalar(newDb, `select count(*)::int from notifications`) > 0, 'live mode notified');
});

await test('the cap is shared the same way: about 100 reminders a tick, the rest on the next ticks', async () => {
  await addTasks(5000, 260, { dueFrom: 24 * 60 + 10, dueSpan: 5 });
  let total = 0;
  for (const m of [24 * 60 + 300, 24 * 60 + 301, 24 * 60 + 302, 24 * 60 + 303]) {
    const [a, b] = [await tick(oldDb, at(m)), await tick(newDb, at(m))];
    assert.deepEqual(b, a); total += b.assignee_notified + b.supervisor_notified;
    // The cap is checked before each task, which can send both of its reminders (as before).
    assert.ok(b.assignee_notified + b.supervisor_notified <= 101);
  }
  assert.ok(total > 300, `assignee and supervisor reminders for the burst (${total})`);
  assert.equal(await state(newDb), await state(oldDb));
});

await test('an already-reminded backlog costs no lz_notify or ws_supervisor calls', async () => {
  await addTasks(10000, 3000, { dueFrom: 24 * 60, dueSpan: 300 });
  // Catch up through the cap at a time when every reminder (assignee and supervisor) is due.
  for (let m = 40 * 60; ; m += 1) {
    const [a, b] = [await tick(oldDb, at(m)), await tick(newDb, at(m))];
    assert.deepEqual(b, a);
    if (!b.capped) break;
  }
  assert.equal(await state(newDb), await state(oldDb));
  await resetCalls();
  const overdue = await scalar(newDb, `select count(*)::int from records where data->>'followup_status' in ('open','in_progress')
    and coalesce(data->>'whatsapp_state','') <> 'message_sent_waiting_response' and nullif(data->>'scheduled_datetime','') is not null`);
  const t0 = performance.now(); const b = await tick(newDb, at(41 * 60)); const newMs = performance.now() - t0;
  const t1 = performance.now(); const a = await tick(oldDb, at(41 * 60)); const oldMs = performance.now() - t1;
  assert.deepEqual(b, a);
  assert.deepEqual(b, { assignee_notified: 0, supervisor_notified: 0, capped: false });
  assert.equal(await calls(newDb, 'lz_notify'), 0, 'new: nothing offered again');
  assert.equal(await calls(newDb, 'ws_supervisor'), 0);
  assert.ok(await calls(oldDb, 'lz_notify') > 2000, 'old: every overdue task offered again');
  console.log(`   ${overdue} open overdue tasks, all reminded: new ${newMs.toFixed(0)} ms, old ${oldMs.toFixed(0)} ms (PGlite)`);
});

await test('a key already in notifications only (not the escalation log) counts as sent', async () => {
  await addTasks(20000, 1, { dueFrom: 42 * 60, dueSpan: 1 });
  await exec(`update records set data = data || $2::jsonb where id = $1`, [uuid(20000), JSON.stringify({ sales_rep: REPS[0], followup_status: 'open', scheduled_datetime: at(42 * 60) })]);
  await exec(`delete from records where id <> $1 and data->>'followup_status' in ('open','in_progress')`, [uuid(20000)]);
  const key = 'overdue_assignee:' + uuid(20000) + ':' + Math.floor(Date.parse(at(42 * 60)) / 1000);
  await newDb.query(`insert into notifications(user_id, kind, dedupe_key) values ($1, 'level_zero_overdue', $2)`, [REPS[0], key]);
  await resetCalls();
  const out = await tick(newDb, at(42 * 60 + 40));
  assert.equal(out.assignee_notified, 0);
  assert.equal(await calls(newDb, 'lz_notify'), 0);
});

await test('many escalations for one assignee look the supervisor up once per tick', async () => {
  await exec(`delete from records`); await exec(`delete from alk_escalation_log`); await exec(`delete from notifications`); await exec(`update test_settings set cap = 1000`);
  await addTasks(30000, 300, { dueFrom: 48 * 60, dueSpan: 1 });
  await exec(`update records set data = data || $1::jsonb`, [JSON.stringify({ sales_rep: REPS[1], followup_status: 'open', whatsapp_state: '', scheduled_datetime: at(48 * 60) })]);
  await resetCalls();
  const [a, b] = [await tick(oldDb, at(53 * 60)), await tick(newDb, at(53 * 60))];
  assert.deepEqual(b, a);
  assert.deepEqual(b, { assignee_notified: 300, supervisor_notified: 300, capped: false });
  assert.equal(await calls(newDb, 'ws_supervisor'), 1);
  assert.equal(await calls(oldDb, 'ws_supervisor'), 300);
  assert.equal(await state(newDb), await state(oldDb));
});

console.log(`${passed} overdue backlog checks passed (synthetic data; nothing sent).`);

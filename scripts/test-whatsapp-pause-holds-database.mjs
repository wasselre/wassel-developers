// Local PGlite checks for 20261218700000_whatsapp_pause_holds.sql: a paused or unchecked official line holds its
// broadcast recipients and flow runs (neither taken nor failed), the timer does not wake for them, and both carry on
// once the line is active; a kept answer makes its run due. Synthetic data only.
// Run with: node scripts/test-whatsapp-pause-holds-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const file = readdirSync('supabase/migrations').find((n) => n.endsWith('_whatsapp_pause_holds.sql'));
await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA app_private;
  CREATE FUNCTION app_private.module_on(text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
  CREATE FUNCTION app_private.whatsapp_chat_client_retired(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
  CREATE FUNCTION app_private.whatsapp_lines_access() RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.lines', true) = 'on' $$;
  CREATE FUNCTION app_private.has(text, text) RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.key', true) = $2 $$;
  CREATE TABLE public.app_whatsapp_cloud_lines (session_name text PRIMARY KEY);
  INSERT INTO public.app_whatsapp_cloud_lines VALUES ('app_paused'), ('app_live');
  CREATE TABLE public.app_whatsapp_connections (session_name text PRIMARY KEY, pairing_enabled boolean, inbound_enabled boolean);
  CREATE TABLE public.app_whatsapp_opt_outs (chat_wid text PRIMARY KEY, opted_out_at timestamptz DEFAULT now());
  CREATE TABLE public.app_whatsapp_templates (status text, synced_at timestamptz);
  CREATE FUNCTION public.app_whatsapp_cloud_health_due() RETURNS SETOF text LANGUAGE sql AS $$ SELECT NULL::text WHERE false $$;
  CREATE TABLE public.app_whatsapp_broadcasts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_name text, template_name text, template_language text,
    params jsonb DEFAULT '[]', status text, scheduled_at timestamptz, finished_at timestamptz, updated_at timestamptz);
  CREATE TABLE public.app_whatsapp_broadcast_recipients (broadcast_id uuid, chat_wid text, chat_record_id uuid, name text, status text DEFAULT 'pending',
    message_id text, error jsonb, sent_at timestamptz, claimed_at timestamptz, updated_at timestamptz, PRIMARY KEY (broadcast_id, chat_wid));
  CREATE TABLE public.app_whatsapp_flow_runs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_name text, chat_wid text, chat_record_id uuid,
    status text, wake_at timestamptz, lease_until timestamptz, lease_token uuid, last_error text, ended_at timestamptz, started_at timestamptz DEFAULT now(), updated_at timestamptz);
  INSERT INTO public.app_whatsapp_connections VALUES ('app_paused', false, false), ('app_live', true, true);
`);
await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));

let failed = 0;
const check = async (name, body) => {
  try { await body(); console.log(`ok   ${name}`); }
  catch (e) { failed += 1; console.error(`FAIL ${name}: ${e.message}`); }
};
const one = async (sql) => Object.values((await db.query(sql)).rows[0] ?? {})[0];
const due = () => one('SELECT public.app_whatsapp_cloud_due()');

await check('a paused line\'s broadcast waits: not taken, not failed, and the timer does not wake', async () => {
  await db.exec(`INSERT INTO public.app_whatsapp_broadcasts(id, session_name, template_name, template_language, status, scheduled_at)
      VALUES ('00000000-0000-0000-0000-000000000001', 'app_paused', 'offer', 'ar', 'sending', now() - interval '1 minute');
    INSERT INTO public.app_whatsapp_broadcast_recipients(broadcast_id, chat_wid) VALUES ('00000000-0000-0000-0000-000000000001', '966511111111@c.us');`);
  assert.equal(await due(), false);
  assert.equal((await db.query('SELECT * FROM public.app_whatsapp_broadcast_claim(10)')).rows.length, 0);
  assert.equal(await one(`SELECT status FROM public.app_whatsapp_broadcast_recipients`), 'pending');
  assert.equal(await one(`SELECT status FROM public.app_whatsapp_broadcasts`), 'sending');
});

await check('once the line is active again the same broadcast is sent', async () => {
  await db.exec(`UPDATE public.app_whatsapp_connections SET pairing_enabled = true, inbound_enabled = true WHERE session_name = 'app_paused'`);
  assert.equal(await due(), true);
  const taken = (await db.query('SELECT chat_wid, session_name FROM public.app_whatsapp_broadcast_claim(10)')).rows;
  assert.deepEqual(taken, [{ chat_wid: '966511111111@c.us', session_name: 'app_paused' }]);
  await db.exec(`UPDATE public.app_whatsapp_broadcasts SET status = 'done'; UPDATE public.app_whatsapp_connections SET pairing_enabled = false, inbound_enabled = false WHERE session_name = 'app_paused'`);
});

await check('a broadcast whose line row is gone is still taken, so it ends rather than waiting for ever', async () => {
  await db.exec(`INSERT INTO public.app_whatsapp_broadcasts(id, session_name, template_name, template_language, status, scheduled_at)
      VALUES ('00000000-0000-0000-0000-000000000002', 'app_gone', 'offer', 'ar', 'sending', now() - interval '1 minute');
    INSERT INTO public.app_whatsapp_broadcast_recipients(broadcast_id, chat_wid) VALUES ('00000000-0000-0000-0000-000000000002', '966522222222@c.us');`);
  assert.equal((await db.query('SELECT * FROM public.app_whatsapp_broadcast_claim(10)')).rows.length, 1);
  await db.exec(`UPDATE public.app_whatsapp_broadcasts SET status = 'done'`);
});

await check('a paused line\'s flow run keeps its place, then is due once the line is active', async () => {
  await db.exec(`INSERT INTO public.app_whatsapp_flow_runs(id, session_name, chat_wid, status, wake_at)
      VALUES ('00000000-0000-0000-0000-0000000000a1', 'app_paused', '966533333333@c.us', 'waiting_timer', now() - interval '5 minutes')`);
  assert.equal(await due(), false);
  assert.equal((await db.query('SELECT * FROM public.app_whatsapp_flow_runs_due(10)')).rows.length, 0);
  assert.equal(await one(`SELECT status FROM public.app_whatsapp_flow_runs WHERE id = '00000000-0000-0000-0000-0000000000a1'`), 'waiting_timer');
  await db.exec(`UPDATE public.app_whatsapp_connections SET inbound_enabled = true WHERE session_name = 'app_paused'`);
  assert.equal(await due(), true);
  assert.equal((await db.query('SELECT * FROM public.app_whatsapp_flow_runs_due(10)')).rows.length, 1);
  await db.exec(`UPDATE public.app_whatsapp_flow_runs SET status = 'done', lease_until = NULL; UPDATE public.app_whatsapp_connections SET inbound_enabled = false WHERE session_name = 'app_paused'`);
});

await check('an answer kept while paused makes its run due on resuming, though its own wait is not over', async () => {
  await db.exec(`INSERT INTO public.app_whatsapp_flow_runs(id, session_name, chat_wid, status, wake_at, held_input)
      VALUES ('00000000-0000-0000-0000-0000000000a2', 'app_paused', '966544444444@c.us', 'waiting_reply', now() + interval '1 day', '{"type":"reply","text":"نعم","choiceId":null}')`);
  assert.equal(await due(), false);
  await db.exec(`UPDATE public.app_whatsapp_connections SET inbound_enabled = true WHERE session_name = 'app_paused'`);
  assert.equal(await due(), true);
  assert.deepEqual((await db.query('SELECT id FROM public.app_whatsapp_flow_runs_due(10)')).rows, [{ id: '00000000-0000-0000-0000-0000000000a2' }]);
});

await check('the kept answer must be an object of bounded size', async () => {
  await assert.rejects(db.exec(`UPDATE public.app_whatsapp_flow_runs SET held_input = '"text"' WHERE id = '00000000-0000-0000-0000-0000000000a2'`));
});

await check('only the server may ask whether a line is held', async () => {
  assert.equal(await one(`SELECT has_function_privilege('authenticated', 'app_private.whatsapp_line_held(text)', 'EXECUTE')`), false);
});

await check('the broadcasts page learns which lines wait, only for people who see lines or broadcasts', async () => {
  await db.exec(`UPDATE public.app_whatsapp_connections SET inbound_enabled = false WHERE session_name = 'app_paused'`);
  const held = async () => (await db.query('SELECT * FROM public.app_whatsapp_held_lines() s')).rows.map((r) => Object.values(r)[0]);
  assert.deepEqual(await held(), []);
  await db.exec(`SELECT set_config('test.key', 'broadcasts.view', false)`);
  assert.deepEqual(await held(), ['app_paused']);
  await db.exec(`SELECT set_config('test.key', '', false); SELECT set_config('test.lines', 'on', false)`);
  assert.deepEqual(await held(), ['app_paused']);
  await db.exec(`SELECT set_config('test.lines', '', false); UPDATE public.app_whatsapp_connections SET inbound_enabled = true WHERE session_name = 'app_paused'`);
  assert.equal(await one(`SELECT has_function_privilege('anon', 'public.app_whatsapp_held_lines()', 'EXECUTE')`), false);
});

await check('a replay changes nothing', async () => {
  await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  assert.equal(await due(), true); // the run with a kept answer is still due
  assert.equal(await one(`SELECT held_input->>'text' FROM public.app_whatsapp_flow_runs WHERE id = '00000000-0000-0000-0000-0000000000a2'`), 'نعم');
});

await check('a recipient handed back after its broadcast was stopped is skipped, not left waiting', async () => {
  await db.exec(`INSERT INTO public.app_whatsapp_broadcasts(id, session_name, template_name, template_language, status, scheduled_at)
      VALUES ('00000000-0000-0000-0000-0000000000c1', 'app_live', 'offer', 'ar', 'cancelled', now());
    INSERT INTO public.app_whatsapp_broadcast_recipients(broadcast_id, chat_wid, status) VALUES ('00000000-0000-0000-0000-0000000000c1', '966512222222@c.us', 'sending');
    SELECT public.app_whatsapp_broadcast_sent('00000000-0000-0000-0000-0000000000c1', '966512222222@c.us', NULL, NULL, true);`);
  assert.equal(await one(`SELECT status FROM public.app_whatsapp_broadcast_recipients WHERE broadcast_id = '00000000-0000-0000-0000-0000000000c1'`), 'skipped');
});

if (failed) { console.error(`${failed} pause hold check(s) failed`); process.exit(1); }
console.log('all pause hold checks passed');

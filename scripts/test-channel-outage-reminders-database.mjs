// Local PGlite checks for the hourly channel outage reminder
// (20261012150000_alkhoyool_channel_outage_reminders.sql). channel_health,
// lz_notify and the workspace helpers are stubbed to their contracts so the
// 2026-10-11 collector outage can be replayed minute by minute; the full
// Level Zero chain runs in test-response-database.mjs. Synthetic data only.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const SUPERVISOR = '00000000-0000-4000-8000-000000000001';
const db = new PGlite();
await db.exec(`
CREATE SCHEMA alkhoyool_private;
CREATE TABLE public.system_alerts(id bigserial PRIMARY KEY, kind text NOT NULL, severity text NOT NULL DEFAULT 'warning',
  detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz);
CREATE TABLE public.notifications(id bigserial PRIMARY KEY, user_id uuid, kind text, title_en text, title_ar text, body_en text, body_ar text,
  url text, dedupe_key text UNIQUE, created_at timestamptz);
CREATE TABLE public.test_channels(channel_key text PRIMARY KEY, label_en text, label_ar text, enabled boolean, last_ok_at timestamptz, error text, status text);
CREATE FUNCTION alkhoyool_private.workspace_of_kind(text) RETURNS uuid LANGUAGE sql AS $$ SELECT '00000000-0000-4000-8000-0000000000aa'::uuid $$;
CREATE FUNCTION alkhoyool_private.ws_tz(uuid) RETURNS text LANGUAGE sql AS $$ SELECT 'Asia/Riyadh' $$;
CREATE FUNCTION alkhoyool_private.ws_supervisor(uuid, uuid) RETURNS uuid LANGUAGE sql AS $$ SELECT '${SUPERVISOR}'::uuid $$;
CREATE FUNCTION alkhoyool_private.channel_health(p_now timestamptz)
RETURNS TABLE (channel_key text, label_en text, label_ar text, enabled boolean, last_ok_at timestamptz, error text, status text, detail jsonb)
LANGUAGE sql AS $$ SELECT c.channel_key, c.label_en, c.label_ar, c.enabled, c.last_ok_at, c.error, c.status, '{}'::jsonb FROM public.test_channels c ORDER BY 1 $$;
-- As the real lz_notify for a non-escalation kind: insert once per dedupe key.
CREATE FUNCTION alkhoyool_private.lz_notify(p_user uuid, p_kind text, p_title_en text, p_title_ar text, p_body_en text, p_body_ar text, p_url text, p_dedupe text, p_at timestamptz)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  IF p_user IS NULL THEN RETURN false; END IF;
  INSERT INTO public.notifications(user_id, kind, title_en, title_ar, body_en, body_ar, url, dedupe_key, created_at)
  VALUES (p_user, p_kind, p_title_en, p_title_ar, p_body_en, p_body_ar, p_url, p_dedupe, p_at) ON CONFLICT (dedupe_key) DO NOTHING;
  RETURN FOUND;
END $$;
INSERT INTO public.test_channels VALUES
  ('manychat_collector', 'WhatsApp (ManyChat) collector', 'جامع رسائل واتساب (ManyChat)', true, '2026-10-11T16:45:00Z', NULL, 'ok'),
  ('manychat_sync', 'WhatsApp (ManyChat) history sync', 'مزامنة سجل واتساب (ManyChat)', true, '2026-10-11T16:45:00Z', NULL, 'ok'),
  ('maqsam_sync', 'Calls (Maqsam) sync', 'مزامنة المكالمات (مقسم)', true, '2026-10-11T16:45:00Z', NULL, 'ok');
`);
await db.exec(readFileSync('supabase/migrations/20261012150000_alkhoyool_channel_outage_reminders.sql', 'utf8'));

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const tick = async at => scalar('select alkhoyool_private.health_tick($1)', [at]);
const minutes = (from, to) => { const out = []; for (let t = Date.parse(from); t <= Date.parse(to); t += 60000) out.push(new Date(t).toISOString()); return out; };
const reminders = async () => q(`select title_en, title_ar, body_en, body_ar, dedupe_key, created_at from notifications where dedupe_key like 'level_zero_channel_reminder:%' order by id`);
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('ok', name); };

await test('a short blip raises and resolves its alerts without a reminder', async () => {
  await q(`update test_channels set status='error', error='database_unavailable', last_ok_at='2026-10-11T16:25:59Z' where channel_key like 'manychat_%'`);
  for (const at of minutes('2026-10-11T16:26:00Z', '2026-10-11T16:28:00Z')) await tick(at);
  await q(`update test_channels set status='ok', error=null where channel_key like 'manychat_%'`);
  const result = await tick('2026-10-11T16:29:00Z');
  assert.equal(result.resolved, 2);
  assert.equal(await scalar(`select count(*)::int from notifications where dedupe_key like 'level_zero_channel:%'`), 2, 'one alert push per channel, as before');
  assert.deepEqual(await reminders(), []);
});

await test('the 16-hour collector outage reminds once an hour, combined across channels', async () => {
  await q(`update test_channels set status='error', error='database_unavailable', last_ok_at='2026-10-11T16:55:58Z' where channel_key like 'manychat_%'`);
  let reminded = 0;
  for (const at of minutes('2026-10-11T16:56:00Z', '2026-10-12T08:58:00Z')) reminded += (await tick(at)).reminded;
  const sent = await reminders();
  assert.equal(sent.length, 16, '16 full hours between 16:56 and 08:58');
  assert.equal(reminded, 16);
  assert.ok(sent.every(n => n.title_en === 'Still down: WhatsApp (ManyChat) collector, WhatsApp (ManyChat) history sync'));
  assert.ok(sent.every(n => n.title_ar === 'ما زال متوقفاً: جامع رسائل واتساب (ManyChat)، مزامنة سجل واتساب (ManyChat)'));
  assert.equal(new Date(sent[0].created_at).toISOString(), '2026-10-11T17:56:00.000Z');
  assert.match(sent[0].body_en, /^No updates for 1 h \(since 2026-10-11 19:55\)\./);
  assert.match(sent.at(-1).body_en, /^No updates for 16 h \(since 2026-10-11 19:55\)\./);
  assert.match(sent.at(-1).body_ar, /^لا تحديثات منذ 16 ساعة \(منذ 2026-10-11 19:55\)/);
  assert.equal(await scalar(`select count(distinct user_id)::int from notifications`), 1);
  assert.equal(await scalar(`select count(*)::int from system_alerts where resolved_at is null`), 2, 'still one open alert per channel');
});

await test('repeating a tick in the same hour sends nothing new', async () => {
  const before = (await reminders()).length;
  assert.equal((await tick('2026-10-12T08:58:30Z')).reminded, 0);
  assert.equal((await reminders()).length, before);
});

await test('recovery resolves the alerts and stops the reminders', async () => {
  await q(`update test_channels set status='ok', error=null, last_ok_at='2026-10-12T08:59:00Z' where channel_key like 'manychat_%'`);
  const before = (await reminders()).length;
  assert.equal((await tick('2026-10-12T08:59:00Z')).resolved, 2);
  for (const at of minutes('2026-10-12T09:00:00Z', '2026-10-12T11:00:00Z')) await tick(at);
  assert.equal((await reminders()).length, before);
  assert.equal(await scalar(`select count(*)::int from system_alerts where resolved_at is null`), 0);
});

await test('a disabled channel never reminds', async () => {
  await q(`update test_channels set enabled=false, status='off' where channel_key='maqsam_sync'`);
  await q(`update test_channels set status='stale' where channel_key='maqsam_sync'`);
  for (const at of minutes('2026-10-12T12:00:00Z', '2026-10-12T14:30:00Z').filter((_, i) => i % 5 === 0)) await tick(at);
  assert.equal(await scalar(`select count(*)::int from system_alerts where resolved_at is null`), 0);
});

console.log(`${passed} channel outage reminder checks passed`);

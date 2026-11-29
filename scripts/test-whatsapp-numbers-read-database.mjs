// Local PGlite checks for who can read the company's WhatsApp lines (migration
// 20261129800000_whatsapp_numbers_inbox_read.sql). The table, its inherited policies and grants, the
// official-line provider value and the administrator_access move of every inherited policy to
// service_role are taken from the real migration files, so the state before the migration is the one
// the test company had on 29 Nov: a Sales member who sees WhatsApp read 0 lines, so the inbox could not
// tell an official chat from a Wassel one. Permissions are a stand-in for app_private.has (one row per
// person and key); whatsapp_lines_access is production's current body over it. Synthetic data only.
// Run with: node scripts/test-whatsapp-numbers-read-database.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const migrations = readdirSync('supabase/migrations');
const read = (suffix) => {
  const name = migrations.find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`missing migration *${suffix}`);
  return readFileSync('supabase/migrations/' + name, 'utf8').replace(/\r/g, '');
};
// Every statement of a migration that touches the table (policies, grants, the provider check).
const statementsOn = (suffix, needle) => read(suffix).split(/;\s*\n/).filter((s) => s.includes(needle)).map((s) => s.trim() + ';').join('\n');

const db = new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA app_private;
GRANT USAGE ON SCHEMA public, auth, app_private TO anon, authenticated, service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
CREATE TABLE public.users(id uuid PRIMARY KEY, auth_uid uuid, is_active boolean NOT NULL DEFAULT true, is_foundation boolean NOT NULL DEFAULT false);
CREATE TABLE public.test_grants(user_id uuid, kind text, key text);
CREATE FUNCTION app_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
  $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE auth_uid = auth.uid() AND is_active) $$;
CREATE FUNCTION app_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
  $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE auth_uid = auth.uid() AND is_active AND is_foundation) $$;
CREATE FUNCTION app_private.has(p_kind text, p_key text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
  $$ SELECT app_private.is_foundation_administrator() OR EXISTS(SELECT 1 FROM public.test_grants g JOIN public.users u ON u.id = g.user_id
       WHERE u.auth_uid = auth.uid() AND u.is_active AND g.kind = p_kind AND g.key = p_key) $$;
CREATE FUNCTION app_private.whatsapp_lines_access() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT app_private.has('technical', 'connections.manage')
      OR app_private.has('technical', 'whatsapp.official.connect')
      OR app_private.has('sales', 'lines.assign') $$;
CREATE FUNCTION public.wassell_is_admin(p uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app_private TO anon, authenticated;
`);

// The table as the foundation made it, its inherited policies and grants, the official provider value.
const baseline = read('_foundation_02.sql');
const start = baseline.indexOf('CREATE TABLE IF NOT EXISTS public."whatsapp_numbers" (');
assert.ok(start >= 0, 'whatsapp_numbers is in the foundation baseline');
await db.exec(baseline.slice(start, baseline.indexOf('\n);', start) + 3) + '\nALTER TABLE public."whatsapp_numbers" ENABLE ROW LEVEL SECURITY;');
await db.exec(statementsOn('_foundation_11.sql', 'public."whatsapp_numbers"'));
await db.exec(statementsOn('_foundation_12.sql', 'public."whatsapp_numbers"'));
await db.exec(statementsOn('_whatsapp_official_lines.sql', 'whatsapp_numbers_provider_check'));
// administrator_access: every inherited policy to service_role, and the foundation administrator's policy.
const access = read('_administrator_access.sql');
const policyBlock = access.slice(access.indexOf('DO $policy$'), access.indexOf('$policy$;') + '$policy$;'.length);
assert.match(policyBlock, /ALTER POLICY %I ON %I\.%I TO service_role/);
await db.exec(policyBlock);

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { viewer: uuid(1), replier: uuid(2), connections: uuid(3), official: uuid(4), assigner: uuid(5), member: uuid(6), left: uuid(7), foundation: uuid(8), stranger: uuid(9) };
for (const [name, id] of Object.entries(U)) {
  if (name === 'stranger') continue; // signed in, but no users row in this company
  await db.query('insert into users(id, auth_uid, is_active, is_foundation) values($1, $1, $2, $3)', [id, name !== 'left', name === 'foundation']);
}
for (const [user, kind, key] of [[U.viewer, 'sales', 'conversations.view'], [U.replier, 'sales', 'conversations.send'],
  [U.connections, 'technical', 'connections.manage'], [U.official, 'technical', 'whatsapp.official.connect'], [U.assigner, 'sales', 'lines.assign'],
  [U.member, 'sales', 'clients.view'], [U.left, 'sales', 'conversations.view']]) {
  await db.query('insert into test_grants values($1, $2, $3)', [user, kind, key]);
}
// The test company's line (an official line) and a Wassel line beside it.
await db.exec(`INSERT INTO whatsapp_numbers(device_id, phone, friendly_name_en, is_default, is_active, provider, session_name) VALUES
  ('app_official', '+15550000001', 'Official sales line', true, true, 'meta_cloud', 'app_official'),
  ('app_sales', '+966500000001', 'Sales line', false, true, 'waha', 'app_sales')`);

const as = async (user) => db.exec(user === 'anon'
  ? `SET ROLE anon; SELECT set_config('test.auth_uid', '', false);`
  : `SET ROLE authenticated; SELECT set_config('test.auth_uid', '${user}', false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid', '', false);`);
const linesSeenBy = async (user) => {
  await as(user);
  try { return (await db.query('select device_id, provider from whatsapp_numbers order by device_id')).rows; }
  finally { await reset(); }
};
const ids = (rows) => rows.map((r) => r.device_id);
const BOTH = ['app_official', 'app_sales'];

let passed = 0;
async function test(label, fn) {
  try { await fn(); console.log('PASS ' + label); passed++; }
  catch (e) { await reset(); console.error('FAIL ' + label); console.error(e.message, e.where ?? ''); process.exit(1); }
}

await test('before the migration a Sales member who sees WhatsApp reads no lines, only the foundation administrator does (the bug)', async () => {
  assert.deepEqual(ids(await linesSeenBy(U.viewer)), []);
  assert.deepEqual(ids(await linesSeenBy(U.connections)), []);
  assert.deepEqual(ids(await linesSeenBy(U.foundation)), BOTH);
});

await db.exec(read('_whatsapp_numbers_inbox_read.sql'));

await test('a Sales member who sees WhatsApp reads every line with its provider, so an official chat is known as official', async () => {
  assert.deepEqual(await linesSeenBy(U.viewer), [{ device_id: 'app_official', provider: 'meta_cloud' }, { device_id: 'app_sales', provider: 'waha' }]);
});

await test('replying on WhatsApp, or managing lines (connections, official connect, line owners), also reads the lines', async () => {
  for (const user of [U.replier, U.connections, U.official, U.assigner]) assert.deepEqual(ids(await linesSeenBy(user)), BOTH);
  assert.deepEqual(ids(await linesSeenBy(U.foundation)), BOTH);
});

await test('nobody else reads them: a member without those keys, a person who left, a signed-in stranger, anon', async () => {
  for (const user of [U.member, U.left, U.stranger, 'anon']) assert.deepEqual(ids(await linesSeenBy(user)), [], `user ${user}`);
});

await test('reading is all it opens: a reader cannot add, change or remove a line', async () => {
  await as(U.viewer);
  try {
    await assert.rejects(db.query(`insert into whatsapp_numbers(device_id, phone, provider) values('app_x', '+966500000002', 'waha')`), /row-level security|permission denied/);
    assert.equal((await db.query(`update whatsapp_numbers set friendly_name_en = 'Changed' where device_id = 'app_official'`)).affectedRows ?? 0, 0);
    assert.equal((await db.query(`delete from whatsapp_numbers where device_id = 'app_official'`)).affectedRows ?? 0, 0);
  } finally { await reset(); }
  assert.deepEqual((await db.query(`select device_id, friendly_name_en from whatsapp_numbers order by device_id`)).rows,
    [{ device_id: 'app_official', friendly_name_en: 'Official sales line' }, { device_id: 'app_sales', friendly_name_en: 'Sales line' }]);
});

await test('the migration can run again, and refuses a table where another policy is open to the browser', async () => {
  await db.exec(read('_whatsapp_numbers_inbox_read.sql'));
  assert.equal((await db.query(`select count(*)::int as n from pg_policy where polrelid = 'public.whatsapp_numbers'::regclass and polname = 'app_whatsapp_lines_read'`)).rows[0].n, 1);
  assert.deepEqual(ids(await linesSeenBy(U.viewer)), BOTH);
  await db.exec(`CREATE POLICY test_open ON public.whatsapp_numbers FOR SELECT TO authenticated USING (true)`);
  await assert.rejects(db.exec(read('_whatsapp_numbers_inbox_read.sql')), /whatsapp_numbers policy test_open is open to/);
  await db.exec(`DROP POLICY test_open ON public.whatsapp_numbers`);
});

console.log(`${passed} WhatsApp line read checks passed`);

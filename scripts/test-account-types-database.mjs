// Local PGlite checks for account types (System administrator / Team member)
// and their sync with system owners. Synthetic data only.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const ADMIN = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78', TEAM = '5c0f2a8e-3b1d-4e6a-9f27-1d8c4b7a2e90';
const SALES = '00000000-0000-4000-8000-0000000000aa', MKT = '00000000-0000-4000-8000-0000000000ab';
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), seller: uuid(2), marketer: uuid(3), loose: uuid(4) };
const db = new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA alkhoyool_private;
GRANT USAGE ON SCHEMA public, auth, alkhoyool_private TO authenticated, service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid',true),'')::uuid $$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY, label_ar text NOT NULL, label_en text NOT NULL, model_permissions jsonb NOT NULL DEFAULT '[]',
  is_system boolean NOT NULL DEFAULT false, is_admin boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  hidden_view_ids jsonb NOT NULL DEFAULT '[]', hidden_button_ids jsonb NOT NULL DEFAULT '[]', page_access jsonb NOT NULL DEFAULT '{}', can_view_workflows boolean NOT NULL DEFAULT false);
CREATE TABLE public.users(id uuid PRIMARY KEY, name_ar text NOT NULL, name_en text NOT NULL, email text NOT NULL UNIQUE,
  auth_uid uuid, is_active boolean DEFAULT true, profile_id uuid REFERENCES profiles ON DELETE SET NULL);
CREATE FUNCTION alkhoyool_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
  $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE auth_uid = auth.uid() AND is_active) $$;
CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
INSERT INTO profiles(id,label_ar,label_en,is_admin,is_system) VALUES ('${ADMIN}','مدير النظام','Administrator',true,true),('${SALES}','مبيعات','Sales',false,false),('${MKT}','عضو تسويق','Marketing member',false,false);
`);
for (const [name, id] of Object.entries(U)) {
  const profile = { owner: ADMIN, seller: SALES, marketer: MKT, loose: null }[name];
  await db.query('insert into users values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, profile]);
}
const migration = (suffix) => readFileSync('supabase/migrations/' + readdirSync('supabase/migrations').find((n) => n.endsWith(suffix)), 'utf8');
await db.exec(migration('_alkhoyool_workspaces_access.sql'));
await db.exec(migration('_alkhoyool_account_types.sql'));

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? {})[0];
const profileOf = (id) => scalar('select profile_id from users where id=$1', [id]);
const owners = async () => (await q('select user_id from alk_system_owners order by user_id')).map((r) => r.user_id);
const save = async (action, payload) => scalar(`select public.alk_access_save((select id from alk_workspaces where kind='marketing'),$1,$2)`, [action, JSON.stringify(payload)]);
let passed = 0;
async function test(label, fn) {
  try { await fn(); await db.exec('RESET ROLE'); console.log('PASS ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label); console.error(e.message, e.where ?? ''); process.exit(1); }
}

await test('two account types remain; retired levels are archived and their people become Team members', async () => {
  assert.deepEqual((await q('select label_en from profiles order by label_en')).map((r) => r.label_en), ['System administrator', 'Team member']);
  assert.equal(await profileOf(U.seller), TEAM);
  assert.equal(await profileOf(U.marketer), TEAM);
  assert.equal(await profileOf(U.loose), TEAM);
  assert.equal(await scalar('select count(*)::int from alkhoyool_archive.retired_profiles'), 2);
  assert.equal(await scalar('select count(*)::int from alkhoyool_archive.retired_profile_assignments'), 3);
  assert.deepEqual(await owners(), [U.owner]);
});

await test('choosing System administrator makes an owner; switching back removes it', async () => {
  await db.query('update users set profile_id=$1 where id=$2', [ADMIN, U.seller]);
  assert.deepEqual(await owners(), [U.owner, U.seller]);
  await db.query('update users set profile_id=$1 where id=$2', [TEAM, U.seller]);
  assert.deepEqual(await owners(), [U.owner]);
});

await test('adding or removing an owner from Workspaces sets the account type', async () => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${U.owner}',false);`);
  await save('owner_add', { user_id: U.marketer });
  await db.exec('RESET ROLE');
  assert.equal(await profileOf(U.marketer), ADMIN);
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${U.owner}',false);`);
  await save('owner_remove', { user_id: U.marketer });
  await db.exec('RESET ROLE');
  assert.equal(await profileOf(U.marketer), TEAM);
  assert.deepEqual(await owners(), [U.owner]);
});

await test('the last owner cannot be demoted, deactivated or deleted', async () => {
  await assert.rejects(db.query('update users set profile_id=$1 where id=$2', [TEAM, U.owner]), /last system owner/);
  await assert.rejects(db.query('update users set is_active=false where id=$1', [U.owner]), /last system owner/);
  await assert.rejects(db.query('delete from users where id=$1', [U.owner]), /last system owner/);
  assert.equal(await profileOf(U.owner), ADMIN);
});

await test('with a second owner, the first can step down', async () => {
  await db.query('update users set profile_id=$1 where id=$2', [ADMIN, U.seller]);
  await db.query('update users set profile_id=$1 where id=$2', [TEAM, U.owner]);
  assert.deepEqual(await owners(), [U.seller]);
});

console.log(`${passed} account type checks passed`);

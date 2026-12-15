// Local PGlite checks for 20261218600000_whatsapp_business_profile.sql: the new permission goes to exactly the roles
// that connect official numbers, takes their module, and a replay changes nothing. Synthetic data only.
// Run with: node scripts/test-whatsapp-business-profile-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const file = readdirSync('supabase/migrations').find((n) => n.endsWith('_whatsapp_business_profile.sql'));
const sql = readFileSync(`supabase/migrations/${file}`, 'utf8');
const setup = (withModule) => `
  DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  CREATE SCHEMA app_private;
  CREATE FUNCTION app_private.whatsapp_lines_access() RETURNS boolean LANGUAGE sql AS $f$ SELECT current_setting('test.lines', true) = 'on' $f$;
  CREATE FUNCTION app_private.has(text, text) RETURNS boolean LANGUAGE sql AS $f$ SELECT current_setting('test.key', true) = $1 || '.' || $2 $f$;
  CREATE TABLE public.app_whatsapp_connections (session_name text PRIMARY KEY, purpose text);
  INSERT INTO public.app_whatsapp_connections VALUES ('app_official', 'sales');
  CREATE TABLE public.app_whatsapp_cloud_lines (session_name text PRIMARY KEY);
  ALTER TABLE public.app_whatsapp_cloud_lines ENABLE ROW LEVEL SECURITY;
  INSERT INTO public.app_whatsapp_cloud_lines VALUES ('app_official');
  GRANT SELECT ON public.app_whatsapp_cloud_lines TO authenticated;
  GRANT USAGE ON SCHEMA app_private TO authenticated;
  CREATE TABLE public.app_permission_catalog (key text PRIMARY KEY, workspace_kind text, scoped boolean, external boolean, label_en text, label_ar text, sort int${withModule ? ', module text' : ''});
  CREATE TABLE public.app_workspace_role_permissions (role_id int, permission_key text, scope text, PRIMARY KEY (role_id, permission_key));
  INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort${withModule ? ', module' : ''})
    VALUES ('whatsapp.official.connect', 'whatsapp', false, false, 'Connect', 'ربط', 23${withModule ? ", 'whatsapp_official'" : ''});
  INSERT INTO public.app_workspace_role_permissions VALUES (1, 'whatsapp.official.connect', 'all'), (2, 'whatsapp.lines.assign', 'all'), (3, 'whatsapp.official.connect', 'all');
`;

let failed = 0;
const check = async (name, body) => {
  try { await body(); console.log(`ok   ${name}`); }
  catch (e) { failed += 1; console.error(`FAIL ${name}: ${e.message}`); }
};

await check('seeds the key to the roles that connect official numbers, and no others', async () => {
  const db = new PGlite();
  await db.exec(setup(true)); await db.exec(sql);
  const roles = (await db.query(`SELECT role_id, scope FROM public.app_workspace_role_permissions WHERE permission_key = 'whatsapp.lines.profile' ORDER BY 1`)).rows;
  assert.deepEqual(roles, [{ role_id: 1, scope: 'all' }, { role_id: 3, scope: 'all' }]);
  const key = (await db.query(`SELECT workspace_kind, scoped, external, module, label_ar FROM public.app_permission_catalog WHERE key = 'whatsapp.lines.profile'`)).rows[0];
  assert.equal(key.workspace_kind, 'whatsapp'); assert.equal(key.scoped, false); assert.equal(key.external, false);
  assert.equal(key.module, 'whatsapp_official');
  assert.ok(key.label_ar.length > 0);
});

await check('a replay changes nothing and never gives back a grant the owner took away', async () => {
  const db = new PGlite();
  await db.exec(setup(true)); await db.exec(sql);
  const before = (await db.query(`SELECT count(*)::int n FROM public.app_workspace_role_permissions`)).rows[0].n;
  await db.exec(sql);
  assert.equal((await db.query(`SELECT count(*)::int n FROM public.app_workspace_role_permissions`)).rows[0].n, before);
  // The owner takes it from one role; a replay does not give it back.
  await db.exec(`DELETE FROM public.app_workspace_role_permissions WHERE role_id = 3 AND permission_key = 'whatsapp.lines.profile'`);
  await db.exec(sql);
  assert.equal((await db.query(`SELECT count(*)::int n FROM public.app_workspace_role_permissions WHERE permission_key = 'whatsapp.lines.profile'`)).rows[0].n, 1);
});

await check('runs on a chain without the module column', async () => {
  const db = new PGlite();
  await db.exec(setup(false)); await db.exec(sql);
  assert.equal((await db.query(`SELECT count(*)::int n FROM public.app_workspace_role_permissions WHERE permission_key = 'whatsapp.lines.profile'`)).rows[0].n, 2);
});

await check('the profile key alone opens the official lines to read, and nothing else does', async () => {
  const db = new PGlite();
  await db.exec(setup(true)); await db.exec(sql);
  await db.exec(`SET test.key = 'whatsapp.whatsapp.lines.profile'`);
  assert.equal((await db.query(`SELECT jsonb_array_length(app_private.whatsapp_setup()) n`)).rows[0].n, 1);
  await db.exec(`SET ROLE authenticated`);
  assert.equal((await db.query(`SELECT count(*)::int n FROM public.app_whatsapp_cloud_lines`)).rows[0].n, 1);
  await db.exec(`SET test.key = 'whatsapp.something.else'`);
  assert.equal((await db.query(`SELECT count(*)::int n FROM public.app_whatsapp_cloud_lines`)).rows[0].n, 0);
  await db.exec(`RESET ROLE`);
  await assert.rejects(db.query(`SELECT app_private.whatsapp_setup()`), /permission required/);
});

if (failed) { console.error(`${failed} business profile check(s) failed`); process.exit(1); }
console.log('all business profile checks passed');

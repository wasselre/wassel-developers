// Local PGlite checks for migration 20261205100000_audit_log_in_database: the database writes the audit log for
// users, profiles and roles, whoever makes the change and however, and nobody can change or remove a row. The
// tables, rules, grants and guards below are copied in shape from the company stacks (all of them match), then the
// migration runs as it would there. Synthetic data only.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth; CREATE SCHEMA app_private;
GRANT USAGE ON SCHEMA public, auth, app_private TO anon, authenticated, service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text);

CREATE TABLE public.profiles(id uuid PRIMARY KEY, label_ar text, label_en text, model_permissions jsonb DEFAULT '{}', is_system boolean DEFAULT false,
  is_admin boolean DEFAULT false, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), hidden_view_ids jsonb DEFAULT '[]',
  hidden_button_ids jsonb DEFAULT '[]', page_access jsonb DEFAULT '{}', can_view_workflows boolean DEFAULT false);
CREATE TABLE public.roles(id uuid PRIMARY KEY, label_ar text, label_en text, schema jsonb DEFAULT '{}', is_system boolean DEFAULT false,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), key text, domain text);
CREATE TABLE public.users(id uuid PRIMARY KEY, name_ar text NOT NULL DEFAULT '', name_en text NOT NULL DEFAULT '', email text UNIQUE,
  profile_id uuid REFERENCES public.profiles, role_assignments jsonb DEFAULT '[]', is_active boolean DEFAULT true, created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(), auth_uid uuid, can_preview_profiles boolean DEFAULT false, hatif_user_id text, preferred_language text,
  phone text, invited_at timestamptz);
CREATE TABLE public.app_system_owners(user_id uuid PRIMARY KEY);
CREATE TABLE app_private.test_permissions(auth_uid uuid, kind text, key text);

CREATE FUNCTION app_private.has(p_kind text, p_key text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
  $$ SELECT EXISTS (SELECT 1 FROM app_private.test_permissions WHERE auth_uid = auth.uid() AND kind = p_kind AND key = p_key) $$;
CREATE FUNCTION app_private.is_system_owner() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog, public, pg_temp AS
  $$ SELECT EXISTS (SELECT 1 FROM public.app_system_owners o JOIN public.users u ON u.id = o.user_id WHERE u.auth_uid = auth.uid() AND u.is_active) $$;
CREATE FUNCTION app_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT app_private.is_system_owner() $$;
CREATE FUNCTION app_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
  $$ SELECT auth.uid() IS NULL OR EXISTS (SELECT 1 FROM public.users WHERE auth_uid = auth.uid() AND is_active) $$;
CREATE FUNCTION public.wassell_is_admin(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.update_updated_at_column() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$;

-- The live write guard on users (app_private.users_write_guard), as on the stacks.
CREATE FUNCTION app_private.users_write_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog, public, pg_temp AS $$
DECLARE admin_profile constant uuid := 'ed8349bc-e083-46cb-9bcb-34727fb7fb78';
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 OR app_private.is_system_owner() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP <> 'INSERT' AND EXISTS (SELECT 1 FROM public.app_system_owners o WHERE o.user_id = OLD.id) THEN
    RAISE EXCEPTION 'Only a system owner can change a system owner' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.profile_id = admin_profile
     OR TG_OP = 'UPDATE' AND (NEW.profile_id IS DISTINCT FROM OLD.profile_id OR NEW.auth_uid IS DISTINCT FROM OLD.auth_uid) THEN
    RAISE EXCEPTION 'Only a system owner can change an account type' USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
-- Stand-in for the stacks' AFTER owner trigger: refuses removing a system owner, after the row is gone.
CREATE FUNCTION app_private.users_owner_sync() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF TG_OP = 'DELETE' AND EXISTS (SELECT 1 FROM public.app_system_owners WHERE user_id = OLD.id) THEN
    RAISE EXCEPTION 'A system owner cannot be removed here' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER aa_app_users_write_guard BEFORE INSERT OR DELETE OR UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION app_private.users_write_guard();
CREATE TRIGGER app_users_owner_guard AFTER DELETE ON public.users FOR EACH ROW EXECUTE FUNCTION app_private.users_owner_sync();
CREATE TRIGGER set_updated_at_users BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER set_updated_at_profiles BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER set_updated_at_roles BEFORE UPDATE ON public.roles FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY; ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY; ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.users, public.profiles, public.roles TO anon, authenticated, service_role;
CREATE POLICY app_account_boundary ON public.users AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT app_private.is_authorized_actor())) WITH CHECK ((SELECT app_private.is_authorized_actor()));
CREATE POLICY app_foundation_administrator ON public.users FOR ALL TO authenticated USING ((SELECT app_private.is_foundation_administrator())) WITH CHECK ((SELECT app_private.is_foundation_administrator()));
CREATE POLICY app_permission_manage ON public.users FOR ALL TO authenticated USING ((SELECT app_private.has('technical', 'users.manage'))) WITH CHECK ((SELECT app_private.has('technical', 'users.manage')));
CREATE POLICY app_team_identity ON public.users FOR SELECT TO authenticated USING (auth_uid = auth.uid() AND is_active);
CREATE POLICY app_foundation_administrator ON public.profiles FOR ALL TO authenticated USING ((SELECT app_private.is_foundation_administrator())) WITH CHECK ((SELECT app_private.is_foundation_administrator()));
CREATE POLICY app_foundation_administrator ON public.roles FOR ALL TO authenticated USING ((SELECT app_private.is_foundation_administrator())) WITH CHECK ((SELECT app_private.is_foundation_administrator()));

-- audit_log exactly as on the stacks: columns, sequence, rules and (broad) grants.
CREATE SEQUENCE public.audit_log_id_seq;
CREATE TABLE public.audit_log(id bigint NOT NULL DEFAULT nextval('audit_log_id_seq'::regclass) PRIMARY KEY, actor_auth_uid uuid, actor_email text,
  entity_type text NOT NULL, entity_id text NOT NULL, entity_label text, action text NOT NULL, before jsonb, after jsonb, at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_log_admin_insert ON public.audit_log FOR INSERT TO service_role WITH CHECK (wassell_is_admin((SELECT auth.uid())) OR actor_auth_uid = (SELECT auth.uid()));
CREATE POLICY audit_log_admin_read ON public.audit_log FOR SELECT TO service_role USING (wassell_is_admin((SELECT auth.uid())));
CREATE POLICY app_account_boundary ON public.audit_log AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT app_private.is_authorized_actor())) WITH CHECK ((SELECT app_private.is_authorized_actor()));
CREATE POLICY app_foundation_administrator ON public.audit_log FOR ALL TO authenticated USING ((SELECT app_private.is_foundation_administrator())) WITH CHECK ((SELECT app_private.is_foundation_administrator()));
CREATE POLICY app_permission_read ON public.audit_log FOR SELECT TO authenticated USING ((SELECT app_private.has('technical', 'audit.view')));
GRANT ALL ON public.audit_log TO anon, authenticated, service_role;
GRANT ALL ON SEQUENCE public.audit_log_id_seq TO anon, authenticated, service_role;
`);

const ids = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [OWNER, MANAGER, TARGET, OTHER_OWNER, NEWCOMER] = [1, 2, 3, 4, 5].map((n) => ids(n));
const [OWNER_AUTH, MANAGER_AUTH, VIEWER_AUTH] = [101, 102, 103].map((n) => ids(n));
const [STAFF, ADMIN_PROFILE, ROLE] = [ids(201), 'ed8349bc-e083-46cb-9bcb-34727fb7fb78', ids(301)];
await db.exec(`
INSERT INTO auth.users VALUES ('${OWNER_AUTH}', 'owner@example.invalid'), ('${MANAGER_AUTH}', 'manager@example.invalid'), ('${VIEWER_AUTH}', 'viewer@example.invalid');
INSERT INTO public.profiles(id, label_ar, label_en, is_admin) VALUES ('${STAFF}', 'موظف تجريبي', 'TEST staff', false), ('${ADMIN_PROFILE}', 'مدير تجريبي', 'TEST admin', true);
INSERT INTO public.users(id, email, name_en, profile_id, auth_uid) VALUES
  ('${OWNER}', 'owner@example.invalid', 'TEST owner', '${ADMIN_PROFILE}', '${OWNER_AUTH}'),
  ('${MANAGER}', 'manager@example.invalid', 'TEST manager', '${STAFF}', '${MANAGER_AUTH}'),
  ('${TARGET}', 'target@example.invalid', 'TEST target', '${STAFF}', NULL),
  ('${OTHER_OWNER}', 'owner2@example.invalid', 'TEST second owner', '${ADMIN_PROFILE}', NULL),
  ('${ids(6)}', 'viewer@example.invalid', 'TEST viewer', '${STAFF}', '${VIEWER_AUTH}');
INSERT INTO public.app_system_owners VALUES ('${OWNER}'), ('${OTHER_OWNER}');
INSERT INTO app_private.test_permissions VALUES ('${MANAGER_AUTH}', 'technical', 'users.manage'), ('${VIEWER_AUTH}', 'technical', 'audit.view');
-- Two rows the browser wrote before: they must come through untouched.
INSERT INTO public.audit_log(actor_auth_uid, actor_email, entity_type, entity_id, entity_label, action, before, after, at) VALUES
  ('${OWNER_AUTH}', 'owner@example.invalid', 'user', '${TARGET}', 'target@example.invalid', 'created', NULL, '{"name":"TEST old"}', '2026-11-19T10:48:23Z'),
  ('${OWNER_AUTH}', 'owner@example.invalid', 'user', '${TARGET}', 'target@example.invalid', 'updated', '{"name":"TEST old"}', '{"name":"TEST older"}', '2026-11-29T08:14:32Z');
`);
const legacy = async () => JSON.stringify((await db.query('SELECT * FROM public.audit_log ORDER BY id')).rows);
const legacyBefore = await legacy();

await db.exec(readFileSync('supabase/migrations/20261205100000_audit_log_in_database.sql', 'utf8'));

let checks = 0;
const check = (ok, message) => { assert.ok(ok, message); checks += 1; };
// Run one statement as a person (or as nobody), in its own transaction, the way a request does.
const as = async (authUid, role, sql) => {
  await db.exec('BEGIN');
  try {
    await db.query("SELECT set_config('test.auth_uid', $1, true)", [authUid ?? '']);
    await db.exec(`SET LOCAL ROLE ${role}`);
    const result = await db.query(sql);
    await db.exec('COMMIT');
    return result;
  } catch (error) { await db.exec('ROLLBACK'); throw error; }
};
const refused = async (authUid, role, sql, pattern, message) => {
  let error = null;
  try { await as(authUid, role, sql); } catch (caught) { error = caught; }
  check(error && pattern.test(error.message), `${message} (got: ${error ? error.message : 'no error'})`);
};
const rows = async () => (await db.query('SELECT * FROM public.audit_log ORDER BY id')).rows;
const newest = async () => (await rows()).at(-1);
let count = (await rows()).length;
const expectNew = async (n, message) => { const now = (await rows()).length; check(now === count + n, `${message}: ${now - count} new rows, not ${n}`); count = now; };

// 1. A team manager who is not a system owner (technical / users.manage): every change recorded, with them as actor.
await as(MANAGER_AUTH, 'authenticated', `UPDATE public.users SET is_active = false WHERE id = '${TARGET}'`);
await expectNew(1, 'deactivating by a users.manage holder');
let row = await newest();
check(row.actor_auth_uid === MANAGER_AUTH && row.actor_email === 'manager@example.invalid', 'the actor is the signed-in manager');
check(row.entity_type === 'user' && row.entity_id === TARGET && row.entity_label === 'target@example.invalid' && row.action === 'deactivated', 'deactivated, with the user and its email');
check(row.before.is_active === true && row.after.is_active === false && row.after.name_en === 'TEST target', 'before and after are the database rows');

await as(MANAGER_AUTH, 'authenticated', `UPDATE public.users SET is_active = true WHERE id = '${TARGET}'`);
await expectNew(1, 'activating');
check((await newest()).action === 'activated', 'activated is its own action');

await as(MANAGER_AUTH, 'authenticated', `UPDATE public.users SET name_en = 'TEST target renamed' WHERE id = '${TARGET}'`);
await expectNew(1, 'renaming');
row = await newest();
check(row.action === 'updated' && row.before.name_en === 'TEST target' && row.after.name_en === 'TEST target renamed', 'a rename is updated, with both names');

// 2. An update that changes nothing but updated_at writes nothing (the store's upserts do this on every save).
const stampBefore = (await db.query(`SELECT updated_at FROM public.users WHERE id = '${TARGET}'`)).rows[0].updated_at;
await as(MANAGER_AUTH, 'authenticated', `UPDATE public.users SET name_en = name_en, is_active = is_active WHERE id = '${TARGET}'`);
await as(MANAGER_AUTH, 'authenticated', `INSERT INTO public.users(id, email, name_en, profile_id) VALUES ('${TARGET}', 'target@example.invalid', 'TEST target renamed', '${STAFF}')
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, name_en = EXCLUDED.name_en, profile_id = EXCLUDED.profile_id`);
await expectNew(0, 'no-op updates');
const stampAfter = (await db.query(`SELECT updated_at FROM public.users WHERE id = '${TARGET}'`)).rows[0].updated_at;
check(stampAfter >= stampBefore, 'the no-op updates still went through (updated_at moved or stayed)');

// 3. A change the guards refuse records nothing: BEFORE (account type, an owner) and AFTER (removing an owner).
await refused(MANAGER_AUTH, 'authenticated', `UPDATE public.users SET profile_id = '${ADMIN_PROFILE}' WHERE id = '${TARGET}'`, /account type/, 'the BEFORE guard refuses an account type change');
await refused(MANAGER_AUTH, 'authenticated', `UPDATE public.users SET name_en = 'TEST hijack' WHERE id = '${OWNER}'`, /system owner/, 'the BEFORE guard refuses changing an owner');
await refused(OWNER_AUTH, 'authenticated', `DELETE FROM public.users WHERE id = '${OTHER_OWNER}'`, /cannot be removed/, 'the AFTER owner trigger refuses removing an owner');
await expectNew(0, 'refused changes');

// 4. Creating and deleting a person.
await as(MANAGER_AUTH, 'authenticated', `INSERT INTO public.users(id, email, name_en, profile_id) VALUES ('${NEWCOMER}', 'new@example.invalid', 'TEST newcomer', '${STAFF}')`);
await expectNew(1, 'creating');
row = await newest();
check(row.action === 'created' && row.before === null && row.after.email === 'new@example.invalid', 'created: no before, the new row after');
await as(MANAGER_AUTH, 'authenticated', `DELETE FROM public.users WHERE id = '${NEWCOMER}'`);
await expectNew(1, 'deleting');
row = await newest();
check(row.action === 'deleted' && row.before.email === 'new@example.invalid' && row.after === null && row.entity_label === 'new@example.invalid', 'deleted: the old row before, nothing after');

// 5. No one signed in (a script, a job, the service role): recorded, with the actor "system".
await as(null, 'service_role', `UPDATE public.users SET invited_at = now() WHERE id = '${TARGET}'`);
await expectNew(1, 'a service-role change');
row = await newest();
check(row.actor_auth_uid === null && row.actor_email === 'system' && row.action === 'updated', 'a change with no one signed in is by "system"');
await db.exec(`UPDATE public.users SET phone = '0500000000' WHERE id = '${TARGET}'`);
await expectNew(1, 'a change made directly in the database');
check((await newest()).actor_email === 'system', 'a direct database change is by "system" too');

// 6. Profiles and roles (only owners may change them), with their labels.
await as(OWNER_AUTH, 'authenticated', `INSERT INTO public.roles(id, label_ar, label_en, key) VALUES ('${ROLE}', 'دور تجريبي', 'TEST role', 'test')`);
await as(OWNER_AUTH, 'authenticated', `UPDATE public.roles SET label_en = 'TEST role renamed' WHERE id = '${ROLE}'`);
await as(OWNER_AUTH, 'authenticated', `UPDATE public.profiles SET label_en = '', page_access = '{"x":true}' WHERE id = '${STAFF}'`);
await as(OWNER_AUTH, 'authenticated', `DELETE FROM public.roles WHERE id = '${ROLE}'`);
await expectNew(4, 'role created, renamed, deleted and a profile changed');
const last4 = (await rows()).slice(-4);
check(last4.map((r) => `${r.entity_type}:${r.action}:${r.entity_label}`).join('|')
  === 'role:created:TEST role|role:updated:TEST role renamed|profile:updated:موظف تجريبي|role:deleted:TEST role renamed', `profile and role rows: ${last4.map((r) => `${r.entity_type}:${r.action}:${r.entity_label}`).join('|')}`);
check(last4.every((r) => r.actor_auth_uid === OWNER_AUTH && r.actor_email === 'owner@example.invalid'), 'the owner is the actor of their changes');
// Row security hides profiles from a non-owner, so their update matches nothing: no change, and no row.
const touched = await as(MANAGER_AUTH, 'authenticated', `UPDATE public.profiles SET label_en = 'TEST no'`);
check(touched.affectedRows === 0, `a non-owner's profile update changes nothing (${touched.affectedRows} rows)`);
await expectNew(0, 'a non-owner trying profiles');

// 7. No way in or out for anyone but the triggers: no client insert, and no update, delete or truncate, owners included.
for (const [who, role] of [[MANAGER_AUTH, 'authenticated'], [OWNER_AUTH, 'authenticated'], [null, 'service_role'], [null, 'anon']]) {
  await refused(who, role, `INSERT INTO public.audit_log(entity_type, entity_id, action) VALUES ('user', 'x', 'created')`, /permission denied/, `${role} ${who ?? ''} cannot insert`);
  await refused(who, role, `UPDATE public.audit_log SET action = 'x'`, /permission denied/, `${role} ${who ?? ''} cannot update`);
  await refused(who, role, `DELETE FROM public.audit_log`, /permission denied/, `${role} ${who ?? ''} cannot delete`);
  await refused(who, role, `TRUNCATE public.audit_log`, /permission denied/, `${role} ${who ?? ''} cannot truncate`);
}
for (const sql of [`UPDATE public.audit_log SET action = 'x'`, `DELETE FROM public.audit_log WHERE id = 1`, `TRUNCATE public.audit_log`]) {
  let error = null;
  try { await db.exec(sql); } catch (caught) { error = caught; }
  check(error && /audit_log_append_only/.test(error.message), `even the table owner is refused: ${sql}`);
}
await expectNew(0, 'refused writes to the log');

// 8. Reading is unchanged: owners and audit.view holders read every row; a users.manage holder alone does not.
const total = (await rows()).length;
check((await as(OWNER_AUTH, 'authenticated', 'SELECT count(*)::int n FROM public.audit_log')).rows[0].n === total, 'an owner reads every row');
check((await as(VIEWER_AUTH, 'authenticated', 'SELECT count(*)::int n FROM public.audit_log')).rows[0].n === total, 'an audit.view holder reads every row');
check((await as(MANAGER_AUTH, 'authenticated', 'SELECT count(*)::int n FROM public.audit_log')).rows[0].n === 0, 'users.manage alone does not read the log');

// 9. The rows from before are untouched, and are still the first rows.
check(JSON.stringify((await rows()).slice(0, 2)) === legacyBefore, 'the rows written before the migration are unchanged');

// 10. The migration again refuses to run twice (it creates, never replaces), so a re-run cannot double the triggers.
let rerun = null;
try { await db.exec(readFileSync('supabase/migrations/20261205100000_audit_log_in_database.sql', 'utf8')); } catch (caught) { rerun = caught; }
await db.exec('ROLLBACK').catch(() => {});
check(rerun && /already exists/.test(rerun.message), 'a second run stops at the existing function');
const triggers = (await db.query(`SELECT tgrelid::regclass::text AS t, count(*)::int n FROM pg_trigger WHERE tgname = 'zz_app_audit' GROUP BY 1 ORDER BY 1`)).rows;
check(JSON.stringify(triggers) === JSON.stringify([{ t: 'profiles', n: 1 }, { t: 'roles', n: 1 }, { t: 'users', n: 1 }]), `one audit trigger per table: ${JSON.stringify(triggers)}`);

console.log(`${checks} audit log database checks passed; synthetic data only.`);

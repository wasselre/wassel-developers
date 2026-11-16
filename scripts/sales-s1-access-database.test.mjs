// Local PGlite checks for migration 20261116300000 (Sales V1 S1, access and saving). Synthetic data.
//  1. scripts/verify-invoker-function-grants.sql finds every function the database runs as the signed-in
//     person (index expression, row security policy, view, default, check) that authenticated may not
//     execute; after the migration only the allowlisted ones below remain, each with its reason. The same
//     query runs read-only on a company at release time (whole schema).
//  2. app_chat_mark_read / app_chat_set_status / app_chat_link_client: visibility through the chats grant,
//     conversations.close / conversations.tag, server-side unread arithmetic, version and updated_at move.
//  3. activity_log: own entries accepted, actor stamped when missing, someone else's refused.
// The workspace helpers (record_allowed, has, app_user_id …) are stubs here; their real definitions are
// covered by their own tests and by the live check.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { it } from 'vitest';

/** Functions that stay revoked from authenticated although the database runs them as the person. */
export const INVOKER_FUNCTION_ALLOWLIST = {
  'wassell_can_view_jsonb(uuid,uuid,uuid,uuid,jsonb)':
    'legacy profile-permission helper that takes any user id (would reveal other people\'s access); only market_listings_summary uses it, which needs its own self-scoped helper (follow-up, not part of S1)',
  'wassell_view_scope_class(uuid,uuid)':
    'same legacy helper family as wassell_can_view_jsonb, takes any user id; only market_listings_summary uses it (follow-up)',
  'mos_platform_automatable(text)':
    'SECURITY DEFINER read of connected publishing accounts; only mos_release_v uses it and no screen reads that view (marketing follow-up)',
};

const CHECK_SQL = readFileSync('scripts/verify-invoker-function-grants.sql', 'utf8');
const MIGRATION = readFileSync('supabase/migrations/20261116300000_sales_s1_access_fixes.sql', 'utf8');
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { a: uuid(1), b: uuid(2), owner: uuid(3) };
const ROLE = uuid(50);

it('Sales S1 access: function grants, chat writes, own activity entries', async () => {
  const db = new PGlite();
  await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth; CREATE SCHEMA app_private;
  GRANT USAGE ON SCHEMA public, auth, app_private TO anon, authenticated, service_role;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
  CREATE TABLE public.users(id uuid PRIMARY KEY, auth_uid uuid, is_active boolean DEFAULT true);
  CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE, schema jsonb NOT NULL DEFAULT '{"sections":[]}');
  CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), model_id uuid NOT NULL REFERENCES models, data jsonb NOT NULL,
    created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), created_by_user_id uuid, version int NOT NULL DEFAULT 1);
  CREATE FUNCTION public.bump() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.version := OLD.version + 1; NEW.updated_at := clock_timestamp(); RETURN NEW; END $$;
  CREATE TRIGGER records_bump_version BEFORE UPDATE ON records FOR EACH ROW EXECUTE FUNCTION bump();
  ALTER TABLE records ENABLE ROW LEVEL SECURITY;
  GRANT SELECT, INSERT, UPDATE ON records, models TO authenticated;
  CREATE TABLE public.app_permission_catalog(key text PRIMARY KEY, workspace_kind text, scoped boolean, external boolean, label_en text, label_ar text, sort int);
  CREATE TABLE public.app_workspace_role_permissions(role_id uuid, permission_key text, scope text, PRIMARY KEY (role_id, permission_key));
  CREATE TABLE public.activity_log(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created_at timestamptz NOT NULL DEFAULT now(), category text NOT NULL,
    event_type text NOT NULL, actor_user_id uuid, actor_email text, summary_ar text NOT NULL, summary_en text NOT NULL, details jsonb NOT NULL DEFAULT '{}');
  ALTER TABLE activity_log ENABLE ROW LEVEL SECURITY;
  GRANT SELECT, INSERT ON activity_log TO authenticated;
  CREATE TABLE public.call_logs(id uuid PRIMARY KEY, contact_phone text);
  ALTER TABLE call_logs ENABLE ROW LEVEL SECURITY; GRANT SELECT ON call_logs TO authenticated;
  CREATE TABLE public.link_stats(sessions int, photos int, amount text);
  GRANT SELECT ON link_stats TO authenticated;

  -- Test fixtures for the workspace helpers.
  CREATE TABLE public.test_visible(user_id uuid, record_id uuid);
  CREATE TABLE public.test_perm(user_id uuid, key text);
  CREATE FUNCTION app_private.app_user_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT id FROM public.users WHERE auth_uid = auth.uid() AND is_active $$;
  CREATE FUNCTION app_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT app_private.app_user_id() IS NOT NULL $$;
  CREATE FUNCTION app_private.record_allowed(p_action text, p_model text, p_id uuid, p_data jsonb, p_creator uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM public.test_visible WHERE user_id = app_private.app_user_id() AND record_id = p_id) $$;
  CREATE FUNCTION app_private.has(p_kind text, p_key text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM public.test_perm WHERE user_id = app_private.app_user_id() AND key = p_key) $$;

  -- The helpers, revoked as the foundation migrations left them on companies.
  CREATE FUNCTION public.ksa_phone_canon(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN d = '' THEN NULL WHEN d ~ '^966' THEN d WHEN d ~ '^0' THEN '966' || substring(d from 2) WHEN length(d) = 9 THEN '966' || d ELSE d END
    FROM (SELECT CASE WHEN d0 ~ '^00' THEN substring(d0 from 3) ELSE d0 END AS d FROM (SELECT regexp_replace(coalesce(p, ''), '\\D', '', 'g') AS d0) z) y $$;
  CREATE FUNCTION public.tracked_interest_score(p_sessions integer, p_photos integer, p_videos integer, p_max_video_pct numeric, p_brochure_seconds numeric,
    p_brochure_pages integer, p_map boolean, p_open_days integer, p_media_seconds numeric, p_units integer, p_units_seconds numeric) RETURNS integer
    LANGUAGE sql IMMUTABLE AS $$ SELECT LEAST(100, coalesce(p_sessions, 0) * 10 + coalesce(p_photos, 0) * 2) $$;
  CREATE FUNCTION public.try_numeric(t text) RETURNS numeric LANGUAGE plpgsql IMMUTABLE AS $$
    BEGIN IF t IS NULL OR t = '' THEN RETURN NULL; END IF; RETURN t::numeric; EXCEPTION WHEN others THEN RETURN NULL; END $$;
  CREATE FUNCTION app_private.inventory_id(v jsonb) RETURNS uuid LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT NULLIF(CASE WHEN jsonb_typeof(v)='array' THEN v->>0 ELSE v#>>'{}' END,'')::uuid $$;
  CREATE FUNCTION public.wassell_can_view_jsonb(a uuid, b uuid, c uuid, d uuid, e jsonb) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT true $$;
  CREATE FUNCTION public.unlisted_helper(p text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT p IS NOT NULL $$;
  REVOKE ALL ON FUNCTION public.ksa_phone_canon(text), public.tracked_interest_score(integer,integer,integer,numeric,numeric,integer,boolean,integer,numeric,integer,numeric),
    public.try_numeric(text), app_private.inventory_id(jsonb), public.wassell_can_view_jsonb(uuid,uuid,uuid,uuid,jsonb), public.unlisted_helper(text)
    FROM PUBLIC, anon, authenticated;

  -- Where the database runs them as the person.
  CREATE INDEX app_records_model_phone_canon ON records(model_id, ksa_phone_canon(data->>'phone_number'));
  CREATE UNIQUE INDEX app_one_confirmed_reservation ON records(app_private.inventory_id(data->'unit_id')) WHERE data->>'reservation_status' = 'confirmed';
  CREATE POLICY app_sales_call_history ON call_logs FOR SELECT TO authenticated USING (ksa_phone_canon(contact_phone) IS NOT NULL);
  CREATE POLICY test_records_write ON records FOR ALL TO authenticated USING (true) WITH CHECK (true);
  CREATE VIEW v_tracked_link_engagement WITH (security_invoker = true) AS
    SELECT tracked_interest_score(sessions, photos, 0, 0, 0, 0, false, 0, 0, 0, 0) AS score, try_numeric(amount) AS amount FROM link_stats;
  CREATE VIEW market_listings_summary WITH (security_invoker = true) AS SELECT * FROM link_stats WHERE wassell_can_view_jsonb(NULL, NULL, NULL, NULL, '{}');
  CREATE POLICY unlisted ON call_logs FOR SELECT TO authenticated USING (unlisted_helper(contact_phone));
  GRANT SELECT ON v_tracked_link_engagement, market_listings_summary TO authenticated;
  `);

  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
  const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
  const asUser = async (user, fn) => { await as(user); try { return await fn(); } finally { await reset(); } };
  const refused = async (fn, code) => { try { await fn(); } catch (e) { assert.equal(e.code, code, `expected ${code}, got ${e.code}: ${e.message}`); return e; } assert.fail(`expected SQLSTATE ${code}`); };
  const offenders = async () => (await q(CHECK_SQL)).map((r) => `${r.kind}|${r.on_object}|${r.via}|${r.function}`);
  const unexplained = async () => (await q(CHECK_SQL)).filter((r) => !(r.function in INVOKER_FUNCTION_ALLOWLIST)).map((r) => `${r.kind} ${r.on_object}.${r.via}: ${r.function}`);

  for (const [name, id] of Object.entries(U)) await q('INSERT INTO users(id, auth_uid) VALUES ($1, $1)', [id]);
  await db.exec(`INSERT INTO models(name, schema) VALUES ('chats', '{"sections":[]}'),
    ('clients', '{"sections":[{"fields":[{"name":"phone_number","type":"phone"},{"name":"note","type":"text"}]}]}'), ('reservations', '{"sections":[]}')`);
  const model = async (name) => (await q('SELECT id FROM models WHERE name = $1', [name]))[0].id;
  const CHATS = await model('chats'); const CLIENTS = await model('clients');
  const row = async (id) => (await q('SELECT data, version, updated_at FROM records WHERE id = $1', [id]))[0];

  // ---------------------------------------------------------------- 1. the catalog check, before
  const before = await offenders();
  for (const expected of ['index|records|app_records_model_phone_canon|ksa_phone_canon(text)', 'policy|call_logs|app_sales_call_history|ksa_phone_canon(text)',
    'index|records|app_one_confirmed_reservation|app_private.inventory_id(jsonb)', 'invoker view|v_tracked_link_engagement|_RETURN|try_numeric(text)',
    'invoker view|v_tracked_link_engagement|_RETURN|tracked_interest_score(integer,integer,integer,numeric,numeric,integer,boolean,integer,numeric,integer,numeric)']) {
    assert.ok(before.includes(expected), `the check finds ${expected}; found ${before.join(', ')}`);
  }
  // The bug as people met it: any record save is refused by the phone index.
  await refused(() => asUser(U.a, () => q(`INSERT INTO records(model_id, data) VALUES ($1, '{"phone_number":"0555"}')`, [CLIENTS])), '42501');
  await refused(() => asUser(U.a, () => q('SELECT * FROM v_tracked_link_engagement')), '42501');

  // ---------------------------------------------------------------- migration (twice: it replays)
  await db.exec(`INSERT INTO app_permission_catalog VALUES ('conversations.send','sales',false,true,'Reply on WhatsApp','الرد على واتساب',46)`);
  await q(`INSERT INTO app_workspace_role_permissions VALUES ($1, 'conversations.send', 'own')`, [ROLE]);
  await db.exec(MIGRATION);
  await db.exec(MIGRATION);

  // ---------------------------------------------------------------- 1. the catalog check, after
  assert.deepEqual(await unexplained(), ['policy call_logs.unlisted: unlisted_helper(text)'], 'only the unlisted helper is left unexplained');
  await db.exec('GRANT EXECUTE ON FUNCTION public.unlisted_helper(text) TO authenticated');
  assert.deepEqual(await unexplained(), [], 'nothing unexplained once every function is granted or allowlisted');
  assert.ok((await offenders()).every((o) => o.endsWith('wassell_can_view_jsonb(uuid,uuid,uuid,uuid,jsonb)')), 'allowlisted helpers stay revoked');
  for (const reason of Object.values(INVOKER_FUNCTION_ALLOWLIST)) assert.ok(reason.length > 30, 'every allowlist entry says why');
  await asUser(U.a, () => q(`INSERT INTO records(model_id, data) VALUES ($1, '{"phone_number":"0555"}')`, [CLIENTS]));
  await asUser(U.a, () => q('SELECT * FROM v_tracked_link_engagement'));

  // ---------------------------------------------------------------- 2. permission and seed
  assert.deepEqual(await q(`SELECT workspace_kind, scoped FROM app_permission_catalog WHERE key = 'conversations.close'`), [{ workspace_kind: 'sales', scoped: false }]);
  assert.deepEqual(await q(`SELECT role_id FROM app_workspace_role_permissions WHERE permission_key = 'conversations.close'`), [{ role_id: ROLE }],
    'the roles that reply on WhatsApp keep ending conversations');
  for (const fn of ['app_chat_mark_read(uuid,text[])', 'app_chat_set_status(uuid,text,text[])', 'app_chat_link_client(uuid,uuid)']) {
    assert.deepEqual(await q(`SELECT has_function_privilege('anon', 'public.${fn}', 'EXECUTE') AS anon, has_function_privilege('authenticated', 'public.${fn}', 'EXECUTE') AS auth`),
      [{ anon: false, auth: true }], `${fn}: signed-in people only`);
  }
  assert.equal((await q(`SELECT has_function_privilege('authenticated', 'app_private.chat_for_write(uuid)', 'EXECUTE') AS v`))[0].v, false);

  // ---------------------------------------------------------------- 2. mark read
  const chat = uuid(100);
  await q(`INSERT INTO records(id, model_id, data) VALUES ($1, $2, $3)`, [chat, CHATS, JSON.stringify({
    wid: 'w1', phone: '0555123456', status: 'active', unread_count: 3, line_meta: { d1: { unread_count: 2, last: 'x' }, d2: { unread_count: 1 } } })]);
  await q('INSERT INTO test_visible VALUES ($1, $2)', [U.a, chat]);
  await refused(() => asUser(U.b, () => q(`SELECT app_chat_mark_read($1)`, [chat])), '42501');
  await refused(() => asUser(null, () => q(`SELECT app_chat_mark_read($1)`, [chat])), '42501');
  await refused(() => asUser(U.a, () => q(`SELECT app_chat_mark_read($1)`, [uuid(999)])), '42501');
  let v0 = await row(chat);
  let out = (await asUser(U.a, () => q(`SELECT app_chat_mark_read($1, ARRAY['d1']) AS o`, [chat])))[0].o;
  let r1 = await row(chat);
  assert.equal(out.changed, true);
  assert.equal(r1.data.unread_count, 1, 'the other number keeps its unread');
  assert.deepEqual(r1.data.line_meta, { d1: { unread_count: 0, last: 'x' }, d2: { unread_count: 1 } });
  assert.ok(r1.data.last_read_at, 'last_read_at set');
  assert.equal(r1.version, v0.version + 1, 'version moves (device cache)');
  assert.ok(new Date(r1.updated_at) > new Date(v0.updated_at), 'updated_at moves');
  assert.equal(out.version, r1.version);
  // The webhook counts two more on d2 after that; a whole-conversation read clears what is there now.
  await q(`UPDATE records SET data = data || '{"unread_count":3,"line_meta":{"d1":{"unread_count":0,"last":"x"},"d2":{"unread_count":3}}}' WHERE id = $1`, [chat]);
  await asUser(U.a, () => q(`SELECT app_chat_mark_read($1)`, [chat]));
  let r2 = await row(chat);
  assert.equal(r2.data.unread_count, 0);
  assert.deepEqual(r2.data.line_meta, { d1: { unread_count: 0, last: 'x' }, d2: { unread_count: 0 } });
  out = (await asUser(U.a, () => q(`SELECT app_chat_mark_read($1) AS o`, [chat])))[0].o;
  assert.equal(out.changed, false); assert.equal((await row(chat)).version, r2.version, 'nothing unread: no write');
  assert.equal(r2.data.wid, 'w1', 'the rest of the row is kept');

  // ---------------------------------------------------------------- 2. status and labels
  await refused(() => asUser(U.a, () => q(`SELECT app_chat_set_status($1, 'resolved')`, [chat])), '42501');
  await q(`INSERT INTO test_perm VALUES ($1, 'conversations.close')`, [U.a]);
  await refused(() => asUser(U.a, () => q(`SELECT app_chat_set_status($1, 'closed')`, [chat])), '22023');
  await refused(() => asUser(U.a, () => q(`SELECT app_chat_set_status($1)`, [chat])), '22023');
  await refused(() => asUser(U.b, () => q(`SELECT app_chat_set_status($1, 'resolved')`, [chat])), '42501');
  const vs = (await row(chat)).version;
  await asUser(U.a, () => q(`SELECT app_chat_set_status($1, 'resolved')`, [chat]));
  assert.equal((await row(chat)).data.status, 'resolved'); assert.equal((await row(chat)).version, vs + 1);
  await refused(() => asUser(U.a, () => q(`SELECT app_chat_set_status($1, NULL, ARRAY['hot'])`, [chat])), '42501');
  await q(`INSERT INTO test_perm VALUES ($1, 'conversations.tag')`, [U.a]);
  await asUser(U.a, () => q(`SELECT app_chat_set_status($1, NULL, ARRAY['hot','vip'])`, [chat]));
  await asUser(U.a, () => q(`SELECT app_chat_set_status($1, NULL, ARRAY['hot'])`, [chat]));
  assert.deepEqual((await row(chat)).data.labels, ['hot'], 'a shorter label list replaces the longer one');
  out = (await asUser(U.a, () => q(`SELECT app_chat_set_status($1, 'resolved', ARRAY['hot']) AS o`, [chat])))[0].o;
  assert.equal(out.changed, false);

  // ---------------------------------------------------------------- 2. link to a client
  const client = uuid(200); const other = uuid(201); const hidden = uuid(202);
  await q(`INSERT INTO records(id, model_id, data) VALUES ($1, $3, '{"phone_number":"+966 555 123 456","note":"0555123456"}'),
    ($2, $3, '{"phone_number":"0500000000"}'), ($4, $3, '{"phone_number":"0555123456"}')`, [client, other, CLIENTS, hidden]);
  await q('INSERT INTO test_visible VALUES ($1, $2), ($1, $3)', [U.a, client, other]);
  await refused(() => asUser(U.a, () => q(`SELECT app_chat_link_client($1, $2)`, [chat, hidden])), '42501');
  await refused(() => asUser(U.a, () => q(`SELECT app_chat_link_client($1, $2)`, [chat, other])), '22023');
  await refused(() => asUser(U.b, () => q(`SELECT app_chat_link_client($1, $2)`, [chat, client])), '42501');
  assert.equal((await asUser(U.a, () => q(`SELECT app_chat_link_client($1, $2) AS v`, [chat, client])))[0].v, true);
  assert.equal((await row(chat)).data.client_link, client);
  assert.equal((await asUser(U.a, () => q(`SELECT app_chat_link_client($1, $2) AS v`, [chat, other])))[0].v, false, 'an existing link to a live client is kept');
  await q(`UPDATE records SET data = data || '{"client_link":"${uuid(777)}"}' WHERE id = $1`, [chat]);
  assert.equal((await asUser(U.a, () => q(`SELECT app_chat_link_client($1, $2) AS v`, [chat, client])))[0].v, true, 'a link to a deleted client is replaced');

  // ---------------------------------------------------------------- 3. activity_log
  const entry = (actor) => q(`INSERT INTO activity_log(category, event_type, actor_user_id, summary_ar, summary_en) VALUES ('auth','sign_in',$1,'دخول','in')`, [actor]);
  await asUser(U.a, () => entry(null));
  await asUser(U.a, () => entry(U.a));
  assert.deepEqual(await q('SELECT actor_user_id FROM activity_log ORDER BY actor_user_id'), [{ actor_user_id: U.a }, { actor_user_id: U.a }], 'a missing actor is the signed-in person');
  await refused(() => asUser(U.a, () => entry(U.b)), '42501');
  await refused(() => asUser(null, () => entry(null)), '42501');

  console.log('PASS Sales S1 access: function grants check (index, policy, invoker view) with allowlist; record saves and views work for signed-in people; chat read / status / labels / link through checked functions with version moves; conversations.close seeded to repliers; own activity entries only, actor stamped.');
}, 120_000);

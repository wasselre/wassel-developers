// Local PGlite checks for 20261104200000_marketing_workspace.sql and its review fixes 20261104990000 (docs/marketing-workspace.md): the six
// permissions and who gets them, a project's approved facts and their history, whether approved work
// still matches its project (and what a confirmation or the release guard does), planning dates and
// day notes, notify-only rules (skips, exclusions, matches, cooldown, the daily limit, versions), the
// one-unresolved Meta change index, and who may call what. Runs the real Meta numbers, Paid ads and
// coverage migrations; access, users, records and the content tables are minimal stand-ins of
// production's (the patches of the shared content, queue and ad workflow functions are proven on a
// company in a rolled-back trial). Synthetic data only; nothing sent. Run: node scripts/test-marketing-workspace-database.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MANAGER = id(1), WRITER = id(2), VIEWER = id(3), GONE = id(4), PROJECT = id(10), OTHER = id(11);
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
SET check_function_bodies = off; -- the stand-ins read tables made further down
CREATE SCHEMA app_private;
GRANT USAGE ON SCHEMA public, app_private TO authenticated, service_role;
CREATE TABLE public.users(id uuid PRIMARY KEY, name_ar text DEFAULT '', name_en text DEFAULT '', email text, is_active boolean DEFAULT true);
-- A person's scope of content.view (test.scope: all or own), the keys each person holds (test_user_keys), members.
CREATE TABLE public.test_user_keys(user_id uuid, key text);
CREATE FUNCTION app_private.workspace_of_kind(p_kind text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM public.app_workspaces WHERE kind = p_kind LIMIT 1 $$;
CREATE FUNCTION app_private.user_scope(p_ws uuid, p_user uuid, p_key text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.test_user_keys k WHERE k.user_id = p_user AND k.key = p_key) THEN 'all' ELSE 'none' END $$;
CREATE FUNCTION app_private.mk_content_visible(p uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('test.scope', true), ''), 'all') = 'all'
      OR EXISTS (SELECT 1 FROM public.mos_content c WHERE c.id = p AND c.created_by_user_id = nullif(current_setting('test.user', true), '')::uuid) $$;
-- In-app notices, as production's notify_emit writes them (one per person, once per dedupe key).
CREATE TABLE public.notifications(user_id uuid, workspace text, kind text, title_en text, body_en text, url text, dedupe_key text UNIQUE);
CREATE FUNCTION public.notify_emit(p_workspace text, p_event text, p_role_keys text[], p_user_ids uuid[], p_title_ar text, p_title_en text,
  p_body_ar text, p_body_en text, p_url text, p_channels text[] DEFAULT NULL, p_dedupe_key text DEFAULT NULL) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE u uuid; n int := 0;
BEGIN
  FOREACH u IN ARRAY coalesce(p_user_ids, '{}') LOOP
    INSERT INTO public.notifications VALUES (u, p_workspace, p_event, p_title_en, p_body_en, p_url, p_dedupe_key || ':' || u) ON CONFLICT DO NOTHING;
    IF FOUND THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;
-- The content workflow's step planner (production's mk_plan; mk_shift without the working-day calendar).
CREATE FUNCTION app_private.mk_shift(p_at timestamptz, p_value numeric, p_unit text, p_dir integer) RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN p_value IS NULL OR p_value <= 0 THEN p_at WHEN p_unit = 'hours' THEN p_at + make_interval(secs => p_dir * p_value * 3600)
    ELSE p_at + make_interval(days => p_dir * p_value::int) END $$;
CREATE FUNCTION app_private.mk_plan(p_steps jsonb, p_publish timestamptz) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE n int := jsonb_array_length(p_steps); i int; cur timestamptz; st jsonb; nxt timestamptz;
BEGIN
  cur := p_publish;
  FOR i IN REVERSE n - 1..0 LOOP
    st := p_steps->i;
    nxt := app_private.mk_shift(cur, (st->>'duration_value')::numeric, st->>'duration_unit', -1);
    p_steps := jsonb_set(p_steps, ARRAY[i::text], st || jsonb_build_object('due_at', cur, 'start_at', nxt));
    cur := nxt;
  END LOOP;
  RETURN p_steps;
END $$;
-- Stand-ins: the person is test.user and holds the keys in test.perms ('workspace:key,...').
CREATE FUNCTION app_private.app_user_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user', true), '')::uuid $$;
CREATE FUNCTION app_private.has(p_workspace text, p_key text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT (p_workspace || ':' || p_key) = ANY (string_to_array(coalesce(current_setting('test.perms', true), ''), ',')) $$;
CREATE TABLE public.app_permission_catalog(key text PRIMARY KEY, workspace_kind text, scoped boolean, external boolean, label_en text, label_ar text, sort int);
CREATE TABLE public.app_workspaces(id uuid PRIMARY KEY, kind text);
CREATE TABLE public.app_workspace_roles(id uuid PRIMARY KEY, workspace_id uuid REFERENCES app_workspaces, key text);
CREATE TABLE public.app_workspace_role_permissions(role_id uuid REFERENCES app_workspace_roles, permission_key text, scope text, PRIMARY KEY (role_id, permission_key));
CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE);
CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), model_id uuid REFERENCES models, data jsonb NOT NULL,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
CREATE TABLE public.mos_content(id uuid PRIMARY KEY, ref text, title text NOT NULL, project_id uuid, campaign_id uuid, purpose text DEFAULT 'organic',
  data jsonb NOT NULL DEFAULT '{}', target_publish_at timestamptz, due_at timestamptz, created_by_user_id uuid, row_id uuid,
  archived_at timestamptz, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
CREATE TABLE public.workflow_role_tasks(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), subject_table text, subject_id uuid, step_key text, status text DEFAULT 'open',
  assignee_user_id uuid, round int DEFAULT 1, due_at timestamptz, plan_due_at timestamptz);
CREATE TABLE public.app_marketing_execution(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text, content_id uuid, publication_id uuid, status text);
CREATE TABLE public.app_instagram_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), content_id uuid, status text);
CREATE TABLE public.app_workspace_members(workspace_id uuid, user_id uuid, status text DEFAULT 'active');
CREATE TABLE public.mos_content_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), content_id uuid NOT NULL, kind text NOT NULL, actor_user_id uuid,
  at timestamptz NOT NULL DEFAULT now(), detail jsonb NOT NULL DEFAULT '{}');
CREATE TABLE public.mos_publications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), content_id uuid, platform text, scheduled_at timestamptz, status text);
CREATE TABLE public.mos_campaigns(id uuid PRIMARY KEY, name text, project_id uuid, archived_at timestamptz);
CREATE TABLE public.mos_campaign_executions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), campaign_id uuid, platform text, platform_campaign_id text, archived_at timestamptz);
CREATE TABLE public.mos_execution_ads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), execution_id uuid, label text, platform_ad_id text, content_id uuid,
  creative jsonb DEFAULT '{}', archived_at timestamptz);
CREATE FUNCTION public.mos_resolve_ad(p text) RETURNS TABLE(ad_id uuid, campaign_id uuid) LANGUAGE sql STABLE AS $$
  SELECT a.id, e.campaign_id FROM public.mos_execution_ads a JOIN public.mos_campaign_executions e ON e.id = a.execution_id WHERE a.platform_ad_id = p LIMIT 1 $$;
CREATE TABLE public.app_ad_tags(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tag_id text, tag_name text, meta_ad_id text, label text, campaign_id uuid,
  active boolean DEFAULT true, updated_at timestamptz DEFAULT now());
CREATE TABLE public.app_ad_leads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), meta_ad_id text, client_id uuid, new_client boolean NOT NULL DEFAULT false, event_at timestamptz NOT NULL);
CREATE TABLE public.app_meta_campaign_drafts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), provider_id text, campaign_id uuid);
CREATE TABLE public.mos_platform_accounts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), platform text, handle text, is_connected boolean, can_publish boolean, archived_at timestamptz);
CREATE TABLE public.app_marketing_brand(id boolean PRIMARY KEY DEFAULT true, name_ar text, name_en text, logo_file_id uuid);
CREATE TABLE public.app_marketing_ad_settings(id boolean PRIMARY KEY DEFAULT true, saved_audience_id text, default_destination text, currency text);
CREATE TABLE public.mos_writing_settings(id boolean PRIMARY KEY DEFAULT true, is_enabled boolean);
CREATE TABLE public.client_attributions(id uuid PRIMARY KEY);
CREATE TABLE public.mos_content_versions(content_id uuid, round int, created_at timestamptz);
`);
const migration = async (name) => {
  try { await db.exec(readFileSync(`supabase/migrations/${name}`, 'utf8')); }
  catch (e) { console.error('MIGRATION FAILED:', name, e.message, e.where ?? ''); process.exit(1); }
};
await migration('20261019230000_meta_insights.sql');
await migration('20261102400400_paid_ads_management.sql');
await migration('20261103600100_paid_ads_coverage.sql');

// Roles before the release: a writer role, a manager role, a sales role.
const MK = id(100), SALES = id(101), R_WRITER = id(110), R_MANAGER = id(111), R_SALES = id(112);
await db.exec(`INSERT INTO app_workspaces VALUES ('${MK}', 'marketing'), ('${SALES}', 'sales');
  INSERT INTO app_workspace_roles VALUES ('${R_WRITER}', '${MK}', 'writer'), ('${R_MANAGER}', '${MK}', 'manager'), ('${R_SALES}', '${SALES}', 'agent');
  INSERT INTO app_workspace_role_permissions VALUES ('${R_WRITER}', 'content.view', 'own'), ('${R_WRITER}', 'studio.view', 'all'),
    ('${R_MANAGER}', 'campaigns.view', 'all'), ('${R_MANAGER}', 'campaigns.manage', 'all'), ('${R_MANAGER}', 'studio.approve', 'all'), ('${R_SALES}', 'clients.view', 'all');`);
await migration('20261104200000_marketing_workspace.sql');
await migration('20261104990000_marketing_workspace_fixes.sql');

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const one = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
await q(`INSERT INTO users(id, name_en, is_active) VALUES ($1, 'Manager', true), ($2, 'Writer', true), ($3, 'Viewer', true), ($4, 'Gone', false)`, [MANAGER, WRITER, VIEWER, GONE]);
// Who a rule may tell and who may recheck work: the manager and the viewer open rules; the manager rechecks.
await q(`INSERT INTO test_user_keys VALUES ($1, 'rules.view'), ($2, 'rules.view'), ($1, 'content.recheck'), ($3, 'rules.view')`, [MANAGER, VIEWER, GONE]);
await q(`INSERT INTO app_workspace_members(workspace_id, user_id) VALUES ($1, $2), ($1, $3), ($1, $4)`, [MK, MANAGER, WRITER, VIEWER]);
const as = async (user, perms, fn, scope = 'all') => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.user', '${user}', false); SELECT set_config('test.perms', '${perms}', false); SELECT set_config('test.scope', '${scope}', false);`);
  try { return await fn(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.user', '', false); SELECT set_config('test.perms', '', false); SELECT set_config('test.scope', '', false);`); }
};
const ALL = ['overview.view', 'facts.view', 'facts.approve', 'content.recheck', 'content.view', 'content.plan', 'rules.view', 'rules.manage', 'campaigns.view'].map((k) => `marketing:${k}`).join(',');
const view = (action, payload = {}, perms = ALL, user = MANAGER, scope = 'all') => as(user, perms, () => one('SELECT public.app_marketing_view($1, $2)', [action, payload]), scope);
const act = (action, payload = {}, perms = ALL, user = MANAGER) => as(user, perms, () => one('SELECT public.app_marketing_act($1, $2)', [action, payload]));
const afterImport = async () => {
  await db.exec('SET ROLE service_role');
  try { return await one('SELECT public.app_marketing_rules_after_import()'); }
  finally { await db.exec('RESET ROLE'); }
};
const refused = async (promise, code) => {
  try { await promise; } catch (e) { if (code) assert.equal(e.code, code, e.message); return e; }
  throw new Error('expected a refusal');
};

let passed = 0;
async function test(label, body) {
  try { await body(); console.log('PASS ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label); console.error(e.stack ?? e.message); process.exit(1); }
}

// Inventory: two projects, the first with the rollups its unit triggers keep.
const projectModel = await one(`INSERT INTO models(name) VALUES ('all_projects') RETURNING id`);
await q(`INSERT INTO records(id, model_id, data) VALUES ($1, $3, $4), ($2, $3, '{"project_name":"Second Tower","available_units":0}')`, [PROJECT, OTHER, projectModel,
  { project_name: 'Trial Tower', project_status: 'off_plan', available_price_range: { min: 850000, max: 1200000 }, available_area_range: { min: 120, max: 210 },
    unit_types: ['شقة'], available_units: 12, unit_count: 40, handover_date: '2027-12-31', internal_notes: 'not a fact' }]);
const setProject = (patch) => q(`UPDATE records SET data = data || $2 WHERE id = $1`, [PROJECT, patch]);
const content = async (n, project, approval) => {
  await q(`INSERT INTO mos_content(id, ref, title, project_id, data) VALUES ($1, $2, $3, $4, $5)`, [id(n), `C-${n}`, `Post ${n}`, project, approval ? { app_approval: approval } : {}]);
  return id(n);
};
const fresh = async (n) => one(`SELECT app_private.mw_freshness(c) FROM mos_content c WHERE id = $1`, [id(n)]);
const stamp = () => one(`SELECT app_private.mw_facts_stamp($1)`, [PROJECT]);

await test('the six keys are in the catalogue and follow what roles held, so nobody loses access', async () => {
  const keys = (await q(`SELECT key FROM app_permission_catalog WHERE key IN ('overview.view','facts.view','facts.approve','content.recheck','rules.view','rules.manage') ORDER BY key`)).map((r) => r.key);
  assert.deepEqual(keys, ['content.recheck', 'facts.approve', 'facts.view', 'overview.view', 'rules.manage', 'rules.view']);
  const held = async (role) => (await q(`SELECT permission_key FROM app_workspace_role_permissions WHERE role_id = $1 ORDER BY 1`, [role])).map((r) => r.permission_key);
  assert.deepEqual(await held(R_WRITER), ['content.view', 'facts.view', 'overview.view', 'studio.view']);
  assert.deepEqual(await held(R_MANAGER), ['campaigns.manage', 'campaigns.view', 'content.recheck', 'facts.approve', 'facts.view', 'overview.view', 'rules.manage', 'rules.view', 'studio.approve']);
  assert.deepEqual(await held(R_SALES), ['clients.view'], 'a sales role gains nothing');
});

await test('a project’s facts are its quotable fields; counts are shown but not fingerprinted', async () => {
  const live = await one(`SELECT app_private.mw_facts_live($1)`, [PROJECT]);
  assert.deepEqual(live.quotable.price, { min: 850000, max: 1200000 });
  assert.equal(live.quotable.internal_notes, undefined, 'only the quotable fields');
  assert.equal(live.counts.available_units, 12);
  assert.equal(live.quotable.sold_out, false);
  const before = await one(`SELECT app_private.mw_fingerprint(app_private.mw_facts_live($1))`, [PROJECT]);
  await setProject({ available_units: 11 });
  assert.equal(await one(`SELECT app_private.mw_fingerprint(app_private.mw_facts_live($1))`, [PROJECT]), before, 'a sale alone changes nothing marketing quotes');
  assert.equal((await one(`SELECT app_private.mw_facts_live($1)`, [OTHER])).quotable.sold_out, true);
  assert.equal(await one(`SELECT app_private.mw_facts_live($1)`, [id(99)]), null, 'no such project');
});

await test('facts are approved by facts.approve on what the person saw, once per change, and never edited', async () => {
  await refused(view('project', { project_id: PROJECT }, 'marketing:content.view'), 'WS403');
  const file = await view('project', { project_id: PROJECT });
  assert.equal(file.versions.length, 0);
  await refused(act('approve_facts', { project_id: PROJECT, fingerprint: file.fingerprint }, 'marketing:facts.view'), 'WS403');
  await refused(act('approve_facts', { project_id: PROJECT, fingerprint: '0'.repeat(32) }), 'WS409');
  await refused(act('approve_facts', { project_id: PROJECT }), 'WS422'); // the facts the person saw are required
  assert.deepEqual(await act('approve_facts', { project_id: PROJECT, fingerprint: file.fingerprint, note: 'price list of November' }), { version: 1, unchanged: false });
  assert.deepEqual(await act('approve_facts', { project_id: PROJECT, fingerprint: file.fingerprint }), { version: 1, unchanged: true });
  await refused(q(`UPDATE app_marketing_facts SET note = 'x'`));
  await refused(q(`DELETE FROM app_marketing_facts`));
  const again = await view('project', { project_id: PROJECT });
  assert.equal(again.versions[0].approved_by, MANAGER);
  assert.deepEqual(again.changes, []);
});

await test('approved work is current until a quotable fact changes; then it is stale and says what changed', async () => {
  await content(20, PROJECT, null);
  assert.equal((await fresh(20)).state, 'not_approved');
  await content(21, null, { round: 1 });
  assert.equal((await fresh(21)).state, 'no_project');
  await content(22, PROJECT, { round: 1 });
  assert.equal((await fresh(22)).state, 'unchecked', 'approved before facts were kept: labelled, not blocked');
  await content(23, PROJECT, { round: 1, facts: await stamp() });
  await content(24, PROJECT, { round: 1, facts: await stamp() });
  const current = await fresh(23);
  assert.deepEqual([current.state, current.approved_version], ['current', 1]);
  assert.match(current.fingerprint, /^[0-9a-f]{32}$/);
  await setProject({ available_units: 10 });
  assert.equal((await fresh(23)).state, 'current', 'one more sale');
  await setProject({ available_price_range: { min: 900000, max: 1200000 } });
  const f = await fresh(23);
  assert.equal(f.state, 'stale');
  assert.deepEqual(f.changes, [{ key: 'price', before: { min: 850000, max: 1200000 }, after: { min: 900000, max: 1200000 } }]);
});

await test('nothing stale is scheduled, released or advertised; a confirmation covers only these facts', async () => {
  const guard = (n) => q(`SELECT app_private.mw_require_current(c) FROM mos_content c WHERE id = $1`, [id(n)]);
  const e = await refused(guard(23), 'WS409');
  assert.match(e.message, /MARKETING:FACTS_CHANGED Post 23/);
  await guard(22); await guard(20); // not checked and not approved pass: other gates own them
  const seen = (await fresh(23)).fingerprint;
  await refused(act('confirm_content', { content_id: id(23), note: 'the price is not on the design', fingerprint: seen }, 'marketing:content.view'), 'WS403');
  await refused(act('confirm_content', { content_id: id(23), fingerprint: seen }), 'WS422'); // a reason is required
  await refused(act('confirm_content', { content_id: id(23), note: 'ok', fingerprint: seen }), 'WS422');
  await refused(act('confirm_content', { content_id: id(23), note: 'the price is not on the design', fingerprint: '0'.repeat(32) }), 'WS409'); // facts the person never saw
  const confirmed = await act('confirm_content', { content_id: id(23), note: 'the price is not on the design', fingerprint: seen });
  assert.deepEqual([confirmed.state, confirmed.confirmed_by, confirmed.note], ['confirmed', MANAGER, 'the price is not on the design']);
  assert.equal((await fresh(23)).state, 'confirmed');
  await guard(23);
  assert.equal((await fresh(24)).state, 'stale', 'the other post still needs its own look');
  const event = (await q(`SELECT kind, actor_user_id, detail FROM mos_content_events WHERE content_id = $1`, [id(23)]))[0];
  assert.equal(event.kind, 'facts_confirmed'); assert.equal(event.actor_user_id, MANAGER); assert.equal(event.detail.round, 1);
  assert.deepEqual(event.detail.quotable.price, { min: 900000, max: 1200000 }, 'the confirmation keeps the facts it covered');
  await setProject({ available_area_range: { min: 130, max: 210 } });
  const later = await fresh(23);
  assert.deepEqual([later.state, later.since, later.changes.map((x) => x.key)], ['stale', 'confirmed', ['area']], 'a later change is measured from the confirmed facts');
  // Work approved before facts were kept can be checked against today's facts, and is then watched like the rest.
  const unchecked = await fresh(22);
  assert.equal(unchecked.state, 'unchecked');
  assert.equal((await act('confirm_content', { content_id: id(22), note: 'checked the design against the price list', fingerprint: unchecked.fingerprint })).state, 'confirmed');
  await setProject({ available_area_range: { min: 140, max: 210 } });
  assert.deepEqual((await fresh(22)).changes.map((x) => x.key), ['area']);
});

await test('Meta objects whose ads carry stale work are named for the turn-on check', async () => {
  await q(`INSERT INTO app_meta_objects(meta_id, level, name, status, campaign_meta_id, adset_meta_id) VALUES
    ('730001', 'campaign', 'Fresh check', 'PAUSED', NULL, NULL), ('730002', 'ad', 'Ad of post 24', 'PAUSED', '730001', NULL)`);
  await q(`INSERT INTO mos_execution_ads(platform_ad_id, content_id) VALUES ('730002', $1)`, [id(24)]);
  const stale = await one(`SELECT public.app_marketing_object_stale('730001')`);
  assert.deepEqual(stale, [{ content_id: id(24), title: 'Post 24' }]);
  assert.deepEqual(await one(`SELECT public.app_marketing_object_stale('999999')`), []);
});

await test('stale work says where it is booked: a post handed to a platform, a running ad', async () => {
  const pub = await one(`INSERT INTO mos_publications(content_id, platform, scheduled_at, status) VALUES ($1, 'instagram', now() + interval '3 days', 'scheduled') RETURNING id`, [id(24)]);
  await q(`INSERT INTO app_marketing_execution(kind, content_id, publication_id, status) VALUES ('organic', $1, $2, 'submitted')`, [id(24), pub]);
  await q(`UPDATE app_meta_objects SET effective_status = 'ACTIVE' WHERE meta_id = '730002'`);
  const shown = await one(`SELECT app_private.mw_freshness_shown(c) FROM mos_content c WHERE id = $1`, [id(24)]);
  assert.deepEqual(shown.booked.posts.map((p) => [p.platform, p.status]), [['instagram', 'submitted']]);
  assert.deepEqual(shown.booked.ads, [{ meta_id: '730002', name: 'Ad of post 24' }]);
  assert.equal((await one(`SELECT app_private.mw_freshness_shown(c) FROM mos_content c WHERE id = $1`, [id(20)])).booked, undefined, 'only stale work carries it');
  await q(`UPDATE app_meta_objects SET effective_status = 'PAUSED' WHERE meta_id = '730002'`);
});

await test('reads follow the content scope a person holds, as row security does', async () => {
  const writer = 'marketing:overview.view,marketing:content.view,marketing:facts.view';
  assert.deepEqual((await view('attention', {}, writer, WRITER, 'own')).stale, [], 'others’ stale work is not listed to an own-scope writer');
  assert.deepEqual(await view('freshness', {}, writer, WRITER, 'own'), {});
  assert.deepEqual((await view('project', { project_id: PROJECT }, writer, WRITER, 'own')).content, []);
  const counts = (await view('projects', {}, writer, WRITER, 'own')).projects.find((p) => p.id === PROJECT).content;
  assert.equal(counts.total, 0);
  await q(`INSERT INTO mos_content(id, ref, title, project_id, created_by_user_id, data) VALUES ($1, 'C-27', 'Writer''s post', $2, $3, $4)`,
    [id(27), PROJECT, WRITER, { app_approval: { round: 1, facts: { fingerprint: '0'.repeat(32), quotable: {} } } }]);
  assert.deepEqual((await view('attention', {}, writer, WRITER, 'own')).stale.map((x) => x.id), [id(27)]);
  assert.deepEqual(Object.keys(await view('freshness', {}, writer, WRITER, 'own')), [id(27)]);
  await q(`UPDATE mos_content SET archived_at = now() WHERE id = $1`, [id(27)]);
});

await test('the home lists stale work and changed projects only to the keys that open them', async () => {
  const a = await view('attention');
  assert.deepEqual(a.stale.map((x) => x.id).sort(), [id(22), id(23), id(24)]);
  assert.equal(a.stale.find((x) => x.id === id(24)).booked.posts.length, 1);
  assert.deepEqual(a.facts_changed.map((x) => x.id), [PROJECT]);
  const writer = await view('attention', {}, 'marketing:overview.view', WRITER);
  assert.equal(writer.stale, null); assert.equal(writer.facts_changed, null); assert.equal(writer.meta_changes, null); assert.equal(writer.notices, null);
  await refused(view('attention', {}, 'marketing:content.view'), 'WS403');
  const badges = await view('freshness', { ids: [id(23)] }, 'marketing:content.view', WRITER);
  assert.deepEqual(Object.keys(badges), [id(23)]);
  await refused(view('freshness', {}, 'sales:clients.view'), 'WS403');
});

await test('a planned date is planning only: content.plan, a time zone, a sensible year, an event, and nothing outbound', async () => {
  const soon = new Date(Date.now() + 20 * 86400_000).toISOString().slice(0, 10);
  await refused(act('plan_date', { content_id: id(20), target_publish_at: `${soon}T09:00:00+03:00` }, 'marketing:content.view'), 'WS403');
  await refused(act('plan_date', { content_id: id(20), target_publish_at: `${soon}T09:00:00` }), 'WS422');
  for (const year of ['0002', '0020', '0202', '2099']) await refused(act('plan_date', { content_id: id(20), target_publish_at: `${year}-11-20T09:00:00+03:00` }), 'WS422');
  const publications = await one(`SELECT count(*)::int FROM mos_publications`);
  const r = await act('plan_date', { content_id: id(20), target_publish_at: `${soon}T09:00:00+03:00` });
  assert.equal(new Date(r.target_publish_at).toISOString(), `${soon}T06:00:00.000Z`);
  assert.equal(await one(`SELECT count(*)::int FROM mos_publications`), publications, 'nothing is scheduled');
  assert.equal(await one(`SELECT kind FROM mos_content_events WHERE content_id = $1`, [id(20)]), 'planned_date');
  await act('plan_date', { content_id: id(20), target_publish_at: null });
  assert.equal(await one(`SELECT target_publish_at FROM mos_content WHERE id = $1`, [id(20)]), null);
});

await test('moving a planned date moves the open steps planned from it, never a deadline a person set', async () => {
  const day = (n) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
  const steps = [{ key: 'write', duration_value: 2, duration_unit: 'days' }, { key: 'design', duration_value: 3, duration_unit: 'days' }, { key: 'review', duration_value: 1, duration_unit: 'days' }];
  const planned = await one(`SELECT app_private.mk_plan($1, $2::timestamptz)`, [JSON.stringify(steps), `${day(30)}T09:00:00+03:00`]);
  const due = (key) => planned.find((s) => s.key === key).due_at;
  await q(`INSERT INTO mos_content(id, ref, title, project_id, target_publish_at, due_at, data) VALUES ($1, 'C-28', 'Planned post', $2, $3, $4, $5)`,
    [id(28), PROJECT, `${day(30)}T09:00:00+03:00`, due('review'), { app_steps: planned }]);
  await q(`INSERT INTO workflow_role_tasks(id, subject_table, subject_id, step_key, due_at, plan_due_at) VALUES ($1, 'mos_content', $3, 'write', $4, $4), ($2, 'mos_content', $3, 'design', now() + interval '40 days', $5)`,
    [id(201), id(202), id(28), due('write'), due('design')]);
  const moved = await act('plan_date', { content_id: id(28), target_publish_at: `${day(10)}T09:00:00+03:00` });
  assert.deepEqual([moved.moved_steps, moved.kept_steps], [1, 1]);
  const write = await one(`SELECT due_at FROM workflow_role_tasks WHERE id = $1`, [id(201)]);
  assert.equal(new Date(write).toISOString().slice(0, 10), day(6), 'writing is now due four days before the new date (design 3, review 1)');
  assert.ok(new Date(await one(`SELECT due_at FROM workflow_role_tasks WHERE id = $1`, [id(202)])) > new Date(Date.now() + 39 * 86400_000), 'a hand-set deadline stays');
  const content = (await q(`SELECT due_at, data FROM mos_content WHERE id = $1`, [id(28)]))[0];
  assert.equal(new Date(content.due_at).toISOString(), `${day(10)}T06:00:00.000Z`);
  assert.equal(content.data.app_steps.find((s) => s.key === 'review').due_at.slice(0, 10), day(10));
  const soon = await act('plan_date', { content_id: id(28), target_publish_at: `${day(2)}T09:00:00+03:00` });
  assert.equal(soon.past_steps, 1, 'a step that is now overdue is counted, so the screen can say so');

  // Later revisions follow the original planned source; their own dynamic and hand-set dates do not.
  await q(`INSERT INTO mos_content(id, ref, title, project_id, target_publish_at, data) VALUES ($1, 'C-29', 'Second revision', $2, $3, $4)`,
    [id(29), PROJECT, `${day(30)}T09:00:00+03:00`, { app_steps: planned }]);
  const dynamicDeadline = await one(`SELECT now() + interval '20 days'`);
  await q(`INSERT INTO workflow_role_tasks(id, subject_table, subject_id, step_key, round, due_at, plan_due_at) VALUES
    ($1, 'mos_content', $4, 'write', 2, $5, $5),
    ($2, 'mos_content', $4, 'design', 2, now() + interval '40 days', $6),
    ($3, 'mos_content', $4, 'review', 2, $7, $7)`,
    [id(203), id(204), id(205), id(29), due('write'), due('design'), dynamicDeadline]);
  const dynamicBefore = (await q(`SELECT due_at, plan_due_at FROM workflow_role_tasks WHERE id = $1`, [id(205)]))[0];
  assert.equal(new Date(dynamicBefore.due_at).toISOString(), new Date(dynamicBefore.plan_due_at).toISOString(), 'the real revision creator stamps both dates');
  assert.notEqual(new Date(dynamicBefore.plan_due_at).toISOString(), new Date(due('review')).toISOString(), 'its dynamic stamp differs from the original plan');
  const revision = await act('plan_date', { content_id: id(29), target_publish_at: `${day(12)}T09:00:00+03:00` });
  assert.deepEqual([revision.moved_steps, revision.kept_steps, revision.past_steps], [1, 2, 0]);
  assert.equal(new Date(await one(`SELECT due_at FROM workflow_role_tasks WHERE id = $1`, [id(203)])).toISOString().slice(0, 10), day(8), 'round two’s derived writing date moved');
  assert.ok(new Date(await one(`SELECT due_at FROM workflow_role_tasks WHERE id = $1`, [id(204)])) > new Date(Date.now() + 39 * 86400_000), 'round two’s manual override stayed');
  const dynamicAfter = (await q(`SELECT due_at, plan_due_at FROM workflow_role_tasks WHERE id = $1`, [id(205)]))[0];
  assert.equal(new Date(dynamicAfter.due_at).toISOString(), new Date(dynamicBefore.due_at).toISOString(), 'a revision-specific dynamic due date stayed exact');
  assert.equal(new Date(dynamicAfter.plan_due_at).toISOString(), new Date(dynamicBefore.plan_due_at).toISOString(), 'its original dynamic stamp stayed exact');
});

await test('day notes are added, listed for a period and archived', async () => {
  await refused(act('note_add', { day: '2026-11-20', body: 'Launch' }, 'marketing:content.view'), 'WS403');
  await refused(act('note_add', { day: '2026-11-20', body: 'x'.repeat(501) }), 'WS422');
  const { id: note } = await act('note_add', { day: '2026-11-20', body: 'Launch event at the site', project_id: PROJECT });
  assert.equal((await view('notes', { from: '2026-11-01', to: '2026-11-30' }, 'marketing:content.view')).length, 1);
  await refused(view('notes', { from: '2026-01-01', to: '2026-12-31' }, 'marketing:content.view'), 'WS422');
  await act('note_archive', { id: note });
  assert.equal((await view('notes', { from: '2026-11-01', to: '2026-11-30' }, 'marketing:content.view')).length, 0);
  await act('note_restore', { id: note }); // undo
  assert.equal((await view('notes', { from: '2026-11-01', to: '2026-11-30' }, 'marketing:content.view')).length, 1);
  await act('note_archive', { id: note });
});

const RULE = { level: 'campaign', window_days: 7, conditions: [{ metric: 'cost_per_conversation', op: '>', value: 40 }], min_spend: 100,
  cooldown_hours: 24, max_notices_per_day: 5, recipients: [MANAGER] };
let rule;
await test('a rule is checked against its definition, saved by rules.manage, and versioned', async () => {
  await refused(act('rule_save', { name: 'x', definition: RULE }, 'marketing:rules.view'), 'WS403');
  await refused(act('rule_save', { name: 'x', definition: { ...RULE, level: 'account' } }), 'WS422');
  await refused(act('rule_save', { name: 'x', definition: { ...RULE, conditions: [] } }), 'WS422');
  await refused(act('rule_save', { name: 'x', definition: { ...RULE, conditions: [{ metric: 'roas', op: '>', value: 1 }] } }), 'WS422');
  await refused(act('rule_save', { name: 'x', definition: { ...RULE, recipients: [GONE] } }), 'WS422');
  await refused(act('rule_save', { name: 'x', definition: { ...RULE, recipients: [WRITER] } }), 'WS422'); // cannot open the rules a notice links to
  rule = await act('rule_save', { name: 'Expensive conversations', definition: RULE });
  assert.equal(rule.version, 1);
  await refused(act('rule_save', { id: rule.id, name: 'Expensive', definition: RULE, expected_version: 9 }), 'WS409');
  const saved = await act('rule_save', { id: rule.id, name: 'Expensive conversations', definition: RULE, expected_version: 1 });
  assert.equal(saved.version, 2);
  assert.equal(await one(`SELECT count(*)::int FROM app_marketing_rule_versions WHERE rule_id = $1`, [rule.id]), 2);
  await refused(q(`UPDATE app_marketing_rule_versions SET name = 'x'`));
  const list = await view('rules', {}, 'marketing:rules.view');
  assert.equal(list.rules[0].definition.cadence_minutes, 60, 'defaults are filled in');
  assert.deepEqual(list.people.map((p) => p.id).sort(), [MANAGER, VIEWER].sort(), 'the people a rule may tell');
  assert.equal(list.automatic, false, 'no import timer here');
});

await test('a check skips, rather than concludes, when Meta’s numbers do not cover the window', async () => {
  const run = await act('rule_check', { id: rule.id });
  assert.equal(run.status, 'skipped'); assert.equal(run.reason, 'data_not_imported');
  await q(`UPDATE app_private.meta_insights_state SET last_success_at = now() - interval '3 days', backfilled_from = current_date - 60, timezone = 'Asia/Riyadh' WHERE singleton`);
  const stale = await act('rule_check', { id: rule.id });
  assert.equal(stale.status, 'skipped');
  assert.match(stale.reason, /^data_(partial|stale)$/);
});

await test('it matches, excludes and holds back by named reasons, tells people once, and changes nothing at Meta', async () => {
  await q(`UPDATE app_private.meta_insights_state SET last_success_at = now(), backfilled_from = current_date - 60 WHERE singleton`);
  await q(`INSERT INTO app_meta_objects(meta_id, level, name, status) VALUES
    ('740001', 'campaign', 'Costly', 'ACTIVE'), ('740002', 'campaign', 'Too small', 'ACTIVE'), ('740003', 'campaign', 'Paused one', 'PAUSED'),
    ('740004', 'campaign', 'Waiting change', 'ACTIVE'), ('740005', 'campaign', 'Cheap', 'ACTIVE'), ('740006', 'campaign', 'Silent', 'ACTIVE'),
    ('740007', 'campaign', 'Paused by a person', 'PAUSED')`);
  const day = `(now() AT TIME ZONE 'Asia/Riyadh')::date - 1`;
  await q(`INSERT INTO app_meta_insights_daily(level, meta_id, day, spend, impressions, link_clicks, conversations, first_replies) VALUES
    ('campaign', '740001', ${day}, 500, 10000, 100, 5, 5), ('campaign', '740002', ${day}, 50, 900, 9, 1, 1), ('campaign', '740003', ${day}, 500, 9000, 90, 5, 5),
    ('campaign', '740004', ${day}, 500, 9000, 90, 5, 5), ('campaign', '740005', ${day}, 400, 9000, 90, 20, 20), ('campaign', '740006', ${day}, 300, 9000, 90, 0, 0),
    ('campaign', '740007', ${day}, 500, 9000, 90, 5, 5)`);
  await q(`INSERT INTO app_meta_changes(meta_id, level, action, requested, status) VALUES ('740004', 'campaign', 'pause', '{"status":"PAUSED"}', 'uncertain')`);
  await q(`INSERT INTO app_meta_changes(meta_id, level, action, requested, status, requested_by, finished_at) VALUES ('740007', 'campaign', 'pause', '{"status":"PAUSED"}', 'confirmed', $1, now())`, [VIEWER]);
  const metaBefore = await q(`SELECT meta_id, status FROM app_meta_objects ORDER BY meta_id`);
  // Off, a check is a trial: it shows what would match and tells nobody.
  const trial = await act('rule_check', { id: rule.id });
  const trialCostly = (await q(`SELECT outcome, reason, notified FROM app_marketing_rule_results WHERE run_id = $1 AND meta_id = '740001'`, [trial.id]))[0];
  assert.deepEqual([trialCostly.outcome, trialCostly.reason, trialCostly.notified, trial.told, trial.automatic], ['matched', 'rule_off', false, 0, false]);
  assert.equal(await one(`SELECT count(*)::int FROM notifications`), 0);
  rule = await act('rule_enable', { id: rule.id, expected_version: 2 });
  const run = await act('rule_check', { id: rule.id });
  assert.equal(run.status, 'completed');
  const out = Object.fromEntries((await q(`SELECT meta_id, outcome, reason, notified, metrics FROM app_marketing_rule_results WHERE run_id = $1`, [run.id])).map((r) => [r.meta_id, r]));
  assert.equal(out['740001'].outcome, 'matched'); assert.equal(out['740001'].notified, true);
  assert.equal(Number(out['740001'].metrics.cost_per_conversation), 100);
  assert.deepEqual([out['740002'].outcome, out['740002'].reason], ['excluded', 'not_enough_data']);
  assert.deepEqual([out['740003'].outcome, out['740003'].reason], ['excluded', 'paused']);
  assert.deepEqual([out['740007'].outcome, out['740007'].reason, out['740007'].metrics.paused_by_person.by], ['excluded', 'paused_by_person', VIEWER]);
  assert.deepEqual([out['740004'].outcome, out['740004'].reason], ['excluded', 'change_unresolved']);
  assert.equal(out['740005'].outcome, 'no_match');
  // 300 spent and no conversation yet: the next one costs at least 300, so "above 40" holds, with no made-up cost.
  assert.deepEqual([out['740006'].outcome, out['740006'].notified, out['740006'].metrics.cost_per_conversation, out['740006'].metrics.no_conversations], ['matched', true, null, true]);
  assert.deepEqual([run.notices, run.told], [2, 1]);
  const told = await q(`SELECT user_id, kind, url, body_en FROM notifications`);
  assert.equal(told.length, 1); assert.equal(told[0].user_id, MANAGER); assert.equal(told[0].url, `/m/rules/${rule.id}`);
  assert.match(told[0].body_en, /Costly/); assert.match(told[0].body_en, /Silent/);
  const again = await act('rule_check', { id: rule.id });
  const second = (await q(`SELECT outcome, reason FROM app_marketing_rule_results WHERE run_id = $1 AND meta_id = '740001'`, [again.id]))[0];
  assert.deepEqual([second.outcome, second.reason], ['held', 'cooldown']);
  assert.deepEqual(await q(`SELECT meta_id, status FROM app_meta_objects ORDER BY meta_id`), metaBefore, 'a rule changes nothing');
  await refused(q(`DELETE FROM app_marketing_rule_results`));
  const notices = (await view('attention')).notices;
  assert.deepEqual(notices.map((x) => x.meta_id).sort(), ['740001', '740006']);
  assert.deepEqual((await view('attention', {}, 'marketing:overview.view,marketing:rules.view', VIEWER)).notices, [], 'only the people it told see its notices');
});

await test('a person added to a rule after a check does not see that check’s notice on Home', async () => {
  await q(`UPDATE app_marketing_rules SET definition = jsonb_set(definition, '{recipients}', $2) WHERE id = $1`, [rule.id, JSON.stringify([MANAGER, VIEWER])]);
  assert.deepEqual((await view('attention', {}, 'marketing:overview.view,marketing:rules.view', VIEWER)).notices, []);
  await q(`UPDATE app_marketing_rules SET definition = jsonb_set(definition, '{recipients}', $2) WHERE id = $1`, [rule.id, JSON.stringify([MANAGER])]);
});

await test('a rule whose only recipient can no longer open rules reports nobody it can tell', async () => {
  await q(`DELETE FROM test_user_keys WHERE user_id = $1 AND key = 'rules.view'`, [MANAGER]);
  const perms = 'marketing:overview.view,marketing:rules.view';
  assert.equal((await view('rules', {}, perms, VIEWER)).rules.find((x) => x.id === rule.id).tellable, 0);
  assert.equal((await view('rule', { id: rule.id }, perms, VIEWER)).rule.tellable, 0);
  await q(`INSERT INTO test_user_keys VALUES ($1, 'rules.view')`, [MANAGER]);
});

await test('the daily limit holds back the rest, and switching a rule needs its current version', async () => {
  const tightDef = { ...RULE, min_spend: 0, conditions: [{ metric: 'spend', op: '>=', value: 100 }], max_notices_per_day: 1 };
  const tight = await act('rule_save', { name: 'Any spend', definition: tightDef });
  await refused(act('rule_enable', { id: tight.id, expected_version: 7 }), 'WS409');
  const on = await act('rule_enable', { id: tight.id, expected_version: 1 });
  assert.deepEqual([on.enabled, on.version], [true, 2]);
  await refused(act('rule_save', { id: tight.id, name: 'Any spend', definition: { ...tightDef, recipients: [] }, expected_version: 2 }), 'WS422'); // a rule that is on tells someone
  const run = await act('rule_check', { id: tight.id });
  const outcomes = (await q(`SELECT outcome, reason FROM app_marketing_rule_results WHERE run_id = $1 AND outcome IN ('matched', 'held') ORDER BY meta_id`, [run.id]));
  assert.equal(outcomes.filter((o) => o.outcome === 'matched').length, 1);
  assert.ok(outcomes.filter((o) => o.outcome === 'held').every((o) => o.reason === 'daily_limit') && outcomes.length > 1);
  await act('rule_archive', { id: tight.id, expected_version: 2 });
  const nobody = await act('rule_save', { name: 'Nobody to tell', definition: { ...RULE, recipients: [] } });
  await refused(act('rule_enable', { id: nobody.id, expected_version: 1 }), 'WS422');
  await refused(act('rule_check', { id: tight.id }), 'WS422');
});

await test('rules that are on are checked after each import of Meta’s numbers, at most once per cadence', async () => {
  const auto = await act('rule_save', { name: 'After import', definition: { ...RULE, conditions: [{ metric: 'spend', op: '>', value: 450 }] } });
  await act('rule_enable', { id: auto.id, expected_version: 1 });
  const runs = (ruleId) => q(`SELECT automatic, checked_by, told, status FROM app_marketing_rule_runs WHERE rule_id = $1 ORDER BY at`, [ruleId]);
  await q(`UPDATE app_private.meta_insights_state SET last_success_at = now() - interval '3 days' WHERE singleton`);
  const skipped = await act('rule_check', { id: auto.id });
  assert.equal(skipped.status, 'skipped', 'a manual skipped check is not an automatic completed one');
  const handChecked = (await runs(rule.id)).length;
  await q(`UPDATE app_private.meta_insights_state SET last_success_at = now() WHERE singleton`);
  await afterImport();
  const after = await runs(auto.id);
  assert.equal(after.length, 2); assert.deepEqual([after[1].automatic, after[1].checked_by, after[1].told], [true, null, 1]);
  assert.equal((await runs(rule.id)).length, handChecked + 1, 'a manual completed check does not count toward the automatic cadence');
  await q(`UPDATE app_private.meta_insights_state SET last_success_at = now() + interval '1 second' WHERE singleton`);
  await afterImport();
  assert.equal((await runs(auto.id)).length, 2, 'within its cadence it is not checked again');
  await q(`UPDATE app_private.meta_insights_state SET timezone = 'Asia/Riyadh' WHERE singleton`);
  await afterImport();
  assert.equal((await runs(auto.id)).length, 2, 'an unrelated update runs nothing by itself');
});

await test('the post-import step checks five due rules and leaves the rest for the next call', async () => {
  for (let i = 0; i < 6; i++) {
    const made = await act('rule_save', { name: `Due ${i}`, definition: RULE });
    await act('rule_enable', { id: made.id, expected_version: 1 });
  }
  const result = await afterImport();
  assert.deepEqual(result, { checked: 5, failed: 0, due_left: 1 });
});

await test('a non-numeric rule cadence falls back instead of breaking the post-import step', async () => {
  const made = await act('rule_save', { name: 'Unusual cadence', definition: RULE });
  await act('rule_enable', { id: made.id, expected_version: 1 });
  await q(`UPDATE app_marketing_rules SET definition = definition || '{"cadence_minutes":"often"}' WHERE id = $1`, [made.id]);
  const result = await afterImport();
  assert.equal(result.failed, 0);
  assert.equal(await one(`SELECT count(*)::int FROM app_marketing_rule_runs WHERE rule_id = $1 AND automatic`, [made.id]), 1);
});

await test('automatic attempts rotate past repeated skips and failures so a later healthy rule is checked', async () => {
  await q(`UPDATE app_marketing_rules SET enabled = false`);
  const old = [];
  for (let i = 0; i < 5; i++) {
    const made = await act('rule_save', { name: `Old automatic ${i}`, definition: { ...RULE, window_days: i === 0 ? 7 : 90 } });
    old.push(made.id);
    await act('rule_enable', { id: made.id, expected_version: 1 });
    await q(`UPDATE app_marketing_rules SET created_at = now() - interval '10 days' + make_interval(secs => $2) WHERE id = $1`, [made.id, i]);
  }
  // This oldest rule fails before it can write a run; its attempt must still rotate it behind the others.
  await q(`UPDATE app_marketing_rules SET definition = definition || '{"conditions":null}' WHERE id = $1`, [old[0]]);
  const healthy = await act('rule_save', { name: 'Later healthy rule', definition: { ...RULE, conditions: [{ metric: 'spend', op: '>', value: 999999 }] } });
  await act('rule_enable', { id: healthy.id, expected_version: 1 });
  const noticesBefore = await one(`SELECT count(*)::int FROM notifications WHERE dedupe_key LIKE 'marketing_rule:%'`);
  const first = await afterImport();
  assert.deepEqual(first, { checked: 4, failed: 1, due_left: 1 });
  assert.ok(first.checked + first.failed <= 5, 'one call never attempts more than five rules');
  assert.equal(await one(`SELECT count(*)::int FROM app_marketing_rule_runs WHERE rule_id = $1`, [healthy.id]), 0, 'the five older attempts filled the first call');
  assert.equal(await one(`SELECT count(*)::int FROM app_marketing_rule_runs WHERE rule_id = $1`, [old[0]]), 0, 'the failure left no run');
  assert.ok(await one(`SELECT last_automatic_attempt_at FROM app_marketing_rules WHERE id = $1`, [old[0]]), 'the failed attempt is still recorded');

  const second = await afterImport();
  // Six rules are still due: four complete and one fails within the five-attempt limit, leaving one.
  assert.deepEqual(second, { checked: 4, failed: 1, due_left: 1 });
  assert.ok(second.checked + second.failed <= 5, 'a failure uses an attempt but is not a completed check');
  const run = await one(`SELECT jsonb_build_object('status', status, 'automatic', automatic) FROM app_marketing_rule_runs WHERE rule_id = $1`, [healthy.id]);
  assert.deepEqual(run, { status: 'completed', automatic: true }, 'the null/oldest-attempt ordering reaches the healthy sixth rule next');
  assert.equal(await one(`SELECT count(*)::int FROM notifications WHERE dedupe_key LIKE 'marketing_rule:%'`), noticesBefore, 'the healthy no-match check sends nothing');
  await q(`UPDATE app_marketing_rules SET enabled = false`);
});

await test('removing a person keeps the history: only who did it is cleared', async () => {
  const LEAVER = id(5);
  await q(`INSERT INTO users(id, name_en) VALUES ($1, 'Leaver')`, [LEAVER]);
  const file = await view('project', { project_id: OTHER }, ALL, LEAVER);
  await act('approve_facts', { project_id: OTHER, fingerprint: file.fingerprint }, ALL, LEAVER);
  await q(`DELETE FROM users WHERE id = $1`, [LEAVER]);
  const row = (await q(`SELECT version, approved_by FROM app_marketing_facts WHERE project_id = $1`, [OTHER]))[0];
  assert.deepEqual([row.version, row.approved_by], [1, null]);
  await refused(q(`UPDATE app_marketing_facts SET note = 'x' WHERE project_id = $1`, [OTHER]));
  await refused(q(`UPDATE app_marketing_facts SET approved_by = $2 WHERE project_id = $1`, [OTHER, MANAGER]));
});

await test('one unresolved Meta change per object, attempted or uncertain', async () => {
  await refused(q(`INSERT INTO app_meta_changes(meta_id, level, action, requested, status) VALUES ('740004', 'campaign', 'resume', '{"status":"ACTIVE"}', 'attempted')`), '23505');
  await q(`UPDATE app_meta_changes SET status = 'rejected' WHERE meta_id = '740004'`);
  await q(`INSERT INTO app_meta_changes(meta_id, level, action, requested, status) VALUES ('740004', 'campaign', 'resume', '{"status":"ACTIVE"}', 'attempted')`);
  assert.equal(await one(`SELECT to_regclass('public.app_meta_changes_one_open')`), null);
});

await test('the screens call two functions; the rest stays private', async () => {
  const can = (role, fn) => one(`SELECT has_function_privilege($1, $2, 'EXECUTE')`, [role, fn]);
  assert.equal(await can('authenticated', 'public.app_marketing_view(text,jsonb)'), true);
  assert.equal(await can('authenticated', 'public.app_marketing_act(text,jsonb)'), true);
  assert.equal(await can('anon', 'public.app_marketing_view(text,jsonb)'), false);
  assert.equal(await can('authenticated', 'app_private.mw_rule_check(uuid,uuid)'), false);
  assert.equal(await can('authenticated', 'public.app_marketing_object_stale(text)'), false);
  assert.equal(await can('service_role', 'public.app_marketing_object_stale(text)'), true);
  assert.equal(await can('service_role', 'app_private.mw_require_current(public.mos_content)'), true);
  assert.equal(await can('service_role', 'public.app_marketing_rules_after_import()'), true);
  assert.equal(await can('authenticated', 'public.app_marketing_rules_after_import()'), false);
  assert.equal(await can('anon', 'public.app_marketing_rules_after_import()'), false);
  assert.equal(await can('service_role', 'public.app_marketing_content_current(uuid)'), true);
  assert.equal(await can('authenticated', 'public.app_marketing_content_current(uuid)'), false);
  assert.equal(await one(`SELECT to_regprocedure('app_private.mw_rules_after_import()')`), null);
  for (const t of ['app_marketing_facts', 'app_marketing_rules', 'app_marketing_rule_runs', 'app_marketing_rule_results', 'app_marketing_notes'])
    assert.equal(await one(`SELECT has_table_privilege('authenticated', $1, 'SELECT')`, [`public.${t}`]), false, t);
});

console.log(`${passed} marketing workspace checks passed`);
await db.close();

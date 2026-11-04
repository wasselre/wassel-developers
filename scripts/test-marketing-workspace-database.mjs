// Local PGlite checks for 20261104200000_marketing_workspace.sql (docs/marketing-workspace.md): the six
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
CREATE SCHEMA app_private;
GRANT USAGE ON SCHEMA public, app_private TO authenticated, service_role;
CREATE TABLE public.users(id uuid PRIMARY KEY, name_ar text DEFAULT '', name_en text DEFAULT '', email text, is_active boolean DEFAULT true);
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
  data jsonb NOT NULL DEFAULT '{}', target_publish_at timestamptz, archived_at timestamptz, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
CREATE TABLE public.mos_content_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), content_id uuid NOT NULL, kind text NOT NULL, actor_user_id uuid,
  at timestamptz NOT NULL DEFAULT now(), detail jsonb NOT NULL DEFAULT '{}');
CREATE TABLE public.mos_publications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), content_id uuid);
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

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const one = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
await q(`INSERT INTO users(id, name_en, is_active) VALUES ($1, 'Manager', true), ($2, 'Writer', true), ($3, 'Viewer', true), ($4, 'Gone', false)`, [MANAGER, WRITER, VIEWER, GONE]);
const as = async (user, perms, fn) => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.user', '${user}', false); SELECT set_config('test.perms', '${perms}', false);`);
  try { return await fn(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.user', '', false); SELECT set_config('test.perms', '', false);`); }
};
const ALL = ['overview.view', 'facts.view', 'facts.approve', 'content.recheck', 'content.view', 'content.plan', 'rules.view', 'rules.manage', 'campaigns.view'].map((k) => `marketing:${k}`).join(',');
const view = (action, payload = {}, perms = ALL, user = MANAGER) => as(user, perms, () => one('SELECT public.app_marketing_view($1, $2)', [action, payload]));
const act = (action, payload = {}, perms = ALL, user = MANAGER) => as(user, perms, () => one('SELECT public.app_marketing_act($1, $2)', [action, payload]));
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
  assert.deepEqual(await act('approve_facts', { project_id: PROJECT, fingerprint: file.fingerprint, note: 'price list of November' }), { version: 1, unchanged: false });
  assert.deepEqual(await act('approve_facts', { project_id: PROJECT }), { version: 1, unchanged: true });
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
  assert.deepEqual(await fresh(23), { state: 'current', approved_version: 1 });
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
  await refused(act('confirm_content', { content_id: id(23) }, 'marketing:content.view'), 'WS403');
  assert.deepEqual(await act('confirm_content', { content_id: id(23), note: 'the price is not on the design' }), { state: 'confirmed' });
  assert.equal((await fresh(23)).state, 'confirmed');
  await guard(23);
  assert.equal((await fresh(24)).state, 'stale', 'the other post still needs its own look');
  const event = (await q(`SELECT kind, actor_user_id, detail FROM mos_content_events WHERE content_id = $1`, [id(23)]))[0];
  assert.equal(event.kind, 'facts_confirmed'); assert.equal(event.actor_user_id, MANAGER); assert.equal(event.detail.round, 1);
  await setProject({ available_area_range: { min: 130, max: 210 } });
  assert.equal((await fresh(23)).state, 'stale', 'a later change needs a later confirmation');
});

await test('Meta objects whose ads carry stale work are named for the turn-on check', async () => {
  await q(`INSERT INTO app_meta_objects(meta_id, level, name, status, campaign_meta_id, adset_meta_id) VALUES
    ('730001', 'campaign', 'Fresh check', 'PAUSED', NULL, NULL), ('730002', 'ad', 'Ad of post 24', 'PAUSED', '730001', NULL)`);
  await q(`INSERT INTO mos_execution_ads(platform_ad_id, content_id) VALUES ('730002', $1)`, [id(24)]);
  const stale = await one(`SELECT public.app_marketing_object_stale('730001')`);
  assert.deepEqual(stale, [{ content_id: id(24), title: 'Post 24' }]);
  assert.deepEqual(await one(`SELECT public.app_marketing_object_stale('999999')`), []);
});

await test('the home lists stale work and changed projects only to the keys that open them', async () => {
  const a = await view('attention');
  assert.deepEqual(a.stale.map((x) => x.id).sort(), [id(23), id(24)]);
  assert.deepEqual(a.facts_changed.map((x) => x.id), [PROJECT]);
  const writer = await view('attention', {}, 'marketing:overview.view', WRITER);
  assert.equal(writer.stale, null); assert.equal(writer.facts_changed, null); assert.equal(writer.meta_changes, null); assert.equal(writer.notices, null);
  await refused(view('attention', {}, 'marketing:content.view'), 'WS403');
  const badges = await view('freshness', { ids: [id(23)] }, 'marketing:content.view', WRITER);
  assert.deepEqual(Object.keys(badges), [id(23)]);
  await refused(view('freshness', {}, 'sales:clients.view'), 'WS403');
});

await test('a planned date is planning only: content.plan, a time zone, an event, and nothing outbound', async () => {
  await refused(act('plan_date', { content_id: id(20), target_publish_at: '2026-11-20T09:00:00+03:00' }, 'marketing:content.view'), 'WS403');
  await refused(act('plan_date', { content_id: id(20), target_publish_at: '2026-11-20T09:00:00' }), 'WS422');
  const r = await act('plan_date', { content_id: id(20), target_publish_at: '2026-11-20T09:00:00+03:00' });
  assert.equal(new Date(r.target_publish_at).toISOString(), '2026-11-20T06:00:00.000Z');
  assert.equal(await one(`SELECT count(*)::int FROM mos_publications`), 0);
  assert.equal(await one(`SELECT kind FROM mos_content_events WHERE content_id = $1`, [id(20)]), 'planned_date');
  await act('plan_date', { content_id: id(20), target_publish_at: null });
  assert.equal(await one(`SELECT target_publish_at FROM mos_content WHERE id = $1`, [id(20)]), null);
});

await test('day notes are added, listed for a period and archived', async () => {
  await refused(act('note_add', { day: '2026-11-20', body: 'Launch' }, 'marketing:content.view'), 'WS403');
  await refused(act('note_add', { day: '2026-11-20', body: 'x'.repeat(501) }), 'WS422');
  const { id: note } = await act('note_add', { day: '2026-11-20', body: 'Launch event at the site', project_id: PROJECT });
  assert.equal((await view('notes', { from: '2026-11-01', to: '2026-11-30' }, 'marketing:content.view')).length, 1);
  await refused(view('notes', { from: '2026-01-01', to: '2026-12-31' }, 'marketing:content.view'), 'WS422');
  await act('note_archive', { id: note });
  assert.equal((await view('notes', { from: '2026-11-01', to: '2026-11-30' }, 'marketing:content.view')).length, 0);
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
  rule = await act('rule_save', { name: 'Expensive conversations', definition: RULE });
  assert.equal(rule.version, 1);
  await refused(act('rule_save', { id: rule.id, name: 'Expensive', definition: RULE, expected_version: 9 }), 'WS409');
  const saved = await act('rule_save', { id: rule.id, name: 'Expensive conversations', definition: RULE, expected_version: 1 });
  assert.equal(saved.version, 2);
  assert.equal(await one(`SELECT count(*)::int FROM app_marketing_rule_versions WHERE rule_id = $1`, [rule.id]), 2);
  await refused(q(`UPDATE app_marketing_rule_versions SET name = 'x'`));
  const list = await view('rules', {}, 'marketing:rules.view');
  assert.equal(list.rules[0].definition.cadence_minutes, 60, 'defaults are filled in');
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
    ('740004', 'campaign', 'Waiting change', 'ACTIVE'), ('740005', 'campaign', 'Cheap', 'ACTIVE'), ('740006', 'campaign', 'Silent', 'ACTIVE')`);
  const day = `(now() AT TIME ZONE 'Asia/Riyadh')::date - 1`;
  await q(`INSERT INTO app_meta_insights_daily(level, meta_id, day, spend, impressions, link_clicks, conversations, first_replies) VALUES
    ('campaign', '740001', ${day}, 500, 10000, 100, 5, 5), ('campaign', '740002', ${day}, 50, 900, 9, 1, 1), ('campaign', '740003', ${day}, 500, 9000, 90, 5, 5),
    ('campaign', '740004', ${day}, 500, 9000, 90, 5, 5), ('campaign', '740005', ${day}, 400, 9000, 90, 20, 20), ('campaign', '740006', ${day}, 300, 9000, 90, 0, 0)`);
  await q(`INSERT INTO app_meta_changes(meta_id, level, action, requested, status) VALUES ('740004', 'campaign', 'pause', '{"status":"PAUSED"}', 'uncertain')`);
  const metaBefore = await q(`SELECT meta_id, status FROM app_meta_objects ORDER BY meta_id`);
  const run = await act('rule_check', { id: rule.id });
  assert.equal(run.status, 'completed');
  const out = Object.fromEntries((await q(`SELECT meta_id, outcome, reason, notified, metrics FROM app_marketing_rule_results WHERE run_id = $1`, [run.id])).map((r) => [r.meta_id, r]));
  assert.equal(out['740001'].outcome, 'matched'); assert.equal(out['740001'].notified, true);
  assert.equal(Number(out['740001'].metrics.cost_per_conversation), 100);
  assert.deepEqual([out['740002'].outcome, out['740002'].reason], ['excluded', 'not_enough_data']);
  assert.deepEqual([out['740003'].outcome, out['740003'].reason], ['excluded', 'paused']);
  assert.deepEqual([out['740004'].outcome, out['740004'].reason], ['excluded', 'change_unresolved']);
  assert.equal(out['740005'].outcome, 'no_match');
  assert.deepEqual([out['740006'].outcome, out['740006'].reason], ['excluded', 'not_enough_data'], 'no conversations: no cost per conversation, never a zero');
  assert.equal(run.notices, 1);
  const again = await act('rule_check', { id: rule.id });
  const second = (await q(`SELECT outcome, reason FROM app_marketing_rule_results WHERE run_id = $1 AND meta_id = '740001'`, [again.id]))[0];
  assert.deepEqual([second.outcome, second.reason], ['held', 'cooldown']);
  assert.deepEqual(await q(`SELECT meta_id, status FROM app_meta_objects ORDER BY meta_id`), metaBefore, 'a rule changes nothing');
  await refused(q(`DELETE FROM app_marketing_rule_results`));
  const notices = (await view('attention')).notices;
  assert.equal(notices.length, 1); assert.equal(notices[0].meta_id, '740001');
});

await test('the daily limit holds back the rest, and switching a rule needs its current version', async () => {
  const tight = await act('rule_save', { name: 'Any spend', definition: { ...RULE, min_spend: 0, conditions: [{ metric: 'spend', op: '>=', value: 100 }], max_notices_per_day: 1 } });
  const run = await act('rule_check', { id: tight.id });
  const outcomes = (await q(`SELECT outcome, reason FROM app_marketing_rule_results WHERE run_id = $1 AND outcome IN ('matched', 'held') ORDER BY meta_id`, [run.id]));
  assert.equal(outcomes.filter((o) => o.outcome === 'matched').length, 1);
  assert.ok(outcomes.filter((o) => o.outcome === 'held').every((o) => o.reason === 'daily_limit') && outcomes.length > 1);
  await refused(act('rule_enable', { id: tight.id, expected_version: 7 }), 'WS409');
  const on = await act('rule_enable', { id: tight.id, expected_version: 1 });
  assert.deepEqual([on.enabled, on.version], [true, 2]);
  await act('rule_archive', { id: tight.id, expected_version: 2 });
  await refused(act('rule_check', { id: tight.id }), 'WS422');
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
  for (const t of ['app_marketing_facts', 'app_marketing_rules', 'app_marketing_rule_runs', 'app_marketing_rule_results', 'app_marketing_notes'])
    assert.equal(await one(`SELECT has_table_privilege('authenticated', $1, 'SELECT')`, [`public.${t}`]), false, t);
});

console.log(`${passed} marketing workspace checks passed`);
await db.close();

// Local PGlite checks for 20261103400400 (owner, 2026-11-03): the Paid ads screen learns how much
// of the chosen period Meta's numbers cover, so a company whose numbers were never imported no
// longer reads a made-up "0.00" spend. Runs the real Meta numbers and Paid ads migrations; the
// access check, ad leads and marketing tables are minimal stand-ins of production's. Checks that
// app_paid_ads answers exactly as before apart from the new `coverage` key, every coverage state
// with its boundaries and time zone, and who may call what. Synthetic data only; nothing sent.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA app_private;
GRANT USAGE ON SCHEMA public, app_private TO authenticated, service_role;
CREATE TABLE public.users(id uuid PRIMARY KEY);
CREATE TABLE public.test_readers(id uuid PRIMARY KEY);
CREATE FUNCTION app_private.ad_leads_reader() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$
DECLARE me uuid := nullif(current_setting('test.user', true), '')::uuid;
BEGIN
  IF me IS NULL OR NOT EXISTS (SELECT 1 FROM public.test_readers WHERE id = me) THEN RAISE EXCEPTION 'Permission required: ad leads' USING ERRCODE = '42501'; END IF;
  RETURN me;
END $$;
-- Stand-in: a person holds the permissions listed in test.perms ('workspace:key,...').
CREATE FUNCTION app_private.has(p_workspace text, p_key text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT (p_workspace || ':' || p_key) = ANY (string_to_array(coalesce(current_setting('test.perms', true), ''), ',')) $$;
CREATE TABLE public.mos_campaigns(id uuid PRIMARY KEY, name text);
CREATE TABLE public.mos_campaign_executions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), campaign_id uuid, platform text, platform_campaign_id text, archived_at timestamptz);
CREATE TABLE public.mos_execution_ads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), execution_id uuid, label text, platform_ad_id text, archived_at timestamptz);
CREATE FUNCTION public.mos_resolve_ad(p text) RETURNS TABLE(ad_id uuid, campaign_id uuid) LANGUAGE sql STABLE AS $$
  SELECT a.id, e.campaign_id FROM public.mos_execution_ads a JOIN public.mos_campaign_executions e ON e.id = a.execution_id WHERE a.platform_ad_id = p LIMIT 1 $$;
CREATE TABLE public.app_ad_tags(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tag_id text, tag_name text, meta_ad_id text, label text, campaign_id uuid,
  active boolean DEFAULT true, updated_at timestamptz DEFAULT now());
CREATE TABLE public.app_ad_leads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), meta_ad_id text, client_id uuid, new_client boolean NOT NULL DEFAULT false,
  event_at timestamptz NOT NULL);
CREATE TABLE public.app_meta_campaign_drafts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), provider_id text, campaign_id uuid);
`);
const migration = (name) => db.exec(readFileSync(`supabase/migrations/${name}`, 'utf8'));
await migration('20261019230000_meta_insights.sql');
await migration('20261102400400_paid_ads_management.sql');

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const one = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const MARKETER = '00000000-0000-4000-8000-000000000001';
const VIEWER = '00000000-0000-4000-8000-000000000002';
await q(`INSERT INTO public.users VALUES ($1), ($2)`, [MARKETER, VIEWER]);
const asUser = async (user, perms, fn) => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.user', '${user}', false); SELECT set_config('test.perms', '${perms}', false);`);
  try { return await fn(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.user', '', false); SELECT set_config('test.perms', '', false);`); }
};
const ALL = 'marketing:campaigns.view,marketing:performance.view';
const paidAds = (from, to, perms = ALL, user = MARKETER) => asUser(user, perms, () => one('SELECT public.app_paid_ads($1::date, $2::date)', [from, to]));
const coverage = (from, to) => one('SELECT app_private.meta_import_coverage($1::date, $2::date)', [from, to]);
const setState = (patch) => q(`UPDATE app_private.meta_insights_state SET last_success_at = $1, backfilled_from = $2, timezone = $3 WHERE singleton`,
  [patch.last_success_at ?? null, patch.backfilled_from ?? null, patch.timezone ?? null]);

let passed = 0;
async function test(label, body) {
  try { await body(); console.log('PASS ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label); console.error(e.message); process.exit(1); }
}

// A Meta campaign with an ad set and an ad, numbers on three days, and one lead from the ad.
await q(`INSERT INTO public.app_meta_objects(meta_id, level, name, status, effective_status, campaign_meta_id, adset_meta_id, daily_budget) VALUES
  ('700001', 'campaign', 'Synthetic campaign', 'ACTIVE', 'ACTIVE', NULL, NULL, 300),
  ('710001', 'adset', 'Synthetic ad set', 'ACTIVE', 'ACTIVE', '700001', NULL, 150),
  ('720001', 'ad', 'Synthetic ad', 'ACTIVE', 'ACTIVE', '700001', '710001', NULL)`);
for (const [level, id] of [['campaign', '700001'], ['adset', '710001'], ['ad', '720001']]) {
  await q(`INSERT INTO public.app_meta_insights_daily(level, meta_id, day, spend, impressions, link_clicks, conversations, first_replies) VALUES
    ($1, $2, '2026-10-20', 100.25, 1000, 40, 7, 5), ($1, $2, '2026-10-25', 50, 500, 20, 3, 2), ($1, $2, '2026-11-02', 10, 90, 4, 1, 1)`, [level, id]);
}
await q(`INSERT INTO public.app_ad_leads(meta_ad_id, client_id, new_client, event_at) VALUES ('720001', gen_random_uuid(), true, '2026-10-21T09:00:00Z')`);
await setState({ last_success_at: '2026-11-03T07:00:00Z', backfilled_from: '2026-08-06', timezone: 'Asia/Riyadh' });
const before = await paidAds('2026-10-05', '2026-11-03');

await migration('20261103400400_paid_ads_coverage.sql');

await test('app_paid_ads answers exactly as before, plus the coverage key', async () => {
  const after = await paidAds('2026-10-05', '2026-11-03');
  const { coverage: added, ...rest } = after;
  assert.deepEqual(rest, before);
  assert.deepEqual(added, { state: 'covered', covered_from: '2026-08-06', covered_to: '2026-11-03' });
  assert.equal(after.campaigns[0].spend, 160.25, 'the sums themselves are untouched');
  assert.equal(after.campaigns[0].leads, 1);
});

await test('never imported: no successful import, or one that filled back no days yet', async () => {
  await setState({});
  assert.deepEqual(await coverage('2026-10-05', '2026-11-03'), { state: 'never_imported', covered_from: null, covered_to: null });
  await setState({ last_success_at: '2026-11-03T07:00:00Z', backfilled_from: null, timezone: 'Asia/Riyadh' });
  assert.deepEqual(await coverage('2026-11-01', '2026-11-03'), { state: 'never_imported', covered_from: null, covered_to: '2026-11-03' });
  await q(`DELETE FROM app_private.meta_insights_state`);
  assert.deepEqual(await coverage('2026-10-05', '2026-11-03'), { state: 'never_imported', covered_from: null, covered_to: null }, 'no state row at all');
  await q(`INSERT INTO app_private.meta_insights_state DEFAULT VALUES`);
});

await test('covered inside the import, partial beyond it on either side, boundaries included', async () => {
  await setState({ last_success_at: '2026-11-03T07:00:00Z', backfilled_from: '2026-08-06', timezone: 'Asia/Riyadh' });
  assert.equal((await coverage('2026-10-05', '2026-11-03')).state, 'covered', '30 days');
  assert.equal((await coverage('2026-08-06', '2026-11-03')).state, 'covered', 'exactly the imported span');
  assert.equal((await coverage('2026-08-05', '2026-11-03')).state, 'outside_import', 'one day before the first imported day');
  assert.equal((await coverage('2026-10-05', '2026-11-04')).state, 'outside_import', 'a day after the last success');
  // An import that stopped three days ago: today's period is only partly there.
  await setState({ last_success_at: '2026-10-31T07:00:00Z', backfilled_from: '2026-08-06', timezone: 'Asia/Riyadh' });
  assert.deepEqual(await coverage('2026-10-05', '2026-11-03'), { state: 'outside_import', covered_from: '2026-08-06', covered_to: '2026-10-31' });
});

await test('the last import day is counted in the account time zone (Riyadh when unset)', async () => {
  // 22:30 UTC on 2 November is 01:30 on 3 November in Riyadh.
  await setState({ last_success_at: '2026-11-02T22:30:00Z', backfilled_from: '2026-08-06', timezone: 'Asia/Riyadh' });
  assert.equal((await coverage('2026-10-05', '2026-11-03')).covered_to, '2026-11-03');
  await setState({ last_success_at: '2026-11-02T22:30:00Z', backfilled_from: '2026-08-06', timezone: null });
  assert.equal((await coverage('2026-10-05', '2026-11-03')).covered_to, '2026-11-03', 'unset: Riyadh');
  await setState({ last_success_at: '2026-11-02T22:30:00Z', backfilled_from: '2026-08-06', timezone: 'UTC' });
  const utc = await coverage('2026-10-05', '2026-11-03');
  assert.deepEqual([utc.covered_to, utc.state], ['2026-11-02', 'outside_import']);
});

await test('the screen gets the same coverage for the period it asked for', async () => {
  await setState({ last_success_at: '2026-11-03T07:00:00Z', backfilled_from: '2026-10-20', timezone: 'Asia/Riyadh' });
  const partial = await paidAds('2026-10-05', '2026-11-03');
  assert.deepEqual(partial.coverage, { state: 'outside_import', covered_from: '2026-10-20', covered_to: '2026-11-03' });
  assert.equal(partial.coverage.state, (await coverage('2026-10-05', '2026-11-03')).state);
  assert.equal((await paidAds('2026-10-27', '2026-11-03')).coverage.state, 'covered', 'a shorter period inside the import');
  await setState({});
  const never = await paidAds('2026-10-05', '2026-11-03');
  assert.equal(never.coverage.state, 'never_imported');
  assert.equal(never.updated_at, null);
});

await test('who may call what: the screen as before, the rule itself only through it', async () => {
  const noResults = await paidAds('2026-10-05', '2026-11-03', 'marketing:campaigns.view', VIEWER);
  assert.equal(noResults.results, false);
  assert.equal(noResults.campaigns[0].spend, undefined, 'no spend for someone without results, as before');
  assert.equal(noResults.coverage.state, 'never_imported', 'coverage names dates only, never a number');
  await assert.rejects(paidAds('2026-10-05', '2026-11-03', '', VIEWER), /Permission required: campaigns/);
  await assert.rejects(asUser(MARKETER, ALL, () => coverage('2026-10-05', '2026-11-03')), /permission denied/);
  assert.equal(await one(`SELECT has_function_privilege('authenticated', 'public.app_paid_ads(date, date)', 'EXECUTE')`), true);
  assert.equal(await one(`SELECT has_function_privilege('anon', 'public.app_paid_ads(date, date)', 'EXECUTE')`), false);
});

console.log(`\n${passed} paid ads coverage checks passed`);

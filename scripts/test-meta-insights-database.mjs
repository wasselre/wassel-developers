// Local PGlite checks for 20261019230000 (owner, 2026-10-19;
// docs/ad-attribution.md): Meta's numbers stored by Meta ID. Covers who may
// start an import and when (switch, one lease, schedule interval, «تحديث الآن»
// spacing, rate-limit backoff, a lapsed lease), how a window is replaced,
// objects listed versus seen only in Insights, the tab's reading function
// (which Meta campaigns belong to an app campaign, sums, today, placements,
// links), the dashboards' spend, and access. The ad-leads and marketing tables
// are minimal stand-ins of production's. Synthetic data only; nothing sent.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA alkhoyool_private;
GRANT USAGE ON SCHEMA public, alkhoyool_private TO authenticated, service_role;
CREATE TABLE public.users(id uuid PRIMARY KEY);
-- Stand-in: readers are the users listed here (production: Sales, Marketing, administrators).
CREATE TABLE public.test_readers(id uuid PRIMARY KEY);
CREATE FUNCTION alkhoyool_private.ad_leads_reader() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$
DECLARE me uuid := nullif(current_setting('test.user', true), '')::uuid;
BEGIN
  IF me IS NULL OR NOT EXISTS (SELECT 1 FROM public.test_readers WHERE id = me) THEN RAISE EXCEPTION 'Permission required: ad leads' USING ERRCODE = '42501'; END IF;
  RETURN me;
END $$;
CREATE TABLE public.mos_campaigns(id uuid PRIMARY KEY, name text);
CREATE TABLE public.mos_campaign_executions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), campaign_id uuid, platform text, platform_campaign_id text);
CREATE TABLE public.mos_execution_ads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), execution_id uuid, label text, platform_ad_id text, archived_at timestamptz);
CREATE FUNCTION public.mos_resolve_ad(p text) RETURNS TABLE(ad_id uuid, campaign_id uuid) LANGUAGE sql STABLE AS $$
  SELECT a.id, e.campaign_id FROM public.mos_execution_ads a JOIN public.mos_campaign_executions e ON e.id = a.execution_id WHERE a.platform_ad_id = p LIMIT 1 $$;
CREATE TABLE public.alk_ad_tags(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tag_id text, tag_name text, meta_ad_id text, label text, campaign_id uuid,
  active boolean DEFAULT true, updated_at timestamptz DEFAULT now());
`);
await db.exec(readFileSync('supabase/migrations/20261019230000_alkhoyool_meta_insights.sql', 'utf8'));

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const one = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const svc = async (fn) => { await db.exec('SET ROLE service_role'); try { return await fn(); } finally { await db.exec('RESET ROLE'); } };
const asUser = async (user, fn) => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.user', '${user ?? ''}', false);`);
  try { return await fn(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.user', '', false);`); }
};
const claim = (trigger, at, user = null) => svc(() => one('select public.alk_meta_insights_claim($1,$2,$3)', [trigger, user, at]));
const store = (lease, p) => svc(() => one('select public.alk_meta_insights_store($1,$2)', [lease, JSON.stringify(p)]));
const finish = (lease, status, extra = {}) => svc(() => one('select public.alk_meta_insights_finish($1,$2,$3,$4,$5,$6,$7,$8,$9)',
  [lease, status, extra.since ?? null, extra.until ?? null, '{}', '[]', extra.error ?? null, extra.retry ?? null, extra.backfilled ?? null]));
const state = async () => (await q('select * from alkhoyool_private.meta_insights_state'))[0];
const runs = async () => q('select trigger, status, error from alk_meta_insights_runs order by started_at, id');

let passed = 0;
async function test(label, body) {
  try { await body(); console.log('PASS ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label); console.error(e.message, e.where ?? '', e.stack?.split('\n').slice(1, 4).join(' | ') ?? ''); process.exit(1); }
}

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { reader: uuid(1), outsider: uuid(2) };
await q('insert into users values ($1),($2)', [U.reader, U.outsider]);
await q('insert into test_readers values ($1)', [U.reader]);
const APP = uuid(100), OTHER_APP = uuid(101);
const C = '120248871281800732', C2 = '120248871281800999', C3 = '120248871281800777';
const S = '120248871281790732', S2 = '120248871281790999', S3 = '120248871281790777';
const G1 = '120252390372720732', OPT1 = '120252401027550732', UNLINKED = '120252390372720999', FOREIGN = '120252390372720777';
await q(`insert into mos_campaigns values ($1,'Samma - IG1'),($2,'Other')`, [APP, OTHER_APP]);
const EXEC = await one(`insert into mos_campaign_executions(campaign_id, platform, platform_campaign_id) values ($1,'meta',$2) returning id`, [APP, C]);
await q(`insert into mos_execution_ads(execution_id, label, platform_ad_id) values ($1,'G1 Ad1',$2)`, [EXEC, G1]);
const TAG_G1 = await one(`insert into alk_ad_tags(tag_id, meta_ad_id, label, campaign_id) values ('99268548',$1,'Samma G1 Ad1',$2) returning id`, [G1, APP]);
const TAG_OPT = await one(`insert into alk_ad_tags(tag_id, meta_ad_id, label, campaign_id) values ('99338402',$1,'Samma Option1 Ad1',$2) returning id`, [OPT1, APP]);

// Leases are checked against the real clock; claims take the moment they are asked at.
const T0 = new Date().toISOString();
const plus = (iso, s) => new Date(Date.parse(iso) + s * 1000).toISOString();
const metricsRow = (id, day, spend, extra = {}) => ({ meta_id: id, day, spend, impressions: 1000, clicks: 20, link_clicks: 15, conversations: 3,
  depth2: 2, depth3: 1, video_plays: 10, video_avg_seconds: 4, actions: { 'onsite_conversion.messaging_conversation_started_7d': 3, post: 1 }, ...extra });

await test('switched off: nothing starts; pg_cron is never due', async () => {
  assert.deepEqual(await claim('schedule', T0), { outcome: 'disabled' });
  assert.equal(await one('select alkhoyool_private.meta_insights_due($1)', [T0]), false);
  assert.equal((await runs()).length, 0);
});

let lease;
await test('switched on: one run at a time, then the interval and the manual spacing', async () => {
  await q('update alkhoyool_private.meta_insights_state set enabled = true');
  assert.equal(await one('select alkhoyool_private.meta_insights_due($1)', [T0]), true);
  const c = await claim('schedule', T0);
  assert.equal(c.outcome, 'started'); assert.equal(c.lookback_days, 3); assert.equal(c.backfill_days, 90); assert.equal(c.backfilled_from, null);
  lease = c.lease;
  assert.equal((await claim('manual', plus(T0, 10), U.reader)).outcome, 'running');
  assert.equal(await one('select alkhoyool_private.meta_insights_due($1)', [plus(T0, 10)]), false);
});

await test('storing needs the lease; objects listed versus seen only in Insights', async () => {
  await assert.rejects(store(crypto.randomUUID(), { objects: [] }), /lease/);
  const r = await store(lease, { account: { timezone: 'Asia/Riyadh', currency: 'SAR' }, objects: [
    { meta_id: C, level: 'campaign', name: 'Samma - IG1', campaign_meta_id: C, effective_status: 'ACTIVE', listed: true },
    { meta_id: S, level: 'adset', name: 'G1', campaign_meta_id: C, adset_meta_id: S, effective_status: 'ACTIVE', daily_budget: 150, budget_remaining: 42.5,
      learning_stage: 'LEARNING', issues: [{ summary: 'x' }], listed: true },
    { meta_id: G1, level: 'ad', name: 'Ad1', campaign_meta_id: C, adset_meta_id: S, effective_status: 'ACTIVE', listed: true },
    { meta_id: 'not-an-id', level: 'ad', listed: true },
  ] });
  assert.equal(r.objects, 3);
  // Insights later name the same ad (and two new ones) without a status: the listed status stays.
  await store(lease, { objects: [
    { meta_id: G1, level: 'ad', name: 'Ad1 (renamed)', campaign_meta_id: C, adset_meta_id: S, listed: false },
    { meta_id: OPT1, level: 'ad', name: 'Option1 Ad1', campaign_meta_id: C2, adset_meta_id: S2, listed: false },
    { meta_id: C2, level: 'campaign', name: 'Samma - Option1', campaign_meta_id: C2, listed: false },
    { meta_id: S2, level: 'adset', name: 'Option1', campaign_meta_id: C2, adset_meta_id: S2, listed: false },
    { meta_id: FOREIGN, level: 'ad', name: 'Someone else', campaign_meta_id: C3, adset_meta_id: S3, listed: false },
  ] });
  const g1 = (await q('select name, effective_status, listed_at from alk_meta_objects where meta_id=$1', [G1]))[0];
  assert.equal(g1.name, 'Ad1 (renamed)'); assert.equal(g1.effective_status, 'ACTIVE'); assert.ok(g1.listed_at);
  assert.equal(await one('select listed_at from alk_meta_objects where meta_id=$1', [OPT1]), null);
  assert.equal((await state()).timezone, 'Asia/Riyadh');
});

await test('a daily window is replaced whole; rows outside it are ignored', async () => {
  const w = { level: 'ad', since: '2026-10-17', until: '2026-10-19' };
  await store(lease, { daily: { ...w, rows: [metricsRow(G1, '2026-10-17', 50), metricsRow(G1, '2026-10-18', 60), metricsRow(G1, '2026-10-19', 10),
    metricsRow(OPT1, '2026-10-19', 5), metricsRow(G1, '2026-10-01', 999)] } });
  assert.equal(await one(`select count(*)::int from alk_meta_insights_daily where level='ad'`), 4);
  // Meta revised the 17th to nothing: the next read of the window leaves it out.
  await store(lease, { daily: { ...w, rows: [metricsRow(G1, '2026-10-18', 61), metricsRow(G1, '2026-10-19', 12), metricsRow(OPT1, '2026-10-19', 5)] } });
  assert.deepEqual((await q(`select day::text, spend::float from alk_meta_insights_daily where meta_id=$1 order by day`, [G1])).map((r) => [r.day, r.spend]),
    [['2026-10-18', 61], ['2026-10-19', 12]]);
  // An older day outside the window is untouched by a later lookback read.
  await store(lease, { daily: { level: 'ad', since: '2026-09-20', until: '2026-10-16', rows: [metricsRow(G1, '2026-10-10', 40)] } });
  await store(lease, { daily: { ...w, rows: [metricsRow(G1, '2026-10-18', 61), metricsRow(G1, '2026-10-19', 12), metricsRow(OPT1, '2026-10-19', 5)] } });
  assert.equal(await one(`select spend::float from alk_meta_insights_daily where meta_id=$1 and day='2026-10-10'`, [G1]), 40);
  await assert.rejects(store(lease, { daily: { level: 'ad', since: '2026-10-19', until: '2026-10-17', rows: [] } }), /Invalid daily window/);
  // Campaign level for the tab's day list, both Meta campaigns.
  await store(lease, { daily: { level: 'campaign', since: '2026-10-17', until: '2026-10-19', rows: [
    { ...metricsRow(C, '2026-10-18', 61), campaign_meta_id: C }, { ...metricsRow(C, '2026-10-19', 12), campaign_meta_id: C },
    { ...metricsRow(C2, '2026-10-19', 5), campaign_meta_id: C2 }, { ...metricsRow(C3, '2026-10-19', 500), campaign_meta_id: C3 }] } });
  await store(lease, { totals: { level: 'ad', rows: [{ ...metricsRow(G1, null, 113), reach: 2500, frequency: 1.6, quality_ranking: 'AVERAGE', date_start: '2026-10-10' }] } });
  await store(lease, { placements: { since: '2026-10-17', until: '2026-10-19', rows: [
    { meta_id: G1, day: '2026-10-19', platform: 'instagram', position: 'instagram_stories', campaign_meta_id: C, spend: 8, impressions: 600, conversations: 2 },
    { meta_id: G1, day: '2026-10-19', platform: 'instagram', position: 'feed', campaign_meta_id: C, spend: 4, impressions: 400, conversations: 1 },
    { meta_id: G1, day: '2026-10-19', platform: '', position: 'feed', campaign_meta_id: C, spend: 4 }] } });
  assert.equal(await one('select count(*)::int from alk_meta_insights_placement'), 2);
});

await test('finishing releases the lease; the interval and the manual spacing hold', async () => {
  assert.equal((await finish(lease, 'ok', { since: '2026-10-17', until: '2026-10-19', backfilled: '2026-07-22' })).outcome, 'finished');
  const s = await state();
  assert.equal(s.lease, null); assert.ok(s.last_success_at); assert.equal(s.backfilled_from.toISOString().slice(0, 10), '2026-07-22');
  assert.equal((await claim('schedule', plus(T0, 60))).outcome, 'not_due');
  assert.equal((await claim('manual', plus(T0, 30), U.reader)).outcome, 'spacing');
  const m = await claim('manual', plus(T0, 61), U.reader);
  assert.equal(m.outcome, 'started');
  assert.equal(m.backfilled_from.toISOString?.().slice(0, 10) ?? m.backfilled_from, '2026-07-22');
  lease = m.lease;
  assert.equal((await finish(crypto.randomUUID(), 'ok')).outcome, 'lease_lost');
});

await test('a rate limit backs off both kinds of run', async () => {
  await finish(lease, 'rate_limited', { error: 'Meta 17: User request limit reached', retry: 900 });
  const s = await state();
  assert.ok(Date.parse(s.next_allowed_at) > Date.now() + 800_000);
  assert.equal((await claim('manual', new Date().toISOString(), U.reader)).outcome, 'backoff');
  assert.equal(await one('select alkhoyool_private.meta_insights_due()'), false);
  await q('update alkhoyool_private.meta_insights_state set next_allowed_at = null');
  assert.deepEqual((await runs()).map((r) => r.status), ['ok', 'rate_limited']);
});

await test('a lease that lapses is marked expired and the next run starts', async () => {
  const later = plus(T0, 3600);
  const c = await claim('schedule', later);
  assert.equal(c.outcome, 'started');
  assert.equal((await claim('schedule', plus(later, 120))).outcome, 'running');
  const again = await claim('schedule', plus(later, 6 * 60 + 15 * 60));
  assert.equal(again.outcome, 'started');
  assert.equal((await runs()).at(-2).status, 'expired');
  lease = again.lease;
  await db.exec(`update alkhoyool_private.meta_insights_state set lease_until = now() + interval '5 minutes'`);
  await finish(lease, 'ok');
});

await test('the tab: Meta campaigns of the app campaign, sums, today, totals, placements, links', async () => {
  const r = await asUser(U.reader, () => one(`select public.alk_meta_insights_campaign($1,'2026-10-01','2026-10-19')`, [APP]));
  assert.deepEqual([...r.meta_campaign_ids].sort(), [C, C2].sort());
  assert.equal(r.enabled, true); assert.equal(r.currency, 'SAR'); assert.ok(r.updated_at); assert.equal(r.last_run.status, 'ok');
  const by = Object.fromEntries(r.objects.map((o) => [o.meta_id, o]));
  assert.ok(!by[FOREIGN] && !by[C3], 'another campaign stays out');
  assert.ok(by[UNLINKED] === undefined);
  assert.equal(by[G1].period.spend, 113); assert.equal(by[G1].period.days, 3); assert.equal(by[G1].period.conversations, 9);
  assert.equal(by[G1].period.video_watch_seconds, 120);
  assert.equal(by[G1].period.actions.post, 3);
  assert.equal(by[G1].total.reach, 2500); assert.equal(by[G1].total.quality_ranking, 'AVERAGE');
  assert.equal(by[G1].link.label, 'Samma G1 Ad1');
  assert.equal(by[OPT1].link.id, TAG_OPT);
  assert.equal(by[S].budget_remaining, 42.5); assert.equal(by[S].learning_stage, 'LEARNING');
  assert.deepEqual(r.days.map((d) => [d.day, d.spend]), [['2026-10-19', 17], ['2026-10-18', 61]]);
  assert.deepEqual(r.placements.map((p) => [p.position, p.spend]), [['instagram_stories', 8], ['feed', 4]]);
  const narrow = await asUser(U.reader, () => one(`select public.alk_meta_insights_campaign($1,'2026-10-19','2026-10-19')`, [APP]));
  assert.equal(narrow.objects.find((o) => o.meta_id === G1).period.spend, 12);
  const other = await asUser(U.reader, () => one(`select public.alk_meta_insights_campaign($1)`, [OTHER_APP]));
  assert.deepEqual(other.objects, []);
});

await test('dashboards: Meta spend behind linked ads or app campaigns', async () => {
  const byTag = await asUser(U.reader, () => one(`select public.alk_meta_spend($1::uuid[], null, '2026-10-18T00:00:00+03:00', '2026-10-19T23:00:00+03:00')`, [[TAG_G1]]));
  assert.equal(byTag.spend, 73); assert.equal(byTag.covered, true);
  const byCampaign = await asUser(U.reader, () => one(`select public.alk_meta_spend(null, $1::uuid[], null, null)`, [[APP]]));
  assert.equal(byCampaign.spend, 78);
  // Neither given: everyone who came from an ad — the whole account.
  const all = await asUser(U.reader, () => one(`select public.alk_meta_spend(null, null, null, null)`));
  assert.equal(all.spend, 578); assert.equal(all.scope, 'account'); assert.equal(all.covered, true);
  const none = await asUser(U.reader, () => one(`select public.alk_meta_spend('{}'::uuid[], null, null, null)`));
  assert.equal(none.spend, 0); assert.equal(none.covered, false);
});

await test('access: readers only; tables and import functions are server-only', async () => {
  const allowed = await asUser(U.reader, () => one('select public.alk_meta_insights_can_refresh()'));
  assert.deepEqual(allowed, { enabled: true, user_id: U.reader });
  await assert.rejects(asUser(U.outsider, () => one('select public.alk_meta_insights_can_refresh()')), /Permission required/);
  await assert.rejects(asUser(U.outsider, () => one('select public.alk_meta_insights_campaign($1)', [APP])), /Permission required/);
  await assert.rejects(asUser(U.reader, () => one('select count(*) from alk_meta_insights_daily')), /permission denied/);
  await assert.rejects(asUser(U.reader, () => one('select count(*) from alk_meta_objects')), /permission denied/);
  await assert.rejects(asUser(U.reader, () => one(`select public.alk_meta_insights_claim('manual')`)), /permission denied/);
  await assert.rejects(asUser(U.reader, () => one(`select public.alk_meta_insights_store($1,'{}')`, [crypto.randomUUID()])), /permission denied/);
  await db.exec('SET ROLE anon');
  await assert.rejects(one('select public.alk_meta_insights_campaign($1)', [APP]), /permission denied/);
  await db.exec('RESET ROLE');
});

console.log(`${passed} meta insights database checks passed`);

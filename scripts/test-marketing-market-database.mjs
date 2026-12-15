// Local PGlite checks for 20261220300000_marketing_market.sql (docs/marketing/market.md): Marketing «السوق»,
// competitors, their file over time, the agent's opportunities and district figures, kept apart per client.
// Synthetic data only: no environment files, remote database or provider calls.
//   node scripts/test-marketing-market-database.mjs
import assert from 'node:assert/strict';

const { allMigrationsDatabase } = await import('./lib/all-migrations-database.mjs');
const db = await allMigrationsDatabase();

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DEFAULT = 'a1000000-0000-4000-8000-000000000001';
const U = { owner: uuid(1), manager: uuid(2), agency: uuid(3), writer: uuid(4), plain: uuid(7), decider: uuid(8) };
const reset = () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`);
const json = (a) => (a && typeof a === 'object' ? JSON.stringify(a) : a);
const rpc = async (who, fn, ...args) => {
  await db.exec(`SELECT set_config('test.auth_uid','${U[who]}',false); SET ROLE authenticated`);
  try { return await scalar(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args.map(json)); } finally { await reset(); }
};
const asApi = async (who, sql, args = []) => {
  await db.exec(`SELECT set_config('test.auth_uid','${U[who]}',false); SET ROLE authenticated`);
  try { return await q(sql, args.map(json)); } finally { await reset(); }
};
const refused = async (call, pattern, label) => {
  let error = null;
  try { await call(); } catch (e) { error = e; }
  assert.ok(error, `${label ?? pattern}: it was allowed`);
  assert.match(error.message, pattern, label);
};
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.message, e.where ? `\n  where: ${e.where}` : ''); process.exitCode = 1; }
  finally { await reset(); }
};
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

// ---------------------------------------------------------------- people and roles
for (const [who, id] of Object.entries(U)) {
  await q('insert into auth.users(id,email) values($1,$2)', [id, `${who}@example.test`]);
  await db.exec('SET session_replication_role = replica');
  await q('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,(select id from profiles limit 1)) on conflict (id) do nothing', [id, who, `${who}@example.test`]);
  await db.exec('SET session_replication_role = origin');
}
await q('insert into app_system_owners(user_id) values($1) on conflict do nothing', [U.owner]);
const MKT = await scalar(`select id from app_workspaces where kind='marketing'`);
const role = (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [MKT, key]);
// A role that may decide opportunities but make nothing: the made thing's own permission is still needed.
const DECIDER = await scalar(`insert into app_workspace_roles(workspace_id,key,name_en,name_ar,sort) values($1,'decider','Decider','معتمد',60) returning id`, [MKT]);
await q(`insert into app_workspace_role_permissions(role_id,permission_key,scope) values
  ($1,'market_watch.view','all'),($1,'market_watch.opportunities_view','all'),($1,'market_watch.opportunities_decide','all'),($1,'mkt_clients.view','all')`, [DECIDER]);
for (const [who, keys] of [['manager', ['manager']], ['agency', ['external_agency']], ['writer', ['content_writer']], ['decider', ['decider']]]) {
  await rpc('owner', 'app_access_save', MKT, 'member_save', { user_id: U[who], role_ids: await Promise.all(keys.map(role)) });
}
const PROJECTS = await scalar(`select id from models where name='all_projects'`);
const project = async (n, data) => {
  const id = uuid(n);
  await db.exec('SET session_replication_role = replica');
  try { await q(`insert into records(id,model_id,data) values($1,$2,$3)`, [id, PROJECTS, JSON.stringify({ project_name: `Project ${n}`, ...data })]); }
  finally { await db.exec('SET session_replication_role = origin'); }
  return id;
};
const LINK = 'https://example.com/seen';
// Real project records: place as location ids into cities/districts («حي …»), price as price_range, unit types as keys.
const RIYADH = uuid(901); const MALQA = uuid(902);
await q(`insert into cities(id,name_ar,name_en) values($1,'الرياض','Riyadh')`, [RIYADH]);
await q(`insert into districts(id,name_ar,name_en) values($1,'حي الملقا','Al Malqa')`, [MALQA]);
const place = { location: { city: RIYADH, district: [MALQA] } };

// «الخطط» and the agent's log come from the Plans section's own migration (docs/marketing/plans.md). Until that file is
// in the chain this check stands in the few columns Market writes to; once it is, its real tables are used.
await db.exec(`
  CREATE TABLE IF NOT EXISTS public.app_mkt_plans (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL DEFAULT 'monthly',
    name text, month date, starts_on date NOT NULL, ends_on date NOT NULL, version integer NOT NULL DEFAULT 1,
    mkt_client_id uuid NOT NULL, archived_at timestamptz);
  CREATE TABLE IF NOT EXISTS public.app_mkt_plan_changes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), plan_id uuid NOT NULL,
    version integer NOT NULL, kind text NOT NULL, summary text NOT NULL, reason text, by_agent boolean NOT NULL DEFAULT false, by_user uuid,
    at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE IF NOT EXISTS public.app_mkt_agent_log (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), area text, outcome text,
    summary_ar text, summary_en text, reason_ar text, reason_en text, subject text, subject_id uuid, project_id uuid, link text,
    mkt_client_id uuid, at timestamptz NOT NULL DEFAULT now());
  DO $do$ BEGIN
    IF to_regprocedure('public.app_mkt_agent_note(jsonb)') IS NULL THEN
      EXECUTE $f$CREATE FUNCTION public.app_mkt_agent_note(p jsonb) RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $b$
        INSERT INTO public.app_mkt_agent_log(area, outcome, summary_ar, summary_en, reason_ar, reason_en, subject, subject_id, project_id, link, mkt_client_id)
        VALUES (p->>'area', p->>'outcome', p->>'summary_ar', p->>'summary_en', p->>'reason_ar', p->>'reason_en', p->>'subject',
                (p->>'subject_id')::uuid, (p->>'project_id')::uuid, p->>'link', (p->>'client_id')::uuid) RETURNING to_jsonb(app_mkt_agent_log.*)$b$$f$;
    END IF;
  END $do$;
  INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort, module)
    VALUES ('plans.manage', 'marketing', false, false, 'Manage marketing plans', 'إدارة خطط التسويق', 15, 'marketing') ON CONFLICT (key) DO NOTHING;`);
await q(`insert into app_workspace_role_permissions(role_id,permission_key,scope) values ($1,'plans.manage','all') on conflict do nothing`, [await role('manager')]);

// ---------------------------------------------------------------- checks
await check('every feature has its key, seeded from the work it follows', async () => {
  const keys = (await q(`select key from app_permission_catalog where key like 'market_watch.%' order by key`)).map((r) => r.key);
  for (const k of ['competitors_view', 'competitors_manage', 'observations_add', 'opportunities_view', 'opportunities_add',
    'opportunities_decide', 'settings', 'indicators_view', 'indicators_add']) assert.ok(keys.includes(`market_watch.${k}`), k);
  const held = async (key) => (await q(`select r.key from app_workspace_role_permissions p join app_workspace_roles r on r.id=p.role_id
    where r.workspace_id=$1 and p.permission_key=$2`, [MKT, key])).map((r) => r.key);
  const viewers = await held('market_watch.view');
  assert.deepEqual((await held('market_watch.competitors_view')).sort(), viewers.filter((k) => k !== 'decider').sort());
  assert.ok((await held('market_watch.opportunities_decide')).includes('manager'));
  const agency = await held('market_watch.observations_add');
  assert.ok(agency.includes('external_agency'));
  assert.ok(!(await held('market_watch.opportunities_decide')).includes('external_agency'));
  assert.ok(!(await held('market_watch.competitors_manage')).includes('external_agency'));
  assert.ok(!(await held('market_watch.opportunities_add')).includes('external_agency'), 'an outside agency neither adds nor dismisses');
});

let C1; let CP1; let OUR;
await check('a competitor and its project are added, and the list reads them', async () => {
  OUR = await project(501, { ...place, price_range: { min: 1000000, max: 1400000 }, unit_types: ['apartment'], project_type: 'general' });
  await refused(() => rpc('plain', 'app_mkt_market_competitor_save', { name_ar: 'منافس' }), /access_denied/);
  C1 = (await rpc('manager', 'app_mkt_market_competitor_save', { name_ar: 'شركة المنافس', kind: 'developer', website: 'competitor.example',
    accounts: [{ platform: 'instagram', url: 'instagram.com/competitor' }], cities: ['الرياض'] })).id;
  await refused(() => rpc('manager', 'app_mkt_market_competitor_save', { name_ar: 'شركة المنافس' }), /market_competitor_exists/);
  await refused(() => rpc('manager', 'app_mkt_market_competitor_save', { name_ar: 'x', website: 'not a link' }), /market_link/);
  CP1 = (await rpc('manager', 'app_mkt_market_project_save', { competitor_id: C1, name: 'مشروع المنافس', city: 'الرياض', district: 'حي الملقا',
    unit_types: ['شقق'], stage: 'off_plan' })).id;
  const list = await rpc('manager', 'app_mkt_market_competitors', null, false);
  assert.equal(list.figures.competitors, 1);
  assert.equal(list.competitors[0].website, 'https://competitor.example');
  assert.equal(list.competitors[0].accounts[0].url, 'https://instagram.com/competitor');
  assert.equal(list.competitors[0].projects, 1);
  assert.equal(list.can.competitors_manage, true);
  // Changing what was added, and archiving a project and bringing it back.
  const edited = await rpc('manager', 'app_mkt_market_competitor_save', { id: C1, name_ar: 'شركة المنافس', kind: 'marketer', website: 'competitor.example',
    accounts: [{ platform: 'x', url: 'x.com/competitor' }], cities: ['الرياض', 'جدة'] });
  assert.equal(edited.kind, 'marketer');
  assert.equal(edited.accounts[0].url, 'https://x.com/competitor');
  const moved = await rpc('manager', 'app_mkt_market_project_save', { id: CP1, name: 'مشروع المنافس', city: 'الرياض', district: 'الملقا',
    unit_types: ['شقق'], stage: 'building' });
  assert.equal(moved.stage, 'building');
  const shelved = await rpc('manager', 'app_mkt_market_project_save', { id: CP1, name: 'مشروع المنافس', city: 'الرياض', district: 'الملقا',
    unit_types: ['شقق'], stage: 'building', archived: true });
  assert.ok(shelved.archived_at);
  const back = await rpc('manager', 'app_mkt_market_project_save', { id: CP1, name: 'مشروع المنافس', city: 'الرياض', district: 'الملقا',
    unit_types: ['شقق'], stage: 'off_plan', archived: false });
  assert.equal(back.archived_at, null);
});

await check('an observation names its source and link; unknown is never zero', async () => {
  await refused(() => rpc('manager', 'app_mkt_market_observation_add', { competitor_id: C1, kind: 'price', source_key: 'meta_ad_library', price_from: 850000 }), /market_source_link/);
  await refused(() => rpc('manager', 'app_mkt_market_observation_add', { competitor_id: C1, kind: 'price', source_key: 'paseetah', source_url: LINK, price_from: 850000 }), /market_source/, 'a source whose terms forbid reuse');
  await refused(() => rpc('manager', 'app_mkt_market_observation_add', { competitor_id: C1, kind: 'price', source_key: 'competitor_website', source_url: LINK }), /market_observation_incomplete/);
  await refused(() => rpc('manager', 'app_mkt_market_observation_add', { competitor_id: C1, kind: 'ad', source_key: 'field_visit', observed_on: '2999-01-01', message: 'x' }), /market_future/);
  await refused(() => rpc('manager', 'app_mkt_market_observation_add', { competitor_id: C1, kind: 'price', source_key: 'competitor_website', source_url: LINK, price_from: 0 }), /market_observation_incomplete/);
  const seen = await rpc('manager', 'app_mkt_market_observation_add', { competitor_id: C1, project_id: CP1, kind: 'message', source_key: 'field_visit', message: 'أقساط بلا دفعة أولى' });
  assert.equal(seen.price_from, null);
  assert.equal(seen.source_url, null, 'a visit needs no link');
});

await check('the agent finds a price gap once, against our project in the same district', async () => {
  await rpc('manager', 'app_mkt_market_observation_add', { competitor_id: C1, project_id: CP1, kind: 'price', source_key: 'competitor_website',
    source_url: LINK, price_from: 850000, observed_on: daysAgo(3) });
  const open = await rpc('manager', 'app_mkt_market_opportunities', null, 'open');
  const gap = open.opportunities.filter((o) => o.kind === 'competitor_cheaper');
  assert.equal(gap.length, 1);
  assert.equal(gap[0].project_id, OUR);
  assert.equal(gap[0].action, 'content');
  assert.equal(Number(gap[0].facts.gap_pct), 15);
  assert.match(gap[0].proposal.writer_note, /850,000\.00 ر\.س/);
  await rpc('manager', 'app_mkt_market_scan', null, true);
  assert.equal((await rpc('manager', 'app_mkt_market_opportunities', null, 'open')).opportunities.filter((o) => o.kind === 'competitor_cheaper').length, 1, 'written once');
  // The same price recorded again next week is no new finding.
  await rpc('manager', 'app_mkt_market_observation_add', { competitor_id: C1, project_id: CP1, kind: 'price', source_key: 'competitor_website',
    source_url: LINK, price_from: 850000, observed_on: daysAgo(2) });
  assert.equal((await rpc('manager', 'app_mkt_market_opportunities', null, 'open')).opportunities.filter((o) => o.kind === 'competitor_cheaper').length, 1, 'a price seen again');
  // Their apartments are not compared with our villas, linked or in the same district.
  const villas = await project(502, { ...place, available_price_range: { min: 3000000, max: 3500000 }, unit_types: ['villa'] });
  const CV = (await rpc('manager', 'app_mkt_market_project_save', { competitor_id: C1, name: 'شقق المنافس', district: 'الملقا', unit_types: ['شقق'], our_project_ids: [villas] })).id;
  await rpc('manager', 'app_mkt_market_observation_add', { competitor_id: C1, project_id: CV, kind: 'price', source_key: 'competitor_website',
    source_url: LINK, price_from: 2000000, observed_on: daysAgo(2) });
  { const odd = (await rpc('manager', 'app_mkt_market_opportunities', null, 'open')).opportunities.filter((o) => o.project_id === villas); assert.equal(odd.length, 0, 'unlike types ' + JSON.stringify(odd.map((o) => [o.kind, o.facts]))); }
  // Every card the agent writes is in its log.
  const logged = await q(`select count(*)::int n from app_mkt_agent_log where area='market' and subject='market_opportunity' and subject_id=$1`, [gap[0].id]);
  assert.equal(logged[0].n, 1);
});

await check('a price change, an offer, a launch and a quiet competitor each become one opportunity', async () => {
  await rpc('manager', 'app_mkt_market_observation_add', { competitor_id: C1, project_id: CP1, kind: 'price', source_key: 'competitor_website',
    source_url: LINK, price_from: 800000, observed_on: daysAgo(1) });
  await rpc('manager', 'app_mkt_market_observation_add', { competitor_id: C1, project_id: CP1, kind: 'offer', source_key: 'meta_ad_library',
    source_url: LINK, offer: 'خصم 5% للدفع النقدي' });
  const C2 = (await rpc('manager', 'app_mkt_market_competitor_save', { name_ar: 'منافس ثان' })).id;
  const CP2 = (await rpc('manager', 'app_mkt_market_project_save', { competitor_id: C2, name: 'إطلاق جديد', district: 'الملقا', our_project_ids: [OUR] })).id;
  await rpc('manager', 'app_mkt_market_observation_add', { competitor_id: C2, project_id: CP2, kind: 'launch', source_key: 'wafi_projects', source_url: LINK });
  await rpc('manager', 'app_mkt_market_observation_add', { competitor_id: C2, kind: 'ad', source_key: 'meta_ad_library', source_url: LINK,
    message: 'إعلان قديم', observed_on: daysAgo(70), ad_last_seen: daysAgo(60) });
  const kinds = (await rpc('manager', 'app_mkt_market_opportunities', null, 'open')).opportunities.map((o) => o.kind).sort();
  for (const k of ['price_change', 'competitor_offer', 'competitor_launch', 'competitor_quiet']) assert.equal(kinds.filter((x) => x === k).length, 1, k);
  const change = (await rpc('manager', 'app_mkt_market_opportunities', null, 'open')).opportunities.find((o) => o.kind === 'price_change');
  assert.equal(change.action, 'plan');
  assert.equal(Number(change.facts.change_pct), -5.9);
  const settings = await rpc('manager', 'app_mkt_market_settings_save', DEFAULT, { agent_on: false });
  assert.equal(settings.agent_on, false);
  await refused(() => rpc('manager', 'app_mkt_market_settings_save', DEFAULT, { price_gap_pct: 0 }), /market_settings_range/);
  await refused(() => rpc('writer', 'app_mkt_market_settings_save', DEFAULT, { agent_on: true }), /access_denied/);
  await rpc('manager', 'app_mkt_market_settings_save', DEFAULT, { agent_on: true });
});

await check('approving makes a writer\'s request, a draft campaign or a plan change, with the made thing\'s permission', async () => {
  const open = (await rpc('manager', 'app_mkt_market_opportunities', null, 'open')).opportunities;
  const content = open.find((o) => o.kind === 'competitor_cheaper');
  const campaign = open.find((o) => o.kind === 'competitor_launch');
  const plan = open.find((o) => o.kind === 'price_change');
  await refused(() => rpc('writer', 'app_mkt_market_opportunity_approve', content.id, {}), /access_denied/);
  await refused(() => rpc('decider', 'app_mkt_market_opportunity_approve', content.id, {}), /studio\.make is needed/);
  const done = await rpc('manager', 'app_mkt_market_opportunity_approve', content.id, { proposal: { focus: 'ما يميز مشروعنا' } });
  assert.equal(done.status, 'done');
  assert.equal(done.result_subject, 'writing_card');
  const card = (await q('select project_id, step, brief, mkt_client_id from mos_writing_cards where id=$1', [done.result_id]))[0];
  assert.equal(card.project_id, OUR);
  assert.equal(card.step, 'brief', 'it waits for a person to finish the brief and send it to writing');
  assert.equal(card.brief.focus, 'ما يميز مشروعنا');
  assert.equal(card.mkt_client_id, DEFAULT);
  await refused(() => rpc('manager', 'app_mkt_market_opportunity_approve', content.id, {}), /market_opportunity_closed/);
  const made = await rpc('manager', 'app_mkt_market_opportunity_approve', campaign.id, {});
  const camp = (await q('select status, project_id, budget_total, name from mos_campaigns where id=$1', [made.result_id]))[0];
  assert.equal(camp.status, 'planning');
  assert.equal(camp.budget_total, null, 'no budget is set: spend is approved where it always is');
  assert.equal(camp.project_id, OUR);
  await refused(() => rpc('manager', 'app_mkt_market_opportunity_approve', plan.id, {}), /market_plan_needed/);
  const PLAN = await scalar(`insert into app_mkt_plans(kind, name, starts_on, ends_on, mkt_client_id, version) values ('seasonal', 'خطة يناير', current_date, current_date + 30, $1, 2) returning id`, [DEFAULT]);
  // Another client's plan (a real client: a plan's client must exist with its identity).
  await q(`insert into app_mkt_client_settings(agency_clients_open) values (true) on conflict do nothing`);
  const OTHER = (await rpc('manager', 'app_mkt_client_save', { name_ar: 'عميل آخر' })).id;
  const OTHER_PLAN = await scalar(`insert into app_mkt_plans(kind, name, starts_on, ends_on, mkt_client_id) values ('seasonal', 'خطة أخرى', current_date, current_date + 30, $1) returning id`, [OTHER]);
  await refused(() => rpc('manager', 'app_mkt_market_opportunity_approve', plan.id, { plan_id: OTHER_PLAN }), /mkt_client_mixed/);
  // Read for the opportunity's own client, the other client's plan is not offered.
  const options = (await rpc('manager', 'app_mkt_market_opportunities', DEFAULT, 'open')).plan_options;
  assert.deepEqual(options.map((x) => x.id), [PLAN]);
  const changed = await rpc('manager', 'app_mkt_market_opportunity_approve', plan.id, { plan_id: PLAN, note: 'نراجع الخطة الشهرية' });
  assert.equal(changed.result_subject, 'plan');
  assert.equal(changed.result_id, PLAN);
  const noted = (await q('select kind, version, summary, reason, by_user from app_mkt_plan_changes where plan_id=$1', [PLAN]))[0];
  assert.equal(noted.kind, 'market_suggestion');
  assert.equal(noted.version, 2);
  assert.match(noted.summary, /غيّرت شركة/);
  assert.equal(noted.reason, 'نراجع الخطة الشهرية');
  assert.equal(noted.by_user, U.manager);
});

await check('closing and opening again; a manual opportunity', async () => {
  const quiet = (await rpc('manager', 'app_mkt_market_opportunities', null, 'open')).opportunities.find((o) => o.kind === 'competitor_quiet');
  await rpc('manager', 'app_mkt_market_opportunity_dismiss', quiet.id, true, 'ليس الآن');
  assert.equal((await rpc('manager', 'app_mkt_market_opportunities', null, 'dismissed')).opportunities.length, 1);
  await rpc('manager', 'app_mkt_market_opportunity_dismiss', quiet.id, false, null);
  const mine = await rpc('manager', 'app_mkt_market_opportunity_add', { title: 'معرض العقار القادم', why: 'المنافسون حجزوا أجنحة', action: 'campaign', project_id: OUR });
  assert.equal(mine.origin, 'person');
  assert.equal(mine.proposal.name, 'معرض العقار القادم');
  await refused(() => rpc('manager', 'app_mkt_market_opportunity_add', { action: 'campaign' }), /market_title/);
});

await check('a project\'s Marketing tab gets its competition brief, or nothing', async () => {
  const brief = await rpc('manager', 'app_mkt_project_competition_brief', OUR);
  assert.equal(brief.link, `/m/market?project=${OUR}`);
  assert.ok(brief.items.length <= 6);
  const figure = (en) => brief.items.find((x) => x.label_en === en)?.value;
  assert.ok(figure('Competitors') >= 1);
  assert.equal(Number(figure('Our price from (SAR)')), 1000000);
  assert.ok(figure('Their lowest price seen (SAR)') != null);
  assert.ok(brief.items.every((x) => ['count', 'money', 'percent'].includes(x.kind)));
  // Our villas are not compared with their apartments: no price, no gap, rather than a wrong one.
  const onVillas = await rpc('manager', 'app_mkt_project_competition_brief', uuid(502));
  assert.ok(onVillas, 'their apartments are still competitors on the district');
  assert.equal(onVillas.items.find((x) => x.label_en === 'Their lowest price seen (SAR)').value, null);
  assert.equal(onVillas.items.find((x) => x.label_en === 'Their price against ours (%)').value, null);
  assert.equal(await rpc('plain', 'app_mkt_project_competition_brief', OUR), null, 'without competitors_view');
  assert.equal(await rpc('manager', 'app_mkt_project_competition_brief', uuid(999)), null, 'not one of our projects');
});

await check('unit kinds meet by whole words, and places by one spelling', async () => {
  const meet = async (theirs, ours) => scalar(`select app_private.mkt_market_types_meet($1::text[], $2)`, [theirs, ours]);
  assert.equal(await meet(['شقه'], 'apartment'), true, 'شقه is an apartment');
  assert.equal(await meet(['فلة'], 'villa'), true);
  assert.equal(await meet(['فيلا دورين'], 'floor'), false, 'a two-storey villa is not a floor');
  assert.equal(await meet(['بنتهاوس'], 'townhouse'), false);
  assert.equal(await meet(['شقة أرضية'], 'land'), false);
  assert.equal(await meet(['تاون هاوس'], 'townhouse'), true);
  assert.equal(await meet(['استوديو'], 'studio'), true);
  assert.equal(await meet(['مشروع سكني'], 'apartment'), true, 'nothing we know on their side keeps nothing apart');
  // Typed «الاندلس» or «حي الأندلس» is kept as the app's own «الأندلس», as our project reads it.
  await q(`insert into districts(id,name_ar,name_en) values($1,'حي الأندلس','Al Andalus')`, [uuid(903)]);
  const saved = await rpc('manager', 'app_mkt_market_project_save', { competitor_id: C1, name: 'مشروع الأندلس', city: 'الرياض', district: 'الاندلس' });
  assert.equal(await scalar(`select district from app_mkt_competitor_projects where id=$1`, [saved.id]), 'الأندلس');
  const sold = await project(503, { ...place, price_range: { min: 900000, max: 1200000 }, available_price_range: null, unit_types: ['apartment'] });
  assert.equal(await scalar(`select min_price from app_private.mkt_market_our_projects(array[app_private.mkt_default_client()]) where id=$1`, [sold]), null, 'sold out: nothing to compare');
});

await check('the tables are read only through the functions', async () => {
  for (const t of ['app_mkt_competitors', 'app_mkt_market_observations', 'app_mkt_opportunities', 'app_mkt_market_indicators']) {
    await refused(() => asApi('manager', `select count(*) from ${t}`), /permission denied/, t);
  }
});

let A; let B; let CA; let PA; let PB;
await check('each client\'s competitors and opportunities stay its own', async () => {
  await q(`insert into app_mkt_client_settings(agency_clients_open) values (true) on conflict do nothing`);
  A = (await rpc('manager', 'app_mkt_client_save', { name_ar: 'عميل أ' })).id;
  B = (await rpc('manager', 'app_mkt_client_save', { name_ar: 'عميل ب' })).id;
  PA = await project(601, { district: 'النرجس', min_price: '2000000' });
  PB = await project(602, { district: 'النرجس', min_price: '2000000' });
  await rpc('manager', 'app_mkt_project_save', { project_id: PA, client_id: A });
  await rpc('manager', 'app_mkt_project_save', { project_id: PB, client_id: B });
  await rpc('manager', 'app_mkt_client_staff_save', { client_id: A, user_id: U.agency });
  CA = (await rpc('manager', 'app_mkt_market_competitor_save', { client_id: A, name_ar: 'شركة المنافس' })).id;
  const CB = (await rpc('manager', 'app_mkt_market_competitor_save', { client_id: B, name_ar: 'منافس ب' })).id;
  // Same district, other client's project: never compared.
  const cpa = (await rpc('manager', 'app_mkt_market_project_save', { competitor_id: CA, name: 'مشروع في النرجس', district: 'النرجس' })).id;
  await refused(() => rpc('manager', 'app_mkt_market_project_save', { competitor_id: CA, name: 'x', our_project_ids: [PB] }), /mkt_client_mixed/);
  await rpc('agency', 'app_mkt_market_observation_add', { competitor_id: CA, project_id: cpa, kind: 'price', source_key: 'listing_portal', source_url: LINK, price_from: 1500000 });
  const a = await rpc('manager', 'app_mkt_market_opportunities', A, 'open');
  assert.equal(a.opportunities.length, 1);
  assert.equal(a.opportunities[0].project_id, PA);
  assert.equal((await rpc('manager', 'app_mkt_market_opportunities', B, 'open')).opportunities.length, 0);
  // The outside agency sees client A only, and cannot touch B.
  const seen = await rpc('agency', 'app_mkt_market_competitors', null, false);
  assert.deepEqual(seen.competitors.map((c) => c.id), [CA]);
  await refused(() => rpc('agency', 'app_mkt_market_competitor_file', CB), /mkt_client_denied/);
  await refused(() => rpc('agency', 'app_mkt_market_competitors', B, false), /mkt_client_denied/);
  await refused(() => rpc('agency', 'app_mkt_market_observation_add', { competitor_id: CB, kind: 'other', source_key: 'field_visit', note: 'x' }), /mkt_client_denied/);
  await refused(() => rpc('agency', 'app_mkt_market_opportunity_approve', a.opportunities[0].id, {}), /access_denied/);
  // An opportunity cannot point at another client's project.
  await refused(() => rpc('manager', 'app_mkt_market_opportunity_add', { client_id: A, title: 'x', action: 'campaign', project_id: PB }), /mkt_client_mixed/);
  await refused(() => rpc('manager', 'app_mkt_market_opportunity_approve', a.opportunities[0].id, { project_id: PB }), /mkt_client_mixed/);
  // The content request takes client A's own writing style, not the company's.
  const made = await rpc('manager', 'app_mkt_market_opportunity_add', { client_id: A, title: 'محتوى', action: 'content', project_id: PA });
  const doneA = await rpc('manager', 'app_mkt_market_opportunity_approve', made.id, {});
  assert.equal(await scalar('select mkt_client_id from mos_writing_cards where id=$1', [doneA.result_id]), A);
});

await check('a competition brief never reaches another client\'s project', async () => {
  // The agency works for client A only: client B's project gives it nothing, even with competitors to compare.
  await rpc('manager', 'app_mkt_market_project_save', { competitor_id: (await rpc('manager', 'app_mkt_market_competitors', B, false)).competitors[0].id,
    name: 'مشروع منافس ب', district: 'النرجس' });
  assert.ok(await rpc('manager', 'app_mkt_project_competition_brief', PB), 'the manager sees client B');
  assert.equal(await rpc('agency', 'app_mkt_project_competition_brief', PB), null, 'another client');
});

await check('removing an observation is undoable and only by its recorder or a keeper of the file', async () => {
  const file = await rpc('agency', 'app_mkt_market_competitor_file', CA);
  const mine = file.observation_list[0];
  assert.equal(mine.mine, true);
  await rpc('agency', 'app_mkt_market_observation_remove', mine.id, true);
  assert.equal((await rpc('agency', 'app_mkt_market_competitor_file', CA)).observation_list.length, 0);
  await rpc('agency', 'app_mkt_market_observation_remove', mine.id, false);
  const other = (await rpc('manager', 'app_mkt_market_observation_add', { competitor_id: CA, kind: 'other', source_key: 'field_visit', note: 'زيارة' })).id;
  await refused(() => rpc('agency', 'app_mkt_market_observation_remove', other, true), /access_denied/);
  await rpc('manager', 'app_mkt_market_competitor_archive', CA, true);
  await refused(() => rpc('agency', 'app_mkt_market_observation_add', { competitor_id: CA, kind: 'other', source_key: 'field_visit', note: 'x' }), /market_archived/);
  assert.equal((await rpc('manager', 'app_mkt_market_competitors', A, true)).competitors.length, 1);
  await rpc('manager', 'app_mkt_market_competitor_archive', CA, false);
});

await check('district figures are entered as they are, with their source, and show on a competitor\'s project', async () => {
  await refused(() => rpc('agency', 'app_mkt_market_indicators_add', [], 'rega_open_data', null), /access_denied/);
  await refused(() => rpc('manager', 'app_mkt_market_indicators_add', [{ city: 'الرياض', measure: 'sale_price_per_metre', value: 6000, period_start: '2026-07-01' }], 'meta_ad_library', LINK), /market_source/);
  await refused(() => rpc('manager', 'app_mkt_market_indicators_add', [{ city: 'الرياض', measure: 'sale_price_per_metre', value: 6000, period_start: '2026-07-01' }], 'rega_indicators', null), /market_source_link/);
  await refused(() => rpc('manager', 'app_mkt_market_indicators_add', [{ city: 'الرياض', measure: 'nonsense', value: 1, period_start: '2026-07-01' }], 'rega_open_data', null), /market_indicator_incomplete/);
  const added = await rpc('manager', 'app_mkt_market_indicators_add', [
    { city: 'الرياض', district: 'الملقا', measure: 'sale_price_per_metre', value: 6500, period_start: '2026-07-01', period_end: '2026-09-30' },
    { city: 'الرياض', district: 'الملقا', measure: 'deals_count', value: 120, period_start: '2026-07-01', period_end: '2026-09-30' }], 'rega_open_data', null);
  assert.equal(added.added, 2);
  const list = await rpc('manager', 'app_mkt_market_indicators', 'الرياض', 'الملقا');
  assert.equal(list.places.length, 1);
  assert.equal(Number(list.places[0].latest.sale_price_per_metre.value), 6500);
  assert.equal(list.rows.length, 2);
  const file = await rpc('manager', 'app_mkt_market_competitor_file', C1);
  assert.equal(Number(file.project_list[0].district_price_per_metre.value), 6500);
  await rpc('manager', 'app_mkt_market_indicators_remove', list.rows[0].id, true, true);
  assert.equal((await rpc('manager', 'app_mkt_market_indicators', 'الرياض', 'الملقا')).rows.length, 0);
  await rpc('manager', 'app_mkt_market_indicators_remove', list.rows[0].id, true, false);
});

await check('sources: what is in use and what is not, with the reason', async () => {
  const sources = await rpc('agency', 'app_mkt_market_sources');
  const used = sources.filter((s) => s.in_use).map((s) => s.key);
  assert.ok(used.includes('meta_ad_library') && used.includes('competitor_website') && used.includes('rega_open_data'));
  for (const k of ['meta_ad_library_api', 'tiktok_ad_library', 'snapchat_ads_gallery', 'paseetah']) assert.ok(!used.includes(k), k);
  await refused(() => rpc('plain', 'app_mkt_market_sources'), /access_denied/);
});

console.log(`${passed} marketing market checks passed`);

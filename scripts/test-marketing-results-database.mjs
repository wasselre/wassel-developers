// Local PGlite checks for 20261220900000_marketing_results.sql (docs/marketing/results.md): Marketing «النتائج».
// From spend to sales value and return, first and last source, the client's journey, reports, the project page's
// Marketing tab and the source rule in Sales; every reader keeps marketing clients apart, and unknown is never zero.
// On every migration of the repository. Synthetic data only: no environment files, remote database or provider calls.
//   node scripts/test-marketing-results-database.mjs
import assert from 'node:assert/strict';

const { allMigrationsDatabase } = await import('./lib/all-migrations-database.mjs');
const db = await allMigrationsDatabase();

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DEFAULT = 'a1000000-0000-4000-8000-000000000001';
const U = { owner: uuid(1), manager: uuid(2), writer: uuid(3), agency: uuid(4), agent: uuid(5), inv: uuid(6), viewer: uuid(7) };
const reset = () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`);
const json = (a) => (a && typeof a === 'object' ? JSON.stringify(a) : a);
const rpc = async (who, fn, ...args) => {
  await db.exec(`SELECT set_config('test.auth_uid','${U[who]}',false); SET ROLE authenticated`);
  try { return await scalar(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args.map(json)); } finally { await reset(); }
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

// ---------------------------------------------------------------- people and roles
await db.exec('SET session_replication_role = replica');
for (const [who, id] of Object.entries(U)) {
  await q('insert into auth.users(id,email) values($1,$2)', [id, `${who}@example.test`]);
  await q('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,(select id from profiles limit 1)) on conflict (id) do nothing', [id, who, `${who}@example.test`]);
}
await db.exec('SET session_replication_role = origin');
await q('insert into app_system_owners(user_id) values($1) on conflict do nothing', [U.owner]);
const ws = (kind) => scalar(`select id from app_workspaces where kind=$1`, [kind]);
const MKT = await ws('marketing'); const SALES = await ws('sales'); const INV = await ws('inventory');
const role = (w, key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [w, key]);
const member = async (w, who, keys) => rpc('owner', 'app_access_save', w, 'member_save', { user_id: U[who], role_ids: await Promise.all(keys.map((k) => role(w, k))) });
await member(MKT, 'manager', ['manager']); await member(SALES, 'manager', ['manager']);
await member(MKT, 'writer', ['content_writer']);
await member(MKT, 'agency', ['external_agency']);
await member(SALES, 'agent', ['agent']);
await member(INV, 'inv', ['editor']); await member(INV, 'manager', ['manager']);
await member(INV, 'viewer', ['external_viewer']);

const model = (name) => scalar('select id from models where name=$1', [name]);
const M = { clients: await model('clients'), visits: await model('visits'), reservations: await model('reservations'), projects: await model('all_projects') };
// Sales rows go in directly with their dates: the Sales triggers are not what is checked here.
let seq = 100;
const record = async (m, data, at) => {
  const id = uuid(seq += 1);
  await db.exec('SET session_replication_role = replica');
  try { await q('insert into records(id,model_id,data,created_at,updated_at) values($1,$2,$3,$4,$4)', [id, m, JSON.stringify(data), at]); }
  finally { await db.exec('SET session_replication_role = origin'); }
  return id;
};
const touch = (client, campaign, channel, at, type = 'first') => q(`insert into client_attributions(client_record_id,campaign_id,touch_type,occurred_at,source,channel,created_at)
  values($1,$2,$3,$4,'manual',$5,$4)`, [client, campaign, type, at, channel]);

// ---------------------------------------------------------------- a company with an agency client
await q(`insert into app_mkt_client_settings(agency_clients_open) values (true)`);
const A = (await rpc('manager', 'app_mkt_client_save', { name_ar: 'عميل أ', name_en: 'Client A' })).id;
await rpc('manager', 'app_mkt_client_staff_save', { client_id: A, user_id: U.agency, assigned: true });
// The content writer's role is narrowed to its assigned clients, and the writer is assigned to the company only.
await q(`update app_workspace_role_permissions set scope='own' where permission_key='mkt_clients.view' and role_id=(select id from app_workspace_roles where workspace_id=$1 and key='content_writer')`, [MKT]);
await q('insert into app_mkt_client_staff(client_id,user_id) values($1,$2)', [DEFAULT, U.writer]);
const A_IDENTITY = await scalar('select id from app_mkt_identities where client_id=$1 and is_main', [A]);
const P1 = await record(M.projects, { project_name: 'Project one' }, '2026-01-01');
const P2 = await record(M.projects, { project_name: 'Project two' }, '2026-01-01');
await q(`insert into app_mkt_projects(project_id,client_id,publish_as,developer_identity_id) values($1,$2,'developer',$3)`, [P2, A, A_IDENTITY]);
// C1: the company's billboard for project one, 1000 recorded on its execution inside October. C2: client A's campaign
// with no way of knowing its spend.
const C1 = await scalar(`insert into mos_campaigns(name,project_id,status,starts_on,ends_on) values('Billboard north',$1,'active','2026-10-01','2026-10-31') returning id`, [P1]);
const C2 = await scalar(`insert into mos_campaigns(name,project_id,status,starts_on,ends_on,mkt_client_id) values('Client A launch',$1,'active','2026-10-01','2026-10-31',$2) returning id`, [P2, A]);
await q(`insert into mos_campaign_executions(campaign_id,platform,label,spend,starts_on,ends_on) values($1,'google','North road',1000,'2026-10-02','2026-10-30')`, [C1]);

// Four clients arrive in October.
const K1 = await record(M.clients, { client_name: 'Synthetic one', project_id: P1, heard_about_us: 'billboard', creation_source: 'manual' }, '2026-10-05T09:00:00Z');
await touch(K1, C1, 'other', '2026-10-05T09:00:00Z');
await touch(K1, C1, 'paid_ad', '2026-10-20T09:00:00Z', 'last');
const K2 = await record(M.clients, { client_name: 'Synthetic two', project_id: P2, creation_source: 'whatsapp_ad' }, '2026-10-06T09:00:00Z');
await touch(K2, C2, 'paid_ad', '2026-10-06T09:00:00Z');
const K3 = await record(M.clients, { client_name: 'Synthetic three', project_id: P1, heard_about_us: 'referral', creation_source: 'manual' }, '2026-10-07T09:00:00Z');
const K4 = await record(M.clients, { client_name: 'Synthetic four', project_id: P1, creation_source: 'manual' }, '2026-10-08T09:00:00Z');
// Their later steps: K1 visits in October, signs in October and buys in December at 500,000; K2 buys with no price
// recorded; K3 signs and has not bought.
await record(M.visits, { client_id: K1, project_id: P1 }, '2026-10-21T09:00:00Z');
await record(M.reservations, { client_id: K1, project_id: P1, reservation_status: 'sold', client_signed_at: '2026-10-25T09:00:00Z', sold_at: '2026-12-03T09:00:00Z', agreed_price: '500000', reservation_number: 'R-1' }, '2026-10-24T09:00:00Z');
await record(M.reservations, { client_id: K2, project_id: P2, reservation_status: 'sold', client_signed_at: '2026-10-26T09:00:00Z', sold_at: '2026-10-28T09:00:00Z', reservation_number: 'R-2' }, '2026-10-25T09:00:00Z');
await record(M.reservations, { client_id: K3, project_id: P1, reservation_status: 'confirmed', client_signed_at: '2026-10-27T09:00:00Z', reservation_number: 'R-3' }, '2026-10-26T09:00:00Z');

const OCT = { from: '2026-10-01', to: '2026-10-31' };
const row = (r, key) => r.rows.find((x) => x.key === key);

// ---------------------------------------------------------------- checks
await check('keys are seeded to the people who saw these numbers before, and only them', async () => {
  const held = async (w, key) => (await q(`select r.key from app_workspace_role_permissions p join app_workspace_roles r on r.id=p.role_id
    where r.workspace_id=$1 and p.permission_key=$2 order by r.key`, [w, key])).map((r) => r.key);
  for (const key of ['performance.funnel_view', 'performance.journey_view']) assert.deepEqual(await held(MKT, key), ['content_writer', 'designer', 'manager']);
  for (const key of ['performance.sources_view', 'performance.reports_view']) assert.ok((await held(MKT, key)).includes('external_agency'));
  assert.deepEqual(await held(MKT, 'performance.reports_manage'), ['manager']);
  assert.ok(!(await held(MKT, 'performance.journey_view')).includes('external_agency'), 'an outside agency never sees a client journey');
  assert.deepEqual(await held(INV, 'projects.marketing_view'), ['editor', 'manager']);
  assert.deepEqual(await held(MKT, 'performance.project_tab_view'), ['content_writer', 'designer', 'manager'], 'the project tab follows the Results view in Marketing');
  assert.deepEqual(await held(SALES, 'clients.source_rule'), ['manager']);
});

await check('the funnel runs from spend to sales value and return; unknown is never zero', async () => {
  const r = await rpc('manager', 'app_mkt_results', { ...OCT, group: 'campaign' });
  assert.equal(r.totals.interested, 4);
  assert.equal(r.totals.visits, 1);
  assert.equal(r.totals.bookings, 3);
  assert.equal(r.totals.sales, 1, 'K1 bought in December: not in October by the period view');
  // K2's sale has no price: the value is known only in part.
  assert.equal(r.totals.value_status, 'unknown');
  assert.equal(r.totals.sales_value, null);
  assert.equal(r.totals.spend_status, 'partial', 'one campaign known, the other unknown');
  assert.equal(Number(r.totals.spend), 1000);
  assert.equal(r.totals.roas, null); assert.equal(r.totals.cost_per_sale, null);
  const c1 = row(r, C1);
  assert.equal(c1.label, 'Billboard north');
  assert.deepEqual([c1.spend_status, Number(c1.spend), c1.bookings, Number(c1.cost_per_booking)], ['known', 1000, 1, 1000]);
  const c2 = row(r, C2);
  assert.equal(c2.spend_status, 'unknown'); assert.equal(c2.spend, null, 'never shown as zero');
  assert.equal(c2.sales, 1); assert.equal(c2.sales_value, null);
  assert.equal(row(r, 'none').interested, 2, 'the two clients no campaign touched');
  assert.ok(r.previous && r.previous.totals.interested === 0, 'the same length before, to compare');
});

await check('a sale counts for its original campaign months later (cohort)', async () => {
  const r = await rpc('manager', 'app_mkt_results', { ...OCT, group: 'campaign', basis: 'cohort' });
  const c1 = row(r, C1);
  assert.equal(c1.sales, 1);
  assert.equal(Number(c1.sales_value), 500000);
  assert.equal(c1.value_status, 'known');
  assert.deepEqual([Number(c1.cost_per_sale), Number(c1.roas), c1.roas_status], [1000, 500, 'known']);
  // A person's correction of the reservation (Paid ads → cost per reservation) moves its credit here too, so both
  // screens agree; removed afterwards so the later checks see the original credit.
  const r1 = await scalar(`select id from records where model_id=$1 and data->>'reservation_number'='R-1'`, [M.reservations]);
  const stamped = await scalar('select count(*)::int from app_attribution_stamps where record_id=$1', [r1]);
  if (stamped) {
    await q(`alter table app_attribution_overrides disable trigger user`);
    await q(`insert into app_attribution_overrides(record_id,model,touch,reason) values($1,'last',jsonb_build_object('campaign_id',$2::text),'TEST correction')`, [r1, C2]);
    const fixed = await rpc('manager', 'app_mkt_results', { ...OCT, group: 'campaign', basis: 'cohort' });
    assert.equal(row(fixed, C1)?.sales ?? 0, 0, 'the corrected sale leaves the original campaign');
    assert.equal(row(fixed, C2).sales, 2, 'and counts for the corrected one');
    await q('delete from app_attribution_overrides where record_id=$1', [r1]);
    await q(`alter table app_attribution_overrides enable trigger user`);
  } else assert.fail('the signed reservation was not stamped');
});

await check('every reader keeps marketing clients apart', async () => {
  const onlyA = await rpc('manager', 'app_mkt_results', { ...OCT, group: 'campaign', client: A });
  assert.deepEqual(onlyA.rows.map((x) => x.key), [C2]);
  assert.equal(onlyA.totals.interested, 1);
  const company = await rpc('manager', 'app_mkt_results', { ...OCT, group: 'campaign', client: DEFAULT });
  assert.ok(!company.rows.some((x) => x.key === C2));
  // The writer sees only the company: «كل العملاء» leaves client A out, and A is refused.
  const writer = await rpc('writer', 'app_mkt_results', { ...OCT, group: 'campaign' });
  assert.ok(!writer.rows.some((x) => x.key === C2));
  await refused(() => rpc('writer', 'app_mkt_results', { ...OCT, client: A }), /mkt_client_denied/);
  // The outside agency sees sources of its own client only, and never the funnel.
  await refused(() => rpc('agency', 'app_mkt_results', OCT), /permission_required/);
  const sources = await rpc('agency', 'app_mkt_sources', OCT);
  assert.equal(sources.totals.interested, 1);
  // The cost report follows the same rule.
  const cost = await rpc('writer', 'app_campaign_cost_report', '2026-10-01', '2026-10-31', 'last', null, null, null);
  assert.ok(!cost.campaigns.some((c) => c.campaign_id === C2));
  const costA = await rpc('manager', 'app_campaign_cost_report', '2026-10-01', '2026-10-31', 'last', null, null, A);
  assert.deepEqual(costA.campaigns.map((c) => c.campaign_id), [C2]);
  assert.deepEqual(costA.unlinked_meta, []);
  await refused(() => rpc('writer', 'app_campaign_cost_report', '2026-10-01', '2026-10-31', 'last', C2, null, null), /mkt_client_denied/);
});

await check('first and last source, side by side, with what each led to', async () => {
  const s = await rpc('manager', 'app_mkt_sources', OCT);
  const pair = (f, l) => s.pairs.find((p) => p.first === f && p.last === l);
  assert.equal(pair('answer:billboard', 'channel:paid_ad').clients, 1, 'K1: brought by the billboard (its answer, over the offline channel), last touched by an ad');
  assert.equal(pair('answer:referral', 'answer:referral').clients, 1, 'K3: no touch, what the client said');
  assert.equal(pair('not_recorded', 'not_recorded').clients, 1, 'K4: nothing recorded, nothing guessed');
  assert.equal(s.first.find((x) => x.key === 'answer:billboard').sales, 1);
  assert.equal(s.last.find((x) => x.key === 'channel:paid_ad').sales, 2);
});

await check('the journey shows each step, and a name only to someone who may see the client', async () => {
  const forManager = await rpc('manager', 'app_mkt_journeys', { ...OCT, step: 'any' });
  assert.equal(forManager.total, 4);
  const k1 = forManager.journeys.find((j) => j.client_id === K1);
  assert.deepEqual([k1.label.name, k1.label.masked, k1.reached, k1.first, k1.last], ['Synthetic one', false, 'sale', 'answer:billboard', 'channel:paid_ad']);
  assert.equal(k1.days_to_sale, 59);
  const forWriter = await rpc('writer', 'app_mkt_journeys', { ...OCT, step: 'any' });
  assert.ok(forWriter.journeys.every((j) => j.label.masked && j.label.name === null), 'not a Sales member: masked');
  assert.ok(!forWriter.journeys.some((j) => j.client_id === K2), 'client A is not the writer\'s');
  const one = await rpc('manager', 'app_mkt_client_journey', K1);
  assert.deepEqual(one.steps.map((x) => x.kind), ['touch', 'added', 'touch', 'visit', 'booking', 'sale']);
  await refused(() => rpc('writer', 'app_mkt_client_journey', K2), /mkt_client_denied/);
  await refused(() => rpc('agency', 'app_mkt_journeys', OCT), /permission_required/);
});

await check('a report is issued with its numbers frozen; a client path makes it wait for approval', async () => {
  await refused(() => rpc('writer', 'app_mkt_report_save', { name: 'Monthly' }), /permission_required/);
  const report = await rpc('manager', 'app_mkt_report_save', { name: 'Client A monthly', audience: 'client', client_id: A, period: 'custom' });
  assert.equal(report.client_id, A);
  const issued = await rpc('manager', 'app_mkt_report_issue', report.id, { ...OCT, note: 'Launch month.' });
  assert.equal(issued.status, 'issued');
  assert.equal(issued.numbers.campaigns.totals.interested, 1);
  assert.ok(!JSON.stringify(issued.numbers).includes('Synthetic'), 'no client name leaves in a report');
  await refused(() => q(`update app_mkt_report_issues set numbers='{}' where id=$1`, [issued.id]), /report_issue_frozen/);
  await refused(() => q(`delete from app_mkt_report_issues where id=$1`, [issued.id]), /report_issue_kept/);
  // The agency sees client A's reports; the writer, who is not assigned to A, sees none of them.
  assert.equal((await rpc('agency', 'app_mkt_reports_list', null)).reports.length, 1);
  assert.equal((await rpc('writer', 'app_mkt_reports_list', null)).reports.length, 0);
  await rpc('manager', 'app_mkt_approval_path_save', A, 'report', [{ who: 'person', user_id: U.manager }]);
  const waiting = await rpc('manager', 'app_mkt_report_issue', report.id, OCT);
  assert.equal(waiting.status, 'waiting');
  assert.equal(waiting.approval.done, false);
  await refused(() => rpc('manager', 'app_mkt_report_issue_act', waiting.id, 'issue', null), /report_waiting_approval/);
  await rpc('manager', 'app_mkt_report_issue_act', waiting.id, 'note', 'Sales came from the launch.');
  // Asking for changes needs a note, and withdraws the unchanged issue with the request on it (BW-13).
  await refused(() => rpc('manager', 'app_mkt_approval_decide', 'report', waiting.id, 'changes', null), /mkt_approval_note/);
  await rpc('manager', 'app_mkt_approval_decide', 'report', waiting.id, 'changes', 'Add the exhibition month.');
  const asked = await rpc('manager', 'app_mkt_report_issue_get', waiting.id);
  assert.deepEqual([asked.status, asked.changes_asked?.note], ['withdrawn', 'Add the exhibition month.']);
  await rpc('manager', 'app_mkt_approval_decide', 'report', waiting.id, 'approved', null).catch(() => null);
  assert.equal((await rpc('manager', 'app_mkt_report_issue_get', waiting.id)).status, 'withdrawn', 'a withdrawn issue is never issued');
  // Issued again: the last step's approval issues it (BW-8), nobody has to come back and press «إصدار».
  const again = await rpc('manager', 'app_mkt_report_issue', report.id, OCT);
  await rpc('manager', 'app_mkt_report_issue_act', again.id, 'note', 'Sales came from the launch.');
  await rpc('manager', 'app_mkt_approval_decide', 'report', again.id, 'approved', null);
  const done = await rpc('manager', 'app_mkt_report_issue_get', again.id);
  assert.deepEqual([done.status, done.note], ['issued', 'Sales came from the launch.']);
  await refused(() => rpc('manager', 'app_mkt_report_issue_act', again.id, 'issue', null), /report_issue_frozen/);
  await refused(() => rpc('manager', 'app_mkt_report_issue_act', again.id, 'note', 'later'), /report_issue_frozen/);
  const all = await rpc('manager', 'app_mkt_report_save', { name: 'Management', scope: 'all_clients' });
  const allIssued = await rpc('manager', 'app_mkt_report_issue', all.id, OCT);
  assert.equal(allIssued.numbers.campaigns.totals.interested, 4, 'every client the issuer sees');
  await refused(() => rpc('manager', 'app_mkt_report_save', { name: 'Wrong', scope: 'all_clients', client_id: A }), /report_scope/);
});

await check('the project page\'s Marketing tab: demand and campaigns for inventory, results only with the key', async () => {
  await refused(() => rpc('viewer', 'app_mkt_project_marketing', P1), /permission_required/);
  // A marketing person with no Projects & Inventory editor role opens the tab through Marketing's own key.
  assert.equal((await rpc('writer', 'app_mkt_project_marketing', P1)).visible, true);
  const forInventory = await rpc('inv', 'app_mkt_project_marketing', P1);
  assert.equal(forInventory.visible, true);
  assert.deepEqual(forInventory.campaigns.map((c) => c.id), [C1]);
  assert.equal(forInventory.results, null);
  assert.equal(forInventory.can.results, false);
  assert.equal((await rpc('inv', 'app_mkt_project_marketing', P2)).visible, false, 'client A\'s project stays with client A');
  // Units counted by the shared unit's sale part: a block pauses the offer, a request is counted apart.
  const unitsModel = await scalar(`select id from models where name='units'`);
  for (const status of ['available', 'available', 'under_offer', 'requested_reservation', 'blocked', 'sold'])
    await record(unitsModel, { project_id: P1, unit_status: status }, '2026-01-01');
  const forManager = await rpc('manager', 'app_mkt_project_marketing', P1);
  assert.deepEqual(forManager.units, { total: 6, available: 2, open: 3, requested: 1 });
  assert.equal(forManager.can.results, true);
  assert.ok(forManager.results.last_90_days.totals);
  assert.equal(forManager.results.cohort_year, undefined, 'no year the tab never shows');
  // Facts shown in the tab for someone who may read them; plan and competition wait for their areas (null here).
  assert.equal(forManager.facts.quotable.project_name, 'Project one');
  assert.equal(forManager.facts.current, false, 'nobody approved these facts yet');
  assert.deepEqual([forManager.plan, forManager.competition], [null, null]);
  // Each area is read once its own function is installed (Market's competition brief, 20261221300000; Plans' brief):
  // not installed is not read, so the tab never says «none». Project one has no competitors, so the brief is null.
  const installed = async (fn) => Boolean(await scalar(`select to_regprocedure($1) is not null`, [fn]));
  assert.deepEqual(forManager.read, {
    plan: await installed('public.app_mkt_project_plan_brief(uuid)'),
    competition: await installed('public.app_mkt_project_competition_brief(uuid)'),
  });
});

await check('the source rule: off until a company switches it on, changed only with its key; a named campaign becomes a touch', async () => {
  assert.equal((await rpc('agent', 'app_sales_source_settings')).required, false);
  await refused(() => rpc('agent', 'app_sales_source_settings_save', { required: false }), /permission_required/);
  assert.equal((await rpc('manager', 'app_sales_source_settings_save', { required: false })).required, false);
  await rpc('manager', 'app_sales_source_settings_save', { required: true });
  const campaigns = await rpc('agent', 'app_sales_source_campaigns');
  assert.ok(Array.isArray(campaigns));
  const fresh = await record(M.clients, { client_name: 'Synthetic five', creation_source: 'manual', heard_about_us: 'exhibition', client_owner: U.agent }, new Date().toISOString());
  await rpc('owner', 'app_sales_source_campaign_set', fresh, C1);
  assert.equal(await scalar(`select count(*)::int from client_attributions where client_record_id=$1 and campaign_id=$2 and touch_type='first'`, [fresh, C1]), 1);
  // An online campaign named from the answer is a paid ad; an exhibition answer on an offline campaign keeps its source.
  assert.equal(await scalar(`select channel from client_attributions where client_record_id=$1 and campaign_id=$2`, [fresh, C1]), 'paid_ad');
  assert.equal(await scalar(`select app_private.mkt_source_key('{"channel":"other","campaign_id":"x"}'::jsonb, 'exhibition')`), 'answer:exhibition');
  assert.equal(await scalar(`select app_private.mkt_source_key('{"channel":"other","campaign_id":"x"}'::jsonb, 'ad')`), 'channel:other');
  await refused(() => rpc('owner', 'app_sales_source_campaign_set', K3, C1), /source_campaign_late/);
});

await check('a change request returns the issue to whoever prepared it; a person\'s own withdrawal is not a return', async () => {
  await rpc('manager', 'app_mkt_approval_path_save', A, 'report', [{ who: 'person', user_id: U.owner }]);
  const report = await rpc('manager', 'app_mkt_report_save', { name: 'Client A returned', audience: 'client', client_id: A, period: 'custom' });
  const waiting = await rpc('manager', 'app_mkt_report_issue', report.id, OCT);
  assert.equal(waiting.status, 'waiting');
  await rpc('owner', 'app_mkt_approval_decide', 'report', waiting.id, 'changes', 'Show the exhibition month.');
  const back = await rpc('manager', 'app_mkt_report_issue_get', waiting.id);
  assert.deepEqual([back.status, back.returned, back.changes_asked?.note], ['withdrawn', true, 'Show the exhibition month.']);
  const listed = (await rpc('manager', 'app_mkt_reports_list', A)).reports.find((r) => r.id === report.id);
  assert.equal(listed.issues[0].returned, true, 'the list says it was returned');
  // The notice goes to the preparer through Plans/Home's shared helper, once that helper is in the chain.
  const helper = await scalar(`select to_regprocedure('app_private.mkt_notify_returned(uuid,text,uuid,text,text,text)') is not null`);
  console.log(`  shared notice helper ${helper ? 'present: the preparer\'s notice is checked' : 'not in the chain yet: the notice is not checked'}`);
  if (helper) {
    assert.equal(await scalar(`select count(*)::int from notifications where user_id=$1 and kind='marketing_returned'`, [U.manager]), 1, 'the preparer is told');
  }
  // A person's own withdrawal is not a return, and «returned» cannot be set or cleared afterwards.
  const pulled = await rpc('manager', 'app_mkt_report_issue', report.id, OCT);
  await rpc('manager', 'app_mkt_report_issue_act', pulled.id, 'withdraw', null);
  assert.deepEqual(await rpc('manager', 'app_mkt_report_issue_get', pulled.id).then((i) => [i.status, i.returned]), ['withdrawn', false]);
  await refused(() => q(`update app_mkt_report_issues set returned=true where id=$1`, [pulled.id]), /report_issue_frozen/);
  await refused(() => q(`update app_mkt_report_issues set returned=false where id=$1`, [waiting.id]), /report_issue_frozen/);
});

await check('a returned report reaches someone who can change it when the preparer cannot be told', async () => {
  if (!await scalar(`select to_regprocedure('app_private.mkt_notify_returned(uuid,text,uuid,text,text,text)') is not null`)) {
    console.log('  shared notice helper not in the chain yet: who is told is not checked'); return;
  }
  const told = async (issue) => (await q(`select user_id::text u from notifications where kind='marketing_returned' and url like '%' || $1`, [issue])).map((x) => x.u);
  const report = await rpc('manager', 'app_mkt_report_save', { name: 'Client A fallback', audience: 'client', client_id: A, period: 'custom' });
  // The preparer asks for the changes themselves: everyone else who may prepare client A's reports is told, never the asker.
  await rpc('manager', 'app_mkt_approval_path_save', A, 'report', [{ who: 'person', user_id: U.manager }]);
  const own = await rpc('manager', 'app_mkt_report_issue', report.id, OCT);
  await rpc('manager', 'app_mkt_approval_decide', 'report', own.id, 'changes', 'Split the months.');
  const toldOwn = await told(own.id);
  assert.ok(toldOwn.length > 0, 'somebody is told');
  assert.ok(!toldOwn.includes(U.manager), 'not the person who asked');
  // The preparer can no longer open it (here: someone outside Marketing): the people who may prepare it are told instead.
  await rpc('manager', 'app_mkt_approval_path_save', A, 'report', [{ who: 'person', user_id: U.owner }]);
  const gone = await rpc('manager', 'app_mkt_report_issue', report.id, OCT);
  await q(`update app_mkt_report_issues set made_by=$2 where id=$1`, [gone.id, U.viewer]);
  await rpc('owner', 'app_mkt_approval_decide', 'report', gone.id, 'changes', 'Add the totals.');
  const toldGone = await told(gone.id);
  assert.ok(toldGone.includes(U.manager), 'a manager of client A is told');
  assert.ok(!toldGone.includes(U.viewer) && !toldGone.includes(U.owner), 'not the preparer who cannot open it, nor the asker');
  // A preparer who may read reports but no longer prepare them (the agency) is not the one who can act: a manager is told.
  const viewOnly = await rpc('manager', 'app_mkt_report_issue', report.id, OCT);
  await q(`update app_mkt_report_issues set made_by=$2 where id=$1`, [viewOnly.id, U.agency]);
  await rpc('owner', 'app_mkt_approval_decide', 'report', viewOnly.id, 'changes', 'Check the spend.');
  const toldView = await told(viewOnly.id);
  assert.ok(toldView.includes(U.manager) && !toldView.includes(U.agency), 'a manager, not the view-only preparer');
  // A preparer who can open it is the only one told.
  const fine = await rpc('manager', 'app_mkt_report_issue', report.id, OCT);
  await rpc('owner', 'app_mkt_approval_decide', 'report', fine.id, 'changes', 'One more change.');
  assert.deepEqual(await told(fine.id), [U.manager]);
});

console.log(`${passed} marketing results checks passed`);
await db.close?.();

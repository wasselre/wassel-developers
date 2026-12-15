// Local PGlite checks for 20261220400000_marketing_plans_home.sql (docs/marketing/plans.md, docs/marketing/home.md): plans,
// one approvals list and the agent log keep each client apart, count each budget once, and follow the approval paths.
// Synthetic data only: no environment files, remote database or provider calls.
//   node scripts/test-marketing-plans-database.mjs
import assert from 'node:assert/strict';

const { allMigrationsDatabase } = await import('./lib/all-migrations-database.mjs');
const db = await allMigrationsDatabase();

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DEFAULT = 'a1000000-0000-4000-8000-000000000001';
const BRAND = 'a1000000-0000-4000-8000-000000000002';
const U = { owner: uuid(1), manager: uuid(2), agency: uuid(3), writer: uuid(4), lead: uuid(5), teammate: uuid(6), plain: uuid(7) };
const reset = () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`);
const json = (a) => (a && typeof a === 'object' ? JSON.stringify(a) : a);
/** Calls a public function as this person, with the rights the app has. */
const rpc = async (who, fn, ...args) => {
  await db.exec(`SELECT set_config('test.auth_uid','${U[who]}',false); SET ROLE authenticated`);
  try { return await scalar(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args.map(json)); } finally { await reset(); }
};
/** Plain SQL as this person through the API role: row security applies. */
const asApi = async (who, sql, args = []) => {
  await db.exec(`SELECT set_config('test.auth_uid','${U[who]}',false); SET ROLE authenticated`);
  try { return await q(sql, args.map(json)); } finally { await reset(); }
};
/** Plain SQL as this person inside a SECURITY DEFINER function: no row security, the triggers still apply. */
const asDefiner = async (who, sql, args = []) => {
  await db.exec(`SELECT set_config('test.auth_uid','${U[who]}',false)`);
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
// A role that sees its team's clients, made the way the owner would in Roles.
const TEAM_ROLE = await scalar(`insert into app_workspace_roles(workspace_id,key,name_en,name_ar,sort) values($1,'team_lead','Team lead','قائد فريق',50) returning id`, [MKT]);
await q(`insert into app_workspace_role_permissions(role_id,permission_key,scope) values ($1,'mkt_clients.view','team'),($1,'content.view','all'),($1,'content.plan','all')`, [TEAM_ROLE]);
for (const [who, keys] of [['manager', ['manager']], ['agency', ['external_agency']], ['writer', ['content_writer']], ['lead', ['team_lead']], ['teammate', ['content_writer']]]) {
  await rpc('owner', 'app_access_save', MKT, 'member_save', { user_id: U[who], role_ids: await Promise.all(keys.map(role)) });
}
const TEAM = await scalar(`insert into app_workspace_teams(workspace_id,name_ar,name_en,leader_user_id) values($1,'فريق','Team',$2) returning id`, [MKT, U.lead]);
await q(`update app_workspace_members set team_id=$1 where workspace_id=$2 and user_id in ($3,$4)`, [TEAM, MKT, U.lead, U.teammate]);

const TYPE = await scalar(`select id from mos_content_types where key='post'`);
const PROJECTS = await scalar(`select id from models where name='all_projects'`);
// Project rows skip the map triggers, which need PostGIS (stubbed in this database).
const project = async (n) => {
  const id = uuid(n);
  await db.exec('SET session_replication_role = replica');
  try { await q(`insert into records(id,model_id,data) values($1,$2,$3)`, [id, PROJECTS, JSON.stringify({ project_name: `Project ${n}` })]); }
  finally { await db.exec('SET session_replication_role = origin'); }
  return id;
};
const content = (client, extra = {}) => scalar(`insert into mos_content(title,content_type_id,mkt_client_id,project_id,campaign_id,mkt_identity_id)
  values('Synthetic post',$1,$2,$3,$4,coalesce($5::uuid,'${BRAND}')) returning id`, [TYPE, client, extra.project ?? null, extra.campaign ?? null, extra.identity ?? null]);
const campaign = (client, projectId = null) => scalar(`insert into mos_campaigns(name,mkt_client_id,project_id) values('Synthetic campaign',$1,$2) returning id`, [client, projectId]);
const account = (client, identity) => scalar(`insert into mos_platform_accounts(platform,label_ar,label_en,mkt_client_id,mkt_identity_id,is_connected,can_publish)
  values('instagram','حساب','Account',$1,coalesce($2::uuid,'${BRAND}'),true,true) returning id`, [client, identity ?? null]);
// ---------------------------------------------------------------- checks
const has = async (roleKey, key) => (await scalar(`select count(*)::int from app_workspace_role_permissions p join app_workspace_roles r on r.id=p.role_id
  where r.workspace_id=$1 and r.key=$2 and p.permission_key=$3`, [MKT, roleKey, key])) > 0;
const P1 = await project(101), P2 = await project(102);
// The outside agency prepares the company's own plans too: it is assigned to the company itself.
await rpc('owner', 'app_mkt_client_staff_save', { client_id: DEFAULT, user_id: U.agency });

await check('the new keys follow the work people already do; the outside agency neither approves nor sets budgets', async () => {
  for (const key of ['plans.manage', 'plans.budget', 'plans.suggest', 'plans.approve', 'approvals.view', 'agent_log.view']) {
    assert.ok(await has('manager', key), `manager holds ${key}`);
  }
  assert.ok(await has('external_agency', 'plans.manage') && await has('external_agency', 'plans.view'), 'whoever plans content plans');
  assert.ok(!(await has('content_writer', 'plans.manage')), 'a writer who plans no content makes no plans');
  assert.ok(!(await has('external_agency', 'plans.approve')) && !(await has('external_agency', 'plans.budget')));
});

let ANNUAL, LAUNCH, SEASON, MONTH;
await check('four kinds of plan in one model, each with its own rules', async () => {
  await refused(() => rpc('plain', 'app_mkt_plan_save', { kind: 'annual', name: 'x', starts_on: '2027-01-01', ends_on: '2027-12-31' }), /access_denied/);
  ANNUAL = (await rpc('manager', 'app_mkt_plan_save', { kind: 'annual', name: 'السنوية 2027', starts_on: '2027-01-01', ends_on: '2027-12-31', budget: '1400000' })).id;
  await refused(() => rpc('manager', 'app_mkt_plan_save', { kind: 'launch', name: 'إطلاق', starts_on: '2027-01-01', ends_on: '2027-03-31' }), /plan_invalid: project_id/);
  LAUNCH = (await rpc('manager', 'app_mkt_plan_save', { kind: 'launch', name: 'إطلاق المشروع', project_id: P1, parent_id: ANNUAL,
    starts_on: '2027-02-15', ends_on: '2027-05-31', budget: '320000', goal: { sales: 45 } })).id;
  SEASON = (await rpc('manager', 'app_mkt_plan_save', { kind: 'seasonal', name: 'رمضان', project_ids: [P1, P2], parent_id: ANNUAL,
    starts_on: '2027-02-08', ends_on: '2027-03-09', budget: '90000' })).id;
  const month = await rpc('manager', 'app_mkt_plan_save', { kind: 'monthly', month: '2027-02-10', parent_id: ANNUAL });
  MONTH = month.id;
  assert.equal(month.starts_on, '2027-02-01'); assert.equal(month.ends_on, '2027-02-28'); assert.equal(month.name, null);
  await refused(() => rpc('manager', 'app_mkt_plan_save', { kind: 'monthly', month: '2027-02-01' }), /plan_month_taken/);
  await refused(() => rpc('manager', 'app_mkt_plan_save', { kind: 'seasonal', name: 'x', parent_id: SEASON, starts_on: '2027-01-01', ends_on: '2027-01-02' }), /plan_invalid: parent_id/);
  await refused(() => rpc('agency', 'app_mkt_plan_save', { id: LAUNCH, budget: '1' }), /permission_required: plans.budget/);
  const list = await rpc('agency', 'app_mkt_plans_list', null, '2027-01-01', '2027-12-31');
  assert.deepEqual(list.plans.map((p) => p.kind), ['annual', 'launch', 'seasonal', 'monthly']);
  const annual = list.plans.find((p) => p.id === ANNUAL);
  assert.equal(Number(annual.allocated), 410000);
});

await check('the agent warns of a launch inside a season and suggests a date before it', async () => {
  const list = await rpc('manager', 'app_mkt_plans_list', null, '2027-01-01', '2027-12-31');
  const clash = list.warnings.find((w) => w.kind === 'date_clash');
  assert.ok(clash, 'a date clash is reported');
  assert.equal(clash.plan_id, LAUNCH); assert.equal(clash.other_id, SEASON); assert.equal(clash.suggested, '2027-01-25');
  await rpc('manager', 'app_mkt_plan_move', LAUNCH, '2027-01-25', 'clash with the season');
  const after = await rpc('manager', 'app_mkt_plans_list', null, '2027-01-01', '2027-12-31');
  assert.ok(!after.warnings.some((w) => w.kind === 'date_clash'));
  const moved = after.plans.find((p) => p.id === LAUNCH);
  assert.equal(moved.starts_on, '2027-01-25'); assert.equal(moved.ends_on, '2027-05-10');
  assert.ok(after.changes.some((c) => c.kind === 'moved' && c.reason === 'clash with the season'));
});

let CAMP, POST;
await check('each post and campaign belongs to one plan, and a campaign\'s budget is counted once', async () => {
  CAMP = await campaign(DEFAULT, P1);
  await q(`update mos_campaigns set budget_total=80000, starts_on='2027-02-20', ends_on='2027-03-21' where id=$1`, [CAMP]);
  await refused(() => rpc('manager', 'app_mkt_plan_item_save', { plan_id: LAUNCH, campaign_id: CAMP, budget: '5' }), /plan_budget_twice/);
  const line = await rpc('manager', 'app_mkt_plan_item_save', { plan_id: LAUNCH, campaign_id: CAMP });
  assert.equal(Number(line.budget), 80000); assert.equal(line.starts_on, '2027-02-20');
  assert.equal(await scalar('select mkt_plan_id from mos_campaigns where id=$1', [CAMP]), LAUNCH);
  await refused(() => rpc('manager', 'app_mkt_plan_item_save', { plan_id: SEASON, campaign_id: CAMP }), /plan_already/);
  await rpc('manager', 'app_mkt_plan_item_save', { plan_id: LAUNCH, kind: 'event', title: 'يوم معاينة', starts_on: '2027-02-25', budget: '12000' });
  const file = await rpc('manager', 'app_mkt_plan_file', LAUNCH);
  assert.equal(Number(file.committed), 92000);
  // A change on the campaign shows in the plan: one source.
  await q(`update mos_campaigns set budget_total=90000 where id=$1`, [CAMP]);
  assert.equal(Number((await rpc('manager', 'app_mkt_plan_file', LAUNCH)).committed), 102000);
  // Moving it to the season, on purpose, takes its line with it.
  await rpc('manager', 'app_mkt_plan_item_save', { plan_id: SEASON, campaign_id: CAMP, move: true });
  assert.equal(Number((await rpc('manager', 'app_mkt_plan_file', LAUNCH)).committed), 12000);
  assert.equal(Number((await rpc('manager', 'app_mkt_plan_file', SEASON)).committed), 90000);
  const over = (await rpc('manager', 'app_mkt_plans_list', null, '2027-01-01', '2027-12-31')).warnings;
  assert.ok(!over.some((w) => w.kind === 'over_plan' && w.plan_id === SEASON), 'exactly at budget is not over');
  await q(`update mos_campaigns set budget_total=95000 where id=$1`, [CAMP]);
  assert.ok((await rpc('manager', 'app_mkt_plans_list', null, '2027-01-01', '2027-12-31')).warnings.some((w) => w.kind === 'over_plan' && w.plan_id === SEASON));
  POST = await content(DEFAULT, { project: P1 });
  await q(`update mos_content set target_publish_at='2027-02-14T17:00:00Z', organic_platforms='{instagram}' where id=$1`, [POST]);
  await rpc('manager', 'app_mkt_plan_item_save', { plan_id: LAUNCH, content_id: POST });
});

await check('the monthly plan gathers the month\'s work from every plan without counting it', async () => {
  const loose = await content(DEFAULT);
  await q(`update mos_content set target_publish_at='2027-02-03T09:00:00Z' where id=$1`, [loose]);
  const file = await rpc('manager', 'app_mkt_plan_file', MONTH);
  const posts = file.gathered.posts;
  assert.ok(posts.some((p) => p.id === POST && p.plan_id === LAUNCH), 'the launch\'s post shows with its plan');
  assert.ok(posts.some((p) => p.id === loose && p.plan_id === null), 'a post in no plan shows, to be attached');
  assert.ok(file.gathered.items.some((i) => i.title === 'يوم معاينة' && i.plan_id === LAUNCH));
  const camp = file.gathered.campaigns.find((c) => c.id === CAMP);
  assert.equal(camp.plan_id, SEASON);
  assert.equal(Number(camp.month_share), Math.round(95000 * 9 / 30 * 100) / 100);
  assert.equal(file.gathered.spent, null, 'nothing recorded is unknown, never zero');
  assert.equal(Number(file.committed), 0, 'gathered work stays counted on its own plan');
  await rpc('manager', 'app_mkt_plan_attach', { plan_id: MONTH, content_ids: [loose] });
  assert.equal(await scalar('select mkt_plan_id from mos_content where id=$1', [loose]), MONTH);
  // Undo returns it to no plan, and never takes a post out of a plan it is not in.
  await rpc('manager', 'app_mkt_plan_attach', { plan_id: MONTH, content_ids: [loose, POST], detach: true });
  assert.equal(await scalar('select mkt_plan_id from mos_content where id=$1', [loose]), null);
  assert.notEqual(await scalar('select mkt_plan_id from mos_content where id=$1', [POST]), null, 'another plan keeps its post');
  await rpc('manager', 'app_mkt_plan_attach', { plan_id: MONTH, content_ids: [loose] });
  await refused(() => rpc('manager', 'app_mkt_plan_attach', { plan_id: MONTH, content_ids: [POST] }), /plan_already/);
});

await check('a post a batch makes for a plan joins that plan', async () => {
  const batch = await scalar(`insert into app_content_batches(workspace_id,name,starts_on,ends_on,plan) values($1,'b','2027-02-01','2027-02-07','{}') returning id`, [MKT]);
  await rpc('manager', 'app_mkt_plan_attach', { plan_id: MONTH, batch_id: batch });
  const made = await scalar(`insert into mos_content(title,content_type_id,batch_id) values('from batch',$1,$2) returning id`, [TYPE, batch]);
  assert.equal(await scalar('select mkt_plan_id from mos_content where id=$1', [made]), MONTH);
  const file = await rpc('manager', 'app_mkt_plan_file', MONTH);
  assert.ok(file.batches.some((b) => b.id === batch), 'the plan lists the batches it made, for undo');
});

await check('without an approval path the plans key approves; a change after approval opens the next version', async () => {
  await refused(() => rpc('writer', 'app_mkt_plan_send', LAUNCH), /access_denied: plans.manage/);
  const req = await rpc('agency', 'app_mkt_plan_send', LAUNCH, 'جاهزة');
  assert.equal(req.status, 'waiting');
  assert.equal(await scalar('select status from app_mkt_plans where id=$1', [LAUNCH]), 'pending');
  const inboxWriter = await rpc('writer', 'app_mkt_approvals_inbox');
  const mine = inboxWriter.waiting.find((r) => r.id === req.id);
  assert.equal(mine.state.can_decide, false, 'a writer sees it but cannot approve');
  await refused(() => rpc('writer', 'app_mkt_approval_request_decide', req.id, 'approved'), /mkt_approval_not_yours/);
  const inbox = await rpc('manager', 'app_mkt_approvals_inbox');
  const row = inbox.waiting.find((r) => r.id === req.id);
  assert.equal(row.state.path, false); assert.equal(row.state.can_decide, true); assert.equal(row.plan.kind, 'launch');
  await refused(() => rpc('manager', 'app_mkt_approval_request_decide', req.id, 'changes'), /mkt_approval_note/);
  const done = await rpc('manager', 'app_mkt_approval_request_decide', req.id, 'approved');
  assert.equal(done.status, 'approved');
  const pl = (await q('select status, version, approved_version from app_mkt_plans where id=$1', [LAUNCH]))[0];
  assert.deepEqual(pl, { status: 'approved', version: 1, approved_version: 1 });
  await rpc('manager', 'app_mkt_plan_save', { id: LAUNCH, goal: { sales: 50 }, reason: 'أعلى طلب' });
  const next = (await q('select status, version, approved_version from app_mkt_plans where id=$1', [LAUNCH]))[0];
  assert.deepEqual(next, { status: 'draft', version: 2, approved_version: 1 });
  const file = await rpc('manager', 'app_mkt_plan_file', LAUNCH);
  const approved = file.changes.find((c) => c.kind === 'approved');
  assert.ok(approved.has_snapshot, 'the approved version is kept');
  assert.equal((await rpc('manager', 'app_mkt_plan_version', approved.id)).snapshot.goal.sales, 45);
});

let PA;
await check('an agency client\'s plans stay its own and follow its approval path', async () => {
  await q(`insert into app_mkt_client_settings(agency_clients_open) values (true) on conflict do nothing`);
  const A = (await rpc('manager', 'app_mkt_client_save', { name_ar: 'عميل أ' })).id;
  PA = (await rpc('manager', 'app_mkt_plan_save', { kind: 'seasonal', name: 'موسم العميل', client_id: A, starts_on: '2027-03-01', ends_on: '2027-03-31' })).id;
  await refused(() => rpc('manager', 'app_mkt_plan_item_save', { plan_id: PA, content_id: POST, move: true }), /mkt_client_mixed/);
  await refused(() => rpc('manager', 'app_mkt_plan_save', { kind: 'seasonal', name: 'x', client_id: A, parent_id: ANNUAL, starts_on: '2027-03-01', ends_on: '2027-03-02' }), /mkt_client_mixed/);
  await rpc('manager', 'app_mkt_client_staff_save', { client_id: A, user_id: U.agency });
  await rpc('manager', 'app_mkt_client_staff_save', { client_id: A, user_id: U.lead });
  await rpc('manager', 'app_mkt_approval_path_save', A, 'plan', [{ who: 'person', user_id: U.lead }, { who: 'role', role_id: await role('manager') }]);
  const req = await rpc('manager', 'app_mkt_plan_send', PA);
  // Someone who sees the company only never sees the client's request.
  assert.ok(!(await rpc('plain', 'app_mkt_approvals_inbox')).waiting.some((r) => r.id === req.id));
  const asManager = (await rpc('manager', 'app_mkt_approvals_inbox', A)).waiting.find((r) => r.id === req.id);
  assert.equal(asManager.state.path, true); assert.equal(asManager.state.next_step, 1);
  assert.equal(asManager.state.can_decide, false, 'the first step is the lead\'s');
  await rpc('lead', 'app_mkt_approval_request_decide', req.id, 'approved');
  assert.equal(await scalar('select status from app_mkt_plans where id=$1', [PA]), 'pending');
  const last = await rpc('manager', 'app_mkt_approval_request_decide', req.id, 'approved');
  assert.equal(last.status, 'approved');
  assert.equal(await scalar('select status from app_mkt_plans where id=$1', [PA]), 'approved');
  const onlyA = await rpc('manager', 'app_mkt_plans_list', A, '2027-01-01', '2027-12-31');
  assert.deepEqual(onlyA.plans.map((p) => p.id), [PA]);
  // Row security: someone who sees the company only cannot read the client's plan.
  assert.equal((await asApi('plain', 'select count(*)::int n from app_mkt_plans where id=$1', [PA]))[0].n, 0);
});

await check('every request starts its client\'s path again at the first step', async () => {
  // Approved, then changed: the new version is asked of every step again.
  await rpc('manager', 'app_mkt_plan_save', { id: PA, name: 'موسم العميل 2' });
  assert.equal(await scalar('select status from app_mkt_plans where id=$1', [PA]), 'draft');
  const again = await rpc('manager', 'app_mkt_plan_send', PA);
  let row = (await rpc('lead', 'app_mkt_approvals_inbox')).waiting.find((r) => r.id === again.id);
  assert.equal(row.state.next_step, 1); assert.equal(row.state.can_decide, true, 'the first step is the lead\'s again');
  await rpc('lead', 'app_mkt_approval_request_decide', again.id, 'approved');
  // Withdrawn half way: sending again does not keep step 1's answer.
  await rpc('manager', 'app_mkt_approval_request_withdraw', again.id);
  const third = await rpc('manager', 'app_mkt_plan_send', PA);
  row = (await rpc('lead', 'app_mkt_approvals_inbox')).waiting.find((r) => r.id === third.id);
  assert.equal(row.state.next_step, 1, 'the withdrawn round\'s answers are dropped');
  // A plan is sent from its page only.
  await refused(() => rpc('manager', 'app_mkt_approval_request_open', { subject: 'plan', subject_id: PA, title: 'x' }), /plan_use_send/);
});

await check('doing the plan\'s work keeps it approved; changing its money or dates reopens it', async () => {
  await rpc('manager', 'app_mkt_plan_send', MONTH);
  const req = (await rpc('manager', 'app_mkt_approvals_inbox')).waiting.find((r) => r.subject === 'plan' && r.subject_id === MONTH);
  await rpc('manager', 'app_mkt_approval_request_decide', req.id, 'approved');
  const post = await content(DEFAULT);
  await q(`update mos_content set target_publish_at='2027-02-10T09:00:00Z' where id=$1`, [post]);
  await rpc('manager', 'app_mkt_plan_attach', { plan_id: MONTH, content_ids: [post] });
  const line = await rpc('manager', 'app_mkt_plan_item_save', { plan_id: MONTH, kind: 'other', title: 'تصوير' });
  await rpc('manager', 'app_mkt_plan_item_save', { id: line.id, status: 'doing' });
  // The edit dialog sends every field: a post's line with the post's own dates, a new line for a dated post.
  const dated = await content(DEFAULT);
  await q(`update mos_content set target_publish_at='2027-02-12T09:00:00Z' where id=$1`, [dated]);
  const linked = await rpc('manager', 'app_mkt_plan_item_save', { plan_id: MONTH, content_id: dated, kind: 'post', title: 'منشور', starts_on: '2027-02-12', ends_on: '2027-02-12' });
  await rpc('manager', 'app_mkt_plan_item_save', { id: linked.id, title: 'منشور', status: 'done', starts_on: '2027-02-12', ends_on: '2027-02-12', budget: null });
  assert.equal(await scalar('select status from app_mkt_plans where id=$1', [MONTH]), 'approved', 'its work did not reopen it');
  await rpc('manager', 'app_mkt_plan_item_save', { id: line.id, budget: '3000' });
  assert.equal(await scalar('select status from app_mkt_plans where id=$1', [MONTH]), 'draft', 'money reopens it');
});

await check('a share keeps its budget when someone without budgets edits its role', async () => {
  await rpc('manager', 'app_mkt_plan_share_save', { plan_id: ANNUAL, project_id: P1, role: 'الإطلاق', budget: '50000' });
  await rpc('agency', 'app_mkt_plan_share_save', { plan_id: ANNUAL, project_id: P1, role: 'الإطلاق والبيع' });
  assert.equal(Number(await scalar('select budget from app_mkt_plan_shares where plan_id=$1 and project_id=$2', [ANNUAL, P1])), 50000);
  await refused(() => rpc('agency', 'app_mkt_plan_share_save', { plan_id: ANNUAL, project_id: P1, delete: true }), /plans.budget/);
});

await check('the agent drafts a plan with its reasons and logs it; only the agent writes the log', async () => {
  const file = await rpc('manager', 'app_mkt_plan_suggest', { kind: 'launch', name: 'إطلاق مقترح', project_id: P2, starts_on: '2027-06-01', ends_on: '2027-09-30', budget: '200000' });
  assert.equal(file.drafted_by_agent, true); assert.equal(file.status, 'draft');
  assert.equal(file.stages.length, 4);
  assert.equal(file.stages[0].starts_on, '2027-06-01'); assert.equal(file.stages[3].ends_on, '2027-09-30');
  assert.equal(file.stages.reduce((t, s) => t + Number(s.budget), 0), 200000);
  assert.ok(file.changes.some((c) => c.kind === 'suggested' && c.by_agent && c.reason));
  const writerDraft = await rpc('agency', 'app_mkt_plan_suggest', { kind: 'seasonal', name: 'صيف', project_ids: [P1, P2], starts_on: '2027-07-01', ends_on: '2027-08-31', budget: '50000' });
  assert.equal(writerDraft.budget, null, 'no budget without plans.budget');
  const monthly = await rpc('manager', 'app_mkt_plan_suggest', { kind: 'monthly', month: '2027-04-01' });
  assert.equal(monthly.cadence.instagram, 3); assert.equal(monthly.themes.length, 4);
  const log = await rpc('manager', 'app_mkt_agent_log_list');
  assert.ok(log.entries.length >= 3 && log.entries.every((e) => e.area === 'plans' && e.outcome === 'done'));
  await refused(() => rpc('manager', 'app_mkt_agent_note', { area: 'plans', outcome: 'done', summary_ar: 'x', summary_en: 'x' }), /permission denied/);
  await refused(() => rpc('manager', 'app_mkt_approval_request_open', { subject: 'spend', subject_id: CAMP, title: 'x', by_agent: true }), /access_denied/);
});

await check('other areas send work to the same list; a new request replaces a waiting one', async () => {
  const one = await rpc('manager', 'app_mkt_approval_request_open', { subject: 'spend', subject_id: CAMP, title: 'زيادة ميزانية', amount: '10000',
    scope: ['صرف لا يتجاوز 10,000 ر.س'], excludes: ['لا يشمل إضافة منصة'], link: '/m/campaigns' });
  const two = await rpc('manager', 'app_mkt_approval_request_open', { subject: 'spend', subject_id: CAMP, title: 'زيادة ميزانية', amount: '12000' });
  assert.equal(await scalar('select status from app_mkt_approval_requests where id=$1', [one.id]), 'withdrawn');
  await refused(() => rpc('manager', 'app_mkt_approval_request_open', { subject: 'spend', subject_id: CAMP, title: 'x', link: 'https://example.test' }), /check|violat/i);
  await refused(() => rpc('writer', 'app_mkt_approval_request_decide', two.id, 'rejected', 'لا'), /mkt_approval_not_yours/);
  // The area that owns the work hears how it ended, in the same transaction.
  // Campaigns' own listener (20261220100000) steps aside for a stand-in that records what it hears, and comes back after.
  const campaigns = await scalar("select to_regprocedure('app_private.mkt_on_request_decided(uuid,text,uuid,text)') is not null");
  if (campaigns) await db.exec('ALTER FUNCTION app_private.mkt_on_request_decided(uuid,text,uuid,text) RENAME TO mkt_on_request_decided_campaigns');
  await db.exec(`CREATE TABLE app_private.heard(request uuid, subject text, subject_id uuid, status text);
    CREATE FUNCTION app_private.mkt_on_request_decided(p_request uuid, p_subject text, p_subject_id uuid, p_status text) RETURNS void
    LANGUAGE sql AS $$ INSERT INTO app_private.heard VALUES (p_request, p_subject, p_subject_id, p_status) $$`);
  const turned = await rpc('manager', 'app_mkt_approval_request_decide', two.id, 'rejected', 'ليس الآن');
  assert.equal(turned.status, 'rejected');
  assert.deepEqual(await q('select subject, subject_id, status from app_private.heard where request=$1', [two.id]), [{ subject: 'spend', subject_id: CAMP, status: 'rejected' }]);
  await db.exec('DROP FUNCTION app_private.mkt_on_request_decided(uuid,text,uuid,text); DROP TABLE app_private.heard');
  if (campaigns) await db.exec('ALTER FUNCTION app_private.mkt_on_request_decided_campaigns(uuid,text,uuid,text) RENAME TO mkt_on_request_decided');
  assert.ok((await rpc('manager', 'app_mkt_approvals_inbox')).decided.some((r) => r.id === two.id));
});

await check('turned-down content goes back to whoever sent it, with the note, and they see it on Home', async () => {
  const post = await content(DEFAULT);
  const req = await rpc('manager', 'app_mkt_approval_request_open', { subject: 'content', subject_id: post, title: 'منشور الافتتاح', title_en: 'Opening post' });
  await q('update app_mkt_approval_requests set requested_by=$1 where id=$2', [U.writer, req.id]);
  // The area that owns the work takes it back through its own hook, when it has one.
  await db.exec(`CREATE TABLE app_private.taken_back(request uuid, subject_id uuid, note text);
    CREATE FUNCTION app_private.mkt_on_request_returned_content(p_request uuid, p_subject_id uuid, p_note text) RETURNS void
    LANGUAGE sql AS $$ INSERT INTO app_private.taken_back VALUES (p_request, p_subject_id, p_note) $$`);
  const back = await rpc('manager', 'app_mkt_approval_request_decide', req.id, 'rejected', 'السعر في التصميم قديم');
  assert.equal(back.status, 'returned');
  assert.equal(back.decision_note, 'السعر في التصميم قديم');
  assert.deepEqual(await q('select subject_id, note from app_private.taken_back where request=$1', [req.id]), [{ subject_id: post, note: 'السعر في التصميم قديم' }]);
  await db.exec('DROP FUNCTION app_private.mkt_on_request_returned_content(uuid,uuid,text); DROP TABLE app_private.taken_back');
  const mine = await rpc('writer', 'app_mkt_returned_mine');
  assert.equal(mine.length, 1, JSON.stringify(mine));
  assert.equal(mine[0].url, `/m/content/${post}`);
  assert.equal(mine[0].note, 'السعر في التصميم قديم');
  assert.equal(mine[0].title_ar, 'منشور الافتتاح');
  assert.equal(await scalar(`select title_ar from notifications where id=$1`, [mine[0].id]), 'أُعيد إليك للتعديل: منشور الافتتاح');
  // Nobody else sees it, and only its owner clears it.
  assert.deepEqual(await rpc('manager', 'app_mkt_returned_mine'), []);
  await rpc('manager', 'app_mkt_returned_done', mine[0].id);
  assert.equal((await rpc('writer', 'app_mkt_returned_mine')).length, 1);
  // Home's own key opens it (the default role holds it), and someone with no notices sees none.
  assert.deepEqual(await rpc('plain', 'app_mkt_returned_mine'), []);
  await rpc('writer', 'app_mkt_returned_done', mine[0].id);
  assert.deepEqual(await rpc('writer', 'app_mkt_returned_mine'), []);
  assert.ok((await rpc('manager', 'app_mkt_approvals_inbox')).decided.some((r) => r.id === req.id && r.status === 'returned'));
  // Asking for changes sends it back the same way; sending it again clears the row, and one piece of work keeps one row.
  const again = await rpc('manager', 'app_mkt_approval_request_open', { subject: 'content', subject_id: post, title: 'منشور الافتتاح' });
  await q('update app_mkt_approval_requests set requested_by=$1 where id=$2', [U.writer, again.id]);
  assert.equal((await rpc('manager', 'app_mkt_approval_request_decide', again.id, 'changes', 'غيّر الصورة')).status, 'returned');
  assert.equal(await asDefiner('manager', "select app_private.mkt_notify_returned($1, 'content', $2, 'والعنوان أيضًا', 'منشور الافتتاح') as v", [U.writer, post]).then((r) => r[0].v), true);
  const one = await rpc('writer', 'app_mkt_returned_mine');
  assert.equal(one.length, 1, JSON.stringify(one));
  assert.equal(one[0].note, 'والعنوان أيضًا');
  // The writer sends it again (a copy of the request, now theirs and waiting).
  await q(`insert into app_mkt_approval_requests select (jsonb_populate_record(null::app_mkt_approval_requests, to_jsonb(r)
    || jsonb_build_object('id', gen_random_uuid(), 'status', 'waiting', 'requested_by', $1::uuid, 'decided_at', null, 'decided_by', null, 'decision_note', null, 'round', r.round + 1))).*
    from app_mkt_approval_requests r where r.id = $2`, [U.writer, again.id]);
  assert.deepEqual(await rpc('writer', 'app_mkt_returned_mine'), []);
  // Work the agent sent has nobody to go back to: it is turned down plainly, and no one is told.
  const byAgent = JSON.parse(await scalar(`select public.app_mkt_approval_request_open($1)::text`, [JSON.stringify({ subject: 'content', subject_id: post, title: 'من الوكيل', by_agent: true })]));
  assert.equal((await rpc('manager', 'app_mkt_approval_request_decide', byAgent.id, 'rejected', 'لا')).status, 'rejected');
  assert.equal(await scalar(`select count(*)::int from notifications where kind='marketing_returned' and read_at is null`), 0);
  // The person who returns their own work is not told about it.
  const own = await rpc('manager', 'app_mkt_approval_request_open', { subject: 'content', subject_id: post, title: 'منشور' });
  await rpc('manager', 'app_mkt_approval_request_decide', own.id, 'rejected', 'لا');
  assert.deepEqual(await rpc('manager', 'app_mkt_returned_mine'), []);
  // A spend request turned down stays turned down.
  const spend = await rpc('manager', 'app_mkt_approval_request_open', { subject: 'spend', subject_id: CAMP, title: 'ميزانية' });
  assert.equal((await rpc('manager', 'app_mkt_approval_request_decide', spend.id, 'rejected', 'لا')).status, 'rejected');
  // Any area sends work back through the same helper (Results does for a report issue).
  assert.equal(await asDefiner('manager', "select app_private.mkt_notify_returned($1, 'report', $2, 'أضف أرقام الأسبوع', 'تقرير الشهر') as v", [U.writer, uuid(555)]).then((r) => r[0].v), true);
  assert.equal((await rpc('writer', 'app_mkt_returned_mine'))[0].url, `/m/results/reports/issues/${uuid(555)}`);
  // Two areas sending the same work back in one save leave one unread row, not none.
  await rpc('writer', 'app_mkt_returned_done', (await rpc('writer', 'app_mkt_returned_mine'))[0].id);
  await asDefiner('manager', `select app_private.mkt_notify_returned($1, 'report', $2, 'أولًا', 'تقرير') , app_private.mkt_notify_returned($1, 'report', $2, 'ثانيًا', 'تقرير')`, [U.writer, uuid(557)]);
  const twice = await rpc('writer', 'app_mkt_returned_mine');
  assert.equal(twice.length, 1, JSON.stringify(twice));
  await rpc('writer', 'app_mkt_returned_done', twice[0].id);
  // A report request on this list keeps its plain outcome: Results returns reports on the client's path.
  assert.equal(await scalar(`select pg_get_functiondef('public.app_mkt_approval_request_decide(uuid,text,text)'::regprocedure) like '%IN (''content'', ''publishing'') AND NOT r.by_agent%'`), true);
  assert.equal(await asDefiner('writer', "select app_private.mkt_notify_returned($1, 'report', $2, 'x') as v", [U.writer, uuid(556)]).then((r) => r[0].v), false);
  await refused(() => rpc('writer', 'app_mkt_approval_request_decide', req.id, 'approved'), /mkt_approval_done|not_yours/);
});

await check('the project page gets its plan in brief, and nothing it may not see', async () => {
  const brief = await rpc('manager', 'app_mkt_project_plan_brief', P1);
  assert.ok(brief && brief.link.startsWith('/m/plans/') && brief.items.length <= 6 && brief.status_ar && brief.title_en, JSON.stringify(brief));
  assert.ok(brief.items.length >= 2 && brief.items.every((i) => i.value !== null), JSON.stringify(brief.items));
  assert.equal(await rpc('manager', 'app_mkt_project_plan_brief', '00000000-0000-4000-8000-00000000abcd'), null);
});

await check('other areas keep their approval subjects', async () => {
  const def = await scalar("select pg_get_functiondef('app_private.mkt_subject_client(text, uuid)'::regprocedure)");
  assert.ok(def.includes('app_mkt_plans') && def.includes("'spend'"));
  if (await scalar("select to_regclass('public.app_mkt_report_issues') is not null")) assert.ok(def.includes("'report'"));
});

await check('the agent\'s log reads by project, and a new plan is offered its client\'s projects only', async () => {
  await rpc('manager', 'app_mkt_plan_suggest', { kind: 'launch', name: 'إطلاق للسجل', project_id: P1, starts_on: '2027-10-01', ends_on: '2027-12-31' });
  const forP1 = (await rpc('manager', 'app_mkt_agent_log_list', null, null, null, 30, P1)).entries;
  assert.ok(forP1.length >= 1 && forP1.every((e) => e.project_id === P1), JSON.stringify(forP1.map((e) => e.project_id)));
  const all = (await rpc('manager', 'app_mkt_agent_log_list')).entries;
  assert.ok(all.length > forP1.length, 'without a project every entry shows');
  // P1 belongs to the company's own client; the agency client A owns none of them.
  assert.deepEqual(await rpc('manager', 'app_mkt_plan_client_projects', DEFAULT, [P1, P2]), [P1, P2]);
  const A = await scalar(`select id from app_mkt_clients where name_ar='عميل أ'`);
  assert.deepEqual(await rpc('manager', 'app_mkt_plan_client_projects', A, [P1, P2]), []);
  await refused(() => rpc('plain', 'app_mkt_plan_client_projects', A, [P1]), /mkt_client_denied|access_denied/);
  // Anything that is not a project id is skipped, never an error.
  assert.deepEqual(await rpc('manager', 'app_mkt_plan_client_projects', DEFAULT, [P1, '------------------------------------', 'x']), [P1]);
});

await check('archiving a plan frees its posts and campaigns', async () => {
  await rpc('manager', 'app_mkt_plan_archive', SEASON, 'ألغي الموسم');
  assert.equal(await scalar('select mkt_plan_id from mos_campaigns where id=$1', [CAMP]), null);
  assert.ok(!(await rpc('manager', 'app_mkt_plans_list', null, '2027-01-01', '2027-12-31')).plans.some((p) => p.id === SEASON));
  // Its campaign can join another plan through a line.
  const line = await rpc('manager', 'app_mkt_plan_item_save', { plan_id: LAUNCH, campaign_id: CAMP });
  assert.equal(line.campaign_id, CAMP);
});

console.log(`${passed} marketing plan checks passed`);

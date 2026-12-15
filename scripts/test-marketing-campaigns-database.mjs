// Local PGlite checks for 20261220100000_marketing_campaigns.sql (docs/marketing/campaigns.md): campaigns on every
// platform and offline, links and codes, the agent's proposal and its limits, rules that suggest or act, and budget
// and spend. Every reader filters by marketing client; nothing spends or writes at a platform.
// Synthetic data only: no environment files, remote database or provider calls.
//   node scripts/test-marketing-campaigns-database.mjs
import assert from 'node:assert/strict';

const { allMigrationsDatabase } = await import('./lib/all-migrations-database.mjs');
const db = await allMigrationsDatabase();

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DEFAULT = 'a1000000-0000-4000-8000-000000000001';
const U = { owner: uuid(1), manager: uuid(2), agency: uuid(3), writer: uuid(4), plain: uuid(7) };
const reset = () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`);
const json = (a) => (a && typeof a === 'object' ? JSON.stringify(a) : a);
const rpc = async (who, fn, ...args) => {
  await db.exec(`SELECT set_config('test.auth_uid','${U[who]}',false); SET ROLE authenticated`);
  try { return await scalar(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args.map(json)); } finally { await reset(); }
};
const asService = async (fn, ...args) => {
  await db.exec(`SET ROLE service_role`);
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
const replica = async (fn) => { await db.exec('SET session_replication_role = replica'); try { return await fn(); } finally { await db.exec('SET session_replication_role = origin'); } };

// ---------------------------------------------------------------- people, roles and records
for (const [who, id] of Object.entries(U)) {
  await q('insert into auth.users(id,email) values($1,$2)', [id, `${who}@example.test`]);
  await replica(() => q('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,(select id from profiles limit 1)) on conflict (id) do nothing', [id, who, `${who}@example.test`]));
}
await q('insert into app_system_owners(user_id) values($1) on conflict do nothing', [U.owner]);
const MKT = await scalar(`select id from app_workspaces where kind='marketing'`);
const role = (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [MKT, key]);
for (const [who, key] of [['manager', 'manager'], ['agency', 'external_agency'], ['writer', 'content_writer']]) {
  await rpc('owner', 'app_access_save', MKT, 'member_save', { user_id: U[who], role_ids: [await role(key)] });
}
const model = (name) => scalar('select id from models where name=$1', [name]);
const record = async (name, data, at = null) => {
  const mid = await model(name);
  return replica(() => scalar(`insert into records(model_id,data,created_at) values($1,$2,coalesce($3::timestamptz,now())) returning id`, [mid, JSON.stringify(data), at]));
};
const stamp = (recordId, campaignId, kind) => q(`insert into app_attribution_stamps(record_id,record_kind,as_of,first_touch,last_touch) values($1,$3,now(),$2,$2)
  on conflict (record_id) do update set first_touch=excluded.first_touch, last_touch=excluded.last_touch`, [recordId, JSON.stringify({ campaign_id: campaignId }), kind]);
const CONVERSATION = await record('clients', { client_name: 'Conversation holder' });
const ruleAct = async (who, action, id) => rpc(who, 'app_mkt_rules_act', action, { id, expected_version: await scalar('select version from app_marketing_rules where id=$1', [id]) });
const result = async (rule, metaId, name) => {
  const run = await scalar(`insert into app_marketing_rule_runs(rule_id,rule_version,status,window_from,window_to,checked) values($1,1,'completed',current_date-6,current_date,1) returning id`, [rule]);
  return q(`insert into app_marketing_rule_results(run_id,rule_id,meta_id,level,name,outcome,metrics,conditions,notified) values($1,$2,$3,'ad',$4,'matched','{"spend":100}','[]',true)`, [run, rule, metaId, name]);
};
const today = await scalar(`select (now() at time zone 'Asia/Riyadh')::date::text`);

// ---------------------------------------------------------------- checks
await check('new keys are in the catalog and follow the roles that did this work', async () => {
  const keys = ['campaigns.offline', 'campaigns.agent_request', 'campaigns.agent_approve', 'campaigns.actions_decide', 'campaigns.budget_plan', 'campaigns.spend_export', 'rules.act'];
  assert.equal(await scalar(`select count(*)::int from app_permission_catalog where key = any($1) and workspace_kind='marketing' and label_ar <> ''`, [keys]), keys.length);
  const held = async (r) => (await q('select permission_key from app_workspace_role_permissions where role_id=$1', [await role(r)])).map((x) => x.permission_key);
  const manager = await held('manager');
  for (const k of keys) {
    const before = { 'campaigns.offline': 'campaigns.manage', 'campaigns.agent_request': 'campaigns.manage', 'campaigns.actions_decide': 'campaigns.push',
      'campaigns.spend_export': 'ads.spend_view', 'rules.act': 'rules.manage' }[k];
    if (before && manager.includes(before)) assert.ok(manager.includes(k), `manager keeps ${k}`);
  }
  const agency = await held('external_agency');
  for (const k of ['campaigns.agent_approve', 'campaigns.budget_plan', 'campaigns.actions_decide', 'rules.act']) assert.ok(!agency.includes(k), `agency must not hold ${k}`);
});

let A; let B; let PA; let PAID; let OFF;
await check('campaigns are saved per client, and readers show only the clients a person sees', async () => {
  await q(`insert into app_mkt_client_settings(agency_clients_open) values (true)`);
  A = (await rpc('manager', 'app_mkt_client_save', { name_ar: 'عميل أ' })).id;
  B = (await rpc('manager', 'app_mkt_client_save', { name_ar: 'عميل ب' })).id;
  PA = await replica(async () => record('all_projects', { project_name: 'Project A', available_units: '20', available_price_range: '900,000 – 1,200,000', available_area_range: '200 – 260', city_name: 'الرياض' }));
  await rpc('manager', 'app_mkt_project_save', { project_id: PA, client_id: A });
  PAID = (await rpc('manager', 'app_mkt_campaign_save', { name: 'Spring paid', kind: 'paid', platforms: ['meta', 'google_ads'], mkt_client_id: A, project_id: PA, starts_on: today, status: 'active' })).id;
  OFF = (await rpc('manager', 'app_mkt_campaign_save', { name: 'Billboard', kind: 'offline', offline_medium: 'billboard', mkt_client_id: B, starts_on: today, status: 'active' })).id;
  await refused(() => rpc('manager', 'app_mkt_campaign_save', { name: 'x', kind: 'offline' }), /offline_medium/);
  await refused(() => rpc('manager', 'app_mkt_campaign_save', { name: 'x', platforms: ['myspace'] }), /platforms/);
  await refused(() => rpc('writer', 'app_mkt_campaign_save', { name: 'x', kind: 'paid' }), /access_denied/);
  const all = await rpc('manager', 'app_mkt_campaigns', {});
  assert.deepEqual(all.campaigns.map((c) => c.id).sort(), [PAID, OFF].sort());
  const onlyA = await rpc('manager', 'app_mkt_campaigns', { client: A });
  assert.deepEqual(onlyA.campaigns.map((c) => c.id), [PAID]);
  assert.deepEqual((await rpc('manager', 'app_mkt_campaigns', { platform: 'offline' })).campaigns.map((c) => c.id), [OFF]);
  // The agency is assigned to A only.
  await rpc('manager', 'app_mkt_client_staff_save', { client_id: A, user_id: U.agency });
  const agency = await rpc('agency', 'app_mkt_campaigns', {});
  assert.deepEqual(agency.campaigns.map((c) => c.id), [PAID]);
  await refused(() => rpc('agency', 'app_mkt_campaign', OFF), /campaign_not_found/);
  await refused(() => rpc('agency', 'app_mkt_campaigns', { client: B }), /mkt_client_denied/);
  await refused(() => rpc('plain', 'app_mkt_campaigns', {}), /access_denied/);
});

await check('spend that is not known is never shown as zero', async () => {
  const c = (await rpc('manager', 'app_mkt_campaign', PAID)).campaign;
  assert.equal(c.spend.status, 'none');
  assert.equal(c.spend.total, null);
  // An offline cost recorded by a person is known spend.
  await refused(() => rpc('writer', 'app_mkt_campaign_cost_save', { campaign_id: OFF, amount: 5000, kind: 'print' }), /access_denied/);
  await rpc('manager', 'app_mkt_campaign_cost_save', { campaign_id: OFF, amount: 12000, kind: 'media', day: today });
  const off = (await rpc('manager', 'app_mkt_campaign', OFF)).campaign;
  assert.equal(Number(off.spend.total), 12000);
  assert.equal(off.spend.status, 'known');
});

let LINK; let CODE;
await check('an offline campaign has its own link and code; scans count and requests are credited to it', async () => {
  await refused(() => rpc('writer', 'app_mkt_campaign_link_save', { campaign_id: OFF, label: 'Board', destination: 'website', target_url: 'https://example.test/p' }), /access_denied/);
  ({ id: LINK, code: CODE } = await rpc('manager', 'app_mkt_campaign_link_save', { campaign_id: OFF, label: 'King Fahd road board', placement: 'billboard', destination: 'website', target_url: 'https://example.test/project' }));
  assert.match(CODE, /^[0-9a-f]{8}$/);
  await refused(() => rpc('manager', 'app_mkt_campaign_link_hit', CODE), /permission denied/);
  const hit = await asService('app_mkt_campaign_link_hit', CODE);
  assert.equal(hit.found, true);
  assert.equal(hit.target_url, 'https://example.test/project');
  await asService('app_mkt_campaign_link_hit', CODE);
  assert.equal((await asService('app_mkt_campaign_link_hit', 'ffffffff')).found, false);
  const detail = await rpc('manager', 'app_mkt_campaign', OFF);
  assert.equal(detail.links[0].hits, 2);
  assert.equal(Number(detail.links[0].hits_in_period), 2);
  // A website request carrying the link's tag is an offline touch for the campaign.
  const t = await scalar(`select app_private.site_lead_touch(jsonb_populate_record(null::app_site_leads, jsonb_build_object('attribution', $1::jsonb)))`,
    [JSON.stringify({ utm_id: `wsl-${CODE}` })]);
  assert.equal(t.channel, 'offline');
  assert.equal(t.campaign_id, OFF);
  assert.equal(t.link_id, LINK);
});

await check('a WhatsApp message with the code credits the client once, even when the client is added later', async () => {
  // Only a connected company line.
  await refused(() => rpc('manager', 'app_mkt_campaign_link_save', { campaign_id: OFF, label: 'Stand', destination: 'whatsapp', whatsapp_phone: '966500000000' }), /link_invalid: whatsapp_phone/);
  await replica(() => q(`insert into app_whatsapp_connections(session_name,expected_phone,purpose,pairing_enabled,paired_phone,inbound_enabled) values('app_test_sales','+966500000000','sales',true,'+966500000000',true)`));
  const { code: waCode, id: waLink } = await rpc('manager', 'app_mkt_campaign_link_save', { campaign_id: OFF, label: 'Exhibition stand', placement: 'exhibition', destination: 'whatsapp', whatsapp_phone: '966500000000', whatsapp_text: 'مرحبا' });
  const msg = (id, phone) => q(`insert into chat_messages(id,chat_wid,flow,kind,body,from_phone,date,conversation_record_id,device_id) values($1,$2,'in','chat',$3,$4,now(),$5,'test')`,
    [id, `${phone}@c.us`, `أبغى أعرف عن المشروع (WSL-${waCode.toUpperCase()})`, phone, CONVERSATION]);
  await msg('m-1', '966511111111');
  assert.equal(await scalar(`select count(*)::int from app_mkt_campaign_link_arrivals where link_id=$1 and resolved_at is null`, [waLink]), 1);
  // The capture queue makes the client after the message: the arrival is credited when the client record appears.
  const client = await scalar(`insert into records(model_id,data) values((select id from models where name='clients'),$1) returning id`, [JSON.stringify({ client_name: 'Synthetic', phone_number: '0511111111' })]);
  assert.equal(await scalar(`select count(*)::int from app_mkt_campaign_link_arrivals where link_id=$1 and resolved_at is null`, [waLink]), 0);
  const att = await q(`select campaign_id, channel, touch_type from client_attributions where client_record_id=$1 and mkt_link_id=$2`, [client, waLink]);
  assert.deepEqual(att, [{ campaign_id: OFF, channel: 'offline', touch_type: 'first' }]);
  await msg('m-2', '966511111111');
  assert.equal(await scalar(`select count(*)::int from client_attributions where client_record_id=$1 and mkt_link_id=$2`, [client, waLink]), 1);
  // A message that is not a campaign code never fails.
  await q(`insert into chat_messages(id,chat_wid,flow,kind,body,from_phone,date,conversation_record_id,device_id) values('m-3','x@c.us','in','chat','WSL-00000000','966522222222',now(),$1,'test')`, [CONVERSATION]);
  const detail = await rpc('manager', 'app_mkt_campaign', OFF);
  assert.equal(detail.campaign.funnel.interested, 1);
});

let AGENT;
await check('the agent proposes from the project and the company\'s own results, never guessing', async () => {
  await refused(() => rpc('writer', 'app_mkt_campaign_propose', { project_id: PA, budget: 100000 }), /access_denied/);
  await refused(() => rpc('manager', 'app_mkt_campaign_propose', { project_id: PA, budget: 0 }), /budget/);
  AGENT = (await rpc('manager', 'app_mkt_campaign_propose', { project_id: PA, budget: 100000, goal_kind: 'sell_units', goal_count: 4, mkt_client_id: A })).campaign_id;
  const d = await rpc('manager', 'app_mkt_campaign', AGENT);
  assert.equal(d.campaign.origin, 'agent');
  assert.equal(d.campaign.mkt_client_id, A);
  assert.equal(d.proposal.status, 'proposed');
  const plan = d.proposal.plan;
  assert.equal(Number(plan.inventory.available_units), 20);
  assert.equal(plan.history.cost_per_visit, null, 'no history, no cost per visit');
  assert.ok(plan.tiers.every((t) => t.visits_low === null && t.sales_low === null), 'no invented expectations');
  assert.equal(plan.question, null);
  assert.ok(plan.messages.some((m) => m.angle === 'price'), 'messages come from the project\'s quotable facts');
  assert.equal(Number(plan.limits.max_total), 100000);
  // Proposing again supersedes the waiting one.
  await rpc('manager', 'app_mkt_campaign_propose', { campaign_id: AGENT, project_id: PA, budget: 120000, mkt_client_id: A });
  assert.equal(await scalar(`select count(*)::int from app_mkt_campaign_proposals where campaign_id=$1 and status='proposed'`, [AGENT]), 1);
  // An edit cannot split more than the budget, and the agent's ceiling is never above it.
  await refused(() => rpc('manager', 'app_mkt_campaign_proposal_edit', AGENT, { budget: 1000, platforms: [{ platform: 'meta', amount: 5000 }] }), /more than the budget/);
  await rpc('manager', 'app_mkt_campaign_proposal_edit', AGENT, { budget: 80000, platforms: [{ platform: 'meta', amount: 50000 }, { platform: 'google_ads', amount: 26000 }, { platform: 'reserve', amount: 4000 }], limits: { max_total: 999999, shift_pct: 20 } });
  const edited = (await rpc('manager', 'app_mkt_campaign', AGENT)).proposal.plan;
  assert.equal(Number(edited.limits.max_total), 80000);
});

// The client answers the waiting «spend» request in Plans and Home's approvals list (no path: a system owner decides).
const clientApproves = async (campaign) => {
  const req = await scalar(`select id from app_mkt_approval_requests where subject='spend' and subject_id=$1 and status='waiting'`, [campaign]);
  assert.ok(req, 'the client\'s spend approval is waiting in the list');
  await rpc('owner', 'app_mkt_approval_request_decide', req, 'approved', null);
};

await check('approving sets the budget and the agent\'s limits, and launching waits for a person', async () => {
  await refused(() => rpc('agency', 'app_mkt_campaign_proposal_decide', { campaign_id: AGENT, decision: 'approve' }), /access_denied/);
  // Nobody approves around the client: the client's approval in Plans and Home's list applies the proposal.
  await refused(() => rpc('manager', 'app_mkt_campaign_proposal_decide', { campaign_id: AGENT, decision: 'approve' }), /approval_path_open/);
  await clientApproves(AGENT);
  assert.equal(await scalar(`select status from app_mkt_campaign_proposals where campaign_id=$1 order by created_at desc limit 1`, [AGENT]), 'approved');
  const c = await q(`select budget_approved::int b, agent_state, (agent_limits->>'max_total')::int m, platforms from mos_campaigns where id=$1`, [AGENT]);
  assert.deepEqual(c[0], { b: 80000, agent_state: 'on', m: 80000, platforms: ['google_ads', 'meta'] });
  const launches = await q(`select platform, status, waiting_for from app_mkt_campaign_actions where campaign_id=$1 and kind='launch' order by platform`, [AGENT]);
  assert.deepEqual(launches, [{ platform: 'google_ads', status: 'waiting', waiting_for: 'launch_by_person' }, { platform: 'meta', status: 'waiting', waiting_for: 'launch_by_person' }]);
  // Nothing is due for the server: approving never spends.
  assert.equal((await asService('app_mkt_campaign_actions_due', 20)).length, 0);
  // The agent's ceiling stays the approved budget whatever is asked.
  const set = await rpc('manager', 'app_mkt_campaign_agent_set', { campaign_id: AGENT, limits: { max_total: 500000, shift_pct: 10 } });
  assert.equal(Number(set.limits.max_total), 80000);
  await refused(() => rpc('manager', 'app_mkt_campaign_agent_set', { campaign_id: AGENT, limits: { shift_pct: 90 } }), /limits/);
  // A person marks a launch done after making it at the platform; the campaign becomes active.
  const meta = await scalar(`select id from app_mkt_campaign_actions where campaign_id=$1 and kind='launch' and platform='meta'`, [AGENT]);
  await rpc('manager', 'app_mkt_campaign_action_decide', { id: meta, decision: 'done' });
  assert.equal(await scalar(`select status from mos_campaigns where id=$1`, [AGENT]), 'active');
});

await check('budget requests are decided by budget holders and raise the approved budget', async () => {
  await rpc('agency', 'app_mkt_campaign_budget_request', { campaign_id: AGENT, amount: 20000, reason: 'زيادة الزيارات' }).catch(() => null);
  const pending = await scalar(`select count(*)::int from app_mkt_campaign_budget_requests where campaign_id=$1 and status='pending'`, [AGENT]);
  if (pending === 0) await rpc('manager', 'app_mkt_campaign_budget_request', { campaign_id: AGENT, amount: 20000, reason: 'زيادة الزيارات' });
  await refused(() => rpc('manager', 'app_mkt_campaign_budget_request', { campaign_id: AGENT, amount: 1000 }), /budget_request_open/);
  const id = await scalar(`select id from app_mkt_campaign_budget_requests where campaign_id=$1 and status='pending'`, [AGENT]);
  await refused(() => rpc('agency', 'app_mkt_campaign_budget_decide', { id, decision: 'approve' }), /access_denied/);
  await refused(() => rpc('manager', 'app_mkt_campaign_budget_decide', { id, decision: 'approve' }), /approval_path_open/);
  await clientApproves(AGENT);
  assert.equal(await scalar(`select status from app_mkt_campaign_budget_requests where id=$1`, [id]), 'approved');
  assert.equal(await scalar(`select budget_approved::int from mos_campaigns where id=$1`, [AGENT]), 100000);
  assert.equal(await scalar(`select (agent_limits->>'max_total')::int from mos_campaigns where id=$1`, [AGENT]), 100000);
  const budget = await rpc('manager', 'app_mkt_budget', {});
  assert.equal(Number(budget.totals.approved), 100000);
  assert.ok(budget.campaigns.some((c) => c.id === AGENT));
  assert.deepEqual((await rpc('agency', 'app_mkt_budget', { client: A })).campaigns.map((c) => c.id).sort(), [PAID, AGENT].sort());
  await refused(() => rpc('agency', 'app_mkt_budget', { client: B }), /mkt_client_denied/);
});

await check('the funnel counts visits, bookings and sales credited to the campaign', async () => {
  const v1 = await record('visits', { client_id: 'x' });
  const v2 = await record('visits', { client_id: 'y' });
  const sold = await record('reservations', { reservation_status: 'sold', sold_at: new Date().toISOString(), total_price: '1000000' });
  for (const [r, k] of [[v1, 'visit'], [v2, 'visit'], [sold, 'reservation']]) await stamp(r, AGENT, k);
  const f = (await rpc('manager', 'app_mkt_campaign', AGENT)).campaign.funnel;
  assert.equal(f.visits, 2);
  assert.equal(f.bookings, 1);
  assert.equal(f.sales, 1);
  assert.equal(Number(f.value), 1000000);
});

let RULE;
await check('a rule that suggests or acts needs rules.act, and its matches become changes', async () => {
  const definition = { level: 'app_campaign', window_days: 7, cooldown_hours: 24, max_notices_per_day: 5, conditions: [{ metric: 'visits', op: '>=', value: 1 }], recipients: [U.manager],
    mode: 'suggest', action: { kind: 'raise_budget', amount: 15000 }, campaign_ids: [AGENT] };
  await refused(() => rpc('writer', 'app_mkt_rules_act', 'rule_save', { name: 'More budget', definition, mkt_client_id: A }), /access_denied/);
  await refused(() => rpc('manager', 'app_mkt_rules_act', 'rule_save', { name: 'Wrong client', definition: { ...definition, campaign_ids: [OFF] }, mkt_client_id: A }), /campaign_ids/);
  RULE = (await rpc('manager', 'app_mkt_rules_act', 'rule_save', { name: 'More budget', definition, mkt_client_id: A })).id;
  assert.equal(await scalar(`select mkt_client_id from app_marketing_rules where id=$1`, [RULE]), A);
  await ruleAct('manager', 'rule_enable', RULE);
  await ruleAct('manager', 'rule_check', RULE);
  const actions = await q(`select kind, status, mode from app_mkt_campaign_actions where rule_id=$1`, [RULE]);
  assert.deepEqual(actions, [{ kind: 'raise_budget', status: 'proposed', mode: 'suggest' }]);
  const view = await rpc('manager', 'app_mkt_rules_view', 'rule', { id: RULE });
  assert.equal(view.actions.length, 1);
  assert.equal(view.can_act, true);
  // Accepting a budget increase opens a budget request; it never raises the budget by itself.
  const act = await scalar(`select id from app_mkt_campaign_actions where rule_id=$1`, [RULE]);
  await refused(() => rpc('agency', 'app_mkt_campaign_action_decide', { id: act, decision: 'approve' }), /access_denied/);
  await rpc('manager', 'app_mkt_campaign_action_decide', { id: act, decision: 'approve' });
  assert.equal(await scalar(`select budget_approved::int from mos_campaigns where id=$1`, [AGENT]), 100000);
  assert.equal(await scalar(`select amount::int from app_mkt_campaign_budget_requests where campaign_id=$1 and status='pending'`, [AGENT]), 15000);
  // A second raise never rides on the waiting request: it is refused, as a person's request is.
  const act2 = (await q(`insert into app_mkt_campaign_actions (campaign_id, rule_id, kind, status, mode, target, reason_ar, reason_en, source)
     select campaign_id, rule_id, kind, 'proposed', mode, target, reason_ar, reason_en, source from app_mkt_campaign_actions where id=$1 returning id`, [act]))[0].id;
  await refused(() => rpc('manager', 'app_mkt_campaign_action_decide', { id: act2, decision: 'approve' }), /budget_request_open/);
  assert.equal(await scalar(`select status from app_mkt_campaign_actions where id=$1`, [act2]), 'proposed');
  await q(`delete from app_mkt_campaign_actions where id=$1`, [act2]);
  // The agency (no rules.act) cannot turn an alert rule into one that acts.
  await db.exec(`SELECT set_config('test.auth_uid','${U.agency}',false)`);
  await refused(() => q(`update app_marketing_rules set definition = jsonb_set(definition,'{mode}','"act"') where id=$1`, [RULE]), /rules\.act/);
  await reset();
  const list = await rpc('manager', 'app_mkt_rules_view', 'rules', { client: B });
  assert.ok(!list.rules.some((r) => r.id === RULE), 'another client\'s rules are not listed');
  assert.ok((await rpc('manager', 'app_mkt_rules_view', 'rules', { client: A })).rules.some((r) => r.id === RULE));
  await refused(() => rpc('agency', 'app_mkt_rules_view', 'rules', {}), /rules\.view/);
});

await check('an act-mode pause within an approved campaign is queued for the server, which checks the platform switches', async () => {
  await q(`insert into app_meta_objects(meta_id,level,name,campaign_meta_id) values('12345678','ad','Ad one','99999999'),('99999999','campaign','Meta campaign','99999999')`);
  const pauseRule = (await rpc('manager', 'app_mkt_rules_act', 'rule_save', { name: 'Pause costly ads', mkt_client_id: A,
    definition: { level: 'ad', window_days: 7, cooldown_hours: 24, max_notices_per_day: 5, conditions: [{ metric: 'spend', op: '>', value: 50 }], recipients: [U.manager], mode: 'act', action: { kind: 'pause' } } })).id;
  await ruleAct('manager', 'rule_enable', pauseRule);
  // Link the Meta campaign to the agent's campaign the way the app does (an execution with the platform id).
  await q(`insert into mos_campaign_executions(campaign_id,platform,platform_campaign_id) values($1,'meta','99999999')`, [AGENT]).catch(() => null);
  const linked = await scalar(`select '99999999' = any(app_private.meta_campaigns_of($1))`, [AGENT]);
  await result(pauseRule, '12345678', 'Ad one');
  const a = (await q(`select campaign_id, status, kind, target->>'meta_id' m from app_mkt_campaign_actions where rule_id=$1`, [pauseRule]))[0];
  assert.equal(a.kind, 'pause');
  assert.equal(a.m, '12345678');
  assert.ok(linked);
  {
    assert.equal(a.campaign_id, AGENT);
    assert.equal(a.status, 'approved', 'act within an approved campaign whose agent is on');
    const due = await asService('app_mkt_campaign_actions_due', 20);
    assert.ok(due.some((d) => d.kind === 'pause'));
    const id = due.find((d) => d.kind === 'pause').id;
    await asService('app_mkt_campaign_action_result', { id, status: 'waiting', waiting_for: 'platform_changes_off' });
    assert.equal(await scalar(`select waiting_for from app_mkt_campaign_actions where id=$1`, [id]), 'platform_changes_off');
  }
  await refused(() => rpc('manager', 'app_mkt_campaign_actions_due', 20), /permission denied/);
  await refused(() => rpc('manager', 'app_mkt_campaign_action_result', { id: uuid(9), status: 'done' }), /permission denied/);
});

await check('a stopped agent no longer acts on its own', async () => {
  await rpc('manager', 'app_mkt_campaign_agent_set', { campaign_id: AGENT, state: 'stopped' });
  const r = await scalar(`select id from app_marketing_rules where name='Pause costly ads'`);
  await q(`insert into app_mkt_campaign_actions(campaign_id,source,kind,reason_ar,reason_en,mode,status) values($1,'agent','note','x','x','log','done')`, [AGENT]);
  await q(`update app_mkt_campaign_actions set status='done' where rule_id=$1`, [r]);
  await result(r, '12345678', 'Ad one');
  const latest = await scalar(`select status from app_mkt_campaign_actions where rule_id=$1 order by created_at desc limit 1`, [r]);
  assert.equal(latest, 'proposed');
});

const REAL_LIST = [['app_mkt_approval_request_open', 'jsonb'], ['app_mkt_agent_note', 'jsonb'], ['app_mkt_approval_request_withdraw', 'uuid']];
await check('the client\'s spend approval in the shared list gates the budget, and its answer applies it', async () => {
  // Stand-ins for the Plans and Home section's functions (20261220400000), with its rules: a signed-in caller needs
  // campaigns.manage and never sends as the agent. The real ones step aside for this check and come back after it.
  await db.exec(REAL_LIST.map(([name, args]) => `ALTER FUNCTION public.${name}(${args}) RENAME TO ${name}_real;`).join(' '));
  await db.exec(`
    CREATE TABLE test_approvals(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), p jsonb);
    CREATE TABLE test_notes(p jsonb);
    CREATE FUNCTION public.app_mkt_approval_request_open(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
    DECLARE r jsonb;
    BEGIN
      IF auth.uid() IS NOT NULL THEN
        IF NOT app_private.has('marketing', 'campaigns.manage') THEN RAISE EXCEPTION 'access_denied: campaigns.manage'; END IF;
        IF coalesce((p->>'by_agent')::boolean, false) THEN RAISE EXCEPTION 'access_denied: Only the agent sends as the agent'; END IF;
      END IF;
      INSERT INTO test_approvals(p) VALUES (p) RETURNING jsonb_build_object('id', id, 'status', 'waiting') INTO r;
      RETURN r;
    END $$;
    CREATE FUNCTION public.app_mkt_agent_note(p jsonb) RETURNS jsonb LANGUAGE sql AS $$ INSERT INTO test_notes VALUES (p) RETURNING p $$;
    CREATE TABLE test_withdrawn(id uuid);
    CREATE FUNCTION public.app_mkt_approval_request_withdraw(p_id uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO test_withdrawn VALUES (p_id);
      PERFORM app_private.mkt_on_request_decided(p_id, 'spend', (SELECT (p->>'subject_id')::uuid FROM test_approvals WHERE id = p_id), 'withdrawn');
      RETURN jsonb_build_object('id', p_id);
    END $$;`);
  // The client's approver: a users row whose id is not the sign-in id, as in every real company.
  const APPROVER = uuid(20), APPROVER_LOGIN = uuid(21);
  await q('insert into auth.users(id,email) values($1,$2)', [APPROVER_LOGIN, 'approver@example.test']);
  await replica(() => q('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$4,true,(select id from profiles limit 1))', [APPROVER, 'approver', 'approver@example.test', APPROVER_LOGIN]));
  await rpc('owner', 'app_access_save', MKT, 'member_save', { user_id: APPROVER, role_ids: [await role('manager')] });
  const decided = async (req, camp, status) => {
    await db.exec(`SELECT set_config('test.auth_uid','${APPROVER_LOGIN}',false)`);
    try { await q(`select app_private.mkt_on_request_decided($1,'spend',$2,$3)`, [req, camp, status]); } finally { await reset(); }
  };
  const C = (await rpc('manager', 'app_mkt_campaign_save', { name: 'حملة بموافقة العميل', kind: 'paid', platforms: ['meta'], mkt_client_id: A })).id;
  const pending = async () => (await q(`select id, approval_request_id, approval_status from app_mkt_campaign_budget_requests where campaign_id=$1 and status='pending'`, [C]))[0];
  await rpc('manager', 'app_mkt_campaign_budget_request', { campaign_id: C, amount: 5000, reason: 'إطلاق' });
  let b = await pending();
  assert.equal(b.approval_status, 'waiting');
  const asked = (await q(`select p from test_approvals where id=$1`, [b.approval_request_id]))[0].p;
  assert.equal(asked.subject, 'spend'); assert.equal(asked.subject_id, C); assert.equal(Number(asked.amount), 5000);
  assert.equal(asked.by_agent, false, 'a person\'s request is the person\'s, never the agent\'s');
  // Nobody approves around the client.
  await refused(() => rpc('manager', 'app_mkt_campaign_budget_decide', { id: b.id, decision: 'approve' }), /approval_path_open/);
  // The client asks for changes: the request closes, so it can be asked again.
  await decided(b.approval_request_id, C, 'changes');
  assert.equal(await scalar(`select status from app_mkt_campaign_budget_requests where id=$1`, [b.id]), 'withdrawn');
  assert.equal(await scalar(`select budget_approved from mos_campaigns where id=$1`, [C]), null);
  // Asked again and approved: applied by the approver's users row.
  await rpc('manager', 'app_mkt_campaign_budget_request', { campaign_id: C, amount: 5000, reason: 'إطلاق بعد التعديل' });
  b = await pending();
  await decided(b.approval_request_id, C, 'approved');
  assert.equal(await scalar(`select budget_approved::int from mos_campaigns where id=$1`, [C]), 5000);
  assert.equal(await scalar(`select budget_approved_by from mos_campaigns where id=$1`, [C]), APPROVER);
  assert.equal(await scalar(`select decided_by from app_mkt_campaign_budget_requests where id=$1`, [b.id]), APPROVER);
  // Another subject is not ours.
  await q(`select app_private.mkt_on_request_decided($1,'content',$2,'approved')`, [b.approval_request_id, C]);
  // A refused increase closes the request without changing the approved budget.
  await rpc('manager', 'app_mkt_campaign_budget_request', { campaign_id: C, amount: 1000 });
  const b2 = await pending();
  await decided(b2.approval_request_id, C, 'rejected');
  assert.equal(await scalar(`select status from app_mkt_campaign_budget_requests where id=$1`, [b2.id]), 'refused');
  assert.equal(await scalar(`select budget_approved::int from mos_campaigns where id=$1`, [C]), 5000);
  // Withdrawing a request withdraws the client's waiting approval with it.
  await rpc('manager', 'app_mkt_campaign_budget_request', { campaign_id: C, amount: 400 });
  const bw = await pending();
  await rpc('manager', 'app_mkt_campaign_budget_withdraw', { id: bw.id });
  assert.equal(await scalar(`select count(*)::int from test_withdrawn where id=$1`, [bw.approval_request_id]), 1);
  assert.equal(await scalar(`select status from app_mkt_campaign_budget_requests where id=$1`, [bw.id]), 'withdrawn');
  // When the list refuses to open the client's approval, nothing can be approved until the request is withdrawn.
  await db.exec(`CREATE OR REPLACE FUNCTION public.app_mkt_approval_request_open(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'access_denied: refused'; END $$;`);
  await rpc('manager', 'app_mkt_campaign_budget_request', { campaign_id: C, amount: 700 });
  const b3 = await pending();
  assert.equal(b3.approval_status, 'unopened');
  await refused(() => rpc('manager', 'app_mkt_campaign_budget_decide', { id: b3.id, decision: 'approve' }), /approval_path_open/);
  const detail = await rpc('manager', 'app_mkt_campaign', C);
  const shown = detail.budget_requests.find((r) => r.id === b3.id);
  assert.equal(shown.path_done, false); assert.equal(shown.approval_status, 'unopened'); assert.equal(shown.can_withdraw, true);
  await refused(() => rpc('writer', 'app_mkt_campaign_budget_withdraw', { id: b3.id }), /access_denied|campaign_missing/);
  await rpc('manager', 'app_mkt_campaign_budget_withdraw', { id: b3.id });
  assert.equal(await scalar(`select status from app_mkt_campaign_budget_requests where id=$1`, [b3.id]), 'withdrawn');
  // While the agent's proposal waits for the client, no separate budget request replaces its approval.
  await q(`insert into app_mkt_campaign_proposals(campaign_id, plan) values($1, '{"budget": 3000}'::jsonb)`, [C]);
  await refused(() => rpc('manager', 'app_mkt_campaign_budget_request', { campaign_id: C, amount: 900 }), /proposal_open/);
  // The agent's suggestions reach Home's log.
  await q(`insert into app_mkt_campaign_actions(campaign_id,source,kind,reason_ar,reason_en,mode,status) values($1,'agent','pause','إيقاف إعلان مكلف','Pause a costly ad','suggest','proposed')`, [C]);
  const note = (await q(`select p from test_notes`)).map((r) => r.p).find((p) => p.subject_id === C && p.outcome === 'proposed' && p.subject === 'campaign' && /إيقاف/.test(JSON.stringify(p)));
  assert.ok(note && note.area === 'campaigns', 'the agent\'s suggestion is logged for Home');
  await db.exec(`DROP FUNCTION public.app_mkt_approval_request_open(jsonb); DROP FUNCTION public.app_mkt_agent_note(jsonb); DROP FUNCTION public.app_mkt_approval_request_withdraw(uuid); DROP TABLE test_approvals; DROP TABLE test_notes; DROP TABLE test_withdrawn;`);
  await db.exec(REAL_LIST.map(([name, args]) => `ALTER FUNCTION public.${name}_real(${args}) RENAME TO ${name};`).join(' '));
});

await check('with Plans and Home\'s own approvals list, a budget request waits for the client and its answer applies it', async () => {
  const C = (await rpc('manager', 'app_mkt_campaign_save', { name: 'حملة في قائمة الموافقات', kind: 'paid', platforms: ['meta'], mkt_client_id: A })).id;
  const pending = async () => (await q(`select id, approval_request_id, approval_status from app_mkt_campaign_budget_requests where campaign_id=$1 and status='pending'`, [C]))[0];
  const listed = async (id) => (await q(`select status, subject, subject_id, amount, by_agent from app_mkt_approval_requests where id=$1`, [id]))[0];
  await rpc('manager', 'app_mkt_campaign_budget_request', { campaign_id: C, amount: 2000, reason: 'إطلاق' });
  let b = await pending();
  assert.equal(b.approval_status, 'waiting');
  const r = await listed(b.approval_request_id);
  assert.equal(r.status, 'waiting'); assert.equal(r.subject, 'spend'); assert.equal(r.subject_id, C);
  assert.equal(Number(r.amount), 2000); assert.equal(r.by_agent, false);
  await refused(() => rpc('manager', 'app_mkt_campaign_budget_decide', { id: b.id, decision: 'approve' }), /approval_path_open/);
  // Approved in Home's list: the budget is applied in the same step.
  await rpc('owner', 'app_mkt_approval_request_decide', b.approval_request_id, 'approved', null);
  assert.equal(await scalar(`select budget_approved::int from mos_campaigns where id=$1`, [C]), 2000);
  assert.equal(await scalar(`select status from app_mkt_campaign_budget_requests where id=$1`, [b.id]), 'approved');
  // Withdrawn here: withdrawn in the list too.
  await rpc('manager', 'app_mkt_campaign_budget_request', { campaign_id: C, amount: 300 });
  b = await pending();
  await rpc('manager', 'app_mkt_campaign_budget_withdraw', { id: b.id });
  assert.equal((await listed(b.approval_request_id)).status, 'withdrawn');
  assert.equal(await scalar(`select status from app_mkt_campaign_budget_requests where id=$1`, [b.id]), 'withdrawn');
  // Withdrawn in the list: withdrawn here, so it can be asked again.
  await rpc('manager', 'app_mkt_campaign_budget_request', { campaign_id: C, amount: 500 });
  b = await pending();
  await rpc('manager', 'app_mkt_approval_request_withdraw', b.approval_request_id);
  assert.equal(await scalar(`select status from app_mkt_campaign_budget_requests where id=$1`, [b.id]), 'withdrawn');
  // Turned down in the list: refused here, and the approved budget stays.
  await rpc('manager', 'app_mkt_campaign_budget_request', { campaign_id: C, amount: 800 });
  b = await pending();
  await rpc('owner', 'app_mkt_approval_request_decide', b.approval_request_id, 'rejected', 'ليس الآن');
  assert.equal(await scalar(`select status from app_mkt_campaign_budget_requests where id=$1`, [b.id]), 'refused');
  assert.equal(await scalar(`select budget_approved::int from mos_campaigns where id=$1`, [C]), 2000);
});

await check('the proposal and the client\'s approval say the project\'s facts in words, never ids or raw ranges', async () => {
  // As a company keeps them: location as the ids of a city and a district, prices and areas as {min, max}.
  await db.exec(`CREATE TABLE IF NOT EXISTS public.cities(id uuid PRIMARY KEY, name_ar text, name_en text, display_name text);
    CREATE TABLE IF NOT EXISTS public.districts(id uuid PRIMARY KEY, name_ar text, name_en text, display_name text);`);
  const CITY = uuid(901), DISTRICT = uuid(902);
  await q(`insert into public.cities(id,name_ar,name_en) values($1,'الرياض','Riyadh') on conflict do nothing`, [CITY]);
  await q(`insert into public.districts(id,name_ar,name_en) values($1,'النرجس','Al Narjis') on conflict do nothing`, [DISTRICT]);
  const PW = await replica(() => record('all_projects', { project_name: 'نخيل', available_units: '8', location: { city: CITY, district: DISTRICT },
    available_price_range: { min: 1610000, max: 2615000 }, available_area_range: { min: 317, max: 480 }, unit_types: ['villa'] }));
  const id = (await rpc('manager', 'app_mkt_campaign_propose', { project_id: PW, budget: 60000, goal_kind: 'sell_units', goal_count: 3,
    starts_on: '2026-12-20', ends_on: '2026-12-31' })).campaign_id;
  const plan = (await rpc('manager', 'app_mkt_campaign', id)).proposal.plan;
  const line = (angle, lang) => plan.messages.find((m) => m.angle === angle)?.[`line_${lang}`];
  assert.equal(line('price', 'ar'), 'الأسعار من 1,610,000 إلى 2,615,000 ريال');
  assert.equal(line('price', 'en'), 'Prices from SAR 1,610,000 to 2,615,000');
  assert.equal(line('space', 'ar'), 'مساحات من 317 إلى 480 م²');
  assert.equal(line('space', 'en'), 'Homes from 317 to 480 m²');
  assert.equal(line('location', 'ar'), 'في النرجس، الرياض');
  assert.equal(line('location', 'en'), 'In Al Narjis, Riyadh');
  assert.equal(plan.audiences[0].ar, 'المهتمون بالسكن في الرياض');
  const said = JSON.stringify(plan.messages) + JSON.stringify(plan.audiences);
  assert.ok(!said.includes(CITY) && !said.includes(DISTRICT) && !said.includes('"min"'), said);
  // The figures are those of the builder before: the budget split and limits are unchanged.
  assert.equal(Number(plan.limits.max_total), 60000);
  // What the client is asked to approve reads as words too.
  const asked = (await q(`select summary, scope from app_mkt_approval_requests where subject='spend' and subject_id=$1 and status='waiting'`, [id]))[0];
  assert.match(asked.summary, /^ميزانية 60,000 ريال /);
  assert.ok(asked.scope.includes('من 20 ديسمبر 2026 إلى 31 ديسمبر 2026'), JSON.stringify(asked.scope));
  assert.ok(!JSON.stringify(asked.scope).includes('_'), JSON.stringify(asked.scope));
  // Amounts carry separators and days are named.
  assert.equal(await scalar(`select app_private.mkt_amount_words(1234567.5)`), '1,234,567.5');
  assert.deepEqual(await scalar(`select app_private.mkt_day_words('2027-01-03')`), { ar: '3 يناير 2027', en: '3 January 2027' });
});

await check('the client\'s approval carries English wording; a request without it still opens and shows the Arabic', async () => {
  // Campaigns' openers pass the English: the agent's proposal, and a person's budget request.
  const CITY = uuid(901), DISTRICT = uuid(902);
  const PE = await replica(() => record('all_projects', { project_name: 'English check', available_units: '4', location: { city: CITY, district: DISTRICT },
    available_price_range: { min: 900000, max: 1200000 }, unit_types: ['villa'] }));
  const id = (await rpc('manager', 'app_mkt_campaign_propose', { project_id: PE, budget: 40000, goal_kind: 'sell_units', goal_count: 2,
    starts_on: '2027-01-03', ends_on: '2027-01-31' })).campaign_id;
  const asked = (await q(`select title, title_en, summary_en, scope, scope_en from app_mkt_approval_requests where subject='spend' and subject_id=$1 and status='waiting'`, [id]))[0];
  assert.match(asked.title, /^حملة يقترحها الوكيل: /);
  assert.match(asked.title_en, /^Campaign proposed by the agent: /);
  assert.match(asked.summary_en, /^A budget of SAR 40,000 across the connected platforms/);
  assert.equal(asked.scope_en.length, asked.scope.length);
  assert.ok(asked.scope_en.includes('From 3 January 2027 to 31 January 2027'), JSON.stringify(asked.scope_en));
  assert.ok(asked.scope_en.every((x) => !/[\u0600-\u06FF]/.test(x) && !x.includes('_')), JSON.stringify(asked.scope_en));
  const C = (await rpc('manager', 'app_mkt_campaign_save', { name: 'Budget in English', kind: 'paid', platforms: ['meta'], mkt_client_id: A })).id;
  await rpc('manager', 'app_mkt_campaign_budget_request', { campaign_id: C, amount: 12500, reason: 'إطلاق' });
  const br = (await q(`select r.title_en, r.scope_en, r.reason, r.reason_en, r.summary_en from app_mkt_campaign_budget_requests b join app_mkt_approval_requests r on r.id = b.approval_request_id
     where b.campaign_id=$1 and b.status='pending'`, [C]))[0];
  assert.equal(br.title_en, 'Campaign budget: Budget in English');
  assert.deepEqual(br.scope_en, ['Approved budget of SAR 12,500']);
  // A long reason (the list keeps 300 characters of summary) still opens the request, and keeps the whole reason.
  const C3 = (await rpc('manager', 'app_mkt_campaign_save', { name: 'Long reason', kind: 'paid', platforms: ['meta'], mkt_client_id: A })).id;
  await rpc('manager', 'app_mkt_campaign_budget_request', { campaign_id: C3, amount: 900, reason: 'س'.repeat(420) });
  const longR = (await q(`select b.approval_status, char_length(r.summary) s, char_length(r.reason) w from app_mkt_campaign_budget_requests b
     join app_mkt_approval_requests r on r.id = b.approval_request_id where b.campaign_id=$1`, [C3]))[0];
  assert.equal(longR?.approval_status, 'waiting'); assert.equal(longR.s, 300); assert.equal(longR.w, 420);
  // Cut text ends with «…», never mid-word without a sign (20261225500000).
  assert.ok((await scalar(`select summary from app_mkt_approval_requests r join app_mkt_campaign_budget_requests b on b.approval_request_id = r.id where b.campaign_id=$1`, [C3])).endsWith('…'));
  assert.equal(await scalar(`select app_private.mkt_cut('  short  ', 10)`), 'short');
  assert.equal(await scalar(`select app_private.mkt_cut('abcdefghijk', 5)`), 'abcd…');
  assert.equal(await scalar(`select app_private.mkt_cut('   ', 5)`), null);
  // A person's reason is typed once: no English is kept, and the English screen shows it as typed.
  assert.equal(br.reason, 'إطلاق'); assert.equal(br.reason_en, null); assert.equal(br.summary_en, null);
  // The list itself: English is stored when given and read back; empty English is missing; none at all still opens.
  const C2 = (await rpc('manager', 'app_mkt_campaign_save', { name: 'طلب مباشر', kind: 'paid', platforms: ['meta'], mkt_client_id: A })).id;
  const opened = await rpc('manager', 'app_mkt_approval_request_open', { subject: 'spend', subject_id: C2, title: 'طلب', scope: ['سطر'],
    title_en: 'A request', summary_en: '   ', scope_en: ['A line'], excludes_en: ['Not this'], reason: 'لأن', reason_en: 'Because' });
  assert.equal(opened.title_en, 'A request'); assert.equal(opened.summary_en, null);
  assert.deepEqual(opened.scope_en, ['A line']); assert.deepEqual(opened.excludes_en, ['Not this']); assert.equal(opened.reason_en, 'Because');
  const read = (await rpc('owner', 'app_mkt_approvals_inbox', null)).waiting.find((r) => r.id === opened.id);
  assert.equal(read?.title_en, 'A request');
  const plain = await rpc('manager', 'app_mkt_approval_request_open', { subject: 'spend', subject_id: C2, title: 'طلب بلا إنجليزي' });
  assert.equal(plain.status, 'waiting'); assert.equal(plain.title_en, null); assert.deepEqual(plain.scope_en, []); assert.equal(plain.reason_en, null);
  // The campaigns list names the platform of a change waiting for a decision.
  await q(`insert into app_mkt_campaign_actions(campaign_id, source, kind, platform, reason_ar, reason_en, mode, status)
     values($1, 'agent', 'pause', 'meta', 'سبب', 'Reason', 'suggest', 'proposed')`, [C2]);
  const att = (await rpc('manager', 'app_mkt_campaigns', { mkt_client_id: A })).attention.find((x) => x.kind === 'action' && x.campaign_id === C2);
  assert.equal(att?.platform, 'meta');
  // The seven-argument opener stays for any caller of it.
  assert.ok(await scalar(`select to_regprocedure('app_private.mkt_spend_approval_open(uuid,text,text,jsonb,numeric,text,boolean)') is not null`));
  assert.equal(await scalar(`select has_function_privilege('authenticated', 'app_private.mkt_spend_approval_open(uuid,text,text,jsonb,numeric,text,boolean,jsonb)', 'execute')`), false);
});

await check('spend may be asked for with any key that opens a budget request or a proposal', async () => {
  const { readFileSync } = await import('node:fs');
  const file = readFileSync(new URL('../supabase/migrations/20261220950000_marketing_campaigns_spend_keys.sql', import.meta.url), 'utf8');
  // The chain ran it after Plans and Home (20261220400000): spend is widened, every other subject keeps its key.
  assert.match(await scalar(`select pg_get_functiondef('app_private.mkt_can_request(text)'::regprocedure)`), /campaigns\.budget_plan/);
  const can = async (who, subject) => {
    await db.exec(`SELECT set_config('test.auth_uid','${U[who]}',false)`);
    try { return await scalar(`select app_private.mkt_can_request($1)`, [subject]); } finally { await reset(); }
  };
  // The external agency asks for budgets (campaigns.budget_plan or offline) without campaigns.manage, if its role says so.
  const keys = await q(`select p.key from app_role_permissions rp join app_permission_catalog p on p.id = rp.permission_id
     where rp.role_id = $1 and p.key in ('campaigns.manage','campaigns.offline','campaigns.budget_plan','campaigns.agent_request')`, [await role('external_agency')]).catch(() => null);
  assert.equal(await can('manager', 'spend'), true);
  assert.equal(await can('plain', 'spend'), false);
  assert.equal(await can('plain', 'plan'), false);
  if (keys) assert.equal(await can('agency', 'spend'), keys.length > 0);
  assert.equal(await scalar(`select has_function_privilege('authenticated', 'app_private.mkt_can_request(text)', 'execute')`), false);
  // Run again it changes nothing; without Plans and Home's function it stops instead of skipping.
  await db.exec(file);
  assert.equal(await can('manager', 'spend'), true);
  await db.exec(`ALTER FUNCTION app_private.mkt_can_request(text) RENAME TO mkt_can_request_aside`);
  try {
    await refused(() => db.exec(file), /mkt_can_request is missing/);
    await db.exec('ROLLBACK').catch(() => {});
    assert.equal(await scalar(`select to_regprocedure('app_private.mkt_can_request(text)') is null`), true);
  } finally {
    await db.exec(`ALTER FUNCTION app_private.mkt_can_request_aside(text) RENAME TO mkt_can_request`);
  }
});

console.log(`${passed} marketing campaign checks passed`);

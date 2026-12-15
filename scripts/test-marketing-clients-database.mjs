// Local PGlite checks for 20261217700000_marketing_clients.sql (docs/marketing/clients.md): Marketing clients and
// identities keep each client's work apart, and nobody's access changes. On every migration of the repository.
// Synthetic data only: no environment files, remote database or provider calls.
//   node scripts/test-marketing-clients-database.mjs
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
await check('nothing changes for a developer: one default client, existing work belongs to it, no picker', async () => {
  assert.equal(await scalar('select count(*)::int from app_mkt_clients'), 1);
  const old = await content(DEFAULT);
  const row = (await q('select mkt_client_id, mkt_identity_id from mos_content where id=$1', [old]))[0];
  assert.deepEqual(row, { mkt_client_id: DEFAULT, mkt_identity_id: BRAND });
  const me = await rpc('manager', 'app_mkt_clients_me');
  assert.equal(me.has_agency_clients, false);
  assert.equal(me.clients.length, 1);
  assert.equal(me.clients[0].is_default, true);
  await q('delete from mos_content where id=$1', [old]);
});

await check('access is seeded so nobody loses or gains anything', async () => {
  const held = async (key) => (await q(`select r.key, p.scope from app_workspace_role_permissions p join app_workspace_roles r on r.id=p.role_id
    where r.workspace_id=$1 and p.permission_key=$2 order by r.key`, [MKT, key])).map((r) => `${r.key}:${r.scope}`);
  const view = await held('mkt_clients.view');
  assert.ok(view.includes('manager:all') && view.includes('content_writer:all') && view.includes('designer:all'));
  assert.ok(!view.some((v) => v.startsWith('member:')), 'the default role reaches everyone, so it is not widened');
  assert.ok(view.includes('external_agency:own'));
  const agencyKeys = (await q(`select p.permission_key from app_workspace_role_permissions p where p.role_id=$1`, [await role('external_agency')])).map((r) => r.permission_key);
  for (const forbidden of ['publishing.publish', 'publishing.schedule', 'campaigns.activate', 'campaigns.budget', 'campaigns.push', 'content.override',
    'studio.approve', 'designer.approve', 'marketing.connections_manage', 'mkt_clients.manage', 'mkt_clients.staff', 'mkt_clients.approvals']) {
    assert.ok(!agencyKeys.includes(forbidden), `external agency must not hold ${forbidden}`);
  }
  assert.ok((await held('mkt_clients.manage')).includes('manager:all'));
});

let A; let B; let AGENCY_ID;
await check('a client is added in one step with its main identity, and the picker appears', async () => {
  await refused(() => rpc('writer', 'app_mkt_client_save', { name_ar: 'عميل' }), /access_denied/);
  // Closed until the company's older Marketing readers filter by client (fleet operations open it).
  await refused(() => rpc('manager', 'app_mkt_client_save', { name_ar: 'عميل' }), /mkt_clients_closed/);
  assert.equal((await rpc('manager', 'app_mkt_clients_me')).agency_clients_open, false);
  await q(`insert into app_mkt_client_settings(agency_clients_open) values (true)`);
  A = (await rpc('manager', 'app_mkt_client_save', { name_ar: 'عميل أ', name_en: 'Client A' })).id;
  B = (await rpc('manager', 'app_mkt_client_save', { name_ar: 'عميل ب' })).id;
  const file = await rpc('manager', 'app_mkt_client_file', A);
  assert.equal(file.identities.length, 1);
  assert.equal(file.identities[0].is_main, true);
  assert.equal(file.identities[0].name_ar, 'عميل أ');
  assert.equal((await rpc('manager', 'app_mkt_clients_me')).has_agency_clients, true);
  await refused(() => rpc('manager', 'app_mkt_client_save', { id: DEFAULT, status: 'archived' }), /mkt_client_default/);
  AGENCY_ID = (await rpc('manager', 'app_mkt_identity_save', { client_id: DEFAULT, name_ar: 'هوية الوكالة الثانية' })).id;
});

await check('a person without the key sees the company itself only', async () => {
  await content(A);
  const ids = (await rpc('plain', 'app_mkt_clients_me')).clients.map((c) => c.id);
  assert.deepEqual(ids, [DEFAULT]);
  assert.equal((await asApi('plain', 'select count(*)::int n from app_mkt_clients'))[0].n, 1);
});

await check('own scope: the outside agency sees and writes only its assigned clients', async () => {
  await rpc('manager', 'app_mkt_client_staff_save', { client_id: A, user_id: U.agency, duty: 'التصميم' });
  assert.deepEqual((await rpc('agency', 'app_mkt_clients_me')).clients.map((c) => c.id), [A]);
  await content(B);
  const seen = await asApi('agency', 'select distinct mkt_client_id from mos_content');
  assert.ok(seen.every((r) => r.mkt_client_id === A), 'no content of another client is readable');
  await refused(() => rpc('agency', 'app_mkt_client_file', B), /mkt_client_denied/);
  await refused(() => asApi('agency', `insert into mos_content(title,content_type_id,mkt_client_id) values('x',$1,$2)`, [TYPE, B]), /row-level security|mkt_client_denied/);
  // Inside a SECURITY DEFINER function row security is off; the write guard still refuses.
  await refused(() => asDefiner('agency', `insert into mos_content(title,content_type_id,mkt_client_id) values('x',$1,$2)`, [TYPE, B]), /mkt_client_denied/);
  await refused(() => asDefiner('agency', `update mos_content set title='changed' where mkt_client_id=$1`, [B]), /mkt_client_denied/);
  await refused(() => asDefiner('agency', `delete from mos_content where mkt_client_id=$1`, [B]), /mkt_client_denied/);
  const mine = await asDefiner('agency', `insert into mos_content(title,content_type_id,mkt_client_id) values('mine',$1,$2) returning mkt_identity_id`, [TYPE, A]);
  assert.notEqual(mine[0].mkt_identity_id, BRAND, 'a row given only a client takes that client\'s main identity');
  assert.ok(await scalar('select is_main from app_mkt_identities where id=$1', [mine[0].mkt_identity_id]));
  // Not assigned to the company itself either: the default role did not widen the External agency role.
  assert.equal((await asApi('agency', 'select count(*)::int n from mos_content where mkt_client_id=$1', [DEFAULT]))[0].n, 0);
});

await check('team scope: a team lead sees clients assigned to anyone in the team', async () => {
  assert.deepEqual((await rpc('lead', 'app_mkt_clients_me')).clients.map((c) => c.id), []);
  await rpc('manager', 'app_mkt_client_staff_save', { client_id: B, user_id: U.teammate });
  assert.deepEqual((await rpc('lead', 'app_mkt_clients_me')).clients.map((c) => c.id), [B]);
  await rpc('manager', 'app_mkt_client_staff_save', { client_id: B, user_id: U.teammate, remove: true });
  assert.deepEqual((await rpc('lead', 'app_mkt_clients_me')).clients.map((c) => c.id), []);
});

let PA;
await check('nothing from one client is used for another', async () => {
  PA = await project(901);
  await rpc('manager', 'app_mkt_project_save', { project_id: PA, client_id: A });
  const campB = await campaign(B);
  await refused(() => content(A, { campaign: campB }), /mkt_client_mixed: campaign_id/, 'content on another client\'s campaign');
  await refused(() => content(B, { project: PA }), /mkt_client_mixed: project_id/, 'content on another client\'s project');
  await refused(() => campaign(B, PA), /mkt_client_mixed: project_id/, 'campaign on another client\'s project');
  await refused(() => q(`insert into mos_content(title,content_type_id,mkt_client_id,project_ids) values('x',$1,$2,$3)`, [TYPE, B, JSON.stringify([PA])]), /mkt_client_mixed: project_ids/);
  const conn = await scalar(`insert into app_social_connections(platform,account_kind,external_id,display_name,mode,mkt_client_id) values('snapchat','profile','ext-1','Profile','client_owned',$1) returning id`, [A]);
  await refused(() => q(`insert into app_ad_platform_accounts(platform,external_id,name,connection_id,mkt_client_id) values('snapchat','act_1','Ads',$1,$2)`, [conn, B]), /mkt_client_mixed: connection_id/);
  const styleA = await scalar(`insert into mos_design_profiles(name_ar,name_en,mkt_client_id) values('أسلوب','Style',$1) returning id`, [A]);
  const PB = await project(902);
  await rpc('manager', 'app_mkt_project_save', { project_id: PB, client_id: B });
  await refused(() => q(`insert into mos_designs(profile_id,profile_version,project_id,mkt_client_id) values($1,1,$2,$3)`, [styleA, PB, B]), /mkt_client_mixed: profile_id/, 'a style learned for one client drawing for another');
  const identityOfA = await scalar('select id from app_mkt_identities where client_id=$1 and is_main', [A]);
  await refused(() => q(`insert into mos_content(title,content_type_id,mkt_client_id,mkt_identity_id) values('x',$1,$2,$3)`,
    [TYPE, B, identityOfA]), /mos_content_mkt_identity|foreign key/, 'an identity of another client');
});

await check('a post goes out only on its own identity\'s account, or the agency\'s when the project publishes as the agency', async () => {
  const idA = await scalar('select id from app_mkt_identities where client_id=$1 and is_main', [A]);
  const post = await content(A, { project: PA });
  const accA = await account(A, idA);
  const accB = await account(B, await scalar('select id from app_mkt_identities where client_id=$1 and is_main', [B]));
  const accAgency = await account(DEFAULT, AGENCY_ID);
  const publish = (acc) => q(`insert into mos_publications(content_id,platform,account_id) values($1,'instagram',$2)`, [post, acc]);
  await publish(accA);
  await refused(() => publish(accB), /mkt_account_mixed/);
  await refused(() => publish(accAgency), /mkt_account_mixed/, 'developer-only project');
  await rpc('manager', 'app_mkt_project_save', { project_id: PA, publish_as: 'both', agency_identity_id: AGENCY_ID });
  await publish(accAgency);
  const accBrand = await account(DEFAULT, BRAND);
  await refused(() => publish(accBrand), /mkt_account_mixed/, 'only the agency identity the project chose');
  await refused(() => rpc('manager', 'app_mkt_project_save', { project_id: PA, publish_as: 'agency', agency_identity_id: idA }), /mkt_identity_other_client/);
  // Publishing as the agency only: the developer's own account is no longer one the post may use.
  await rpc('manager', 'app_mkt_project_save', { project_id: PA, publish_as: 'agency', agency_identity_id: AGENCY_ID });
  await refused(() => publish(accA), /mkt_account_mixed/, 'agency-only project on the developer account');
  // With no account named, the older default fills one the post may use, never another client's.
  const filled = await scalar(`insert into mos_publications(content_id,platform) values($1,'instagram') returning account_id`, [await content(A, { project: PA })]);
  assert.equal(filled, accAgency);
  await rpc('manager', 'app_mkt_project_save', { project_id: PA, publish_as: 'developer' });
  const filledB = await scalar(`insert into mos_publications(content_id,platform) values($1,'instagram') returning account_id`, [await content(B)]);
  assert.equal(filledB, accB);
  // New work for the project takes its client and its developer identity.
  const plain = await scalar(`insert into mos_content(title,content_type_id,project_id) values('x',$1,$2) returning mkt_client_id`, [TYPE, PA]);
  assert.equal(plain, A);
});

await check('a client\'s work is written only in that client\'s styles', async () => {
  const styleB = await scalar(`insert into mos_writing_profiles(name_ar,name_en,mkt_client_id) values('أسلوب','Style',$1) returning id`, [B]);
  await refused(() => q(`insert into mos_writing_cards(brief,mkt_client_id) values($1,$2)`, [JSON.stringify({ writing_profile_id: styleB }), A]),
    /mkt_client_mixed: brief.writing_profile_id/);
  await refused(() => q(`insert into mos_writing_settings(id,default_profile_id) values (true,$1) on conflict (id) do update set default_profile_id=excluded.default_profile_id`, [styleB]),
    /mkt_client_mixed/, 'the company default must be the company\'s own');
  await refused(() => rpc('manager', 'app_mkt_client_save', { id: A, writing_profile_id: styleB }), /mkt_client_mixed/);
  await rpc('manager', 'app_mkt_client_save', { id: B, writing_profile_id: styleB });
  assert.equal(await scalar(`select app_private.mkt_client_style($1,'writing')`, [B]), styleB);
  assert.equal(await scalar(`select app_private.mkt_client_style($1,'writing')`, [A]), null);
  await refused(() => rpc('manager', 'app_mkt_owner_move', { kind: 'writing_profile', id: styleB, client_id: A }), /mkt_move_in_use/);
});

await check('a record keeps its client; accounts and styles move only from the client file', async () => {
  const acc = await account(B, await scalar('select id from app_mkt_identities where client_id=$1 and is_main', [B]));
  await refused(() => asDefiner('manager', 'update mos_platform_accounts set mkt_client_id=$1 where id=$2', [A, acc]), /mkt_client_fixed/);
  await refused(() => rpc('writer', 'app_mkt_owner_move', { kind: 'platform_account', id: acc, client_id: A }), /access_denied/);
  const moved = await rpc('manager', 'app_mkt_owner_move', { kind: 'platform_account', id: acc, client_id: A });
  assert.equal(moved.client_id, A);
  assert.equal(await scalar('select mkt_identity_id from mos_platform_accounts where id=$1', [acc]), await scalar('select id from app_mkt_identities where client_id=$1 and is_main', [A]));
  const used = await scalar(`select p.account_id from mos_publications p join mos_platform_accounts a on a.id = p.account_id where a.mkt_client_id = $1 limit 1`, [A]);
  await refused(() => rpc('manager', 'app_mkt_owner_move', { kind: 'platform_account', id: used, client_id: B }), /mkt_move_in_use/);
  await refused(() => rpc('manager', 'app_mkt_project_save', { project_id: PA, client_id: B }), /mkt_project_has_work/);
  // A project named only in a campaign's list of projects counts as work too.
  const PX = await project(903);
  await q(`insert into mos_campaigns(name,project_ids) values('Synthetic campaign',$1)`, [JSON.stringify([PX])]);
  await refused(() => rpc('manager', 'app_mkt_project_save', { project_id: PX, client_id: B }), /mkt_project_has_work/);
  await refused(() => rpc('agency', 'app_mkt_owner_move', { kind: 'platform_account', id: acc, client_id: B }), /access_denied/);
});

await check('each client has its own approval path, answered in order', async () => {
  const manager = await role('manager');
  await refused(() => rpc('agency', 'app_mkt_approval_path_save', A, 'content', [{ who: 'client' }]), /access_denied/);
  await refused(() => rpc('manager', 'app_mkt_approval_path_save', A, 'invoice', [{ who: 'client' }]), /mkt_approval_subject/);
  // Nobody assigned to B may record its answer, and the team lead cannot see A: steps nobody could answer are refused.
  await rpc('manager', 'app_mkt_client_staff_save', { client_id: B, user_id: U.manager, remove: true });
  await refused(() => rpc('manager', 'app_mkt_approval_path_save', B, 'content', [{ who: 'client' }]), /mkt_approval_unreachable/);
  await refused(() => rpc('manager', 'app_mkt_approval_path_save', A, 'content', [{ who: 'person', user_id: U.lead }]), /mkt_approval_unreachable/);
  await rpc('manager', 'app_mkt_approval_path_save', A, 'content', [{ who: 'role', role_id: manager }, { who: 'client', label: 'مدير التسويق لدى العميل' }]);
  await refused(() => rpc('manager', 'app_mkt_approval_path_save', A, 'content', [{ who: 'role', role_id: uuid(9999) }]), /mkt_approval_steps|mkt_approval_unreachable/);
  const post = await content(A);
  const other = await content(B);
  assert.equal((await rpc('manager', 'app_mkt_approval_state', 'content', other)).done, true, 'B has no path: nothing extra is asked');
  let st = await rpc('agency', 'app_mkt_approval_state', 'content', post);
  assert.equal(st.next_step, 1);
  assert.equal(st.can_decide, false);
  await refused(() => rpc('agency', 'app_mkt_approval_decide', 'content', post, 'approved', null), /mkt_approval_not_yours/);
  await rpc('manager', 'app_mkt_approval_decide', 'content', post, 'approved', null);
  st = await rpc('agency', 'app_mkt_approval_state', 'content', post);
  assert.equal(st.next_step, 2);
  // The outside agency is assigned to A but never records the client's own answer.
  assert.equal(st.can_decide, false, 'the External agency role does not answer for the client');
  await refused(() => rpc('agency', 'app_mkt_approval_decide', 'content', post, 'approved', null), /mkt_approval_not_yours/);
  // The manager added A, so is assigned to it, and holds the client-answer key.
  await refused(() => rpc('manager', 'app_mkt_approval_decide', 'content', post, 'changes', ''), /mkt_approval_note/);
  st = await rpc('manager', 'app_mkt_approval_decide', 'content', post, 'changes', 'غيّروا الصورة');
  assert.equal(st.round, 2);
  assert.equal(st.next_step, 1);
  await rpc('manager', 'app_mkt_approval_decide', 'content', post, 'approved', null);
  // The path changes mid-round: the answer given to the old first step does not count for the new one.
  // Another role that approves Marketing work, made the way the owner would in Roles.
  const designer = await scalar(`insert into app_workspace_roles(workspace_id,key,name_en,name_ar,sort) values($1,'art_director','Art director','مدير فني',60) returning id`, [MKT]);
  await q(`insert into app_workspace_role_permissions(role_id,permission_key,scope) values ($1,'mkt_clients.view','all'),($1,'designer.approve','all')`, [designer]);
  await refused(() => rpc('manager', 'app_mkt_approval_path_save', A, 'content', [{ who: 'role', role_id: TEAM_ROLE }]), /mkt_approval_steps/, 'a role that approves nothing');
  await rpc('manager', 'app_mkt_approval_path_save', A, 'content', [{ who: 'role', role_id: designer }, { who: 'client' }]);
  st = await rpc('manager', 'app_mkt_approval_state', 'content', post);
  assert.equal(st.next_step, 1);
  // The new step can be answered (as a system owner here): the work never sticks on the old answer.
  st = await rpc('owner', 'app_mkt_approval_decide', 'content', post, 'approved', null);
  assert.equal(st.next_step, 2);
  await q(`delete from app_mkt_approvals where subject_id=$1 and step->>'role_id'=$2`, [post, designer]);
  const agencyRole = await role('external_agency');
  await refused(() => rpc('manager', 'app_mkt_approval_path_save', A, 'content', [{ who: 'role', role_id: agencyRole }]), /mkt_approval_steps/);
  await rpc('manager', 'app_mkt_approval_path_save', A, 'content', [{ who: 'role', role_id: manager }, { who: 'client' }]);
  st = await rpc('manager', 'app_mkt_approval_state', 'content', post);
  assert.equal(st.next_step, 2, 'the same step again keeps its answer');
  st = await rpc('manager', 'app_mkt_approval_decide', 'content', post, 'approved', null);
  assert.equal(st.done, true);
  await refused(() => rpc('lead', 'app_mkt_approval_state', 'content', post), /mkt_client_denied/);
});

await check('the company\'s identity stays its brand', async () => {
  await refused(() => rpc('manager', 'app_mkt_identity_save', { id: BRAND, name_ar: 'اسم' }), /mkt_identity_brand/);
  await refused(() => rpc('manager', 'app_mkt_identity_save', { id: AGENCY_ID, is_main: true }), /mkt_identity_brand/);
  const idA = await scalar('select id from app_mkt_identities where client_id=$1 and is_main', [A]);
  await refused(() => rpc('manager', 'app_mkt_identity_save', { id: idA, archived: true }), /mkt_identity_main/);
  const second = (await rpc('manager', 'app_mkt_identity_save', { client_id: A, name_ar: 'هوية مشروع', kind: 'project', is_main: true })).id;
  assert.equal(await scalar('select count(*)::int from app_mkt_identities where client_id=$1 and is_main', [A]), 1);
  assert.equal(await scalar('select is_main from app_mkt_identities where id=$1', [second]), true);
});

console.log(`${passed} marketing client checks passed`);

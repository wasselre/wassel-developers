// Local PGlite checks for 20261220500000_marketing_content.sql, 20261221900000_marketing_content_reopen_order.sql, 20261226500000_marketing_content_return_notice.sql and 20261227300000_marketing_content_return_notice_count.sql (docs/marketing/content.md): the Content section's
// packages, outdated-materials warnings, picture versions and client styles, every reader filtered by client, and
// nobody's access changed. On every migration of the repository. Synthetic data only: no environment files, remote
// database or provider calls.
//   node scripts/test-marketing-content-database.mjs
import assert from 'node:assert/strict';

const { allMigrationsDatabase } = await import('./lib/all-migrations-database.mjs');
const db = await allMigrationsDatabase();

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DEFAULT = 'a1000000-0000-4000-8000-000000000001';
const U = { owner: uuid(1), manager: uuid(2), agency: uuid(3), writer: uuid(4), seller: uuid(5), plain: uuid(7) };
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

// ---------------------------------------------------------------- people, roles, clients, projects
for (const [who, id] of Object.entries(U)) {
  await q('insert into auth.users(id,email) values($1,$2)', [id, `${who}@example.test`]);
  await db.exec('SET session_replication_role = replica');
  await q('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,(select id from profiles limit 1)) on conflict (id) do nothing', [id, who, `${who}@example.test`]);
  await db.exec('SET session_replication_role = origin');
}
await q('insert into app_system_owners(user_id) values($1) on conflict do nothing', [U.owner]);
const MKT = await scalar(`select id from app_workspaces where kind='marketing'`);
const role = (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [MKT, key]);
for (const [who, keys] of [['manager', ['manager']], ['agency', ['external_agency']], ['writer', ['content_writer']]]) {
  await rpc('owner', 'app_access_save', MKT, 'member_save', { user_id: U[who], role_ids: await Promise.all(keys.map(role)) });
}
await q(`insert into app_mkt_client_settings(agency_clients_open) values (true)`);
const A = (await rpc('manager', 'app_mkt_client_save', { name_ar: 'عميل أ', name_en: 'Client A' })).id;
const B = (await rpc('manager', 'app_mkt_client_save', { name_ar: 'عميل ب' })).id;
await rpc('manager', 'app_mkt_client_staff_save', { client_id: A, user_id: U.agency });

const TYPE = await scalar(`select id from mos_content_types where key='post'`);
const PROJECTS = await scalar(`select id from models where name='all_projects'`);
const UNITS = await scalar(`select id from models where name='units'`);
const raw = async (sql, args) => {
  await db.exec('SET session_replication_role = replica');
  try { return await scalar(sql, args); } finally { await db.exec('SET session_replication_role = origin'); }
};
const project = (n) => raw(`insert into records(id,model_id,data) values($1,$2,$3) returning id`, [uuid(n), PROJECTS, JSON.stringify({ project_name: `Project ${n}` })]);
const unit = (n, projectId, type, price) => raw(`insert into records(id,model_id,data) values($1,$2,$3) returning id`,
  [uuid(n), UNITS, JSON.stringify({ project_id: projectId, unit_type: type, unit_status: 'available', total_price: price, unit_number: `U${n}` })]);
// Units change here without Inventory's own actions and map triggers (they need PostGIS, stubbed in this database):
// only the triggers under test stay on records.
for (const { tgname } of await q(`select tgname from pg_trigger where tgrelid='public.records'::regclass and not tgisinternal
    and tgname not in ('zz_unit_price_changed','zz_mkt_flag_sold_out')`)) {
  await db.exec(`alter table public.records disable trigger "${tgname}"`);
}
const PA = await project(901); const PB = await project(902);
await rpc('manager', 'app_mkt_project_save', { project_id: PA, client_id: A });
await rpc('manager', 'app_mkt_project_save', { project_id: PB, client_id: B });

const approvedCard = (projectId) => scalar(`insert into mos_writing_cards(project_id,step,brief,approved_at) values($1,'approved','{"focus":"Garden villas"}',now()) returning id`, [projectId]);
const approvedPost = (projectId) => scalar(`insert into mos_content(title,content_type_id,project_id,data) values('Launch post',$1,$2,'{"app_approval":{"round":1}}') returning id`, [TYPE, projectId]);

// ---------------------------------------------------------------- checks
await check('access is seeded from the keys that did the work, so nobody loses or gains anything', async () => {
  const held = async (key) => (await q(`select r.key from app_workspace_role_permissions p join app_workspace_roles r on r.id=p.role_id
    where r.workspace_id=$1 and p.permission_key=$2 order by r.key`, [MKT, key])).map((r) => r.key);
  for (const [added, from] of [['content.package_make', 'studio.make'], ['content.packages_view', 'content.view'], ['content.outdated_view', 'content.view'],
    ['assets.usage_view', 'assets.library'], ['assets.edit_image', 'assets.add'], ['content.styles_default', 'studio.brand']]) {
    const source = await held(from);
    const now = await held(added);
    for (const r of source) assert.ok(now.includes(r), `${r} held ${from}, so it holds ${added}`);
  }
  for (const key of ['content.packages_view', 'content.package_make', 'content.outdated_view', 'content.outdated_update', 'assets.usage_view',
    'assets.edit_image', 'content.styles_view', 'content.styles_default']) {
    const row = (await q('select label_ar, label_en, workspace_kind from app_permission_catalog where key=$1', [key]))[0];
    assert.ok(row?.label_ar && row?.label_en && row.workspace_kind === 'marketing', `${key} is in the catalog with both labels`);
  }
});

let CARD_A; let POST_A; let CARD_B; let U1; let U3;
await check('a unit price change flags every approved material of its project, under that material\'s client', async () => {
  CARD_A = await approvedCard(PA); POST_A = await approvedPost(PA); CARD_B = await approvedCard(PB);
  const draft = await scalar(`insert into mos_writing_cards(project_id) values($1) returning id`, [PA]);
  U1 = await unit(1001, PA, 'villa', 1500000);
  await unit(1002, PA, 'villa', 1600000);
  await q(`update records set data = data || '{"total_price": 1450000}' where id=$1`, [U1]);
  const flags = await q(`select material_kind, material_id, mkt_client_id, reason, state from app_mkt_material_flags order by material_kind`);
  assert.deepEqual(flags.map((f) => f.material_kind).sort(), ['post', 'words']);
  assert.ok(flags.every((f) => f.mkt_client_id === A && f.reason === 'price_changed' && f.state === 'open'));
  assert.ok(!flags.some((f) => f.material_id === draft), 'a draft is not outdated');
  assert.ok(!flags.some((f) => f.material_id === CARD_B), 'another project is untouched');
  // A second change adds to the same flag, newest first.
  await q(`update records set data = data || '{"total_price": 1400000}' where id=$1`, [U1]);
  const card = (await q(`select changes from app_mkt_material_flags where material_id=$1`, [CARD_A]))[0];
  assert.equal(card.changes.length, 2);
  assert.equal(card.changes[0].after.total_price, 1400000);
});

await check('the price change by someone with no Marketing access still saves, and still flags', async () => {
  const before = await scalar(`select count(*)::int from app_mkt_material_flags`);
  await db.exec(`SELECT set_config('test.auth_uid','${U.plain}',false)`);
  await q(`update records set data = data || '{"total_price": 1390000}' where id=$1`, [U1]);
  await reset();
  assert.equal(await scalar(`select (data->>'total_price')::int from records where id=$1`, [U1]), 1390000);
  assert.equal(await scalar(`select count(*)::int from app_mkt_material_flags`), before, 'merged into the open flags');
  assert.equal(await scalar(`select jsonb_array_length(changes) from app_mkt_material_flags where material_id=$1`, [CARD_A]), 3);
});

await check('the last available unit of a type selling out flags the project, once per type', async () => {
  await q(`update records set data = data || '{"unit_status": "reserved"}' where id=$1`, [U1]);
  assert.equal(await scalar(`select count(*)::int from app_mkt_material_flags where reason='type_sold_out'`), 0, 'another villa is still available');
  await q(`update records set data = data || '{"unit_status": "sold"}' where id=$1`, [uuid(1002)]);
  const sold = await q(`select material_kind, unit_type from app_mkt_material_flags where reason='type_sold_out' order by material_kind`);
  assert.deepEqual(sold, [{ material_kind: 'post', unit_type: 'villa' }, { material_kind: 'words', unit_type: 'villa' }]);
});

await check('the warnings reader filters by client and refuses a client the caller does not see', async () => {
  const all = await rpc('manager', 'app_mkt_material_flags', null, null, true);
  assert.ok(all.open >= 4);
  assert.equal((await rpc('manager', 'app_mkt_material_flags', B, null, true)).open, 0);
  const agency = await rpc('agency', 'app_mkt_material_flags', null, null, true);
  assert.ok(agency.flags.length > 0 && agency.flags.every((f) => f.client_id === A), 'the agency sees only its client');
  await refused(() => rpc('agency', 'app_mkt_material_flags', B, null, true), /mkt_client_denied/);
  // The default role «عضو» reaches every active person; switched off there, someone with no other role is refused.
  const member = await role('member');
  const kept = await scalar(`select scope from app_workspace_role_permissions where role_id=$1 and permission_key='content.outdated_view'`, [member]);
  await q(`delete from app_workspace_role_permissions where role_id=$1 and permission_key='content.outdated_view'`, [member]);
  await refused(() => rpc('plain', 'app_mkt_material_flags', null, null, true), /permission_required/);
  if (kept) await q(`insert into app_workspace_role_permissions(role_id,permission_key,scope) values($1,'content.outdated_view',$2)`, [member, kept]);
  await refused(() => asApi('agency', 'select count(*) from app_mkt_material_flags'), /permission denied/, 'the table itself is read only through the reader');
  const one = agency.flags.find((f) => f.material_id === POST_A);
  assert.equal(one.title, 'Launch post');
  assert.equal(one.project_name, 'Project 901');
});

let PKG;
await check('a package belongs to its project\'s client and keeps its parts inside that client', async () => {
  const style = await scalar(`insert into mos_writing_profiles(name_ar,name_en,status,mkt_client_id) values('أسلوب أ','Style A','approved',$1) returning id`, [A]);
  const styleB = await scalar(`insert into mos_writing_profiles(name_ar,name_en,status,mkt_client_id) values('أسلوب ب','Style B','approved',$1) returning id`, [B]);
  PKG = await scalar(`insert into app_mkt_packages(project_id,title,parts,writing_profile_id) values($1,'Launch','{text,design}',$2) returning id`, [PA, style]);
  assert.equal(await scalar('select mkt_client_id from app_mkt_packages where id=$1', [PKG]), A);
  await refused(() => q(`insert into app_mkt_packages(project_id,title,parts,writing_profile_id) values($1,'x','{text}',$2)`, [PA, styleB]), /mkt_client_mixed: writing_profile_id/);
  await refused(() => q(`update app_mkt_packages set card_id=$2 where id=$1`, [PKG, CARD_B]), /mkt_client_mixed: card_id/);
  await refused(() => q(`insert into app_mkt_packages(project_id,title,parts) values($1,'x','{design}')`, [PA]), /check/i, 'a design needs words');
  const mine = await rpc('agency', 'app_mkt_packages', null, null, null);
  assert.deepEqual(mine.map((p) => p.id), [PKG]);
  assert.equal(mine[0].project_name, 'Project 901');
  assert.deepEqual(await rpc('manager', 'app_mkt_packages', B, null, null), []);
  await refused(() => rpc('agency', 'app_mkt_packages', B, null, null), /mkt_client_denied/);
  await refused(() => asApi('agency', `insert into app_mkt_packages(project_id,title,parts) values($1,'x','{text}')`, [PA]), /permission denied/);
});

await check('the endpoint\'s checks: the project\'s client and its styles, and records of clients one sees', async () => {
  await refused(() => rpc('agency', 'app_mkt_content_target', PB), /mkt_client_denied/);
  const t = await rpc('agency', 'app_mkt_content_target', PA);
  assert.equal(t.client_id, A);
  assert.equal(t.writing, null, 'client A has no default writing style yet: the person chooses');
  assert.equal(await rpc('agency', 'app_mkt_refs_visible', { mos_writing_cards: [CARD_A] }), true);
  assert.equal(await rpc('agency', 'app_mkt_refs_visible', { mos_writing_cards: [CARD_A, CARD_B] }), false);
  await refused(() => rpc('agency', 'app_mkt_refs_visible', { users: [U.owner] }), /bad_request/);
});

await check('a client\'s default styles: its own approved styles only, then the writer uses them', async () => {
  const draft = await scalar(`insert into mos_writing_profiles(name_ar,name_en,status,mkt_client_id) values('مسودة','Draft','draft',$1) returning id`, [A]);
  const approved = await scalar(`select id from mos_writing_profiles where name_en='Style A'`);
  const other = await scalar(`select id from mos_writing_profiles where name_en='Style B'`);
  await refused(() => rpc('writer', 'app_mkt_style_default_set', A, 'writing', approved), /permission_required/);
  await refused(() => rpc('manager', 'app_mkt_style_default_set', A, 'writing', draft), /style_not_approved/);
  await refused(() => rpc('manager', 'app_mkt_style_default_set', A, 'writing', other), /mkt_client_mixed/);
  await rpc('manager', 'app_mkt_style_default_set', A, 'writing', approved);
  assert.equal((await rpc('agency', 'app_mkt_content_target', PA)).writing, approved);
  const styles = await rpc('agency', 'app_mkt_styles', null);
  assert.ok(styles.writing.every((w) => w.client_id === A), 'only the client\'s own styles are listed');
  assert.equal(styles.clients[0].writing, approved);
});

await check('preparing and approving an update closes the warnings it answers', async () => {
  const card = await scalar(`insert into mos_writing_cards(project_id) values($1) returning id`, [PA]);
  const update = await scalar(`insert into app_mkt_packages(project_id,title,parts,card_id,replaces) values($1,'Update','{text}',$2,$3) returning id`,
    [PA, card, JSON.stringify({ kind: 'words', id: CARD_A })]);
  await q(`update app_mkt_material_flags set state='preparing', update_package_id=$1 where material_id=$2`, [update, CARD_A]);
  await q(`update mos_writing_cards set step='words' where id=$1`, [card]);
  assert.deepEqual((await q(`select distinct state from app_mkt_material_flags where material_id=$1`, [CARD_A])).map((r) => r.state), ['ready']);
  await q(`update mos_writing_cards set step='approved' where id=$1`, [card]);
  assert.deepEqual((await q(`select distinct state from app_mkt_material_flags where material_id=$1`, [CARD_A])).map((r) => r.state), ['updated']);
  // The replaced words are retired: a later change flags the new words, never the old ones again.
  U3 = await unit(1003, PA, 'flat', 900000);
  await q(`update records set data = data || '{"total_price": 880000}' where id=$1`, [U3]);
  assert.equal(await scalar(`select count(*)::int from app_mkt_material_flags where material_id=$1 and state='open'`, [CARD_A]), 0, 'retired');
  assert.equal(await scalar(`select count(*)::int from app_mkt_material_flags where material_id=$1 and state='open'`, [card]), 1, 'its replacement');
});

await check('a change that lands while the update is made reopens its warning instead of closing it', async () => {
  const old = await approvedCard(PA);
  await q(`update records set data = data || '{"total_price": 870000}' where id=$1`, [U3]);
  const card = await scalar(`insert into mos_writing_cards(project_id) values($1) returning id`, [PA]);
  const update = await scalar(`insert into app_mkt_packages(project_id,title,parts,card_id,replaces) values($1,'Update','{text}',$2,$3) returning id`,
    [PA, card, JSON.stringify({ kind: 'words', id: old })]);
  await q(`update app_mkt_material_flags set state='preparing', update_package_id=$1 where material_id=$2 and state='open'`, [update, old]);
  // The clock does not decide (20261221900000): even a package dated after the change, the change counted after
  // the update was asked for reopens the warning.
  await q(`update app_mkt_packages set created_at = created_at + interval '1 hour' where id=$1`, [update]);
  await q(`update records set data = data || '{"total_price": 860000}' where id=$1`, [U3]);
  assert.equal(await scalar(`select count(*)::int from app_mkt_material_flags where material_id=$1`, [card]), 0, 'the update being made is not flagged itself');
  await q(`update mos_writing_cards set step='approved' where id=$1`, [card]);
  assert.deepEqual((await q(`select state, update_package_id from app_mkt_material_flags where material_id=$1`, [old])), [{ state: 'open', update_package_id: null }]);
});

await check('a change counted before the update was asked for is answered by it, whatever the clocks say', async () => {
  const old = await approvedCard(PA);
  await q(`update records set data = data || '{"total_price": 850000}' where id=$1`, [U3]);
  await q(`update records set data = data || '{"total_price": 845000}' where id=$1`, [U3]);
  const [flag] = await q(`select id, change_seq from app_mkt_material_flags where material_id=$1 and state='open'`, [old]);
  assert.equal(flag.change_seq, 2, 'each change counts once');
  const card = await scalar(`insert into mos_writing_cards(project_id) values($1) returning id`, [PA]);
  const update = await scalar(`insert into app_mkt_packages(project_id,title,parts,card_id,replaces) values($1,'Update','{text}',$2,$3) returning id`,
    [PA, card, JSON.stringify({ kind: 'words', id: old })]);
  await q(`update app_mkt_material_flags set state='preparing', update_package_id=$1 where id=$2`, [update, flag.id]);
  assert.equal(await scalar(`select prepared_seq::int from app_mkt_material_flags where id=$1`, [flag.id]), 2, 'asking records the count it answers');
  // A transaction clock that ran behind: the change looks newer than the package, yet it was counted before.
  await q(`update app_mkt_packages set created_at = created_at - interval '1 hour' where id=$1`, [update]);
  await q(`update mos_writing_cards set step='approved' where id=$1`, [card]);
  assert.deepEqual(await q(`select state, prepared_seq::int from app_mkt_material_flags where id=$1`, [flag.id]), [{ state: 'updated', prepared_seq: 2 }]);
});

await check('archiving an update clears its count, and a warning asked for before the count existed keeps the time rule', async () => {
  const old = await approvedCard(PA);
  await q(`update records set data = data || '{"total_price": 840000}' where id=$1`, [U3]);
  const [flag] = await q(`select id from app_mkt_material_flags where material_id=$1 and state='open'`, [old]);
  const ask = async () => {
    const card = await scalar(`insert into mos_writing_cards(project_id) values($1) returning id`, [PA]);
    const pkg = await scalar(`insert into app_mkt_packages(project_id,title,parts,card_id,replaces) values($1,'Update','{text}',$2,$3) returning id`,
      [PA, card, JSON.stringify({ kind: 'words', id: old })]);
    await q(`update app_mkt_material_flags set state='preparing', update_package_id=$1 where id=$2`, [pkg, flag.id]);
    return { card, pkg };
  };
  const first = await ask();
  assert.equal(await scalar(`select prepared_seq::int from app_mkt_material_flags where id=$1`, [flag.id]), 1);
  // Archiving the package (the endpoint's package_archive) hands the warning back with no count.
  await q(`update app_mkt_material_flags set state='open', update_package_id=null where update_package_id=$1`, [first.pkg]);
  assert.equal(await scalar(`select prepared_seq from app_mkt_material_flags where id=$1`, [flag.id]), null);
  // Asked for before this release: no count, so the package's time decides. A change dated after it reopens.
  const second = await ask();
  await q(`update app_mkt_material_flags set prepared_seq=null, last_at = now() + interval '1 hour' where id=$1`, [flag.id]);
  await q(`update mos_writing_cards set step='approved' where id=$1`, [second.card]);
  assert.equal(await scalar(`select state from app_mkt_material_flags where id=$1`, [flag.id]), 'open');
  const third = await ask();
  await q(`update app_mkt_material_flags set prepared_seq=null, last_at = now() - interval '1 hour' where id=$1`, [flag.id]);
  await q(`update mos_writing_cards set step='approved' where id=$1`, [third.card]);
  assert.equal(await scalar(`select state from app_mkt_material_flags where id=$1`, [flag.id]), 'updated');
});

await check('one ad gives one warning, work being made is warned too, and dismissed work is not warned again', async () => {
  const post = await approvedPost(PA);
  const words = await scalar(`insert into mos_writing_cards(project_id,step,content_id) values($1,'approved',$2) returning id`, [PA, post]);
  const writing = await scalar(`insert into mos_writing_cards(project_id,step) values($1,'words') returning id`, [PA]);
  const dropped = await approvedCard(PA);
  await q(`update records set data = data || '{"total_price": 850000}' where id=$1`, [U3]);
  const kinds = async (id) => scalar(`select count(*)::int from app_mkt_material_flags where material_id=$1 and state='open'`, [id]);
  assert.equal(await kinds(post), 1);
  assert.equal(await kinds(words), 0, 'the post covers the words it was made from');
  assert.equal(await kinds(writing), 1, 'words waiting for approval would carry the old price');
  await q(`update app_mkt_material_flags set state='dismissed' where material_id=$1`, [dropped]);
  await q(`update records set data = data || '{"total_price": 840000}' where id=$1`, [U3]);
  assert.equal(await kinds(dropped), 0, 'no longer used');
});

await check('a sold unit\'s final price is not a marketing change, and a type on offer again closes its sold-out warnings', async () => {
  const before = await scalar(`select coalesce(sum(jsonb_array_length(changes)),0)::int from app_mkt_material_flags where state='open'`);
  await q(`update records set data = data || '{"total_price": 1300000}' where id=$1`, [U1]);
  assert.equal(await scalar(`select coalesce(sum(jsonb_array_length(changes)),0)::int from app_mkt_material_flags where state='open'`), before, 'U1 is reserved');
  assert.ok(await scalar(`select count(*)::int from app_mkt_material_flags where reason='type_sold_out' and unit_type='villa' and state='open'`) > 0);
  await q(`update records set data = data || '{"unit_status": "available"}' where id=$1`, [uuid(1002)]);
  assert.equal(await scalar(`select count(*)::int from app_mkt_material_flags where reason='type_sold_out' and unit_type='villa' and state='open'`), 0);
});

await check('a lease or a hold on the last villa on offer sells the type out until it ends', async () => {
  // The keys the shared unit's triggers keep (20261223500000_unit_sale_status_everywhere.sql), written directly here.
  const open = () => scalar(`select count(*)::int from app_mkt_material_flags where reason='type_sold_out' and unit_type='villa' and state='open'`);
  for (const [on, off] of [['{"sale_closed_by_lease": true}', '{"sale_closed_by_lease": false}'], ['{"management_hold": true}', '{"management_hold": false}']]) {
    await q(`update records set data = data || $2::jsonb where id=$1`, [uuid(1002), on]);
    assert.ok(await open() > 0, `${on} closes the last villa on offer`);
    await q(`update records set data = data || $2::jsonb where id=$1`, [uuid(1002), off]);
    assert.equal(await open(), 0, `${off} puts it back on offer`);
  }
});

await check('«still holds» on a post is the post\'s own facts check, from either place', async () => {
  const flag = await scalar(`select id from app_mkt_material_flags where material_kind='post' and material_id=$1 and state='open' limit 1`, [POST_A]);
  assert.ok(flag, 'the post is flagged');
  await refused(() => rpc('plain', 'app_mkt_flag_post_confirm', flag, 'no price in it'), /permission_required/);
  await refused(() => rpc('manager', 'app_mkt_flag_post_confirm', flag, 'no'), /note_required/);
  // The post's own page gives its facts check to content.recheck alone: a writer who may prepare updates may not.
  const writerRole = await role('content_writer');
  await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values($1,'content.outdated_update','all') on conflict do nothing`, [writerRole]);
  await q(`delete from app_workspace_role_permissions where role_id=$1 and permission_key='content.recheck'`, [writerRole]);
  await refused(() => rpc('writer', 'app_mkt_flag_post_confirm', flag, 'The post does not mention the price'), /permission_required: content.recheck/);
  await rpc('manager', 'app_mkt_flag_post_confirm', flag, 'The post does not mention the price');
  assert.equal(await scalar(`select count(*)::int from app_mkt_material_flags where material_id=$1 and state='open'`, [POST_A]), 0);
  assert.equal(await scalar(`select count(*)::int from mos_content_events where content_id=$1 and kind='facts_confirmed'`, [POST_A]), 1, 'recorded on the post');
  // The other way: confirming on the post's own page settles its warnings here.
  const post = await approvedPost(PA);
  await q(`update records set data = data || '{"total_price": 830000}' where id=$1`, [U3]);
  await q(`insert into mos_content_events(content_id, kind, detail) values($1, 'facts_confirmed', '{"note":"Prices are not shown"}')`, [post]);
  assert.deepEqual(await q(`select state, note from app_mkt_material_flags where material_id=$1`, [post]), [{ state: 'still_true', note: 'Prices are not shown' }]);
});

await check('a brochure update is done when the new brochure is released, not when it is made', async () => {
  const old = await scalar(`insert into mos_brochures(project_id,status,finished_at) values($1,'ready',now()) returning id`, [PA]);
  await q(`update records set data = data || '{"total_price": 820000}' where id=$1`, [U3]);
  const made = await scalar(`insert into mos_brochures(project_id) values($1) returning id`, [PA]);
  const update = await scalar(`insert into app_mkt_packages(project_id,title,parts,brochure_id,replaces) values($1,'Update','{brochure}',$2,$3) returning id`,
    [PA, made, JSON.stringify({ kind: 'brochure', id: old })]);
  await q(`update app_mkt_material_flags set state='preparing', update_package_id=$1 where material_id=$2 and state='open'`, [update, old]);
  await q(`update mos_brochures set status='ready' where id=$1`, [made]);
  assert.equal(await scalar(`select state from app_mkt_material_flags where material_id=$1`, [old]), 'ready', 'made, waiting to be released');
  await q(`update mos_brochures set released_at=now() where id=$1`, [made]);
  assert.equal(await scalar(`select state from app_mkt_material_flags where material_id=$1`, [old]), 'updated');
});

await check('an edited picture is a new version of the same picture, and its uses are listed', async () => {
  const file = async (who, kind = 'image') => raw(`insert into files(title,original_name,storage_path,mime_type,size_bytes,kind,uploaded_by_user_id,owner_user_id,document_type,reach)
    values('pic','pic.jpg',$1,'image/jpeg',10,$2,$3,$3,'other','staff') returning id`, [`x/${Math.random()}.jpg`, kind, U[who]]);
  const original = await scalar(`insert into mos_assets(title,kind,source,project_id,file_id) values('Front','photo','shoot',$1,$2) returning id`, [PA, await file('manager')]);
  await q(`insert into mos_asset_links(asset_id,content_id,role) values($1,$2,'final')`, [original, POST_A]);
  const agencyFile = await file('agency'); const managerFile = await file('manager');
  await refused(() => rpc('agency', 'app_mkt_asset_version_add', original, agencyFile, { light: 10 }), /permission_required/);
  await refused(() => rpc('manager', 'app_mkt_asset_version_add', original, agencyFile, { light: 10 }), /bad_file/, 'someone else\'s upload');
  await refused(() => rpc('manager', 'app_mkt_asset_version_add', original, managerFile, { angle: 40 }), /bad_request/);
  const v = await rpc('manager', 'app_mkt_asset_version_add', original, await file('manager'), { light: 12.345, angle: -2, paint: 'sky' });
  const row = (await q(`select parent_asset_id, mkt_client_id, project_id, edit from mos_assets where id=$1`, [v.id]))[0];
  assert.equal(row.parent_asset_id, original);
  assert.equal(row.mkt_client_id, A);
  assert.equal(row.project_id, PA);
  assert.equal(row.edit.light, 12.35);
  assert.equal(row.edit.paint, undefined, 'only the editor\'s own edits are kept');
  const usage = await rpc('manager', 'app_mkt_asset_usage', v.id);
  assert.equal(usage.root_id, original);
  assert.equal(usage.versions.length, 2);
  assert.ok(usage.used_in.some((u) => u.kind === 'post' && u.id === POST_A));
});

await check('work the workflow sends back reaches its person as a notice with the note, and nothing else does', async () => {
  // Plans and Home's shared helper records the call here; its own checks cover what it writes.
  await db.exec(`create table if not exists pg_temp.return_calls(u uuid, subject text, subject_id uuid, note text, name text, link text);
    create or replace function app_private.mkt_notify_returned(p_user uuid, p_subject text, p_subject_id uuid, p_note text, p_name text default null, p_link text default null)
    returns boolean language sql as $f$ insert into pg_temp.return_calls values (p_user, p_subject, p_subject_id, p_note, p_name, p_link) returning true $f$;`);
  const post = await scalar(`insert into mos_content(title,content_type_id,project_id) values('Villa launch',$1,$2) returning id`, [TYPE, PA]);
  const task = (round, extra = {}) => scalar(`insert into workflow_role_tasks(subject_table,subject_id,step_key,role_key,round,assignee_user_id,status,result,note,closed_at)
    values('mos_content',$1,$2,'writer',$3,$4,$5,$6,$7,$8) returning id`,
    [post, extra.step ?? 'write', round, extra.who ?? U.writer, extra.status ?? 'open', extra.result ?? null, extra.note ?? null, extra.status === 'done' ? new Date().toISOString() : null]);
  const opened = task;
  // One open task per subject: each reopened task is done before the next round, as the engine does.
  const reopen = async (round, extra) => { const id = await opened(round, extra); await q(`update workflow_role_tasks set status='done', result='approved', closed_at=now() where id=$1`, [id]); return id; };
  const calls = () => q(`select * from pg_temp.return_calls order by note`);
  await task(1, { step: 'write', status: 'done', result: 'approved' });
  await task(1, { step: 'approve', who: U.manager, status: 'done', result: 'approved' });
  await reopen(2);
  assert.equal((await calls()).length, 0, 'a new round without a turn-down sends nothing');
  await task(2, { step: 'approve', who: U.manager, status: 'done', result: 'changes_requested', note: 'Use the new price' });
  await reopen(3);
  const [call] = await calls();
  assert.deepEqual([call.u, call.subject, call.subject_id, call.note, call.name, call.link], [U.writer, 'content', post, 'Use the new price', 'Villa launch', null]);
  await opened(3, { step: 'approve', who: U.manager });
  assert.equal((await calls()).length, 1, 'later steps of the reopened round send nothing, the approver included');
  await q(`update workflow_role_tasks set status='done', result='approved', closed_at=now() where subject_id=$1 and status='open'`, [post]);
  await reopen(4, { who: null });
  assert.equal((await calls()).length, 1, 'no person, no notice');
  await db.exec(`create or replace function app_private.mkt_notify_returned(p_user uuid, p_subject text, p_subject_id uuid, p_note text, p_name text default null, p_link text default null)
    returns boolean language plpgsql as $f$ begin raise exception 'helper down'; end $f$;`);
  await task(4, { step: 'approve', who: U.manager, status: 'done', result: 'changes_requested', note: 'Again' });
  await reopen(5, { step: 'design', who: U.agency });
  assert.equal(await scalar(`select count(*)::int from workflow_role_tasks where subject_id=$1`, [post]), 9, 'a failing notice never fails the return');
  assert.equal(await scalar(`select has_function_privilege('authenticated','app_private.mkt_content_return_notice_trg()','execute')`), false);
  await db.exec(`drop function app_private.mkt_notify_returned(uuid,text,uuid,text,text,text)`);
  await task(5, { step: 'approve', who: U.manager, status: 'done', result: 'changes_requested', note: 'Once more' });
  await reopen(6, { step: 'check' });
  assert.equal(await scalar(`select count(*)::int from workflow_role_tasks where subject_id=$1`, [post]), 11, 'without the helper the return still runs');
});

await check('a returned row is named by its first titled piece and counts the others', async () => {
  await db.exec(`create table if not exists pg_temp.return_calls(u uuid, subject text, subject_id uuid, note text, name text, link text);
    truncate pg_temp.return_calls;
    create or replace function app_private.mkt_notify_returned(p_user uuid, p_subject text, p_subject_id uuid, p_note text, p_name text default null, p_link text default null)
    returns boolean language sql as $f$ insert into pg_temp.return_calls values (p_user, p_subject, p_subject_id, p_note, p_name, p_link) returning true $f$;`);
  const row = await raw(`insert into mos_content_rows(id,kind) values($1,'general_row') returning id`, [uuid(950)]);
  const piece = (title, order) => scalar(`insert into mos_content(title,content_type_id,project_id,row_id,row_order) values($1,$2,$3,$4,$5) returning id`, [title, TYPE, PA, row, order]);
  await piece('', 1); const named = await piece('Garden villas reel', 2); await piece('Garden villas story', 3);
  const returnRow = async (round) => {
    await q(`insert into workflow_role_tasks(subject_table,subject_id,step_key,role_key,round,assignee_user_id,status,result,note,closed_at)
      values('mos_content_rows',$1,'approve','manager',$2,$3,'done','changes_requested','Fix the price',now())`, [row, round, U.manager]);
    await q(`insert into workflow_role_tasks(subject_table,subject_id,step_key,role_key,round,assignee_user_id,status)
      values('mos_content_rows',$1,'write','writer',$2,$3,'open')`, [row, round + 1, U.writer]);
    await q(`update workflow_role_tasks set status='done', result='approved', closed_at=now() where subject_id=$1 and status='open'`, [row]);
  };
  await returnRow(1);
  assert.deepEqual((await q(`select subject_id, name from pg_temp.return_calls`))[0], { subject_id: named, name: 'Garden villas reel (+2)' });
  await q(`update mos_content set archived_at=now() where row_id=$1 and title='Garden villas story'`, [row]);
  await returnRow(3);
  assert.equal((await q(`select name from pg_temp.return_calls`))[1].name, 'Garden villas reel (+1)', 'an archived piece is not counted');
  await q(`update mos_content set archived_at=now() where id=$1`, [named]);
  await q(`update mos_content set title='Garden villas post' where row_id=$1 and title=''`, [row]);
  await returnRow(5);
  assert.equal((await q(`select name from pg_temp.return_calls`))[2].name, 'Garden villas post', 'an archived piece neither names the row nor is counted');
  await q(`update mos_content set archived_at=null where id=$1`, [named]);
  await q(`update mos_content set title=repeat('V', 200) where row_id=$1 and title='Garden villas post'`, [row]);
  await returnRow(7);
  assert.match((await q(`select name from pg_temp.return_calls`))[3].name, /^V{150} \(\+1\)$/, 'a long title keeps its count');
});

await check('the older Content readers count and list only the clients one sees', async () => {
  const postB = await approvedPost(PB);
  const all = await rpc('manager', 'app_marketing_view', 'freshness', {});
  assert.ok(POST_A in all && postB in all, 'every client the manager sees');
  const onlyB = await rpc('manager', 'app_marketing_view', 'freshness', { client_id: B });
  assert.ok(postB in onlyB && !(POST_A in onlyB), 'the chosen client only');
  // The agency's role sees only its own work (mk_content_visible); whatever it sees is never client B's.
  assert.ok(!(postB in await rpc('agency', 'app_marketing_view', 'freshness', {})), 'never another client\'s work');
  await refused(() => rpc('agency', 'app_marketing_view', 'freshness', { client_id: B }), /mkt_client_denied/);
  await q(`insert into mos_writing_cards(project_id,step,brief,approved_at) values($1,'approved','{}',now())`, [PB]);
  const words = async (who) => (await rpc(who, 'app_designer_setup')).approved_words;
  assert.ok(await words('manager') > await words('agency'), 'the designer\'s count leaves out client B for the agency');
});

console.log(`${passed} marketing content checks passed`);

// Local PGlite checks for papers on a unit, a lease or a person (migration
// *_pm_record_papers.sql, docs/ejar-details-forms.md): attaching uses the key that edits the row,
// only a row the person sees and only a file they uploaded; a deed scan and a proxy document keep
// their role; a row's papers list only for whoever sees that row, by the same rule Papers uses.
// It loads the property management chain and the file access rules first, as the real chain does.
// Synthetic data only: no environment files, remote database or provider calls.
// Run with: node scripts/test-pm-record-papers-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE, uuid } from './lib/assistant-database.mjs';

const db = await bootAssistantDatabase();
const load = async (suffix) => {
  const name = readdirSync('supabase/migrations').find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  const sql = readFileSync('supabase/migrations/' + name, 'utf8');
  try { await db.exec(sql); }
  catch (e) { console.error('MIGRATION FAILED:', suffix, e.message, e.position ? sql.slice(Math.max(0, e.position - 300), +e.position + 100) : ''); process.exit(1); }
};

// What the real chain has and this test database does not (as scripts/test-file-access-database.mjs).
await db.exec(`
ALTER TABLE files ADD COLUMN folder_id uuid, ADD COLUMN model_id uuid, ADD COLUMN owner_user_id uuid, ADD COLUMN title text,
  ADD COLUMN confidentiality text NOT NULL DEFAULT 'internal', ADD COLUMN preview_storage_path text, ADD COLUMN thumb_path text;
CREATE TABLE public.file_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid NOT NULL, model_id uuid NOT NULL,
  record_id uuid NOT NULL, role text NOT NULL DEFAULT 'attachment');
CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS
  $$ SELECT (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)] $$;
ALTER TABLE files ENABLE ROW LEVEL SECURITY; ALTER TABLE file_links ENABLE ROW LEVEL SECURITY; ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON files TO authenticated; GRANT SELECT ON file_links TO authenticated;
GRANT USAGE ON SCHEMA storage TO authenticated; GRANT SELECT, INSERT, DELETE ON storage.objects TO authenticated;
CREATE POLICY app_workspace_read ON files FOR SELECT TO authenticated USING (uploaded_by_user_id = (SELECT app_private.app_user_id()));
`);
for (const suffix of ['_workspace_kinds.sql', '_property_management_foundations.sql', '_property_management_portfolio.sql',
  '_property_management_leasing.sql', '_property_management_money.sql', '_property_management_maintenance.sql',
  '_property_management_ejar_portals.sql', '_file_access_scopes.sql', '_pm_record_papers.sql']) await load(suffix);

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.message, e.where ? `\n  where: ${e.where}` : ''); process.exitCode = 1; }
};
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const value = (a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a);
/** Calls public.<fn>(...args) as a person; returns its value or throws the database's refusal. */
const call = async (user, fn, ...args) => {
  await as(user);
  try {
    return (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args.map(value))).rows[0]?.v;
  } finally { await reset(); }
};
const refusal = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); return null; } catch (e) { return String(e.message).split(':')[0]; }
};
/** What Papers (app_pm_papers) asks of each attachment: whether this person sees its row. */
const seesRow = async (user, entity, id) => {
  await db.exec(`SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await scalar(`select app_private.pm_entity_visible($1, $2)`, [entity, id]); } finally { await reset(); }
};

// ---------------------------------------------------------------- people in their roles
const U = {
  boss: uuid(501), mgr1: uuid(502), mgr2: uuid(503), leasing: uuid(504), maint: uuid(505), acct: uuid(506), outsider: uuid(507),
};
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const PM = await scalar(`select id from app_workspaces where kind = 'property'`);
const role = async (key) => scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [PM, key]);
await as(PEOPLE.owner);
for (const [user, key] of [[U.boss, 'manager'], [U.mgr1, 'property_manager'], [U.mgr2, 'property_manager'], [U.leasing, 'leasing_agent'],
  [U.maint, 'maintenance_coordinator'], [U.acct, 'accountant']]) {
  await db.query('select public.app_access_save($1,$2,$3)', [PM, 'member_save', JSON.stringify({ user_id: user, role_ids: [await role(key)] })]);
}
await reset();

let fileNo = 800;
const upload = async (uploader, name = `paper-${fileNo}.pdf`) => {
  const id = uuid(fileNo++);
  await db.query(`insert into files(id, uploaded_by_user_id, storage_path, mime_type, original_name) values ($1, $2, $3, 'application/pdf', $4)`,
    [id, uploader, `${uploader}/${id}.pdf`, name]);
  return id;
};
const today = await scalar(`select app_private.pm_today()::text`);
const day = (offset) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
const S = {};

await check('property rows: a building with a unit run by one manager, a unit run by another, people and a lease', async () => {
  S.b1 = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Papers Tower', city: 'Riyadh', manager_user_id: U.mgr1 })).id;
  S.u1 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Papers 1', building_id: S.b1 })).id;
  S.u2 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Papers 2', manager_user_id: U.mgr2 })).id;
  S.owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Papers Owner', phone: '0566000101' })).id;
  S.tenant = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Papers Tenant', phone: '0566000102' })).id;
  await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.u1, party_id: S.owner, share: '100', effective_from: '2026-01-01' });
  S.lease = (await call(U.leasing, 'app_pm_leasing_action', 'lease_draft', { pm_unit_id: S.u1, party_id: S.tenant, number: 'L-PAPERS',
    starts_on: day(10), ends_on: day(374), annual_rent: '60000', payment_cycle: 'quarterly' })).id;
  assert.ok(S.u1 && S.u2 && S.owner && S.tenant && S.lease);
});

// ---------------------------------------------------------------- attaching
await check('a deed scan goes on a unit with the key that edits units, marked as the title deed', async () => {
  S.deed = await upload(U.boss, 'deed-scan.pdf');
  const res = await call(U.boss, 'app_pm_record_paper_link', { entity: 'unit', entity_id: S.u1, file_id: S.deed, role: 'title_deed' });
  assert.equal(res.ok, true);
  const row = (await q(`select entity, entity_id, kind, item_key, added_by from app_pm_files where file_id = $1`, [S.deed]))[0];
  assert.deepEqual([row.entity, row.entity_id, row.kind, row.item_key, row.added_by], ['unit', S.u1, 'document', 'title_deed', U.boss]);
  const log = await q(`select action, pm_unit_id, details from app_pm_log where entity = 'unit' and entity_id = $1 and action = 'file_linked'`, [S.u1]);
  assert.equal(log.length, 1);
  assert.deepEqual([log[0].pm_unit_id, log[0].details.role, log[0].details.file_id], [S.u1, 'title_deed', S.deed]);
});

await check('attaching the same paper again changes nothing', async () => {
  const again = await call(U.boss, 'app_pm_record_paper_link', { entity: 'unit', entity_id: S.u1, file_id: S.deed, role: 'title_deed' });
  assert.equal(again.repeated, true);
  assert.equal(await scalar(`select count(*)::int from app_pm_files where file_id = $1`, [S.deed]), 1);
});

await check('without the key that edits units, nobody attaches to a unit, even one they see', async () => {
  const mine = await upload(U.maint);
  assert.equal(await refusal(U.maint, 'app_pm_record_paper_link', { entity: 'unit', entity_id: S.u1, file_id: mine }), 'permission_required');
  assert.equal(await refusal(U.outsider, 'app_pm_record_paper_link', { entity: 'unit', entity_id: S.u1, file_id: await upload(U.outsider) }), 'permission_required');
});

await check('only a file the person uploaded, and only a paper role that fits the row', async () => {
  const theirs = await upload(U.maint);
  assert.equal(await refusal(U.boss, 'app_pm_record_paper_link', { entity: 'unit', entity_id: S.u1, file_id: theirs }), 'file_not_yours');
  const mine = await upload(U.boss);
  assert.equal(await refusal(U.boss, 'app_pm_record_paper_link', { entity: 'unit', entity_id: S.u1, file_id: mine, role: 'proxy_document' }), 'ejar_field');
  assert.equal(await refusal(U.boss, 'app_pm_record_paper_link', { entity: 'lease', entity_id: S.lease, file_id: mine, role: 'title_deed' }), 'ejar_field');
  assert.equal(await refusal(U.boss, 'app_pm_record_paper_link', { entity: 'building', entity_id: S.b1, file_id: mine }), 'ejar_entity');
  assert.equal(await refusal(U.boss, 'app_pm_record_paper_link', { entity: 'unit', entity_id: S.u1, file_id: uuid(7999) }), 'file_not_found');
  assert.equal(await scalar(`select count(*)::int from app_pm_files where file_id in ($1, $2)`, [theirs, mine]), 0);
});

await check('a proxy document goes on a person with the key that edits people', async () => {
  // The manager of the tenant's unit sees the tenant (their «own» scope) and edits people.
  S.proxy = await upload(U.mgr1, 'wakala.pdf');
  await call(U.mgr1, 'app_pm_record_paper_link', { entity: 'party', entity_id: S.tenant, file_id: S.proxy, role: 'proxy_document' });
  assert.equal(await scalar(`select item_key from app_pm_files where file_id = $1 and entity = 'party'`, [S.proxy]), 'proxy_document');
  assert.equal(await refusal(U.leasing, 'app_pm_record_paper_link', { entity: 'party', entity_id: S.tenant, file_id: await upload(U.leasing) }), 'party_not_found',
    'the leasing agent edits people but does not see this one');
  assert.equal(await refusal(U.acct, 'app_pm_record_paper_link', { entity: 'party', entity_id: S.tenant, file_id: await upload(U.acct) }), 'permission_required',
    'seeing identity facts is not editing people');
});

await check('a lease paper goes on with the key that works lease drafts, only on a lease the person sees', async () => {
  S.leasePaper = await upload(U.leasing, 'signed-lease.pdf');
  await call(U.leasing, 'app_pm_record_paper_link', { entity: 'lease', entity_id: S.lease, file_id: S.leasePaper });
  assert.equal(await scalar(`select entity from app_pm_files where file_id = $1`, [S.leasePaper]), 'lease');
  // The other property manager drafts leases too, but sees only leases on units they run.
  assert.equal(await refusal(U.mgr2, 'app_pm_record_paper_link', { entity: 'lease', entity_id: S.lease, file_id: await upload(U.mgr2) }), 'lease_not_found');
  assert.equal(await refusal(U.mgr2, 'app_pm_record_paper_link', { entity: 'unit', entity_id: S.u1, file_id: await upload(U.mgr2) }), 'permission_required');
});

await check('an archived person takes no new papers', async () => {
  const gone = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Papers Gone', phone: '0566000103' })).id;
  await call(U.boss, 'app_pm_party_action', 'archive', { id: gone, reason: 'Duplicate entry' });
  assert.equal(await refusal(U.boss, 'app_pm_record_paper_link', { entity: 'party', entity_id: gone, file_id: await upload(U.boss) }), 'party_not_found');
});

// ---------------------------------------------------------------- reading
await check('a row\'s papers list newest first with their role, and say whether the reader may attach', async () => {
  const unitPapers = await call(U.boss, 'app_pm_record_papers', 'unit', S.u1);
  assert.deepEqual(unitPapers.papers.map((p) => [p.file_id, p.name, p.role]), [[S.deed, 'deed-scan.pdf', 'title_deed']]);
  assert.equal(unitPapers.can.attach, true);
  assert.equal(unitPapers.papers[0].added_by.id, U.boss);
  const personPapers = await call(U.maint, 'app_pm_record_papers', 'party', S.tenant);
  assert.deepEqual(personPapers.papers.map((p) => p.role), ['proxy_document']);
  assert.equal(personPapers.can.attach, false, 'the maintenance coordinator sees people but does not edit them');
  const leasePapers = await call(U.leasing, 'app_pm_record_papers', 'lease', S.lease);
  assert.deepEqual(leasePapers.papers.map((p) => [p.name, p.role]), [['signed-lease.pdf', null]]);
});

await check('papers on a row the reader cannot see are not listed, as in Papers', async () => {
  assert.equal(await refusal(U.mgr2, 'app_pm_record_papers', 'unit', S.u1), 'unit_not_found', 'the other manager does not run that unit');
  assert.equal(await refusal(U.acct, 'app_pm_record_papers', 'lease', S.lease), 'lease_not_found', 'the accountant has no leasing view');
  assert.equal(await refusal(U.outsider, 'app_pm_record_papers', 'party', S.tenant), 'party_not_found');
  assert.equal(await refusal(U.boss, 'app_pm_record_papers', 'unit', uuid(7998)), 'unit_not_found');
  assert.equal(await refusal(U.boss, 'app_pm_record_papers', 'agreement', S.u1), 'ejar_entity');
  // Papers lists an attachment when pm_entity_visible says the reader sees its row: the same answers.
  assert.equal(await seesRow(U.mgr1, 'unit', S.u1), true);
  assert.equal(await seesRow(U.mgr2, 'unit', S.u1), false);
  assert.equal(await seesRow(U.acct, 'lease', S.lease), false);
  assert.equal(await seesRow(U.maint, 'party', S.tenant), true);
  assert.equal(await seesRow(U.outsider, 'party', S.tenant), false);
});

await check('nobody signed in gets nothing', async () => {
  assert.equal(await refusal(null, 'app_pm_record_papers', 'unit', S.u1), 'sign_in_required');
  assert.equal(await refusal(null, 'app_pm_record_paper_link', { entity: 'unit', entity_id: S.u1, file_id: S.deed }), 'sign_in_required');
});

await check('the browser cannot call the functions without signing in, nor write app_pm_files itself', async () => {
  const grants = await q(`select p.proname, has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth
    from pg_proc p where p.proname in ('app_pm_record_paper_link', 'app_pm_record_papers') order by p.proname`);
  assert.deepEqual(grants.map((g) => [g.proname, g.anon, g.auth]), [['app_pm_record_paper_link', false, true], ['app_pm_record_papers', false, true]]);
  assert.equal(await scalar(`select has_table_privilege('authenticated', 'public.app_pm_files', 'INSERT')`), false);
});

console.log(`${passed} checks passed`);

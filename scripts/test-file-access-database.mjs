// Local PGlite checks for file access by role scope (migration 20261103700000_file_access_scopes):
// a file opens to whoever can see a record or property row it is attached to, under that row's
// own rules; restricted files and call recordings keep their rules; portals open only what they
// show and only while switched on; any active team member uploads into their own folder; a
// property row takes only a file its attacher uploaded. Synthetic data only: no environment
// files, remote database or provider calls. Run with: node scripts/test-file-access-database.mjs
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

// The files, links and storage shapes the migration reads, with the rules production already
// has for them: the account boundary, an uploader's own files, and the object of a file one sees.
await db.exec(`
ALTER TABLE files ADD COLUMN folder_id uuid, ADD COLUMN model_id uuid, ADD COLUMN owner_user_id uuid,
  ADD COLUMN confidentiality text NOT NULL DEFAULT 'internal', ADD COLUMN preview_storage_path text, ADD COLUMN thumb_path text;
CREATE FUNCTION public.test_files_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.owner_user_id := coalesce(NEW.owner_user_id, NEW.uploaded_by_user_id); RETURN NEW; END $$;
CREATE TRIGGER files_owner BEFORE INSERT ON files FOR EACH ROW EXECUTE FUNCTION test_files_owner();
CREATE TABLE public.file_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid NOT NULL, model_id uuid NOT NULL,
  record_id uuid NOT NULL, role text NOT NULL DEFAULT 'attachment');
CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS
  $$ SELECT (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)] $$;
ALTER TABLE files ENABLE ROW LEVEL SECURITY; ALTER TABLE file_links ENABLE ROW LEVEL SECURITY; ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON files TO authenticated; GRANT SELECT ON file_links TO authenticated;
GRANT USAGE ON SCHEMA storage TO authenticated; GRANT SELECT, INSERT, DELETE ON storage.objects TO authenticated;
CREATE POLICY app_account_boundary ON files AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT app_private.is_authorized_actor())) WITH CHECK ((SELECT app_private.is_authorized_actor()));
CREATE POLICY app_account_boundary ON file_links AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT app_private.is_authorized_actor())) WITH CHECK ((SELECT app_private.is_authorized_actor()));
CREATE POLICY app_workspace_read ON files FOR SELECT TO authenticated USING (uploaded_by_user_id = (SELECT app_private.app_user_id()));
CREATE POLICY app_marketing_read ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'wassel-files' AND EXISTS (
  SELECT 1 FROM files f WHERE f.storage_bucket = objects.bucket_id AND (f.storage_path = objects.name OR f.preview_storage_path = objects.name OR f.thumb_path = objects.name)));
`);
for (const suffix of ['_workspace_kinds.sql', '_property_management_foundations.sql', '_property_management_portfolio.sql',
  '_property_management_leasing.sql', '_property_management_money.sql', '_property_management_maintenance.sql',
  '_property_management_ejar_portals.sql', '_file_access_scopes.sql']) await load(suffix);

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0, failed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { failed += 1; console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; }
};
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const call = async (user, fn, ...args) => {
  await as(user);
  try {
    const value = (a) => (Array.isArray(a) && a.length && a.every((x) => typeof x === 'string') ? `{${a.join(',')}}`
      : a !== null && typeof a === 'object' ? JSON.stringify(a) : a);
    return (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args.map(value))).rows[0]?.v;
  } finally { await reset(); }
};
const refusal = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); return null; } catch (e) { return String(e.message).split(':')[0]; }
};
/** Runs a statement as a person; returns the rows, or the refusal's text. */
const asUser = async (user, sql, args = []) => {
  await as(user);
  try { return (await db.query(sql, args)).rows; } catch (e) { return String(e.message); } finally { await reset(); }
};
/** The ids of the given files a person can see. */
const sees = async (user, ids) => (await asUser(user, `select id from files where id = any($1::uuid[]) order by id`, [ids])).map((r) => r.id);
const objectFor = async (user, name) => (await asUser(user, `select name from storage.objects where bucket_id = 'wassel-files' and name = $1`, [name])).length === 1;

// ---------------------------------------------------------------- people in their roles
const U = {
  boss: uuid(301), mgr1: uuid(302), mgr2: uuid(303), leasing: uuid(304), maint: uuid(305), acct: uuid(306), outsider: uuid(307),
  ownerA: uuid(311), tenantT: uuid(312), contractorC: uuid(313),
};
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const ws = async (kind) => scalar(`select id from app_workspaces where kind = $1`, [kind]);
const SALES = await ws('sales'), PM = await ws('property');
const role = async (workspace, key) => scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [workspace, key]);
await as(PEOPLE.owner);
for (const [user, key] of [[PEOPLE.manager, 'manager'], [PEOPLE.agent, 'agent'], [PEOPLE.other, 'agent']]) {
  await db.query('select public.app_access_save($1,$2,$3)', [SALES, 'member_save', JSON.stringify({ user_id: user, role_ids: [await role(SALES, key)] })]);
}
for (const [user, key] of [[U.boss, 'manager'], [U.mgr1, 'property_manager'], [U.mgr2, 'property_manager'], [U.leasing, 'leasing_agent'],
  [U.maint, 'maintenance_coordinator'], [U.acct, 'accountant']]) {
  await db.query('select public.app_access_save($1,$2,$3)', [PM, 'member_save', JSON.stringify({ user_id: user, role_ids: [await role(PM, key)] })]);
}
await reset();

let fileNo = 400;
/** A file row as its uploader would leave it, with its stored object. */
const upload = async (uploader, extra = {}) => {
  const id = uuid(fileNo++);
  const path = `${uploader}/${id}.pdf`;
  await db.query(`insert into files(id, uploaded_by_user_id, storage_path, storage_bucket, mime_type, original_name, record_id, confidentiality)
    values ($1, $2, $3, $4, 'application/pdf', $5, $6, $7)`,
    [id, uploader, path, extra.bucket ?? 'wassel-files', `file-${fileNo}.pdf`, extra.record ?? null, extra.confidentiality ?? 'internal']);
  await db.query(`insert into storage.objects(bucket_id, name) values ($1, $2)`, [extra.bucket ?? 'wassel-files', path]);
  return { id, path };
};

// ---------------------------------------------------------------- files on records
const model = async (name) => scalar(`select id from models where name = $1`, [name]);
const C1 = uuid(951), C2 = uuid(952);
await db.exec(`SET session_replication_role = replica`);
await db.query(`insert into records(id, model_id, data, created_by_user_id) values ($1, $2, $3, $4), ($5, $2, $6, $7)`,
  [C1, await model('clients'), JSON.stringify({ client_name: 'Client One', phone_number: '0551110001', client_owner: PEOPLE.agent }), PEOPLE.agent,
   C2, JSON.stringify({ client_name: 'Client Two', phone_number: '0551110002', client_owner: PEOPLE.other }), PEOPLE.other]);
await db.exec(`SET session_replication_role = origin`);
const F = {};
F.attached = await upload(PEOPLE.owner, { record: C1 });
F.linked = await upload(PEOPLE.owner);
await db.query(`insert into file_links(file_id, model_id, record_id, role) values ($1, $2, $3, 'field')`, [F.linked.id, await model('clients'), C1]);
F.restricted = await upload(PEOPLE.owner, { record: C1, confidentiality: 'restricted' });
F.recording = await upload(PEOPLE.owner, { record: C1, bucket: 'call-recordings' });
F.other = await upload(PEOPLE.owner, { record: C2 });
const recordFiles = [F.attached.id, F.linked.id, F.restricted.id, F.recording.id, F.other.id];

await check('precondition: each agent sees their own client, the manager both', async () => {
  const seen = async (user) => (await asUser(user, `select id from records where id = any($1::uuid[]) order by id`, [[C1, C2]])).map((r) => r.id);
  assert.deepEqual(await seen(PEOPLE.agent), [C1]);
  assert.deepEqual(await seen(PEOPLE.other), [C2]);
  assert.deepEqual(await seen(PEOPLE.manager), [C1, C2]);
});

await check('a file attached to a record opens to whoever sees the record, directly or through a link', async () => {
  assert.deepEqual(await sees(PEOPLE.agent, recordFiles), [F.attached.id, F.linked.id].sort());
  assert.deepEqual(await sees(PEOPLE.other, recordFiles), [F.other.id]);
  assert.deepEqual(await sees(PEOPLE.manager, recordFiles), [F.attached.id, F.linked.id, F.other.id].sort());
  assert.deepEqual(await sees(U.outsider, recordFiles), [], 'a person with no role sees none of them');
});

await check('restricted files and call recordings keep their own rules', async () => {
  for (const user of [PEOPLE.agent, PEOPLE.manager]) {
    const seen = await sees(user, [F.restricted.id, F.recording.id]);
    assert.deepEqual(seen, [], 'neither opens through the record');
  }
  assert.deepEqual(await sees(PEOPLE.owner, [F.restricted.id]), [F.restricted.id], 'the uploader keeps a restricted file');
});

await check('the stored object follows the file row', async () => {
  assert.equal(await objectFor(PEOPLE.agent, F.attached.path), true);
  assert.equal(await objectFor(PEOPLE.other, F.attached.path), false);
  assert.equal(await objectFor(PEOPLE.agent, F.restricted.path), false);
});

await check('a record\'s file list (file_links) shows to whoever sees the record', async () => {
  const links = async (user) => (await asUser(user, `select file_id from file_links where record_id = $1`, [C1])).map((r) => r.file_id);
  assert.deepEqual(await links(PEOPLE.agent), [F.linked.id]);
  assert.deepEqual(await links(PEOPLE.other), []);
});

await check('any active team member uploads into their own folder, and only there', async () => {
  const me = PEOPLE.other, id = uuid(480), path = `${PEOPLE.other}/${uuid(480)}.pdf`;
  const insertObject = (user, name) => asUser(user, `insert into storage.objects(bucket_id, name) values ('wassel-files', $1)`, [name]);
  const insertFile = (user, fid, uploader, p, record = null) => asUser(user, `insert into files(id, uploaded_by_user_id, storage_path, storage_bucket, mime_type, original_name, record_id)
    values ($1, $2, $3, 'wassel-files', 'application/pdf', 'mine.pdf', $4)`, [fid, uploader, p, record]);
  assert.deepEqual(await insertObject(me, path), [], 'a Sales agent, not in Marketing, stores an object in their own folder');
  assert.match(String(await insertObject(me, `${PEOPLE.agent}/stolen.pdf`)), /row-level security/, 'not in someone else\'s folder');
  assert.deepEqual(await insertFile(me, id, me, path), [], 'and records the file as theirs');
  assert.match(String(await insertFile(me, uuid(481), PEOPLE.agent, `${me}/x.pdf`)), /row-level security/, 'never as someone else\'s upload');
  assert.match(String(await insertFile(me, uuid(482), me, `${PEOPLE.agent}/x.pdf`)), /row-level security/, 'never pointing at another folder');
  assert.match(String(await insertFile(me, uuid(483), me, `${me}/y.pdf`, C1)), /row-level security/, 'never on a record they cannot see');
  assert.deepEqual(await insertFile(me, uuid(484), me, `${me}/z.pdf`, C2), [], 'on their own client it is fine');
  assert.deepEqual(await sees(PEOPLE.agent, [uuid(484)]), [], 'their colleague does not see it');
  assert.deepEqual(await sees(PEOPLE.manager, [uuid(484)]), [uuid(484)], 'their manager does, through the client');
  assert.deepEqual(await insertObject(U.outsider, `${U.outsider}/a.pdf`), [], 'any active person invited into the company may store their own');
  const stranger = uuid(499);
  assert.match(String(await insertObject(stranger, `${stranger}/a.pdf`)), /row-level security/, 'a sign-in with no person behind it may not');
});

await check('an upload whose file row was refused can be cleared by its uploader, nothing else', async () => {
  const orphan = `${PEOPLE.other}/orphan.pdf`;
  await db.query(`insert into storage.objects(bucket_id, name) values ('wassel-files', $1)`, [orphan]);
  await asUser(PEOPLE.other, `delete from storage.objects where bucket_id = 'wassel-files' and name = $1`, [orphan]);
  assert.equal(await scalar(`select count(*)::int from storage.objects where name = $1`, [orphan]), 0);
  await asUser(PEOPLE.other, `delete from storage.objects where bucket_id = 'wassel-files' and name = $1`, [F.attached.path]);
  assert.equal(await scalar(`select count(*)::int from storage.objects where name = $1`, [F.attached.path]), 1, 'a colleague\'s object stays');
  const filed = `${PEOPLE.other}/${uuid(480)}.pdf`;
  await asUser(PEOPLE.other, `delete from storage.objects where bucket_id = 'wassel-files' and name = $1`, [filed]);
  assert.equal(await scalar(`select count(*)::int from storage.objects where name = $1`, [filed]), 1, 'an object with its file row stays');
});

// ---------------------------------------------------------------- property management files
const today = await scalar(`select app_private.pm_today()::text`);
const day = (offset) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
const S = {};
await check('property rows: a building and units for two managers, people, ownership, an agreement, a lease and a repair', async () => {
  S.b1 = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Files Tower', city: 'Riyadh', manager_user_id: U.mgr1 })).id;
  S.u1 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Files 1', building_id: S.b1 })).id;
  S.u3 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Files 3', manager_user_id: U.mgr2 })).id;
  S.oA = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Files Owner', phone: '0566000001' })).id;
  S.tT = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Files Tenant', phone: '0566000002' })).id;
  S.cC = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Files Contractor', phone: '0566000003', is_contractor: true, trade: 'Plumbing' })).id;
  await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.u1, party_id: S.oA, share: '100', effective_from: '2026-01-01' });
  S.ag = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: 'MA-FILES', owner_party_id: S.oA, starts_on: '2026-01-01', units: [S.u1],
    terms: { fee_basis: 'percent_of_collected', fee_percent: '7', can_market: true, can_sign_leases: true, can_collect_rent: true, repair_limit: '500' } })).id;
  const terms = (await call(U.boss, 'app_pm_agreement', S.ag)).terms[0].id;
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.ag, terms_id: terms });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.ag });
  S.lease = (await call(U.leasing, 'app_pm_leasing_action', 'lease_draft', { pm_unit_id: S.u1, party_id: S.tT, number: 'L-FILES',
    starts_on: today, ends_on: day(364), annual_rent: '60000', payment_cycle: 'quarterly' })).id;
  await call(U.leasing, 'app_pm_leasing_action', 'version_submit', { lease_id: S.lease });
  await call(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: S.lease });
  S.req = (await call(U.boss, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.u1, title: 'Leak', category: 'plumbing', urgency: 'normal', source: 'staff' })).id;
  await call(U.boss, 'app_pm_maintenance_action', 'triage', { id: S.req, contractor_party_id: S.cC, cost_bearer: 'owner' });
  S.insp = (await call(U.leasing, 'app_pm_inspection_action', 'start', { pm_unit_id: S.u1, lease_id: S.lease, kind: 'move_in' })).id;
});

await check('a person attaches only a file they uploaded; a system owner any file', async () => {
  const someoneElses = await upload(U.mgr1);
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'file_link', { pm_unit_id: S.u1, file_id: someoneElses.id }), 'file_not_yours',
    'not even the workspace manager');
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.u3, party_id: S.oA, share: '50',
    effective_from: '2026-01-01', evidence_file_id: someoneElses.id }), 'file_not_yours', 'ownership evidence too');
  F.unit = await upload(U.boss);
  await call(U.boss, 'app_pm_property_action', 'file_link', { pm_unit_id: S.u1, file_id: F.unit.id, kind: 'document' });
  F.byOwner = await upload(U.mgr2);
  await call(PEOPLE.owner, 'app_pm_property_action', 'file_link', { pm_unit_id: S.u1, file_id: F.byOwner.id, kind: 'photo' });
  F.lease = await upload(U.leasing);
  await call(U.leasing, 'app_pm_leasing_action', 'file_link', { lease_id: S.lease, file_id: F.lease.id, kind: 'contract' });
  F.repair = await upload(U.maint);
  await call(U.maint, 'app_pm_maintenance_action', 'photo_link', { id: S.req, file_id: F.repair.id, item_key: 'before' });
  F.inspection = await upload(U.leasing);
  const item = await scalar(`select it->>'key' from app_pm_inspections i, jsonb_array_elements(i.items) it where i.id = $1 limit 1`, [S.insp]);
  await call(U.leasing, 'app_pm_inspection_action', 'photo_link', { id: S.insp, item_key: item, file_id: F.inspection.id });
  F.pmRestricted = await upload(U.boss, { confidentiality: 'restricted' });
  await call(U.boss, 'app_pm_property_action', 'file_link', { pm_unit_id: S.u1, file_id: F.pmRestricted.id });
});

const pmFiles = () => [F.unit.id, F.lease.id, F.repair.id, F.inspection.id, F.pmRestricted.id];
await check('staff open a property file under the scope of the screen that shows its row', async () => {
  const expect = {
    [U.boss]: [F.unit, F.lease, F.repair, F.inspection, F.pmRestricted],   // all; the restricted one is their own upload
    [U.mgr1]: [F.unit, F.lease, F.repair, F.inspection],                   // runs the unit
    [U.mgr2]: [],                                                         // runs another unit
    [U.leasing]: [F.unit, F.lease, F.inspection],                          // properties all, leasing own, no repairs
    [U.maint]: [F.unit, F.repair, F.inspection],                           // properties and repairs all, no leasing
    [U.acct]: [F.unit, F.inspection],                                      // properties all, no leasing or repairs
    [U.outsider]: [],
  };
  for (const [user, files] of Object.entries(expect)) {
    assert.deepEqual(await sees(user, pmFiles()), files.map((f) => f.id).sort(), `person ${user}`);
  }
  assert.deepEqual(await sees(U.mgr2, [F.byOwner.id]), [F.byOwner.id], 'their own upload, wherever an owner attached it');
});

await check('portals open nothing while switched off, then exactly what each shows', async () => {
  await call(U.boss, 'app_pm_portal_link', S.oA, U.ownerA, ['owner']);
  await call(U.boss, 'app_pm_portal_link', S.tT, U.tenantT, ['tenant']);
  await call(U.boss, 'app_pm_portal_link', S.cC, U.contractorC, ['contractor']);
  for (const user of [U.ownerA, U.tenantT, U.contractorC]) {
    assert.deepEqual(await sees(user, pmFiles()), [], 'closed portals open nothing');
    assert.equal(await refusal(user, 'app_pm_portal_files'), 'portal_closed');
  }
  await call(U.boss, 'app_pm_settings_save', { portals: { owner: true, tenant: true, contractor: true } });
  assert.deepEqual(await sees(U.ownerA, pmFiles()), [F.unit.id, F.lease.id, F.repair.id].sort(), 'the owner: their unit, its lease and its repair');
  assert.deepEqual(await sees(U.tenantT, pmFiles()), [F.lease.id], 'the tenant: their lease');
  assert.deepEqual(await sees(U.contractorC, pmFiles()), [F.repair.id], 'the contractor: their job');
  assert.equal(await objectFor(U.tenantT, F.lease.path), true, 'and the stored object with it');
  assert.equal(await objectFor(U.tenantT, F.unit.path), false);
  const listed = await call(U.contractorC, 'app_pm_portal_files');
  assert.deepEqual(listed.map((x) => [x.file_id, x.entity, x.entity_id]), [[F.repair.id, 'request', S.req]]);
  const owner = await call(U.ownerA, 'app_pm_portal_files');
  assert.ok(!owner.some((x) => x.file_id === F.pmRestricted.id), 'a restricted file never reaches a portal');
  await call(U.boss, 'app_pm_settings_save', { portals: { owner: true, tenant: false, contractor: true } });
  assert.deepEqual(await sees(U.tenantT, pmFiles()), [], 'switching a portal off closes its files again');
});

await check('a removed attachment closes the file again', async () => {
  await db.query(`update app_pm_files set removed_at = now(), removed_by = $2 where file_id = $1`, [F.repair.id, U.boss]);
  assert.deepEqual(await sees(U.mgr1, [F.repair.id]), []);
  assert.deepEqual(await sees(U.contractorC, [F.repair.id]), []);
  assert.deepEqual(await sees(U.maint, [F.repair.id]), [F.repair.id], 'its uploader keeps it');
});

console.log(`\n${passed} file access checks passed, ${failed} failed`);

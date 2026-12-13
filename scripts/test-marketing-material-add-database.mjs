// Local PGlite checks for "Add marketing material" (migration 20261213204000_marketing_material_add): an upload on the
// Marketing material page appears there, under the chosen project, for whoever may add, and nothing else changes.
// The marketing rules, the project-link functions and the page's own condition are the real ones, read from the
// migrations; people, projects and files are synthetic. Run with: node scripts/test-marketing-material-add-database.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { marketingDatabase } from './lib/marketing-pglite.mjs';

const { db, q, scalar, as, reset, access, role, U, uuid, PROJECT, read } = await marketingDatabase();
const source = (file) => readFileSync(`supabase/migrations/${file}`, 'utf8').replace(/\r/g, '');
const real = source('20261005161532_security_boundaries.sql'), tables = source('20261005154822_foundation_02.sql');
const table = (name) => { const i = tables.indexOf(`CREATE TABLE IF NOT EXISTS public."${name}" (`); assert.ok(i > 0, name); return tables.slice(i, tables.indexOf('\n);', i) + 3); };
const fn = (name) => { const i = real.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`); assert.ok(i > 0, name); return real.slice(i, real.indexOf('$function$;', i) + 11); };

// A project's files as the app keeps them: a marketing record with a project becomes a file_links row at commit.
await db.exec(`SET check_function_bodies = off;
CREATE UNIQUE INDEX mos_assets_file_id_uidx ON public.mos_assets(file_id) WHERE file_id IS NOT NULL;
${['file_links', 'file_link_sources', 'file_link_dirty_targets'].map(table).join('\n')}
CREATE TABLE public.document_links(file_id uuid, model_id uuid, record_id uuid, role text);
CREATE TABLE public.mkt_content_media(id uuid, file_id uuid, content_post_id uuid, carousel_index int);
CREATE TABLE public.mkt_content_enrichment(content_post_id uuid, status text, primary_project_id uuid);
CREATE FUNCTION public.file_link_field_occurrences_scoped(uuid, uuid) RETURNS TABLE(model_id uuid, record_id uuid, raw_value text, field text, source_position int, role text, class text)
  LANGUAGE sql AS $$ SELECT NULL::uuid, NULL::uuid, NULL::text, NULL::text, NULL::int, NULL::text, NULL::text WHERE false $$;
${['file_link_bulk_target_threshold', 'file_link_global_lock_key', 'file_link_target_lock_key', 'file_links_mark_dirty', 'file_link_live_sources_scoped',
    'file_links_converge_target', 'file_links_drain_dirty', 'tg_file_links_drain', 'tg_mos_assets_sync_file_links'].map(fn).join('\n')}
CREATE TRIGGER mos_assets_sync_file_links AFTER INSERT OR DELETE OR UPDATE ON public.mos_assets FOR EACH ROW EXECUTE FUNCTION tg_mos_assets_sync_file_links();
CREATE CONSTRAINT TRIGGER file_link_dirty_drain AFTER INSERT ON public.file_link_dirty_targets DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION tg_file_links_drain();
SET check_function_bodies = on;`);

// The page's own condition, word for word from the library search.
const shown = source('20261110115000_library_review_fixes.sql')
  .match(/AND \(NOT v_mkt OR (EXISTS \(SELECT 1 FROM public\.mos_assets ma WHERE ma\.file_id = fi\.id AND ma\.archived_at IS NULL\))\)/)?.[1];
assert.ok(shown, "the library search's marketing condition has moved: read it again");

const P2 = uuid(501);
await db.query(`insert into records(id,model_id,data) select $1, id, '{"project_name":"Second project"}' from models where name='all_projects'`, [P2]);
await as(U.owner);
for (const [who, key] of [['manager', 'manager'], ['w1', 'content_writer'], ['designer', 'designer']]) await access('member_save', { user_id: U[who], role_ids: [await role(key)] });
await reset();

let n = 7000;
const upload = async (who, extra = {}) => {
  const row = { id: uuid(++n), uploaded_by_user_id: U[who], owner_user_id: U[who], original_name: 'sample.png', title: 'Sample', mime_type: 'image/png',
    size_bytes: 10, storage_path: `${U[who]}/${n}.png`, kind: 'image', document_type: 'other', ...extra };
  const keys = Object.keys(row);
  await db.query(`insert into files(${keys.join(',')}) values(${keys.map((_, i) => '$' + (i + 1)).join(',')})`, Object.values(row));
  return row.id;
};
const add = async (who, files, project = null) => {
  await as(U[who]);
  try { return await scalar('select public.app_marketing_material_add($1::uuid[],$2)', [`{${files.join(',')}}`, project]); } finally { await reset(); }
};
const listed = async (id, project) => scalar(`select ${shown} and ($2::uuid is null or exists(select 1 from file_links l where l.file_id=fi.id and l.record_id=$2)) from files fi where fi.id=$1`, [id, project ?? null]);
const opens = async (who, id) => { await as(U[who]); try { return (await q('select id from files where id=$1', [id])).length === 1; } finally { await reset(); } };
const answer = (over) => ({ added: [], already: [], elsewhere: [], refused: [], ...over });

const older = await upload('manager');
const before = { files: await q('select * from files order by id'), assets: await q('select * from mos_assets') };
const held = await q(`select role_id, permission_key, scope from app_workspace_role_permissions where permission_key <> 'assets.add' order by 1, 2`);
await db.exec(read('_marketing_material_add.sql'));

let passed = 0;
async function test(label, run) {
  try { await run(); passed++; console.log('PASS ' + label); } catch (e) { await reset(); console.error('FAIL ' + label + '\n ' + e.message); process.exit(1); }
}

await test('the migration adds no file and no record, and changes no other permission', async () => {
  assert.deepEqual({ files: await q('select * from files order by id'), assets: await q('select * from mos_assets') }, before);
  assert.deepEqual(await q(`select role_id, permission_key, scope from app_workspace_role_permissions where permission_key <> 'assets.add' order by 1, 2`), held);
  assert.equal(await listed(older), false);
});
await test('exactly the roles that browse the page get the new permission', async () => {
  const who = (key) => q('select role_id from app_workspace_role_permissions where permission_key=$1 order by 1', [key]);
  assert.deepEqual(await who('assets.add'), await who('assets.library'));
  assert.ok((await who('assets.add')).length >= 2);
});
for (const who of ['owner', 'manager', 'designer']) await test(`${who}: an upload appears on the page`, async () => {
  const id = await upload(who);
  assert.equal(await listed(id), false);
  assert.deepEqual(await add(who, [id]), answer({ added: [id] }));
  assert.equal(await listed(id), true);
});
await test('under the chosen project only, and every kind of file', async () => {
  for (const [kind, mime, want] of [['image', 'image/png', 'photo'], ['video', 'video/mp4', 'video'], ['audio', 'audio/mpeg', 'audio'], ['pdf', 'application/pdf', 'document'], ['archive', 'application/zip', 'document']]) {
    const id = await upload('designer', { kind, mime_type: mime });
    assert.deepEqual(await add('designer', [id], PROJECT), answer({ added: [id] }));
    assert.deepEqual([await listed(id), await listed(id, PROJECT), await listed(id, P2)], [true, true, false], kind);
    assert.deepEqual((await q('select kind, title, project_id, created_by_user_id from mos_assets where file_id=$1', [id]))[0], { kind: want, title: 'Sample', project_id: PROJECT, created_by_user_id: U.designer });
  }
});
await test('a colleague who browses the page can open it; a writer and an outsider cannot', async () => {
  const id = await upload('designer');
  assert.equal(await opens('manager', id), false);
  await add('designer', [id]);
  assert.deepEqual([await opens('manager', id), await opens('w1', id), await opens('outsider', id)], [true, false, false]);
});
await test('asking twice adds nothing', async () => {
  const id = await upload('manager');
  await add('manager', [id, id], PROJECT);
  assert.deepEqual(await add('manager', [id], PROJECT), answer({ already: [id] }));
  assert.deepEqual(await add('manager', [id]), answer({ already: [id] }));
  assert.equal(await scalar('select count(*)::int from mos_assets where file_id=$1', [id]), 1);
});
await test('a file already on the page under another project stays there, and says so', async () => {
  const id = await upload('manager');
  await add('manager', [id], PROJECT);
  assert.deepEqual(await add('designer', [id], P2), answer({ elsewhere: [id] }));
  assert.deepEqual([await listed(id, PROJECT), await listed(id, P2)], [true, false]);
});
await test("someone else's file, a file for named people, an archived and an unknown one are refused; the rest are added", async () => {
  const mine = await upload('designer'), theirs = await upload('w1'), named = await upload('designer', { confidentiality: 'restricted' });
  const gone = await upload('designer', { status: 'archived', archived_at: '2026-12-01T00:00:00Z' }), unknown = uuid(9999);
  const result = await add('designer', [mine, theirs, named, gone, unknown]);
  assert.deepEqual(result.added, [mine]);
  assert.deepEqual([...result.refused].sort(), [theirs, named, gone, unknown].sort());
  assert.equal(await scalar('select count(*)::int from mos_assets where file_id = any($1::uuid[])', [`{${theirs},${named},${gone},${unknown}}`]), 0);
});
await test('a writer, an outsider and a deactivated person are refused, and nothing is added', async () => {
  for (const who of ['w1', 'outsider']) { const id = await upload(who); await assert.rejects(add(who, [id]), (e) => e.code === '42501' && /ACCESS_DENIED/.test(e.message)); assert.equal(await listed(id), false); }
  const id = await upload('designer');
  await db.query('update users set is_active=false where id=$1', [U.designer]);
  await assert.rejects(add('designer', [id]), /ACCESS_DENIED/);
  await db.query('update users set is_active=true where id=$1', [U.designer]);
});
await test('taking the permission away stops adding, and keeps browsing', async () => {
  const id = await upload('designer');
  const saved = await q(`delete from app_workspace_role_permissions where permission_key='assets.add' and role_id=$1 returning role_id, permission_key, scope`, [await role('designer')]);
  await assert.rejects(add('designer', [id]), /ACCESS_DENIED/);
  await as(U.designer); assert.equal(await scalar(`select app_private.has('marketing','assets.library')`), true); await reset();
  await db.query('insert into app_workspace_role_permissions(role_id, permission_key, scope) values($1,$2,$3)', [saved[0].role_id, saved[0].permission_key, saved[0].scope]);
});
await test('an unknown project, a record that is not a project, no file and too many files are refused whole', async () => {
  const id = await upload('manager'), client = uuid(502);
  await db.query(`insert into records(id,model_id) select $1, id from models where name='clients'`, [client]);
  for (const project of [uuid(9998), client]) await assert.rejects(add('manager', [id], project), /PROJECT_NOT_FOUND/);
  await assert.rejects(add('manager', []), /MATERIAL_FILES_1_TO_200/);
  await assert.rejects(add('manager', Array.from({ length: 201 }, (_, i) => uuid(20000 + i))), /MATERIAL_FILES_1_TO_200/);
  assert.equal(await listed(id), false);
});
await test('nobody signed out can call it', async () => {
  assert.equal(await scalar(`select has_function_privilege('anon','public.app_marketing_material_add(uuid[],uuid)','execute')`), false);
});
console.log(`${passed} marketing material checks passed`);
process.exit(0);

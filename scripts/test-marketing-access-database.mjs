// Local PGlite checks for marketing on the workspace access model (phase 2).
// Real table definitions are taken from the reviewed baseline; data is synthetic.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const migrations = readdirSync('supabase/migrations');
const read = (suffix) => readFileSync('supabase/migrations/' + migrations.find((n) => n.endsWith(suffix)), 'utf8');
const baseline = read('_alkhoyool_foundation_02.sql').replace(/\r/g, '');
const table = (name) => {
  const i = baseline.indexOf(`CREATE TABLE IF NOT EXISTS public."${name}" (`);
  if (i < 0) throw new Error('missing table ' + name);
  return baseline.slice(i, baseline.indexOf('\n);', i) + 3);
};
const TABLES = ['workflows', 'workflow_versions', 'workflow_role_tasks', 'mos_content', 'mos_content_types', 'mos_content_rows', 'mos_campaigns',
  'files', 'mos_assets', 'mos_asset_links', 'mos_comments', 'mos_completion_events', 'mos_content_events', 'mos_content_versions',
  'mos_content_approvals', 'mos_publications', 'mos_platform_accounts', 'mos_holidays'];

const db = new PGlite();
const ADMIN_PROFILE = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78';
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA alkhoyool_private; CREATE SCHEMA extensions;
GRANT USAGE ON SCHEMA public, auth, alkhoyool_private TO authenticated, service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid',true),'')::uuid $$;
CREATE FUNCTION public.uuid_generate_v4() RETURNS uuid LANGUAGE sql AS $$ SELECT gen_random_uuid() $$;
CREATE FUNCTION public.wassell_search_norm(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT lower(t) $$;
CREATE FUNCTION public.wassell_tags_text(t text[]) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT array_to_string(t,' ') $$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY, is_admin boolean DEFAULT false);
CREATE TABLE public.users(id uuid PRIMARY KEY, name_ar text NOT NULL, name_en text NOT NULL, email text NOT NULL UNIQUE,
  auth_uid uuid, is_active boolean DEFAULT true, profile_id uuid REFERENCES profiles);
CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE);
CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), model_id uuid NOT NULL REFERENCES models, data jsonb NOT NULL DEFAULT '{}');
CREATE FUNCTION alkhoyool_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
  $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE auth_uid = auth.uid() AND is_active) $$;
CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT false $$;
${TABLES.map(table).join('\n')}
CREATE UNIQUE INDEX ON public.mos_content_versions(content_id, round);
CREATE UNIQUE INDEX ON public.mos_completion_events(event_id);
CREATE VIEW public.v_all_projects WITH (security_invoker=true) AS
  SELECT r.id, r.data->>'project_name' AS project_name FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects';
-- The inherited workflow trigger creates an immutable version on insert.
CREATE FUNCTION public.test_workflow_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  INSERT INTO public.workflow_versions(workflow_id, version_no, definition) VALUES (NEW.id, 1, jsonb_build_object('metadata', NEW.metadata)); RETURN NEW; END $$;
CREATE TRIGGER test_workflow_version AFTER INSERT ON public.workflows FOR EACH ROW EXECUTE FUNCTION public.test_workflow_version();
CREATE FUNCTION public.test_touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at := clock_timestamp(); RETURN NEW; END $$;
CREATE TRIGGER test_touch BEFORE UPDATE ON public.mos_content FOR EACH ROW EXECUTE FUNCTION public.test_touch();
INSERT INTO public.mos_content_types(key,label_ar,label_en,prefix,sort_order) VALUES
  ('post','منشور','Post','P',1),('carousel','كاروسيل','Carousel','C',2),('story','ستوري','Story','S',3),('video','فيديو','Video','V',4);
INSERT INTO public.models(name) VALUES ('all_projects'),('clients');
`);
for (const t of TABLES) await db.exec(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY; GRANT SELECT ON public.${t} TO authenticated;`);
await db.exec('ALTER TABLE public.records ENABLE ROW LEVEL SECURITY; GRANT SELECT ON public.records, public.models, public.v_all_projects TO authenticated; ALTER TABLE public.users ENABLE ROW LEVEL SECURITY; GRANT SELECT ON public.users TO authenticated;');

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), manager: uuid(2), w1: uuid(3), w2: uuid(4), designer: uuid(5), outsider: uuid(6) };
await db.exec(`INSERT INTO profiles VALUES ('${ADMIN_PROFILE}', true), ('${uuid(100)}', false);`);
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, name === 'owner' ? ADMIN_PROFILE : uuid(100)]);
}
const PROJECT = uuid(500);
await db.query(`insert into records(id,model_id,data) select $1, id, '{"project_name":"Synthetic project"}' from models where name='all_projects'`, [PROJECT]);

await db.exec(read('_alkhoyool_workspaces_access.sql'));
await db.exec(read('_alkhoyool_marketing_workspace.sql'));
await db.exec(read('_alkhoyool_marketing_integrity.sql'));
await db.exec(read('_alkhoyool_marketing_access.sql'));

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? {})[0];
const as = (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = () => db.exec('RESET ROLE');
const mk = (action, payload) => scalar('select public.alkhoyool_marketing($1,$2)', [action, JSON.stringify(payload)]);
const access = async (action, payload) => scalar(`select public.alk_access_save((select id from alk_workspaces where kind='marketing'),$1,$2)`, [action, JSON.stringify(payload)]);
const role = (key) => scalar(`select r.id from alk_workspace_roles r join alk_workspaces w on w.id=r.workspace_id and w.kind='marketing' where r.key=$1`, [key]);
const typeId = (key) => scalar('select id from mos_content_types where key=$1', [key]);
const tasksOf = (content) => q(`select * from workflow_role_tasks where subject_id=$1 order by created_at, id`, [content]);
const riyadh = (ts) => new Date(ts).toLocaleString('en-CA', { timeZone: 'Asia/Riyadh', hour12: false }).slice(0, 10);
const PUBLISH = '2026-10-22T07:00:00Z'; // Thursday 10:00 Riyadh
let seq = 0;
const create = async (title, extra = {}) => (await mk('content_create', { title, content_type_id: await typeId('post'), project_id: PROJECT, target_publish_at: PUBLISH, brief: 'Synthetic brief', ...extra })).id;
const complete = async (task, result, note) => mk('task_complete', { task_id: task, result, note, event_id: uuid(9000 + ++seq) });

let passed = 0;
async function test(label, fn) {
  try { await fn(); await reset(); console.log('PASS ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label); console.error(e.message, e.where ?? ''); process.exit(1); }
}

await as(U.owner);
await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await access('member_save', { user_id: U.w1, role_ids: [await role('content_writer')] });
await access('member_save', { user_id: U.w2, role_ids: [await role('content_writer')] });
await access('member_save', { user_id: U.designer, role_ids: [await role('designer')] });
await reset();

let first;
await test('only content.plan can create content; outsiders are denied everything', async () => {
  await as(U.w1);
  await assert.rejects(create('Writer attempt'), /ACCESS_DENIED content.plan/);
  await as(U.outsider);
  await assert.rejects(create('Outsider attempt'), /ACCESS_DENIED/);
  assert.equal(await scalar('select count(*)::int from mos_content'), 0);
  await as(U.manager);
  first = await create('Launch post');
  assert.ok(first);
});

await test('deadlines run backward from the posting date on the Riyadh work week', async () => {
  const steps = (await q('select data->\'alk_steps\' s from mos_content where id=$1', [first]))[0].s;
  assert.deepEqual(steps.map((s) => s.key), ['writing', 'design', 'design_approval', 'final_approval']);
  assert.deepEqual(steps.map((s) => riyadh(s.due_at)), ['2026-10-18', '2026-10-20', '2026-10-21', '2026-10-22']);
  assert.equal(riyadh(steps[0].start_at), '2026-10-15', 'writing starts Thursday, skipping Friday and Saturday');
  const [t] = await tasksOf(first);
  assert.equal(t.step_key, 'writing');
  assert.equal(riyadh(t.due_at), '2026-10-18');
});

await test('automatic assignment balances writers by free capacity', async () => {
  await as(U.manager);
  const firstWriter = (await tasksOf(first))[0].assignee_user_id;
  assert.equal(firstWriter, U.w1, 'tie broken by stable order');
  const second = await create('Second post');
  assert.equal((await tasksOf(second))[0].assignee_user_id, U.w2);
  const third = await create('Third post');
  assert.equal((await tasksOf(third))[0].assignee_user_id, U.w1);
  await as(U.owner);
  const writing = await scalar(`select id from alk_task_types where key='writing'`);
  await access('capacity_save', { rows: [{ user_id: U.w1, task_type_id: writing, per_day: 1 }, { role_id: await role('content_writer'), task_type_id: writing, per_day: 4 }] });
  await as(U.manager);
  const fourth = await create('Fourth post');
  assert.equal((await tasksOf(fourth))[0].assignee_user_id, U.w2, 'writer 1 is at their personal limit');
  const load = await scalar(`select public.alk_marketing_capacity('2026-10-18','2026-10-18')`);
  const w1 = load.find((r) => r.user_id === U.w1 && r.step_key === 'writing');
  assert.equal(w1.load, 2); assert.equal(w1.limit, 1);
});

await test('the assignee writes and submits; the next step lands on the designer with its planned deadline', async () => {
  const [t] = await tasksOf(first);
  await as(U.w2);
  await assert.rejects(complete(t.id, 'submitted'), /NOT_YOUR_TASK/);
  await as(U.w1);
  const c = (await q('select updated_at from mos_content where id=$1', [first]))[0];
  await mk('content_save', { id: first, expected_updated_at: c.updated_at, confirm_caption: true, data: { headlines: 'H', caption: 'Caption', design_brief: 'Brief', alk_steps: [] } });
  const saved = (await q(`select data from mos_content where id=$1`, [first]))[0].data;
  assert.equal(saved.alk_steps.length, 4, 'browser cannot overwrite the step snapshot');
  const out = await complete(t.id, 'submitted');
  const next = (await q('select * from workflow_role_tasks where id=$1', [out.opened_task_id]))[0];
  assert.equal(next.step_key, 'design');
  assert.equal(next.assignee_user_id, U.designer);
  assert.equal(riyadh(next.due_at), '2026-10-20');
});

const FILE = uuid(700);
await test('the designer attaches their own final file and submits; approval goes to the manager', async () => {
  await db.query(`insert into files(id,uploaded_by_user_id,owner_user_id,original_name,mime_type,size_bytes,storage_path,kind,title,document_type)
    values($1,$2,$2,'final.jpg','image/jpeg',10,$3,'image','Final','design')`, [FILE, U.designer, `${U.designer}/final.jpg`]);
  await as(U.w1);
  await assert.rejects(mk('asset_attach', { id: first, file_id: FILE, role: 'final' }), /ACCESS_DENIED/);
  await as(U.designer);
  await mk('asset_attach', { id: first, file_id: FILE, role: 'final' });
  const design = (await tasksOf(first)).find((t) => t.step_key === 'design' && t.status === 'open');
  const out = await complete(design.id, 'submitted');
  const appr = (await q('select * from workflow_role_tasks where id=$1', [out.opened_task_id]))[0];
  assert.equal(appr.step_key, 'design_approval');
  assert.equal(appr.assignee_user_id, U.manager);
});

await test('request changes returns to the chosen step and the same designer', async () => {
  await as(U.manager);
  const appr = (await tasksOf(first)).find((t) => t.step_key === 'design_approval' && t.status === 'open');
  await assert.rejects(complete(appr.id, 'changes_requested'), /REVIEW_COMMENT_REQUIRED/);
  const out = await complete(appr.id, 'changes_requested', 'Bigger logo');
  const back = (await q('select * from workflow_role_tasks where id=$1', [out.opened_task_id]))[0];
  assert.equal(back.step_key, 'design'); assert.equal(back.round, 2); assert.equal(back.assignee_user_id, U.designer);
  assert.ok(new Date(back.due_at) > new Date(), 'revision deadlines run forward from now');
});

await test('final approval snapshots files and caption', async () => {
  await as(U.designer);
  const design = (await tasksOf(first)).find((t) => t.step_key === 'design' && t.status === 'open');
  const o1 = await complete(design.id, 'submitted');
  await as(U.manager);
  const o2 = await complete(o1.opened_task_id, 'approved');
  const o3 = await complete(o2.opened_task_id, 'approved');
  assert.equal(o3.done, true);
  const data = (await q('select data from mos_content where id=$1', [first]))[0].data;
  assert.equal(data.alk_approval.caption, 'Caption');
  assert.equal(data.alk_approval.files.length, 1);
  assert.equal(data.alk_approval.data.alk_steps, undefined);
});

await test('visibility follows content.view: own shows only work you are part of', async () => {
  await as(U.w2);
  assert.equal(await scalar('select count(*)::int from mos_content'), 4, 'default writer visibility is all');
  await as(U.owner);
  const cfg = await access('role_save', { id: await role('content_writer'), name_en: 'Content Writer', name_ar: 'كاتب المحتوى', permissions: [{ key: 'content.view', scope: 'own' }, { key: 'performance.view' }] });
  assert.ok(cfg);
  await as(U.w2);
  const visible = (await q('select title from mos_content order by title')).map((r) => r.title);
  assert.deepEqual(visible, ['Fourth post', 'Second post']);
  assert.equal(await scalar(`select count(*)::int from workflow_role_tasks where subject_id=$1`, [first]), 0);
  await as(U.outsider);
  assert.equal(await scalar('select count(*)::int from mos_content'), 0);
  assert.equal(await scalar('select count(*)::int from v_all_projects'), 1, 'everyone can read projects through the default role');
});

await test('pool steps stay unassigned until someone with the role claims them', async () => {
  await as(U.owner);
  const cfg = await scalar(`select public.alk_access_workspace((select id from alk_workspaces where kind='marketing'))`);
  const wf = cfg.workflows.find((w) => w.is_default);
  await access('workflow_save', { ...wf, steps: wf.steps.map((s) => ({ ...s, assignment: s.position === 3 ? 'pool' : s.assignment })) });
  await as(U.manager);
  const pooled = await create('Pooled post', { assignees: { writing: U.w1 } });
  await as(U.w1);
  const c = (await q('select updated_at from mos_content where id=$1', [pooled]))[0];
  await mk('content_save', { id: pooled, expected_updated_at: c.updated_at, confirm_caption: true, data: { headlines: 'H', caption: 'C', design_brief: 'B' } });
  const out = await complete((await tasksOf(pooled))[0].id, 'submitted');
  const design = (await q('select * from workflow_role_tasks where id=$1', [out.opened_task_id]))[0];
  assert.equal(design.assignee_user_id, null);
  await assert.rejects(mk('task_claim', { id: design.id }), /NOT_CLAIMABLE/);
  await as(U.designer);
  assert.equal(await scalar('select count(*)::int from mos_content where id=$1', [pooled]), 1, 'pool members can see the item');
  await mk('task_claim', { id: design.id });
  assert.equal(await scalar('select assignee_user_id from workflow_role_tasks where id=$1', [design.id]), U.designer);
});

await test('publishing, reassignment and revisions need their permissions', async () => {
  await as(U.w1);
  await assert.rejects(mk('publication_schedule', { content_id: first, platform: 'instagram', scheduled_at: '2026-10-22T07:00:00Z' }), /publishing.schedule/);
  await assert.rejects(mk('task_assign', { id: uuid(1), user_id: U.w2 }), /content.assign/);
  await assert.rejects(mk('content_revise', { id: first, note: 'x' }), /content.override/);
  await as(U.manager);
  const pub = await mk('publication_schedule', { content_id: first, platform: 'instagram', scheduled_at: '2026-10-22T07:00:00Z' });
  assert.ok(pub.id);
  assert.equal(await scalar(`select public.alk_authorize('marketing','campaigns.push')`), true);
  await as(U.w1);
  assert.equal(await scalar('select public.alkhoyool_instagram_authorize()'), false);
});

await test('legacy content pinned to an old workflow version still completes', async () => {
  await reset();
  const ver = await scalar(`select v.id from workflow_versions v join workflows w on w.id=v.workflow_id where w.label_en like '%post%' limit 1`);
  const legacy = uuid(800);
  await db.query(`insert into mos_content(id,title,content_type_id,workflow_version_id,purpose,data,created_by_user_id) values($1,'Legacy',$2,$3,'organic','{"brief":"b"}',$4)`, [legacy, await typeId('post'), ver, U.manager]);
  const t = await scalar(`insert into workflow_role_tasks(subject_table,subject_id,workflow_version_id,step_key,role_key,assignee_user_id) values('mos_content',$1,$2,'brief','marketing_manager',$3) returning id`, [legacy, ver, U.manager]);
  await as(U.manager);
  const out = await complete(t, 'submitted');
  assert.equal(await scalar('select step_key from workflow_role_tasks where id=$1', [out.opened_task_id]), 'writing');
});

console.log(`${passed} marketing access checks passed`);

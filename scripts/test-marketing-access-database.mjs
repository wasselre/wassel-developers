// Local PGlite checks for marketing on the workspace access model (phase 2).
// Real table definitions are taken from the reviewed baseline; data is synthetic.
import assert from 'node:assert/strict';
import { marketingDatabase } from './lib/marketing-pglite.mjs';

const { db, q, scalar, as, reset, mk, access, role, typeId, tasksOf, riyadh, U, uuid, PROJECT, create, complete } = await marketingDatabase({ through: '_marketing_access.sql' });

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
  const steps = (await q('select data->\'app_steps\' s from mos_content where id=$1', [first]))[0].s;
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
  const writing = await scalar(`select id from app_task_types where key='writing'`);
  await access('capacity_save', { rows: [{ user_id: U.w1, task_type_id: writing, per_day: 1 }, { role_id: await role('content_writer'), task_type_id: writing, per_day: 4 }] });
  await as(U.manager);
  const fourth = await create('Fourth post');
  assert.equal((await tasksOf(fourth))[0].assignee_user_id, U.w2, 'writer 1 is at their personal limit');
  const load = await scalar(`select public.app_marketing_capacity('2026-10-18','2026-10-18')`);
  const w1 = load.find((r) => r.user_id === U.w1 && r.step_key === 'writing');
  assert.equal(w1.load, 2); assert.equal(w1.limit, 1);
});

await test('the assignee writes and submits; the next step lands on the designer with its planned deadline', async () => {
  const [t] = await tasksOf(first);
  await as(U.w2);
  await assert.rejects(complete(t.id, 'submitted'), /NOT_YOUR_TASK/);
  await as(U.w1);
  const c = (await q('select updated_at from mos_content where id=$1', [first]))[0];
  await mk('content_save', { id: first, expected_updated_at: c.updated_at, confirm_caption: true, data: { headlines: 'H', caption: 'Caption', design_brief: 'Brief', app_steps: [] } });
  const saved = (await q(`select data from mos_content where id=$1`, [first]))[0].data;
  assert.equal(saved.app_steps.length, 4, 'browser cannot overwrite the step snapshot');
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
  assert.equal(data.app_approval.caption, 'Caption');
  assert.equal(data.app_approval.files.length, 1);
  assert.equal(data.app_approval.data.app_steps, undefined);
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
  const cfg = await scalar(`select public.app_access_workspace((select id from app_workspaces where kind='marketing'))`);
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
  // Scheduling takes only a date still to come, so this one moves with the day the test runs.
  const soon = new Date(Date.now() + 30 * 86_400_000).toISOString();
  await as(U.w1);
  await assert.rejects(mk('publication_schedule', { content_id: first, platform: 'instagram', scheduled_at: soon }), /publishing.schedule/);
  await assert.rejects(mk('task_assign', { id: uuid(1), user_id: U.w2 }), /content.assign/);
  await assert.rejects(mk('content_revise', { id: first, note: 'x' }), /content.override/);
  await as(U.manager);
  await assert.rejects(mk('publication_schedule', { content_id: first, platform: 'instagram', scheduled_at: '2026-10-22T07:00:00Z' }), /FUTURE_DATE_REQUIRED/);
  const pub = await mk('publication_schedule', { content_id: first, platform: 'instagram', scheduled_at: soon });
  assert.ok(pub.id);
  assert.equal(await scalar(`select public.app_authorize('marketing','campaigns.push')`), true);
  await as(U.w1);
  assert.equal(await scalar('select public.app_instagram_authorize()'), false);
});

await test('legacy content pinned to an old workflow version still completes', async () => {
  await reset();
  const ver = await scalar(`select v.id from workflow_versions v join workflows w on w.id=v.workflow_id where w.label_en = 'Post production' limit 1`);
  assert.ok(ver, 'the old workflow is seeded');
  const legacy = uuid(800);
  await db.query(`insert into mos_content(id,title,content_type_id,workflow_version_id,purpose,data,created_by_user_id) values($1,'Legacy',$2,$3,'organic','{"brief":"b"}',$4)`, [legacy, await typeId('post'), ver, U.manager]);
  const t = await scalar(`insert into workflow_role_tasks(subject_table,subject_id,workflow_version_id,step_key,role_key,assignee_user_id) values('mos_content',$1,$2,'brief','marketing_manager',$3) returning id`, [legacy, ver, U.manager]);
  await as(U.manager);
  const out = await complete(t, 'submitted');
  assert.equal(await scalar('select step_key from workflow_role_tasks where id=$1', [out.opened_task_id]), 'writing');
});

console.log(`${passed} marketing access checks passed`);

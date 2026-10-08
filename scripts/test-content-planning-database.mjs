// Local PGlite checks for content planning (phase 3): placements, exact sizes,
// batches from a weekly pattern, and team capacity demand. Synthetic data only.
import assert from 'node:assert/strict';
import { marketingDatabase } from './lib/marketing-pglite.mjs';

const { db, q, scalar, as, reset, mk, access, role, typeId, tasksOf, U, uuid, PROJECT, PUBLISH, complete } = await marketingDatabase({ through: '_alkhoyool_content_planning.sql' });
const createWith = async (title, extra) => scalar('select public.alk_marketing_content_create($1)', [JSON.stringify({ title, content_type_id: await typeId('post'), project_id: PROJECT, target_publish_at: PUBLISH, brief: 'Synthetic brief', ...extra })]);
const batch = (action, plan) => scalar('select public.alk_marketing_batch($1,$2)', [action, JSON.stringify(plan)]);
let fileSeq = 0;
const upload = async (owner, width, height) => {
  const id = uuid(7000 + ++fileSeq);
  await db.query(`insert into files(id,uploaded_by_user_id,owner_user_id,original_name,mime_type,size_bytes,storage_path,kind,title,document_type,width_px,height_px)
    values($1,$2,$2,'f.jpg','image/jpeg',10,$3,'image','F','design',$4,$5)`, [id, owner, `${owner}/${id}.jpg`, width, height]);
  return id;
};

let passed = 0;
async function test(label, fn) {
  try { await fn(); await reset(); console.log('PASS ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label); console.error(e.message, e.where ?? ''); process.exit(1); }
}

await as(U.owner);
await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await access('member_save', { user_id: U.w1, role_ids: [await role('content_writer')] });
await access('member_save', { user_id: U.designer, role_ids: [await role('designer')] });
await reset();

let item;
await test('placements decide the required sizes and the publishing channels', async () => {
  await as(U.manager);
  const out = await createWith('Placed post', { placements: ['instagram_feed', 'facebook_feed', 'instagram_story'] });
  item = out.id;
  assert.deepEqual(out.required_sizes.map((s) => `${s.width}x${s.height}`), ['1080x1350', '1080x1920']);
  const row = (await q('select placements, organic_platforms from mos_content where id=$1', [item]))[0];
  assert.deepEqual(row.placements.sort(), ['facebook_feed', 'instagram_feed', 'instagram_story']);
  assert.deepEqual(row.organic_platforms.sort(), ['facebook', 'instagram']);
});

await test('unknown placements and placements outside the campaign are refused', async () => {
  await as(U.manager);
  await assert.rejects(createWith('Bad', { placements: ['myspace_wall'] }), /UNKNOWN_PLACEMENT myspace_wall/);
  const preset = await scalar(`select id from alkhoyool_marketing_presets where key='leads'`);
  const campaign = (await mk('campaign_create', { name: 'Leads', project_id: PROJECT, preset_id: preset, confirmed: true })).id;
  await assert.rejects(createWith('Paid', { purpose: 'paid', campaign_id: campaign, placements: ['instagram_story'] }), /PLACEMENT_NOT_IN_CAMPAIGN instagram_story/);
  const ok = await createWith('Paid ok', { purpose: 'paid', campaign_id: campaign, placements: ['instagram_feed', 'instagram_reels'] });
  assert.equal(ok.required_sizes.length, 2);
});

await test('final files must cover exactly the required sizes', async () => {
  await as(U.w1);
  const c = (await q('select updated_at from mos_content where id=$1', [item]))[0];
  await mk('content_save', { id: item, expected_updated_at: c.updated_at, confirm_caption: true, data: { headlines: 'H', caption: 'C', design_brief: 'B' } });
  await complete((await tasksOf(item))[0].id, 'submitted');
  await as(U.designer);
  const square = await upload(U.designer, 1080, 1080);
  await assert.rejects(mk('asset_attach', { id: item, file_id: square, role: 'final' }), /SIZE_NOT_REQUIRED 1080x1080/);
  await mk('asset_attach', { id: item, file_id: await upload(U.designer, 1080, 1350), role: 'final' });
  const design = (await tasksOf(item)).find((t) => t.step_key === 'design' && t.status === 'open');
  await assert.rejects(complete(design.id, 'submitted'), /SIZES_MISSING 1080x1920/);
  await mk('asset_attach', { id: item, file_id: await upload(U.designer, 1080, 1920), role: 'final' });
  const out = await complete(design.id, 'submitted');
  assert.ok(out.opened_task_id);
});

const plan = {
  name: 'November organic', starts_on: '2026-11-01', ends_on: '2026-11-14', time: '10:00', project_id: PROJECT, purpose: 'organic',
  week: {
    0: Array.from({ length: 5 }, () => ({ placements: ['instagram_feed', 'facebook_feed'] })),
    1: Array.from({ length: 3 }, () => ({ placements: ['instagram_story'] })),
  },
  overrides: { '2026-11-09': [] },
};

await test('a batch preview expands the weekly pattern with overrides and flags overloaded days', async () => {
  await as(U.w1);
  await assert.rejects(batch('preview', plan), /content.plan/);
  await as(U.manager);
  const p = await batch('preview', plan);
  assert.equal(p.total, 13, 'two Sundays of 5 plus one Monday of 3 (the second Monday is cleared)');
  assert.deepEqual([...new Set(p.items.map((i) => i.day))], ['2026-11-01', '2026-11-02', '2026-11-08']);
  assert.deepEqual(p.items.find((i) => i.day === '2026-11-02').sizes.map((s) => `${s.width}x${s.height}`), ['1080x1920']);
  const writing = p.demand.find((d) => d.day === '2026-10-26' && d.step_key === 'writing');
  assert.equal(writing.planned, 5);
  assert.equal(writing.capacity, 4);
  assert.equal(writing.over, true);
  assert.equal(await scalar('select count(*)::int from alk_content_batches'), 0, 'preview creates nothing');
});

await test('creating the batch makes every item, scheduled and assigned', async () => {
  await as(U.manager);
  const before = await scalar('select count(*)::int from mos_content');
  const out = await batch('create', plan);
  assert.equal(out.content_ids.length, 13);
  assert.equal(await scalar('select count(*)::int from mos_content') - before, 13);
  assert.equal(await scalar('select count(*)::int from mos_content where batch_id=$1', [out.batch_id]), 13);
  const first = (await q(`select * from workflow_role_tasks where subject_id=$1`, [out.content_ids[0]]))[0];
  assert.equal(first.step_key, 'writing');
  assert.equal(first.assignee_user_id, U.w1);
  const titles = (await q('select title from mos_content where batch_id=$1 order by title', [out.batch_id])).map((r) => r.title);
  assert.ok(titles.includes('November organic · 2026-11-01 · 5'));
  const demand = await scalar(`select public.alk_marketing_demand('2026-10-26','2026-10-26')`);
  assert.equal(demand.find((d) => d.step_key === 'writing').demand, 5, 'open writing tasks count toward demand');
});

await test('plans need a name, placements and a sane range', async () => {
  await as(U.manager);
  await assert.rejects(batch('preview', { ...plan, name: ' ' }), /NAME_REQUIRED/);
  await assert.rejects(batch('preview', { ...plan, week: { 0: [{ placements: [] }] } }), /PLACEMENTS_REQUIRED/);
  await assert.rejects(batch('preview', { ...plan, ends_on: '2027-06-01' }), /RANGE_TOO_LONG/);
  await assert.rejects(batch('preview', { ...plan, week: {}, overrides: {} }), /EMPTY_PLAN/);
});

console.log(`${passed} content planning checks passed`);

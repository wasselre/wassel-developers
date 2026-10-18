// Local PGlite checks for content planning: placements and the file shapes
// they need, batches from a weekly pattern, team capacity demand, the batch
// planner's checks, replays and undo, and conflict errors that PostgREST does
// not retry (WS409, never 40001). Synthetic data only.
import assert from 'node:assert/strict';
import { marketingDatabase } from './lib/marketing-pglite.mjs';

const { db, q, scalar, as, reset, mk, access, role, typeId, tasksOf, U, uuid, PROJECT, PUBLISH, complete } = await marketingDatabase({ through: '_alkhoyool_platform_first_formats.sql' });
const createWith = async (title, extra) => scalar('select public.alk_marketing_content_create($1)', [JSON.stringify({ title, content_type_id: await typeId('post'), project_id: PROJECT, target_publish_at: PUBLISH, brief: 'Synthetic brief', ...extra })]);
const batch = (action, plan) => scalar('select public.alk_marketing_batch($1,$2)', [action, JSON.stringify(plan)]);
const undo = (id) => scalar('select public.alk_marketing_batch_undo($1)', [id]);
const conflict = (pattern) => (e) => e.code === 'WS409' && pattern.test(e.message);
let fileSeq = 0;
const upload = async (owner, width, height, kind = 'image') => {
  const id = uuid(7000 + ++fileSeq);
  await db.query(`insert into files(id,uploaded_by_user_id,owner_user_id,original_name,mime_type,size_bytes,storage_path,kind,title,document_type,width_px,height_px)
    values($1,$2,$2,'f.jpg',$6,10,$3,$7,'F','design',$4,$5)`, [id, owner, `${owner}/${id}.jpg`, width, height, kind === 'video' ? 'video/mp4' : 'image/jpeg', kind]);
  return id;
};
// Writing, design, then both approvals, with the files given as [width, height, kind?].
const walk = async (content, { data, confirm = true, files }) => {
  await as(U.w1);
  const c = (await q('select updated_at from mos_content where id=$1', [content]))[0];
  await mk('content_save', { id: content, expected_updated_at: c.updated_at, confirm_caption: confirm, data });
  await complete((await tasksOf(content)).find((t) => t.status === 'open').id, 'submitted');
  await as(U.designer);
  for (const [w, h, kind] of files) await mk('asset_attach', { id: content, file_id: await upload(U.designer, w, h, kind), role: 'final' });
  await complete((await tasksOf(content)).find((t) => t.status === 'open').id, 'submitted');
  await as(U.manager);
  const a = await complete((await tasksOf(content)).find((t) => t.status === 'open').id, 'approved');
  return complete(a.opened_task_id, 'approved');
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

await test('no function raises a SQLSTATE that PostgREST retries forever', async () => {
  const bad = await scalar(`select string_agg(p.proname, ', ') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','alkhoyool_private') and p.prosrc ~* $$errcode\\s*=\\s*'(40001|40P01)'$$`);
  assert.equal(bad, null);
  assert.match(await scalar(`select prosrc from pg_proc where proname = 'alkhoyool_marketing'`), /STALE_CONTENT' USING ERRCODE='WS409'/);
});

let item;
await test('placements decide the required shapes and the publishing channels', async () => {
  await as(U.manager);
  const out = await createWith('Placed post', { placements: ['instagram_feed', 'facebook_feed', 'instagram_story'] });
  item = out.id;
  assert.deepEqual(out.required_sizes.map((s) => s.aspect), ['9:16', '4:5']);
  const row = (await q('select placements, organic_platforms from mos_content where id=$1', [item]))[0];
  assert.deepEqual(row.placements.sort(), ['facebook_feed', 'instagram_feed', 'instagram_story']);
  assert.deepEqual(row.organic_platforms.sort(), ['facebook', 'instagram']);
});

let campaign;
await test('unknown placements and placements outside the campaign are refused', async () => {
  await as(U.manager);
  await assert.rejects(createWith('Bad', { placements: ['myspace_wall'] }), /UNKNOWN_PLACEMENT myspace_wall/);
  const preset = await scalar(`select id from alkhoyool_marketing_presets where key='leads'`);
  campaign = (await mk('campaign_create', { name: 'Leads', project_id: PROJECT, preset_id: preset, confirmed: true })).id;
  await assert.rejects(createWith('Paid', { purpose: 'paid', campaign_id: campaign, placements: ['instagram_story'] }), /PLACEMENT_NOT_IN_CAMPAIGN instagram_story/);
  // Reels take video only: an image post there is refused, a video is not.
  await assert.rejects(createWith('Paid image', { purpose: 'paid', campaign_id: campaign, placements: ['instagram_feed', 'instagram_reels'] }), /FORMAT_NOT_ALLOWED image \(video\)/);
  const ok = await createWith('Paid ok', { purpose: 'paid', campaign_id: campaign, placements: ['instagram_feed', 'instagram_reels'], format: 'video' });
  assert.equal(ok.required_sizes.length, 2);
  assert.equal(ok.format, 'video');
});

await test('final files must cover every shape; conflicts answer WS409', async () => {
  await as(U.w1);
  await assert.rejects(mk('content_save', { id: item, expected_updated_at: '2000-01-01T00:00:00Z', data: { caption: 'C' } }), conflict(/STALE_CONTENT/));
  const c = (await q('select updated_at from mos_content where id=$1', [item]))[0];
  await mk('content_save', { id: item, expected_updated_at: c.updated_at, confirm_caption: true, data: { headlines: 'H', caption: 'C', design_brief: 'B' } });
  const writing = (await tasksOf(item))[0];
  await complete(writing.id, 'submitted');
  await assert.rejects(complete(writing.id, 'submitted'), conflict(/TASK_CLOSED_OR_BLOCKED/));
  await as(U.designer);
  const square = await upload(U.designer, 1080, 1080);
  await assert.rejects(mk('asset_attach', { id: item, file_id: square, role: 'final' }), /SIZE_NOT_REQUIRED 1080x1080/);
  await mk('asset_attach', { id: item, file_id: await upload(U.designer, 1080, 1350), role: 'final' });
  const design = (await tasksOf(item)).find((t) => t.step_key === 'design' && t.status === 'open');
  await assert.rejects(complete(design.id, 'submitted'), /SIZES_MISSING 9:16/);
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
  assert.deepEqual(p.items.find((i) => i.day === '2026-11-02').sizes.map((s) => s.aspect), ['9:16']);
  const writing = p.demand.find((d) => d.day === '2026-10-26' && d.step_key === 'writing');
  assert.equal(writing.planned, 5);
  assert.equal(writing.capacity, 4);
  assert.equal(writing.over, true);
  assert.ok(p.step_labels.writing.en && p.step_labels.writing.ar, 'step names come with the preview');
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

await test('plans need a name, placements, valid times and a sane range', async () => {
  await as(U.manager);
  await assert.rejects(batch('preview', { ...plan, name: ' ' }), /NAME_REQUIRED/);
  await assert.rejects(batch('preview', { ...plan, week: { 0: [{ placements: [] }] } }), /PLACEMENTS_REQUIRED · 2026-11-01 #1/);
  await assert.rejects(batch('preview', { ...plan, ends_on: '2027-06-01' }), /RANGE_TOO_LONG/);
  await assert.rejects(batch('preview', { ...plan, week: {}, overrides: {} }), /EMPTY_PLAN/);
  await assert.rejects(batch('preview', { ...plan, time: '' }), /TIME_REQUIRED/, 'a blank default time used to mean midnight');
  await assert.rejects(batch('preview', { ...plan, week: { 0: [{ placements: ['instagram_feed'], time: '25:00' }] } }), /TIME_REQUIRED · 2026-11-01 #1/);
});

await test('preview refuses what create would refuse, naming the post', async () => {
  await as(U.manager);
  await assert.rejects(batch('preview', { ...plan, purpose: 'paid', campaign_id: null }), /CAMPAIGN_REQUIRED/);
  await assert.rejects(batch('preview', { ...plan, purpose: 'both', campaign_id: campaign, project_id: null }), /PROJECT_CAMPAIGN_MISMATCH/);
  await assert.rejects(batch('preview', { ...plan, project_id: uuid(999) }), /PROJECT_NOT_FOUND/);
  const paid = { ...plan, purpose: 'paid', campaign_id: campaign, overrides: {}, week: { 0: [{ placements: ['instagram_feed'] }, { placements: ['instagram_story', 'instagram_feed'] }] } };
  await assert.rejects(batch('preview', paid), /PLACEMENT_NOT_IN_CAMPAIGN instagram_story · 2026-11-01 #2/);
  await assert.rejects(batch('preview', { ...plan, week: { 0: [{ placements: ['instagram_feed'], content_type_key: 'reels' }] } }), /UNKNOWN_CONTENT_TYPE reels · 2026-11-01 #1/);
});

await test('each post can have its own content type', async () => {
  await as(U.manager);
  const mixed = { ...plan, name: 'Mixed', starts_on: '2026-11-15', ends_on: '2026-11-15', overrides: {},
    week: { 0: [{ placements: ['instagram_feed'] }, { placements: ['instagram_reels'], content_type_key: 'video' }] } };
  const out = await batch('create', mixed);
  const rows = await q(`select ct.key, c.data->'alk_steps'->0->'required_fields' as fields from mos_content c join mos_content_types ct on ct.id = c.content_type_id
    where c.batch_id = $1 order by c.title`, [out.batch_id]);
  assert.deepEqual(rows.map((r) => r.key), ['post', 'video']);
  assert.ok(rows[1].fields.includes('script'), 'the video post asks the writer for a script');
});

await test('creating the same plan twice returns the first batch', async () => {
  await as(U.manager);
  const once = { ...plan, id: uuid(8001), name: 'Replay', starts_on: '2026-11-22', ends_on: '2026-11-22', overrides: {} };
  const first = await batch('create', once);
  const before = await scalar('select count(*)::int from mos_content');
  const again = await batch('create', once);
  assert.equal(again.batch_id, first.batch_id);
  assert.equal(again.replayed, true);
  assert.deepEqual([...again.content_ids].sort(), [...first.content_ids].sort());
  assert.equal(await scalar('select count(*)::int from mos_content'), before, 'no second copy');
  assert.equal(await scalar('select count(*)::int from alk_content_batches where id=$1', [uuid(8001)]), 1);
});

await test('undo archives untouched posts and keeps the ones with work', async () => {
  await as(U.manager);
  const out = await batch('create', { ...plan, name: 'December', starts_on: '2026-12-06', ends_on: '2026-12-06', overrides: {},
    week: { 0: [{ placements: ['instagram_feed'] }, { placements: ['instagram_feed'] }] } });
  const [started, untouched] = out.content_ids;
  await as(U.w1);
  const c = (await q('select updated_at from mos_content where id=$1', [started]))[0];
  await mk('content_save', { id: started, expected_updated_at: c.updated_at, data: { caption: 'Draft caption' } });
  await assert.rejects(undo(out.batch_id), /content.plan/);
  await as(U.manager);
  const result = await undo(out.batch_id);
  assert.equal(result.removed, 1);
  assert.deepEqual(result.kept.map((k) => k.id), [started]);
  await reset();
  const rows = await q('select id, archived_at from mos_content where batch_id=$1', [out.batch_id]);
  assert.equal(rows.find((r) => r.id === untouched).archived_at !== null, true);
  assert.equal(rows.find((r) => r.id === started).archived_at, null);
  assert.deepEqual((await tasksOf(untouched)).map((t) => t.status), ['skipped']);
  assert.deepEqual((await tasksOf(started)).map((t) => t.status), ['open']);
  assert.ok(await scalar('select undone_at from alk_content_batches where id=$1', [out.batch_id]));
  await as(U.manager);
  await assert.rejects(undo(uuid(8999)), /BATCH_NOT_FOUND/);
});

await test('the placements decide which formats a post may have', async () => {
  const formats = async (keys) => scalar('select alkhoyool_private.mk_formats($1)', [keys]);
  assert.deepEqual(await formats(['instagram_feed', 'instagram_story']), ['image', 'video']);
  assert.deepEqual(await formats(['instagram_feed', 'facebook_feed']), ['image', 'carousel', 'video']);
  assert.deepEqual(await formats(['instagram_reels', 'tiktok_feed']), ['video']);
  await as(U.manager);
  await assert.rejects(createWith('Carousel story', { placements: ['instagram_feed', 'instagram_story'], format: 'carousel' }), /FORMAT_NOT_ALLOWED carousel \(image\/video\)/);
  await assert.rejects(createWith('No slides', { placements: ['instagram_feed'], format: 'carousel' }), /SLIDES_REQUIRED 2-10/);
  await assert.rejects(createWith('Too many slides', { placements: ['instagram_feed', 'x_post'], format: 'carousel', slides: 5 }), /SLIDES_REQUIRED 2-4/);
  const reel = await createWith('Reel', { placements: ['instagram_reels'], format: 'video' });
  const row = (await q(`select c.format, c.slides, ct.key, c.data->'alk_steps'->0->'required_fields' as fields from mos_content c join mos_content_types ct on ct.id = c.content_type_id where c.id = $1`, [reel.id]))[0];
  assert.deepEqual([row.format, row.slides, row.key], ['video', null, 'video']);
  assert.ok(row.fields.includes('script'), 'a video asks the writer for a script');
});

await test('a carousel needs its slide count of images per shape', async () => {
  await as(U.manager);
  const out = await createWith('Carousel', { placements: ['instagram_feed'], format: 'carousel', slides: 3 });
  assert.equal(out.required_sizes[0].count, 3);
  assert.deepEqual(out.required_sizes[0].media, ['image']);
  await as(U.w1);
  const c = (await q('select updated_at from mos_content where id=$1', [out.id]))[0];
  await mk('content_save', { id: out.id, expected_updated_at: c.updated_at, confirm_caption: true, data: { headlines: 'H', caption: 'C', design_brief: 'B' } });
  await complete((await tasksOf(out.id))[0].id, 'submitted');
  await as(U.designer);
  await assert.rejects(mk('asset_attach', { id: out.id, file_id: await upload(U.designer, 1080, 1350, 'video'), role: 'final' }), /FILE_KIND_NOT_FORMAT video \(needed: image\)/);
  for (let i = 0; i < 2; i++) await mk('asset_attach', { id: out.id, file_id: await upload(U.designer, 1080, 1350), role: 'final' });
  const design = (await tasksOf(out.id)).find((t) => t.status === 'open');
  await assert.rejects(complete(design.id, 'submitted'), /SIZES_MISSING 4:5 \(≥1080px wide\) 2\/3/);
  await mk('asset_attach', { id: out.id, file_id: await upload(U.designer, 1080, 1350), role: 'final' });
  assert.ok((await complete(design.id, 'submitted')).opened_task_id);
});

await test('a story needs no caption, from writing to final approval', async () => {
  await as(U.manager);
  const out = await createWith('Story', { placements: ['instagram_story', 'snapchat_story'], format: 'image' });
  const steps = (await q(`select data->'alk_steps' as s from mos_content where id=$1`, [out.id]))[0].s;
  assert.ok(steps.every((st) => !(st.required_fields ?? []).includes('caption')), 'no step asks for a caption');
  const done = await walk(out.id, { data: { headlines: 'H', design_brief: 'B' }, confirm: false, files: [[1080, 1920]] });
  assert.equal(done.done, true);
  // A feed post still needs its caption, from the writing step on.
  await as(U.manager);
  const feed = await createWith('Feed', { placements: ['instagram_feed'], format: 'image' });
  await assert.rejects(walk(feed.id, { data: { headlines: 'H', design_brief: 'B' }, confirm: false, files: [[1080, 1350]] }), /REQUIRED_WRITING_MISSING Feed/);
});

await test('publishing is per placement, with its own files and caption', async () => {
  await as(U.manager);
  const out = await createWith('Feed and story', { placements: ['instagram_feed', 'instagram_story'], format: 'image' });
  await walk(out.id, { data: { headlines: 'H', caption: 'Launch caption', design_brief: 'B' }, files: [[1080, 1350], [1080, 1920]] });
  await as(U.manager);
  const when = '2027-01-10T07:00:00Z';
  await assert.rejects(mk('publication_schedule', { content_id: out.id, platform: 'instagram', scheduled_at: when }), /PLACEMENT_REQUIRED instagram_feed, instagram_story/);
  await assert.rejects(mk('publication_schedule', { content_id: out.id, platform: 'facebook', scheduled_at: when }), /PLATFORM_NOT_PLANNED facebook/);
  const story = await mk('publication_schedule', { content_id: out.id, platform: 'instagram', placement: 'instagram_story', scheduled_at: when });
  const feed = await mk('publication_schedule', { content_id: out.id, platform: 'instagram', placement: 'instagram_feed', scheduled_at: when });
  assert.notEqual(story.id, feed.id, 'each placement gets its own publication');
  await reset();
  const pubs = await q(`select p.id, p.placement, p.placement_variant, p.caption, f.height_px, cardinality(p.asset_ids) as files
    from mos_publications p join files f on f.id = p.file_id where p.content_id = $1 order by p.placement`, [out.id]);
  assert.deepEqual(pubs.map((p) => [p.placement, p.placement_variant, p.caption, p.height_px, p.files]),
    [['instagram_feed', 'feed', 'Launch caption', 1350, 1], ['instagram_story', 'story', null, 1920, 1]]);
  const snap = await scalar(`select alkhoyool_private.mk_placement_snapshot(e.snapshot) from alkhoyool_marketing_execution e where e.publication_id = $1`, [story.id]);
  assert.equal(snap.placement, 'instagram_story');
  assert.equal(snap.caption, null, 'a story is sent without a caption');
  assert.equal(snap.files.length, 1, 'only the story file is sent');
  assert.equal(await scalar(`select height_px from files where id = $1`, [snap.files[0].file_id]), 1920);
  // Rescheduling keeps the placement without naming it again.
  await as(U.manager);
  const again = await mk('publication_schedule', { content_id: out.id, platform: 'instagram', publication_id: story.id, scheduled_at: '2027-01-11T07:00:00Z' });
  assert.equal(again.id, story.id);
});

await test('a batch plans each post with its own format', async () => {
  await as(U.manager);
  const mixed = { ...plan, name: 'Formats', starts_on: '2026-11-29', ends_on: '2026-11-29', overrides: {},
    week: { 0: [{ placements: ['instagram_reels'], format: 'video' }, { placements: ['instagram_feed'], format: 'carousel', slides: 4 }] } };
  const p = await batch('preview', mixed);
  assert.deepEqual(p.items.map((i) => [i.format, i.slides]), [['video', null], ['carousel', 4]]);
  assert.equal(p.items[1].sizes[0].count, 4);
  await assert.rejects(batch('preview', { ...mixed, week: { 0: [{ placements: ['instagram_reels'] }] } }), /FORMAT_NOT_ALLOWED image \(video\) · 2026-11-29 #1/);
  await assert.rejects(batch('preview', { ...mixed, week: { 0: [{ placements: ['instagram_feed'], format: 'carousel' }] } }), /SLIDES_REQUIRED 2-10 · 2026-11-29 #1/);
  const out = await batch('create', mixed);
  const rows = await q(`select c.format, c.slides, ct.key from mos_content c join mos_content_types ct on ct.id = c.content_type_id where c.batch_id = $1 order by c.title`, [out.batch_id]);
  assert.deepEqual(rows.map((r) => [r.format, r.slides, r.key]), [['video', null, 'video'], ['carousel', 4, 'carousel']]);
});

console.log(`${passed} content planning checks passed`);

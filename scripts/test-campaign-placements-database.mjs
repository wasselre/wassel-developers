// Local PGlite checks for campaign placement keys (migration 20261128160000_campaign_placement_keys.sql):
// stored campaigns and presets lose the retired key "instagram_stories", campaigns and presets keep
// only catalogue keys, and a paid image post with feed and story placements in a campaign made the
// way the "New campaign" form makes it passes the placement and size guards up to final approval.
// Synthetic data only.
import assert from 'node:assert/strict';
import { marketingDatabase } from './lib/marketing-pglite.mjs';

const { db, q, scalar, as, reset, mk, access, role, typeId, tasksOf, U, uuid, PROJECT, PUBLISH, complete, read } = await marketingDatabase({ through: '_platform_first_formats.sql' });
const placementsOf = async (campaign) => scalar(`select requirements->'execution_settings'->'placements' from mos_campaigns where id=$1`, [campaign]);
const presetPlacements = async (preset) => scalar(`select settings->'placements' from app_marketing_presets where id=$1`, [preset]);
const leads = () => scalar(`select id from app_marketing_presets where key='leads'`);
const createWith = async (title, extra) => scalar('select public.app_marketing_content_create($1)', [JSON.stringify({ title, content_type_id: await typeId('post'), project_id: PROJECT, target_publish_at: PUBLISH, brief: 'Synthetic brief', ...extra })]);
let fileSeq = 0;
const upload = async (owner, width, height) => {
  const id = uuid(7000 + ++fileSeq);
  await db.query(`insert into files(id,uploaded_by_user_id,owner_user_id,original_name,mime_type,size_bytes,storage_path,kind,title,document_type,width_px,height_px)
    values($1,$2,$2,'f.jpg','image/jpeg',10,$3,'image','F','design',$4,$5)`, [id, owner, `${owner}/${id}.jpg`, width, height]);
  return id;
};
// Writing, design with the given final files, then both approvals.
const walk = async (content, files) => {
  await as(U.w1);
  const c = (await q('select updated_at from mos_content where id=$1', [content]))[0];
  await mk('content_save', { id: content, expected_updated_at: c.updated_at, confirm_caption: true, data: { headlines: 'H', caption: 'Synthetic caption', design_brief: 'B' } });
  await complete((await tasksOf(content)).find((t) => t.status === 'open').id, 'submitted');
  await as(U.designer);
  for (const [w, h] of files) await mk('asset_attach', { id: content, file_id: await upload(U.designer, w, h), role: 'final' });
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

// What a company may hold before the migration: rows saved by the old form, which sent "instagram_stories".
const OLD_CAMPAIGN = uuid(800), OLD_ODD = uuid(801), OLD_PRESET = uuid(802), OLD_OTHER = uuid(803);
const ws = await scalar(`select id from app_workspaces where kind='marketing'`);
await db.query(`insert into mos_campaigns(id,name,workspace_id,requirements) values
  ($1,'Old form campaign',$4,'{"preset_id":null,"execution_settings":{"objective":"leads","placements":["facebook_feed","instagram_stories","instagram_feed"]}}'),
  ($2,'Old campaign with a key outside the catalogue',$4,'{"execution_settings":{"placements":["instagram_stories","instagram_story","legacy_unknown"]}}'),
  ($3,'Campaign without the retired key',$4,'{"execution_settings":{"placements":["instagram_feed"]}}')`, [OLD_CAMPAIGN, OLD_ODD, OLD_OTHER, ws]);
await db.query(`insert into app_marketing_presets(id,key,name_ar,name_en,settings) values($1,'old-form','قالب قديم','Old preset','{"objective":"leads","placements":["instagram_stories","facebook_feed"],"daily_budget":100}')`, [OLD_PRESET]);
const untouched = await scalar(`select updated_at from mos_campaigns where id=$1`, [OLD_OTHER]);
await db.exec(read('_campaign_placement_keys.sql'));

await test('stored campaigns and presets carry the catalogue key after the migration, nothing else changes', async () => {
  assert.deepEqual(await placementsOf(OLD_CAMPAIGN), ['facebook_feed', 'instagram_story', 'instagram_feed']);
  assert.equal(await scalar(`select requirements->'execution_settings'->>'objective' from mos_campaigns where id=$1`, [OLD_CAMPAIGN]), 'leads');
  // A key the catalogue never had stays as it was: the backfill renames only, it does not judge.
  assert.deepEqual(await placementsOf(OLD_ODD), ['instagram_story', 'legacy_unknown']);
  assert.deepEqual(await placementsOf(OLD_OTHER), ['instagram_feed']);
  assert.equal(String(await scalar(`select updated_at from mos_campaigns where id=$1`, [OLD_OTHER])), String(untouched));
  assert.deepEqual(await presetPlacements(OLD_PRESET), ['instagram_story', 'facebook_feed']);
  assert.equal(await scalar(`select count(*)::int from mos_campaigns where requirements->'execution_settings'->'placements' ? 'instagram_stories'`), 0);
});

await test('the migration can run again without changing anything', async () => {
  const before = await q(`select id, requirements from mos_campaigns order by id`);
  await db.exec(read('_campaign_placement_keys.sql'));
  assert.deepEqual(await q(`select id, requirements from mos_campaigns order by id`), before);
});

let campaign;
await test('a campaign made with the form keys keeps instagram_story', async () => {
  await as(U.manager);
  campaign = (await mk('campaign_create', { name: 'Form campaign', project_id: PROJECT, preset_id: await leads(), confirmed: true,
    settings: { objective: 'leads', audience: '', daily_budget: 100, destination: 'instant_form', placements: ['instagram_feed', 'instagram_story', 'facebook_feed', 'facebook_story'] } })).id;
  assert.deepEqual(await placementsOf(campaign), ['instagram_feed', 'instagram_story', 'facebook_feed', 'facebook_story']);
});

await test('an app still sending the retired key gets the catalogue key, once', async () => {
  await as(U.manager);
  const id = (await mk('campaign_create', { name: 'Old app campaign', project_id: PROJECT, preset_id: await leads(), confirmed: true,
    settings: { daily_budget: 100, placements: ['facebook_feed', 'instagram_stories', 'instagram_story'] } })).id;
  assert.deepEqual(await placementsOf(id), ['facebook_feed', 'instagram_story']);
  // Presets are written directly here: the preset_save action itself fails before any write
  // (its ON CONFLICT (id) names the function's own variable id), a separate pre-existing fault.
  await reset();
  await db.query(`update app_marketing_presets set settings = settings || '{"placements":["instagram_stories","instagram_feed"]}' where id = $1`, [OLD_PRESET]);
  assert.deepEqual(await presetPlacements(OLD_PRESET), ['instagram_story', 'instagram_feed']);
  await db.query(`insert into app_marketing_presets(key,name_ar,name_en,settings) values('old-app','قالب','Old app preset','{"placements":["instagram_stories"]}')`);
  assert.deepEqual(await scalar(`select settings->'placements' from app_marketing_presets where key='old-app'`), ['instagram_story']);
});

await test('a campaign or preset naming a key outside the catalogue is refused', async () => {
  await as(U.manager);
  const before = await scalar('select count(*)::int from mos_campaigns');
  await assert.rejects(mk('campaign_create', { name: 'Bad', project_id: PROJECT, preset_id: await leads(), confirmed: true, settings: { daily_budget: 100, placements: ['instagram_feed', 'myspace_wall'] } }),
    /MARKETING:UNKNOWN_PLACEMENT myspace_wall/);
  await assert.rejects(mk('campaign_create', { name: 'Bad type', project_id: PROJECT, preset_id: await leads(), confirmed: true, settings: { daily_budget: 100, placements: ['instagram_feed', 7] } }),
    /MARKETING:UNKNOWN_PLACEMENT 7/);
  assert.equal(await scalar('select count(*)::int from mos_campaigns'), before);
  await reset();
  await assert.rejects(db.query(`insert into app_marketing_presets(key,name_ar,name_en,settings) values('bad','سيء','Bad','{"placements":["myspace_wall"]}')`), /MARKETING:UNKNOWN_PLACEMENT myspace_wall/);
  await assert.rejects(db.query(`update app_marketing_presets set settings = settings || '{"placements":["instagram_feed","myspace_wall"]}' where id = $1`, [OLD_PRESET]), /MARKETING:UNKNOWN_PLACEMENT myspace_wall/);
  // An unchanged list is not judged again, so an old row stays editable.
  await db.query(`update mos_campaigns set name = 'Renamed' where id = $1`, [OLD_ODD]);
  await db.query(`update mos_campaigns set requirements = requirements || '{"note":"kept"}' where id = $1`, [OLD_ODD]);
  assert.deepEqual(await placementsOf(OLD_ODD), ['instagram_story', 'legacy_unknown']);
  await assert.rejects(db.query(`update mos_campaigns set requirements = jsonb_set(requirements, '{execution_settings,placements}', '["instagram_feed","legacy_unknown"]') where id = $1`, [OLD_ODD]),
    /MARKETING:UNKNOWN_PLACEMENT legacy_unknown/);
});

await test('a paid image post with feed and story placements passes the placement and size guards', async () => {
  await as(U.manager);
  const out = await createWith('Feed and story ad', { purpose: 'paid', campaign_id: campaign, placements: ['instagram_feed', 'instagram_story'], format: 'image' });
  assert.equal(out.format, 'image');
  assert.deepEqual(out.required_sizes.map((s) => s.aspect).sort(), ['4:5', '9:16']);
  const done = await walk(out.id, [[1080, 1350], [1080, 1920]]);
  assert.equal(done.done, true);
  await reset();
  const finals = await q(`select f.width_px, f.height_px from mos_asset_links al join mos_assets a on a.id = al.asset_id join files f on f.id = a.file_id
    where al.content_id = $1 and al.role like 'final%' and al.superseded_at is null order by f.height_px`, [out.id]);
  assert.deepEqual(finals.map((f) => [f.width_px, f.height_px]), [[1080, 1350], [1080, 1920]]);
});

await test('without the story placement the vertical image is refused, which is what every form-made campaign hit', async () => {
  await as(U.manager);
  const feedOnly = (await mk('campaign_create', { name: 'Feed only', project_id: PROJECT, preset_id: await leads(), confirmed: true,
    settings: { daily_budget: 100, placements: ['instagram_feed', 'instagram_reels', 'facebook_feed'] } })).id;
  await assert.rejects(createWith('Story ad', { purpose: 'paid', campaign_id: feedOnly, placements: ['instagram_feed', 'instagram_story'], format: 'image' }),
    /PLACEMENT_NOT_IN_CAMPAIGN instagram_story/);
  await assert.rejects(createWith('Reels image', { purpose: 'paid', campaign_id: feedOnly, placements: ['instagram_feed', 'instagram_reels'], format: 'image' }),
    /FORMAT_NOT_ALLOWED image \(video\)/);
  const feed = await createWith('Feed ad', { purpose: 'paid', campaign_id: feedOnly, placements: ['instagram_feed'], format: 'image' });
  await assert.rejects(walk(feed.id, [[1080, 1350], [1080, 1920]]), /SIZE_NOT_REQUIRED 1080x1920/);
});

console.log(`${passed} campaign placement checks passed`);

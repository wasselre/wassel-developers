// Local PGlite checks for the Marketing "Save preset" action, public.app_marketing('preset_save', …).
// app_marketing declares "#variable_conflict use_variable", so its old "ON CONFLICT (id)" read "id" as the
// function's own variable and every save failed before writing ("no unique or exclusion constraint matching
// the ON CONFLICT specification"). 20261104200000_marketing_workspace.sql fixed it in place
// (ON CONFLICT ON CONSTRAINT app_marketing_presets_pkey). The shared harness stops at 20261019130000, so this
// check applies that migration's own edit, read from the file, exactly as its mw_patch does: the old text must
// appear once. Then a new preset is created, an existing one updated, and permissions still apply.
// Synthetic data only. Run: node scripts/test-preset-save-database.mjs
import assert from 'node:assert/strict';
import { marketingDatabase } from './lib/marketing-pglite.mjs';

const { db, q, scalar, as, reset, mk, access, role, U, uuid, PROJECT, read } = await marketingDatabase({ through: '_platform_first_formats.sql' });
const preset = async (id) => (await q('select key, name_ar, name_en, settings from app_marketing_presets where id=$1', [id]))[0];
const count = () => scalar('select count(*)::int from app_marketing_presets');

let passed = 0;
async function test(label, fn) {
  try { await fn(); await reset(); console.log('PASS ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label); console.error(e.message, e.where ?? ''); process.exit(1); }
}

await as(U.owner);
await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await access('member_save', { user_id: U.w1, role_ids: [await role('content_writer')] });
await reset();

await test('before 20261104200000 every save fails on the conflict target, writing nothing', async () => {
  const before = await count();
  await as(U.manager);
  await assert.rejects(mk('preset_save', { name_ar: 'قالب', name_en: 'Preset', settings: { daily_budget: 50 } }),
    /no unique or exclusion constraint matching the ON CONFLICT specification/);
  await reset();
  assert.equal(await count(), before);
});

await test('20261104200000 names the primary key, and its edit applies once to the function the chain leaves', async () => {
  const src = read('20261104200000_marketing_workspace.sql').replace(/\r/g, '');
  const at = src.indexOf('Saving a campaign preset never worked');
  assert.ok(at > 0, 'the preset edit is in 20261104200000');
  const quoted = (tag) => { const s = src.indexOf(tag, at) + tag.length; return src.slice(s, src.indexOf(tag, s)); };
  const [old, fixed] = [quoted('$o$'), quoted('$n$')];
  assert.match(old, /^ON CONFLICT \(id\) DO UPDATE/);
  assert.match(fixed, /^ON CONFLICT ON CONSTRAINT app_marketing_presets_pkey DO UPDATE/);
  assert.equal(await scalar(`select conname from pg_constraint where conrelid='public.app_marketing_presets'::regclass and contype='p'`), 'app_marketing_presets_pkey');
  const def = await scalar(`select pg_get_functiondef('public.app_marketing(text,jsonb)'::regprocedure)`);
  assert.equal(def.split(old).length - 1, 1, 'mw_patch requires the old text exactly once');
  await db.exec(def.replace(old, fixed));
});

let created;
await test('a new preset is saved the way the form sends it (no id, no key), always paused', async () => {
  const before = await count();
  await as(U.manager);
  assert.deepEqual(await mk('preset_save', { name_ar: 'عملاء الواجهة', name_en: 'Waterfront leads', settings: { objective: 'leads', daily_budget: 150, creation_status: 'ACTIVE' } }), {});
  await reset();
  assert.equal(await count(), before + 1);
  created = await scalar(`select id from app_marketing_presets where name_en='Waterfront leads'`);
  const row = await preset(created);
  assert.match(row.key, /^[0-9a-f-]{36}$/, 'a generated key');
  assert.equal(row.name_ar, 'عملاء الواجهة');
  assert.deepEqual(row.settings, { objective: 'leads', daily_budget: 150, creation_status: 'PAUSED' });
});

await test('saving with an existing id updates that preset in place and keeps its key', async () => {
  const before = await count();
  const { key } = await preset(created);
  await as(U.manager);
  await mk('preset_save', { id: created, key: 'ignored-on-update', name_ar: 'عملاء الواجهة البحرية', name_en: 'Waterfront leads (Q1)', settings: { objective: 'traffic', daily_budget: 90 } });
  await reset();
  assert.equal(await count(), before);
  assert.deepEqual(await preset(created), { key, name_ar: 'عملاء الواجهة البحرية', name_en: 'Waterfront leads (Q1)', settings: { objective: 'traffic', daily_budget: 90, creation_status: 'PAUSED' } });
});

await test('a seeded preset can be edited, and a campaign made from it uses the saved settings', async () => {
  const leads = await scalar(`select id from app_marketing_presets where key='leads'`);
  await as(U.manager);
  await mk('preset_save', { id: leads, name_ar: 'عملاء محتملون', name_en: 'Leads', settings: { objective: 'leads', audience: '', destination: 'instant_form', placements: ['instagram_feed'], daily_budget: 220 } });
  const campaign = (await mk('campaign_create', { name: 'From the edited preset', project_id: PROJECT, preset_id: leads, confirmed: true })).id;
  await reset();
  assert.equal((await preset(leads)).key, 'leads');
  const settings = await scalar(`select requirements->'execution_settings' from mos_campaigns where id=$1`, [campaign]);
  assert.equal(settings.daily_budget, 220);
  assert.deepEqual(settings.placements, ['instagram_feed']);
  assert.equal(settings.creation_status, 'PAUSED');
});

await test('a new preset may be given its own id and key', async () => {
  const id = uuid(880);
  await as(U.manager);
  await mk('preset_save', { id, key: 'open-house', name_ar: 'يوم مفتوح', name_en: 'Open house', settings: {} });
  await reset();
  assert.deepEqual(await preset(id), { key: 'open-house', name_ar: 'يوم مفتوح', name_en: 'Open house', settings: { creation_status: 'PAUSED' } });
});

await test('without campaigns.manage, or without a name, nothing is saved', async () => {
  const before = await q('select id, key, name_ar, name_en, settings from app_marketing_presets order by id');
  const change = { id: created, name_ar: 'تغيير', name_en: 'Changed', settings: { daily_budget: 1 } };
  await as(U.w1);
  await assert.rejects(mk('preset_save', change), /MARKETING:ACCESS_DENIED campaigns\.manage/);
  await as(U.outsider);
  await assert.rejects(mk('preset_save', { name_ar: 'غريب', name_en: 'Outsider', settings: {} }), /MARKETING:ACCESS_DENIED/);
  await db.exec(`SELECT set_config('test.auth_uid','${uuid(999)}',false)`);
  await assert.rejects(mk('preset_save', change), /MARKETING:ACCESS_DENIED/, 'a sign-in with no active person');
  await as(U.manager);
  await assert.rejects(mk('preset_save', { ...change, name_en: '   ' }), /MARKETING:NAME_REQUIRED/);
  await assert.rejects(mk('preset_save', { ...change, name_ar: '' }), /MARKETING:NAME_REQUIRED/);
  await reset();
  assert.deepEqual(await q('select id, key, name_ar, name_en, settings from app_marketing_presets order by id'), before);
});

console.log(`${passed} preset save checks passed`);

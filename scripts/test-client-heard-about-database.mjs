// Local PGlite checks for 20261215110000 (Saad, 13 Dec 2026): "How did you hear about us?" on a client. On every migration
// of the repository (lib/all-migrations-database.mjs). Synthetic data only; nothing is sent.
// Run with: node scripts/test-client-heard-about-database.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { allMigrationsDatabase } = await import('./lib/all-migrations-database.mjs');
const db = await allMigrationsDatabase();

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), manager: uuid(2), yusuf: uuid(4), nora: uuid(5), viewer: uuid(6), outsider: uuid(8) };
const reset = () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`);
const as = async (user, run) => { await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false)`); try { return await run(); } finally { await reset(); } };
await db.exec(`SET session_replication_role = replica`);
for (const [who, id] of Object.entries(U)) {
  await q('insert into auth.users(id,email) values($1,$2)', [id, `${who}@example.test`]);
  await q('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,(select id from profiles limit 1)) on conflict (id) do nothing', [id, who, `${who}@example.test`]);
}
await db.exec(`SET session_replication_role = DEFAULT`);
await q('insert into app_system_owners(user_id) values($1) on conflict do nothing', [U.owner]);
const SALES = await scalar(`select id from app_workspaces where kind='sales'`);
const CLIENTS = await scalar(`select id from models where name='clients'`);
const role = (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
const access = (action, payload) => as(U.owner, () => scalar('select public.app_access_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]));
await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
for (const who of ['yusuf', 'nora']) await access('member_save', { user_id: U[who], role_ids: [await role('agent')] });
await access('role_save', { name_en: 'Looks only', name_ar: 'Looks only', permissions: [{ key: 'clients.view', scope: 'all' }] });
await access('member_save', { user_id: U.viewer, role_ids: [await scalar(`select id from app_workspace_roles where workspace_id=$1 and name_en='Looks only'`, [SALES])] });

const ANSWERS = ['exhibition', 'billboard', 'referral', 'ad', 'broker', 'other'];
let seq = 0;
const phone = () => `9665${String(13000000 + (seq += 1))}`;
/** The save every screen uses. */
const save = (user, data, id = null, version = null) => {
  const key = id ?? uuid(5000 + (seq += 1));
  return as(user, () => scalar('select public.record_save($1,$2,$3,$4,$5)', [CLIENTS, key, JSON.stringify(data), null, version])).then(() => key);
};
const row = async (id) => (await q('select data, version from records where id=$1', [id]))[0];
const client = (extra = {}) => ({ client_name: 'Synthetic', phone_number: `+${phone()}`, creation_source: 'manual', initial_action: 'none', ...extra });

let passed = 0;
const test = async (label, body) => { try { await body(); passed += 1; console.log('ok', label); } catch (e) { console.error('FAIL', label); console.error(e.message, e.where ?? ''); process.exit(1); } };

await test('the field stands beside the sources, with its six answers in both languages; running it again changes nothing', async () => {
  const sections = () => scalar(`select schema->'sections' from models where id=$1`, [CLIENTS]);
  const before = await sections();
  const home = before.find((s) => s.fields.some((f) => f.name === 'client_sources'));
  const field = home.fields.find((f) => f.name === 'heard_about_us');
  assert.equal(field.type, 'dropdown'); assert.equal(field.required, false); assert.equal(field.section_id, home.id);
  assert.deepEqual([field.label_ar, field.label_en], ['كيف عرفت عنا؟', 'How did you hear about us?']);
  assert.deepEqual(field.options.map((o) => o.value), ANSWERS);
  assert.deepEqual(field.options.map((o) => o.label_ar), ['معرض', 'لوحة', 'توصية', 'إعلان', 'وسيط', 'غيره']);
  await db.exec(readFileSync('supabase/migrations/20261215110000_client_heard_about.sql', 'utf8'));
  assert.deepEqual(await sections(), before);
});

await test('a company that renamed its sections gets the field in the right one', async () => {
  const sql = readFileSync('supabase/migrations/20261215110000_client_heard_about.sql', 'utf8').replace(/^BEGIN;|^COMMIT;/gm, '');
  await db.exec('BEGIN');
  try {
    const schema = await scalar('select schema from models where id=$1', [CLIENTS]);
    const home = schema.sections.find((s) => s.fields.some((f) => f.name === 'client_sources'));
    home.label_en = 'Our clients'; home.fields = home.fields.filter((f) => f.name !== 'heard_about_us');
    await q('update models set schema=$2 where id=$1', [CLIENTS, JSON.stringify(schema)]);
    await db.exec(sql);
    const after = await scalar(`select schema->'sections' from models where id=$1`, [CLIENTS]);
    assert.equal(after.length, schema.sections.length, 'no new section');
    assert.ok(after.find((s) => s.label_en === 'Our clients').fields.some((f) => f.name === 'heard_about_us'));
  } finally { await db.exec('ROLLBACK'); }
});

await test('each answer is kept apart from how the client was added and from the sources', async () => {
  for (const answer of ANSWERS) {
    const { data } = await row(await save(U.yusuf, client({ heard_about_us: answer, creation_source: 'walk_in_visit', client_sources: ['walk_in_visit'] })));
    assert.deepEqual([data.heard_about_us, data.creation_source, data.client_sources], [answer, 'walk_in_visit', ['walk_in_visit']]);
  }
});

await test('no answer: the client is saved, and nothing is filled in', async () => {
  const { data } = await row(await save(U.yusuf, client()));
  assert.equal('heard_about_us' in data, false);
  assert.equal(data.creation_source, 'manual');
});

await test('"broker" is an answer only: no registration and no commission', async () => {
  const tables = (await q(`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relname like 'app_broker%'`)).map((t) => t.relname);
  assert.ok(tables.length > 0);
  const count = async () => { const out = {}; for (const t of tables) out[t] = await scalar(`select count(*)::int from ${t}`); return out; };
  const before = await count();
  await save(U.yusuf, client({ heard_about_us: 'broker' }));
  assert.deepEqual(await count(), before);
});

await test('the answer changes later on the client\'s page, and the change is in the history', async () => {
  const id = await save(U.yusuf, client({ heard_about_us: 'billboard' }));
  const now = await row(id);
  await save(U.yusuf, { ...now.data, heard_about_us: 'referral' }, id, now.version);
  assert.equal((await row(id)).data.heard_about_us, 'referral');
  const [change] = await q(`select before, after from app_record_history where record_id=$1 and 'heard_about_us' = any(changed) and before ? 'heard_about_us' order by id desc limit 1`, [id]);
  assert.deepEqual([change.before.heard_about_us, change.after.heard_about_us], ['billboard', 'referral']);
});

await test('who may not: a person who only looks, a colleague without the client, and a person outside Sales', async () => {
  const id = await save(U.yusuf, client({ heard_about_us: 'billboard' }));
  const now = await row(id);
  for (const who of ['viewer', 'nora', 'outsider']) {
    await assert.rejects(save(U[who], { ...now.data, heard_about_us: 'ad' }, id, now.version), /Permission|permission|denied|membership/, who);
  }
  await assert.rejects(save(U.viewer, client({ heard_about_us: 'ad' })), /Permission|permission/);
  assert.equal((await row(id)).data.heard_about_us, 'billboard');
});

await test('two people at once: the second is told the client changed', async () => {
  const id = await save(U.yusuf, client());
  const now = await row(id);
  await save(U.yusuf, { ...now.data, heard_about_us: 'exhibition' }, id, now.version);
  await assert.rejects(save(U.manager, { ...now.data, heard_about_us: 'other' }, id, now.version), /version_mismatch/);
  assert.equal((await row(id)).data.heard_about_us, 'exhibition');
});

await test('a client from a paid ad keeps the ad, and calls and WhatsApp write what they wrote before', async () => {
  const number = phone();
  const event = (key, source, extra = {}) => scalar('select app_private.sales_intake($1,$2,$3)', [key, source, JSON.stringify({ phone: number, at: new Date().toISOString(), ...extra })]);
  const id = await event('synthetic:1', 'whatsapp_ad', { ad_id: '120200000000000001' });
  const first = await row(id);
  assert.deepEqual([first.data.creation_source, first.data.client_sources, first.data.original_ad_id, 'heard_about_us' in first.data], ['whatsapp_ad', ['whatsapp_ad'], '120200000000000001', false]);
  await save(U.manager, { ...first.data, heard_about_us: 'billboard' }, id, first.version);
  await event('synthetic:2', 'whatsapp');
  const { data } = await row(id);
  assert.deepEqual([data.creation_source, data.client_sources, data.original_ad_id, data.heard_about_us], ['whatsapp_ad', ['whatsapp_ad'], '120200000000000001', 'billboard']);
  const now = await row(id);
  await assert.rejects(save(U.manager, { ...now.data, original_ad_id: null }, id, now.version), /attribution is immutable/);
});

await test('the migration touches no client', async () => {
  const all = () => q('select id, version, updated_at, data from records where model_id=$1 order by id', [CLIENTS]);
  const before = await all();
  assert.ok(before.some((r) => !('heard_about_us' in r.data)));
  await db.exec(readFileSync('supabase/migrations/20261215110000_client_heard_about.sql', 'utf8'));
  assert.deepEqual(await all(), before);
});

console.log(`${passed} checks passed`);
process.exit(0);

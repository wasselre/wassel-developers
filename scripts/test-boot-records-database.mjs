// Local PGlite checks for 20261018234500 (2026-10-18): records_boot leaves the
// server-only keys out of login reads, and a save that leaves them out keeps
// the stored values. Synthetic data only. Run: node scripts/test-boot-records-database.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const SERVER_KEYS = ['source_import', 'source_import_hash', 'maqsam_payload'];
const db = new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA alkhoyool_private;
GRANT USAGE ON SCHEMA public, auth, alkhoyool_private TO anon, authenticated, service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid',true),'')::uuid $$;
CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE NOT NULL);
CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), model_id uuid NOT NULL REFERENCES models, data jsonb NOT NULL,
  created_by_user_id uuid, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), version int NOT NULL DEFAULT 1);
ALTER TABLE public.records ENABLE ROW LEVEL SECURITY;
-- Shape of production: everyone signed in may hold the table privilege; rows are
-- limited by policy (here: an owner sees all, anyone else only rows they own).
GRANT ALL ON public.records TO anon, authenticated, service_role;
GRANT SELECT ON public.models TO anon, authenticated, service_role;
CREATE POLICY owner_all ON public.records FOR ALL TO authenticated
  USING (auth.uid() = '00000000-0000-4000-8000-000000000001') WITH CHECK (auth.uid() = '00000000-0000-4000-8000-000000000001');
CREATE POLICY own_rows ON public.records FOR ALL TO authenticated
  USING (created_by_user_id = auth.uid()) WITH CHECK (created_by_user_id = auth.uid());
-- Production triggers this must run before / alongside.
CREATE FUNCTION public.records_bump_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF OLD.version = NEW.version THEN NEW.version := OLD.version + 1; END IF; RETURN NEW; END $$;
CREATE TRIGGER records_bump_version_trigger BEFORE UPDATE ON public.records FOR EACH ROW EXECUTE FUNCTION records_bump_version();
CREATE TABLE public.probe(seen boolean);
GRANT ALL ON public.probe TO authenticated;
CREATE FUNCTION public.probe_trigger() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN INSERT INTO public.probe VALUES (NEW.data ? 'source_import'); RETURN NEW; END $$;
-- Sorts right after the new trigger, like aa_alk_appointment_time in production.
CREATE TRIGGER aa_probe BEFORE UPDATE ON public.records FOR EACH ROW EXECUTE FUNCTION probe_trigger();
-- record_save's write, as in production (whole data replaced on conflict).
CREATE FUNCTION public.record_save(p_model_id uuid, p_id uuid, p_data jsonb) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  INSERT INTO records (id, model_id, data) VALUES (p_id, p_model_id, p_data)
  ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now() RETURNING id $$;
GRANT EXECUTE ON FUNCTION public.record_save(uuid, uuid, jsonb) TO authenticated;
`);

const file = readdirSync('supabase/migrations').find((n) => n.endsWith('_alkhoyool_boot_records_slim.sql'));
const sql = readFileSync('supabase/migrations/' + file, 'utf8');
await db.exec(sql);

const OWNER = '00000000-0000-4000-8000-000000000001';
const REP = '00000000-0000-4000-8000-000000000002';
const q = async (text, args = []) => (await db.query(text, args)).rows;
const one = async (text, args = []) => (await q(text, args))[0];
const asUser = async (user, fn) => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await fn(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const model = async (name) => (await one('insert into models(name) values($1) returning id', [name])).id;
const CLIENTS = await model('clients');
const OPTIONS = await model('client_property_options');
const CALLS = await model('phone_calls');
const insert = async (modelId, data, createdBy = OWNER) =>
  (await one('insert into records(model_id, data, created_by_user_id) values($1,$2,$3) returning id', [modelId, JSON.stringify(data), createdBy])).id;
const stored = async (id) => (await one('select data, version from records where id=$1', [id]));
const boot = async (id) => (await one('select data, version from records_boot where id=$1', [id]));

const importInfo = { file: 'clients-2026-08.xlsx', row: 12, raw: { 'اسم العميل': 'عميل تجريبي', phone: '0500000000' } };
const client = await insert(CLIENTS, { client_name: 'Synthetic client', notes: [{ text: 'first call' }], source_import: importInfo, tags: ['a'] });
const option = await insert(OPTIONS, { client_id: client, status: 'interested', source_import_hash: 'abc123' });
const call = await insert(CALLS, { call_id: 'c1', maqsam_payload: { segments: [1, 2, 3] }, maqsam_segments: '[{"t":1}]', transcription_text: 'hello' });
const plain = await insert(CLIENTS, { client_name: 'No import' }, REP);

let passed = 0;
async function test(label, body) {
  try { await body(); console.log('PASS ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label); console.error(e); process.exit(1); }
}

await test('records_boot leaves out exactly the server-only keys', async () => {
  for (const id of [client, option, call, plain]) {
    const full = (await stored(id)).data;
    const slim = (await boot(id)).data;
    const expected = Object.fromEntries(Object.entries(full).filter(([k]) => !SERVER_KEYS.includes(k)));
    assert.deepEqual(slim, expected);
  }
  assert.equal((await boot(call)).data.maqsam_segments, '[{"t":1}]', 'maqsam_segments is a field and stays');
  const counts = await one('select (select count(*) from records)::int a, (select count(*) from records_boot)::int b');
  assert.equal(counts.a, counts.b);
});

await test('a browser save without source_import keeps it (record_save)', async () => {
  const before = await stored(client);
  const sent = { ...(await boot(client)).data, client_name: 'Renamed' };
  assert.equal('source_import' in sent, false);
  await asUser(OWNER, () => q('select public.record_save($1,$2,$3)', [CLIENTS, client, JSON.stringify(sent)]));
  const after = await stored(client);
  assert.deepEqual(after.data.source_import, importInfo);
  assert.equal(after.data.client_name, 'Renamed');
  assert.deepEqual(after.data.notes, [{ text: 'first call' }]);
  assert.equal(after.version, before.version + 1);
});

await test('every BEFORE UPDATE trigger after it sees the kept key', async () => {
  await q('delete from probe');
  await q('update records set data = $2 where id = $1', [client, JSON.stringify((await boot(client)).data)]);
  assert.deepEqual((await q('select seen from probe')).map((r) => r.seen), [true]);
});

await test('a direct update by a signed-in user keeps source_import_hash and maqsam_payload', async () => {
  for (const [id, key] of [[option, 'source_import_hash'], [call, 'maqsam_payload']]) {
    const before = (await stored(id)).data[key];
    const sent = { ...(await boot(id)).data, edited: true };
    await asUser(OWNER, () => q('update records set data = $2 where id = $1', [id, JSON.stringify(sent)]));
    const after = (await stored(id)).data;
    assert.deepEqual(after[key], before);
    assert.equal(after.edited, true);
  }
});

await test('a key that is sent is written as sent, including null', async () => {
  await q('update records set data = data || $2 where id = $1', [client, JSON.stringify({ source_import: { file: 'second.xlsx' } })]);
  assert.deepEqual((await stored(client)).data.source_import, { file: 'second.xlsx' });
  await q('update records set data = data || $2 where id = $1', [client, JSON.stringify({ source_import: null })]);
  assert.equal((await stored(client)).data.source_import, null);
  assert.equal('source_import' in (await stored(client)).data, true);
  // A null that was stored is also kept when the key is left out.
  await q('update records set data = $2 where id = $1', [client, JSON.stringify({ client_name: 'Again' })]);
  assert.equal('source_import' in (await stored(client)).data, true);
});

await test('rows without the keys are untouched; updates of other columns do not fire it', async () => {
  await q('update records set data = $2 where id = $1', [plain, JSON.stringify({ client_name: 'Still no import' })]);
  assert.deepEqual((await stored(plain)).data, { client_name: 'Still no import' });
  await q('update records set version = version where id = $1', [option]);
  assert.equal((await stored(option)).data.source_import_hash, 'abc123');
});

await test('a deliberate server cleanup can remove them', async () => {
  await q('begin');
  await q(`set local alkhoyool.drop_server_keys = 'on'`);
  await q('update records set data = data - $2::text where id = $1', [call, 'maqsam_payload']);
  await q('commit');
  assert.equal('maqsam_payload' in (await stored(call)).data, false);
  // The setting was local to that transaction.
  await q('update records set data = data || $2 where id = $1', [call, JSON.stringify({ maqsam_payload: { again: true } })]);
  await q('update records set data = data - $2::text where id = $1', [call, 'maqsam_payload']);
  assert.deepEqual((await stored(call)).data.maqsam_payload, { again: true });
});

await test('row security applies to records_boot as to records', async () => {
  const seen = async (user) => asUser(user, async () => ({
    records: (await q('select id from records order by id')).map((r) => r.id),
    boot: (await q('select id from records_boot order by id')).map((r) => r.id),
  }));
  const owner = await seen(OWNER);
  assert.equal(owner.boot.length, 4);
  assert.deepEqual(owner.boot, owner.records);
  const rep = await seen(REP);
  assert.deepEqual(rep.boot, [plain]);
  assert.deepEqual(rep.boot, rep.records);
  const nobody = await seen('00000000-0000-4000-8000-000000000009');
  assert.deepEqual(nobody.boot, []);
});

await test('records_boot is read-only for the app and closed to anon', async () => {
  await db.exec('SET ROLE anon');
  try { await assert.rejects(q('select id from records_boot'), /permission denied/); }
  finally { await db.exec('RESET ROLE'); }
  await asUser(OWNER, async () => {
    await assert.rejects(q('delete from records_boot where id = $1', [plain]), /permission denied/);
    await assert.rejects(q('update records_boot set version = 9 where id = $1', [plain]), /permission denied/);
  });
  assert.equal((await stored(plain)).version > 0, true);
});

await test('the trigger function cannot be called directly by the app', async () => {
  const grants = await q(`select grantee from information_schema.routine_privileges
    where routine_schema = 'alkhoyool_private' and routine_name = 'keep_server_keys' and grantee in ('anon','authenticated','PUBLIC')`);
  assert.deepEqual(grants, []);
});

await test('the view and the trigger list the same keys', async () => {
  const def = (await one(`select pg_get_viewdef('public.records_boot'::regclass, true) as d`)).d;
  for (const key of SERVER_KEYS) {
    assert.match(def, new RegExp(key));
    assert.match(sql, new RegExp(`'${key}'`));
  }
});

// ─── 20261020170000: display-only keys leave the login rows ─────────────────
// clients.notes, phone_calls.maqsam_segments and phone_calls.transcription_text
// are left out of records_boot too; saves keep them; clients' notes only gain
// entries.
const notesFile = readdirSync('supabase/migrations').find((n) => n.endsWith('_alkhoyool_boot_records_notes.sql'));
const notesSql = readFileSync('supabase/migrations/' + notesFile, 'utf8');
await db.exec(notesSql);
const SLIM = { clients: ['notes'], phone_calls: ['maqsam_segments', 'transcription_text'] };
const UNITS = await model('units');
const note = (id, text) => ({ id, text, author_id: null, created_at: `2026-10-0${id.length}T10:00:00.000Z` });
const n1 = note('n1', 'first call'), n2 = note('n22', 'second call'), n3 = note('n333', 'third call');
const client2 = await insert(CLIENTS, { client_name: 'Client with notes', notes: [n1, n2], source_import: importInfo, tags: ['b'] });
const call2 = await insert(CALLS, { call_id: 'c2', maqsam_segments: '[{"t":2}]', transcription_text: 'مرحبا', ai_summary: 'short', maqsam_payload: { x: 1 } });
const unit = await insert(UNITS, { unit_code: 'A-1', notes: 'unit notes stay' });
const noNotes = await insert(CLIENTS, { client_name: 'Never had notes' });

await test('records_boot leaves out clients notes and the two call transcripts, and only those', async () => {
  for (const [id, name] of [[client2, 'clients'], [call2, 'phone_calls'], [unit, 'units'], [noNotes, 'clients'], [option, 'client_property_options']]) {
    const full = (await stored(id)).data;
    const drop = [...SERVER_KEYS, ...(SLIM[name] ?? [])];
    const expected = Object.fromEntries(Object.entries(full).filter(([k]) => !drop.includes(k)));
    assert.deepEqual((await boot(id)).data, expected, name);
  }
  assert.equal((await boot(unit)).data.notes, 'unit notes stay');
  assert.equal((await boot(call2)).data.ai_summary, 'short');
});

await test('a save from the slim row keeps notes, segments and transcript (record_save and a direct update)', async () => {
  const sent = { ...(await boot(client2)).data, client_name: 'Renamed again' };
  assert.equal('notes' in sent, false);
  await asUser(OWNER, () => q('select public.record_save($1,$2,$3)', [CLIENTS, client2, JSON.stringify(sent)]));
  assert.deepEqual((await stored(client2)).data.notes, [n1, n2]);
  assert.equal((await stored(client2)).data.client_name, 'Renamed again');
  const call = { ...(await boot(call2)).data, reviewed: true };
  await asUser(OWNER, () => q('update records set data = $2 where id = $1', [call2, JSON.stringify(call)]));
  const after = (await stored(call2)).data;
  assert.equal(after.maqsam_segments, '[{"t":2}]');
  assert.equal(after.transcription_text, 'مرحبا');
  assert.deepEqual(after.maqsam_payload, { x: 1 });
  assert.equal(after.reviewed, true);
});

await test('clients notes only gain entries: a slim or stale writer adds a note and drops none', async () => {
  // A writer that only knew its own new note (slim row, or an older app version).
  await q('update records set data = data - $3::text || $2 where id = $1', [client2, JSON.stringify({ notes: [n3] }), 'notes']);
  assert.deepEqual((await stored(client2)).data.notes, [n1, n2, n3]);
  // A stale copy (missing n2) plus nothing new: nothing is dropped.
  await q('update records set data = jsonb_set(data, $2, $3) where id = $1', [client2, '{notes}', JSON.stringify([n1])]);
  assert.deepEqual((await stored(client2)).data.notes, [n1, n2, n3]);
  // Empty, null or not an array: the stored entries stay.
  for (const value of [[], null, 'text']) {
    await q('update records set data = jsonb_set(data, $2, $3) where id = $1', [client2, '{notes}', JSON.stringify(value)]);
    assert.deepEqual((await stored(client2)).data.notes, [n1, n2, n3], JSON.stringify(value));
  }
  // The full list in another order, with one entry rewritten: stored order, written copy, no duplicates.
  const n2b = { ...n2, text: 'second call (edited)' };
  await q('update records set data = jsonb_set(data, $2, $3) where id = $1', [client2, '{notes}', JSON.stringify([n3, n2b, n1])]);
  assert.deepEqual((await stored(client2)).data.notes, [n1, n2b, n3]);
  // An entry without an id is added once.
  const bare = { text: 'no id' };
  await q('update records set data = jsonb_set(data, $2, $3) where id = $1', [client2, '{notes}', JSON.stringify([bare])]);
  await q('update records set data = jsonb_set(data, $2, $3) where id = $1', [client2, '{notes}', JSON.stringify([bare])]);
  assert.deepEqual((await stored(client2)).data.notes, [n1, n2b, n3, bare]);
});

await test('a client without notes gets the notes it is sent; notes of other models are written as sent', async () => {
  await q('update records set data = data || $2 where id = $1', [noNotes, JSON.stringify({ notes: [n1] })]);
  assert.deepEqual((await stored(noNotes)).data.notes, [n1]);
  await q('update records set data = data || $2 where id = $1', [unit, JSON.stringify({ notes: 'replaced' })]);
  assert.equal((await stored(unit)).data.notes, 'replaced');
  await q('update records set data = data - $2::text where id = $1', [unit, 'notes']);
  assert.equal('notes' in (await stored(unit)).data, false, 'a units note left out is not kept');
});

await test('the trigger knows the model even when the writer cannot read models', async () => {
  await db.exec(`ALTER TABLE public.models ENABLE ROW LEVEL SECURITY;`);
  try {
    await asUser(OWNER, async () => {
      assert.deepEqual(await q('select id from models'), []);
      await q('update records set data = $2 where id = $1', [client2, JSON.stringify({ client_name: 'No model visible' })]);
    });
    assert.deepEqual((await stored(client2)).data.notes, [n1, { ...n2, text: 'second call (edited)' }, n3, { text: 'no id' }]);
  } finally {
    await db.exec(`ALTER TABLE public.models DISABLE ROW LEVEL SECURITY;`);
  }
});

await test('a deliberate server cleanup can still remove notes', async () => {
  await q('begin');
  await q(`set local alkhoyool.drop_server_keys = 'on'`);
  await q('update records set data = jsonb_set(data, $2, $3) where id = $1', [client2, '{notes}', JSON.stringify([n1])]);
  await q('commit');
  assert.deepEqual((await stored(client2)).data.notes, [n1]);
});

await test('the browser and the migration list the same display-only keys', async () => {
  const src = readFileSync('src/lib/bootRecords.ts', 'utf8');
  for (const [name, keys] of Object.entries(SLIM)) {
    assert.match(src, new RegExp(`${name}: \\[${keys.map((k) => `'${k}'`).join(', ')}\\]`));
    assert.match(notesSql, new RegExp(`'\\{source_import,source_import_hash,maqsam_payload,${keys.join(',')}\\}'`));
    assert.match(notesSql, new RegExp(`keys \\|\\| ARRAY\\[${keys.map((k) => `'${k}'`).join(', ')}\\]`));
  }
});

console.log(`${passed} boot-records checks passed.`);

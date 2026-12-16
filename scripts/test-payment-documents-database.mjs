// Payment account documents (20261228600000_payment_account_documents.sql) on real PostgreSQL (PGlite): the migration
// twice, the two keys and who gets them, row security and column grants, refusals without the keys, masking of personal
// data in every read, service-role-only writes and provider answers, and that a file id or path from elsewhere opens
// nothing. Stand-ins only for what its functions read elsewhere (users, access helpers, storage tables).
// Synthetic data only (made-up people and IBAN): no environment files, remote database or provider calls.
// Run with: node scripts/test-payment-documents-database.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const MIGRATION = readFileSync(new URL('../supabase/migrations/20261228600000_payment_account_documents.sql', import.meta.url), 'utf8');
const db = new PGlite();
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const refusal = async (sql, args, code) => {
  try { await q(sql, args); } catch (e) { assert.equal(e.code, code, `expected ${code}, got ${e.code}: ${e.message}`); return e; }
  assert.fail(`expected ${code}`);
};
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; }
};

const OWNER = '10000000-0000-4000-8000-000000000001';
const OWNER_AUTH = '20000000-0000-4000-8000-000000000001';
const VIEWER = '10000000-0000-4000-8000-000000000002';
const VIEWER_AUTH = '20000000-0000-4000-8000-000000000002';
const AGENT = '10000000-0000-4000-8000-000000000003';
const AGENT_AUTH = '20000000-0000-4000-8000-000000000003';
const MERCHANT = '7d3c1a52-0f43-4b8e-9a51-6f2d8c4e1b90';
const FOREIGN_DOC = '99999999-0000-4000-8000-000000000009';
// Made-up values only: a made-up IBAN, made-up ID and mobile.
const IBAN = 'SA11' + '00000000000000012345';
const OWNER_ID = { id: '1000000017', date_of_birth: '1990-01-01', mobile: '0500000017' };

try {
await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE SCHEMA auth; CREATE SCHEMA app_private; CREATE SCHEMA storage;
 GRANT USAGE ON SCHEMA public, app_private, storage TO authenticated, service_role;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
 CREATE TABLE public.users(id uuid PRIMARY KEY, auth_uid uuid, is_active boolean DEFAULT true, name_ar text, name_en text);
 CREATE FUNCTION app_private.app_user_id() RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM public.users WHERE auth_uid = auth.uid() AND is_active LIMIT 1 $$;
 -- Which Technical keys each person holds (the roles' result), read by both access helpers.
 CREATE TABLE app_private.test_keys(user_id uuid, key text);
 CREATE FUNCTION app_private.workspace_of_kind(p_kind text) RETURNS uuid LANGUAGE sql AS $$ SELECT '50000000-0000-4000-8000-000000000001'::uuid $$;
 CREATE FUNCTION app_private.user_scope(p_workspace uuid, p_user uuid, p_key text) RETURNS text LANGUAGE sql AS $$
   SELECT CASE WHEN EXISTS (SELECT 1 FROM app_private.test_keys k WHERE k.user_id = p_user AND k.key = p_key) THEN 'all' ELSE 'none' END $$;
 CREATE FUNCTION app_private.has(p_kind text, p_key text) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
   SELECT p_kind = 'technical' AND app_private.user_scope(NULL, app_private.app_user_id(), p_key) <> 'none' $$;
 GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app_private TO authenticated;
 CREATE TABLE app_permission_catalog(key text PRIMARY KEY, workspace_kind text, scoped boolean, external boolean, label_en text, label_ar text, sort int);
 CREATE TABLE app_workspaces(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text);
 CREATE TABLE app_workspace_roles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid REFERENCES app_workspaces, key text);
 CREATE TABLE app_workspace_role_permissions(role_id uuid REFERENCES app_workspace_roles, permission_key text, scope text, PRIMARY KEY(role_id, permission_key));
 -- Storage as Supabase has it: row security on objects, signed-in people granted the table, policies decide.
 CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
 CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text);
 ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
 GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated;
 GRANT ALL ON storage.objects TO service_role;
 -- Another feature's open policy elsewhere in the same storage: it must not reach the payment bucket.
 CREATE POLICY other_bucket_read ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'company-profile');
 -- The Company profile's row, with only the two numbers this reads (made-up values; no VAT number yet).
 CREATE TABLE public.app_company_profile(id boolean PRIMARY KEY DEFAULT true, commercial_registration text NOT NULL DEFAULT '', vat_number text NOT NULL DEFAULT '');
 INSERT INTO public.app_company_profile(commercial_registration) VALUES (' 7000000001 ');
 -- The repository's system alert (level zero), as it is.
 CREATE TABLE public.system_alerts(id bigserial PRIMARY KEY, kind text NOT NULL, severity text NOT NULL DEFAULT 'warning', detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz DEFAULT now());
 CREATE FUNCTION app_private.lz_alert(p_kind text, p_severity text, p_detail jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
 BEGIN INSERT INTO public.system_alerts(kind, severity, detail) VALUES (p_kind, p_severity, coalesce(p_detail, '{}'::jsonb)); END $$;
`);
await db.exec(`
 INSERT INTO users(id, auth_uid, name_ar, name_en) VALUES ('${OWNER}', '${OWNER_AUTH}', 'مالكة تجريبية', 'Test owner'),
   ('${VIEWER}', '${VIEWER_AUTH}', NULL, 'Test viewer'), ('${AGENT}', '${AGENT_AUTH}', 'وكيل تجريبي', NULL);
 INSERT INTO app_workspaces(id, kind) VALUES ('50000000-0000-4000-8000-000000000001', 'technical'), ('50000000-0000-4000-8000-000000000002', 'sales');
 INSERT INTO app_workspace_roles(id, workspace_id, key) VALUES
  ('60000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 'admin'),
  ('60000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000001', 'viewer'),
  ('60000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000002', 'manager');
 INSERT INTO app_workspace_role_permissions VALUES
  ('60000000-0000-4000-8000-000000000001', 'billing.pay', 'all'),
  ('60000000-0000-4000-8000-000000000002', 'jobs.view', 'all'),
  -- A Sales role with a key of the same name must not count: only Technical roles that pay.
  ('60000000-0000-4000-8000-000000000003', 'billing.pay', 'all');
 INSERT INTO storage.objects(bucket_id, name) VALUES ('payment-documents', '${FOREIGN_DOC}/aaaaaaaa-0000-4000-8000-000000000001.pdf'),
   ('company-profile', 'logo.png');
`);
await db.exec(MIGRATION);
await db.exec(MIGRATION);

const as = async (uid) => db.query(`SELECT set_config('test.uid', $1, false)`, [uid ?? '']);
const keys = async (user, list) => {
  await db.query(`DELETE FROM app_private.test_keys WHERE user_id = $1`, [user]);
  for (const key of list) await db.query(`INSERT INTO app_private.test_keys VALUES ($1, $2)`, [user, `payments.documents.${key}`]);
};
const asRole = async (role, fn) => { await db.exec(`SET ROLE ${role}`); try { return await fn(); } finally { await db.exec('RESET ROLE'); } };
const save = (auth, type, index, details) => scalar(`SELECT app_payment_document_save($1, $2, $3, $4)`, [auth, type, index, JSON.stringify(details)]);
const fileSet = (auth, id, path, name = 'paper.pdf', mime = 'application/pdf', size = 1200) =>
  scalar(`SELECT app_payment_document_file_set($1, $2, $3, $4, $5, $6)`, [auth, id, path, name, mime, size]);
const reading = (auth, r, sent = false) => q(`SELECT app_payment_account_reading($1, $2, $3)`, [auth, JSON.stringify(r), sent]);
const path = (id, n = 1, ext = 'pdf') => `${id}/bbbbbbbb-0000-4000-8000-00000000000${n}.${ext}`;

await keys(OWNER, ['view', 'edit']);
await keys(VIEWER, ['view']);

await check('the migration replays, adds the two Technical keys and seeds them only to the Technical roles that pay', async () => {
  assert.deepEqual((await q(`SELECT key, workspace_kind, scoped FROM app_permission_catalog ORDER BY key`)).map((r) => [r.key, r.workspace_kind, r.scoped]),
    [['payments.documents.edit', 'technical', false], ['payments.documents.view', 'technical', false]]);
  assert.deepEqual((await q(`SELECT r.key, p.permission_key FROM app_workspace_role_permissions p JOIN app_workspace_roles r ON r.id = p.role_id
      WHERE p.permission_key LIKE 'payments.%' ORDER BY 1, 2`)).map((r) => [r.key, r.permission_key]),
    [['admin', 'payments.documents.edit'], ['admin', 'payments.documents.view']]);
  for (const table of ['app_payment_account', 'app_payment_account_documents']) {
    assert.equal(await scalar(`SELECT relrowsecurity FROM pg_class WHERE relname = $1`, [table]), true, table);
  }
  assert.deepEqual(await q(`SELECT id, public, file_size_limit FROM storage.buckets`), [{ id: 'payment-documents', public: false, file_size_limit: 3145728 }]);
});

await check('signed-in people cannot write the tables, read the details or a path, nor call the server steps', async () => {
  await as(OWNER_AUTH);
  for (const sql of [
    `INSERT INTO app_payment_account(id) VALUES (true)`, `UPDATE app_payment_account_documents SET state = 'sent'`,
    `SELECT details FROM app_payment_account_documents`, `SELECT file_path FROM app_payment_account_documents`,
    `SELECT * FROM app_payment_account_documents`, `SELECT signature_url FROM app_payment_account`, `SELECT provider_merchant_id FROM app_payment_account`,
    `SELECT app_payment_document_save('${OWNER_AUTH}', 'vat_certificate', 1, '{"number":"300000000000003"}')`,
    `SELECT app_payment_documents_to_send('${OWNER_AUTH}')`, `SELECT app_payment_account_link('${MERCHANT}')`,
    `SELECT app_payment_document_file('${OWNER_AUTH}', '${FOREIGN_DOC}')`,
  ]) await asRole('authenticated', () => refusal(sql, [], '42501'));
  const grants = await q(`SELECT p.proname, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
      has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc FROM pg_proc p WHERE p.proname LIKE 'app_payment_%' ORDER BY 1`);
  assert.deepEqual(grants.map((g) => [g.proname, g.auth, g.anon, g.svc]), [
    ['app_payment_account_link', false, false, true], ['app_payment_account_merchant', false, false, true], ['app_payment_account_opening', false, false, true], ['app_payment_account_reading', false, false, true],
    ['app_payment_document_file', false, false, true], ['app_payment_document_file_set', false, false, true],
    ['app_payment_document_save', false, false, true], ['app_payment_document_sent', false, false, true],
    ['app_payment_documents_alert', false, false, true], ['app_payment_documents_may', true, false, true], ['app_payment_documents_read', true, false, true],
    ['app_payment_documents_to_send', false, false, true], ['app_payment_signatory_save', false, false, true]]);
  const definers = await q(`SELECT p.proname, p.prosecdef, array_to_string(p.proconfig, ',') AS config FROM pg_proc p
      WHERE (p.proname LIKE 'app_payment_%' OR p.proname LIKE 'payment_doc%') AND p.proname NOT IN ('payment_doc_details_ok', 'payment_doc_masked')`);
  for (const d of definers) {
    assert.equal(d.prosecdef, true, `${d.proname} is SECURITY DEFINER`);
    assert.match(d.config, /search_path=pg_catalog/, `${d.proname} has a fixed search_path`);
  }
});

await check('the service saves details, refuses wrong ones and a person without the edit key', async () => {
  const cr = await save(OWNER_AUTH, 'commercial_registration', 1, { number: '7000000001' });
  assert.match(cr, /^[0-9a-f-]{36}$/);
  // The CR number is the Company profile's, whatever is typed.
  await save(OWNER_AUTH, 'commercial_registration', 1, { number: '1999999999' });
  assert.deepEqual(await scalar(`SELECT details FROM app_payment_account_documents WHERE id = $1`, [cr]), { number: '7000000001' });
  await refusal(`SELECT app_payment_document_save($1, 'bank_iban_certificate', 1, '{"iban":"GB00","holder":"x"}')`, [OWNER_AUTH], 'WS422');
  await refusal(`SELECT app_payment_document_save($1, 'owner_id', 1, '{"id":"1000000017","note":"extra key"}')`, [OWNER_AUTH], 'WS422');
  await refusal(`SELECT app_payment_document_save($1, 'not_a_type', 1, '{}')`, [OWNER_AUTH], 'WS422');
  await refusal(`SELECT app_payment_document_save($1, 'vat_certificate', 1, '{"number":"300000000000003"}')`, [VIEWER_AUTH], 'WS403');
  await refusal(`SELECT app_payment_document_save($1, 'vat_certificate', 1, '{"number":"300000000000003"}')`, [AGENT_AUTH], 'WS403');
  await refusal(`SELECT app_payment_document_save($1, 'vat_certificate', 1, '{"number":"300000000000003"}')`, ['20000000-0000-4000-8000-000000000099'], 'WS403');
  const iban = await save(OWNER_AUTH, 'bank_iban_certificate', 1, { holder: 'شركة تجريبية', iban: IBAN });
  const owner = await save(OWNER_AUTH, 'owner_id', 1, OWNER_ID);
  // Leaving a detail empty keeps the saved one: a masked value never has to be typed again.
  assert.equal(await save(OWNER_AUTH, 'owner_id', 1, { id: '', mobile: '0500000071' }), owner);
  assert.deepEqual(await scalar(`SELECT details FROM app_payment_account_documents WHERE id = $1`, [owner]), { ...OWNER_ID, mobile: '0500000071' });
  assert.equal(await scalar(`SELECT updated_by FROM app_payment_account_documents WHERE id = $1`, [iban]), OWNER);
});

await check('a file is always its own paper\'s: a path or id from elsewhere is refused', async () => {
  const id = await scalar(`SELECT id FROM app_payment_account_documents WHERE doc_type = 'commercial_registration'`);
  assert.equal(await fileSet(OWNER_AUTH, id, path(id)), null);
  assert.equal(await scalar(`SELECT state FROM app_payment_account_documents WHERE id = $1`, [id]), 'ready');
  // Another paper's (or another company's) folder, another bucket's name, a climb out of the folder.
  for (const bad of [path(FOREIGN_DOC), 'logo.png', `${id}/../${FOREIGN_DOC}/x.pdf`, `${id}/bbbbbbbb-0000-4000-8000-000000000001.exe`]) {
    await refusal(`SELECT app_payment_document_file_set($1, $2, $3, 'x.pdf', 'application/pdf', 10)`, [OWNER_AUTH, id, bad], bad.startsWith(id) ? '23514' : 'WS422');
  }
  await refusal(`SELECT app_payment_document_file_set($1, $2, $3, 'x.txt', 'text/plain', 10)`, [OWNER_AUTH, id, path(id, 2)], '23514');
  await refusal(`SELECT app_payment_document_file_set($1, $2, $3, 'x.pdf', 'application/pdf', 3145729)`, [OWNER_AUTH, id, path(id, 2)], '23514');
  await refusal(`SELECT app_payment_document_file_set($1, $2, $3, 'x.pdf', 'application/pdf', 10)`, [OWNER_AUTH, FOREIGN_DOC, path(FOREIGN_DOC)], 'WS404');
  await refusal(`SELECT app_payment_document_file_set($1, $2, $3, 'x.pdf', 'application/pdf', 10)`, [VIEWER_AUTH, id, path(id, 2)], 'WS403');
  // A replacement says which object it replaced, so the server removes it.
  assert.equal(await fileSet(OWNER_AUTH, id, path(id, 2, 'png'), 'cr.png', 'image/png'), path(id));
  // The file opens only for a row of this company's table, to a holder of the view key.
  assert.deepEqual(await scalar(`SELECT app_payment_document_file($1, $2)`, [VIEWER_AUTH, id]),
    { bucket: 'payment-documents', path: path(id, 2, 'png'), name: 'cr.png', mime: 'image/png' });
  await refusal(`SELECT app_payment_document_file($1, $2)`, [VIEWER_AUTH, FOREIGN_DOC], 'WS404');
  await refusal(`SELECT app_payment_document_file($1, $2)`, [AGENT_AUTH, id], 'WS403');
});

await check('storage: signed-in people reach no object of the payment bucket, whatever its path', async () => {
  await as(OWNER_AUTH);
  const seen = await asRole('authenticated', () => q(`SELECT bucket_id, name FROM storage.objects ORDER BY bucket_id`));
  assert.deepEqual(seen.map((o) => o.bucket_id), ['company-profile']);
  const policies = await q(`SELECT policyname FROM pg_policies WHERE schemaname = 'storage' AND qual::text LIKE '%payment-documents%'`);
  assert.deepEqual(policies, []);
  await asRole('authenticated', () => refusal(`INSERT INTO storage.objects(bucket_id, name) VALUES ('payment-documents', 'x/y.pdf')`, [], '42501'));
});

await check('without a payments.documents key a person sees nothing: no rows, no account, no read', async () => {
  await reading(OWNER_AUTH, { status: 'missing_docs', reasons: ['bank_account_not_matching'], required_documents: [{ type: 'owner_id', required_count: 2 }] }).catch(() => undefined);
  await as(AGENT_AUTH);
  assert.deepEqual(await asRole('authenticated', () => q(`SELECT id FROM app_payment_account_documents`)), []);
  assert.deepEqual(await asRole('authenticated', () => q(`SELECT id FROM app_payment_account`)), []);
  await asRole('authenticated', () => refusal(`SELECT app_payment_documents_read()`, [], 'WS403'));
  await asRole('authenticated', () => refusal(`SELECT app_payment_documents_may('view')`, [], 'WS403'));
  await as('');
  await asRole('authenticated', () => refusal(`SELECT app_payment_documents_read()`, [], 'WS403'));
  await as(VIEWER_AUTH);
  assert.equal((await asRole('authenticated', () => q(`SELECT id, doc_type, state FROM app_payment_account_documents`))).length, 3);
  await asRole('authenticated', () => q(`SELECT app_payment_documents_may('view')`));
  await asRole('authenticated', () => refusal(`SELECT app_payment_documents_may('edit')`, [], 'WS403'));
  await asRole('authenticated', () => refusal(`SELECT app_payment_documents_may('admin')`, [], 'WS400'));
});

await check('every read masks the ID number, IBAN, date of birth, mobile and a person\'s address', async () => {
  await save(OWNER_AUTH, 'owner_address', 1, { name: 'مالكة تجريبية', street: 'شارع تجريبي', building_number: '1234', postal_code: '12345', city: 'الرياض', country: 'SA' });
  await as(VIEWER_AUTH);
  const page = await asRole('authenticated', () => scalar(`SELECT app_payment_documents_read()`));
  assert.equal(page.can_edit, false);
  const text = JSON.stringify(page);
  for (const whole of [IBAN, '1000000017', '1990-01-01', '0500000071', 'شارع تجريبي', '12345', '1234"']) assert.ok(!text.includes(whole), `the read holds ${whole}`);
  const by = (type) => page.documents.find((d) => d.type === type);
  assert.deepEqual(by('owner_id').details, { id: '1•••••••17', date_of_birth: '••••-••-••', mobile: '05••••••71' });
  assert.deepEqual(by('bank_iban_certificate').details, { holder: 'شركة •••', iban: 'SA•• •••• 2345' });
  assert.equal(by('owner_address').details.city, 'الرياض');
  assert.equal(by('owner_address').details.street, '•••');
  assert.deepEqual(by('commercial_registration').details, { number: '7000000001' });
  assert.deepEqual(by('commercial_registration').file, { name: 'cr.png', mime: 'image/png', size: 1200 });
  assert.ok(!text.includes('bbbbbbbb'), 'the read holds a storage path');
  // The owner reads masked too: no key unmasks.
  await as(OWNER_AUTH);
  const own = await asRole('authenticated', () => scalar(`SELECT app_payment_documents_read()`));
  assert.equal(own.can_edit, true);
  assert.ok(!JSON.stringify(own).includes(IBAN));
});

await check('provider answers are written by the service only, keep plain codes and the Nafath link only while waiting', async () => {
  await refusal(`SELECT app_payment_documents_to_send($1)`, [OWNER_AUTH], 'WS409');
  assert.equal(await scalar(`SELECT app_payment_account_merchant($1)`, [VIEWER_AUTH]), null);
  await q(`SELECT app_payment_account_link($1)`, [MERCHANT]);
  assert.equal(await scalar(`SELECT app_payment_account_merchant($1)`, [VIEWER_AUTH]), MERCHANT);
  await refusal(`SELECT app_payment_account_merchant($1)`, [AGENT_AUTH], 'WS403');
  await reading(OWNER_AUTH, {
    status: 'missing_docs', reasons: ['bank_account_not_matching', 'Robert"); DROP', 'app_missing_refund_policy'], documents_complete: false,
    required_documents: [{ type: 'commercial_registration', required_count: 1 }, { type: 'bank_iban_certificate', required_count: 1 }, { type: 'owner_id', required_count: 2 }],
    signature: { status: 'initiated', url: 'https://example.invalid/nafath/sign' }, fees: [{ name: 'hidden', rate: 9 }], api_keys: { test: { secret_key: 'sk_test_hidden' } },
  });
  const row = (await q(`SELECT * FROM app_payment_account`))[0];
  assert.deepEqual(row.reasons, ['app_missing_refund_policy', 'bank_account_not_matching']);
  assert.equal(row.provider_status, 'missing_docs');
  assert.ok(!JSON.stringify(row).includes('hidden'), 'fees or keys were kept');
  await as(VIEWER_AUTH);
  let page = await asRole('authenticated', () => scalar(`SELECT app_payment_documents_read()`));
  assert.equal(page.account.signature_url, 'https://example.invalid/nafath/sign');
  assert.equal(page.account.opened, true);
  assert.ok(!JSON.stringify(page).includes(MERCHANT), 'the read holds the provider\'s account id');
  await reading(OWNER_AUTH, { status: 'under_review', signature: { status: 'signed', url: 'javascript:alert(1)' } });
  page = await asRole('authenticated', () => scalar(`SELECT app_payment_documents_read()`));
  assert.equal(page.account.signature_url, null);
  await refusal(`SELECT app_payment_account_reading($1, '{"status":"made_up"}', false)`, [OWNER_AUTH], 'WS422');
  await refusal(`SELECT app_payment_account_reading($1, '{"status":"active"}', true)`, [VIEWER_AUTH], 'WS403');
  await refusal(`SELECT app_payment_account_reading($1, '{"status":"active"}', false)`, [AGENT_AUTH], 'WS403');
});

await check('to send: the full details for the service only, nothing while a required paper has no file', async () => {
  await reading(OWNER_AUTH, { status: 'missing_docs', required_documents: [{ type: 'commercial_registration' }, { type: 'bank_iban_certificate' }, { type: 'owner_id', required_count: 2 }] });
  let out = await scalar(`SELECT app_payment_documents_to_send($1)`, [OWNER_AUTH]);
  assert.equal(out.merchant_id, MERCHANT);
  assert.equal(out.missing, 3);
  for (const t of ['bank_iban_certificate', 'owner_id']) {
    const id = await scalar(`SELECT id FROM app_payment_account_documents WHERE doc_type = $1 AND doc_index = 1`, [t]);
    await fileSet(OWNER_AUTH, id, path(id));
  }
  const second = await save(OWNER_AUTH, 'owner_id', 2, { id: '2000000028', date_of_birth: '1985-05-05', mobile: '0500000028' });
  await fileSet(OWNER_AUTH, second, path(second, 1, 'webp'), 'id.webp', 'image/webp');
  out = await scalar(`SELECT app_payment_documents_to_send($1)`, [OWNER_AUTH]);
  assert.equal(out.missing, 0);
  const bank = out.documents.find((d) => d.type === 'bank_iban_certificate');
  assert.equal(bank.details.iban, IBAN);
  await refusal(`SELECT app_payment_documents_to_send($1)`, [VIEWER_AUTH], 'WS403');
  // A file replaced while it was being sent is not marked sent.
  await refusal(`SELECT app_payment_document_sent($1, $2, $3, $4)`, [OWNER_AUTH, bank.id, 'cccccccc-0000-4000-8000-000000000001', path(bank.id, 9)], 'WS404');
  await q(`SELECT app_payment_document_sent($1, $2, $3, $4)`, [OWNER_AUTH, bank.id, 'cccccccc-0000-4000-8000-000000000001', bank.path]);
  await refusal(`SELECT app_payment_document_sent($1, $2, $3, $4)`, [OWNER_AUTH, bank.id, 'cccccccc-0000-4000-8000-000000000001', bank.path], 'WS404');
  assert.equal(await scalar(`SELECT state FROM app_payment_account_documents WHERE id = $1`, [bank.id]), 'sent');
  // Changing a sent paper's details makes it ready to send again.
  await save(OWNER_AUTH, 'bank_iban_certificate', 1, { holder: 'شركة تجريبية للتطوير' });
  assert.equal(await scalar(`SELECT state FROM app_payment_account_documents WHERE id = $1`, [bank.id]), 'ready');
});

await check('a paper the provider takes without a file is ready with its details alone, and is sent with them', async () => {
  await q(`UPDATE app_company_profile SET vat_number = '300000000000003'`);
  await reading(OWNER_AUTH, { status: 'missing_docs', required_documents: [{ type: 'vat_certificate', requires_upload: false }, { type: 'owner_id', required_count: 2 }] });
  const vat = await save(OWNER_AUTH, 'vat_certificate', 1, { number: '300000000000003' });
  assert.equal(await scalar(`SELECT state FROM app_payment_account_documents WHERE id = $1`, [vat]), 'ready');
  const out = await scalar(`SELECT app_payment_documents_to_send($1)`, [OWNER_AUTH]);
  assert.deepEqual(out.documents.filter((d) => d.type === 'vat_certificate').map((d) => [d.path, d.requires_upload]), [[null, false]]);
  await q(`SELECT app_payment_document_sent($1, $2, $3, NULL)`, [OWNER_AUTH, vat, 'cccccccc-0000-4000-8000-000000000002']);
  assert.equal(await scalar(`SELECT state FROM app_payment_account_documents WHERE id = $1`, [vat]), 'sent');
  // A paper that needs a file stays a draft without one.
  await reading(OWNER_AUTH, { status: 'missing_docs', required_documents: [{ type: 'power_of_attorney' }] });
  const poa = await save(OWNER_AUTH, 'power_of_attorney', 1, { number: '440000001' });
  assert.equal(await scalar(`SELECT state FROM app_payment_account_documents WHERE id = $1`, [poa]), 'draft');
});

await check('a refresh, never the send\'s own answer, dates the review a sent paper is judged by', async () => {
  await q(`UPDATE app_payment_account SET reasons_read_at = NULL`);
  await reading(OWNER_AUTH, { status: 'under_review', reasons: ['owner_id_unclear'] }, true);
  assert.equal(await scalar(`SELECT reasons_read_at FROM app_payment_account`), null);
  await reading(VIEWER_AUTH, { status: 'missing_docs', reasons: ['owner_id_unclear'] });
  const first = await scalar(`SELECT reasons_read_at FROM app_payment_account`);
  assert.ok(first);
  // The same reasons again still move it: the screen does not wait for the set to change.
  await reading(VIEWER_AUTH, { status: 'missing_docs', reasons: ['owner_id_unclear'] });
  assert.ok(new Date(await scalar(`SELECT reasons_read_at FROM app_payment_account`)) >= new Date(first));
});

await check('a provider problem leaves one system alert with its kind only', async () => {
  assert.equal(await scalar(`SELECT app_payment_documents_alert($1, 'key_refused')`, [VIEWER_AUTH]), true);
  assert.equal(await scalar(`SELECT app_payment_documents_alert($1, 'not_found')`, [VIEWER_AUTH]), true);
  assert.deepEqual(await q(`SELECT kind, severity, detail FROM system_alerts ORDER BY id`), [
    { kind: 'payment_documents_provider', severity: 'error', detail: { problem: 'key_refused' } },
    { kind: 'payment_documents_provider', severity: 'error', detail: { problem: 'not_found' } }]);
  // When the alert could not be written, the answer says so (the page then says to contact support).
  await q(`ALTER TABLE system_alerts RENAME TO system_alerts_away`);
  await q(`CREATE OR REPLACE FUNCTION app_private.lz_alert(p_kind text, p_severity text, p_detail jsonb) RETURNS void LANGUAGE plpgsql AS $$ BEGIN NULL; END $$`);
  await q(`CREATE TABLE system_alerts(id bigserial, kind text, severity text, detail jsonb, created_at timestamptz DEFAULT now())`);
  assert.equal(await scalar(`SELECT app_payment_documents_alert($1, 'refused')`, [VIEWER_AUTH]), false);
  await refusal(`SELECT app_payment_documents_alert($1, 'anything else')`, [VIEWER_AUTH], 'WS400');
  await refusal(`SELECT app_payment_documents_alert($1, 'key_refused')`, [AGENT_AUTH], 'WS403');
});

await check('the CR and VAT numbers come from the Company profile, when saved and when sent', async () => {
  await q(`UPDATE app_company_profile SET vat_number = ''`);
  const vat = await save(OWNER_AUTH, 'vat_certificate', 2, { number: '311111111111113' });
  assert.deepEqual(await scalar(`SELECT details FROM app_payment_account_documents WHERE id = $1`, [vat]), {});
  await q(`UPDATE app_company_profile SET vat_number = '300000000000003', commercial_registration = '1000000009'`);
  await q(`UPDATE app_payment_account_documents SET state = 'ready' WHERE doc_type IN ('commercial_registration', 'vat_certificate')`);
  const out = await scalar(`SELECT app_payment_documents_to_send($1)`, [OWNER_AUTH]);
  const by = (t, i = 1) => out.documents.find((d) => d.type === t && d.index === i);
  assert.deepEqual(by('commercial_registration').details, { number: '1000000009' });
  assert.deepEqual(by('vat_certificate', 2).details, { number: '300000000000003' });
  // Sent: the paper keeps the profile number it went with, so a later profile change can be told.
  const crRow = by('commercial_registration');
  await q(`SELECT app_payment_document_sent($1, $2, $3, $4)`, [OWNER_AUTH, crRow.id, 'cccccccc-0000-4000-8000-000000000003', crRow.path]);
  assert.deepEqual(await scalar(`SELECT details FROM app_payment_account_documents WHERE id = $1`, [crRow.id]), { number: '1000000009' });
  await q(`UPDATE app_payment_account_documents SET state = 'ready' WHERE id = $1`, [crRow.id]);
  await q(`UPDATE app_company_profile SET commercial_registration = 'not a CR'`);
  const again = await scalar(`SELECT app_payment_documents_to_send($1)`, [OWNER_AUTH]);
  assert.deepEqual(again.documents.find((d) => d.type === 'commercial_registration').details, {});
  await as(VIEWER_AUTH);
  const page = await asRole('authenticated', () => scalar(`SELECT app_payment_documents_read()`));
  assert.deepEqual(page.company, { commercial_registration: 'not a CR', vat_number: '300000000000003' });
});

await check('who signs is answered before opening, read by the opening step, and fixed once the account is opened', async () => {
  await refusal(`SELECT app_payment_signatory_save($1, 'power_of_attorney', 2)`, [OWNER_AUTH], 'WS409');
  await q(`UPDATE app_payment_account SET provider_merchant_id = NULL`);
  const before = Number(await scalar(`SELECT count(*) FROM app_payment_account_documents`));
  await q(`SELECT app_payment_signatory_save($1, 'power_of_attorney', 2)`, [OWNER_AUTH]);
  assert.deepEqual((await q(`SELECT signatory_type, signatory_count FROM app_payment_account`))[0], { signatory_type: 'power_of_attorney', signatory_count: 2 });
  assert.deepEqual(await scalar(`SELECT app_payment_account_opening()`), { signatory: 'power_of_attorney', signatory_count: 2 });
  await q(`SELECT app_payment_signatory_save($1, 'owner', 3)`, [OWNER_AUTH]);
  assert.deepEqual((await q(`SELECT signatory_type, signatory_count FROM app_payment_account`))[0], { signatory_type: 'owner', signatory_count: 1 });
  assert.equal(Number(await scalar(`SELECT count(*) FROM app_payment_account_documents`)), before);
  await refusal(`SELECT app_payment_signatory_save($1, 'someone', 1)`, [OWNER_AUTH], 'WS422');
  await refusal(`SELECT app_payment_signatory_save($1, 'owner', 1)`, [VIEWER_AUTH], 'WS403');
  assert.deepEqual(await scalar(`SELECT app_payment_account_opening()`), { signatory: 'owner', signatory_count: null });
  await q(`SELECT app_payment_account_link($1)`, [MERCHANT]);
  await as(VIEWER_AUTH);
  const page = await asRole('authenticated', () => scalar(`SELECT app_payment_documents_read()`));
  assert.equal(page.account.signatory_type, 'owner');
});

console.log(`${passed} payment documents database checks passed`);
} catch (e) {
  console.error('FAIL setup', e);
  process.exitCode = 1;
}

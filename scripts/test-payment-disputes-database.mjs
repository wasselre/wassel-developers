// Dispute evidence kept with every card payment (20261228700000_payment_dispute_evidence.sql) on real PostgreSQL
// (PGlite): the migration twice, the two keys and who gets them, row security and column grants, a person without the
// key sees nothing, masked reads, service-role-only capture and pack, notes by hand under the person's own access, and a
// file path that is not the proof's own refused. Stand-ins only for what its functions read elsewhere (users, access
// helpers, the wallet and AI payment tables, storage, system alerts).
// Synthetic data only (made-up people, address and email): no environment files, remote database or provider calls.
// Run with: node scripts/test-payment-disputes-database.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const MIGRATION = readFileSync(new URL('../supabase/migrations/20261228700000_payment_dispute_evidence.sql', import.meta.url), 'utf8');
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
const WALLET_PAY = '30000000-0000-4000-8000-000000000001';
const AI_PAY = '30000000-0000-4000-8000-000000000002';
const UNPAID = '30000000-0000-4000-8000-000000000003';
const AI_INVOICE = '40000000-0000-4000-8000-000000000001';
const PROVIDER_PAY = 'a1b2c3d4-0000-4000-8000-000000000001';
const PROVIDER_INVOICE = 'a1b2c3d4-0000-4000-8000-000000000002';
// Made-up buyer: name, address, email and phone.
const BUYER = { name_ar: 'شركة المثال العقارية', address_ar: 'شارع التجربة 12، الرياض', email: 'billing@example.com', phone: '0500000000' };

try {
await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE SCHEMA auth; CREATE SCHEMA app_private; CREATE SCHEMA storage;
 GRANT USAGE ON SCHEMA public, app_private, storage TO authenticated, service_role;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
 CREATE TABLE public.users(id uuid PRIMARY KEY, auth_uid uuid, is_active boolean DEFAULT true, name_ar text, name_en text);
 CREATE FUNCTION app_private.app_user_id() RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM public.users WHERE auth_uid = auth.uid() AND is_active LIMIT 1 $$;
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
 CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
 CREATE TABLE public.system_alerts(id bigserial PRIMARY KEY, kind text NOT NULL, severity text NOT NULL DEFAULT 'warning', detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz DEFAULT now());
 CREATE FUNCTION app_private.lz_alert(p_kind text, p_severity text, p_detail jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
 BEGIN INSERT INTO public.system_alerts(kind, severity, detail) VALUES (p_kind, p_severity, coalesce(p_detail, '{}'::jsonb)); END $$;
 -- The wallet and AI payment tables, with only the columns the evidence reads.
 CREATE TABLE public.app_wallet_payments(id uuid PRIMARY KEY, method text, status text, gross_sar numeric(14,2), paid_halalas bigint, buyer jsonb DEFAULT '{}', paid_at timestamptz, provider_ref text);
 CREATE TABLE public.app_wallet_tax_exports(payment_id uuid PRIMARY KEY, payload jsonb);
 CREATE TABLE public.app_ai_invoices(id uuid PRIMARY KEY, number text, issued_at timestamptz DEFAULT now(), currency text DEFAULT 'SAR', net_sar numeric, vat_sar numeric,
   total_sar numeric, lines jsonb DEFAULT '[]', issuer jsonb DEFAULT '{}', buyer jsonb DEFAULT '{}', paid_at timestamptz);
 CREATE TABLE public.app_ai_payments(id uuid PRIMARY KEY, purpose text, invoice_id uuid, total_sar numeric(12,2), status text, paid_at timestamptz,
   provider_payment_id text, provider_invoice_id text);
 CREATE TABLE public.app_ai_billing_settings(id boolean PRIMARY KEY DEFAULT true, buyer jsonb DEFAULT '{}');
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
  ('60000000-0000-4000-8000-000000000003', 'billing.pay', 'all');
 INSERT INTO app_wallet_payments VALUES ('${WALLET_PAY}', 'card', 'paid', 1150.00, 115000, '${JSON.stringify(BUYER)}', '2026-12-10T09:00:00Z'),
   ('${UNPAID}', 'card', 'started', 500.00, NULL, '{}', NULL);
 INSERT INTO app_wallet_tax_exports VALUES ('${WALLET_PAY}', '{"seller":{"name":"Wassel"},"gross_sar":1150}');
 INSERT INTO app_ai_invoices(id, number, net_sar, vat_sar, total_sar, buyer, paid_at) VALUES ('${AI_INVOICE}', 'AI-2026-0007', 100, 15, 115, '${JSON.stringify(BUYER)}', '2026-12-11T09:00:00Z');
 INSERT INTO app_ai_payments VALUES ('${AI_PAY}', 'invoice', '${AI_INVOICE}', 115.00, 'paid', '2026-12-11T09:00:00Z', NULL, 'a1b2c3d4-0000-4000-8000-000000000003');
 INSERT INTO app_ai_billing_settings(buyer) VALUES ('{}');
`);
await db.exec(MIGRATION);
await db.exec(MIGRATION);

const as = async (uid) => db.query(`SELECT set_config('test.uid', $1, false)`, [uid ?? '']);
const keys = async (user, list) => {
  await db.query(`DELETE FROM app_private.test_keys WHERE user_id = $1`, [user]);
  for (const key of list) await db.query(`INSERT INTO app_private.test_keys VALUES ($1, $2)`, [user, `payments.disputes.${key}`]);
};
const asRole = async (role, fn) => { await db.exec(`SET ROLE ${role}`); try { return await fn(); } finally { await db.exec('RESET ROLE'); } };
const capture = (kind, id, provider) => scalar(`SELECT app_payment_evidence_capture($1, $2, $3)`, [kind, id, JSON.stringify(provider)]);
const read = async () => asRole('authenticated', () => scalar(`SELECT app_payment_disputes_read()`));
const PROVIDER = { id: PROVIDER_PAY, invoice_id: PROVIDER_INVOICE, source_type: 'creditcard', card_brand: 'mada', card_masked: '440647******0010',
  authorization_code: '123456', reference_number: '412345678901', cardholder_name: 'Test Cardholder', created_at: '2026-12-10T08:59:30Z',
  amount: 115000, currency: 'SAR', description: 'شحن المحفظة · Wallet top-up' };

await keys(OWNER, ['view', 'edit']);
await keys(VIEWER, ['view']);

await check('the migration replays, adds the two Technical keys and seeds them only to the Technical roles that pay', async () => {
  assert.deepEqual((await q(`SELECT key, workspace_kind, scoped FROM app_permission_catalog ORDER BY key`)).map((r) => [r.key, r.workspace_kind, r.scoped]),
    [['payments.disputes.edit', 'technical', false], ['payments.disputes.view', 'technical', false]]);
  assert.deepEqual((await q(`SELECT r.key, p.permission_key FROM app_workspace_role_permissions p JOIN app_workspace_roles r ON r.id = p.role_id
      WHERE p.permission_key LIKE 'payments.%' ORDER BY 1, 2`)).map((r) => [r.key, r.permission_key]),
    [['admin', 'payments.disputes.edit'], ['admin', 'payments.disputes.view']]);
  for (const table of ['app_payment_evidence', 'app_payment_evidence_proofs']) {
    assert.equal(await scalar(`SELECT relrowsecurity FROM pg_class WHERE relname = $1`, [table]), true, table);
  }
  assert.deepEqual(await q(`SELECT id, public, file_size_limit FROM storage.buckets`), [{ id: 'payment-evidence', public: false, file_size_limit: 3145728 }]);
});

await check('only the service role captures; signed-in people cannot write, read personal columns, or call the server steps', async () => {
  await as(OWNER_AUTH);
  for (const sql of [
    `INSERT INTO app_payment_evidence(payment_kind, payment_id) VALUES ('wallet_topup', '${WALLET_PAY}')`,
    `UPDATE app_payment_evidence SET card_masked = NULL`,
    `SELECT payer_name FROM app_payment_evidence`, `SELECT payer_email FROM app_payment_evidence`, `SELECT card_masked FROM app_payment_evidence`, `SELECT description FROM app_payment_evidence`, `SELECT cardholder_name FROM app_payment_evidence`,
    `SELECT email_body FROM app_payment_evidence`, `SELECT provider_payment_id FROM app_payment_evidence`, `SELECT * FROM app_payment_evidence`,
    `SELECT file_path FROM app_payment_evidence_proofs`, `SELECT note FROM app_payment_evidence_proofs`,
    `SELECT app_payment_evidence_capture('wallet_topup', '${WALLET_PAY}', '{}')`,
    `SELECT app_payment_evidence_pack('${OWNER_AUTH}', 'wallet_topup', '${WALLET_PAY}')`,
    `SELECT app_payment_evidence_slot('${OWNER_AUTH}', 'wallet_topup', '${WALLET_PAY}')`,
    `SELECT app_payment_evidence_alert('not_recorded')`,
    `SELECT app_payment_evidence_email('wallet_topup', '${WALLET_PAY}', 'a@example.com', 's', 'b')`,
  ]) await asRole('authenticated', () => refusal(sql, [], '42501'));
  await asRole('anon', () => refusal(`SELECT app_payment_disputes_read()`, [], '42501'));
  // The service role calling as if a person were signed in is refused too.
  await refusal(`SELECT app_payment_evidence_capture('wallet_topup', '${WALLET_PAY}', '{}')`, [], 'WS403');
  await as(null);
});

await check('capture keeps the provider fields that pass their checks, adds the payer, invoice and delivery, and names nothing missing but the email', async () => {
  await as(null);
  const id = await capture('wallet_topup', WALLET_PAY, PROVIDER);
  const row = (await q(`SELECT * FROM app_payment_evidence WHERE id = $1`, [id]))[0];
  assert.equal(row.card_masked, '440647******0010');
  assert.equal(row.authorization_code, '123456');
  assert.equal(row.reference_number, '412345678901');
  assert.equal(Number(row.amount_halalas), 115000);
  assert.equal(row.payer_name, BUYER.name_ar);
  assert.equal(row.payer_address, BUYER.address_ar);
  assert.equal(row.payer_email, BUYER.email);
  assert.equal(row.invoice_kind, 'wallet_tax_invoice');
  assert.equal(row.delivery_kind, 'wallet_credited');
  assert.equal(new Date(row.paid_at).toISOString(), '2026-12-10T08:59:30.000Z');
  const missing = await scalar(`SELECT app_private.payment_evidence_missing(e, 0) FROM app_payment_evidence e WHERE id = $1`, [id]);
  assert.deepEqual(missing, ['confirmation_email']);
});

await check('a field that fails its check is left out, a whole card number is never kept, and a later capture never clears a kept value', async () => {
  await as(null);
  const id = await capture('ai_payment', AI_PAY, { ...PROVIDER, id: 'not-an-id', card_masked: '4406470000000010', authorization_code: '12 34', invoice_id: null,
    created_at: 'yesterday' });
  let row = (await q(`SELECT * FROM app_payment_evidence WHERE id = $1`, [id]))[0];
  assert.equal(row.card_masked, null);
  assert.equal(row.authorization_code, null);
  assert.equal(row.provider_payment_id, null);
  assert.equal(row.invoice_kind, 'ai_invoice');
  assert.equal(row.invoice_ref, 'AI-2026-0007');
  assert.equal(row.delivery_kind, 'ai_invoice_paid');
  assert.equal(new Date(row.paid_at).toISOString(), '2026-12-11T09:00:00.000Z');
  await capture('ai_payment', AI_PAY, { card_masked: '****0010', authorization_code: 'A1B2C3' });
  await capture('ai_payment', AI_PAY, {});
  row = (await q(`SELECT * FROM app_payment_evidence WHERE id = $1`, [id]))[0];
  assert.equal(row.card_masked, '****0010');
  assert.equal(row.authorization_code, 'A1B2C3');
  await refusal(`INSERT INTO app_payment_evidence(payment_kind, payment_id, card_masked) VALUES ('payment_link', gen_random_uuid(), '4406470000000010')`, [], '23514');
  await refusal(`SELECT app_payment_evidence_capture('wallet_topup', '${UNPAID}', '{}')`, [], 'WS409');
});

await check('a person without the view key sees nothing: no rows, no read', async () => {
  await as(AGENT_AUTH);
  await asRole('authenticated', async () => {
    assert.equal((await q(`SELECT id, card_brand FROM app_payment_evidence`)).length, 0);
    await refusal(`SELECT app_payment_disputes_read()`, [], 'WS403');
    await refusal(`SELECT app_payment_disputes_may('view')`, [], 'WS403');
  });
});

await check('the view key reads every paid card payment with personal data masked and the missing items named', async () => {
  await as(VIEWER_AUTH);
  assert.equal((await asRole('authenticated', () => q(`SELECT id, card_brand, authorization_code FROM app_payment_evidence`))).length, 2);
  const page = await read();
  assert.equal(page.can_edit, false);
  assert.deepEqual(page.payments.map((p) => p.kind), ['ai_payment', 'wallet_topup']);
  const wallet = page.payments.find((p) => p.kind === 'wallet_topup');
  assert.equal(wallet.payer_name, 'شركة •••');
  assert.equal(wallet.payer_email, 'b•••@example.com');
  assert.equal(wallet.card_last4, '0010');
  assert.equal(wallet.card_masked, undefined);
  assert.deepEqual(wallet.missing, ['confirmation_email']);
  const text = JSON.stringify(page);
  for (const secret of [BUYER.name_ar, BUYER.address_ar, BUYER.email, BUYER.phone, 'Test Cardholder', PROVIDER_PAY]) assert.ok(!text.includes(secret), secret);
  await as(null);
});

await check('a paid payment with no evidence row is listed with every item missing', async () => {
  await db.exec(`INSERT INTO app_wallet_payments VALUES ('30000000-0000-4000-8000-000000000009', 'card', 'paid', 230.00, 23000, '{}', '2026-12-01T09:00:00Z')`);
  await as(VIEWER_AUTH);
  const page = await read();
  const bare = page.payments.find((p) => p.payment_id === '30000000-0000-4000-8000-000000000009');
  assert.equal(bare.missing.length, 10);
  assert.equal(bare.amount_halalas, 23000);
  await as(null);
});

await check('notes by hand need the edit key under the person own access; a signed-in caller cannot attach a file', async () => {
  await as(VIEWER_AUTH);
  await asRole('authenticated', () => refusal(`SELECT app_payment_evidence_proof_add('wallet_topup', '${WALLET_PAY}', 'Delivered')`, [], 'WS403'));
  await as(OWNER_AUTH);
  const id = await asRole('authenticated', () => scalar(`SELECT app_payment_evidence_proof_add('wallet_topup', '${WALLET_PAY}', 'رصيد ظهر في المحفظة')`));
  assert.ok(id);
  await asRole('authenticated', () => refusal(`SELECT app_payment_evidence_proof_add('wallet_topup', '${WALLET_PAY}', 'x', NULL, NULL, 'a/b.pdf', 'b.pdf', 'application/pdf', 10)`, [], 'WS403'));
  await asRole('authenticated', () => refusal(`SELECT app_payment_evidence_proof_add('wallet_topup', '${UNPAID}', 'x')`, [], 'WS404'));
  const added = (await q(`SELECT added_by FROM app_payment_evidence_proofs WHERE id = $1`, [id]))[0];
  assert.equal(added.added_by, OWNER);
  await as(null);
});

await check('the server adds a file only at the proof own path, for a person holding the edit key', async () => {
  await as(null);
  const slot = await scalar(`SELECT app_payment_evidence_slot($1, 'ai_payment', $2)`, [OWNER_AUTH, AI_PAY]);
  const proof = 'bbbbbbbb-0000-4000-8000-000000000001';
  await refusal(`SELECT app_payment_evidence_slot($1, 'ai_payment', $2)`, [VIEWER_AUTH, AI_PAY], 'WS403');
  await refusal(`SELECT app_payment_evidence_proof_add('ai_payment', $1, NULL, $2, $3, $4, 'p.pdf', 'application/pdf', 100)`,
    [AI_PAY, OWNER_AUTH, proof, `99999999-0000-4000-8000-000000000009/${proof}.pdf`], 'WS422');
  await refusal(`SELECT app_payment_evidence_proof_add('ai_payment', $1, NULL, $2, $3, $4, 'p.pdf', 'application/pdf', 100)`,
    [AI_PAY, VIEWER_AUTH, proof, `${slot}/${proof}.pdf`], 'WS403');
  const id = await scalar(`SELECT app_payment_evidence_proof_add('ai_payment', $1, NULL, $2, $3, $4, 'receipt.pdf', 'application/pdf', 100)`,
    [AI_PAY, OWNER_AUTH, proof, `${slot}/${proof}.pdf`]);
  assert.equal(id, proof);
});

await check('the pack is whole for a holder of the edit key only, with the invoice record and proofs', async () => {
  await as(null);
  await refusal(`SELECT app_payment_evidence_pack($1, 'wallet_topup', $2)`, [VIEWER_AUTH, WALLET_PAY], 'WS403');
  await refusal(`SELECT app_payment_evidence_pack($1, 'wallet_topup', $2)`, [AGENT_AUTH, WALLET_PAY], 'WS403');
  const pack = await scalar(`SELECT app_payment_evidence_pack($1, 'wallet_topup', $2)`, [OWNER_AUTH, WALLET_PAY]);
  assert.equal(pack.payer_name, BUYER.name_ar);
  assert.equal(pack.payer_email, BUYER.email);
  assert.equal(pack.invoice.seller.name, 'Wassel');
  assert.equal(pack.proofs.length, 1);
  assert.equal(pack.proofs[0].added_by, 'مالكة تجريبية');
  assert.deepEqual(pack.missing, ['confirmation_email']);
  const ai = await scalar(`SELECT app_payment_evidence_pack($1, 'ai_payment', $2)`, [OWNER_AUTH, AI_PAY]);
  assert.equal(ai.invoice.number, 'AI-2026-0007');
  assert.match(ai.proofs[0].path, /\/bbbbbbbb-0000-4000-8000-000000000001\.pdf$/);
  await refusal(`SELECT app_payment_evidence_pack($1, 'wallet_topup', $2)`, [OWNER_AUTH, UNPAID], 'WS404');
});

await check('the confirmation email is recorded by the service role and completes the pack', async () => {
  await as(null);
  await refusal(`SELECT app_payment_evidence_email('wallet_topup', $1, 'not an email', 'S', 'B')`, [WALLET_PAY], 'WS422');
  await q(`SELECT app_payment_evidence_email('wallet_topup', $1, $2, 'تأكيد الدفع', 'شكراً، وصلنا مبلغكم.')`, [WALLET_PAY, BUYER.email]);
  const pack = await scalar(`SELECT app_payment_evidence_pack($1, 'wallet_topup', $2)`, [OWNER_AUTH, WALLET_PAY]);
  assert.deepEqual(pack.missing, []);
  assert.equal(pack.email.to, BUYER.email);
});

await check('a payment link payment fits the same table, with the payer and delivery its flow sends', async () => {
  await as(null);
  const link = '70000000-0000-4000-8000-000000000001';
  const id = await capture('payment_link', link, { ...PROVIDER, id: 'a1b2c3d4-0000-4000-8000-000000000099', amount: 50000,
    payer: { name: 'Test Payer', address: 'Test street 1', email: 'payer@example.com' }, invoice_ref: 'INV-1', delivered_at: '2026-12-12T10:00:00Z' });
  const row = (await q(`SELECT payment_kind, amount_halalas, payer_name, invoice_kind, delivery_kind FROM app_payment_evidence WHERE id = $1`, [id]))[0];
  assert.deepEqual({ ...row, amount_halalas: Number(row.amount_halalas) },
    { payment_kind: 'payment_link', amount_halalas: 50000, payer_name: 'Test Payer', invoice_kind: 'payment_link_invoice', delivery_kind: 'service_delivered' });
  await as(VIEWER_AUTH);
  assert.ok((await read()).payments.some((p) => p.kind === 'payment_link'));
  await as(null);
});

await check('a failed capture leaves nothing missing that the database has: the pack fills it, and capture again fills only empty fields', async () => {
  await as(null);
  const paid = '30000000-0000-4000-8000-000000000020';
  const invoice = 'a1b2c3d4-0000-4000-8000-000000000020';
  const providerPayment = 'a1b2c3d4-0000-4000-8000-000000000021';
  // Started with the provider's invoice id; paying replaces it with the provider's payment id (as app_wallet_payment_paid does).
  await db.exec(`INSERT INTO app_wallet_payments(id, method, status, gross_sar, buyer, provider_ref) VALUES ('${paid}', 'card', 'started', 500, '${JSON.stringify({ ...BUYER, name_en: 'Example Real Estate Co' })}', '${invoice}');
    UPDATE app_wallet_payments SET status = 'paid', paid_halalas = 50000, paid_at = '2026-12-12T09:00:00Z', provider_ref = '${providerPayment}' WHERE id = '${paid}';
    INSERT INTO app_wallet_tax_exports VALUES ('${paid}', '{}');`);
  assert.equal(await scalar(`SELECT provider_invoice_ref FROM app_wallet_payments WHERE id = $1`, [paid]), invoice);
  // No capture ran (it failed): the pack still has every item this database knows.
  const pack = await scalar(`SELECT app_payment_evidence_pack($1, 'wallet_topup', $2)`, [OWNER_AUTH, paid]);
  assert.deepEqual(pack.missing, ['card_number', 'approval_code', 'confirmation_email']);
  assert.equal(pack.payer_name, `${BUYER.name_ar} · Example Real Estate Co`);
  assert.match(pack.description, /^Prepaid credit for Wassel platform services .* — شركة المثال العقارية · Example Real Estate Co$/);
  assert.equal(pack.provider_payment_id, providerPayment);
  assert.equal(pack.provider_invoice_id, invoice);
  // Capture again: the invoice to read back, then the provider's fields fill only what is empty.
  assert.deepEqual(await scalar(`SELECT app_payment_evidence_reread($1, 'wallet_topup', $2)`, [OWNER_AUTH, paid]), { invoice_id: invoice, payment_id: providerPayment });
  await refusal(`SELECT app_payment_evidence_reread($1, 'wallet_topup', $2)`, [VIEWER_AUTH, paid], 'WS403');
  await capture('wallet_topup', paid, { ...PROVIDER, id: providerPayment, description: 'other words', amount: 1 });
  const after = await scalar(`SELECT app_payment_evidence_pack($1, 'wallet_topup', $2)`, [OWNER_AUTH, paid]);
  assert.deepEqual(after.missing, ['confirmation_email']);
  assert.equal(after.description, pack.description);
  assert.equal(Number(after.amount_halalas), 50000);
  assert.equal(after.card_masked, PROVIDER.card_masked);
});

await check('notes are masked for view-only holders, and a payment takes at most 10 proofs', async () => {
  await as(VIEWER_AUTH);
  const page = await read();
  const note = page.payments.find((p) => p.kind === 'wallet_topup' && p.payment_id === WALLET_PAY).proofs[0].note;
  assert.equal(note, 'رصيد •••');
  await as(OWNER_AUTH);
  for (let i = 0; i < 9; i += 1) await asRole('authenticated', () => q(`SELECT app_payment_evidence_proof_add('wallet_topup', '${WALLET_PAY}', 'note ${i}')`));
  await asRole('authenticated', () => refusal(`SELECT app_payment_evidence_proof_add('wallet_topup', '${WALLET_PAY}', 'one more')`, [], 'WS409'));
  await as(null);
});

await check('a failed capture records one alert with the kind of problem only', async () => {
  await as(null);
  assert.equal(await scalar(`SELECT app_payment_evidence_alert('not_recorded')`), true);
  await refusal(`SELECT app_payment_evidence_alert('Test Cardholder')`, [], 'WS400');
  assert.deepEqual(await q(`SELECT kind, severity, detail FROM system_alerts`), [{ kind: 'payment_evidence_capture', severity: 'warning', detail: { problem: 'not_recorded' } }]);
});

} catch (e) {
  console.error('FAIL setup', e.message);
  process.exitCode = 1;
}
console.log(`${passed} payment disputes database checks passed`);
await db.close();

// The screen helper's memory (wa_learned_screens) and the per-order model-call budget on the real control chain in
// disposable PGlite (head's review of #71, 8 Dec 2026). Every row is synthetic; nothing reaches a provider or Control.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { assistedChecklist } from '../lineService/checklist.mjs';
import { ORDER_MODEL_CALLS, createScreenHelper, learnedScreensIn, orderModelBudget } from '../lineService/screenHelper.mjs';

const MIGRATIONS = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url));
const db = new PGlite();
const W = 'com.whatsapp.w4b:id/';

before(async () => {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    -- TEST-ONLY stubs, as in caps-database.node.mjs: PGlite has no storage or auth schema.
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(), bucket_id text, name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA storage TO authenticated, anon, service_role;
    GRANT SELECT ON storage.objects TO authenticated;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('aal', coalesce(nullif(current_setting('test.aal', true), ''), 'aal1')) $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  `);
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  }
  await db.exec(`INSERT INTO public.fleet_companies(slug, ref, origin, name_en, name_ar) VALUES
    ('alpha', 'fakealphaaaaaaaaaaaa1', 'https://alpha.example.test', 'Alpha', 'شركة ألفا التجريبية')`);
});

const model = (decision) => ({
  async create() { return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ value: 'none', ...decision }) }] }; },
});

test('the learned-screens table: two successes merge into one row; only taps can be stored; RLS keeps clients out', async () => {
  const store = learnedScreensIn(db);
  const row = { step: 'set_profile', print: 'fp1-0000abcd-3', action: 'tap', selector: { resourceId: `${W}later`, text: 'Not now' }, source: 'model', reason: 'skip', sample: ['Meet Meta AI'] };
  await store.record({ ...row, outcome: 'success' });
  await store.record({ ...row, outcome: 'success' });
  const rows = await store.lookup('set_profile', 'fp1-0000abcd-3');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].successes, 2);
  await assert.rejects(store.record({ ...row, action: 'back', selector: {}, outcome: 'success' }), /check/i, 'back is never stored');
  const indexes = (await db.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'wa_learned_screens'`)).rows.map((r) => r.indexname);
  assert.ok(!indexes.includes('wa_learned_screens_lookup'), 'no index duplicating the unique key');
  const rls = (await db.query(`SELECT relrowsecurity FROM pg_class WHERE relname = 'wa_learned_screens'`)).rows[0];
  assert.equal(rls.relrowsecurity, true);
  const grants = (await db.query(`SELECT grantee FROM information_schema.role_table_grants WHERE table_name = 'wa_learned_screens'`)).rows.map((r) => r.grantee);
  assert.ok(!grants.includes('anon') && !grants.includes('authenticated'));
});

test('a real number, code, e-mail or the company name is never stored, even when the model taps a control that shows one', async () => {
  const store = learnedScreensIn(db);
  const held = ['+966551234567', '966551234567', '551234567', '123456', 'Alpha Homes'];
  const nodes = [
    { text: 'Confirm your details', clickable: false },
    { text: 'Send SMS to +966 55 123 4567', resourceId: `${W}send_sms` },
    { text: '+٩٦٦ ٥٥ ١٢٣ ٤٥٦٧', resourceId: `${W}registration_phone` },
    { text: 'Alpha Homes', resourceId: `${W}biz_name` },
    { text: 'owner@example.com' },
  ];
  for (const target of [0, 1, 2, 3]) {
    const helper = createScreenHelper({ store, client: { messages: model({ action: 'tap', target, reason: `pick ${target} for Alpha Homes` }) } });
    await helper.decide({ step: 'enter_number', nodes, held });
    await helper.judge([{ text: 'Something else' }]);
  }
  const stored = (await db.query(`SELECT selector, sample, last_reason FROM public.wa_learned_screens WHERE step = 'enter_number'`)).rows;
  assert.ok(stored.length >= 3, 'the taps with a safe id were learned');
  // Control ids are WhatsApp's own (com.whatsapp.w4b:id/...); everything else must be free of personal data.
  const text = JSON.stringify(stored).replace(/com\.whatsapp\.w4b:id\/[a-z_]+/g, 'ID');
  assert.doesNotMatch(text, /\p{Nd}/u, 'no digit of any script outside control ids');
  assert.doesNotMatch(text, /@|example\.com|Alpha Homes/i);
  assert.ok(stored.every((row) => !('text' in row.selector) && !('contentDesc' in row.selector)), 'a label that masking changes is never part of a stored selector');
});

test('the per-order budget: the order row counts model calls and refuses the one after ORDER_MODEL_CALLS', async () => {
  const order = (await db.query(
    `INSERT INTO public.wa_line_service_orders(company, company_order_id, kind, phone_e164, checklist)
     VALUES ('alpha', '11111111-1111-4111-8111-111111111111', 'wassel', '+966551234567', $1::jsonb) RETURNING id`,
    [JSON.stringify(assistedChecklist())],
  )).rows[0].id;
  const budget = orderModelBudget(db, order);
  const answers = [];
  for (let i = 0; i < ORDER_MODEL_CALLS + 2; i += 1) answers.push(await budget.take());
  assert.equal(answers.filter(Boolean).length, ORDER_MODEL_CALLS);
  assert.equal((await db.query('SELECT screen_model_calls FROM public.wa_line_service_orders WHERE id = $1', [order])).rows[0].screen_model_calls, ORDER_MODEL_CALLS);
  // A new helper (next step or retry) on the same order is refused too: the cap is per order, not per helper.
  const helper = createScreenHelper({ client: { messages: model({ action: 'tap', target: 0, reason: 'x' }) }, budget });
  const decision = await helper.decide({ step: 'set_profile', nodes: [{ text: 'Not now', resourceId: `${W}later` }] });
  assert.deepEqual(decision, { action: 'hand_over', reason: 'screen_helper_order_limit' });
});

test('review2 4: re-running the migration on a table from an earlier version leaves it taps-only', async () => {
  // An earlier version allowed back and wait.
  await db.exec(`ALTER TABLE public.wa_learned_screens DROP CONSTRAINT IF EXISTS wa_learned_screens_action_check;
    ALTER TABLE public.wa_learned_screens ADD CONSTRAINT wa_learned_screens_action_check CHECK (action IN ('tap', 'back', 'wait'));
    INSERT INTO public.wa_learned_screens(step, fingerprint, action, source) VALUES ('set_profile', 'fp1-00000001-1', 'back', 'model');`);
  await db.exec(readFileSync(`${MIGRATIONS}20261208090000_line_service_learned_screens.sql`, 'utf8'));
  const left = (await db.query(`SELECT count(*)::int AS n FROM public.wa_learned_screens WHERE action <> 'tap'`)).rows[0].n;
  assert.equal(left, 0);
  await assert.rejects(db.query(`INSERT INTO public.wa_learned_screens(step, fingerprint, action, source) VALUES ('set_profile', 'fp1-00000002-1', 'wait', 'model')`), /check/i);
  const column = (await db.query(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'wa_line_service_orders' AND column_name = 'screen_model_calls'`)).rows[0].n;
  assert.equal(column, 1, 'the column is still there once, after a second run');
});

// Disposable PGlite checks for automatic Hatif onboarding (Sales V1 S6). No remote project, provider or environment file.
// The bootstrap is the calling database test's own (scripts/test-calling-database.mjs), plus the S6 migration.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE, uuid } from './lib/assistant-database.mjs';

const migration = suffix => {
  const name = readdirSync('supabase/migrations').find(n => n.endsWith(suffix));
  assert.ok(name, `migration ${suffix}`);
  return readFileSync('supabase/migrations/' + name, 'utf8');
};
const CALLING = ['_telephony_connections.sql','_maqsam_per_company.sql','_hatif_calls.sql','_calling_settings_health.sql','_calling_wallet.sql','_calling_fix_round_1.sql','_calling_live_periods.sql','_calling_retry_parking.sql','_calling_hatif_onboarding.sql','_calling_hatif_onboarding_round1.sql'];
async function load(db, suffix) {
  const sql = migration(suffix);
  try { await db.exec(sql); }
  catch (error) { throw new Error(`${suffix}: ${error.message}\n${error.where ?? ''}\n${error.position ? sql.slice(Math.max(0,error.position-180),Number(error.position)+100) : ''}`, { cause:error }); }
}
async function callingDatabase() {
  const db = await bootAssistantDatabase();
  await db.exec('ALTER ROLE service_role BYPASSRLS');
  await db.exec(`
    CREATE SCHEMA vault; CREATE SCHEMA net;
    CREATE TABLE vault.secrets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text UNIQUE,secret text NOT NULL,updated_at timestamptz DEFAULT now());
    CREATE VIEW vault.decrypted_secrets AS SELECT name,secret AS decrypted_secret FROM vault.secrets;
    CREATE FUNCTION vault.create_secret(text,text,text) RETURNS uuid LANGUAGE sql AS $$ INSERT INTO vault.secrets(name,secret) VALUES($2,$1) RETURNING id $$;
    CREATE FUNCTION vault.update_secret(uuid,text) RETURNS void LANGUAGE sql AS $$ UPDATE vault.secrets SET secret=$2,updated_at=now() WHERE id=$1 $$;
    CREATE FUNCTION net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer) RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Unexpected external request'; END $$;
    CREATE FUNCTION public.try_timestamptz(t text) RETURNS timestamptz LANGUAGE plpgsql AS $$ BEGIN RETURN t::timestamptz; EXCEPTION WHEN OTHERS THEN RETURN null; END $$;
    CREATE TABLE public.ai_automation_settings(call_result_ai boolean NOT NULL DEFAULT false);
    INSERT INTO public.ai_automation_settings VALUES(false);
    ALTER TABLE public.files ADD COLUMN owner_user_id uuid,ADD COLUMN model_id uuid,ADD COLUMN title text,ADD COLUMN document_type text,ADD COLUMN origin text,
      ADD COLUMN confidentiality text,ADD COLUMN checksum_sha256 text,ADD COLUMN size_bytes bigint,ADD COLUMN kind text;
    CREATE TABLE public.file_links(file_id uuid,model_id uuid,record_id uuid,role text,uploaded_by_user_id uuid,confidentiality text);
    CREATE TABLE storage.buckets(id text PRIMARY KEY,public boolean NOT NULL DEFAULT false,file_size_limit bigint,allowed_mime_types text[]);
    INSERT INTO storage.buckets(id,public) VALUES('call-recordings',true);
    CREATE POLICY call_recordings_public_read ON storage.objects FOR SELECT TO public USING(bucket_id='call-recordings');
    GRANT USAGE ON SCHEMA public,app_private,storage,vault TO service_role;
    GRANT ALL ON ALL TABLES IN SCHEMA public,app_private,storage,vault TO service_role;
    CREATE TABLE public.app_capture_queue(id bigserial PRIMARY KEY,call_log_id uuid UNIQUE,attempts integer NOT NULL DEFAULT 0,last_error text);
  `);
  const foundation = migration('_foundation_06.sql');
  for (const name of ['phone_strip_trunk_zero','phone_normalize']) {
    const sql = foundation.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\$function\\$;`))?.[0];
    assert.ok(sql, `real ${name}`); await db.exec(sql);
  }
  await db.exec(`
    CREATE FUNCTION public._sales_phone_calls_model_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM public.models WHERE name='phone_calls' $$;
    CREATE FUNCTION public._sales_followups_model_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM public.models WHERE name='followups' $$;
    CREATE FUNCTION public._followup_client_id_of(jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT $1->>'client_id' $$;
    CREATE FUNCTION public.missed_call_create_task(uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Unexpected duplicate legacy missed-call task'; END $$;
  `);
  const triggers = migration('_security_boundaries.sql');
  for (const name of ['tg_records_link_call_to_followup','tg_records_missed_call_task']) {
    const definition = triggers.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\(\\)[\\s\\S]*?\\$function\\$;`))?.[0];
    assert.ok(definition,`real ${name}`); await db.exec(definition);
  }
  await load(db,'_maqsam_auto_import.sql');
  await load(db,'_call_result_task.sql');
  const capture = migration('_call_capture_queue.sql').match(/CREATE OR REPLACE FUNCTION app_private\.capture_call_log\(\)[\s\S]*?END \$\$;/)?.[0];
  assert.ok(capture,'real call capture queue handoff'); await db.exec(capture);
  await db.exec(`CREATE OR REPLACE TRIGGER zz_alk_capture_call AFTER INSERT OR UPDATE OF status ON public.call_logs FOR EACH ROW
    WHEN (pg_catalog.current_setting('app.maqsam_import',true) IS DISTINCT FROM 'client_link_only') EXECUTE FUNCTION app_private.capture_call_log();
    UPDATE public.models SET schema='{"sections":[{"fields":[{"name":"phone_number","type":"phone"},{"name":"alternate_phone","type":"phone"}]}]}' WHERE name='clients';
    UPDATE public.app_workspaces SET settings=jsonb_set(settings,'{capture}','{"enabled":true,"since":"2020-01-01T00:00:00Z"}') WHERE kind='sales';
    INSERT INTO public.app_workspace_members(workspace_id,user_id) SELECT id,'${PEOPLE.other}' FROM public.app_workspaces WHERE kind='technical';
    INSERT INTO public.app_workspace_member_roles(member_id,role_id) SELECT m.id,r.id FROM public.app_workspace_members m
      JOIN public.app_workspaces w ON w.id=m.workspace_id JOIN public.app_workspace_roles r ON r.workspace_id=w.id AND r.key='admin'
      WHERE w.kind='technical' AND m.user_id='${PEOPLE.other}';
  `);
  for (const suffix of CALLING) await load(db,suffix);
  await db.exec('GRANT ALL ON ALL TABLES IN SCHEMA public,app_private TO service_role');
  return db;
}


const db = await callingDatabase();
let passed = 0;
const pass = name => { passed++; console.log('PASS', name); };
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const root = async () => db.exec('RESET ROLE');
const as = async user => db.exec(`SET ROLE authenticated;SELECT set_config('test.auth_uid','${user}',false)`);
const status = async user => { await as(user); try { return (await db.query('SELECT public.app_telephony_onboarding_status() v')).rows[0].v; } finally { await root(); } };
const apply = async (action, payload = {}, actor = PEOPLE.other) => {
  await db.exec('RESET ROLE'); await db.exec('SET ROLE service_role');
  try { return (await db.query('SELECT public.app_telephony_onboarding_apply($1,$2,$3) v', [actor, action, JSON.stringify(payload)])).rows[0].v; }
  finally { await root(); }
};
const refused = async (fn, pattern) => assert.rejects(fn, error => pattern.test(String(error.message)));
const techRole = async () => (await one(`SELECT r.id FROM public.app_workspace_roles r JOIN public.app_workspaces w ON w.id=r.workspace_id WHERE w.kind='technical' AND r.key='admin'`)).id;
const REG = '3fa85f64-5717-4562-b3fc-2c963f66afa6', WS = '5fa85f64-5717-4562-b3fc-2c963f66afa7', PLAN = '7fa85f64-5717-4562-b3fc-2c963f66afa9';
const NUMBER = '8fa85f64-5717-4562-b3fc-2c963f66afaa', QUOTE = '9fa85f64-5717-4562-b3fc-2c963f66afab';
const DETAILS = { company_name_ar: 'شركة نموذج', company_name_en: 'Sample Co', cr_number: '1010000000', business_size: 3, owner_name: 'سارة', email: 'owner@example.test' };
const SECRET = 'synthetic-workspace-secret-shown-once';

try {
  const seeded = await one(`SELECT count(*)::int n, bool_and(c.label_ar <> '' AND c.label_en <> '' AND c.workspace_kind='technical') labelled
    FROM public.app_workspace_role_permissions p JOIN public.app_permission_catalog c ON c.key=p.permission_key
    WHERE p.role_id=$1 AND p.permission_key IN ('calls.connection_manage.hatif_register','calls.connection_manage.hatif_plan','calls.connection_manage.hatif_number','calls.connection_manage.hatif_contract')`, [await techRole()]);
  assert.deepEqual(seeded, { n: 4, labelled: true });
  const others = await one(`SELECT count(*)::int n FROM public.app_workspace_role_permissions p WHERE p.permission_key LIKE 'calls.connection\_manage.hatif\_%'
    AND NOT EXISTS (SELECT 1 FROM public.app_workspace_role_permissions q WHERE q.role_id=p.role_id AND q.permission_key='calls.connection_manage')`);
  assert.equal(others.n, 0);
  pass('four bilingual Technical permissions are seeded only to roles holding calls.connection_manage');

  await refused(() => status(PEOPLE.agent), /Permission required/);
  assert.deepEqual({ ...(await status(PEOPLE.other)), prefill: undefined }, { onboarding: null, other_connection: false, prefill: undefined });
  await as(PEOPLE.other);
  await refused(() => db.query('SELECT * FROM public.app_telephony_onboarding'), /permission denied/);
  await refused(() => db.query(`SELECT public.app_telephony_onboarding_apply($1,'cancel','{}')`, [PEOPLE.other]), /permission denied/);
  await refused(() => db.query('SELECT public.app_telephony_onboarding_handles()'), /permission denied/);
  await root();
  await refused(() => apply('registered', { ...DETAILS, mobile: '+966500000001', terms_accepted: true, registration_id: REG }, PEOPLE.agent), /Permission required/);
  pass('browsers read only the status view; the writer and handles are service-only and check the actor again');

  await refused(() => apply('registered', { ...DETAILS, mobile: '+966500000001', terms_accepted: false, registration_id: REG }), /terms/);
  await refused(() => apply('registered', { ...DETAILS, mobile: '0500000001', terms_accepted: true, registration_id: REG }), /check constraint|violates/);
  await refused(() => apply('mobile_verified'), /No Hatif onboarding is open/);
  let view = await apply('registered', { ...DETAILS, mobile: '+966500000001', terms_accepted: true, registration_id: REG, expires_at: '2026-11-17T10:00:00Z' });
  assert.equal(view.onboarding.step, 'mobile_code');
  assert.equal(view.onboarding.terms_accepted, true);
  await refused(() => apply('completed', { workspace_id: WS, client_id: 'c', client_secret: SECRET }), /Both codes/);
  pass('registration needs accepted terms and a Saudi mobile, and codes come before the key');

  view = await apply('failed', { for: 'mobile_verified', code: 'wrong_code' });
  assert.deepEqual([view.onboarding.last_error, view.onboarding.consecutive_failures, view.onboarding.needs_help], ['wrong_code', 0, false]);
  for (let i = 0; i < 3; i++) view = await apply('failed', { for: 'mobile_verified', code: 'unavailable' });
  assert.deepEqual([view.onboarding.consecutive_failures, view.onboarding.needs_help], [3, true]);
  view = await apply('mobile_verified');
  assert.deepEqual([view.onboarding.step, view.onboarding.last_error, view.onboarding.needs_help], ['email_code', null, false]);
  pass('a wrong code is not counted; three Hatif failures mark "needs help"; success clears both');

  view = await apply('email_code_sent', { requires_email_verification: true });
  await refused(() => apply('completed', { workspace_id: WS, client_id: 'c', client_secret: SECRET }), /Both codes/);
  await apply('email_verified');
  await db.query(`INSERT INTO public.app_telephony_connections(provider,status,vault_credential_name,webhook_secret_name) VALUES('maqsam','archived','telephony/x','telephony/x/webhook_secret')`);
  view = await apply('completed', { workspace_id: WS, client_id: 'synthetic-client-0042', client_secret: SECRET });
  assert.equal(view.onboarding.step, 'plan');
  assert.equal(view.onboarding.key_saved, true);
  assert.equal(view.other_connection, false);
  const connection = await one(`SELECT * FROM public.app_telephony_connections WHERE id=$1`, [view.onboarding.connection_id]);
  assert.deepEqual([connection.provider, connection.status, connection.credentials_saved, connection.client_id_last4], ['hatif', 'draft', true, '0042']);
  assert.equal((await one(`SELECT secret FROM vault.secrets WHERE name=$1`, [`telephony/${connection.id}/client_secret`])).secret, SECRET);
  const row = await one(`SELECT row_to_json(o)::text t FROM public.app_telephony_onboarding o`);
  assert.ok(!row.t.includes(SECRET) && !JSON.stringify(view).includes(SECRET) && !JSON.stringify(await status(PEOPLE.other)).includes(SECRET));
  const viaRpc = await one(`SELECT public.app_telephony_credentials($1) v`, [connection.id]);
  assert.equal(viaRpc.v.client_secret, SECRET);
  pass('completing stores the workspace key only in this company\'s Vault, on a new Hatif connection the calling wizard continues');

  view = await apply('completed', { workspace_id: WS, client_id: 'synthetic-client-0043', client_secret: SECRET + '-2' }).catch(e => e);
  assert.match(String(view.message), /Both codes|not awaited/);
  pass('a second completion after the key is saved is refused (step moved on)');

  await refused(() => apply('number_chosen', { phone_number_id: NUMBER, phone_number: '+966112345678', number_type: 'FixedNumber', number_region: 'Riyadh' }), /after the plan/);
  view = await apply('plan_chosen', { plan_id: PLAN, plan_name_ar: 'المؤسس', plan_name_en: 'Builder', plan_price: 299000, plan_setup_fee: 0, billing_cycle: 'Monthly' });
  assert.equal(view.onboarding.step, 'number');
  await refused(() => apply('number_chosen', { phone_number_id: NUMBER, phone_number: '+966112345678', number_type: 'Landline', number_region: 'Riyadh' }), /check constraint|violates/);
  view = await apply('number_chosen', { phone_number_id: NUMBER, phone_number: '+966112345678', number_type: 'FixedNumber', number_region: 'Riyadh' });
  assert.equal(view.onboarding.step, 'payment');
  await refused(() => apply('quote_created', { quote_id: QUOTE, status: 'Pending', amount: 299000, vat_amount: 44850, total_amount: 343850, payment_url: 'http://pay.example.invalid/q' }), /check constraint|violates/);
  view = await apply('quote_created', { quote_id: QUOTE, status: 'Pending', amount: 299000, vat_amount: 44850, total_amount: 343850, payment_url: 'https://pay.example.invalid/q', expires_at: '2026-11-23T10:00:00Z' });
  assert.equal(view.onboarding.payment_url, 'https://pay.example.invalid/q');
  await refused(() => apply('quote_status', { quote_id: PLAN, status: 'Paid', paid: true }), /not a payment link of this onboarding/);
  view = await apply('quote_status', { quote_id: QUOTE, status: 'Pending', paid: false });
  assert.equal(view.onboarding.step, 'payment');
  view = await apply('plan_chosen', { plan_id: PLAN, plan_name_ar: 'المؤسس', plan_name_en: 'Builder', plan_price: 299000, plan_setup_fee: 0, billing_cycle: 'Monthly' });
  assert.deepEqual([view.onboarding.step, view.onboarding.payment_url], ['payment', null]);
  await apply('quote_created', { quote_id: QUOTE, status: 'Pending', amount: 299000, vat_amount: 44850, total_amount: 343850, payment_url: 'https://pay.example.invalid/q', expires_at: '2026-11-23T10:00:00Z' });
  view = await apply('quote_status', { quote_id: QUOTE, status: 'Paid', paid: true });
  assert.deepEqual([view.onboarding.step, view.onboarding.paid], ['contract', true]);
  await refused(() => apply('plan_chosen', { plan_id: PLAN, plan_price: 1 }), /before payment/);
  pass('plan, then number, then one payment link; changing the plan before paying drops the old link; paid locks both');

  const role = await techRole();
  await db.query(`DELETE FROM public.app_workspace_role_permissions WHERE role_id=$1 AND permission_key='calls.connection_manage.hatif_contract'`, [role]);
  await refused(() => apply('activation_link', { url: 'https://activate.example.invalid/x' }), /calls\.connection_manage\.hatif_contract/);
  await refused(() => apply('failed', { for: 'activation_link', code: 'unavailable' }), /calls\.connection_manage\.hatif_contract/);
  await db.query(`INSERT INTO public.app_workspace_role_permissions VALUES($1,'calls.connection_manage.hatif_contract','all')`, [role]);
  view = await apply('activation_link', { url: 'https://activate.example.invalid/x' });
  view = await apply('contract_status', { number_status: 5, number: '+966112345678' });
  assert.deepEqual([view.onboarding.step, view.onboarding.contract_signed], ['contract', false]);
  view = await apply('contract_status', { number_status: 6 });
  assert.deepEqual([view.onboarding.step, view.onboarding.contract_signed, view.onboarding.number_active], ['webhook', true, false]);
  view = await apply('contract_status', { number_status: 2 });
  assert.equal(view.onboarding.number_active, true);
  await refused(() => apply('cancel'), /cannot be cancelled/);
  pass('each step checks its own permission; contract 5 → 6 hands over to the webhook step; 2 marks the number active');

  // BW-3: a step permission without the parent calls.connection_manage opens nothing.
  await db.query(`DELETE FROM public.app_workspace_role_permissions WHERE role_id=$1 AND permission_key='calls.connection_manage'`, [role]);
  await refused(() => apply('contract_status', { number_status: 2 }), /calls\.connection_manage and/);
  await refused(() => status(PEOPLE.other), /Permission required/);
  await db.query(`INSERT INTO public.app_workspace_role_permissions VALUES($1,'calls.connection_manage','all')`, [role]);
  pass('every action and the status read need calls.connection_manage as well as the step permission');

  // BW-6: a removed connection finishes the card and allows a new onboarding.
  const finishedConnection = view.onboarding.connection_id;
  await db.query(`UPDATE public.app_telephony_connections SET status='archived' WHERE id=$1`, [finishedConnection]);
  view = await status(PEOPLE.other);
  assert.deepEqual([view.onboarding, view.other_connection], [null, false]);
  assert.equal((await one(`SELECT step FROM public.app_telephony_onboarding WHERE connection_id=$1`, [finishedConnection])).step, 'finished');
  await refused(() => apply('registered', { ...DETAILS, cr_number: '12345', mobile: '+966500000002', terms_accepted: true, registration_id: REG }), /10-digit/);
  view = await apply('registered', { ...DETAILS, mobile: '+966500000002', terms_accepted: true, registration_id: REG });
  assert.equal(view.onboarding.step, 'mobile_code');
  pass('removing the connection finishes the card; a new onboarding may start; the CR number is 10 digits');

  // BW-1: before the account exists, cancel; after the key is saved, continue by hand and keep the key.
  await refused(() => apply('abandon'), /cancel instead/);
  await apply('cancel');
  assert.equal((await status(PEOPLE.other)).onboarding, null);
  await apply('registered', { ...DETAILS, mobile: '+966500000003', terms_accepted: true, registration_id: REG });
  await apply('mobile_verified'); await apply('email_code_sent', { requires_email_verification: false });
  view = await apply('completed', { workspace_id: WS, client_id: 'synthetic-client-0099', client_secret: SECRET });
  const kept = view.onboarding.connection_id;
  view = await apply('abandon');
  assert.equal(view.onboarding, null);
  assert.equal((await one(`SELECT status, credentials_saved FROM public.app_telephony_connections WHERE id=$1`, [kept])).credentials_saved, true);
  assert.equal((await one(`SELECT secret FROM vault.secrets WHERE name=$1`, [`telephony/${kept}/client_secret`])).secret, SECRET);
  pass('cancel before the account exists; "continue by hand" afterwards keeps the draft connection and its Vault key');

  // BW-2: an earlier unpaid link stays payable; paying it wins and restores its plan and number.
  await db.query(`UPDATE public.app_telephony_connections SET status='archived' WHERE id=$1`, [kept]);
  await apply('registered', { ...DETAILS, mobile: '+966500000004', terms_accepted: true, registration_id: REG });
  await apply('mobile_verified'); await apply('email_code_sent', { requires_email_verification: false });
  await apply('completed', { workspace_id: WS, client_id: 'synthetic-client-0100', client_secret: SECRET });
  await apply('plan_chosen', { plan_id: PLAN, plan_name_ar: 'المؤسس', plan_name_en: 'Builder', plan_price: 299000, plan_setup_fee: 0, billing_cycle: 'Monthly' });
  await apply('number_chosen', { phone_number_id: NUMBER, phone_number: '+966112345678', number_type: 'FixedNumber', number_region: 'Riyadh' });
  await apply('quote_created', { quote_id: QUOTE, status: 'Pending', amount: 299000, vat_amount: 44850, total_amount: 343850, payment_url: 'https://pay.example.invalid/first', expires_at: '2026-11-23T10:00:00Z' });
  const SECOND_PLAN = '7fa85f64-5717-4562-b3fc-2c963f66afb0', SECOND_QUOTE = '9fa85f64-5717-4562-b3fc-2c963f66afb1';
  view = await apply('plan_chosen', { plan_id: SECOND_PLAN, plan_name_ar: 'النمو', plan_name_en: 'Growth', plan_price: 599000, plan_setup_fee: 0, billing_cycle: 'Monthly' });
  assert.equal(view.onboarding.earlier_quotes.length, 1);
  assert.equal(view.onboarding.earlier_quotes[0].payment_url, 'https://pay.example.invalid/first');
  await apply('quote_created', { quote_id: SECOND_QUOTE, status: 'Pending', amount: 599000, vat_amount: 89850, total_amount: 688850, payment_url: 'https://pay.example.invalid/second', expires_at: '2026-11-23T10:00:00Z' });
  await refused(() => apply('quote_status', { quote_id: '9fa85f64-5717-4562-b3fc-2c963f66afff', status: 'Paid', paid: true }), /not a payment link/);
  view = await apply('quote_status', { quote_id: QUOTE, status: 'Paid', paid: true });
  assert.deepEqual([view.onboarding.step, view.onboarding.plan_name_en, view.onboarding.quote_total, view.onboarding.payment_url], ['contract', 'Builder', 343850, 'https://pay.example.invalid/first']);
  pass('changing the plan keeps the earlier unpaid link; a payment on it wins with its own plan, number and amount');

  // The trigger's other path: the connection going live also finishes the card.
  const liveConnection = view.onboarding?.connection_id ?? (await one(`SELECT connection_id FROM public.app_telephony_onboarding WHERE step='contract'`)).connection_id;
  await db.query(`UPDATE public.app_telephony_connections SET status='live' WHERE id=$1`, [liveConnection]);
  assert.equal((await one(`SELECT step FROM public.app_telephony_onboarding WHERE connection_id=$1`, [liveConnection])).step, 'finished');
  assert.equal((await status(PEOPLE.other)).onboarding, null);
  pass('the connection going live finishes the card');

  view = await status(PEOPLE.other);
  assert.equal(view.prefill.email, 'other@example.test');
  pass('the status read carries a prefill for the details form');

  await db.query(`UPDATE public.app_telephony_onboarding SET step='cancelled' WHERE step NOT IN ('finished','manual')`);
  await db.query(`UPDATE public.app_telephony_connections SET status='archived' WHERE status<>'archived'`);
  await db.query(`UPDATE public.app_telephony_connections SET status='draft' WHERE id=$1`, [kept]);
  view = await status(PEOPLE.other);
  assert.equal(view.other_connection, true);
  await refused(() => apply('registered', { ...DETAILS, mobile: '+966500000009', terms_accepted: true, registration_id: REG }), /already exists/);
  pass('a company with an open phone connection cannot start a second Hatif registration');

  console.log(`${passed} calling onboarding database checks passed; synthetic data only.`);
} finally {
  await db.close();
}

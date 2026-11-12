// Local PGlite checks for the wallet migrations. Synthetic rows only: no environment files,
// remote databases, payment providers or other network calls. Run: node scripts/test-wallet-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE, uuid } from './lib/assistant-database.mjs';

const load = async (db, name) => {
  const sql = readFileSync('supabase/migrations/' + name, 'utf8');
  try { await db.exec(sql); }
  catch (e) {
    console.error('MIGRATION FAILED:', name, e.message, e.where ?? '', e.position ? sql.slice(Math.max(0, e.position - 300), +e.position + 100) : '');
    throw e;
  }
};
const aiMigration = (suffix) => {
  const name = readdirSync('supabase/migrations').find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  return name;
};

const fixtureSql = `
CREATE TABLE public.ai_price_book (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), provider text NOT NULL, model text NOT NULL,
  input_per_m numeric(12,6), output_per_m numeric(12,6), cache_read_per_m numeric(12,6), cache_write_per_m numeric(12,6),
  unit_price numeric(12,6), unit_kind text, effective_from timestamptz NOT NULL DEFAULT '-infinity', source text, notes text,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid, UNIQUE (provider, model, effective_from));
CREATE TABLE public.ai_usage (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created_at timestamptz NOT NULL DEFAULT now(),
  area text NOT NULL, call_site text NOT NULL, operation text, provider text NOT NULL, model text NOT NULL, status text NOT NULL DEFAULT 'ok',
  error text, is_fallback boolean NOT NULL DEFAULT false, fallback_from text, input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0, cache_read_tokens integer NOT NULL DEFAULT 0, cache_write_tokens integer NOT NULL DEFAULT 0,
  units numeric(14,4), unit_kind text, cost_usd numeric(14,6), cost_known boolean NOT NULL DEFAULT false, latency_ms integer,
  user_id uuid, entity_kind text, entity_id text, request_id text, meta jsonb NOT NULL DEFAULT '{}');
ALTER TABLE ai_usage ENABLE ROW LEVEL SECURITY; ALTER TABLE ai_price_book ENABLE ROW LEVEL SECURITY;
GRANT ALL ON ai_usage, ai_price_book TO authenticated;
CREATE POLICY app_permission_read ON ai_usage FOR SELECT TO authenticated USING (true);
CREATE POLICY app_foundation_administrator ON ai_usage FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY app_permission_read ON ai_price_book FOR SELECT TO authenticated USING (true);
CREATE POLICY app_foundation_administrator ON ai_price_book FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE FUNCTION public.ai_price_for(p_provider text, p_model text, p_at timestamptz DEFAULT now()) RETURNS ai_price_book
LANGUAGE sql STABLE AS $$
  SELECT * FROM public.ai_price_book b WHERE b.provider = p_provider AND b.effective_from <= p_at
     AND (b.model = p_model OR p_model LIKE b.model || '%')
   ORDER BY (b.model = p_model) DESC, length(b.model) DESC, b.effective_from DESC LIMIT 1 $$;
CREATE FUNCTION public.ai_usage_cost(u ai_usage) RETURNS numeric LANGUAGE plpgsql STABLE AS $$
DECLARE p public.ai_price_book; total numeric := 0; saw_price boolean := false;
BEGIN
  p := public.ai_price_for(u.provider, u.model, u.created_at);
  IF p.id IS NULL THEN RETURN NULL; END IF;
  IF u.units IS NOT NULL AND u.units > 0 THEN IF p.unit_price IS NULL THEN RETURN NULL; END IF; total := total + u.units * p.unit_price; saw_price := true; END IF;
  IF u.input_tokens > 0 THEN IF p.input_per_m IS NULL THEN RETURN NULL; END IF; total := total + u.input_tokens::numeric / 1000000 * p.input_per_m; saw_price := true; END IF;
  IF u.output_tokens > 0 THEN IF p.output_per_m IS NULL THEN RETURN NULL; END IF; total := total + u.output_tokens::numeric / 1000000 * p.output_per_m; saw_price := true; END IF;
  IF u.cache_read_tokens > 0 THEN IF p.cache_read_per_m IS NULL THEN RETURN NULL; END IF; total := total + u.cache_read_tokens::numeric / 1000000 * p.cache_read_per_m; saw_price := true; END IF;
  IF u.cache_write_tokens > 0 THEN IF p.cache_write_per_m IS NULL THEN RETURN NULL; END IF; total := total + u.cache_write_tokens::numeric / 1000000 * p.cache_write_per_m; saw_price := true; END IF;
  IF NOT saw_price THEN IF p.input_per_m IS NOT NULL OR p.unit_price IS NOT NULL THEN RETURN 0; END IF; RETURN NULL; END IF;
  RETURN round(total, 6);
END $$;
CREATE FUNCTION public.tg_ai_usage_cost() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c numeric;
BEGIN
  IF NEW.cost_usd IS NOT NULL AND NEW.cost_known THEN RETURN NEW; END IF;
  c := public.ai_usage_cost(NEW); NEW.cost_usd := c; NEW.cost_known := (c IS NOT NULL); RETURN NEW;
END $$;
CREATE TRIGGER ai_usage_cost_fill BEFORE INSERT ON ai_usage FOR EACH ROW EXECUTE FUNCTION tg_ai_usage_cost();
CREATE FUNCTION public.ai_price_set(p_provider text, p_model text) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF NOT (auth.uid() IS NULL OR app_private.has('technical', 'ai.usage_manage')) THEN RAISE EXCEPTION 'ai_price_set: admin only' USING ERRCODE = 'WS403'; END IF;
  RETURN 1;
END $$;
GRANT EXECUTE ON FUNCTION public.ai_price_set(text, text) TO authenticated;
CREATE TABLE public.claude_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text, payload jsonb);
GRANT INSERT ON claude_jobs TO authenticated;
ALTER TABLE files ADD COLUMN kind text, ADD COLUMN size_bytes bigint, ADD COLUMN document_type text;
CREATE TABLE public.file_enrichment_settings(id boolean PRIMARY KEY DEFAULT true, is_enabled boolean NOT NULL DEFAULT true);
INSERT INTO file_enrichment_settings VALUES (true, true);
CREATE TABLE public.file_enrichment_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid NOT NULL, status text NOT NULL DEFAULT 'queued',
  reason text, attempts integer NOT NULL DEFAULT 0, worker_id text, error text, created_at timestamptz NOT NULL DEFAULT now(), started_at timestamptz, finished_at timestamptz);
CREATE TABLE public.app_client_summaries(client_id uuid PRIMARY KEY, summary text, covered_until timestamptz, updates_since_full integer DEFAULT 0,
  mode text, generated_at timestamptz DEFAULT now(), version integer DEFAULT 0);
CREATE TABLE public.app_client_summary_queue(client_id uuid PRIMARY KEY, reason text NOT NULL, force_full boolean NOT NULL DEFAULT false,
  requested_at timestamptz NOT NULL DEFAULT now(), next_at timestamptz NOT NULL DEFAULT now(), attempts integer NOT NULL DEFAULT 0, claimed_at timestamptz, last_error text);
CREATE FUNCTION app_private.client_summary_latest(p_client uuid) RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT now() $$;
CREATE FUNCTION app_private.client_summary_allowed(p_client uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid() IS NOT NULL $$;
CREATE TABLE public.mos_writing_settings(id boolean PRIMARY KEY DEFAULT true, is_enabled boolean NOT NULL DEFAULT true);
INSERT INTO mos_writing_settings VALUES (true, true);
CREATE TABLE public.mos_writing_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL, status text NOT NULL DEFAULT 'queued', card_id uuid,
  input jsonb NOT NULL DEFAULT '{}', result jsonb, error text, error_kind text, stage text, attempts integer NOT NULL DEFAULT 0, max_attempts integer NOT NULL DEFAULT 3,
  worker_id text, heartbeat_at timestamptz, run_after timestamptz NOT NULL DEFAULT now(), cost_usd numeric, requested_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), started_at timestamptz, finished_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now());
`;
const aiMigrationNames = ['_ai_billing_core.sql', '_ai_budget_waits.sql', '_ai_billing_fixes.sql', '_ai_billing_notices.sql',
  '_ai_billing_operator.sql', '_ai_billing_contact.sql', '_ai_billing_handoffs.sql', '_ai_billing_corrections.sql',
  '_ai_billing_support_shape.sql', '_ai_billing_approved_maximum.sql'].map(aiMigration);
const walletMigrationNames = [
  '20261112100000_wallet_core.sql', '20261112100001_wallet_price_list_meters.sql', '20261112100002_wallet_ai.sql',
  '20261112100003_wallet_subscriptions.sql', '20261112100004_wallet_topups.sql', '20261112100005_wallet_alerts_statements.sql',
  '20261112100006_storage_usage.sql', '20261112100007_wallet_permissions.sql', '20261112100008_wallet_hold_final.sql',
];
const bootWalletDatabase = async () => {
  const database = await bootAssistantDatabase();
  await database.exec(fixtureSql);
  for (const name of [...aiMigrationNames, ...walletMigrationNames]) await load(database, name);
  return database;
};
const db = await bootWalletDatabase();

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const one = async (sql, args = []) => (await q(sql, args))[0];
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0, failed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) {
    failed += 1; console.error('FAIL', name, '\n ', e.stack ?? e.message);
    if (e.internalQuery || e.where) console.error('  SQL detail:', { internalQuery: e.internalQuery, where: e.where });
    process.exitCode = 1;
  }
};
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const resetRole = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const value = (a) => Array.isArray(a) ? `{${a.join(',')}}` : a !== null && typeof a === 'object' ? JSON.stringify(a) : a;
const call = async (user, fn, ...args) => {
  await as(user);
  try { return (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args.map(value))).rows[0]?.v; }
  finally { await resetRole(); }
};
const server = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args.map(value))).rows[0]?.v;
const privateCall = async (fn, ...args) => (await db.query(`select app_private.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args.map(value))).rows[0]?.v;
const denied = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); assert.fail(`${fn} was not refused`); }
  catch (e) { assert.equal(e.code, '42501', `${fn}: ${e.message}`); return e.message; }
};
const near = (a, b, eps = 0.0001) => assert.ok(Math.abs(Number(a) - Number(b)) <= eps, `${a} is not ${b}`);
const month = await scalar(`select app_private.ai_month_of(now())::text`);
const lastMonth = await scalar(`select (date_trunc('month', now() at time zone app_private.ai_zone()) - interval '1 month')::date::text`);
const twoBack = await scalar(`select ($1::date - interval '1 month')::date::text`, [lastMonth]);
const record = (row = {}) => q(`insert into ai_usage(area, call_site, provider, model, status, error, input_tokens, output_tokens,
    user_id, meta, created_at, cost_usd, cost_known)
  values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,coalesce($11::timestamptz,now()),$12,$13) returning *`,
  [row.area ?? 'sales', row.callSite ?? 'api/_lib/appAgent', row.provider ?? 'anthropic', row.model ?? 'claude-opus-5-5',
   row.status ?? 'ok', row.error ?? null, row.input ?? 0, row.output ?? 0, row.user ?? null, JSON.stringify(row.meta ?? {}),
   row.at ?? null, row.cost ?? null, row.cost !== undefined]).then((r) => r[0]);
const wallet = () => one(`select * from app_wallet where id`);
let setupSequence = 0;
const setMain = async (target) => {
  const before = Number((await wallet()).balance_sar);
  const delta = Number(target) - before;
  if (delta === 0) return;
  setupSequence += 1;
  await q(`insert into app_wallet_ledger(kind, amount_sar, pocket, ref, meta, balance_after)
    values ('adjust',$1,'main',$2,'{"test_setup":true}',$3)`, [delta, `test-setup-main-${setupSequence}`, target]);
  await q(`update app_wallet set balance_sar = $1 where id`, [target]);
};
const setIncluded = async (target, atMonth = month) => {
  const before = Number((await wallet()).included_sar);
  const delta = Number(target) - before;
  if (delta !== 0) {
    setupSequence += 1;
    await q(`insert into app_wallet_ledger(kind, service_key, amount_sar, pocket, ref, meta, balance_after)
      values ($1,'ai',$2,'included',$3,'{"test_setup":true}',$4)`,
      [delta > 0 ? 'included_grant' : 'included_expire', delta, `test-setup-included-${setupSequence}`, target]);
  }
  await q(`update app_wallet set included_sar = $1, included_month = $2 where id`, [target, atMonth]);
};
const resetWallet = async (main = 1000, included = 0) => {
  await db.exec(`DELETE FROM app_wallet_holds; DELETE FROM app_ai_holds; DELETE FROM app_subscriptions; DELETE FROM app_addon_requests;
    DELETE FROM app_meter_events; DELETE FROM app_wallet_tax_exports; DELETE FROM app_wallet_payments; DELETE FROM app_billing_notices;
    DELETE FROM app_storage_snapshots; DELETE FROM app_storage_readings; DELETE FROM storage.objects;
    DELETE FROM ai_usage; DELETE FROM app_ai_months WHERE closed_at IS NULL; DELETE FROM app_ai_credit;
    UPDATE app_ai_features SET state='on', paused_reason=NULL, paused_at=NULL, paused_detail=NULL, retry_at=NULL, probe_until=NULL,
      failures=0, hour_start=NULL, hour_calls=0;
    UPDATE app_wallet SET held_sar=0, floor_sar=200, state='active', grace_since=NULL, owed_sar=0, discount_pct=0,
      credit_limit_sar=0, subscriptions_enabled=false, included_storage_gb=8, storage_block_uploads=false;
    UPDATE app_wallet_alert_settings SET low_balance_sar=10, daily_alarm_sar=1000000, recipients='{}',
      pause_ai_on_alarm=false, low_alerted=false;`);
  await setIncluded(included);
  await setMain(main);
};
const balanceInvariant = async () => {
  const w = await wallet();
  const sum = await scalar(`select coalesce(sum(amount_sar),0) from app_wallet_ledger where pocket='main'`);
  near(w.balance_sar, sum);
};
const configureParties = () => db.exec(`UPDATE app_ai_billing_settings SET
  issuer='{"name_en":"Wassel Test","vat_number":"300000000000003","address_en":"Riyadh","iban":"TEST-IBAN"}',
  buyer='{"name_en":"Synthetic Buyer"}'`);
await db.exec(`CREATE TABLE test_entitlements(module text, entitled boolean, source text, paid_until date, note text);
  CREATE FUNCTION app_private.entitlement_set(p_module text, p_entitled boolean, p_source text, p_paid_until date, p_note text)
  RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
  BEGIN INSERT INTO test_entitlements VALUES (p_module,p_entitled,p_source,p_paid_until,p_note); END $$;`);

await check('AI postpaid reserve, billing and month close do not touch the wallet ledger', async () => {
  const hold = await server('app_ai_reserve', 'whatsapp_assistant', 'api/_lib/appAgent', PEOPLE.agent, null, {});
  assert.equal(hold.ok, true);
  const row = await record({ input: 100_000, output: 10_000, user: PEOPLE.agent, meta: { ai_hold_id: hold.hold_id } });
  near(row.billed_sar, 2.925); assert.equal(row.bill_class, 'billable');
  await record({ cost: 1, at: `${twoBack}T12:00:00Z` });
  const closed = await server('app_ai_month_close', twoBack, true);
  near(closed.used_sar, 4.88); assert.equal(closed.invoice_id, undefined);
  assert.equal(await scalar(`select count(*)::int from app_wallet_ledger`), 0);
  near((await wallet()).balance_sar, 0);
});

await check('the plan gate runs before an AI hold and keeps the existing refusal shape', async () => {
  await db.exec(`CREATE FUNCTION app_private.ai_feature_in_plan(p_feature text) RETURNS boolean
    LANGUAGE sql STABLE AS $$ SELECT false $$`);
  const before = await scalar(`select count(*)::int from app_ai_holds`);
  const refused = await server('app_ai_reserve', 'translation', 'worker/translateProvider', null, null, {});
  assert.deepEqual(refused, { ok: false, reason: 'feature_not_offered', feature: 'translation' });
  assert.equal(await scalar(`select count(*)::int from app_ai_holds`), before);
  await db.exec(`DROP FUNCTION app_private.ai_feature_in_plan(text)`);
});

await check('shadow charges, meters, holds, subscriptions and payments move no money', async () => {
  await configureParties();
  assert.equal((await server('app_wallet_charge', 'ads_spend', 10, 'shadow-charge', {})).mode, 'shadow');
  assert.equal((await server('app_meter_record', 'x_post', 1, 'shadow-meter', {}, null)).mode, 'shadow');
  const hold = await server('app_wallet_hold_open', 'ads_spend', 20, 'shadow-hold', null, {});
  assert.equal(hold.mode, 'shadow');
  assert.equal((await server('app_wallet_hold_settle', hold.hold_ref, 10, true, {})).mode, 'shadow');
  const sub = await server('app_subscription_activate', 'pitr', 1, 'shadow-sub', {});
  assert.equal(sub.mode, 'shadow'); assert.equal(await scalar(`select count(*)::int from test_entitlements`), 0);
  const refused = await call(PEOPLE.owner, 'app_wallet_topup_start', 100);
  assert.equal(refused.ok, false); assert.equal(refused.reason, 'wallet_not_active');
  assert.ok(refused.message_en.length > 0 && refused.message_ar.length > 0);
  assert.equal((await server('app_wallet_transfer_topup', 100, 'shadow-bank', null)).reason, 'wallet_not_active');
  assert.equal((await server('app_wallet_can_spend', 'ads_spend', 1)).mode, 'shadow');
  const shadowDebit = await server('app_wallet_debit', 'adjust', 25, 'shadow-adjust', 'synthetic correction', {});
  assert.equal(shadowDebit.mode, 'shadow'); near(shadowDebit.balance_sar, 0);
  const shadowRefund = await server('app_wallet_debit', 'refund', 1, 'shadow-refund', 'synthetic refund', { credit_note: 'CN-SHADOW' });
  assert.equal(shadowRefund.mode, 'shadow'); near(shadowRefund.balance_sar, 0);
  assert.equal((await server('app_wallet_debit', 'refund', 1, 'shadow-no-note', 'synthetic refund', {})).reason, 'credit_note_required');
  assert.equal(await scalar(`select count(*)::int from app_ai_payments`), 0, 'wallet payments use their own table');
  assert.equal(await scalar(`select count(*)::int from app_wallet_payments`), 0);
  assert.equal(await scalar(`select count(*)::int from app_wallet_tax_exports`), 0);
  const summary = await call(PEOPLE.owner, 'app_wallet_summary');
  assert.equal(summary.low, false); near(summary.topup_min_sar, 50); near(summary.topup_max_sar, 20000);
  assert.equal(await scalar(`select count(*)::int from app_wallet_ledger`), 0);
  const w = await wallet(); near(w.balance_sar, 0); near(w.included_sar, 0); near(w.held_sar, 0);
});

await check('shadow thresholds and every billing notice kind stay silent', async () => {
  assert.equal((await wallet()).billing_mode, 'ai_postpaid');
  assert.equal(await scalar(`select count(*)::int from app_billing_notices`), 0);
  await db.exec(`UPDATE app_wallet_alert_settings SET low_balance_sar=0, daily_alarm_sar=0, low_alerted=false;
    INSERT INTO storage.objects(bucket_id,name,metadata) VALUES ('synthetic-shadow','large',jsonb_build_object('size',100*1024*1024));`);
  await privateCall('wallet_check_alerts');
  assert.equal((await one(`select low_alerted from app_wallet_alert_settings where id`)).low_alerted, false);
  const renewal = await server('app_subscription_renew');
  assert.equal(renewal.mode, 'shadow'); assert.equal(renewal.renewed, 0); near(renewal.charged_sar, 0);
  await privateCall('storage_snapshot');
  await q(`update app_wallet set included_storage_gb=(
    select ceil((db_bytes+files_bytes)::numeric*100/85/1073741824*100)/100 from app_storage_readings where id) where id`);
  const warn = await privateCall('storage_snapshot');
  assert.equal(warn.level, 'warn80');
  await q(`update app_wallet set included_storage_gb=0 where id`);
  const full = await privateCall('storage_snapshot');
  assert.equal(full.level, 'full');
  assert.equal(await scalar(`select count(*)::int from app_storage_snapshots`), 1, 'daily snapshot is one upserted row');
  for (const kind of ['low_balance', 'daily_alarm', 'owed', 'grace_step', 'read_only', 'storage_80', 'storage_100', 'topup_paid']) {
    await privateCall('wallet_notice', kind, `shadow:${kind}`, 'Synthetic notice', 'تنبيه تجريبي', 'Synthetic body', 'نص تجريبي');
  }
  assert.equal(await scalar(`select count(*)::int from app_billing_notices`), 0);
  assert.equal(await scalar(`select count(*)::int from app_wallet_ledger`), 0);
});

await check('switching to wallet carries unused AI credit once', async () => {
  await db.exec(`DELETE FROM ai_usage; DELETE FROM app_ai_holds; DELETE FROM app_ai_months WHERE closed_at IS NULL;
    DELETE FROM app_wallet_holds; DELETE FROM app_subscriptions;`);
  await q(`insert into app_ai_credit(kind, amount_sar, month, note) values ('adjust',50,$1,'synthetic carry')`, [month]);
  const switched = await server('app_wallet_switch_mode', 'wallet', 'synthetic test switch', true);
  assert.equal(switched.mode, 'wallet'); near(switched.carried_sar, 50);
  near((await wallet()).balance_sar, 50);
  assert.equal((await server('app_wallet_switch_mode', 'wallet', 'retry')).already, true);
  near((await wallet()).balance_sar, 50);
  const switchDay = Number(await scalar(`select extract(day from now() at time zone app_private.ai_zone())`));
  near((await wallet()).included_sar, switchDay === 1 ? 300 : 0);
  assert.equal(await scalar(`select included_month::text from app_wallet where id`), month);
  near(await scalar(`select sum(amount_sar) from app_ai_credit`), 0);
  await resetWallet(1000);
});

await check('non-protected services stop at the floor; protected services may use it', async () => {
  await resetWallet(250);
  const refused = await server('app_wallet_charge', 'ads_spend', 60, 'floor-refused', {});
  assert.equal(refused.reason, 'insufficient_funds');
  near((await server('app_wallet_charge', 'ads_spend', 50, 'floor-ok', {})).charged_sar, 50);
  near((await wallet()).balance_sar, 200);
  assert.equal((await server('app_wallet_charge', 'ads_spend', 0.01, 'floor-too-far', {})).reason, 'insufficient_funds');
  near((await server('app_wallet_charge', 'whatsapp_official_utility', 200, 'floor-protected', {})).charged_sar, 200);
  near((await wallet()).balance_sar, 0);
  const before = (await wallet()).balance_sar;
  const again = await server('app_wallet_charge', 'whatsapp_official_utility', 1, 'floor-protected-refused', {});
  assert.equal(again.reason, 'insufficient_funds'); near((await wallet()).balance_sar, before);
  const duplicate = await server('app_wallet_charge', 'ads_spend', 50, 'floor-ok', {});
  assert.equal(duplicate.already, true); near((await wallet()).balance_sar, before);
  await balanceInvariant();
});

await check('holds settle cumulatively and idempotently, report over-hold, release and expire', async () => {
  await resetWallet(1000);
  const opened = await server('app_wallet_hold_open', 'ads_spend', 100, 'hold-main', null, {});
  assert.equal(opened.ok, true); near((await wallet()).held_sar, 100);
  near((await server('app_wallet_hold_settle', 'hold-main', 30, false, {})).settled_sar, 30);
  const before = Number((await wallet()).balance_sar);
  assert.equal((await server('app_wallet_hold_settle', 'hold-main', 30, false, {})).settled_sar, 0);
  near((await wallet()).balance_sar, before);
  near((await server('app_wallet_hold_settle', 'hold-main', 80, false, {})).settled_sar, 50);
  const beforeOver = Number((await wallet()).balance_sar);
  const over = await server('app_wallet_hold_settle', 'hold-main', 130, true, {});
  near(over.settled_sar, 20); near(over.over_hold_sar, 30); near(over.released_sar, 0);
  near((await wallet()).balance_sar, beforeOver - 20);
  near((await wallet()).held_sar, 0);
  const hold = await one(`select settled_sar,meta from app_wallet_holds where ref='hold-main'`);
  near(hold.settled_sar, 100); near(hold.meta.requested_settled_sar, 130); near(hold.meta.over_hold_sar, 30);
  near((await privateCall('wallet_over_hold_month', month)).over_hold_sar, 30);
  assert.equal((await server('app_wallet_hold_settle', 'hold-main', 130, true, {})).already, true);
  near((await privateCall('wallet_over_hold_month', month)).over_hold_sar, 30);
  await server('app_wallet_hold_open', 'ads_spend', 100, 'hold-final', null, {});
  const final = await server('app_wallet_hold_settle', 'hold-final', 40, true, {});
  near(final.released_sar, 60);
  await server('app_wallet_hold_open', 'ads_spend', 20, 'hold-expire', new Date(Date.now() - 60_000).toISOString(), {});
  assert.equal(await privateCall('wallet_expire_holds'), 1);
  assert.equal((await one(`select state from app_wallet_holds where ref='hold-expire'`)).state, 'expired');
  near((await wallet()).held_sar, 0); await balanceInvariant();
});

await check('a final settle at the same total as the last daily settle closes the hold and releases the rest', async () => {
  await resetWallet(1000);
  await server('app_wallet_hold_open', 'ads_spend', 130, 'hold-same-final', null, {});
  near((await wallet()).held_sar, 130);
  near((await server('app_wallet_hold_settle', 'hold-same-final', 52, false, {})).settled_sar, 52);
  const before = await wallet();
  near(before.balance_sar, 948); near(before.held_sar, 78);
  const final = await server('app_wallet_hold_settle', 'hold-same-final', 52, true, {});
  assert.equal(final.ok, true); assert.notEqual(final.already, true);
  near(final.settled_sar, 0); near(final.released_sar, 78); near(final.over_hold_sar, 0);
  const after = await wallet();
  near(after.balance_sar, 948); near(after.held_sar, 0);
  const hold = await one(`select state, settled_sar, closed_at from app_wallet_holds where ref='hold-same-final'`);
  assert.equal(hold.state, 'settled'); near(hold.settled_sar, 52); assert.ok(hold.closed_at);
  assert.equal(Number(await scalar(`select count(*) from app_wallet_ledger where ref='hold:hold-same-final:final' and kind='hold_release'`)), 1);
  const again = await server('app_wallet_hold_settle', 'hold-same-final', 52, true, {});
  assert.equal(again.already, true);
  near((await wallet()).balance_sar, 948); near((await wallet()).held_sar, 0);
  assert.equal(Number(await scalar(`select count(*) from app_wallet_ledger where ref like 'hold:hold-same-final:%'`)), 2);
  near((await server('app_wallet_hold_settle', 'hold-same-final', 52, false, {})).settled_sar, 0);
  await server('app_wallet_hold_open', 'ads_spend', 40, 'hold-same-daily', null, {});
  await server('app_wallet_hold_settle', 'hold-same-daily', 10, false, {});
  assert.equal((await server('app_wallet_hold_settle', 'hold-same-daily', 10, false, {})).already, true);
  assert.equal((await one(`select state from app_wallet_holds where ref='hold-same-daily'`)).state, 'open');
  await balanceInvariant();
});

await check('a final call always closes a hold: below the last total, after a release, and over the hold through meters', async () => {
  await resetWallet(1000);
  // BW-H1 (ads): a final below the last daily total charges nothing more, closes and reports the difference.
  await server('app_wallet_hold_open', 'ads_spend', 130, 'hold-below', null, {});
  await server('app_wallet_hold_settle', 'hold-below', 52, false, {});
  assert.equal((await server('app_wallet_hold_settle', 'hold-below', 40, false, {})).reason, 'settlement_regresses');
  const below = await server('app_wallet_hold_settle', 'hold-below', 40, true, {});
  assert.equal(below.ok, true); near(below.settled_sar, 0); near(below.released_sar, 78); near(below.below_previous_sar, 12);
  near((await wallet()).balance_sar, 948); near((await wallet()).held_sar, 0);
  assert.equal((await one(`select state from app_wallet_holds where ref='hold-below'`)).state, 'settled');
  // BW-H2: a retried close on a closed hold that owes nothing more is a duplicate.
  const retry = await server('app_wallet_hold_settle', 'hold-below', 40, true, {});
  assert.equal(retry.ok, true); assert.equal(retry.already, true); assert.equal(retry.closed_state, 'settled');
  assert.equal((await server('app_wallet_hold_settle', 'hold-below', 60, true, {})).reason, 'hold_closed');
  await server('app_wallet_hold_open', 'ads_spend', 50, 'hold-released', null, {});
  await server('app_wallet_hold_settle', 'hold-released', 20, false, {});
  near((await server('app_wallet_hold_release', 'hold-released', 'campaign_final')).released_sar, 30);
  const afterRelease = await server('app_wallet_hold_settle', 'hold-released', 20, true, {});
  assert.equal(afterRelease.already, true); assert.equal(afterRelease.closed_state, 'released');
  near((await wallet()).balance_sar, 928); near((await wallet()).held_sar, 0);
  // BW-H1 + BW-H3 (WhatsApp): 5 messages on a 3-message hold; the final at the sum of charges closes it,
  // and the whole over-hold (2 messages) is reported.
  const price = Number(await privateCall('price_for', 'whatsapp_official_marketing', null));
  const overBefore = Number((await privateCall('wallet_over_hold_month', month)).over_hold_sar);
  await server('app_wallet_hold_open', 'whatsapp_official_marketing', price * 3, 'wa_bcast:over', null, {});
  let charged = 0;
  for (const n of [1, 2, 3, 4, 5]) {
    const meter = await server('app_meter_record', 'whatsapp_official_marketing', 1, `wa-msg-over-${n}`, {}, 'wa_bcast:over');
    assert.equal(meter.ok, true);
    charged += Number(meter.charged_sar);
  }
  near(charged, price * 3);
  const overHold = await one(`select settled_sar, meta from app_wallet_holds where ref='wa_bcast:over'`);
  near(overHold.meta.requested_settled_sar, price * 5); near(overHold.meta.over_hold_sar, price * 2);
  const waFinal = await server('app_wallet_hold_settle', 'wa_bcast:over', charged, true, {});
  assert.equal(waFinal.ok, true); near(waFinal.below_previous_sar, price * 2);
  assert.equal((await one(`select state from app_wallet_holds where ref='wa_bcast:over'`)).state, 'settled');
  near((await wallet()).balance_sar, 928 - price * 3); near((await wallet()).held_sar, 0);
  near(Number((await privateCall('wallet_over_hold_month', month)).over_hold_sar) - overBefore, price * 2);
  await balanceInvariant();
});

await check('prices use the rate, factor, margin and discount; missing prices refuse meters', async () => {
  await resetWallet(1000);
  near(await privateCall('price_for', 'x_post', null), 0.0731);
  near(await privateCall('price_for', 'x_post_link', null), 0.9750);
  near(await privateCall('price_for', 'ads_spend', null), 1.3000);
  near(await privateCall('price_for', 'pitr', null), 487.5000);
  await q(`update app_wallet set discount_pct=10 where id`);
  near(await privateCall('price_for', 'x_post', null), 0.0658);
  await q(`update app_wallet set discount_pct=0 where id`);
  const meter = await server('app_meter_record', 'x_post', 2, 'meter-priced', {}, null);
  near(meter.price_sar, 0.0731); near(meter.charged_sar, 0.1462);
  const before = Number((await wallet()).balance_sar);
  assert.equal((await server('app_meter_record', 'x_post', 2, 'meter-priced', {}, null)).already, true);
  near((await wallet()).balance_sar, before);
  const missing = await server('app_meter_record', 'ai', 1, 'meter-no-price', {}, null);
  assert.equal(missing.ok, false); assert.equal(missing.reason, 'no_price');
  assert.equal(await scalar(`select count(*)::int from app_meter_events where ref='meter-no-price'`), 0);
  await q(`insert into app_price_list(service_key,unit,label_ar,label_en,cost_basis,fixed_price_sar,effective_from,source)
    values ('ai','unit','استخدام الذكاء الاصطناعي','AI use','fixed',2,'2026-01-02','synthetic-test')`);
  near((await server('app_meter_record', 'ai', 3, 'meter-no-price', {}, null)).charged_sar, 6);
  assert.equal(await scalar(`select count(*)::int from app_price_list where service_key='calling_seat'`), 0);
  near(await privateCall('price_for', 'calling_minute', null), 0);
  const calling = await server('app_meter_record', 'calling_minute', 15, 'calling-zero', {}, null);
  assert.equal(calling.ok, true); near(calling.charged_sar, 0);
  assert.equal((await wallet()).state, 'active'); near((await wallet()).owed_sar, 0);
  await balanceInvariant();
});

await check('the wallet ledger refuses update, delete and truncate', async () => {
  for (const sql of [`update app_wallet_ledger set amount_sar=0 where id=(select min(id) from app_wallet_ledger)`,
    `delete from app_wallet_ledger where id=(select min(id) from app_wallet_ledger)`, `truncate app_wallet_ledger`]) {
    try { await db.exec(sql); assert.fail('ledger mutation succeeded'); }
    catch (e) { assert.match(e.message, /wallet_ledger_append_only/); assert.equal(e.code, '42501'); }
  }
  await balanceInvariant();
});

await check('1,000 mixed charges and holds preserve the balance to four decimals', async () => {
  await resetWallet(200000);
  await q(`update app_wallet set floor_sar=0 where id`);
  const operation = async (i) => {
    if (i % 3 === 0) {
      const result = await server('app_wallet_charge', 'ads_spend', 0.01, `burst-charge-${i}`, {});
      assert.equal(result.ok, true);
    } else if (i % 3 === 1) {
      const opened = await server('app_wallet_hold_open', 'ads_spend', 0.02, `burst-hold-${i}`, null, {});
      assert.equal(opened.ok, true);
      const settled = await server('app_wallet_hold_settle', opened.hold_ref, 0.01, true, {});
      assert.equal(settled.ok, true);
    } else {
      const opened = await server('app_wallet_hold_open', 'whatsapp_official_utility', 0.01, `burst-hold-${i}`, null, {});
      assert.equal(opened.ok, true);
      assert.equal((await server('app_wallet_hold_release', opened.hold_ref, 'burst complete')).ok, true);
    }
  };
  for (let start = 0; start < 1000; start += 25) {
    await Promise.all(Array.from({ length: Math.min(25, 1000 - start) }, (_, offset) => operation(start + offset)));
  }
  await balanceInvariant(); near((await wallet()).held_sar, 0);
  assert.equal(await scalar(`select count(*)::int from app_wallet_holds where state='open'`), 0);
});

await check('subscriptions prorate, keep NULL prices free, renew once and update entitlements', async () => {
  await resetWallet(1000, 100);
  await server('app_wallet_subscriptions_set', true);
  const today = await scalar(`select (now() at time zone app_private.ai_zone())::date::text`);
  const [year, mon, day] = today.split('-').map(Number);
  const days = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const expected = Math.round(40 * 2 * (days - day + 1) / days * 10000) / 10000;
  const storage = await server('app_subscription_activate', 'storage_pack_50', 2, 'storage-renew', {});
  assert.equal(storage.ok, true); near(storage.charged_sar, expected);
  assert.equal((await server('app_subscription_activate', 'storage_pack_50', 2, 'storage-renew', {})).already, true);
  assert.equal(await scalar(`select count(*)::int from app_subscriptions where ref='storage-renew'`), 1);
  near((await wallet()).included_sar, 100, 0, 'subscriptions never spend included AI credit');
  const base = await server('app_subscription_activate', 'base_developers', 1, 'base-null', {});
  near(base.charged_sar, 0);
  assert.equal((await one(`select meta->>'price_unset' as unset from app_wallet_ledger where kind='charge' and ref='sub:base-null'`)).unset, 'true');
  const pitr = await server('app_subscription_activate', 'pitr', 1, 'pitr-entitlement', {});
  assert.equal(pitr.ok, true);
  assert.equal((await one(`select module,entitled,note from test_entitlements where note like 'wallet subscription pitr-entitlement%'`)).module, 'recovery');
  await server('app_subscription_end', 'pitr-entitlement', false);
  assert.equal((await one(`select entitled from test_entitlements where note like 'wallet subscription pitr-entitlement%' order by ctid desc limit 1`)).entitled, false);
  const cancelled = await server('app_subscription_activate', 'storage_pack_50', 1, 'storage-cancel', {});
  assert.equal((await call(PEOPLE.owner, 'app_subscription_cancel', cancelled.subscription_id)).cancel_at_period_end, true);
  const before = Number((await wallet()).balance_sar);
  const nextMonth = await scalar(`select (date_trunc('month', now() at time zone app_private.ai_zone()) + interval '1 month')::date::text`);
  await q(`update app_wallet set subscriptions_enabled=true where id`);
  const renewed = await privateCall('wallet_subscription_renew_on', nextMonth);
  assert.equal(renewed.renewed, 2); assert.equal(renewed.cancelled, 1); near(renewed.charged_sar, 80);
  near((await wallet()).balance_sar, before - 80);
  const again = await privateCall('wallet_subscription_renew_on', nextMonth);
  assert.equal(again.renewed, 0); near((await wallet()).balance_sar, before - 80);
  assert.equal((await one(`select state from app_subscriptions where ref='storage-cancel'`)).state, 'cancelled');
  const listed = await call(PEOPLE.owner, 'app_subscriptions_list');
  assert.ok(listed.items.every((s) => s.item !== 'calling_seat'));
  assert.equal(listed.catalogue.find((s) => s.item === 'base_developers').price_sar, null);
  assert.equal(listed.items.find((s) => s.id === cancelled.subscription_id).cancel_at_period_end, true);
  const request = await call(PEOPLE.owner, 'app_addon_request', 'pitr', 2);
  assert.equal(request.state, 'requested');
  await balanceInvariant();
});

await check('base owed enters grace, read-only after 14 days and top-up pays owed first', async () => {
  await resetWallet(0);
  await configureParties();
  await q(`insert into app_price_list(service_key,unit,label_ar,label_en,cost_basis,cost_amount,fixed_price_sar,module,effective_from,source)
    values ('base_developers','month','اختبار','Synthetic base','fixed',null,100,'developers','2026-02-01','synthetic-test')`);
  await server('app_wallet_subscriptions_set', true);
  const sub = await server('app_subscription_activate', 'base_developers', 1, 'base-owed', {});
  assert.equal(sub.owed, true);
  const owed = Number((await wallet()).owed_sar);
  assert.ok(owed > 0); assert.equal((await wallet()).state, 'grace');
  assert.equal((await one(`select state from app_subscriptions where id=$1`, [sub.subscription_id])).state, 'owed');
  await q(`update app_wallet set subscriptions_enabled=true, grace_since=now()-interval '14 days' where id`);
  await privateCall('wallet_subscription_renew_on', await scalar(`select (now() at time zone app_private.ai_zone())::date::text`));
  assert.equal((await wallet()).state, 'read_only');
  assert.equal((await server('app_wallet_charge', 'ads_spend', 1, 'read-only-refused', {})).reason, 'wallet_read_only');
  assert.equal(await scalar(`select count(*)::int from app_billing_notices where kind='read_only'`), 1);
  const paid = await server('app_wallet_transfer_topup', 100, 'bank-owed', 'synthetic transfer');
  near(paid.owed_paid_sar, owed); near((await wallet()).balance_sar, 100 - owed);
  assert.equal((await wallet()).state, 'active'); near((await wallet()).owed_sar, 0);
  assert.equal((await one(`select state from app_subscriptions where id=$1`, [sub.subscription_id])).state, 'active');
  const before = Number((await wallet()).balance_sar);
  assert.equal((await server('app_wallet_transfer_topup', 100, 'bank-owed', 'retry')).already, true);
  near((await wallet()).balance_sar, before);
  assert.equal(await scalar(`select count(*)::int from app_wallet_payments where bank_ref='bank-owed'`), 1);
  const status = await server('app_wallet_status');
  assert.equal(status.state, 'active'); near(status.owed_sar, 0);
  assert.equal(status.read_only_on, null);
  assert.ok(status.subscriptions.some((s) => s.ref === 'base-owed' && s.state === 'active'));
  await balanceInvariant();
});

await check('add-on grace gives notice and line subscriptions pause after 30 days', async () => {
  await resetWallet(0);
  await q(`insert into app_price_list(service_key,unit,label_ar,label_en,cost_basis,cost_amount,fixed_price_sar,effective_from,source)
    values ('whatsapp_line_official','month','اختبار','Synthetic line','fixed',null,100,'2026-02-01','synthetic-test')`);
  await server('app_wallet_subscriptions_set', true);
  const sub = await server('app_subscription_activate', 'whatsapp_line_official', 1, 'line-grace', {});
  assert.equal(sub.owed, true);
  const today = await scalar(`select (now() at time zone app_private.ai_zone())::date::text`);
  await q(`update app_wallet set subscriptions_enabled=true, grace_since=now()-interval '8 days' where id`);
  await privateCall('wallet_subscription_renew_on', today);
  assert.equal(await scalar(`select count(*)::int from app_billing_notices where kind='grace_step'`), 1);
  await q(`update app_wallet set subscriptions_enabled=true, grace_since=now()-interval '30 days' where id`);
  await privateCall('wallet_subscription_renew_on', today);
  assert.equal((await one(`select state from app_subscriptions where id=$1`, [sub.subscription_id])).state, 'paused');
  assert.equal(await scalar(`select count(*)::int from app_billing_notices where kind='grace_step'`), 2);
  const entitlement = await one(`select module,entitled,note from test_entitlements where note like 'wallet subscription line-grace%' order by ctid desc limit 1`);
  assert.equal(entitlement.module, 'whatsapp_official'); assert.equal(entitlement.entitled, false);
  assert.ok(entitlement.note.length > 'wallet subscription line-grace'.length);
});

await check('card payments require exact halalas, credit net once and export tax data', async () => {
  await resetWallet(0);
  await configureParties();
  const payment = await call(PEOPLE.owner, 'app_wallet_topup_start', 100);
  near(payment.net_sar, 100); near(payment.vat_sar, 15); near(payment.gross_sar, 115);
  assert.equal(payment.amount_halalas, 11500);
  const mismatch = await server('app_wallet_payment_paid', payment.id, 11499, 'card-retry');
  assert.equal(mismatch.reason, 'amount_mismatch'); near((await wallet()).balance_sar, 0);
  assert.equal(await scalar(`select count(*)::int from app_wallet_tax_exports where payment_id=$1`, [payment.id]), 0);
  const paid = await server('app_wallet_payment_paid', payment.id, 11500, 'card-retry');
  assert.equal(paid.ok, true); near(paid.credited_sar, 100); near((await wallet()).balance_sar, 100);
  assert.equal((await server('app_wallet_payment_paid', payment.id, 11500, 'card-retry')).already, true);
  near((await wallet()).balance_sar, 100);
  const exported = await one(`select format,status,connector_ref,payload from app_wallet_tax_exports where payment_id=$1`, [payment.id]);
  assert.equal(exported.format, 'wassel.invoice.v2'); assert.equal(exported.status, 'pending'); assert.equal(exported.connector_ref, null);
  assert.equal(exported.payload.lines[0].description, 'Wallet top-up');
  const transfer = await server('app_wallet_transfer_topup', 50, 'bank-card-check', 'synthetic');
  near(transfer.credited_sar, 50); near((await wallet()).balance_sar, 150);
  await balanceInvariant();
});

await check('wallet AI spends included credit first, splits pockets and refuses an empty wallet as budget', async () => {
  await resetWallet(500, 100);
  const firstHold = await server('app_ai_reserve', 'translation', 'worker/translateProvider', null, 1, {});
  assert.equal(firstHold.ok, true);
  const first = await record({ cost: 0.2, meta: { ai_hold_id: firstHold.hold_id } });
  near(first.billed_sar, 0.975);
  const firstLedger = await one(`select amount_sar,pocket,ref from app_wallet_ledger where kind='charge' and ref=$1`, [first.id]);
  near(firstLedger.amount_sar, -0.975); assert.equal(firstLedger.pocket, 'included');
  near((await wallet()).included_sar, 99.025);
  await setIncluded(0.5);
  const secondHold = await server('app_ai_reserve', 'translation', 'worker/translateProvider', null, 1, {});
  const second = await record({ cost: 1, meta: { ai_hold_id: secondHold.hold_id } });
  const split = await q(`select amount_sar,pocket from app_wallet_ledger where kind='charge' and ref in ($1,$2) order by pocket`, [second.id + ':inc', second.id + ':main']);
  assert.equal(split.length, 2); near(split[0].amount_sar, -0.5); near(split[1].amount_sar, -4.375);
  near((await wallet()).included_sar, 0);
  await resetWallet(0, 0);
  const refused = await server('app_ai_reserve', 'translation', 'worker/translateProvider', null, 1, {});
  assert.equal(refused.reason, 'budget_reached');
  await balanceInvariant();
});

await check('wallet AI corrections adjust the wallet and month close issues no invoice', async () => {
  await resetWallet(1000);
  const row = await record({ cost: 1 });
  near(row.billed_sar, 4.875);
  await q(`update ai_usage set cost_usd=2,cost_known=true where id=$1`, [row.id]);
  assert.equal(await scalar(`select count(*)::int from app_wallet_ledger where meta->>'ai_usage_id'=$1 and meta->>'correction'='true'`, [row.id]), 1);
  await q(`update ai_usage set cost_usd=0.5,cost_known=true where id=$1`, [row.id]);
  assert.equal(await scalar(`select count(*)::int from app_wallet_ledger where kind='refund' and meta->>'ai_usage_id'=$1`, [row.id]), 1);
  const before = Number((await wallet()).balance_sar);
  const previous = await record({ cost: 1, at: `${lastMonth}T12:00:00Z` });
  near(previous.billed_sar, 4.875);
  const closed = await server('app_ai_month_close', lastMonth, true);
  assert.equal(closed.billing_mode, 'wallet'); near(closed.total_sar, 0); assert.equal(closed.invoice_id, undefined);
  assert.equal(await scalar(`select count(*)::int from app_ai_invoices where month=$1`, [lastMonth]), 0);
  near((await wallet()).balance_sar, before - 4.875);
  const rolled = await privateCall('wallet_month_roll');
  assert.equal(rolled.already, true); near(rolled.granted_sar, 0);
  const includedRefs = await q(`select kind,ref,amount_sar from app_wallet_ledger where ref like 'inc:%'`);
  const expectedGrants = Number(await scalar(`select extract(day from now() at time zone app_private.ai_zone())`)) === 1 ? 1 : 0;
  assert.equal(includedRefs.filter((l) => l.kind === 'included_grant' && l.ref === `inc:${month.slice(0, 7)}`).length, expectedGrants,
    JSON.stringify({ month, rolled, includedRefs }));
  await balanceInvariant();
});

await check('alerts are deduplicated per crossing, settings work and people read only their notices', async () => {
  await resetWallet(1000);
  const saved = await call(PEOPLE.owner, 'app_wallet_alert_settings_save', 750, 1, 200, [PEOPLE.owner, PEOPLE.other], false);
  near(saved.floor_sar, 200); assert.equal(saved.recipients.length, 2);
  await server('app_wallet_charge', 'ads_spend', 50, 'alert-charge', {});
  assert.equal(await scalar(`select count(*)::int from app_billing_notices where kind='low_balance'`), 1);
  assert.equal(await scalar(`select count(*)::int from app_billing_notices where kind='daily_alarm'`), 1);
  await privateCall('wallet_check_alerts');
  assert.equal(await scalar(`select count(*)::int from app_billing_notices`), 2);
  const ownerNotices = await call(PEOPLE.owner, 'app_billing_notices_list');
  assert.equal(ownerNotices.length, 2);
  assert.equal((await call(PEOPLE.other, 'app_billing_notices_list')).length, 2);
  assert.equal((await call(PEOPLE.agent, 'app_billing_notices_list')).length, 0);
  await call(PEOPLE.owner, 'app_billing_notice_read', ownerNotices[0].id);
  assert.equal((await call(PEOPLE.owner, 'app_billing_notices_list')).length, 1);
  assert.equal((await call(PEOPLE.other, 'app_billing_notices_list')).length, 2);
  await server('app_wallet_transfer_topup', 500, 'alert-topup', null);
  await privateCall('wallet_check_alerts');
  await server('app_wallet_charge', 'ads_spend', 500, 'alert-second-crossing', {});
  assert.equal(await scalar(`select count(*)::int from app_billing_notices where kind='low_balance'`), 2);
  await call(PEOPLE.owner, 'app_wallet_alert_settings_save', 10, 0, 200, [PEOPLE.owner], true);
  await server('app_wallet_charge', 'ads_spend', 1, 'alert-pause-ai', {});
  assert.equal((await one(`select state from app_ai_features where key='translation'`)).state, 'paused');
  await call(PEOPLE.owner, 'app_wallet_alert_settings_save', 10, 1000000, 200, [PEOPLE.owner], false);
  await privateCall('wallet_check_alerts');
  assert.equal((await one(`select state from app_ai_features where key='translation'`)).state, 'on');
});

await check('people summaries expose no costs or limits and the fleet monitor has exactly two keys', async () => {
  await resetWallet(1000, 20);
  await q(`update app_wallet set discount_pct=25,credit_limit_sar=900 where id`);
  await server('app_wallet_charge', 'ads_spend', 100, 'summary-charge', {});
  const summary = await call(PEOPLE.owner, 'app_wallet_summary');
  for (const key of ['cost', 'provider', 'model', 'discount_pct', 'credit_limit_sar']) assert.ok(!(key in summary), key);
  assert.equal(summary.shadow, false); assert.equal(summary.included_sar, 20);
  assert.ok('runway_days' in summary); assert.ok(summary.today_spend_sar >= 100);
  const monitor = await privateCall('wallet_monitor_summary');
  assert.deepEqual(Object.keys(monitor).sort(), ['balance', 'daysLeft']);
  near(monitor.balance, 900); assert.ok(Number.isInteger(monitor.daysLeft) || monitor.daysLeft === null);
  assert.equal(await scalar(`select prosecdef from pg_proc where oid='app_private.wallet_monitor_summary()'::regprocedure`), true);
  assert.deepEqual(await scalar(`select proconfig from pg_proc where oid='app_private.wallet_monitor_summary()'::regprocedure`), ['search_path=""']);
  const status = await server('app_wallet_status');
  assert.equal(status.mode, 'wallet'); assert.ok(Array.isArray(status.subscriptions));
  assert.ok(!('discount_pct' in status) && !('credit_limit_sar' in status));
});

await check('permission catalog and role seeds match, and people RPCs deny missing grants', async () => {
  const expected = [
    ['billing.view', 'See the plan, wallet and usage', 'عرض الباقة والمحفظة والاستخدام'],
    ['billing.manage', 'Set wallet warnings and spending alarms', 'ضبط تنبيهات المحفظة وحدود الصرف'],
    ['billing.pay', 'Top up the wallet and pay', 'شحن المحفظة والدفع'],
    ['billing.subscriptions_manage', 'Add or cancel paid add-ons', 'إضافة الخدمات المدفوعة أو إلغاؤها'],
    ['billing.statements_view', 'See statements and invoices', 'عرض كشوف الحساب والفواتير'],
    ['storage.usage_view', 'See storage use', 'عرض استخدام التخزين'],
  ];
  for (const [key, en, ar] of expected) {
    const permission = await one(`select workspace_kind,scoped,label_en,label_ar from app_permission_catalog where key=$1`, [key]);
    assert.deepEqual(permission, { workspace_kind: 'technical', scoped: false, label_en: en, label_ar: ar });
  }
  assert.equal(await scalar(`with follows(held,added) as (values
    ('ai.usage_view','billing.view'),('ai.usage_manage','billing.view'),('ai.usage_manage','billing.manage'),
    ('ai.billing_pay','billing.pay'),('ai.usage_manage','billing.subscriptions_manage'),
    ('ai.usage_view','billing.statements_view'),('ai.usage_manage','billing.statements_view'),
    ('ai.usage_view','storage.usage_view'),('ai.usage_manage','storage.usage_view'))
    select count(*)::int from app_workspace_role_permissions rp
    join app_workspace_roles r on r.id=rp.role_id join app_workspaces w on w.id=r.workspace_id and w.kind='technical'
    join follows f on f.held=rp.permission_key
    left join app_workspace_role_permissions added on added.role_id=rp.role_id and added.permission_key=f.added
    where added.role_id is null`), 0);
  const cases = [
    ['app_wallet_summary', []], ['app_subscriptions_list', []],
    ['app_addon_request', ['storage_pack_50', 1]], ['app_subscription_cancel', [uuid(9999)]],
    ['app_wallet_topup_start', [100]], ['app_wallet_alert_settings_get', []],
    ['app_wallet_alert_settings_save', [null, null, 200, [], false]], ['app_wallet_usage', [null]],
    ['app_wallet_statements', []], ['app_wallet_statement', [lastMonth]],
    ['app_storage_usage_live', [false]], ['app_storage_history', [30]],
  ];
  for (const [fn, args] of cases) await denied(PEOPLE.other, fn, ...args);
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','',false)`);
  try {
    await q(`select public.app_billing_notices_list()`);
    assert.fail('signed-out notices were not refused');
  } catch (e) { assert.equal(e.code, '42501'); }
  finally { await resetRole(); }
});

await check('storage reads buckets, caches for one minute, reports quota and records history', async () => {
  await resetWallet(1000);
  await q(`insert into storage.objects(bucket_id,name,metadata) values
    ('synthetic','a','{"size":100}'),('synthetic','b','{"size":200}'),('synthetic','unknown','{}')`);
  const live = await call(PEOPLE.owner, 'app_storage_usage_live', false);
  assert.ok(live.db_bytes > 0); assert.equal(live.files_bytes, 300); assert.equal(live.cached, false);
  assert.equal(live.by_bucket[0].bytes, 300); near(live.quota_bytes, 8 * 1073741824);
  await q(`insert into storage.objects(bucket_id,name,metadata) values ('synthetic','c','{"size":200}')`);
  const cached = await call(PEOPLE.owner, 'app_storage_usage_live', false);
  assert.equal(cached.cached, true); assert.equal(cached.files_bytes, 300);
  assert.equal((await call(PEOPLE.owner, 'app_storage_usage_live', true)).files_bytes, 300);
  await q(`update app_storage_readings set read_at=now()-interval '2 minutes' where id`);
  const refreshed = await call(PEOPLE.owner, 'app_storage_usage_live', true);
  assert.equal(refreshed.cached, false); assert.equal(refreshed.files_bytes, 500);
  await privateCall('storage_snapshot');
  const history = await call(PEOPLE.owner, 'app_storage_history', 30);
  assert.equal(history.length, 1); assert.equal(history[0].files_bytes, 500);
  const quota = await scalar(`select public.app_storage_quota()`);
  near(quota, 8 * 1073741824);
});

await check('storage levels notify once monthly and upload blocking defaults off', async () => {
  await resetWallet(1000);
  assert.equal((await wallet()).storage_block_uploads, false);
  await q(`insert into storage.objects(bucket_id,name,metadata) values ('synthetic','large',jsonb_build_object('size',100*1024*1024))`);
  await call(PEOPLE.owner, 'app_storage_usage_live', false);
  await q(`update app_wallet set included_storage_gb=(
    select ceil((db_bytes+files_bytes)::numeric*100/85/1073741824*100)/100 from app_storage_readings where id) where id`);
  await q(`update app_storage_readings set read_at=now()-interval '2 minutes' where id`);
  const warn = await call(PEOPLE.owner, 'app_storage_usage_live', true);
  assert.equal(warn.level, 'warn80');
  assert.equal(await scalar(`select count(*)::int from app_billing_notices where kind='storage_80'`), 1);
  await q(`update app_wallet set included_storage_gb=0 where id`);
  await q(`update app_storage_readings set read_at=now()-interval '2 minutes' where id`);
  assert.equal((await call(PEOPLE.owner, 'app_storage_usage_live', true)).level, 'full');
  assert.equal(await scalar(`select count(*)::int from app_billing_notices where kind='storage_100'`), 1);
  await q(`update app_storage_readings set read_at=now()-interval '2 minutes' where id`);
  await call(PEOPLE.owner, 'app_storage_usage_live', true);
  assert.equal(await scalar(`select count(*)::int from app_billing_notices where kind like 'storage_%'`), 2);
  await db.exec(`ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    ALTER ROLE service_role BYPASSRLS;
    GRANT USAGE ON SCHEMA storage TO authenticated,service_role;
    GRANT INSERT ON storage.objects TO authenticated,service_role;
    CREATE POLICY test_storage_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (true);`);
  await as(PEOPLE.agent);
  await q(`insert into storage.objects(bucket_id,name,metadata) values ('synthetic','allowed','{"size":1}')`);
  await resetRole();
  await q(`update app_wallet set storage_block_uploads=true where id`);
  await as(PEOPLE.agent);
  try {
    await q(`insert into storage.objects(bucket_id,name,metadata) values ('synthetic','refused','{"size":1}')`);
    assert.fail('authenticated upload was not refused');
  } catch (e) { assert.equal(e.code, '42501'); }
  finally { await resetRole(); }
  await db.exec(`SET ROLE service_role`);
  await q(`insert into storage.objects(bucket_id,name,metadata) values ('synthetic','server','{"size":1}')`);
  await resetRole();
});

await check('spending decisions include mode and Wassel debits are bounded and idempotent', async () => {
  await resetWallet(1000);
  assert.equal((await server('app_wallet_can_spend', 'ads_spend', 1)).mode, 'wallet');
  assert.equal((await server('app_wallet_can_spend', 'unknown', 1)).mode, 'wallet');
  assert.equal((await server('app_wallet_can_spend', 'ads_spend', -1)).mode, 'wallet');
  assert.equal((await server('app_wallet_can_spend', 'ads_spend', 10000)).mode, 'wallet');
  await q(`update app_wallet set state='read_only' where id`);
  assert.equal((await server('app_wallet_can_spend', 'ads_spend', 1)).mode, 'wallet');
  await q(`update app_wallet set state='active' where id`);
  assert.equal((await server('app_wallet_debit', null, 1, 'debit-null-kind', 'synthetic', {})).reason, 'invalid_input');
  const adjusted = await server('app_wallet_debit', 'adjust', 25.125, 'debit-adjust', 'synthetic correction');
  assert.equal(adjusted.ok, true); assert.equal(adjusted.mode, 'wallet'); near(adjusted.balance_sar, 974.875);
  near((await wallet()).balance_sar, 974.875);
  assert.equal((await one(`select meta->>'reason' as reason from app_wallet_ledger where kind='adjust' and ref='debit-adjust'`)).reason, 'synthetic correction');
  const retry = await server('app_wallet_debit', 'adjust', 25.125, 'debit-adjust', 'synthetic correction');
  assert.equal(retry.already, true); near((await wallet()).balance_sar, 974.875);
  assert.equal(await scalar(`select count(*)::int from app_wallet_ledger where kind='adjust' and ref='debit-adjust'`), 1);
  assert.equal((await server('app_wallet_debit', 'adjust', 1000, 'debit-too-large', 'synthetic', {})).reason, 'insufficient_funds');
  near((await wallet()).balance_sar, 974.875);
  assert.equal((await server('app_wallet_debit', 'refund', 1, 'refund-no-note', 'synthetic', {})).reason, 'credit_note_required');
  assert.equal((await server('app_wallet_debit', 'refund', 1, 'refund-no-month', 'synthetic', { credit_note: 'CN-NO-MONTH' })).reason, 'month_not_closed');
  await server('app_wallet_hold_open', 'ads_spend', 10, 'refund-generic-hold', null, {});
  assert.equal((await server('app_wallet_debit', 'refund', 1, 'refund-with-generic-hold', 'synthetic', { credit_note: 'CN-HOLD' })).reason, 'open_holds');
  await server('app_wallet_hold_release', 'refund-generic-hold', 'synthetic guard complete');
  const aiHold = await server('app_ai_reserve', 'translation', 'worker/translateProvider', null, 1, {});
  assert.equal(aiHold.ok, true);
  assert.equal((await server('app_wallet_debit', 'refund', 1, 'refund-with-ai-hold', 'synthetic', { credit_note: 'CN-AI-HOLD' })).reason, 'open_holds');
  await q(`delete from app_ai_holds where id=$1`, [aiHold.hold_id]);
  assert.equal((await server('app_wallet_debit', 'refund', 10000, 'refund-too-large', 'synthetic', { credit_note: 'CN-LARGE' })).reason, 'insufficient_funds');
  near((await wallet()).balance_sar, 974.875);
  await balanceInvariant();
});

await check('Wassel settings are bounded, audited and never create ledger entries', async () => {
  await resetWallet(500);
  const firstLog = await scalar(`select count(*)::int from app_wallet_settings_log`);
  const ledgerBefore = await scalar(`select count(*)::int from app_wallet_ledger`);
  const saved = await server('app_wallet_settings_set', 12.5, 125.75, 50, 12.5, 'synthetic contract');
  assert.equal(saved.ok, true); near(saved.discount_pct, 12.5); near(saved.floor_sar, 125.75);
  near(saved.credit_limit_sar, 50); near(saved.included_storage_gb, 12.5);
  const audit = await one(`select before_settings,after_settings,reason from app_wallet_settings_log order by id desc limit 1`);
  near(audit.before_settings.discount_pct, 0); near(audit.before_settings.floor_sar, 200);
  near(audit.after_settings.discount_pct, 12.5); near(audit.after_settings.included_storage_gb, 12.5);
  assert.equal(audit.reason, 'synthetic contract');
  const partial = await server('app_wallet_settings_set', null, 150, null, null, 'floor only');
  near(partial.discount_pct, 12.5); near(partial.floor_sar, 150); near(partial.credit_limit_sar, 50);
  near(partial.included_storage_gb, 12.5);
  assert.equal(await scalar(`select count(*)::int from app_wallet_settings_log`), firstLog + 2);
  const versionBefore = (await wallet()).version;
  const unchanged = await server('app_wallet_settings_set');
  near(unchanged.discount_pct, 12.5); near(unchanged.floor_sar, 150); near(unchanged.credit_limit_sar, 50);
  near(unchanged.included_storage_gb, 12.5);
  assert.equal((await wallet()).version, versionBefore);
  assert.equal(await scalar(`select count(*)::int from app_wallet_settings_log`), firstLog + 2);
  for (const args of [[101, null, null, null], [null, -1, null, null], [null, null, -1, null], [null, null, null, -1]]) {
    try { await server('app_wallet_settings_set', ...args, 'invalid synthetic setting'); assert.fail('invalid setting was accepted'); }
    catch (e) { assert.equal(e.code, 'WS422'); }
  }
  await denied(PEOPLE.owner, 'app_wallet_settings_set', 1, null, null, null, 'not a fleet caller');
  assert.equal(await scalar(`select relrowsecurity from pg_class where oid='public.app_wallet_settings_log'::regclass`), true);
  assert.equal(await scalar(`select count(*)::int from app_wallet_ledger`), ledgerBefore);
  near((await wallet()).balance_sar, 500);
  await balanceInvariant();
});

await check('wallet month close reconciles and statements show only customer money', async () => {
  await resetWallet(1000);
  await configureParties();
  const card = await call(PEOPLE.owner, 'app_wallet_topup_start', 100);
  await server('app_wallet_payment_paid', card.id, card.amount_halalas, 'statement-card');
  await server('app_wallet_transfer_topup', 50, 'bank-card-check', 'synthetic statement transfer');
  const historical = `${twoBack}T12:00:00Z`;
  await q(`insert into app_wallet_ledger(kind,service_key,amount_sar,pocket,ref,meta,at,balance_after) values
    ('adjust',null,1000,'main','statement-opening','{}',$1,1000),
    ('topup',null,100,'main','statement-topup','{}',$1,1100),
    ('charge','ads_spend',-250,'main','statement-charge','{}',$1,850)`, [historical]);
  await q(`update app_wallet set balance_sar=balance_sar+850 where id`);
  const reconciliation = await one(`select w.balance_sar,
    (select coalesce(sum(amount_sar),0) from app_wallet_ledger where pocket='main' and at < app_private.ai_month_start($1::date)) as opening,
    (select coalesce(sum(amount_sar) filter (where amount_sar>0),0) from app_wallet_ledger where pocket='main'
      and at >= app_private.ai_month_start($1::date) and at < app_private.ai_month_end($1::date)) as incoming,
    (select coalesce(-sum(amount_sar) filter (where amount_sar<0),0) from app_wallet_ledger where pocket='main'
      and at >= app_private.ai_month_start($1::date) and at < app_private.ai_month_end($1::date)) as outgoing,
    w.balance_sar-(select coalesce(sum(amount_sar),0) from app_wallet_ledger where pocket='main' and at >= app_private.ai_month_end($1::date)) as at_close
    from app_wallet w where w.id`, [twoBack]);
  assert.equal(Number(reconciliation.at_close), 850, JSON.stringify({ twoBack, historical, reconciliation }));
  const closed = await server('app_wallet_month_close', twoBack);
  near(closed.opening_sar, 0); near(closed.money_in_sar, 1100); near(closed.money_out_sar, 250);
  near(closed.topups_sar, 100); near(closed.closing_sar, 850); assert.equal(closed.frozen, true);
  near(closed.opening_sar + closed.money_in_sar - closed.money_out_sar, closed.closing_sar);
  assert.equal((await server('app_wallet_month_close', twoBack)).already_closed, true);
  const statements = await call(PEOPLE.owner, 'app_wallet_statements');
  assert.equal(statements.months[0].closing_sar, 850);
  assert.ok(statements.topups.some((p) => p.method === 'card'));
  assert.ok(statements.topups.some((p) => p.method === 'transfer' && p.bank_ref === 'bank-card-check'));
  const statement = await call(PEOPLE.owner, 'app_wallet_statement', twoBack);
  assert.equal(statement.lines.length, 3);
  for (const payload of [statements, statement]) {
    assert.ok(!/cost|provider|model|discount|credit_limit/.test(JSON.stringify(payload)));
  }
  const usage = await call(PEOPLE.owner, 'app_wallet_usage', null);
  assert.ok(usage.by_service.some((s) => s.service_key === 'ads_spend'));
  assert.ok(usage.by_day.length > 0);
  try { await server('app_wallet_month_close', month); assert.fail('open month was closed'); }
  catch (e) { assert.equal(e.code, 'WS422'); }
  await balanceInvariant();
});

await check('BW-1 zero charges skip funds and credits clear settled grace', async () => {
  await resetWallet(0);
  await q(`update app_wallet set state='read_only',grace_since=now() where id`);
  assert.equal((await server('app_wallet_can_spend', 'ads_spend', 0)).ok, true);
  assert.equal((await server('app_wallet_charge', 'ads_spend', 0, 'zero-charge', {})).ok, true);
  near((await wallet()).owed_sar, 0);
  const zeroSub = await server('app_subscription_activate', 'base_marketers', 1, 'zero-subscription', {});
  assert.equal(zeroSub.mode, 'shadow');
  await server('app_wallet_subscriptions_set', true);
  assert.equal((await one(`select state from app_subscriptions where ref='zero-subscription'`)).state, 'active');
  near((await wallet()).owed_sar, 0);
  const adjusted = await server('app_wallet_credit', 'adjust', 5, 'credit-active-adjust', 'synthetic', {});
  assert.equal(adjusted.ok, true); assert.equal((await wallet()).state, 'active');
  assert.equal((await wallet()).grace_since, null);
  await q(`update app_wallet set state='read_only',grace_since=now() where id`);
  await configureParties();
  const topped = await server('app_wallet_transfer_topup', 50, 'zero-state-topup', null);
  assert.equal(topped.ok, true); assert.equal((await wallet()).state, 'active');
  const ai = await record({ cost: 0 });
  assert.equal(ai.bill_class, 'billable'); near(ai.billed_sar, 0); near((await wallet()).owed_sar, 0);
  await balanceInvariant();
});

await check('BW-2/BW-16 self-serve add-ons activate once and duplicate open requests', async () => {
  await resetWallet(1000);
  await server('app_wallet_subscriptions_set', true);
  const storage = await call(PEOPLE.owner, 'app_addon_request', 'storage_pack_50', 2);
  assert.equal(storage.state, 'done'); assert.ok(storage.charged_sar > 0);
  assert.equal(await scalar(`select count(*)::int from app_subscriptions where ref=$1`, [`addon:${storage.id}`]), 1);
  const pitr = await call(PEOPLE.owner, 'app_addon_request', 'pitr', 1);
  const duplicate = await call(PEOPLE.owner, 'app_addon_request', 'pitr', 3);
  assert.equal(pitr.state, 'requested'); assert.equal(duplicate.already, true); assert.equal(duplicate.id, pitr.id);
  assert.equal(duplicate.quantity, 1);
  assert.equal(await scalar(`select count(*)::int from app_addon_requests where item='pitr'`), 1);
  const line = await call(PEOPLE.owner, 'app_addon_request', 'whatsapp_line_official', 1);
  assert.equal(line.state, 'requested');
  assert.equal(await scalar(`select count(*)::int from app_subscriptions where item='whatsapp_line_official'`), 0);
  await balanceInvariant();
});

await check('BW-10/RV-6 shadow subscriptions materialize when enabled', async () => {
  await resetWallet(1000);
  const storage = await server('app_subscription_activate', 'storage_pack_50', 1, 'materialize-storage', {});
  assert.equal(storage.mode, 'shadow'); near(storage.charged_sar, 0);
  const enabled = await server('app_wallet_subscriptions_set', true);
  assert.equal(enabled.activated, 1); assert.ok(enabled.charged_sar > 0);
  assert.equal((await one(`select shadow,state from app_subscriptions where ref='materialize-storage'`)).shadow, false);
  assert.ok((await call(PEOPLE.owner, 'app_subscriptions_list')).items.some((s) => s.id === storage.subscription_id));
  near(await scalar(`select public.app_storage_quota()`), 58 * 1073741824);
  await server('app_wallet_subscriptions_set', false);
  await server('app_subscription_activate', 'base_marketers', 1, 'materialize-null', {});
  const again = await server('app_wallet_subscriptions_set', true);
  assert.equal(again.activated, 1); near(again.charged_sar, 0);
  assert.equal((await one(`select meta->>'price_unset' as unset from app_wallet_ledger where kind='charge' and ref='sub:materialize-null'`)).unset, 'true');
  await balanceInvariant();
});

await check('RV-5/RV-7/BW-9 owed payments reactivate and preserve read-only', async () => {
  await resetWallet(0);
  await server('app_wallet_subscriptions_set', true);
  const pitr = await server('app_subscription_activate', 'pitr', 1, 'pitr-owed-grace', {});
  assert.equal(pitr.owed, true);
  assert.equal((await one(`select state from app_subscriptions where ref='pitr-owed-grace'`)).state, 'owed');
  await q(`update app_wallet set grace_since=now()-interval '8 days' where id`);
  await privateCall('wallet_subscription_renew_on', await scalar(`select (now() at time zone app_private.ai_zone())::date::text`));
  assert.equal((await one(`select state from app_subscriptions where ref='pitr-owed-grace'`)).state, 'paused');
  await configureParties();
  await server('app_wallet_transfer_topup', 500, 'pitr-recovery-topup', null);
  assert.equal((await one(`select state from app_subscriptions where ref='pitr-owed-grace'`)).state, 'active');
  assert.equal((await wallet()).state, 'active'); near((await wallet()).owed_sar, 0);
  await resetWallet(0);
  await q(`update app_wallet set state='read_only',grace_since=now() where id`);
  await server('app_wallet_subscriptions_set', true);
  const owed = await server('app_subscription_activate', 'storage_pack_50', 1, 'read-only-new-owed', {});
  assert.equal(owed.owed, true); assert.equal((await wallet()).state, 'read_only');
  assert.ok(Number((await wallet()).owed_sar) > 0);
  await balanceInvariant();
});

await check('BW-5/RV-3 incurred meters charge partial and never refuse for money', async () => {
  await resetWallet(100);
  const meter = await server('app_meter_record', 'x_post_link', 200, 'incurred-meter-partial', {}, null);
  assert.equal(meter.ok, true); near(meter.charged_sar, 100); near(meter.owed_sar, 95);
  assert.notEqual(meter.reason, 'insufficient_funds');
  near((await wallet()).balance_sar, 0); near((await wallet()).owed_sar, 95);
  assert.equal((await wallet()).state, 'grace');
  const retry = await server('app_meter_record', 'x_post_link', 200, 'incurred-meter-partial', {}, null);
  assert.equal(retry.already, true); near(retry.charged_sar, 100);
  assert.equal((await server('app_wallet_charge', 'ads_spend', 1, 'meter-preflight-still-refuses', {})).reason, 'insufficient_funds');
  await balanceInvariant();
});

await check('BW-5/RV-3 incurred AI classifies, settles holds and records owed', async () => {
  await resetWallet(100);
  await q(`update app_wallet set floor_sar=0 where id`);
  const hold = await server('app_ai_reserve', 'translation', 'worker/translateProvider', null, 1, {});
  assert.equal(hold.ok, true);
  const row = await record({ cost: 40, meta: { ai_hold_id: hold.hold_id } });
  assert.equal(row.bill_class, 'billable'); near(row.billed_sar, 195);
  assert.equal((await one(`select settled_at,outcome from app_ai_holds where id=$1`, [hold.hold_id])).outcome, 'settled');
  assert.ok((await one(`select settled_at from app_ai_holds where id=$1`, [hold.hold_id])).settled_at);
  near((await wallet()).balance_sar, 0); near((await wallet()).owed_sar, 95);
  near((await one(`select meta->>'owed_amount_sar' as owed from app_wallet_ledger where kind='owed' and ref=$1`, [row.id])).owed, 95);
  await balanceInvariant();
});

await check('BW-12/BW-13/BW-14 notices use labels and the limited read-only wording', async () => {
  await resetWallet(0);
  await server('app_wallet_subscriptions_set', true);
  await server('app_subscription_activate', 'base_developers', 1, 'notice-base-owed', {});
  await q(`update app_wallet set grace_since=now()-interval '14 days' where id`);
  await privateCall('wallet_subscription_renew_on', await scalar(`select (now() at time zone app_private.ai_zone())::date::text`));
  const readOnly = await one(`select body_en,body_ar from app_billing_notices where kind='read_only'`);
  assert.match(readOnly.body_en, /New paid services are paused until the amount due is paid/);
  assert.match(readOnly.body_ar, /تم إيقاف الخدمات المدفوعة الجديدة حتى سداد المبلغ المستحق/);
  assert.doesNotMatch(readOnly.body_en, /workspace is now read-only/i);
  const owed = await one(`select body_en,body_ar from app_billing_notices where kind='owed' order by created_at desc limit 1`);
  assert.match(owed.body_en, /Developers base plan/); assert.match(owed.body_ar, /الباقة الأساسية للمطورين/);
  assert.doesNotMatch(owed.body_en, /base_developers/);
  await configureParties();
  const card = await call(PEOPLE.owner, 'app_wallet_topup_start', 100);
  await server('app_wallet_payment_paid', card.id, card.amount_halalas, 'notice-card');
  const topup = await one(`select body_en,body_ar from app_billing_notices where kind='topup_paid' order by created_at desc limit 1`);
  assert.match(topup.body_en, /The tax invoice will be issued and shown under Statements\./);
  assert.match(topup.body_ar, /ستصدر الفاتورة الضريبية وتظهر في كشوف الحساب/);
});

await check('BW-6/RV-2 and BW-7 open top-ups block switching and daily work is wallet-only', async () => {
  const clean = await bootWalletDatabase();
  try {
    await clean.query(`insert into app_wallet_payments(net_sar,vat_sar,gross_sar,shadow) values (100,15,115,false)`);
    const blocked = (await clean.query(`select public.app_wallet_switch_mode('wallet','synthetic') as v`)).rows[0].v;
    assert.equal(blocked.ok, false); assert.equal(blocked.reason, 'open_topup');
    await clean.query(`update app_wallet_payments set status='expired'`);
    const switched = (await clean.query(`select public.app_wallet_switch_mode('wallet','synthetic',true) as v`)).rows[0].v;
    assert.equal(switched.ok, true);
    const switchDay = Number((await clean.query(`select extract(day from now() at time zone app_private.ai_zone()) as day`)).rows[0].day);
    assert.equal(Number((await clean.query(`select included_sar from app_wallet where id`)).rows[0].included_sar), switchDay === 1 ? 300 : 0);
    const missingCredit = await clean.query(`insert into app_wallet_payments(net_sar,vat_sar,gross_sar,status,paid_halalas,shadow)
      values (50,7.5,57.5,'paid',5750,false) returning id`);
    const missingId = missingCredit.rows[0].id;
    const missing = (await clean.query(`select public.app_wallet_payment_paid($1,5750,'synthetic-missing') as v`, [missingId])).rows[0].v;
    assert.equal(missing.ok, false); assert.equal(missing.reason, 'credit_missing'); assert.equal(Number(missing.credited_sar), 0);
    await clean.query(`insert into app_wallet_holds(service_key,ref,amount_sar,expires_at) values ('ads_spend','daily-expiry',1,now()-interval '1 minute')`);
    assert.equal((await clean.query(`select app_private.wallet_expire_holds() as v`)).rows[0].v, 1);
    const roll = (await clean.query(`select app_private.wallet_month_roll() as v`)).rows[0].v;
    assert.equal(roll.already, true);
    const cronSql = readFileSync('supabase/migrations/20261112100003_wallet_subscriptions.sql', 'utf8');
    assert.match(cronSql, /wallet_month_roll\(\)/); assert.match(cronSql, /wallet_expire_holds\(\)/);
  } finally { await clean.close(); }
});

await check('BW-7 previous included credit expires once on a clean month roll', async () => {
  const clean = await bootWalletDatabase();
  try {
    await clean.query(`update app_wallet set billing_mode='wallet',included_sar=7,included_month=$1`, [lastMonth]);
    await clean.query(`insert into app_wallet_ledger(kind,service_key,amount_sar,pocket,ref,at,balance_after)
      values ('included_grant','ai',7,'included','synthetic-previous-included',$1,7)`, [`${lastMonth}T12:00:00Z`]);
    const rolled = (await clean.query(`select app_private.wallet_month_roll() as v`)).rows[0].v;
    assert.equal(Number(rolled.expired_sar), 7); assert.equal(Number(rolled.granted_sar), 300);
    assert.equal((await clean.query(`select app_private.wallet_month_roll() as v`)).rows[0].v.already, true);
    assert.equal(Number((await clean.query(`select included_sar from app_wallet where id`)).rows[0].included_sar), 300);
  } finally { await clean.close(); }
});

await check('BW-11 refunds require previous close and no later activity', async () => {
  const clean = await bootWalletDatabase();
  const oneClean = async (sql, args = []) => (await clean.query(sql, args)).rows[0];
  try {
    await clean.query(`update app_wallet set billing_mode='wallet'`);
    await clean.query(`insert into app_wallet_ledger(kind,service_key,amount_sar,pocket,ref,at,balance_after) values
      ('topup',null,500,'main','refund-opening-topup',$1,500),
      ('charge','ads_spend',-100,'main','refund-opening-charge',$1,400)`, [`${lastMonth}T12:00:00Z`]);
    await clean.query(`update app_wallet set balance_sar=400`);
    assert.equal((await oneClean(`select public.app_wallet_debit('refund',1,'refund-before-close','synthetic','{"credit_note":"CN-BEFORE"}') as v`)).v.reason, 'month_not_closed');
    const closed = (await oneClean(`select public.app_wallet_month_close($1) as v`, [lastMonth])).v;
    assert.equal(Number(closed.closing_sar), 400);
    const refunded = (await oneClean(`select public.app_wallet_debit('refund',100.25,'refund-complete','synthetic contract end',$1) as v`,
      [JSON.stringify({ credit_note: '  CN-SYNTH-001  ', document: 'synthetic only' })])).v;
    assert.equal(refunded.ok, true); assert.equal(Number(refunded.balance_sar), 299.75);
    const entry = await oneClean(`select meta,balance_after from app_wallet_ledger where kind='refund' and ref='refund-complete'`);
    assert.equal(entry.meta.credit_note, 'CN-SYNTH-001'); assert.equal(Number(entry.balance_after), 299.75);
    assert.equal((await oneClean(`select public.app_wallet_debit('refund',100.25,'refund-complete','synthetic','{"credit_note":"CN-SYNTH-001"}') as v`)).v.already, true);
    await clean.query(`insert into app_wallet_ledger(kind,amount_sar,pocket,ref,balance_after) values ('adjust',1,'main','after-close-activity',300.75)`);
    await clean.query(`update app_wallet set balance_sar=balance_sar+1`);
    const blocked = (await oneClean(`select public.app_wallet_debit('refund',1,'refund-after-activity','synthetic','{"credit_note":"CN-AFTER"}') as v`)).v;
    assert.equal(blocked.ok, false); assert.equal(blocked.reason, 'activity_after_close');
    assert.equal(Number((await oneClean(`select balance_sar from app_wallet where id`)).balance_sar), 300.75);
    assert.equal(Number((await oneClean(`select sum(amount_sar) as sum from app_wallet_ledger where pocket='main'`)).sum), 300.75);
  } finally { await clean.close(); }
});

await check('BW-11/RV-12 refunds ignore included and zero-value system events', async () => {
  const clean = await bootWalletDatabase();
  const oneClean = async (sql, args = []) => (await clean.query(sql, args)).rows[0];
  try {
    await clean.query(`insert into app_wallet_ledger(kind,amount_sar,pocket,ref,at,balance_after)
      values ('topup',400,'main','refund-october-topup',$1,400)`, [`${lastMonth}T12:00:00Z`]);
    await clean.query(`update app_wallet set balance_sar=400`);
    const switched = (await oneClean(`select public.app_wallet_switch_mode('wallet','synthetic October refund',true) as v`)).v;
    assert.equal(switched.ok, true);
    await clean.query(`insert into app_wallet_ledger(kind,service_key,amount_sar,pocket,ref,meta,balance_after) values
      ('included_grant','ai',300,'included','refund-system-included-grant','{}',300),
      ('included_expire','ai',-300,'included','refund-system-included-expire','{}',0),
      ('charge','calling_minute',0,'main','refund-system-zero-charge','{}',400),
      ('hold','ads_spend',0,'main','refund-system-zero-hold','{}',400),
      ('hold_release','ads_spend',0,'main','refund-system-zero-release','{}',400),
      ('owed','storage_pack_50',0,'main','refund-system-zero-owed','{"owed_amount_sar":0}',400)`);
    const closed = (await oneClean(`select public.app_wallet_month_close($1) as v`, [lastMonth])).v;
    assert.equal(Number(closed.closing_sar), 400);
    const refunded = (await oneClean(`select public.app_wallet_debit('refund',400,'refund-october-exit','synthetic contract end','{"credit_note":"CN-OCTOBER"}') as v`)).v;
    assert.equal(refunded.ok, true, JSON.stringify(refunded));
    assert.equal(Number(refunded.balance_sar), 0);
  } finally { await clean.close(); }
});

await check('BW-20 self-serve purchases require money first without changing fleet owed activation', async () => {
  await resetWallet(0);
  await server('app_wallet_subscriptions_set', true);
  const empty = await call(PEOPLE.owner, 'app_addon_request', 'storage_pack_50', 1);
  assert.equal(empty.ok, false); assert.equal(empty.reason, 'topup_first');
  assert.equal(empty.message_en, 'Top up the wallet first'); assert.equal(empty.message_ar, 'اشحن المحفظة أولاً');
  assert.equal(await scalar(`select count(*)::int from app_addon_requests`), 0);
  assert.equal(await scalar(`select count(*)::int from app_subscriptions`), 0);
  await setMain(1000);
  await q(`update app_wallet set state='read_only' where id`);
  const readOnly = await call(PEOPLE.owner, 'app_addon_request', 'storage_pack_50', 1);
  assert.equal(readOnly.reason, 'topup_first');
  assert.equal(await scalar(`select count(*)::int from app_addon_requests`), 0);
  assert.equal(await scalar(`select count(*)::int from app_subscriptions`), 0);
  await resetWallet(1000);
  await server('app_wallet_subscriptions_set', true);
  const bought = await call(PEOPLE.owner, 'app_addon_request', 'storage_pack_50', 1);
  assert.equal(bought.ok, true); assert.ok(Number(bought.charged_sar) > 0);
  await q(`update app_price_list set fixed_price_sar=null where service_key='storage_pack_50'`);
  try {
    const unset = await call(PEOPLE.owner, 'app_addon_request', 'storage_pack_50', 1);
    assert.equal(unset.ok, true); assert.equal(Number(unset.charged_sar), 0);
    near((await wallet()).owed_sar, 0);
  } finally {
    await q(`update app_price_list set fixed_price_sar=40 where service_key='storage_pack_50'`);
  }
  await q(`update app_wallet set billing_mode='ai_postpaid',subscriptions_enabled=false where id`);
  const shadowBefore = Number((await wallet()).balance_sar);
  const shadow = await call(PEOPLE.owner, 'app_addon_request', 'storage_pack_50', 1);
  assert.equal(shadow.ok, true); assert.equal(shadow.mode, 'shadow'); assert.equal(Number(shadow.charged_sar), 0);
  assert.equal(Number((await wallet()).balance_sar), shadowBefore);
  await q(`update app_wallet set billing_mode='wallet' where id`);
  await resetWallet(0);
  await server('app_wallet_subscriptions_set', true);
  const fleet = await server('app_subscription_activate', 'storage_pack_50', 1, 'fleet-owed-still-allowed', {});
  assert.equal(fleet.owed, true); assert.ok(Number((await wallet()).owed_sar) > 0);
  await balanceInvariant();
});

await check('RV-11 provider-removed PITR stays paused and asks for a new request', async () => {
  await resetWallet(0);
  await server('app_wallet_subscriptions_set', true);
  await server('app_subscription_activate', 'pitr', 1, 'provider-removed-pitr', {});
  await q(`update app_wallet set grace_since=now()-interval '8 days' where id`);
  await privateCall('wallet_subscription_renew_on', await scalar(`select (now() at time zone app_private.ai_zone())::date::text`));
  await q(`update app_subscriptions set meta=meta||jsonb_build_object('provider_removed_at',now()) where ref='provider-removed-pitr'`);
  assert.equal((await one(`select state from app_subscriptions where ref='provider-removed-pitr'`)).state, 'paused');
  await configureParties();
  await server('app_wallet_transfer_topup', 1000, 'provider-removed-topup', null);
  const removed = await one(`select state,meta from app_subscriptions where ref='provider-removed-pitr'`);
  assert.equal(removed.state, 'paused'); assert.equal(removed.meta.reactivated_by_topup, undefined);
  near((await wallet()).owed_sar, 0);
  const notice = await one(`select title_en,title_ar,body_en from app_billing_notices where period=$1`,
    ['provider_removed:' + (await scalar(`select id from app_subscriptions where ref='provider-removed-pitr'`)) + ':pay:' + (await scalar(`select id from app_wallet_payments where bank_ref='provider-removed-topup'`))]);
  assert.match(notice.title_en, /Point-in-time recovery must be requested again/);
  assert.match(notice.body_en, /Request point-in-time recovery again/);
  assert.ok(notice.title_ar.length > 0);
  await q(`update app_wallet set billing_mode='ai_postpaid' where id`);
  const noticeCount = await scalar(`select count(*)::int from app_billing_notices`);
  await server('app_wallet_credit', 'topup', 100, 'provider-removed-shadow-credit', 'synthetic shadow', {});
  assert.equal(await scalar(`select count(*)::int from app_billing_notices`), noticeCount);
  assert.equal((await one(`select state from app_subscriptions where ref='provider-removed-pitr'`)).state, 'paused');
  await q(`update app_wallet set billing_mode='wallet' where id`);
  await balanceInvariant();
});

await check('BW-21 wallet switches use the Riyadh window, reasoned force and whole-month allowance', async () => {
  const clean = await bootWalletDatabase();
  const switchOn = async (mode, reason, force, day) => (await clean.query(
    `select app_private.wallet_switch_mode_on($1,$2,$3,$4::date) as v`, [mode, reason, force, day])).rows[0].v;
  try {
    const midMonth = `${month.slice(0, 7)}-12`;
    const blocked = await switchOn('wallet', 'ordinary mid-month switch', false, midMonth);
    assert.equal(blocked.ok, false); assert.equal(blocked.reason, 'switch_window');
    const noReason = await switchOn('wallet', ' ', true, midMonth);
    assert.equal(noReason.ok, false); assert.equal(noReason.reason, 'switch_window');
    const forced = await switchOn('wallet', 'owner-approved partial month', true, `${month.slice(0, 7)}-20`);
    assert.equal(forced.ok, true);
    assert.equal(Number((await clean.query(`select included_sar from app_wallet where id`)).rows[0].included_sar), 0);
    const audit = (await clean.query(`select reason,forced from app_wallet_mode_changes where reason='owner-approved partial month'`)).rows[0];
    assert.equal(audit.reason, 'owner-approved partial month'); assert.equal(audit.forced, true);
    assert.equal((await switchOn('ai_postpaid', 'synthetic reset', false, midMonth)).ok, true);
    const second = await switchOn('wallet', 'switch after postpaid close', false, `${month.slice(0, 7)}-02`);
    assert.equal(second.ok, true);
    assert.equal(Number((await clean.query(`select included_sar from app_wallet where id`)).rows[0].included_sar), 0);
    assert.equal((await switchOn('ai_postpaid', 'synthetic reset again', false, midMonth)).ok, true);
    await clean.query(`update app_wallet set included_month=null where included_sar=0`);
    const first = await switchOn('wallet', 'start a whole month', false, month);
    assert.equal(first.ok, true);
    assert.equal(Number((await clean.query(`select included_sar from app_wallet where id`)).rows[0].included_sar), 300);
    assert.equal(await scalar(`select pronargs from pg_proc where oid='public.app_wallet_switch_mode(text,text,boolean)'::regprocedure`), 3);
  } finally { await clean.close(); }
});

await check('RV-13 abandoned payments expire before switching and in the daily job', async () => {
  const clean = await bootWalletDatabase();
  const oneClean = async (sql, args = []) => (await clean.query(sql, args)).rows[0];
  try {
    await clean.query(`insert into app_wallet_payments(net_sar,vat_sar,gross_sar,provider_ref,created_at,shadow) values
      (100,15,115,'stale-provider',now()-interval '27 hours',false),
      (100,15,115,'late-paid-provider',now()-interval '25 hours',false),
      (100,15,115,null,now()-interval '31 minutes',false),
      (100,15,115,null,now(),false)`);
    const blocked = (await oneClean(`select public.app_wallet_switch_mode('wallet','synthetic abandoned cleanup',true) as v`)).v;
    assert.equal(blocked.reason, 'open_topup');
    assert.equal(Number((await oneClean(`select count(*)::int as n from app_wallet_payments where status='expired'`)).n), 2);
    assert.equal(Number((await oneClean(`select count(*)::int as n from app_wallet_payments where status='started'`)).n), 2);
    // RV-14: an invoiced payment stays open for two hours past the invoice's own 24 h, and an expired one still credits once.
    await clean.query(`update app_wallet_payments set status='expired' where provider_ref='late-paid-provider'`);
    await clean.query(`update app_wallet set billing_mode='wallet' where id`);
    const lateId = (await oneClean(`select id from app_wallet_payments where provider_ref='late-paid-provider'`)).id;
    const before = Number((await oneClean(`select balance_sar from app_wallet where id`)).balance_sar);
    const late = (await oneClean(`select public.app_wallet_payment_paid($1, 11500, 'late-paid-moyasar') as v`, [lateId])).v;
    assert.equal(late.ok, true);
    const again = (await oneClean(`select public.app_wallet_payment_paid($1, 11500, 'late-paid-moyasar') as v`, [lateId])).v;
    assert.equal(again.already, true);
    assert.equal(Number((await oneClean(`select balance_sar from app_wallet where id`)).balance_sar), before + 100);
    await clean.query(`update app_wallet set billing_mode='ai_postpaid' where id`);
    await clean.query(`update app_wallet_payments set status='failed' where status='started'`);
    const switched = (await oneClean(`select public.app_wallet_switch_mode('wallet','synthetic abandoned cleanup',true) as v`)).v;
    assert.equal(switched.ok, true);
    const cronSql = readFileSync('supabase/migrations/20261112100003_wallet_subscriptions.sql', 'utf8');
    assert.ok(cronSql.indexOf('wallet_expire_payments()') < cronSql.indexOf('wallet_month_roll()'));
    assert.ok(cronSql.indexOf('wallet_expire_payments()') >= 0);
  } finally { await clean.close(); }
});

const bootEntitlementDatabase = async () => {
  const clean = await bootWalletDatabase();
  await clean.exec(`CREATE TABLE public.app_entitlements(module text PRIMARY KEY, entitled boolean, source text, paid_until date);
    CREATE TABLE public.app_entitlement_log(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      module text NOT NULL, entitled boolean, source text, paid_until date, note text NOT NULL);
    CREATE OR REPLACE FUNCTION app_private.entitlement_set(p_module text, p_entitled boolean, p_source text, p_paid_until date, p_note text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
    BEGIN
      INSERT INTO public.app_entitlements(module,entitled,source,paid_until) VALUES (p_module,p_entitled,p_source,p_paid_until)
      ON CONFLICT (module) DO UPDATE SET entitled=EXCLUDED.entitled,source=EXCLUDED.source,paid_until=EXCLUDED.paid_until;
      INSERT INTO public.app_entitlement_log(module,entitled,source,paid_until,note)
      VALUES (p_module,p_entitled,p_source,p_paid_until,p_note);
    END $$;
    INSERT INTO public.app_wallet_ledger(kind,amount_sar,pocket,ref,balance_after)
    VALUES ('topup',1000,'main','entitlement-test-opening',1000);
    UPDATE public.app_wallet SET billing_mode='wallet',subscriptions_enabled=true,balance_sar=1000;`);
  return clean;
};

await check('entitlements preserve open-ended rows and only log skipped purchases and ends', async () => {
  const clean = await bootEntitlementDatabase();
  const oneClean = async (sql, args = []) => (await clean.query(sql, args)).rows[0];
  try {
    await clean.query(`insert into public.app_entitlements values ('recovery',true,'grandfathered',null)`);
    const activated = (await oneClean(`select public.app_subscription_activate('pitr',1,'open-ended-grandfathered','{}') as v`)).v;
    assert.equal(activated.ok, true, JSON.stringify(activated));
    let current = await oneClean(`select entitled,source,paid_until from public.app_entitlements where module='recovery'`);
    assert.deepEqual(current, { entitled: true, source: 'grandfathered', paid_until: null });
    assert.ok(Number((await oneClean(`select count(*)::int as n from public.app_entitlement_log
      where note='purchase open-ended-grandfathered over open-ended row'`)).n) >= 1);
    const ended = (await oneClean(`select public.app_subscription_end('open-ended-grandfathered',false) as v`)).v;
    assert.equal(ended.ok, true);
    current = await oneClean(`select entitled,source,paid_until from public.app_entitlements where module='recovery'`);
    assert.deepEqual(current, { entitled: true, source: 'grandfathered', paid_until: null });
    assert.equal(Number((await oneClean(`select count(*)::int as n from public.app_entitlement_log
      where note='end open-ended-grandfathered over open-ended row'`)).n), 1);
    assert.equal(Number((await oneClean(`select count(*)::int as n from public.app_entitlement_log
      where note like 'wallet subscription open-ended-grandfathered%'`)).n), 0);
  } finally { await clean.close(); }
});

await check('entitlement activations and renewals only move paid_until forward', async () => {
  const clean = await bootEntitlementDatabase();
  const oneClean = async (sql, args = []) => (await clean.query(sql, args)).rows[0];
  try {
    const nextMonth = (await oneClean(`select (date_trunc('month',now() at time zone app_private.ai_zone())+interval '1 month')::date::text as d`)).d;
    const followingMonth = (await oneClean(`select ($1::date+interval '1 month')::date::text as d`, [nextMonth])).d;
    const later = (await oneClean(`select ($1::date+interval '6 months')::date::text as d`, [nextMonth])).d;
    await clean.query(`insert into public.app_entitlements values ('recovery',true,'addon',date_trunc('month',now() at time zone app_private.ai_zone())::date)`);
    const activated = (await oneClean(`select public.app_subscription_activate('pitr',1,'addon-forward','{}') as v`)).v;
    assert.equal(activated.ok, true, JSON.stringify(activated));
    assert.equal((await oneClean(`select paid_until::text as d from public.app_entitlements where module='recovery'`)).d, nextMonth);
    const renewed = (await oneClean(`select app_private.wallet_subscription_renew_on($1::date) as v`, [nextMonth])).v;
    assert.equal(renewed.renewed, 1);
    assert.equal((await oneClean(`select paid_until::text as d from public.app_entitlements where module='recovery'`)).d, followingMonth);
    await clean.query(`update public.app_entitlements set paid_until=$1 where module='recovery'`, [later]);
    const noShorten = (await oneClean(`select public.app_subscription_activate('pitr',1,'addon-no-shorten','{}') as v`)).v;
    assert.equal(noShorten.ok, true, JSON.stringify(noShorten));
    assert.equal((await oneClean(`select paid_until::text as d from public.app_entitlements where module='recovery'`)).d, later);
  } finally { await clean.close(); }
});

await check('entitlement errors are recorded without aborting activation or ending', async () => {
  const clean = await bootEntitlementDatabase();
  const oneClean = async (sql, args = []) => (await clean.query(sql, args)).rows[0];
  try {
    await clean.exec(`CREATE OR REPLACE FUNCTION app_private.entitlement_set(p_module text, p_entitled boolean, p_source text, p_paid_until date, p_note text)
      RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
      BEGIN RAISE EXCEPTION 'synthetic entitlement refusal' USING ERRCODE='WS409'; END $$;`);
    const activated = (await oneClean(`select public.app_subscription_activate('pitr',1,'entitlement-raises','{}') as v`)).v;
    assert.equal(activated.ok, true, JSON.stringify(activated));
    let subscription = await oneClean(`select state,meta from public.app_subscriptions where ref='entitlement-raises'`);
    assert.equal(subscription.state, 'active');
    assert.equal(subscription.meta.entitlement_error, 'synthetic entitlement refusal');
    const ended = (await oneClean(`select public.app_subscription_end('entitlement-raises',false) as v`)).v;
    assert.equal(ended.ok, true);
    subscription = await oneClean(`select state,meta from public.app_subscriptions where ref='entitlement-raises'`);
    assert.equal(subscription.state, 'cancelled');
    assert.equal(subscription.meta.entitlement_error, 'synthetic entitlement refusal');
  } finally { await clean.close(); }
});

console.log(`${passed} wallet checks passed, ${failed} failed`);
await db.close();

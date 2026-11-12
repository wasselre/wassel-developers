// Local PGlite checks for client AI billing (migration 20261103800000_ai_billing_core): the budget
// hold before a call, pricing at cost plus the margin, what is never billed, the ceiling and its
// alerts, the feature breaker and hourly cap, month close with prepaid credit and VAT, card
// payments, what clients may read, and the runner refused. Synthetic data only: no environment
// files, remote database or provider calls. Run with: node scripts/test-ai-billing-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE, uuid } from './lib/assistant-database.mjs';

const db = await bootAssistantDatabase();
const load = async (suffix) => {
  const name = readdirSync('supabase/migrations').find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  const sql = readFileSync('supabase/migrations/' + name, 'utf8');
  try { await db.exec(sql); }
  catch (e) { console.error('MIGRATION FAILED:', suffix, e.message, e.where ?? '', e.position ? sql.slice(Math.max(0, e.position - 300), +e.position + 100) : ''); process.exit(1); }
};

// The ledger, price list and cost trigger as production has them (foundation_02, security_boundaries),
// the policies the migration removes, one carried-over price function and the runner's queue.
const foundation02 = readFileSync('supabase/migrations/20261005154822_foundation_02.sql', 'utf8');
const priceBookDdl = foundation02.match(/CREATE TABLE IF NOT EXISTS public\."ai_price_book" \([\s\S]*?\n\);\nALTER TABLE public\."ai_price_book" ENABLE ROW LEVEL SECURITY;/);
assert.ok(priceBookDdl, 'the fixture must use the real foundation_02 price-book DDL');
await db.exec(priceBookDdl[0]);
assert.equal((await db.query(`SELECT conname FROM pg_constraint
  WHERE conrelid = 'public.ai_price_book'::regclass AND conname = 'ai_price_book_provider_model_from_key'`)).rows.length, 1);
await db.exec(`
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
CREATE TRIGGER ai_usage_cost_fill BEFORE INSERT ON public.ai_usage FOR EACH ROW EXECUTE FUNCTION tg_ai_usage_cost();
CREATE FUNCTION public.ai_price_set(p_provider text, p_model text, p_input_per_m numeric DEFAULT NULL, p_output_per_m numeric DEFAULT NULL,
  p_cache_read_per_m numeric DEFAULT NULL, p_cache_write_per_m numeric DEFAULT NULL, p_unit_price numeric DEFAULT NULL,
  p_unit_kind text DEFAULT NULL, p_source text DEFAULT NULL) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF NOT (auth.uid() IS NULL OR app_private.has('technical', 'ai.usage_manage')) THEN RAISE EXCEPTION 'ai_price_set: admin only' USING ERRCODE = 'WS403'; END IF;
  RETURN 1;
END $$;
GRANT EXECUTE ON FUNCTION public.ai_price_set(text, text, numeric, numeric, numeric, numeric, numeric, text, text) TO authenticated;
CREATE FUNCTION public.ai_usage_recost(p_from timestamptz DEFAULT '-infinity', p_to timestamptz DEFAULT 'infinity', p_provider text DEFAULT NULL)
  RETURNS integer LANGUAGE sql AS $$ SELECT 0 $$;
CREATE TABLE public.claude_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text, payload jsonb);
GRANT INSERT ON claude_jobs TO authenticated;
-- The three queues whose claims the waits migration changes, as production has them.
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
CREATE FUNCTION app_private.client_summary_enqueue(p_client uuid, p_reason text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.app_client_summary_queue(client_id, reason) VALUES (p_client, p_reason)
  ON CONFLICT (client_id) DO NOTHING;
END $$;
CREATE TABLE public.mos_writing_settings(id boolean PRIMARY KEY DEFAULT true, is_enabled boolean NOT NULL DEFAULT true);
INSERT INTO mos_writing_settings VALUES (true, true);
CREATE TABLE public.mos_writing_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL, status text NOT NULL DEFAULT 'queued', card_id uuid,
  input jsonb NOT NULL DEFAULT '{}', result jsonb, error text, error_kind text, stage text, attempts integer NOT NULL DEFAULT 0, max_attempts integer NOT NULL DEFAULT 3,
  worker_id text, heartbeat_at timestamptz, run_after timestamptz NOT NULL DEFAULT now(), cost_usd numeric, requested_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), started_at timestamptz, finished_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now());
`);
await load('_ai_billing_core.sql');
await load('_ai_budget_waits.sql');
await load('_ai_billing_fixes.sql');
await load('_ai_billing_notices.sql');
await load('_ai_billing_operator.sql');
await load('_ai_billing_contact.sql');
await load('_ai_billing_handoffs.sql');
await load('_ai_billing_corrections.sql');
await load('_ai_billing_support_shape.sql');
await load('_ai_billing_approved_maximum.sql');
await load('_ai_price_haiku55.sql');
await load('_ai_spend_cap.sql');
await load('_ai_feature_in_plan.sql');
await load('_ai_bill_difference_override.sql');
// AI-10: the agent works in Sales as an Agent (clients.view own), so the seed gives that role
// client_summary.view; nobody else in the fixture is a Sales member.
await db.exec(`WITH m AS (INSERT INTO app_workspace_members(workspace_id, user_id, status)
    SELECT id, '${PEOPLE.agent}', 'active' FROM app_workspaces WHERE kind = 'sales' RETURNING id, workspace_id)
  INSERT INTO app_workspace_member_roles(member_id, role_id)
  SELECT m.id, r.id FROM m JOIN app_workspace_roles r ON r.workspace_id = m.workspace_id AND r.key = 'agent'`);
await load('_client_summary_permission.sql');
// AI-12: a job that exists when the lane arrives keeps its runner (the Fly worker).
await db.exec(`INSERT INTO mos_writing_jobs(id, kind) VALUES ('${uuid(9001)}', 'write')`);
await load('_studio_writer_tick.sql');
const preexistingLane = (await db.query(`SELECT lane FROM mos_writing_jobs WHERE id = '${uuid(9001)}'`)).rows[0]?.lane;
await db.exec(`DELETE FROM mos_writing_jobs WHERE id = '${uuid(9001)}'`);

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const one = async (sql, args = []) => (await q(sql, args))[0];
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0, failed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { failed += 1; console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; }
};
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const value = (a) => (Array.isArray(a) ? `{${a.join(',')}}` : a !== null && typeof a === 'object' ? JSON.stringify(a) : a);
const call = async (user, fn, ...args) => {
  await as(user);
  try { return (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args.map(value))).rows[0]?.v; }
  finally { await reset(); }
};
const refusal = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); return null; } catch (e) { return String(e.message); }
};
/** The server: service role, no signed-in person. */
const server = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args.map(value))).rows[0]?.v;
const serverRefusal = async (fn, ...args) => { try { await server(fn, ...args); return null; } catch (e) { return String(e.message); } };

const month = await scalar(`select app_private.ai_month_of(now())::text`);
const lastMonth = await scalar(`select (date_trunc('month', now() at time zone app_private.ai_zone()) - interval '1 month')::date::text`);
const inLastMonth = await scalar(`select (app_private.ai_month_start($1::date) + interval '3 days')::text`, [lastMonth]);
const monthRow = () => one(`select * from app_ai_months where month = $1`, [month]);
/** One AI call as the server records it; the triggers price and classify it. */
const record = (row) => q(`insert into ai_usage(area, call_site, provider, model, status, error, input_tokens, output_tokens, user_id, meta, created_at)
  values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, coalesce($11::timestamptz, now())) returning *`,
  [row.area ?? 'sales', row.callSite ?? 'api/_lib/appAgent', row.provider ?? 'anthropic', row.model ?? 'claude-opus-5-5', row.status ?? 'ok',
   row.error ?? null, row.input ?? 0, row.output ?? 0, row.user ?? null, JSON.stringify(row.meta ?? {}), row.at ?? null]).then((r) => r[0]);
const notices = (key) => q(`select * from notifications where kind = 'ai_billing' and dedupe_key like $1`, [key + '%']);
const planNotices = (plan) => q(`select * from notifications where kind = 'ai_billing' and dedupe_key like 'ai_plan:%:' || $1 || ':%'`, [plan]);
const near = (a, b, eps = 0.0001) => assert.ok(Math.abs(Number(a) - Number(b)) <= eps, `${a} is not ${b}`);
const resetMonth = async () => {
  await db.exec(`DELETE FROM ai_usage; DELETE FROM app_ai_holds; DELETE FROM app_ai_credit; DELETE FROM app_ai_payments; DELETE FROM app_ai_invoices;
    DELETE FROM app_ai_bill_difference_overrides; DELETE FROM app_ai_months; DELETE FROM notifications WHERE kind = 'ai_billing'; DELETE FROM system_alerts WHERE kind LIKE 'ai_%';
    UPDATE app_ai_billing_settings SET ceiling_sar = NULL, alert_pcts = '{50,80,100}', alert_user_ids = '{}', repair_until = NULL, staff_user_ids = '{}',
      issuer = '{}', buyer = '{}', invoice_prefix = NULL, provider_limit_usd = NULL, provider_workspace_id = NULL, support_contact = '{}', plan_key = 'base', margin_pct = 30;
    UPDATE app_ai_features SET state = 'on', paused_reason = NULL, paused_at = NULL, paused_detail = NULL, retry_at = NULL, probe_until = NULL,
      failures = 0, hour_start = NULL, hour_calls = 0, hourly_cap = 600, failure_limit = 5;`);
};

// ---------------------------------------------------------------- edition entitlements
await check('AI feature modules use the real registry keys and the two added features have their bilingual registry rows', async () => {
  const modules = {
    whatsapp_assistant: 'ai_agent', client_summary: 'ai_summary', file_tagging: 'ai_file', transcription: 'ai_transcription',
    studio_writer: 'ai_writer', image_design: 'ai_designer', brochure_design: 'ai_brochures',
  };
  for (const [feature, module] of Object.entries(modules)) {
    assert.equal(await scalar(`select app_private.ai_feature_module($1)`, [feature]), module);
  }
  assert.equal(await scalar(`select app_private.ai_feature_module('content_writer')`), null);
  assert.equal(await scalar(`select app_private.ai_feature_module('unknown_feature')`), null);
  const rows = await q(`select key, label_ar, label_en, reserve_usd, hourly_cap, shown from app_ai_features where key in ('transcription', 'brochure_design') order by key`);
  assert.deepEqual(rows.map((row) => [row.key, row.label_ar, row.label_en, Number(row.reserve_usd), row.hourly_cap, row.shown]), [
    ['brochure_design', 'تصميم البروشورات', 'Brochure design', 0.15, 200, false],
    ['transcription', 'تحويل الصوت إلى نص', 'Audio transcription', 0.02, 600, true],
  ]);
  assert.equal(await scalar(`select shown from app_ai_features where key = 'studio_writer'`), true);
});

await check('without edition entitlements every AI feature remains in plan and the read returns its ordered key/in_plan/shown shape', async () => {
  assert.equal(await scalar(`select to_regprocedure('app_private.module_on(text)') is null`), true);
  assert.equal(await scalar(`select app_private.ai_feature_in_plan('brochure_design')`), true);
  assert.equal(await scalar(`select app_private.ai_feature_in_plan('unknown_feature')`), true);
  const plans = await call(PEOPLE.owner, 'app_ai_features_in_plan');
  const expectedKeys = (await q(`select key from app_ai_features order by sort_order, key`)).map((row) => row.key);
  assert.deepEqual(plans.map((plan) => plan.key), expectedKeys);
  assert.ok(plans.every((plan) => plan.in_plan === true));
  assert.ok(plans.every((plan) => Object.keys(plan).sort().join(',') === 'in_plan,key,shown'));
  assert.match(await refusal(PEOPLE.other, 'app_ai_features_in_plan') ?? '', /Permission required/);
});

await check('only the edition module outside the plan is refused, and its read stays guarded', async () => {
  await db.exec(`CREATE FUNCTION app_private.module_on(p_module text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
    AS $$ SELECT p_module <> 'ai_brochures' $$;`);
  try {
    assert.equal(await scalar(`select app_private.ai_feature_in_plan('brochure_design')`), false);
    for (const feature of ['whatsapp_assistant', 'client_summary', 'file_tagging', 'transcription', 'studio_writer', 'image_design', 'unknown_feature']) {
      assert.equal(await scalar(`select app_private.ai_feature_in_plan($1)`, [feature]), true, feature);
    }
    const plans = await call(PEOPLE.owner, 'app_ai_features_in_plan');
    assert.equal(plans.find((plan) => plan.key === 'brochure_design').in_plan, false);
    assert.equal(plans.find((plan) => plan.key === 'studio_writer').in_plan, true);
    assert.ok(plans.filter((plan) => plan.key !== 'brochure_design').every((plan) => plan.in_plan === true));
    assert.ok(plans.every((plan) => Object.keys(plan).sort().join(',') === 'in_plan,key,shown'));
    assert.match(await refusal(PEOPLE.other, 'app_ai_features_in_plan') ?? '', /Permission required/);
  } finally {
    await db.exec(`DROP FUNCTION app_private.module_on(text)`);
  }
  assert.equal(await scalar(`select app_private.ai_feature_in_plan('brochure_design')`), true);
});

await check('an off-plan client summary queues nothing and exposes support only to AI admins', async () => {
  const client = uuid(700);
  await q(`update app_ai_billing_settings set support_contact = '{"email":"support@example.test"}'`);
  await db.exec(`CREATE FUNCTION app_private.module_on(p_module text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
    AS $$ SELECT p_module <> 'ai_summary' $$;`);
  try {
    for (const person of [PEOPLE.owner, PEOPLE.agent]) {
      const summary = await call(person, 'app_client_summary', client, true);
      assert.equal(summary.not_in_plan, true);
      assert.equal(summary.pending, false);
      assert.equal(summary.waiting_for, null);
      assert.equal(summary.can_manage_ai, person === PEOPLE.owner);
      assert.deepEqual(summary.support, person === PEOPLE.owner ? { email: 'support@example.test' } : {});
      assert.equal(summary.summary, null);
    }
    assert.equal(await scalar(`select count(*)::int from app_client_summary_queue where client_id = $1`, [client]), 0);
  } finally {
    await db.exec(`DROP FUNCTION app_private.module_on(text)`);
  }
  const included = await call(PEOPLE.owner, 'app_client_summary', client, true);
  assert.equal(included.not_in_plan, false);
  assert.equal(included.pending, true);
  assert.equal(await scalar(`select count(*)::int from app_client_summary_queue where client_id = $1`, [client]), 1);
  await q(`delete from app_client_summary_queue where client_id = $1`, [client]);
  await q(`update app_ai_billing_settings set support_contact = '{}'`);
});

await check('client_summary.view is its own key, seeded to every role with clients.view or followups.view, and checked by the summary read and rewrite', async () => {
  const row = await one(`select workspace_kind, scoped, label_en, label_ar, sort from app_permission_catalog where key = 'client_summary.view'`);
  assert.deepEqual(row, { workspace_kind: 'sales', scoped: false, label_en: 'See the client summary and ask for a fresh one', label_ar: 'عرض ملخص العميل وطلب تحديثه', sort: 42 });
  assert.equal(await scalar(`select max(sort)::int from app_permission_catalog where key like 'clients.%'`), 42, 'it sits with the client rows');
  assert.ok(await scalar(`select sort from app_permission_catalog where key = 'followups.view'`) > 42);
  const missing = await scalar(`select count(*)::int from app_workspace_role_permissions rp
    where rp.permission_key in ('clients.view', 'followups.view') and not exists (select 1 from app_workspace_role_permissions x
      where x.role_id = rp.role_id and x.permission_key = 'client_summary.view')`);
  assert.equal(missing, 0, 'every role that sees clients or follow-up tasks keeps its summary');
  assert.equal(await scalar(`select count(*)::int from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    join app_workspaces w on w.id = r.workspace_id where rp.permission_key = 'client_summary.view' and w.kind <> 'sales'`), 0, 'Sales roles only');
  assert.ok(await scalar(`select count(*)::int from app_workspace_role_permissions where permission_key = 'client_summary.view'`) >= 2);
  const client = uuid(704);
  assert.equal((await call(PEOPLE.agent, 'app_client_summary', client, false)).summary, null);
  assert.equal((await call(PEOPLE.owner, 'app_client_summary', client, false)).summary, null, 'system owners pass every check');
  assert.match(await refusal(PEOPLE.other, 'app_client_summary', client, false) ?? '', /Permission required/);
  const role = await scalar(`select r.id from app_workspace_roles r join app_workspaces w on w.id = r.workspace_id where w.kind = 'sales' and r.key = 'agent'`);
  await q(`delete from app_workspace_role_permissions where role_id = $1 and permission_key = 'client_summary.view'`, [role]);
  try {
    assert.match(await refusal(PEOPLE.agent, 'app_client_summary', client, true) ?? '', /Permission required/);
    assert.match(await refusal(PEOPLE.agent, 'app_client_summary_refresh', client) ?? '', /Permission required/);
    assert.equal(await scalar(`select count(*)::int from app_client_summary_queue where client_id = $1`, [client]), 0, 'a refused read queues nothing');
  } finally {
    await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'client_summary.view', 'all')`, [role]);
  }
});

await check('the seed reaches a Sales role holding followups.view without clients.view', async () => {
  // Replays the migration's seed on a role made for it (the fixture's roles all hold clients.view).
  const ws = await scalar(`select id from app_workspaces where kind = 'sales'`);
  const role = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar) values ($1, 'tasks_only', 'Tasks only', 'المهام فقط') returning id`, [ws]);
  try {
    await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'followups.view', 'own')`, [role]);
    await load('_client_summary_permission.sql');
    assert.equal(await scalar(`select scope from app_workspace_role_permissions where role_id = $1 and permission_key = 'client_summary.view'`, [role]), 'all');
  } finally {
    await q(`delete from app_workspace_role_permissions where role_id = $1`, [role]);
    await q(`delete from app_workspace_roles where id = $1`, [role]);
  }
});

await check('a new task queues no background summary while no active person holds client_summary.view through a role', async () => {
  await db.exec(`DROP TRIGGER IF EXISTS zz_alk_client_summary_task ON public.records;
    CREATE TRIGGER zz_alk_client_summary_task AFTER INSERT ON public.records FOR EACH ROW EXECUTE FUNCTION app_private.client_summary_task_trigger();`);
  const followups = await scalar(`select id from models where name = 'followups'`);
  assert.ok(followups, 'the fixture has the follow-up task model');
  const clientModel = await scalar(`select id from models where name = 'clients'`);
  const newTask = async (n) => {
    const client = uuid(n);
    await q(`insert into records(id, model_id, data) values ($1, $2, '{"client_name":"Summary client"}')`, [client, clientModel]);
    await q(`insert into records(model_id, data) values ($1, $2)`, [followups, JSON.stringify({ client_id: client, followup_status: 'open' })]);
    return scalar(`select count(*)::int from app_client_summary_queue where client_id = $1`, [client]);
  };
  assert.equal(await scalar(`select app_private.client_summary_has_readers()`), true);
  assert.equal(await newTask(731), 1, 'a role holder exists: the task queues its client');
  const held = await q(`select rp.* from app_workspace_role_permissions rp where rp.permission_key = 'client_summary.view'`);
  await q(`delete from app_workspace_role_permissions where permission_key = 'client_summary.view'`);
  try {
    assert.equal(await scalar(`select app_private.client_summary_has_readers()`), false, 'a system owner alone is not counted');
    assert.equal(await newTask(732), 0, 'nobody\'s role shows the summary: nothing is queued, nothing is spent');
    for (const r of held) await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'client_summary.view', $2)`, [r.role_id, r.scope]);
    // The roles hold it again, but their only member (the agent) is inactive: still nobody.
    await q(`update users set is_active = false where id = $1`, [PEOPLE.agent]);
    try { assert.equal(await scalar(`select app_private.client_summary_has_readers()`), false, 'an inactive member is not counted'); }
    finally { await q(`update users set is_active = true where id = $1`, [PEOPLE.agent]); }
    assert.equal(await scalar(`select app_private.client_summary_has_readers()`), true);
  } finally {
    await q(`delete from app_workspace_role_permissions where permission_key = 'client_summary.view'`);
    for (const r of held) await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'client_summary.view', $2)`, [r.role_id, r.scope]);
    await db.exec(`DROP TRIGGER zz_alk_client_summary_task ON public.records; DELETE FROM app_client_summary_queue;`);
  }
});

await check('billing mode is guarded, replays without the wallet table and exposes no money to summaries', async () => {
  assert.equal(await call(PEOPLE.owner, 'app_ai_billing_mode'), 'ai_postpaid');
  assert.match(await refusal(PEOPLE.other, 'app_ai_billing_mode') ?? '', /Permission required/);
  const client = uuid(703);
  const postpaid = await call(PEOPLE.agent, 'app_client_summary', client, false);
  assert.equal(postpaid.billing_mode, 'ai_postpaid');
  assert.equal(postpaid.available_sar, undefined);
  assert.equal(postpaid.balance_sar, undefined);
  await db.exec(`CREATE TABLE public.app_wallet(billing_mode text);
    INSERT INTO public.app_wallet(billing_mode) VALUES ('wallet');`);
  try {
    assert.equal(await call(PEOPLE.owner, 'app_ai_billing_mode'), 'wallet');
    assert.match(await refusal(PEOPLE.other, 'app_ai_billing_mode') ?? '', /Permission required/);
    const wallet = await call(PEOPLE.agent, 'app_client_summary', client, false);
    assert.equal(wallet.billing_mode, 'wallet');
    assert.equal(wallet.available_sar, undefined);
    assert.equal(wallet.balance_sar, undefined);
    assert.equal(await scalar(`select provolatile::text from pg_proc where oid = 'app_private.ai_billing_mode()'::regprocedure`), 's');
  } finally {
    await db.exec(`DROP TABLE public.app_wallet`);
  }
  assert.equal(await call(PEOPLE.owner, 'app_ai_billing_mode'), 'ai_postpaid');
});

await check('a file entitlement skip stores a plain bilingual error and its kind separately', async () => {
  const id = uuid(701);
  await q(`insert into file_enrichment_jobs(id, file_id, status) values ($1, $2, 'running')`, [id, uuid(702)]);
  const message = 'File reading is not in your plan. Ask Wassel. / قراءة الملفات ليست ضمن باقتك. تواصل مع وصل.';
  assert.equal(await server('file_enrichment_fail', id, message, 'feature_not_offered'), true);
  const job = await one(`select status, error, error_kind from file_enrichment_jobs where id = $1`, [id]);
  assert.equal(job.status, 'failed');
  assert.equal(job.error, message);
  assert.equal(job.error_kind, 'feature_not_offered');
  assert.ok(!job.error.includes('feature_not_offered'));
  await q(`delete from file_enrichment_jobs where id = $1`, [id]);
});

// ---------------------------------------------------------------- prices and the old door
await check('prices are seeded with sources, and a dated snapshot prices by prefix', async () => {
  const opus = await one(`select * from ai_price_book where provider = 'anthropic' and model = 'claude-opus-5-5'`);
  assert.equal(Number(opus.input_per_m), 4); assert.equal(Number(opus.output_per_m), 20); assert.ok(opus.source.includes('claude-api'));
  assert.equal(await scalar(`select count(*)::int from ai_price_book where source is null or source = ''`), 0);
  const row = await record({ callSite: 'worker/runEnrichmentJob', model: 'claude-haiku-4-5-20251001', input: 1_000_000, output: 100_000 });
  near(row.cost_usd, 1 + 0.5);
  assert.equal(row.feature, 'file_tagging');
  await resetMonth();
});

await check('Haiku 5.5 is billable in both prompt bands and Sonnet 5.5 has its cache-read price', async () => {
  const sonnet = await one(`select cache_read_per_m from ai_price_book where provider = 'anthropic' and model = 'claude-sonnet-5-5'`);
  assert.equal(Number(sonnet.cache_read_per_m), 0.10);
  const below = await record({ model: 'claude-haiku-5-5', input: 99_999 });
  const boundary = await record({ model: 'claude-haiku-5-5', input: 100_000 });
  const above = await record({ model: 'claude-haiku-5-5', input: 100_001 });
  assert.deepEqual([below.bill_class, boundary.bill_class, above.bill_class], ['billable', 'billable', 'billable']);
  near(below.cost_usd, 99_999 / 1e6 * 0.10);
  near(boundary.cost_usd, 100_000 / 1e6 * 0.10);
  near(above.cost_usd, 100_001 / 1e6 * 0.50);
  const cachedBoundary = (await q(`INSERT INTO ai_usage(area, call_site, provider, model, input_tokens, cache_read_tokens)
    VALUES ('sales', 'test', 'anthropic', 'claude-haiku-5-5', 90000, 10000) RETURNING *`))[0];
  near(cachedBoundary.cost_usd, 90000 / 1e6 * 0.10 + 10000 / 1e6 * 0.01);
  const migrationUnique = await one(`SELECT indexname FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = 'ai_price_book' AND indexname = 'ai_price_book_provider_model_from_band_key'`);
  assert.ok(migrationUnique, 'the migration applies over the real foundation constraint and installs the band key');
  const bands = await q(`select prompt_tokens_above, input_per_m, output_per_m, cache_read_per_m, cache_write_per_m
    from ai_price_book where provider = 'anthropic' and model = 'claude-haiku-5-5' order by prompt_tokens_above`);
  assert.deepEqual(bands.map((b) => [b.prompt_tokens_above, Number(b.input_per_m), Number(b.output_per_m), Number(b.cache_read_per_m), Number(b.cache_write_per_m)]),
    [[0, 0.10, 0.50, 0.01, 0.125], [100000, 0.50, 2.50, 0.05, 0.625]]);
  await resetMonth();
});

await check('a role-lane Sonnet 5.5 call takes its cache-read price from the book', async () => {
  const row = (await q(`INSERT INTO ai_usage(area, call_site, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)
    VALUES ('marketing', 'role:script_reviewer', 'anthropic', 'claude-sonnet-5-5', 2000, 100, 1000000, 0) RETURNING *`))[0];
  near(row.cost_usd, 2000 / 1e6 * 2 + 100 / 1e6 * 10 + 0.10);
  assert.equal(row.cost_known, true);
  assert.equal(row.bill_class, 'billable');
  await resetMonth();
});

await check('a Gemini embedding row with its provider modality cost is billable', async () => {
  const row = (await q(`INSERT INTO ai_usage(area, call_site, provider, model, units, unit_kind, cost_usd, cost_known)
    VALUES ('competitors', 'role:embed_text', 'gemini', 'gemini-embedding-2', 1, 'query', 0.000125, true) RETURNING *`))[0];
  assert.equal(row.cost_known, true);
  assert.equal(row.bill_class, 'billable');
  near(row.cost_usd, 0.000125);
  await resetMonth();
});

await check('the carried-over price functions no longer open to ai.usage_manage', async () => {
  assert.match(await refusal(PEOPLE.owner, 'ai_price_set', 'anthropic', 'x') ?? '', /admin only|permission denied/);
  assert.equal(await server('ai_price_set', 'anthropic', 'x'), 0);
});

await check('nobody signed in reads the raw ledger or price list, system owners included', async () => {
  await record({ input: 1000 });
  await as(PEOPLE.owner);
  try { assert.equal((await db.query('select * from ai_usage')).rows.length, 0); assert.equal((await db.query('select * from ai_price_book')).rows.length, 0); }
  finally { await reset(); }
  await resetMonth();
});

// ---------------------------------------------------------------- the hold and the price
await check('a call takes a hold, and its ledger row settles it at cost plus the margin', async () => {
  const hold = await server('app_ai_reserve', 'whatsapp_assistant', 'api/_lib/appAgent', PEOPLE.agent, null, {});
  assert.equal(hold.ok, true); assert.equal(hold.feature, 'whatsapp_assistant');
  near((await monthRow()).held_sar, 0.10 * 3.75 * 1.3);
  const row = await record({ input: 100_000, output: 10_000, user: PEOPLE.agent, meta: { ai_hold_id: hold.hold_id } });
  // 0.1M x $4 + 0.01M x $20 = $0.60; x 3.75 x 1.30 = SAR 2.925
  near(row.cost_usd, 0.6); near(row.billed_sar, 2.925); assert.equal(row.bill_class, 'billable'); assert.equal(row.hold_id, hold.hold_id);
  const m = await monthRow();
  near(m.used_sar, 2.925); near(m.held_sar, 0); assert.equal(m.billable_calls, 1);
  assert.equal((await one(`select outcome from app_ai_holds where id = $1`, [hold.hold_id])).outcome, 'settled');
});

await check('failed calls, unknown costs and Wassel\'s own calls are counted but never billed', async () => {
  const before = Number((await monthRow()).used_sar);
  const failedRow = await record({ status: 'error', error: '500 overloaded' });
  const unknown = await record({ provider: 'moonshot', model: 'kimi-k9', input: 5000 });
  await q(`update app_ai_billing_settings set staff_user_ids = $1`, [`{${PEOPLE.manager}}`]);
  const staff = await record({ input: 100_000, user: PEOPLE.manager });
  const test = await record({ input: 100_000, meta: { wassel_own: 'true' } });
  assert.deepEqual([failedRow.bill_class, unknown.bill_class, staff.bill_class, test.bill_class], ['failed', 'unknown', 'wassel', 'wassel']);
  assert.equal(failedRow.billed_sar, null); assert.equal(unknown.billed_sar, null);
  const m = await monthRow();
  near(m.used_sar, before); assert.equal(m.failed_calls, 1); assert.equal(m.unknown_calls, 1); assert.equal(m.wassel_calls, 2);
  near(m.wassel_cost_usd, 0.8);
});

await check('a call whose price was unknown stays unbilled when its price is added', async () => {
  const before = Number((await monthRow()).used_sar);
  await q(`insert into ai_price_book(provider, model, input_per_m, output_per_m, source) values ('moonshot','kimi-k9', 2, 8, 'test')`);
  assert.equal(await server('app_ai_reprice_unknown'), 1);
  const row = await one(`select * from ai_usage where model = 'kimi-k9'`);
  assert.equal(row.bill_class, 'priced_late'); assert.equal(row.billed_sar, null); near(row.cost_usd, 5000 / 1e6 * 2);
  const m = await monthRow();
  near(m.used_sar, before); assert.equal(m.unknown_calls, 0); assert.equal(m.billable_calls, 1);
  assert.equal(m.priced_late_calls, 1); near(m.priced_late_cost_usd, 5000 / 1e6 * 2);
  await resetMonth();
});

await check('only the server takes or gives back a hold', async () => {
  assert.match(await refusal(PEOPLE.owner, 'app_ai_reserve', 'other', 'x', null, null, {}) ?? '', /permission denied|Only the server/);
  const hold = await server('app_ai_reserve', 'other', 'x', null, null, {});
  await server('app_ai_release', hold.hold_id);
  near((await monthRow()).held_sar, 0);
  assert.equal((await one(`select outcome from app_ai_holds where id = $1`, [hold.hold_id])).outcome, 'released');
  await resetMonth();
});

await check('a hold that never reports back expires and frees its share', async () => {
  const hold = await server('app_ai_reserve', 'studio_writer', 'role:writer_card', null, 2, {});
  near((await monthRow()).held_sar, 2 * 3.75 * 1.3);
  await q(`update app_ai_holds set expires_at = now() - interval '1 minute' where id = $1`, [hold.hold_id]);
  await server('app_ai_reserve', 'other', 'x', null, 0.001, {});
  const row = await one(`select outcome from app_ai_holds where id = $1`, [hold.hold_id]);
  assert.equal(row.outcome, 'expired'); near((await monthRow()).held_sar, 0.001 * 3.75 * 1.3);
  // A late report still counts, without freeing the share twice.
  const late = await record({ input: 100_000, meta: { ai_hold_id: hold.hold_id } });
  assert.equal(late.bill_class, 'billable'); near((await monthRow()).held_sar, 0.001 * 3.75 * 1.3);
  await resetMonth();
});

// ---------------------------------------------------------------- the ceiling and its alerts
await check('the ceiling is the allowance until the admins choose one; near it, larger tasks wait with one alert', async () => {
  // SAR 300 allowance: $60 at 3.75 x 1.3 = SAR 292.5
  await record({ input: 15_000_000 });
  near((await monthRow()).used_sar, 292.5);
  const alerts50 = await notices('ai_budget:' + month + ':300:80');
  assert.equal(alerts50.length, 1, 'the highest share crossed is announced once');
  assert.equal((await notices('ai_budget:' + month + ':300:50')).length, 0, 'one alert for the shares crossed at once');
  const refused = await server('app_ai_reserve', 'whatsapp_assistant', 'api/_lib/appAgent', null, 2, {});
  assert.equal(refused.ok, false); assert.equal(refused.reason, 'budget_reached');
  await server('app_ai_reserve', 'whatsapp_assistant', 'api/_lib/appAgent', null, 2, {});
  const m = await monthRow();
  assert.equal(m.refused_calls, 2); assert.ok(m.reached_at);
  // SAR 7.50 is left: small calls still fit, so the admins hear that larger tasks wait, not that AI stopped.
  const tight = await notices('ai_budget_tight:' + month + ':300');
  assert.equal(tight.length, 1, 'larger tasks waiting is told once');
  assert.match(tight[0].body_en, /SAR 7\.50 is left of SAR 300\b/, 'notices show halalas');
  assert.match(tight[0].body_en, /WhatsApp assistant hands chats to your team/);
  // A feature whose usual call no longer fits waits, and the page says it is the little left, not the ceiling.
  const usual = await scalar(`select reserve_usd from app_ai_features where key = 'studio_writer'`);
  await q(`update app_ai_features set reserve_usd = 5 where key = 'studio_writer'`);
  const writer = (await call(PEOPLE.owner, 'app_ai_usage', null)).features.find((f) => f.key === 'studio_writer');
  assert.equal(writer.blocked, 'budget_tight');
  await q(`update app_ai_features set reserve_usd = $1 where key = 'studio_writer'`, [usual]);
  assert.equal((await notices('ai_budget:' + month + ':300:100')).length, 0, 'AI has not paused while small calls fit');
  assert.equal((await call(PEOPLE.owner, 'app_ai_usage', null)).budget_state, 'tight');
  assert.equal((await server('app_ai_reserve', 'translation', 'worker/translateProvider', null, 0.01, {})).ok, true);
});

await check('once nothing fits, AI pauses with one alert and the page says so', async () => {
  await record({ input: 400_000 }); // SAR 7.80 more: SAR 300.30 of 300 (a call can cost more than its hold)
  const r = await server('app_ai_reserve', 'translation', 'worker/translateProvider', null, null, {});
  assert.equal(r.reason, 'budget_reached');
  assert.equal((await notices('ai_budget:' + month + ':300:100')).length, 1, 'reaching the ceiling tells each person once');
  const u = await call(PEOPLE.owner, 'app_ai_usage', null);
  assert.equal(u.budget_state, 'closed');
  assert.ok(u.features.filter((f) => f.state === 'on').every((f) => f.blocked === 'budget_reached'), 'every working feature shows it waits for budget');
});

await check('Wassel\'s repair window works at the ceiling and bills nothing', async () => {
  await q(`update app_ai_billing_settings set repair_until = now() + interval '1 hour'`);
  const hold = await server('app_ai_reserve', 'whatsapp_assistant', 'api/_lib/appAgent', null, 5, {});
  assert.equal(hold.ok, true); assert.equal(hold.wassel, true);
  const row = await record({ input: 100_000, meta: { ai_hold_id: hold.hold_id } });
  assert.equal(row.bill_class, 'wassel');
  await q(`update app_ai_billing_settings set repair_until = null`);
});

await check('an admin raises the ceiling and AI goes on; others cannot', async () => {
  const usage = await call(PEOPLE.owner, 'app_ai_usage', null);
  assert.equal(usage.ceiling_is_allowance, true);
  assert.match(await refusal(PEOPLE.other, 'app_ai_settings_save', 600, [50, 80, 100], [], usage.settings.version) ?? '', /Permission required/);
  assert.match(await refusal(PEOPLE.owner, 'app_ai_settings_save', 600, [50, 80, 100], [], usage.settings.version + 5) ?? '', /version_mismatch/);
  assert.match(await refusal(PEOPLE.owner, 'app_ai_settings_save', 600, [0, 120], [], usage.settings.version) ?? '', /alert shares/);
  const saved = await call(PEOPLE.owner, 'app_ai_settings_save', 600, [50, 80, 100], [], usage.settings.version);
  near(saved.ceiling_sar, 600);
  // The month is open again: no "paused" line, and the 50% share already passed at 600 is marked without a message.
  assert.equal(saved.budget_state, 'open');
  const m = await monthRow();
  assert.equal(m.reached_at, null); near(m.approved_ceiling_sar, 600);
  assert.deepEqual([...m.alerted_pcts].sort((a, b) => a - b), [50]);
  assert.equal((await notices('ai_budget:' + month + ':600:50')).length, 0, 'raising the ceiling sends no burst of alerts');
  const stale = await q(`select dedupe_key, read_at from notifications where kind = 'ai_billing' and (dedupe_key like 'ai_budget:' || $1 || ':300:%' or dedupe_key like 'ai_budget_tight:' || $1 || ':300:%')`, [month]);
  assert.ok(stale.length >= 2 && stale.every((n) => n.read_at), 'the old ceiling\'s "paused" and "close to it" notices close');
  assert.equal((await call(PEOPLE.owner, 'app_ai_notices')).filter((n) => /paused: this month's ceiling/.test(n.title_en)).length, 0);
  assert.equal((await server('app_ai_reserve', 'whatsapp_assistant', 'api/_lib/appAgent', null, 2, {})).ok, true);
  assert.equal(await scalar(`select count(*)::int from app_access_audit where action = 'ai_billing_settings_save'`), 1);
});

await check('the raised ceiling has alerts of its own, up to its own pause', async () => {
  await record({ input: 15_400_000 }); // SAR 300.30 more: SAR 600.21 of 600
  assert.equal((await notices('ai_budget:' + month + ':600:100')).length, 1, 'reaching the new ceiling is announced too');
  assert.equal((await server('app_ai_reserve', 'translation', 'x', null, null, {})).reason, 'budget_reached');
  await resetMonth();
});

await check('a raise, accrued extra use and a lower never hide the amount already due', async () => {
  const before = await call(PEOPLE.owner, 'app_ai_usage', null);
  await call(PEOPLE.owner, 'app_ai_settings_save', 600, [50, 80, 100], [], before.settings.version);
  await record({ input: 20_000_000 }); // SAR 390: SAR 90 beyond the base allowance
  const current = await call(PEOPLE.owner, 'app_ai_usage', null);
  await call(PEOPLE.owner, 'app_ai_settings_save', 300, [50, 80, 100], [], current.settings.version);
  const lowered = await call(PEOPLE.owner, 'app_ai_usage', null);
  // Lowering future work cannot erase the highest SAR 600 approval/exposure for in-flight or late calls.
  near(lowered.extra_sar, 90, 0.01); near(lowered.max_extra_sar, 300, 0.01);
  assert.equal((await call(PEOPLE.owner, 'app_ai_usage', lastMonth)).max_extra_sar, null, 'historical months keep their semantics');
  await resetMonth();
});

await check('lowering the ceiling still covers settlement of a hold approved earlier', async () => {
  await resetMonth();
  const before = await call(PEOPLE.owner, 'app_ai_usage', null);
  await call(PEOPLE.owner, 'app_ai_settings_save', 600, [50, 80, 100], [], before.settings.version);
  await record({ input: 20_000_000 });
  const hold = await server('app_ai_reserve', 'translation', 'worker/translateProvider', null, 5, {});
  assert.equal(hold.ok, true); assert.ok(hold.hold_id);
  const heldUsage = await call(PEOPLE.owner, 'app_ai_usage', null);
  near(heldUsage.held_sar, 24.38, 0.01);
  near((await monthRow()).approved_ceiling_sar, 600, 0.01);
  await call(PEOPLE.owner, 'app_ai_settings_save', 300, [50, 80, 100], [], heldUsage.settings.version);
  const lowered = await call(PEOPLE.owner, 'app_ai_usage', null);
  near(lowered.used_sar, 390, 0.01); near(lowered.held_sar, 24.38, 0.01);
  near(lowered.ceiling_sar, 300, 0.01); near(lowered.admin_ceiling_sar, 300, 0.01);
  near(lowered.extra_sar, 90, 0.01); near(lowered.max_extra_sar, 300, 0.01);
  assert.equal(lowered.budget_state, 'closed');
  const earlierReportedMaximum = Number(lowered.max_extra_sar);
  const refused = await server('app_ai_reserve', 'translation', 'worker/translateProvider', null, 0.01, {});
  assert.equal(refused.ok, false); assert.equal(refused.reason, 'budget_reached');
  const settledRow = await record({ callSite: 'worker/translateProvider', input: 1_000_000, meta: { ai_hold_id: hold.hold_id } });
  assert.equal(settledRow.bill_class, 'billable'); near(settledRow.billed_sar, 19.50, 0.01);
  assert.equal(settledRow.hold_id, hold.hold_id);
  const settledHold = await one(`select outcome, settled_at from app_ai_holds where id = $1`, [hold.hold_id]);
  assert.equal(settledHold.outcome, 'settled'); assert.ok(settledHold.settled_at);
  const after = await call(PEOPLE.owner, 'app_ai_usage', null);
  near(after.used_sar, 409.50, 0.01); near(after.held_sar, 0, 0.01);
  near(after.extra_sar, 109.50, 0.01); near(after.max_extra_sar, 300, 0.01);
  near(after.absorbed_sar, 0, 0.01); near(after.ceiling_sar, 300, 0.01);
  near((await monthRow()).approved_ceiling_sar, 600, 0.01);
  assert.ok(earlierReportedMaximum >= Number(after.extra_sar), 'the earlier maximum covers the later extra charge');
  near(after.max_extra_sar, earlierReportedMaximum, 0.01);
  assert.equal((await call(PEOPLE.owner, 'app_ai_usage', lastMonth)).max_extra_sar, null);
  const stillRefused = await server('app_ai_reserve', 'translation', 'worker/translateProvider', null, 0.01, {});
  assert.equal(stillRefused.ok, false); assert.equal(stillRefused.reason, 'budget_reached');
  await resetMonth();
});

await check('prepaid credit leaves the approved maximum stable across an earlier hold settlement', async () => {
  await resetMonth();
  const pay = await server('app_ai_payment_start', 'topup', 100, null, PEOPLE.owner);
  await server('app_ai_payment_paid', pay.id, 'pay-approved-maximum', 11500);
  const before = await call(PEOPLE.owner, 'app_ai_usage', null);
  await call(PEOPLE.owner, 'app_ai_settings_save', 600, [50, 80, 100], [], before.settings.version);
  await record({ input: 20_000_000 });
  const accrued = await call(PEOPLE.owner, 'app_ai_usage', null);
  near(accrued.used_sar, 390, 0.01); near(accrued.from_credit_sar, 90, 0.01); near(accrued.extra_sar, 0, 0.01);
  const hold = await server('app_ai_reserve', 'translation', 'worker/translateProvider', null, 5, {});
  assert.equal(hold.ok, true); assert.ok(hold.hold_id);
  const heldUsage = await call(PEOPLE.owner, 'app_ai_usage', null);
  await call(PEOPLE.owner, 'app_ai_settings_save', 300, [50, 80, 100], [], heldUsage.settings.version);
  const lowered = await call(PEOPLE.owner, 'app_ai_usage', null);
  near(lowered.used_sar, 390, 0.01); near(lowered.held_sar, 24.38, 0.01);
  near(lowered.admin_ceiling_sar, 300, 0.01); near(lowered.ceiling_sar, 400, 0.01);
  near(lowered.from_credit_sar, 90, 0.01); near(lowered.extra_sar, 0, 0.01);
  near((await monthRow()).approved_ceiling_sar, 600, 0.01); near(lowered.max_extra_sar, 300, 0.01);
  assert.equal(lowered.budget_state, 'closed');
  const earlierReportedMaximum = Number(lowered.max_extra_sar);
  const refused = await server('app_ai_reserve', 'translation', 'worker/translateProvider', null, 0.01, {});
  assert.equal(refused.ok, false); assert.equal(refused.reason, 'budget_reached');
  const settledRow = await record({ callSite: 'worker/translateProvider', input: 1_000_000, meta: { ai_hold_id: hold.hold_id } });
  assert.equal(settledRow.bill_class, 'billable'); near(settledRow.billed_sar, 19.50, 0.01);
  assert.equal(settledRow.hold_id, hold.hold_id);
  const settledHold = await one(`select outcome, settled_at from app_ai_holds where id = $1`, [hold.hold_id]);
  assert.equal(settledHold.outcome, 'settled'); assert.ok(settledHold.settled_at);
  const after = await call(PEOPLE.owner, 'app_ai_usage', null);
  near(after.used_sar, 409.50, 0.01); near(after.held_sar, 0, 0.01);
  near(after.from_credit_sar, 100, 0.01); near(after.extra_sar, 9.50, 0.01);
  near(after.absorbed_sar, 0, 0.01); near(after.max_extra_sar, 300, 0.01);
  assert.ok(earlierReportedMaximum >= Number(after.extra_sar), 'the earlier maximum covers the later extra charge');
  near(after.max_extra_sar, earlierReportedMaximum, 0.01);
  near((await monthRow()).approved_ceiling_sar, 600, 0.01);
  assert.equal((await call(PEOPLE.owner, 'app_ai_usage', lastMonth)).max_extra_sar, null);
  await resetMonth();
});

await check('a company is never invoiced above the ceiling its admins approved: the excess is Wassel\'s', async () => {
  await q(`update app_ai_billing_settings set invoice_prefix = 'WD-TEST', issuer = '{"name_en":"Wassel","vat_number":"300000000000003","address":"Riyadh","iban":"TEST-IBAN"}', buyer = '{"name_en":"Test Developer"}'`);
  // SAR 331.50 used on a ceiling equal to the allowance (a call that cost more than its hold).
  await q(`insert into ai_usage(area, call_site, provider, model, cost_usd, cost_known, created_at) values ('sales','x','anthropic','claude-opus-5-5', 68, true, $1)`, [inLastMonth]);
  const fig = await server('app_ai_month_close', lastMonth, true);
  near(fig.over_sar, 31.5, 0.01); near(fig.extra_sar, 0); near(fig.absorbed_sar, 31.5, 0.01);
  assert.equal(await scalar(`select count(*)::int from app_ai_invoices`), 0, 'no invoice the company did not choose');
  const stmt = await call(PEOPLE.owner, 'app_ai_statement', lastMonth);
  near(stmt.absorbed_sar, 31.5, 0.01); assert.ok(!JSON.stringify(stmt).includes('cost_usd'));
  await resetMonth();
});

await check('a month with extra use closes only once Wassel\'s and the buyer\'s details are set', async () => {
  await q(`update app_ai_billing_settings set ceiling_sar = 600`);
  await q(`insert into ai_usage(area, call_site, provider, model, cost_usd, cost_known, created_at) values ('sales','x','anthropic','claude-opus-5-5', 70, true, $1)`, [inLastMonth]);
  assert.match(await serverRefusal('app_ai_month_close', lastMonth, true) ?? '', /details/);
  assert.equal((await one(`select closed_at from app_ai_months where month = $1`, [lastMonth])).closed_at, null, 'nothing was closed');
  await resetMonth();
});

await check('above the allowance the admins hear once that extra use has started', async () => {
  await q(`update app_ai_billing_settings set ceiling_sar = 600`);
  await record({ input: 15_400_000 }); // SAR 300.30: past the allowance, under the ceiling
  assert.match((await notices('ai_allowance:' + month))[0]?.body_en ?? '', /ceiling of SAR 600/);
  assert.equal((await notices('ai_allowance:' + month)).length, 1);
  await record({ input: 1000 });
  assert.equal((await notices('ai_allowance:' + month)).length, 1);
  await resetMonth();
});

await check('alerts go to the people chosen, else to those who may set the ceiling', async () => {
  await record({ input: 8_000_000 }); // SAR 156: past 50%
  const told = await q(`select user_id from notifications where kind = 'ai_billing' and dedupe_key like 'ai_budget:%'`);
  assert.deepEqual(told.map((r) => r.user_id), [PEOPLE.owner]);
  await resetMonth();
  await q(`update app_ai_billing_settings set alert_user_ids = $1`, [`{${PEOPLE.manager}}`]);
  await record({ input: 8_000_000 });
  const chosen = await q(`select user_id from notifications where kind = 'ai_billing' and dedupe_key like 'ai_budget:%'`);
  assert.deepEqual(chosen.map((r) => r.user_id), [PEOPLE.manager]);
  await resetMonth();
});

// ---------------------------------------------------------------- the breaker and the hourly cap
await check('a rejected key pauses the feature at once with one alert, then lets one call try', async () => {
  await server('app_ai_billing_configure', { support_contact: { email: 'support@example.test' } });
  await server('app_ai_billing_configure', { support_contact: { phone: '+966 11 000 0000' } });
  assert.deepEqual((await one(`select support_contact from app_ai_billing_settings`)).support_contact,
    { email: 'support@example.test', phone: '+966 11 000 0000' }, 'setting the phone keeps the email');
  assert.equal((await server('app_ai_fleet_position')).support_set, true);
  const hold = await server('app_ai_reserve', 'client_summary', 'api/client-summary', null, null, {});
  await record({ callSite: 'api/client-summary', provider: 'moonshot', model: 'kimi-k3', status: 'error',
    error: '401 {"error":{"type":"authentication_error","message":"invalid x-api-key"}}', meta: { ai_hold_id: hold.hold_id } });
  let f = await one(`select * from app_ai_features where key = 'client_summary'`);
  assert.equal(f.state, 'paused'); assert.equal(f.paused_reason, 'rejected_key');
  assert.equal((await notices('ai_paused:client_summary')).length, 1);
  const companyAlerts = () => q(`select * from system_alerts where kind like 'ai_feature_paused:%'`);
  assert.equal((await companyAlerts()).length, 0, 'no alert in the company\'s own database: its board would show the provider\'s raw error');
  assert.match((await notices('ai_paused:client_summary'))[0].body_en, /on Wassel's side.*contact Wassel at support@example\.test · \+966 11 000 0000\./, 'the notice names whom to contact');
  assert.match((await notices('ai_paused:client_summary'))[0].body_ar, /\u2068support@example\.test · \+966 11 000 0000\u2069/, 'Arabic keeps the contact in order');
  assert.ok(!/Wassel has been told/.test((await notices('ai_paused:client_summary'))[0].body_en), 'nothing claims Wassel was told');
  assert.match((await server('app_ai_fleet_position')).paused[0].detail, /invalid x-api-key/, 'Wassel reads the error in the fleet report');
  assert.match(await refusal(PEOPLE.owner, 'app_ai_feature_set', 'client_summary', true) ?? '', /on Wassel's side/, 'an admin cannot lift a pause only Wassel can fix');
  assert.match(await refusal(PEOPLE.owner, 'app_ai_feature_set', 'client_summary', false) ?? '', /on Wassel's side/, 'nor relabel it as their own');
  const refused = await server('app_ai_reserve', 'client_summary', 'api/client-summary', null, null, {});
  assert.equal(refused.reason, 'feature_paused');
  await q(`update app_ai_features set retry_at = now() - interval '1 second' where key = 'client_summary'`);
  const probe = await server('app_ai_reserve', 'client_summary', 'api/client-summary', null, null, {});
  assert.equal(probe.ok, true); assert.equal(probe.probe, true);
  assert.equal((await server('app_ai_reserve', 'client_summary', 'api/client-summary', null, null, {})).reason, 'feature_paused', 'one call at a time tries');
  await record({ callSite: 'api/client-summary', provider: 'moonshot', model: 'kimi-k3', status: 'error', error: '401 invalid x-api-key', meta: { ai_hold_id: probe.hold_id } });
  f = await one(`select * from app_ai_features where key = 'client_summary'`);
  assert.equal(f.state, 'paused'); assert.ok(new Date(f.retry_at) > new Date());
  assert.equal((await notices('ai_paused:client_summary')).length, 1, 'a failed try sends no second alert');
  await q(`update app_ai_features set retry_at = now() - interval '1 second' where key = 'client_summary'`);
  const second = await server('app_ai_reserve', 'client_summary', 'api/client-summary', null, null, {});
  await record({ callSite: 'api/client-summary', provider: 'moonshot', model: 'kimi-k3', input: 1000, meta: { ai_hold_id: second.hold_id } });
  f = await one(`select * from app_ai_features where key = 'client_summary'`);
  assert.equal(f.state, 'on'); assert.equal(f.failures, 0);
  assert.equal((await q(`select * from notifications where dedupe_key like 'ai_paused:client_summary%' and read_at is null`)).length, 0, 'the notice closes itself');
  assert.equal((await companyAlerts()).length, 0);
  await resetMonth();
});

await check('repeated failures pause after the limit; quota and per-day limits pause at once', async () => {
  for (let i = 0; i < 4; i += 1) await record({ callSite: 'worker/runEnrichmentJob', model: 'claude-haiku-4-5', status: 'error', error: '529 overloaded' });
  assert.equal((await one(`select state from app_ai_features where key = 'file_tagging'`)).state, 'on');
  await record({ callSite: 'worker/runEnrichmentJob', model: 'claude-haiku-4-5', status: 'error', error: '529 overloaded' });
  const f = await one(`select * from app_ai_features where key = 'file_tagging'`);
  assert.equal(f.state, 'paused'); assert.equal(f.paused_reason, 'failures');
  const failureNotice = (await notices('ai_paused:file_tagging'))[0];
  assert.match(failureNotice.body_ar, /30 دقيقة/); assert.doesNotMatch(failureNotice.body_ar, /٣٠/);
  await record({ callSite: 'worker/runChatOutcomeJob', provider: 'deepseek', model: 'deepseek-v4-pro', status: 'error', error: 'HTTP 402 Insufficient Balance' });
  assert.equal((await one(`select paused_reason from app_ai_features where key = 'conversation_reading'`)).paused_reason, 'quota');
  assert.deepEqual(
    await q(`select app_private.ai_error_kind(e) as k from unnest(array['429 Too many requests', '429 quota exceeded for requests per day', 'Request timed out after 401 ms', 'HTTP 403 Forbidden', 'Your credit balance is too low', 'HTTP 400: You have reached your specified API usage limits. You will regain access on 2026-12-01']) e`).then((r) => r.map((x) => x.k)),
    ['other', 'quota', 'other', 'rejected_key', 'quota', 'quota'], 'the workspace spend limit is a provider limit, not a failure to resume');
  await resetMonth();
});

await check('one Anthropic spend-cap error pauses its feature set once; other providers and ordinary 429 keep their behavior', async () => {
  // NOT VERIFIED against docs: the exact ordinary rate-limit body is not documented.
  const ordinary = 'HTTP 429 {"type":"error","error":{"type":"rate_limit_error","message":"Too many requests"}} retry-after: 2';
  await record({ callSite: 'worker/runEnrichmentJob', model: 'claude-haiku-5-5', status: 'error', error: ordinary });
  assert.equal(await scalar(`select count(*)::int from app_ai_features where state = 'paused'`), 0);
  assert.equal(await scalar(`select failures from app_ai_features where key = 'file_tagging'`), 1);
  await resetMonth();

  const spendCapBody = JSON.stringify({
    type: 'error',
    error: {
      type: 'rate_limit_error',
      message: "You have reached your API usage limits: your organization has crossed its monthly API usage threshold, set based on your organization's API tier. You will regain access on 2026-09-01 at 00:00 UTC.",
      details: { error_code: 'enforced_spend_limit_reached' },
    },
    request_id: 'req_018EeWyXxfu5pfWkrYcMdjWG',
  });
  const spendCap = `HTTP 429 ${spendCapBody}`;
  const roleLaneText = `provider:anthropic RateLimitError: rate_limit_error ${spendCapBody}`;
  // NOT VERIFIED against docs: only the status, error type and message prefixes are documented for these 400s.
  const organizationLimit = 'HTTP 400 {"type":"error","error":{"type":"invalid_request_error","message":"You have reached your specified API usage limits. You will regain access next month."}}';
  const workspaceLimit = 'HTTP 400 {"type":"error","error":{"type":"invalid_request_error","message":"You have reached your specified workspace API usage limits. You will regain access next month."}}';
  assert.deepEqual(await q(`select app_private.ai_is_spend_cap(e) as cap from unnest(array[$1::text, $2::text, $3::text, $4::text, $5::text]) e`, [spendCap, roleLaneText, organizationLimit, workspaceLimit, ordinary]).then((r) => r.map((x) => x.cap)),
    [true, true, true, true, false]);
  await record({ callSite: 'api/client-summary', provider: 'moonshot', model: 'kimi-k3', status: 'error', error: spendCap });
  assert.equal(await scalar(`select count(*)::int from app_ai_features where state = 'paused'`), 0, 'another provider cannot trip the Anthropic cap');
  await resetMonth();

  const anthropicFeatures = ['whatsapp_assistant', 'studio_writer', 'file_tagging', 'conversation_reading',
    'document_reader', 'project_details', 'marketing_research', 'image_design', 'other'];
  for (const feature of ['image_design', 'translation', 'client_summary']) {
    await q(`select app_private.ai_tell($1, 'Paused', 'متوقفة', 'Paused', 'متوقفة')`, [`ai_paused:${feature}:cap-regression`]);
  }
  await record({ callSite: 'role:script_writer', area: 'marketing', status: 'error', error: roleLaneText });
  const paused = await q(`select * from app_ai_features where state = 'paused'`);
  assert.equal(paused.length, anthropicFeatures.length);
  assert.ok(paused.every((f) => anthropicFeatures.includes(f.key) && f.paused_reason === 'quota'));
  assert.ok(paused.every((f) => !['client_summary', 'translation'].includes(f.key)));
  assert.equal(await scalar(`select count(*)::int from app_ai_features
    where retry_at = ((date_trunc('month', now() at time zone 'UTC') + interval '1 month') at time zone 'UTC')`), anthropicFeatures.length);
  assert.equal((await notices('ai_spend_cap:')).length, 1, 'one company notice per cap event');
  assert.equal(await scalar(`select count(*)::int from notifications where kind = 'ai_billing'
    and dedupe_key like 'ai_paused:image_design:%' and read_at is null`), 0, 'a paused feature’s old notice closes');
  assert.ok(await scalar(`select count(*)::int from notifications where kind = 'ai_billing'
    and dedupe_key like 'ai_paused:image_design:%' and read_at is not null`) > 0);
  for (const feature of ['translation', 'client_summary']) {
    assert.equal(await scalar(`select count(*)::int from notifications where kind = 'ai_billing'
      and dedupe_key like 'ai_paused:' || $1 || ':%' and read_at is null`, [feature]),
    await scalar(`select count(*)::int from notifications where kind = 'ai_billing'
      and dedupe_key like 'ai_paused:' || $1 || ':%'`, [feature]), `${feature} keeps its unrelated pause notice unread`);
  }
  assert.match((await notices('ai_spend_cap:'))[0].body_en, /Contact Wassel.*Riyadh time/i);
  assert.doesNotMatch((await notices('ai_spend_cap:'))[0].body_en, /00:00 UTC/);
  assert.match((await notices('ai_spend_cap:'))[0].body_ar, /تواصل مع وصل.*بتوقيت الرياض/);
  const usage = await call(PEOPLE.owner, 'app_ai_usage', null);
  assert.equal(usage.features.filter((f) => f.paused_kind === 'spend_cap').length, anthropicFeatures.length);
  const fleet = await server('app_ai_fleet_position');
  assert.equal(fleet.paused.length, anthropicFeatures.length);
  assert.ok(fleet.paused.every((f) => f.reason === 'quota' && f.detail.includes('enforced_spend_limit_reached')));
  assert.equal((await server('app_ai_reserve', 'studio_writer', 'role:writer_card', null, null, {})).reason, 'feature_paused');
  await record({ callSite: 'worker/runEnrichmentJob', model: 'claude-haiku-5-5', status: 'error', error: spendCap });
  assert.equal((await notices('ai_spend_cap:')).length, 1, 'a repeated cap error raises no second company notice');
  await resetMonth();

  for (const error of [organizationLimit, workspaceLimit]) {
    await record({ callSite: 'worker/runEnrichmentJob', model: 'claude-haiku-5-5', status: 'error', error });
    assert.equal(await scalar(`select count(*)::int from app_ai_features where state = 'paused' and paused_reason = 'quota'`), anthropicFeatures.length);
    await resetMonth();
  }
});

await check('manual pauses survive the cap and its probe; Wassel can resume only capped features', async () => {
  const spendCap = 'HTTP 429 {"type":"error","error":{"type":"rate_limit_error","details":{"error_code":"enforced_spend_limit_reached"}}}';
  await call(PEOPLE.owner, 'app_ai_feature_set', 'image_design', false);
  await q(`select app_private.ai_tell('ai_paused:image_design:manual-cap', 'Paused', 'متوقفة', 'Paused', 'متوقفة')`);
  await record({ status: 'error', error: spendCap });
  await record({ callSite: 'role:designer_read', area: 'marketing', input: 1000, meta: { feature: 'image_design' } });
  let manual = await one(`select * from app_ai_features where key = 'image_design'`);
  assert.equal(manual.state, 'paused'); assert.equal(manual.paused_reason, 'manual'); assert.equal(manual.retry_at, null);
  assert.equal(await scalar(`select count(*)::int from notifications where kind = 'ai_billing'
    and dedupe_key like 'ai_paused:image_design:%' and read_at is not null`), 0, 'a skipped manual feature keeps its notice');
  assert.match(await refusal(PEOPLE.owner, 'app_ai_spend_cap_resume') ?? '', /permission denied|Only Wassel/);
  assert.equal(await server('app_ai_spend_cap_resume'), 8, 'the manual pause is not scheduled for a probe');
  manual = await one(`select * from app_ai_features where key = 'image_design'`);
  assert.equal(manual.paused_reason, 'manual'); assert.equal(manual.retry_at, null);
  const capped = await one(`select retry_at from app_ai_features where key = 'studio_writer'`);
  assert.ok(Math.abs(new Date(capped.retry_at).getTime() - Date.now()) < 10_000);
  await resetMonth();
});

await check('an admin resumes or pauses a feature; the hourly cap refuses with one alert per hour', async () => {
  await call(PEOPLE.owner, 'app_ai_feature_set', 'translation', false);
  assert.equal((await server('app_ai_reserve', 'translation', 'x', null, null, {})).reason, 'feature_paused');
  await q(`update app_ai_features set retry_at = now() - interval '1 hour' where key = 'translation'`);
  assert.equal((await server('app_ai_reserve', 'translation', 'x', null, null, {})).reason, 'feature_paused', 'a feature paused by hand is never tried');
  await call(PEOPLE.owner, 'app_ai_feature_set', 'translation', true);
  assert.match(await refusal(PEOPLE.other, 'app_ai_feature_set', 'translation', false) ?? '', /Permission required/);
  await q(`update app_ai_features set hourly_cap = 2 where key = 'translation'`);
  assert.equal((await server('app_ai_reserve', 'translation', 'x', null, null, {})).ok, true);
  assert.equal((await server('app_ai_reserve', 'translation', 'x', null, null, {})).ok, true);
  assert.equal((await server('app_ai_reserve', 'translation', 'x', null, null, {})).reason, 'hourly_cap');
  assert.equal((await server('app_ai_reserve', 'translation', 'x', null, null, {})).reason, 'hourly_cap');
  assert.equal((await notices('ai_hourly:translation')).length, 1);
  await resetMonth();
});

// ---------------------------------------------------------------- what people see
await check('the usage page shows features, people and days, never suppliers, models or cost', async () => {
  await record({ input: 100_000, user: PEOPLE.agent });
  await record({ callSite: 'api/client-summary', provider: 'moonshot', model: 'kimi-k3', input: 10_000, user: PEOPLE.manager });
  const u = await call(PEOPLE.owner, 'app_ai_usage', null);
  assert.deepEqual(u.features.filter((f) => f.calls > 0).map((f) => f.key).sort(), ['client_summary', 'whatsapp_assistant']);
  assert.equal(u.features.length, await scalar(`select count(*)::int from app_ai_features`), 'an admin sees every feature, to pause one before it runs');
  assert.ok(u.features.every((f) => f.blocked === null && f.waiting === 0));
  assert.equal(u.budget_state, 'open'); assert.equal(typeof u.push_on, 'boolean');
  assert.equal(u.people.length, 2); assert.equal(u.days.length, 1); near(u.allowance_sar, 300);
  const alertable = u.settings.people.map((p) => p.id);
  assert.ok(alertable.includes(PEOPLE.owner) && !alertable.includes(PEOPLE.other), 'alerts go only to people who can open AI use');
  const text = JSON.stringify(u);
  for (const word of ['anthropic', 'moonshot', 'claude', 'kimi', 'cost_usd', 'margin', 'usd']) assert.ok(!text.includes(word), `the page names ${word}`);
  const actions = await call(PEOPLE.owner, 'app_ai_usage_actions', null, null, null, null, null, 1);
  assert.equal(actions.length, 1);
  const next = await call(PEOPLE.owner, 'app_ai_usage_actions', null, null, null, actions[0].at, actions[0].id, 5);
  assert.equal(next.length, 1); assert.notEqual(next[0].id, actions[0].id);
  assert.ok(!JSON.stringify(actions).includes('claude'));
  assert.match(await refusal(PEOPLE.other, 'app_ai_usage', null) ?? '', /Permission required/);
  assert.match(await refusal(PEOPLE.other, 'app_ai_usage_actions', null, null, null, null, null, 5) ?? '', /Permission required/);
  // Settings only for those who may change them.
  assert.ok(u.settings && u.can_manage);
});

await check('a big job\'s estimate comes from history, or from its per-call limit before there is any', async () => {
  const fresh = await call(PEOPLE.agent, 'app_ai_estimate', 'document_reader', 20);
  assert.equal(fresh.basis, 'limit'); near(fresh.estimate_sar, 20 * 0.30 * 3.75 * 1.3, 0.01); assert.equal(fresh.remaining_sar, null);
  for (let i = 0; i < 5; i += 1) await record({ callSite: 'x', meta: { feature: 'document_reader' }, input: 50_000 });
  const seen = await call(PEOPLE.owner, 'app_ai_estimate', 'document_reader', 10);
  assert.equal(seen.basis, 'history'); near(seen.per_unit_sar, 50_000 / 1e6 * 4 * 3.75 * 1.3, 0.001); assert.ok(seen.remaining_sar !== null);
  await resetMonth();
});

await check('notices: each person reads and closes their own', async () => {
  await record({ input: 8_000_000 });
  const mine = await call(PEOPLE.owner, 'app_ai_notices');
  assert.equal(mine.length, 1);
  assert.equal((await call(PEOPLE.agent, 'app_ai_notices')).length, 0);
  await call(PEOPLE.agent, 'app_ai_notice_read', mine[0].id);
  assert.equal((await call(PEOPLE.owner, 'app_ai_notices')).length, 1, 'someone else cannot close it');
  await call(PEOPLE.owner, 'app_ai_notice_read', mine[0].id);
  assert.equal((await call(PEOPLE.owner, 'app_ai_notices')).length, 0);
  // A past month's ceiling notice no longer holds, even unread.
  await q(`insert into notifications(user_id, workspace, kind, title_ar, title_en, dedupe_key) values ($1, 'system', 'ai_billing', 'قديم', 'old ceiling', $2)`,
    [PEOPLE.owner, `ai_budget:${lastMonth}:300:100:${PEOPLE.owner}`]);
  assert.equal((await call(PEOPLE.owner, 'app_ai_notices')).length, 0);
  await resetMonth();
});

// ---------------------------------------------------------------- top-ups, month close, invoices

await check('a fleet bill difference is recorded separately before the unchanged two-argument close', async () => {
  const evidence = { reason: 'synthetic worker use outside the ledgers', ledger_usd: 100, bill_usd: 110, difference_usd: 10, tolerance_usd: 2.2, created_by: 'synthetic-fleet-operator' };
  assert.equal(await scalar(`select to_regprocedure('public.app_ai_month_close(date,boolean,jsonb)') is null`), true, 'no wallet close overload');
  assert.equal(await scalar(`select to_regprocedure('public.app_ai_month_close(date,boolean)') is not null`), true, 'the existing close stays installed');
  assert.match(await serverRefusal('app_ai_bill_difference_accept', lastMonth, ' ', evidence) ?? '', /nonblank reason/);
  assert.match(await serverRefusal('app_ai_bill_difference_accept', lastMonth.slice(0, -2) + '02', evidence.reason, evidence) ?? '', /first day/);
  assert.match(await serverRefusal('app_ai_bill_difference_accept', lastMonth, evidence.reason, { ...evidence, bill_usd: null }) ?? '', /nonnegative/);
  assert.match(await refusal(PEOPLE.owner, 'app_ai_bill_difference_accept', lastMonth, evidence.reason, evidence) ?? '', /permission denied|Only Wassel/);
  await as(PEOPLE.owner);
  assert.match(await db.query('select * from public.app_ai_bill_difference_overrides').then(() => '').catch((error) => error.message), /permission denied/);
  await reset();
  assert.equal(await scalar(`select relrowsecurity from pg_class where oid = 'public.app_ai_bill_difference_overrides'::regclass`), true);
  const accepted = await server('app_ai_bill_difference_accept', lastMonth, evidence.reason, evidence);
  assert.equal(accepted.month, lastMonth);
  assert.equal(accepted.reason, evidence.reason);
  assert.equal(accepted.created_by, 'synthetic-fleet-operator');
  assert.equal(Number(accepted.difference_usd ?? accepted.detail.difference_usd), 10);
  assert.ok(accepted.created_at);
  await server('app_ai_bill_difference_accept', lastMonth, evidence.reason, evidence);
  assert.equal(await scalar('select count(*)::int from public.app_ai_bill_difference_overrides'), 1, 'a retry replaces the same month');
  const fig = await server('app_ai_month_close', lastMonth, true);
  assert.equal(fig.bill_difference, undefined, 'the wallet close does not absorb fleet evidence');
  const frozen = await one(`select summary from app_ai_months where month = $1`, [lastMonth]);
  assert.equal(frozen.summary.bill_difference, undefined);
  assert.equal((await one('select bill_usd, ledger_usd, detail from public.app_ai_bill_difference_overrides')).detail.reason, evidence.reason);
  await resetMonth();
});

await check('a card top-up raises the ceiling at once; the amount must match to the halala', async () => {
  const before = (await call(PEOPLE.owner, 'app_ai_usage', null)).ceiling_sar;
  assert.match(await serverRefusal('app_ai_payment_start', 'topup', 10, null, PEOPLE.owner) ?? '', /A top-up is/);
  const pay = await server('app_ai_payment_start', 'topup', 100, null, PEOPLE.owner);
  assert.equal(Number(pay.total_sar), 115); assert.equal(Number(pay.amount_halalas), 11500);
  await server('app_ai_payment_link', pay.id, 'moyasar-inv-1', 'https://checkout.example/x');
  assert.equal((await server('app_ai_payment_lookup', 'moyasar-inv-1')).id, pay.id);
  assert.match(await serverRefusal('app_ai_payment_paid', pay.id, 'pay-1', 11400) ?? '', /amount_mismatch/);
  assert.equal((await server('app_ai_payment_paid', pay.id, 'pay-1', 11500)).already, false);
  assert.equal((await server('app_ai_payment_paid', pay.id, 'pay-1', 11500)).already, true);
  const after = await call(PEOPLE.owner, 'app_ai_usage', null);
  near(after.ceiling_sar, Number(before) + 100); near(after.prepaid_sar, 100);
  assert.equal((await notices('ai_topup:' + pay.id)).length, 1);
  assert.equal((await call(PEOPLE.owner, 'app_ai_payment_status', pay.id)).status, 'paid');
  assert.match(await refusal(PEOPLE.owner, 'app_ai_payment_paid', pay.id, 'pay-1', 11500) ?? '', /permission denied|Only the server/);
  await resetMonth();
});

await check('closing a month bills use beyond the allowance from prepaid credit first, then by invoice with VAT', async () => {
  const pay = await server('app_ai_payment_start', 'topup', 100, null, PEOPLE.owner);
  await server('app_ai_payment_paid', pay.id, 'pay-2', 11500);
  // The admins approved a ceiling of SAR 600 before the month's use.
  await q(`update app_ai_billing_settings set ceiling_sar = 600, invoice_prefix = 'WD-TEST', issuer = '{"name_en":"Wassel","vat_number":"300000000000003","address":"Riyadh","iban":"TEST-IBAN"}', buyer = '{"name_en":"Test Developer"}'`);
  // $92.3077 x 3.75 x 1.3 = SAR 450: 150 beyond the allowance, 100 from credit, 50 invoiced.
  await q(`insert into ai_usage(area, call_site, provider, model, cost_usd, cost_known, created_at) values ('sales','api/_lib/appAgent','anthropic','claude-opus-5-5', 92.307692, true, $1)`, [inLastMonth]);
  assert.match(await refusal(PEOPLE.owner, 'app_ai_month_close', lastMonth, true) ?? '', /permission denied|Only Wassel/);
  assert.match(await serverRefusal('app_ai_month_close', month, true) ?? '', /not over/);
  const fig = await server('app_ai_month_close', lastMonth, true);
  near(fig.used_sar, 450, 0.01); near(fig.over_sar, 150, 0.01); near(fig.prepaid_sar, 100, 0.01); near(fig.extra_sar, 50, 0.01);
  near(fig.vat_sar, 7.5, 0.01); near(fig.total_sar, 57.5, 0.01);
  const inv = await one(`select * from app_ai_invoices where month = $1`, [lastMonth]);
  assert.equal(inv.number, 'WD-TEST-' + lastMonth.slice(0, 7).replace('-', ''));
  near(inv.total_sar, 57.5, 0.01); assert.equal(inv.connector_status, 'not_connected');
  assert.equal(Number(await scalar(`select sum(amount_sar) from app_ai_credit`)), 0, 'the credit is used up');
  const due = await notices('ai_invoice:' + inv.number + ':');
  assert.equal(due.length, 1);
  assert.match(due[0].title_en, /SAR 57\.50 due/, 'the amount to the halala');
  assert.equal(due[0].url, '/settings/ai-usage/invoice/' + inv.id, 'the notice opens the invoice');
  assert.match(due[0].body_en, /due on \d{1,2} \w+ \d{4}\./, 'and says when it is due');
  // The month list says how the month was paid: from credit, and by this invoice.
  const listed = (await call(PEOPLE.owner, 'app_ai_usage', null)).months.find((x) => x.month === lastMonth);
  near(listed.from_credit_sar, 100, 0.01); near(listed.extra_sar, 50, 0.01); assert.equal(listed.invoice.number, inv.number);
  // Idempotent, and a closed month is never rewritten.
  assert.equal((await server('app_ai_month_close', lastMonth, true)).already_closed, true);
  const late = await q(`insert into ai_usage(area, call_site, provider, model, cost_usd, cost_known, created_at) values ('sales','x','anthropic','claude-opus-5-5', 1, true, $1) returning bill_month::text`, [inLastMonth]);
  assert.equal(late[0].bill_month, month, 'a late call counts in the open month');
  // What the client sees of it.
  const doc = await call(PEOPLE.owner, 'app_ai_invoice', inv.id);
  assert.equal(doc.number, inv.number); assert.ok(!JSON.stringify(doc.statement).includes('cost_usd')); assert.ok(!JSON.stringify(doc.statement).includes('by_supplier'));
  const exported = await server('app_ai_invoice_export', inv.id);
  assert.equal(exported.schema, 'wassel.ai_invoice.v1'); near(exported.gross_total, 57.5, 0.01);
  await server('app_ai_invoice_connector_set', inv.id, 'file', 'pending', 'ref-1', null, null);
  assert.deepEqual((await server('app_ai_fleet_position')).missing_tax_invoices.map((x) => [x.number, x.status, x.connector_status]),
    [[inv.number, 'issued', 'pending']], 'a file export still waits for its tax invoice');
  // Paying the invoice by card.
  const invPay = await server('app_ai_payment_start', 'invoice', null, inv.id, PEOPLE.owner);
  near(invPay.total_sar, 57.5, 0.01);
  await server('app_ai_payment_paid', invPay.id, 'pay-3', Number(invPay.amount_halalas));
  const paid = await one(`select * from app_ai_invoices where id = $1`, [inv.id]);
  assert.equal(paid.status, 'paid'); assert.equal(paid.paid_method, 'card');
  assert.deepEqual((await server('app_ai_fleet_position')).missing_tax_invoices.map((x) => [x.number, x.status]), [[inv.number, 'paid']],
    'paying does not clear the tax-invoice reminder');
  await server('app_ai_invoice_connector_set', inv.id, 'manual', 'sent', 'tax-1', 'https://invoices.example.test/tax-1', null);
  await server('app_ai_invoice_connector_set', inv.id, 'file', 'pending', '.fleet/invoices/retry.json', null, null);
  const linkedAfterRetry = await one(`select connector, connector_status, connector_ref, connector_url from app_ai_invoices where id = $1`, [inv.id]);
  assert.equal(linkedAfterRetry.connector, 'manual'); assert.equal(linkedAfterRetry.connector_status, 'sent');
  assert.equal(linkedAfterRetry.connector_ref, 'tax-1'); assert.equal(linkedAfterRetry.connector_url, 'https://invoices.example.test/tax-1', 'an export retry cannot erase tax-invoice evidence');
  assert.deepEqual((await server('app_ai_fleet_position')).missing_tax_invoices, [], 'linking the tax invoice clears it');
  assert.ok((await notices('ai_invoice:' + inv.number + ':')).every((n) => n.read_at), 'a paid invoice\'s "due" notice closes');
  assert.match(await serverRefusal('app_ai_payment_start', 'invoice', null, inv.id, PEOPLE.owner) ?? '', /not open/);
  assert.match(await serverRefusal('app_ai_invoice_void', inv.id, 'wrong') ?? '', /unpaid/, 'a paid invoice is never voided');
  await resetMonth();
});

await check('an invoice issued in error is voided and the month invoiced again', async () => {
  await q(`update app_ai_billing_settings set ceiling_sar = 600, invoice_prefix = 'WD-TEST', issuer = '{"name_en":"Wassel","vat_number":"300000000000003","address":"Riyadh","iban":"TEST-IBAN"}', buyer = '{"name_en":"Test Developer"}'`);
  await q(`insert into ai_usage(area, call_site, provider, model, cost_usd, cost_known, created_at) values ('sales','x','anthropic','claude-opus-5-5', 70, true, $1)`, [inLastMonth]);
  const fig = await server('app_ai_month_close', lastMonth, true);
  assert.match(await serverRefusal('app_ai_invoice_reissue', lastMonth) ?? '', /void it first/);
  assert.match(await serverRefusal('app_ai_invoice_void', fig.invoice_id, ' ') ?? '', /Say why/);
  await server('app_ai_invoice_void', fig.invoice_id, 'buyer name was wrong');
  assert.deepEqual((await server('app_ai_fleet_position')).uninvoiced_months.map((x) => x.month), [lastMonth], 'Wassel sees a month left without an invoice');
  assert.match((await notices('ai_invoice_void:' + fig.invoice_id))[0].title_en, / for \w+ \d{4} is cancelled/, 'the void names its month');
  const re = await server('app_ai_invoice_reissue', lastMonth);
  assert.equal(re.invoice_number, fig.invoice_number + '-R1');
  assert.ok((await notices('ai_invoice:' + fig.invoice_number + ':')).every((n) => n.read_at), 'the voided invoice is no longer shown as due');
  assert.equal((await notices('ai_invoice_void:' + fig.invoice_id)).length, 1, 'the admins hear it was cancelled');
  assert.equal((await notices('ai_invoice:' + re.invoice_number + ':')).filter((n) => !n.read_at).length, 1, 'its replacement is due');
  const rows = await q(`select number, status from app_ai_invoices where month = $1 order by issued_at, number`, [lastMonth]);
  assert.deepEqual(rows.map((r) => r.status).sort(), ['issued', 'void']);
  assert.equal((await call(PEOPLE.owner, 'app_ai_usage', lastMonth)).invoice.number, re.invoice_number, 'the page shows the live invoice');
  await resetMonth();
});

await check('a linked tax invoice requires a recorded credit note before its invoice is voided', async () => {
  await q(`update app_ai_billing_settings set ceiling_sar = 600, invoice_prefix = 'WD-TEST', issuer = '{"name_en":"Wassel","vat_number":"300000000000003","address":"Riyadh","iban":"TEST-IBAN"}', buyer = '{"name_en":"Test Developer"}'`);
  await q(`insert into ai_usage(area, call_site, provider, model, cost_usd, cost_known, created_at) values ('sales','x','anthropic','claude-opus-5-5', 70, true, $1)`, [inLastMonth]);
  const fig = await server('app_ai_month_close', lastMonth, true);
  await server('app_ai_invoice_connector_set', fig.invoice_id, 'manual', 'sent', 'TAX-1', 'https://invoices.example.test/tax-1', null);
  assert.match(await serverRefusal('app_ai_invoice_void', fig.invoice_id, 'correcting the buyer') ?? '', /credit-note reference/);
  assert.equal((await one(`select status from app_ai_invoices where id = $1`, [fig.invoice_id])).status, 'issued');
  assert.match(await serverRefusal('app_ai_invoice_credit_note_set', fig.invoice_id, ' ', null) ?? '', /credit-note reference/);
  assert.match(await serverRefusal('app_ai_invoice_credit_note_set', fig.invoice_id, 'CN-1', 'http://invoices.example.test/cn-1') ?? '', /https/);
  assert.match(await refusal(PEOPLE.owner, 'app_ai_invoice_credit_note_set', fig.invoice_id, 'CN-1', null) ?? '', /permission denied|Only Wassel/);
  await server('app_ai_invoice_credit_note_set', fig.invoice_id, 'CN-1', 'https://invoices.example.test/cn-1');
  const beforeVoid = await call(PEOPLE.owner, 'app_ai_invoice', fig.invoice_id);
  assert.equal(beforeVoid.credit_note_ref, 'CN-1'); assert.equal(beforeVoid.credit_note_url, 'https://invoices.example.test/cn-1'); assert.ok(beforeVoid.credit_note_at);
  await server('app_ai_invoice_void', fig.invoice_id, 'correcting the buyer');
  assert.deepEqual((await server('app_ai_fleet_position')).void_without_credit_note, []);
  await q(`update app_ai_invoices set credit_note_ref = null where id = $1`, [fig.invoice_id]);
  assert.deepEqual((await server('app_ai_fleet_position')).void_without_credit_note.map((x) => x.number), [fig.invoice_number], 'a legacy void without its credit note stays visible');
  assert.match(await serverRefusal('app_ai_invoice_reissue', lastMonth) ?? '', /credit-note reference/, 'a legacy linked invoice cannot be reissued before its credit note either');
  await resetMonth();
});

await check('a month within its allowance closes with a statement and no invoice; months close in order', async () => {
  const twoBack = await scalar(`select ($1::date - interval '1 month')::date::text`, [lastMonth]);
  await q(`insert into ai_usage(area, call_site, provider, model, cost_usd, cost_known, created_at) values ('sales','x','anthropic','claude-opus-5-5', 1, true, app_private.ai_month_start($1::date) + interval '1 day')`, [twoBack]);
  await q(`insert into ai_usage(area, call_site, provider, model, cost_usd, cost_known, created_at) values ('sales','x','anthropic','claude-opus-5-5', 1, true, $1)`, [inLastMonth]);
  assert.match(await serverRefusal('app_ai_month_close', lastMonth, true) ?? '', /earlier months first/);
  const fig = await server('app_ai_month_close', twoBack, true);
  near(fig.extra_sar, 0); assert.equal(await scalar(`select count(*)::int from app_ai_invoices`), 0);
  assert.ok((await one(`select closed_at from app_ai_months where month = $1`, [twoBack])).closed_at);
  await resetMonth();
});

await check('Wassel tunes plans, settings and features through the fleet only', async () => {
  await resetMonth();
  const emailWhitespaceCodePoints = [9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279];
  assert.match(await refusal(PEOPLE.owner, 'app_ai_billing_configure', { margin_pct: 0 }) ?? '', /permission denied|Only Wassel/);
  assert.match(await serverRefusal('app_ai_billing_configure', { nonsense: 1 }) ?? '', /Unknown AI billing setting/);
  assert.match(await serverRefusal('app_ai_billing_configure', { buyer: { legal_name: 'X' } }) ?? '', /unknown field legal_name; buyer: a name is needed/, 'details that would print blank are refused');
  assert.match(await serverRefusal('app_ai_billing_configure', { issuer: { name_en: 'Wassel' } }) ?? '', /vat_number is needed; issuer: address is needed; issuer: iban is needed/);
  assert.match(await serverRefusal('app_ai_billing_configure', { buyer: { name: 5 } }) ?? '', /buyer: not text: name; buyer: a name is needed/, 'a number or an object would print wrong');
  for (const contact of [null, JSON.stringify('bad'), [], { email: 5 }, { name: 'Wassel' }]) {
    assert.match(await serverRefusal('app_ai_billing_configure', { support_contact: contact }) ?? '', /support_contact is/,
      'the support contact is only an object of email and phone text');
  }
  await server('app_ai_billing_configure', { support_contact: { email: ' support+ai@localhost ', phone: '+966 11 000 0000' } });
  assert.deepEqual((await one(`select support_contact from app_ai_billing_settings`)).support_contact,
    { email: 'support+ai@localhost', phone: '+966 11 000 0000' }, 'a basic plus-address on a local domain is stored canonically');
  const beforeContactRefusals = await one(`select support_contact, version from app_ai_billing_settings`);
  assert.match(await serverRefusal('app_ai_billing_configure', { support_contact: { email: 'not-an-email' } }) ?? '', /needs @/);
  for (const email of ['@', '@example.test', 'local@', 'local@@example.test', 'local@example@test', 'local part@example.test', 'local@example test']) {
    assert.match(await serverRefusal('app_ai_billing_configure', { support_contact: { email } }) ?? '', /needs @.*local-part@domain/);
  }
  for (const codePoint of emailWhitespaceCodePoints) {
    const whitespace = String.fromCodePoint(codePoint);
    for (const email of [`local${whitespace}part@example.test`, `local@example${whitespace}test`]) {
      assert.match(await serverRefusal('app_ai_billing_configure', { support_contact: { email } }) ?? '', /needs @.*local-part@domain/,
        `embedded ECMAScript whitespace U+${codePoint.toString(16).toUpperCase()} is refused`);
    }
  }
  assert.match(await serverRefusal('app_ai_billing_configure', { support_contact: { phone: 'not-a-phone' } }) ?? '', /needs a digit/);
  assert.deepEqual(await one(`select support_contact, version from app_ai_billing_settings`), beforeContactRefusals,
    'every refused contact leaves the previous valid contact and settings version unchanged');
  for (const codePoint of emailWhitespaceCodePoints) {
    const whitespace = String.fromCodePoint(codePoint);
    const configured = await server('app_ai_billing_configure', { support_contact: { email: `${whitespace}support+ai@localhost${whitespace}` } });
    assert.deepEqual(configured.support_contact, { email: 'support+ai@localhost', phone: '+966 11 000 0000' },
      `surrounding ECMAScript whitespace U+${codePoint.toString(16).toUpperCase()} is trimmed and stored canonically`);
  }
  await server('app_ai_billing_configure', { support_contact: { email: '', phone: '' } });
  await q(`update app_ai_billing_settings set support_contact = '{"email":5,"phone":{"number":123}}'::jsonb`);
  assert.equal((await server('app_ai_fleet_position')).support_set, false, 'a stored non-text contact is neither configured nor printed');
  await record({ callSite: 'api/client-summary', provider: 'moonshot', model: 'kimi-k3', status: 'error', error: '401 invalid x-api-key' });
  const malformedNotice = (await notices('ai_paused:client_summary'))[0];
  assert.ok(malformedNotice && !malformedNotice.body_en.includes('5') && !malformedNotice.body_en.includes('[object Object]'));
  await db.exec(`DELETE FROM notifications WHERE kind = 'ai_billing'; DELETE FROM ai_usage; DELETE FROM app_ai_holds; DELETE FROM app_ai_months;
    UPDATE app_ai_features SET state = 'on', paused_reason = NULL, paused_at = NULL, paused_detail = NULL, retry_at = NULL WHERE key = 'client_summary'`);
  await q(`update app_ai_billing_settings set support_contact = '{"email":"@"}'::jsonb`);
  assert.equal((await server('app_ai_fleet_position')).support_set, false, 'a malformed legacy email alone is not a support contact');
  await q(`update app_ai_billing_settings set support_contact = '{"email":"@","phone":"+966 11 000 0000"}'::jsonb`);
  assert.equal((await server('app_ai_fleet_position')).support_set, true, 'a valid phone still counts beside a malformed legacy email');
  await record({ callSite: 'api/client-summary', provider: 'moonshot', model: 'kimi-k3', status: 'error', error: '401 invalid x-api-key' });
  const legacyNotice = (await notices('ai_paused:client_summary'))[0];
  assert.ok(legacyNotice && !legacyNotice.body_en.includes('@'), 'the pause notice omits the malformed legacy email');
  assert.ok(legacyNotice.body_en.includes('+966 11 000 0000'), 'the pause notice keeps the valid phone');
  await db.exec(`DELETE FROM notifications WHERE kind = 'ai_billing'; DELETE FROM ai_usage; DELETE FROM app_ai_holds; DELETE FROM app_ai_months;
    UPDATE app_ai_features SET state = 'on', paused_reason = NULL, paused_at = NULL, paused_detail = NULL, retry_at = NULL WHERE key = 'client_summary'`);
  for (const codePoint of [160, 8239]) {
    const legacyEmail = `support${String.fromCodePoint(codePoint)}@example.test`;
    await q(`update app_ai_billing_settings set support_contact = jsonb_build_object('email', $1::text)`, [legacyEmail]);
    assert.equal((await server('app_ai_fleet_position')).support_set, false,
      `a legacy email containing U+${codePoint.toString(16).toUpperCase()} alone is not a support contact`);
    await record({ callSite: 'api/client-summary', provider: 'moonshot', model: 'kimi-k3', status: 'error', error: '401 invalid x-api-key' });
    const whitespaceNotice = (await notices('ai_paused:client_summary'))[0];
    assert.ok(whitespaceNotice && !whitespaceNotice.body_en.includes(legacyEmail) && !whitespaceNotice.body_en.includes('@'),
      'the pause notice omits a legacy email with embedded ECMAScript whitespace');
    await db.exec(`DELETE FROM notifications WHERE kind = 'ai_billing'; DELETE FROM ai_usage; DELETE FROM app_ai_holds; DELETE FROM app_ai_months;
      UPDATE app_ai_features SET state = 'on', paused_reason = NULL, paused_at = NULL, paused_detail = NULL, retry_at = NULL WHERE key = 'client_summary'`);
    await q(`update app_ai_billing_settings set support_contact = jsonb_build_object('email', $1::text, 'phone', $2::text)`, [legacyEmail, '+966 11 000 0000']);
    assert.equal((await server('app_ai_fleet_position')).support_set, true, 'a valid phone still counts beside a whitespace-malformed legacy email');
    await record({ callSite: 'api/client-summary', provider: 'moonshot', model: 'kimi-k3', status: 'error', error: '401 invalid x-api-key' });
    const phoneNotice = (await notices('ai_paused:client_summary'))[0];
    assert.ok(phoneNotice && !phoneNotice.body_en.includes(legacyEmail) && phoneNotice.body_en.includes('+966 11 000 0000'),
      'the pause notice omits the whitespace-malformed email and keeps the valid phone');
    await db.exec(`DELETE FROM notifications WHERE kind = 'ai_billing'; DELETE FROM ai_usage; DELETE FROM app_ai_holds; DELETE FROM app_ai_months;
      UPDATE app_ai_features SET state = 'on', paused_reason = NULL, paused_at = NULL, paused_detail = NULL, retry_at = NULL WHERE key = 'client_summary'`);
  }
  await q(`update app_ai_billing_settings set support_contact = '[]'::jsonb`);
  assert.equal((await server('app_ai_fleet_position')).support_set, false, 'a malformed stored contact is not set');
  await server('app_ai_billing_configure', { support_contact: { email: ' ', phone: null } });
  assert.deepEqual((await one(`select support_contact from app_ai_billing_settings`)).support_contact, {}, 'a malformed contact is repaired and blank values remove keys');
  assert.equal((await server('app_ai_fleet_position')).support_set, false);
  await q(`update app_ai_billing_settings set issuer = '{"name_en":"Wassel"}'`);
  assert.equal((await server('app_ai_fleet_position')).invoice_details.issuer, false, 'details that would not print do not count as set');
  await q(`update app_ai_billing_settings set issuer = '{}'`);
  await server('app_ai_plan_set', 'growth', 'باقة النمو', 'Growth plan', 1000, true, 20);
  await q(`update app_ai_billing_settings set ceiling_sar = 600`);
  const s = await server('app_ai_billing_configure', { plan_key: 'growth', margin_pct: 25 });
  const told = await planNotices('growth');
  assert.equal(told.length, 1, 'a new plan is told to the company');
  assert.match(told[0].body_en, /SAR 1,000 of AI a month is included. Your ceiling of SAR 600 is below it/);
  await server('app_ai_billing_configure', { provider_limit_usd: 74, support_contact: { email: 'support@example.test' } });
  const page = await call(PEOPLE.owner, 'app_ai_usage', null);
  // A month with no AI use yet takes the new margin (a month keeps what it opened with).
  near(page.provider_ceiling_sar, 74 * 3.75 * 1.25, 0.01); assert.equal(page.support.email, 'support@example.test');
  assert.ok(Array.isArray(page.admins) && page.admins.some((a) => a.name_en === 'owner'), 'viewers can see who manages AI use');
  assert.equal((await server('app_ai_fleet_position')).provider_limit_usd, 74);
  assert.equal(s.plan_key, 'growth');
  const u = await call(PEOPLE.owner, 'app_ai_usage', null);
  near(u.allowance_sar, 1000); assert.equal(u.plan.key, 'growth');
  await server('app_ai_billing_configure', { plan_key: 'base', margin_pct: 30 });
  const down = await planNotices('base');
  assert.match(down[0]?.body_en ?? '', /ceiling of SAR 600 stays, so up to SAR 300 beyond the allowance \(SAR 345 with VAT\) can be invoiced each month/,
    'a downgrade says how much the ceiling now lets be invoiced');
  await q(`update app_ai_billing_settings set ceiling_sar = 700`);
  await server('app_ai_billing_configure', { plan_key: 'growth' });
  const growthAgain = await planNotices('growth');
  assert.equal(growthAgain.length, 2, 'returning to a plan announces it again');
  assert.notEqual(growthAgain[0].dedupe_key, growthAgain[1].dedupe_key, 'the notice key carries the settings version');
  assert.equal(growthAgain.filter((n) => !n.read_at).length, 1, 'only the latest plan notice stays open');
  assert.equal((await server('app_ai_feature_configure', 'translation', 0.02, 900, 3)).hourly_cap, 900);
  const pos = await server('app_ai_fleet_position');
  assert.equal(pos.month, month); assert.ok(Array.isArray(pos.paused));
  await resetMonth();
});

await check('base to growth to base to growth at one ceiling leaves one current plan notice', async () => {
  await resetMonth();
  await server('app_ai_plan_set', 'growth', 'باقة النمو', 'Growth plan', 1000, true, 20);
  await q(`update app_ai_billing_settings set ceiling_sar = 600`);
  await server('app_ai_billing_configure', { plan_key: 'growth' });
  await server('app_ai_billing_configure', { plan_key: 'base' });
  const latest = await server('app_ai_billing_configure', { plan_key: 'growth' });
  const all = await q(`select * from notifications where kind = 'ai_billing' and dedupe_key like 'ai_plan:%' order by created_at, dedupe_key`);
  assert.equal(all.length, 3, 'every plan change is announced, including the repeated plan');
  assert.equal(all.filter((n) => !n.read_at).length, 1, 'previous unread plan notices close');
  const current = all.filter((n) => !n.read_at)[0];
  assert.match(current.title_en, /Growth plan/); assert.match(current.dedupe_key, new RegExp(`^ai_plan:${latest.version}:growth:`));
  assert.ok(all.filter((n) => n.read_at).every((n) => n.id !== current.id));
  await resetMonth();
});

await check('a recount rebuilds the month from its ledger rows', async () => {
  await record({ input: 100_000 });
  await q(`update app_ai_months set used_sar = 0, billable_calls = 0 where month = $1`, [month]);
  const m = await server('app_ai_month_recount', month);
  near(m.used_sar, 100_000 / 1e6 * 4 * 3.75 * 1.3); assert.equal(m.billable_calls, 1);
  await resetMonth();
});

// ---------------------------------------------------------------- queues wait for AI budget
const fillToCeiling = () => record({ input: 15_400_000 }); // SAR 300.30: past the 300 ceiling
await check('file reading takes no work while the budget is closed, marks it waiting, and resumes', async () => {
  await resetMonth();
  const fileId = uuid(901);
  await q(`insert into files(id, storage_path, kind, size_bytes) values ($1, 'a/b.pdf', 'document', 10)`, [fileId]);
  const jobId = (await one(`insert into file_enrichment_jobs(file_id) values ($1) returning id`, [fileId])).id;
  await fillToCeiling();
  assert.equal((await q(`select * from file_enrichment_claim_next('w1')`)).length, 0);
  assert.equal((await one(`select waiting_for from file_enrichment_jobs where id = $1`, [jobId])).waiting_for, 'budget_reached');
  assert.deepEqual((await call(PEOPLE.owner, 'app_ai_usage', null)).waiting, { file_tagging: 1 });
  const usage = await call(PEOPLE.owner, 'app_ai_usage', null);
  await q(`update file_enrichment_jobs set not_before = now() + interval '1 hour' where id = $1`, [jobId]);
  const manualFile = uuid(903);
  const finishedFile = uuid(905);
  await q(`insert into files(id, storage_path, kind, size_bytes) values ($1, 'manual.pdf', 'document', 10), ($2, 'finished.pdf', 'document', 10)`, [manualFile, finishedFile]);
  await q(`insert into file_enrichment_jobs(file_id, waiting_for, not_before) values ($1, 'feature_paused', now() + interval '1 hour')`, [manualFile]);
  await q(`insert into file_enrichment_jobs(file_id, status, waiting_for, not_before, finished_at) values ($1, 'done', 'budget_reached', now() + interval '1 hour', now())`, [finishedFile]);
  const finishedBefore = await one(`select waiting_for, not_before from file_enrichment_jobs where file_id = $1`, [finishedFile]);
  await call(PEOPLE.owner, 'app_ai_feature_set', 'translation', false);
  await call(PEOPLE.owner, 'app_ai_settings_save', 600, [50, 80, 100], [], usage.settings.version);
  const awakenedFile = await one(`select waiting_for, not_before from file_enrichment_jobs where id = $1`, [jobId]);
  assert.equal(awakenedFile.waiting_for, null, 'a budget wait wakes as soon as the ceiling rises');
  assert.equal(awakenedFile.not_before, null, 'its delayed schedule is cleared for an immediate claim');
  assert.equal((await one(`select waiting_for from file_enrichment_jobs where file_id = $1`, [manualFile])).waiting_for, 'feature_paused', 'another feature pause is preserved');
  assert.deepEqual(await one(`select waiting_for, not_before from file_enrichment_jobs where file_id = $1`, [finishedFile]), finishedBefore, 'a finished job is never woken or rescheduled');
  assert.equal((await one(`select state, paused_reason from app_ai_features where key = 'translation'`)).paused_reason, 'manual', 'a manual feature pause is preserved');
  const claimed = await q(`select * from file_enrichment_claim_next('w1')`);
  assert.equal(claimed.length, 1); assert.equal(claimed[0].job_id, jobId); assert.equal(claimed[0].attempts, 1);
  // Refused mid-way: back to the queue, its attempt given back, not claimed again until its time.
  assert.equal(await server('file_enrichment_wait', jobId, 'feature_paused', null), true);
  const back = await one(`select * from file_enrichment_jobs where id = $1`, [jobId]);
  assert.equal(back.status, 'queued'); assert.equal(back.attempts, 0); assert.equal(back.waiting_for, 'feature_paused');
  assert.equal((await q(`select * from file_enrichment_claim_next('w1')`)).length, 0);
  await q(`update file_enrichment_jobs set not_before = now() - interval '1 second' where id = $1`, [jobId]);
  assert.equal((await q(`select * from file_enrichment_claim_next('w1')`)).length, 1);
  await db.exec(`DELETE FROM file_enrichment_jobs; DELETE FROM files WHERE id IN ('${fileId}', '${manualFile}', '${finishedFile}');`);
  await resetMonth();
});

await check('client summaries and the writer wait the same way', async () => {
  await resetMonth();
  const client = uuid(902);
  await q(`insert into app_client_summary_queue(client_id, reason) values ($1, 'opened_no_summary')`, [client]);
  await q(`insert into mos_writing_jobs(kind) values ('write')`);
  await fillToCeiling();
  assert.deepEqual(await server('app_client_summary_claim', 3), []);
  const waiting = await one(`select * from app_client_summary_queue where client_id = $1`, [client]);
  assert.equal(waiting.waiting_for, 'budget_reached'); assert.ok(new Date(waiting.next_at) > new Date(), 'the minute timer stops posting');
  const waitingSummary = await call(PEOPLE.owner, 'app_client_summary', client, false);
  assert.equal(waitingSummary.waiting_for, 'budget_reached');
  assert.ok(waitingSummary.ask_admins.some((a) => a.name_en === 'owner'), 'the person waiting is told who manages AI use');
  assert.equal((await q(`select * from mos_writing_job_claim('w1', array['write'])`)).length, 0);
  assert.equal((await one(`select waiting_for from mos_writing_jobs`)).waiting_for, 'budget_reached');
  const usage = await call(PEOPLE.owner, 'app_ai_usage', null);
  assert.deepEqual(usage.waiting, { client_summary: 1, studio_writer: 1 });
  const manualClient = uuid(904);
  await q(`insert into app_client_summary_queue(client_id, reason, waiting_for, next_at) values ($1, 'opened_no_summary', 'hourly_cap', now() + interval '1 hour')`, [manualClient]);
  assert.equal((await call(PEOPLE.owner, 'app_client_summary', manualClient, false)).waiting_for, 'budget_reached', 'a stored hourly reason cannot hide the live budget closure');
  await q(`update mos_writing_jobs set waiting_for = 'budget_tight', run_after = now() + interval '1 hour' where waiting_for = 'budget_reached'`);
  await q(`insert into mos_writing_jobs(kind, waiting_for, run_after) values ('write', 'feature_paused', now() + interval '1 hour')`);
  await q(`insert into mos_writing_jobs(kind, status, waiting_for, run_after, finished_at) values ('write', 'done', 'budget_reached', now() + interval '1 hour', now())`);
  const finishedWriterBefore = await one(`select waiting_for, run_after from mos_writing_jobs where status = 'done'`);
  await call(PEOPLE.owner, 'app_ai_settings_save', 600, [50, 80, 100], [], usage.settings.version);
  const awakened = await one(`select * from app_client_summary_queue where client_id = $1`, [client]);
  assert.equal(awakened.waiting_for, null); assert.ok(new Date(awakened.next_at) <= new Date(), 'the summary can be claimed immediately');
  assert.equal((await one(`select waiting_for from app_client_summary_queue where client_id = $1`, [manualClient])).waiting_for, 'hourly_cap', 'an hourly wait is preserved');
  const awakenedWriter = await one(`select waiting_for, run_after from mos_writing_jobs where status = 'queued' and waiting_for is null`);
  assert.ok(awakenedWriter && new Date(awakenedWriter.run_after) <= new Date(), 'a budget-tight writer wait is due immediately');
  assert.equal((await one(`select waiting_for from mos_writing_jobs where kind = 'write' and waiting_for = 'feature_paused'`)).waiting_for, 'feature_paused', 'a writer feature pause is preserved');
  assert.deepEqual(await one(`select waiting_for, run_after from mos_writing_jobs where status = 'done'`), finishedWriterBefore, 'a finished writer job is preserved');
  const claimed = await server('app_client_summary_claim', 3);
  assert.equal(claimed.length, 1);
  const runningSummary = await call(PEOPLE.owner, 'app_client_summary', client, false);
  assert.equal(runningSummary.waiting_for, null); assert.deepEqual(runningSummary.ask_admins, []);
  await q(`update app_client_summary_queue set waiting_for = 'budget_reached' where client_id = $1`, [client]);
  assert.equal((await call(PEOPLE.owner, 'app_client_summary', client, false)).waiting_for, null, 'the card reads the live budget, not a stale stored wait');
  await q(`update app_client_summary_queue set waiting_for = null where client_id = $1`, [client]);
  await server('app_client_summary_wait', client, 'hourly_cap', null);
  const back = await one(`select * from app_client_summary_queue where client_id = $1`, [client]);
  assert.equal(back.attempts, 0); assert.equal(back.claimed_at, null); assert.equal(back.waiting_for, 'hourly_cap');
  const job = (await q(`select * from mos_writing_job_claim_vercel('w1', array['write'])`))[0];
  assert.ok(job, 'the writer claims once the ceiling allows');
  assert.equal(await server('mos_writing_job_wait', job.id, 'w1', 'budget_reached', null), 'waiting');
  const wjob = await one(`select * from mos_writing_jobs where id = $1`, [job.id]);
  assert.equal(wjob.status, 'queued'); assert.equal(wjob.attempts, 0); assert.ok(new Date(wjob.run_after) > new Date());
  assert.equal(await server('mos_writing_job_wait', job.id, 'w1', 'budget_reached', null), 'ignored');
  const check2 = await server('app_ai_budget_check', 'studio_writer');
  assert.equal(check2.open, true);
  await db.exec(`DELETE FROM app_client_summary_queue; DELETE FROM mos_writing_jobs;`);
  await resetMonth();
});

// ---------------------------------------------------------------- the runner
await check('the runner\'s queue takes nothing, and a runner call is flagged, never billed', async () => {
  try { await q(`insert into claude_jobs(kind) values ('client_study')`); assert.fail('a runner job was queued'); }
  catch (e) { assert.match(String(e.message), /runner_blocked/); }
  const row = await record({ provider: 'runner', model: 'claude-runner', callSite: 'runner:mkt_visual_design_slide' });
  assert.equal(row.bill_class, 'blocked');
  await record({ provider: 'runner', model: 'claude-runner', callSite: 'runner:mkt_visual_design_slide' });
  assert.equal(await scalar(`select count(*)::int from system_alerts where kind = 'ai_runner_blocked' and resolved_at is null`), 1, 'exactly one open safeguard alert');
  const alert = await one(`select * from system_alerts where kind = 'ai_runner_blocked' and resolved_at is null`);
  assert.equal(alert.detail.body_en, "An AI call that should have been refused reached billing. It is not charged, and Wassel's AI report lists it.");
  assert.equal(alert.detail.body_ar, 'وصل إلى الفوترة طلب ذكاء اصطناعي كان يجب رفضه. لم يُحتسب، ويسرده تقرير وصل للذكاء الاصطناعي.');
  assert.equal(Number((await server('app_ai_fleet_position')).blocked_runner_calls), 2, 'Wassel sees this month\'s blocked runner rows');
  assert.ok(!JSON.stringify(alert.detail).includes('claude-runner') && !JSON.stringify(alert.detail).includes('runner:mkt_visual_design_slide'),
    'the company-side alert names no model or call site');
  await resetMonth();
});

await check('a fault in the bookkeeping never fails the ledger write', async () => {
  await db.exec(`ALTER TABLE app_ai_months RENAME TO app_ai_months_gone`);
  try {
    const row = await record({ input: 1000 });
    assert.equal(row.bill_class, null); assert.ok(row.id);
  } finally { await db.exec(`ALTER TABLE app_ai_months_gone RENAME TO app_ai_months`); }
  await resetMonth();
});

await check('the permission catalogue offers the new payment key and the clearer labels', async () => {
  const keys = await q(`select key, label_en from app_permission_catalog where key like 'ai.%' order by key`);
  assert.ok(keys.some((k) => k.key === 'ai.billing_pay'));
});

// AI-12: the writer on Vercel. pg_cron and pg_net are absent here: net.http_post and the vault are
// stand-ins, and the timer's statement is the one the migration schedules.
const writerTickSql = readFileSync('supabase/migrations/' + readdirSync('supabase/migrations').find((n) => n.endsWith('_studio_writer_tick.sql')), 'utf8');
const writerTick = /\$job\$([\s\S]*?)\$job\$/.exec(writerTickSql)[1];
await db.exec(`CREATE SCHEMA IF NOT EXISTS vault; CREATE TABLE IF NOT EXISTS vault.decrypted_secrets(name text PRIMARY KEY, decrypted_secret text);
  CREATE SCHEMA IF NOT EXISTS net; CREATE TABLE public.writer_posts(url text, headers jsonb);
  CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000) RETURNS bigint
    LANGUAGE sql AS $$ INSERT INTO public.writer_posts VALUES (url, headers); SELECT 1::bigint $$;
  CREATE OR REPLACE FUNCTION app_private.writing_job_gave_up(j public.mos_writing_jobs, p_error text) RETURNS void LANGUAGE sql AS $$ SELECT $$;`);
const writerPosts = async () => { await db.exec(writerTick); return scalar(`select count(*)::int from writer_posts`); };

await check('writer jobs have a lane: the Vercel tick claims only vercel, the Fly worker only worker', async () => {
  await resetMonth();
  await db.exec(`DELETE FROM mos_writing_jobs; DELETE FROM writer_posts;`);
  const col = await one(`select column_default, is_nullable from information_schema.columns where table_name = 'mos_writing_jobs' and column_name = 'lane'`);
  assert.equal(col.is_nullable, 'NO'); assert.match(col.column_default, /vercel/);
  assert.equal(preexistingLane, 'worker', 'a job from before the migration keeps the Fly worker');
  await assert.rejects(q(`insert into mos_writing_jobs(kind, lane) values ('write', 'elsewhere')`), /check constraint/);
  const vercelJob = await scalar(`insert into mos_writing_jobs(kind) values ('write') returning id`);
  const workerJob = await scalar(`insert into mos_writing_jobs(kind, lane) values ('profile_read', 'worker') returning id`);
  const kinds = `array['profile_read','profile_build','profile_samples','write']`;
  const fly = await q(`select * from mos_writing_job_claim('fly', ${kinds})`);
  assert.deepEqual(fly.map((j) => j.id), [workerJob]);
  const vercel = await q(`select * from mos_writing_job_claim_vercel('v1', ${kinds})`);
  assert.deepEqual(vercel.map((j) => j.id), [vercelJob]);
  await q(`insert into mos_writing_jobs(kind, input) values ('write', '{"version":"2"}')`);
  assert.equal((await q(`select * from mos_writing_job_claim_vercel('v2', ${kinds})`)).length, 0, 'one Vercel job at a time');
  assert.equal((await q(`select * from mos_writing_job_claim('fly', ${kinds})`)).length, 0, 'the worker does not take a vercel job on time');
  await db.exec(`DELETE FROM mos_writing_jobs;`);
});

await check('the Fly worker takes a vercel job left more than 2 minutes overdue, and it is the worker\'s from then on', async () => {
  await db.exec(`DELETE FROM mos_writing_jobs;`);
  const kinds = `array['write']`;
  const late = await scalar(`insert into mos_writing_jobs(kind, run_after) values ('write', now() - interval '90 seconds') returning id`);
  assert.equal((await q(`select * from mos_writing_job_claim('fly', ${kinds})`)).length, 0, '90 seconds late is still the tick\'s');
  await q(`update mos_writing_jobs set run_after = now() - interval '3 minutes' where id = $1`, [late]);
  const fly = await q(`select * from mos_writing_job_claim('fly', ${kinds})`);
  assert.deepEqual(fly.map((j) => [j.id, j.lane, j.worker_id]), [[late, 'worker', 'fly']]);
  assert.equal(await server('mos_writing_vercel_due'), false, 'the tick no longer counts it');
  await db.exec(`DELETE FROM mos_writing_jobs;`);
});

await check('a stage that times out twice on Vercel moves the job to the worker lane, attempts given back', async () => {
  await db.exec(`DELETE FROM mos_writing_jobs; UPDATE mos_writing_settings SET backup_worker = true;`);
  const id = await scalar(`insert into mos_writing_jobs(kind) values ('write') returning id`);
  const kinds = `array['write']`;
  await q(`select * from mos_writing_job_claim_vercel('v1', ${kinds})`);
  assert.equal(await server('mos_writing_job_fail', id, 'v1', 'provider:anthropic Request timed out.', 'timeout', true), 'retry');
  let j = await one(`select * from mos_writing_jobs where id = $1`, [id]);
  assert.deepEqual([j.status, j.lane, j.lane_timeouts, j.attempts, j.error_kind], ['queued', 'vercel', 1, 0, 'timeout']);
  await q(`update mos_writing_jobs set run_after = now() where id = $1`, [id]);
  await q(`select * from mos_writing_job_claim_vercel('v2', ${kinds})`);
  // The second time the function itself was cut off: the watchdog finds the run quiet, but only
  // once it is quieter than a Vercel run may last (800 s), so a long stream is never run twice.
  await q(`update mos_writing_jobs set heartbeat_at = now() - interval '11 minutes' where id = $1`, [id]);
  assert.equal(await server('mos_writing_jobs_watchdog'), 0, 'a Vercel run may still be working at 11 minutes');
  await q(`update mos_writing_jobs set heartbeat_at = now() - interval '13 minutes 50 seconds' where id = $1`, [id]);
  assert.equal(await server('mos_writing_jobs_watchdog'), 0, 'nor just under 14 minutes');
  await q(`update mos_writing_jobs set heartbeat_at = now() - interval '15 minutes' where id = $1`, [id]);
  assert.equal(await server('mos_writing_jobs_watchdog'), 1);
  j = await one(`select * from mos_writing_jobs where id = $1`, [id]);
  assert.deepEqual([j.status, j.lane, j.lane_timeouts, j.attempts], ['queued', 'worker', 2, 0]);
  await q(`update mos_writing_jobs set run_after = now() where id = $1`, [id]);
  assert.equal((await q(`select * from mos_writing_job_claim_vercel('v3', ${kinds})`)).length, 0, 'Vercel no longer takes it');
  const fly = await q(`select * from mos_writing_job_claim('fly', ${kinds})`);
  assert.deepEqual(fly.map((r) => r.id), [id]);
  assert.equal(await server('mos_writing_job_fail', id, 'fly', 'provider:anthropic Request timed out.', 'timeout', true), 'retry', 'on the worker a timeout is an ordinary retry');
  assert.equal((await one(`select lane, lane_timeouts, attempts from mos_writing_jobs where id = $1`, [id])).lane_timeouts, 2);
  // The worker lane keeps the 10-minute watchdog.
  await q(`update mos_writing_jobs set status = 'running', worker_id = 'fly', heartbeat_at = now() - interval '11 minutes' where id = $1`, [id]);
  assert.equal(await server('mos_writing_jobs_watchdog'), 1);
  await db.exec(`DELETE FROM mos_writing_jobs; UPDATE mos_writing_settings SET backup_worker = false;`);
});

await check('without a Fly worker, a job that times out twice on Vercel fails with a plain message instead of waiting', async () => {
  await db.exec(`DELETE FROM mos_writing_jobs; UPDATE mos_writing_settings SET backup_worker = false;`);
  const col = await one(`select column_default, is_nullable from information_schema.columns where table_name = 'mos_writing_settings' and column_name = 'backup_worker'`);
  assert.deepEqual([col.column_default, col.is_nullable], ['false', 'NO']);
  const id = await scalar(`insert into mos_writing_jobs(kind) values ('write') returning id`);
  const kinds = `array['write']`;
  await q(`select * from mos_writing_job_claim_vercel('v1', ${kinds})`);
  assert.equal(await server('mos_writing_job_fail', id, 'v1', 'provider:anthropic Request timed out.', 'timeout', true), 'retry');
  await q(`update mos_writing_jobs set run_after = now() where id = $1`, [id]);
  await q(`select * from mos_writing_job_claim_vercel('v2', ${kinds})`);
  assert.equal(await server('mos_writing_job_fail', id, 'v2', 'provider:anthropic Request timed out.', 'timeout', true), 'failed');
  const j = await one(`select status, lane, error, error_kind, finished_at is not null as finished from mos_writing_jobs where id = $1`, [id]);
  assert.deepEqual(j, { status: 'failed', lane: 'vercel', error: 'Writing this card took too long and stopped. Your brief is kept; shorten it and write again.', error_kind: 'too_large', finished: true });
  // The watchdog's way there fails it the same way.
  const swept = await scalar(`insert into mos_writing_jobs(kind, lane_timeouts) values ('write', 1) returning id`);
  await q(`select * from mos_writing_job_claim_vercel('v3', ${kinds})`);
  await q(`update mos_writing_jobs set heartbeat_at = now() - interval '15 minutes' where id = $1`, [swept]);
  assert.equal(await server('mos_writing_jobs_watchdog'), 1);
  assert.deepEqual(await one(`select status, error_kind from mos_writing_jobs where id = $1`, [swept]), { status: 'failed', error_kind: 'too_large' });
  assert.equal(await scalar(`select count(*)::int from mos_writing_jobs where lane = 'worker'`), 0, 'nothing parked for a worker that does not exist');
  // The message follows the job's kind: only reading pasted posts is helped by a smaller batch.
  const byKind = {
    profile_read: 'Too many posts to read at once. Paste them in smaller batches.',
    profile_build: 'This took too long and stopped. Try again; if it stops again, contact Wassel support.',
    profile_samples: 'This took too long and stopped. Try again; if it stops again, contact Wassel support.',
  };
  for (const [kind, text] of Object.entries(byKind)) {
    const k = await scalar(`insert into mos_writing_jobs(kind, lane_timeouts) values ($1, 1) returning id`, [kind]);
    await q(`select * from mos_writing_job_claim_vercel('v-${kind}', array['${kind}'])`);
    assert.equal(await server('mos_writing_job_fail', k, `v-${kind}`, 'provider:anthropic Request timed out.', 'timeout', true), 'failed', kind);
    assert.deepEqual(await one(`select error, error_kind from mos_writing_jobs where id = $1`, [k]), { error: text, error_kind: 'too_large' }, kind);
  }
  await db.exec(`DELETE FROM mos_writing_jobs;`);
});

await check('other failures on Vercel keep the original retry and give-up rules', async () => {
  await db.exec(`DELETE FROM mos_writing_jobs;`);
  const id = await scalar(`insert into mos_writing_jobs(kind, max_attempts) values ('write', 1) returning id`);
  await q(`select * from mos_writing_job_claim_vercel('v1', array['write'])`);
  assert.equal(await server('mos_writing_job_fail', id, 'v1', 'refusal', 'error', false), 'failed');
  assert.deepEqual(await one(`select status, lane, lane_timeouts from mos_writing_jobs where id = $1`, [id]), { status: 'failed', lane: 'vercel', lane_timeouts: 0 });
  await db.exec(`DELETE FROM mos_writing_jobs;`);
});

await check('the writer timer posts only for due vercel work, with the vault secret and address', async () => {
  await resetMonth();
  await db.exec(`DELETE FROM mos_writing_jobs; DELETE FROM writer_posts; DELETE FROM vault.decrypted_secrets;`);
  assert.equal(await server('mos_writing_vercel_due'), false);
  await db.exec(`INSERT INTO vault.decrypted_secrets VALUES ('app_origin', 'https://company.example.test/'), ('studio_writer_tick_secret', '${'w'.repeat(40)}')`);
  assert.equal(await writerPosts(), 0, 'no work, no post');
  await q(`insert into mos_writing_jobs(kind, lane) values ('write', 'worker')`);
  assert.equal(await server('mos_writing_vercel_due'), false, 'worker-lane work is not the tick\'s');
  const id = await scalar(`insert into mos_writing_jobs(kind, input, run_after) values ('write', '{"version":"3"}', now() + interval '1 minute') returning id`);
  assert.equal(await server('mos_writing_vercel_due'), false, 'not due yet');
  await q(`update mos_writing_jobs set run_after = now() where id = $1`, [id]);
  assert.equal(await server('mos_writing_vercel_due'), true);
  assert.equal(await writerPosts(), 1);
  assert.deepEqual(await one(`select * from writer_posts`), { url: 'https://company.example.test/api/studio-writer-tick', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${'w'.repeat(40)}` } });
  await db.exec(`DELETE FROM writer_posts; DELETE FROM vault.decrypted_secrets WHERE name = 'studio_writer_tick_secret'`);
  assert.equal(await writerPosts(), 0, 'no secret, no post');
  await db.exec(`INSERT INTO vault.decrypted_secrets VALUES ('studio_writer_tick_secret', '${'w'.repeat(40)}'); DELETE FROM vault.decrypted_secrets WHERE name = 'app_origin'`);
  assert.equal(await writerPosts(), 0, 'no address, no post');
  await db.exec(`INSERT INTO vault.decrypted_secrets VALUES ('app_origin', 'https://company.example.test')`);
  await q(`update mos_writing_settings set is_enabled = false`);
  assert.equal(await server('mos_writing_vercel_due'), false, 'the company switched its writer off');
  await q(`update mos_writing_settings set is_enabled = true`);
  await q(`select * from mos_writing_job_claim_vercel('v1', array['write'])`);
  assert.equal(await server('mos_writing_vercel_due'), false, 'a run in progress');
  await q(`update mos_writing_jobs set heartbeat_at = now() - interval '11 minutes' where id = $1`, [id]);
  assert.equal(await server('mos_writing_vercel_due'), false, 'at 11 minutes a Vercel run may still be working');
  await q(`update mos_writing_jobs set heartbeat_at = now() - interval '15 minutes' where id = $1`, [id]);
  assert.equal(await server('mos_writing_vercel_due'), true, 'a quiet run needs the watchdog');
  await q(`update mos_writing_jobs set status = 'done', heartbeat_at = now() where id = $1`, [id]);
  await q(`insert into mos_writing_jobs(kind, input) values ('write', '{"version":"4"}')`);
  await fillToCeiling();
  assert.equal(await server('mos_writing_vercel_due'), false, 'the AI budget is closed: the job waits for a top-up');
  // The tick is not called meanwhile, so the check itself labels the waiting job for the usage page.
  const label = await scalar(`select waiting_for from mos_writing_jobs where status = 'queued' and lane = 'vercel'`);
  assert.ok(label, 'the waiting job says what it waits for');
  assert.equal(await scalar(`select app_private.ai_budget_closed('studio_writer')`), label);
  assert.equal((await scalar(`select app_private.ai_waiting()`)).studio_writer, 1, 'and ai_waiting() counts it');
  assert.equal(await writerPosts(), 0);
  await resetMonth();
  assert.equal(await server('mos_writing_vercel_due'), true, 'the budget is open again');
  assert.equal(await scalar(`select count(*)::int from mos_writing_jobs where waiting_for is not null`), 0, 'and the label is gone');
  await db.exec(`DELETE FROM mos_writing_jobs; DELETE FROM writer_posts; DELETE FROM vault.decrypted_secrets;`);
  assert.match(await refusal(PEOPLE.owner, 'mos_writing_vercel_due') ?? '', /permission denied/);
});

// AI-20: the AI worker's wake on the real writer, budget and plan functions. Inert without the
// vault's ai_worker_url and ai_worker_secret; with them, a job moved to lane worker wakes it once.
await load('_ai_worker_wake.sql');
await check('the AI worker wakes for the writer\'s worker lane only, and only with its vault values', async () => {
  await resetMonth();
  await db.exec(`DELETE FROM mos_writing_jobs; DELETE FROM writer_posts; DELETE FROM vault.decrypted_secrets; UPDATE mos_writing_settings SET is_enabled = true;`);
  const id = await scalar(`insert into mos_writing_jobs(kind) values ('write') returning id`);
  await q(`update mos_writing_jobs set lane = 'worker' where id = $1`, [id]);
  assert.equal(await scalar(`select app_private.ai_worker_due()`), true, 'a worker-lane job is due');
  assert.equal(await scalar(`select count(*)::int from writer_posts`), 0, 'no vault values: no wake');
  await db.exec(`INSERT INTO vault.decrypted_secrets VALUES ('ai_worker_url', 'https://wd-company-ai.example.test'), ('ai_worker_secret', '${'a'.repeat(40)}')`);
  await q(`update mos_writing_jobs set lane = 'vercel' where id = $1`, [id]);
  await q(`update mos_writing_jobs set lane = 'worker' where id = $1`, [id]);
  const posts = await q(`select url, headers from writer_posts`);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, 'https://wd-company-ai.example.test/wake');
  await fillToCeiling();
  assert.equal(await scalar(`select app_private.ai_worker_due()`), false, 'a closed budget keeps the machine asleep');
  await resetMonth();
  await db.exec(`DELETE FROM mos_writing_jobs; DELETE FROM writer_posts; DELETE FROM vault.decrypted_secrets;`);
  assert.equal(await scalar(`select app_private.ai_worker_wake()`), false);
});

console.log(`${passed} AI billing checks passed, ${failed} failed`);
await db.close();

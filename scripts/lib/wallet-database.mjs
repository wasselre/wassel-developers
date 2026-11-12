import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase } from './assistant-database.mjs';

const load = async (db, name, root = './') => {
  const sql = readFileSync(root + 'supabase/migrations/' + name, 'utf8');
  try { await db.exec(sql); }
  catch (error) {
    throw new Error(`${name}: ${error.message} ${error.where ?? ''}`, { cause: error });
  }
};

const aiMigration = (suffix, root) => {
  const name = readdirSync(root + 'supabase/migrations').find((n) => n.endsWith(suffix));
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

export const walletMigrationNames = [
  '20261112100000_wallet_core.sql', '20261112100001_wallet_price_list_meters.sql', '20261112100002_wallet_ai.sql',
  '20261112100003_wallet_subscriptions.sql', '20261112100004_wallet_topups.sql', '20261112100005_wallet_alerts_statements.sql',
  '20261112100006_storage_usage.sql', '20261112100007_wallet_permissions.sql',
];

export const bootWalletDatabase = async (root = './') => {
  const database = await bootAssistantDatabase(root);
  await database.exec(fixtureSql);
  const aiMigrationNames = ['_ai_billing_core.sql', '_ai_budget_waits.sql', '_ai_billing_fixes.sql', '_ai_billing_notices.sql',
    '_ai_billing_operator.sql', '_ai_billing_contact.sql', '_ai_billing_handoffs.sql', '_ai_billing_corrections.sql',
    '_ai_billing_support_shape.sql', '_ai_billing_approved_maximum.sql'].map((suffix) => aiMigration(suffix, root));
  for (const name of [...aiMigrationNames, ...walletMigrationNames]) await load(database, name, root);
  return database;
};

-- Client AI: usage and billing (owner approval 2026-11-03, all three phases at once; plan
-- https://claude.ai/artifact/TNnL3Yw68MHRzSxHRZgEL2). Clients use AI only inside the product, on
-- Wassel's provider accounts, and pay for it in riyals. This migration:
-- * seeds the AI price list with sourced prices, so every call is priced at what the provider
--   charges, plus Wassel's margin, and counted against the month's plan allowance;
-- * keeps one locked row per company and month. Before any call the server takes a hold on it
--   (app_ai_reserve), so workers running at once cannot overspend; at the ceiling the call is
--   refused and the company's admins are told once, in the app and by push, never on WhatsApp;
-- * gives each AI feature a breaker: repeated failures, a rejected key or an exhausted provider
--   account pause it with one alert and it tries again later; its calls per hour are capped;
-- * never bills failed calls, calls of unknown cost, or Wassel's own test and repair calls;
-- * closes a month into a statement, applies prepaid credit and issues an invoice for extra use
--   with VAT; card payments and prepaid top-ups arrive through the server only;
-- * refuses the runner, which spends a Claude subscription: it may never serve a company.
-- Prices, plans, margin, VAT and Wassel's details are Wassel's and change only through the fleet
-- (service role). A company's admins (ai.usage_manage) set the ceiling and the alerts. Clients
-- read AI use through the functions here, which name features, never suppliers or models.
-- Only additions and new ledger columns, so the change is backward compatible.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- permissions
UPDATE public.app_permission_catalog SET label_en = 'Set the AI ceiling and alerts', label_ar = 'تحديد سقف الذكاء الاصطناعي وتنبيهاته'
 WHERE key = 'ai.usage_manage';
UPDATE public.app_permission_catalog SET label_en = 'See AI use, its cost and the AI invoices', label_ar = 'عرض استخدام الذكاء الاصطناعي وتكلفته وفواتيره'
 WHERE key = 'ai.usage_view';
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('ai.billing_pay', 'technical', false, false, 'Pay AI invoices and buy AI credit by card', 'دفع فواتير الذكاء الاصطناعي وشراء رصيده بالبطاقة', 99)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- prices are Wassel's
-- The carried-over price, account and vendor-bill functions opened to ai.usage_manage, which in a
-- client company is the client. They are Wassel's: only the server and the fleet call them now.
DO $wassel_only$
DECLARE f record; def text; next_def text;
BEGIN
  FOR f IN SELECT p.oid, p.proname FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
    WHERE ns.nspname = 'public' AND p.proname IN ('ai_price_set', 'ai_account_upsert', 'ai_credit_add', 'ai_credit_delete',
      'ai_balance_probe_add', 'ai_balance_probe_try_claim', 'ai_balance_alerts_evaluate', 'ai_vendor_cost_replace_day')
  LOOP
    def := pg_get_functiondef(f.oid);
    next_def := replace(def, 'app_private.has(''technical'', ''ai.usage_manage'')', 'false');
    IF next_def = def THEN RAISE EXCEPTION '%: no ai.usage_manage check found', f.proname; END IF;
    EXECUTE next_def;
  END LOOP;
END $wassel_only$;

-- The raw ledger, the price list and the provider accounts and bills name suppliers and Wassel's
-- cost, and the price list sets what clients pay. They are the server's and the fleet's alone;
-- people read AI use through the functions below.
DO $wassel_tables$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_usage', 'ai_price_book', 'ai_vendor_cost', 'ai_provider_accounts', 'ai_credit_entries', 'ai_provider_balance_probes'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS app_permission_read ON public.%I', t);
      EXECUTE format('DROP POLICY IF EXISTS app_foundation_administrator ON public.%I', t);
    END IF;
  END LOOP;
END $wassel_tables$;

-- Prices per million tokens (or per unit), as each provider publishes them. A model with no row
-- prices as unknown, which is never billed. Read 2026-09-15 to 2026-10-06.
INSERT INTO public.ai_price_book(provider, model, input_per_m, output_per_m, cache_read_per_m, cache_write_per_m, unit_price, unit_kind, source, notes) VALUES
 ('anthropic', 'claude-opus-5-5', 4, 20, 0.20, 5.00, NULL, NULL,
  'Anthropic first-party API price (claude-api reference, cached 2026-10-06): $4 / $20 per MTok, cache reads $0.20; cache writes 1.25x input',
  'Cache writes priced at the 5-minute rate; one-hour writes cost 2x input and the ledger does not tell them apart.'),
 ('anthropic', 'claude-sonnet-5-5', 2, 10, 0.20, 2.50, NULL, NULL,
  'Anthropic first-party API price (claude-api reference, cached 2026-10-06): $2 / $10 per MTok, cache reads $0.20; cache writes 1.25x input', NULL),
 ('anthropic', 'claude-opus-5', 5, 25, 0.50, 6.25, NULL, NULL, 'Anthropic first-party API price (claude-api reference, cached 2026-10-06); worker/src/ai/pricing.ts', NULL),
 ('anthropic', 'claude-opus-4-8', 5, 25, 0.50, 6.25, NULL, NULL, 'Anthropic first-party API price (claude-api reference, cached 2026-10-06); worker/src/ai/pricing.ts', NULL),
 ('anthropic', 'claude-opus-4-7', 5, 25, 0.50, 6.25, NULL, NULL, 'Anthropic first-party API price (claude-api reference, cached 2026-10-06); worker/src/ai/pricing.ts', NULL),
 ('anthropic', 'claude-opus-4-6', 5, 25, 0.50, 6.25, NULL, NULL, 'Anthropic first-party API price (claude-api reference, cached 2026-10-06); worker/src/ai/pricing.ts', NULL),
 ('anthropic', 'claude-sonnet-5', 2, 10, 0.20, 2.50, NULL, NULL, 'Anthropic first-party API price (claude-api reference, cached 2026-10-06); worker/src/ai/pricing.ts', NULL),
 ('anthropic', 'claude-sonnet-4-6', 3, 15, 0.30, 3.75, NULL, NULL, 'Anthropic first-party API price (claude-api reference, cached 2026-10-06); worker/src/ai/pricing.ts', NULL),
 ('anthropic', 'claude-haiku-4-5', 1, 5, 0.10, 1.25, NULL, NULL, 'Anthropic first-party API price (claude-api reference, cached 2026-10-06); worker/src/ai/pricing.ts',
  'Covers the dated snapshot claude-haiku-4-5-20251001 by prefix.'),
 ('anthropic', 'claude-fable-5-1', 10, 50, 0.25, 12.50, NULL, NULL, 'Anthropic first-party API price (claude-api reference, cached 2026-10-06): cache reads 0.025x input', NULL),
 ('anthropic', 'claude-fable-5', 10, 50, 1.00, 12.50, NULL, NULL, 'Anthropic first-party API price (claude-api reference, cached 2026-10-06); worker/src/ai/pricing.ts', NULL),
 ('moonshot', 'kimi-k3', 3, 15, 0.30, 3.00, NULL, NULL,
  'platform.kimi.ai/docs/pricing/chat, read 2026-09-15; cache writes at the published cache-miss input rate (Moonshot lists no separate write price)', NULL),
 ('deepseek', 'deepseek-v4-pro', 1.32, 3.96, 0.044, NULL, NULL, NULL,
  'api-docs.deepseek.com/quick_start/pricing, read 2026-09-15: the peak rate',
  'DeepSeek bills a lower off-peak rate too; the peak rate is the most a call can cost, and the monthly bill check shows the difference.'),
 ('deepseek', 'deepseek-chat', 0.30, 1.20, 0.006, NULL, NULL, NULL,
  'api-docs.deepseek.com/quick_start/pricing, read 2026-09-15: the legacy name is billed at the V4.1 Flash peak rate', NULL),
 ('gemini', 'gemini-3.8-flash', 0.75, 3.75, NULL, NULL, NULL, NULL, 'https://ai.google.dev/gemini-api/docs/pricing, read 2026-10-04', 'Output includes thinking tokens.'),
 ('gemini', 'gemini-embedding-2', 0.20, NULL, NULL, NULL, NULL, NULL, 'https://ai.google.dev/gemini-api/docs/pricing, read 2026-10-04: text input', NULL),
 ('fal', 'fal-ai/wizper', NULL, NULL, NULL, NULL, 0.01, 'minute',
  'fal list price for wizper as recorded in worker/src/marketing/content/falTranscribe.ts (USD_PER_AUDIO_MINUTE); fal returns no billing data',
  'Check against the fal invoice in the monthly bill check.')
ON CONFLICT (provider, model, effective_from) DO NOTHING;
INSERT INTO public.ai_price_book(provider, model, input_per_m, output_per_m, effective_from, source, notes) VALUES
 ('gemini', 'gemini-3.8-flash', 1.50, 7.50, '2027-01-01 00:00:00+00', 'https://ai.google.dev/gemini-api/docs/pricing, read 2026-10-04', 'Announced price from 2027-01-01.')
ON CONFLICT (provider, model, effective_from) DO NOTHING;

-- ---------------------------------------------------------------- plans and settings
CREATE TABLE public.app_ai_plans (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  label_ar text NOT NULL CHECK (btrim(label_ar) <> ''),
  label_en text NOT NULL CHECK (btrim(label_en) <> ''),
  allowance_sar numeric(12,2) NOT NULL CHECK (allowance_sar >= 0),
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.app_ai_plans(key, label_ar, label_en, allowance_sar, sort_order) VALUES
 ('base', 'الباقة الأساسية', 'Base plan', 300, 10)
ON CONFLICT (key) DO NOTHING;

-- One row. The fleet sets the plan, margin, rate, VAT, Wassel's details and the invoice prefix;
-- the company's admins set the ceiling and who is alerted at which share of it.
CREATE TABLE public.app_ai_billing_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  plan_key text NOT NULL DEFAULT 'base' REFERENCES public.app_ai_plans(key),
  margin_pct numeric(6,2) NOT NULL DEFAULT 30 CHECK (margin_pct BETWEEN 0 AND 500),
  usd_to_sar numeric(10,4) NOT NULL DEFAULT 3.75 CHECK (usd_to_sar > 0),
  vat_pct numeric(5,2) NOT NULL DEFAULT 15 CHECK (vat_pct BETWEEN 0 AND 100),
  ceiling_sar numeric(12,2) CHECK (ceiling_sar BETWEEN 0 AND 10000000),
  alert_pcts integer[] NOT NULL DEFAULT '{50,80,100}',
  alert_user_ids uuid[] NOT NULL DEFAULT '{}',
  repair_until timestamptz,
  staff_user_ids uuid[] NOT NULL DEFAULT '{}',
  issuer jsonb NOT NULL DEFAULT '{}',
  buyer jsonb NOT NULL DEFAULT '{}',
  invoice_prefix text CHECK (invoice_prefix ~ '^[A-Z0-9][A-Z0-9-]{1,24}$'),
  invoice_connector text NOT NULL DEFAULT 'none' CHECK (invoice_connector ~ '^[a-z][a-z0-9_]{1,40}$'),
  payment_terms_days integer NOT NULL DEFAULT 14 CHECK (payment_terms_days BETWEEN 0 AND 90),
  topup_min_sar numeric(12,2) NOT NULL DEFAULT 50 CHECK (topup_min_sar > 0),
  topup_max_sar numeric(12,2) NOT NULL DEFAULT 20000 CHECK (topup_max_sar >= topup_min_sar),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO public.app_ai_billing_settings(id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------- features
-- What the usage page shows, and the unit each breaker and hourly cap applies to.
CREATE TABLE public.app_ai_features (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  label_ar text NOT NULL,
  label_en text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  -- Held against the budget per call until its real cost is known. An upper estimate, not a price.
  reserve_usd numeric(10,4) NOT NULL DEFAULT 0.05 CHECK (reserve_usd > 0),
  hourly_cap integer NOT NULL DEFAULT 600 CHECK (hourly_cap > 0),
  failure_limit integer NOT NULL DEFAULT 5 CHECK (failure_limit > 0),
  state text NOT NULL DEFAULT 'on' CHECK (state IN ('on', 'paused')),
  paused_reason text CHECK (paused_reason IN ('failures', 'rejected_key', 'quota', 'manual')),
  paused_at timestamptz,
  paused_detail text,
  retry_at timestamptz,
  probe_until timestamptz,
  failures integer NOT NULL DEFAULT 0,
  hour_start timestamptz,
  hour_calls integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((state = 'paused') = (paused_reason IS NOT NULL))
);
INSERT INTO public.app_ai_features(key, label_ar, label_en, sort_order, reserve_usd, hourly_cap) VALUES
 ('whatsapp_assistant', 'مساعد واتساب', 'WhatsApp assistant', 10, 0.10, 600),
 ('client_summary', 'ملخص العميل', 'Client summary', 20, 0.03, 600),
 ('studio_writer', 'كاتب المحتوى', 'Content writer', 30, 0.15, 200),
 ('file_tagging', 'قراءة الملفات وتصنيفها', 'File reading and tagging', 40, 0.02, 600),
 ('conversation_reading', 'قراءة المحادثات والمكالمات', 'Chat and call reading', 50, 0.03, 600),
 ('translation', 'الترجمة', 'Translation', 60, 0.01, 1200),
 ('document_reader', 'قراءة المستندات والمخططات', 'Document and plan reading', 70, 0.30, 60),
 ('project_details', 'استخراج بيانات المشاريع', 'Project details from documents', 80, 0.10, 120),
 ('marketing_research', 'قراءة محتوى السوق', 'Market content reading', 90, 0.02, 1200),
 ('image_design', 'تصميم الصور', 'Image design', 100, 0.15, 200),
 ('other', 'استخدامات أخرى', 'Other AI use', 1000, 0.10, 300)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- months, holds, the ledger
CREATE TABLE public.app_ai_months (
  month date PRIMARY KEY CHECK (month = date_trunc('month', month)::date),
  plan_key text NOT NULL,
  allowance_sar numeric(12,2) NOT NULL,
  margin_pct numeric(6,2) NOT NULL,
  usd_to_sar numeric(10,4) NOT NULL,
  vat_pct numeric(5,2) NOT NULL,
  used_sar numeric(14,4) NOT NULL DEFAULT 0,
  used_cost_usd numeric(14,6) NOT NULL DEFAULT 0,
  held_sar numeric(14,4) NOT NULL DEFAULT 0,
  billable_calls integer NOT NULL DEFAULT 0,
  failed_calls integer NOT NULL DEFAULT 0,
  unknown_calls integer NOT NULL DEFAULT 0,
  wassel_calls integer NOT NULL DEFAULT 0,
  wassel_cost_usd numeric(14,6) NOT NULL DEFAULT 0,
  refused_calls integer NOT NULL DEFAULT 0,
  -- Shares of the ceiling already announced; 0 means "the allowance is used up".
  alerted_pcts integer[] NOT NULL DEFAULT '{}',
  reached_at timestamptz,
  closed_at timestamptz,
  summary jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.app_ai_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  month date NOT NULL REFERENCES public.app_ai_months(month),
  feature text NOT NULL REFERENCES public.app_ai_features(key),
  call_site text NOT NULL,
  user_id uuid,
  amount_sar numeric(14,4) NOT NULL CHECK (amount_sar >= 0),
  wassel boolean NOT NULL DEFAULT false,
  probe boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  settled_at timestamptz,
  outcome text CHECK (outcome IN ('settled', 'expired', 'released')),
  usage_id uuid
);
CREATE INDEX app_ai_holds_open ON public.app_ai_holds(month, expires_at) WHERE settled_at IS NULL;

ALTER TABLE public.ai_usage
  ADD COLUMN IF NOT EXISTS feature text,
  ADD COLUMN IF NOT EXISTS bill_month date,
  ADD COLUMN IF NOT EXISTS bill_class text CHECK (bill_class IN ('billable', 'failed', 'unknown', 'wassel', 'blocked')),
  ADD COLUMN IF NOT EXISTS billed_sar numeric(14,4),
  ADD COLUMN IF NOT EXISTS hold_id uuid;
CREATE INDEX IF NOT EXISTS ai_usage_bill_idx ON public.ai_usage(bill_month, feature);
CREATE INDEX IF NOT EXISTS ai_usage_bill_user_idx ON public.ai_usage(bill_month, user_id);
CREATE INDEX IF NOT EXISTS ai_usage_bill_time_idx ON public.ai_usage(bill_month, created_at DESC, id DESC);

-- ---------------------------------------------------------------- invoices, payments, credit
CREATE TABLE public.app_ai_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  month date NOT NULL UNIQUE REFERENCES public.app_ai_months(month),
  status text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'paid', 'void')),
  issued_at timestamptz NOT NULL DEFAULT now(),
  due_on date NOT NULL,
  currency text NOT NULL DEFAULT 'SAR' CHECK (currency = 'SAR'),
  net_sar numeric(12,2) NOT NULL CHECK (net_sar > 0),
  vat_pct numeric(5,2) NOT NULL,
  vat_sar numeric(12,2) NOT NULL CHECK (vat_sar >= 0),
  total_sar numeric(12,2) NOT NULL CHECK (total_sar = net_sar + vat_sar),
  lines jsonb NOT NULL,
  issuer jsonb NOT NULL,
  buyer jsonb NOT NULL,
  connector text NOT NULL DEFAULT 'none',
  connector_status text NOT NULL DEFAULT 'not_connected' CHECK (connector_status IN ('not_connected', 'pending', 'sent', 'failed')),
  connector_ref text,
  connector_url text,
  connector_error text,
  connector_at timestamptz,
  paid_at timestamptz,
  paid_method text CHECK (paid_method IN ('bank_transfer', 'card')),
  paid_ref text,
  CHECK ((status = 'paid') = (paid_at IS NOT NULL))
);

CREATE TABLE public.app_ai_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose text NOT NULL CHECK (purpose IN ('topup', 'invoice')),
  invoice_id uuid REFERENCES public.app_ai_invoices(id),
  amount_sar numeric(12,2) NOT NULL CHECK (amount_sar > 0),
  vat_sar numeric(12,2) NOT NULL DEFAULT 0 CHECK (vat_sar >= 0),
  total_sar numeric(12,2) NOT NULL CHECK (total_sar = amount_sar + vat_sar),
  status text NOT NULL DEFAULT 'started' CHECK (status IN ('started', 'paid', 'failed')),
  provider text NOT NULL DEFAULT 'moyasar' CHECK (provider = 'moyasar'),
  provider_invoice_id text UNIQUE,
  provider_payment_id text UNIQUE,
  pay_url text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  failed_reason text,
  CHECK ((purpose = 'invoice') = (invoice_id IS NOT NULL))
);

-- Prepaid credit: top-ups in, use beyond the allowance out when a month closes.
CREATE TABLE public.app_ai_credit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('topup', 'applied', 'adjust')),
  amount_sar numeric(12,2) NOT NULL CHECK (amount_sar <> 0),
  payment_id uuid UNIQUE REFERENCES public.app_ai_payments(id),
  month date,
  note text,
  CHECK ((kind = 'topup') = (payment_id IS NOT NULL)),
  CHECK (kind <> 'applied' OR (amount_sar < 0 AND month IS NOT NULL))
);
CREATE UNIQUE INDEX app_ai_credit_applied_once ON public.app_ai_credit(month) WHERE kind = 'applied';

-- Nobody reads these tables directly: the functions below decide what each person sees.
DO $tables$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['app_ai_plans', 'app_ai_billing_settings', 'app_ai_features', 'app_ai_months', 'app_ai_holds',
    'app_ai_invoices', 'app_ai_payments', 'app_ai_credit'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $tables$;

-- ---------------------------------------------------------------- helpers
CREATE FUNCTION app_private.ai_zone() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT coalesce(nullif(app_private.ws_tz(app_private.workspace_of_kind('sales')), ''), 'Asia/Riyadh') $$;

CREATE FUNCTION app_private.ai_month_of(p_at timestamptz) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT date_trunc('month', p_at AT TIME ZONE app_private.ai_zone())::date $$;

CREATE FUNCTION app_private.ai_month_start(p_month date) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT p_month::timestamp AT TIME ZONE app_private.ai_zone() $$;

CREATE FUNCTION app_private.ai_month_end(p_month date) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT (p_month + interval '1 month')::timestamp AT TIME ZONE app_private.ai_zone() $$;

CREATE FUNCTION app_private.ai_money(p numeric) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT to_char(round(coalesce(p, 0)), 'FM999,999,999,990') $$;

-- The feature a call belongs to: what its code says, else where it was made.
CREATE FUNCTION app_private.ai_feature_of(p_call_site text, p_area text, p_meta jsonb) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT coalesce(
    (SELECT f.key FROM public.app_ai_features f WHERE f.key = p_meta->>'feature'),
    CASE
      WHEN p_call_site LIKE 'api/_lib/appAgent%' OR p_call_site LIKE '%wa-agent%' OR p_call_site LIKE '%whatsapp-agent%' THEN 'whatsapp_assistant'
      WHEN p_call_site LIKE 'api/client-summary%' THEN 'client_summary'
      WHEN p_call_site LIKE '%studio%' OR p_call_site LIKE 'role:writer%' OR p_call_site LIKE 'role:script_%' OR p_call_site LIKE 'role:creative_%' THEN 'studio_writer'
      WHEN p_call_site LIKE '%fileAi%' OR p_call_site LIKE '%file-ai%' OR p_call_site = 'worker/runEnrichmentJob' OR p_call_site LIKE 'role:asset_enrich%' THEN 'file_tagging'
      WHEN p_call_site IN ('worker/runCallAnalysisJob', 'worker/runChatOutcomeJob', 'worker/runInboundMediaJob', 'worker/runCleanTextJob') THEN 'conversation_reading'
      WHEN p_call_site LIKE '%translat%' THEN 'translation'
      WHEN p_call_site LIKE 'edge/project-details%' THEN 'project_details'
      WHEN p_call_site LIKE 'worker/runImageJob%' OR p_call_site LIKE '%imageProvider%' OR p_call_site LIKE '%imageGen%' THEN 'image_design'
      WHEN p_call_site LIKE 'worker/marketing/%' OR p_call_site LIKE 'worker/cv/%' OR p_call_site LIKE 'role:%' OR p_area = 'competitors' THEN 'marketing_research'
    END,
    'other')
$$;

-- The person behind a call as the app knows them: callers pass the app's user id or the sign-in id.
CREATE FUNCTION app_private.ai_person(p_user uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN p_user IS NULL THEN NULL ELSE coalesce(
    (SELECT u.id FROM public.users u WHERE u.id = p_user),
    (SELECT u.id FROM public.users u WHERE u.auth_uid = p_user ORDER BY u.is_active DESC LIMIT 1),
    p_user) END
$$;

-- Wassel's own calls in a company: a repair window the fleet opened, a Wassel staff account, or
-- a call the server marked as Wassel's own (meta.wassel_own). They are counted, never billed.
CREATE FUNCTION app_private.ai_is_wassel(p_user uuid, p_meta jsonb, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT coalesce(p_meta->>'wassel_own', '') = 'true'
      OR EXISTS (SELECT 1 FROM public.app_ai_billing_settings s WHERE s.id
                   AND ((s.repair_until IS NOT NULL AND s.repair_until > p_at) OR (p_user IS NOT NULL AND p_user = ANY (s.staff_user_ids))))
$$;

-- The month's row, made from the settings when it is new, and locked for the caller.
CREATE FUNCTION app_private.ai_month_open(p_month date) RETURNS public.app_ai_months
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months; s public.app_ai_billing_settings; p public.app_ai_plans;
BEGIN
  SELECT * INTO m FROM public.app_ai_months WHERE month = p_month FOR UPDATE;
  IF FOUND THEN RETURN m; END IF;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  SELECT * INTO p FROM public.app_ai_plans WHERE key = s.plan_key;
  INSERT INTO public.app_ai_months(month, plan_key, allowance_sar, margin_pct, usd_to_sar, vat_pct)
  VALUES (p_month, s.plan_key, coalesce(p.allowance_sar, 0), s.margin_pct, s.usd_to_sar, s.vat_pct)
  ON CONFLICT (month) DO NOTHING;
  SELECT * INTO m FROM public.app_ai_months WHERE month = p_month FOR UPDATE;
  RETURN m;
END $$;

-- The same row for reading, or what it would be: never writes.
CREATE FUNCTION app_private.ai_month_view(p_month date) RETURNS public.app_ai_months
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months; s public.app_ai_billing_settings; p public.app_ai_plans;
BEGIN
  SELECT * INTO m FROM public.app_ai_months WHERE month = p_month;
  IF FOUND THEN RETURN m; END IF;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  SELECT * INTO p FROM public.app_ai_plans WHERE key = s.plan_key;
  m.month := p_month; m.plan_key := s.plan_key; m.allowance_sar := coalesce(p.allowance_sar, 0);
  m.margin_pct := s.margin_pct; m.usd_to_sar := s.usd_to_sar; m.vat_pct := s.vat_pct;
  m.used_sar := 0; m.used_cost_usd := 0; m.held_sar := 0; m.billable_calls := 0; m.failed_calls := 0; m.unknown_calls := 0;
  m.wassel_calls := 0; m.wassel_cost_usd := 0; m.refused_calls := 0; m.alerted_pcts := '{}';
  RETURN m;
END $$;

-- Prepaid credit a month can still draw on: the balance less what earlier open months will take.
CREATE FUNCTION app_private.ai_prepaid_available(p_month date) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE balance numeric; pending numeric := 0; r record;
BEGIN
  SELECT coalesce(sum(amount_sar), 0) INTO balance FROM public.app_ai_credit;
  FOR r IN SELECT used_sar, allowance_sar FROM public.app_ai_months WHERE month < p_month AND closed_at IS NULL ORDER BY month LOOP
    pending := pending + least(greatest(0, r.used_sar - r.allowance_sar), greatest(0, balance - pending));
  END LOOP;
  RETURN greatest(0, balance - pending);
END $$;

-- Where AI stops this month: the admin's ceiling (the allowance until they choose one), raised by
-- prepaid credit once the allowance is used. A ceiling below the allowance stops use there.
CREATE FUNCTION app_private.ai_ceiling(m public.app_ai_months) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE admin numeric;
BEGIN
  SELECT coalesce(s.ceiling_sar, m.allowance_sar) INTO admin FROM public.app_ai_billing_settings s WHERE s.id;
  admin := coalesce(admin, m.allowance_sar);
  IF admin < m.allowance_sar THEN RETURN admin; END IF;
  RETURN admin + app_private.ai_prepaid_available(m.month);
END $$;

-- Who hears about AI money: the people the admins chose, else everyone who may set the ceiling
-- (system owners included). An alert that reaches nobody is the failure this exists to end.
CREATE FUNCTION app_private.ai_alert_recipients() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH chosen AS (
    SELECT u.id FROM public.app_ai_billing_settings s JOIN public.users u ON u.id = ANY (s.alert_user_ids) AND u.is_active WHERE s.id),
  holders AS (
    SELECT u.id FROM public.users u
     WHERE u.is_active AND app_private.user_scope(app_private.workspace_of_kind('technical'), u.id, 'ai.usage_manage') <> 'none')
  SELECT coalesce(array_agg(DISTINCT x.id), '{}'::uuid[])
    FROM (SELECT id FROM chosen UNION ALL SELECT id FROM holders WHERE NOT EXISTS (SELECT 1 FROM chosen)) x
$$;

-- One notification per person and event: in the app, and a browser push where the person has one.
CREATE FUNCTION app_private.ai_tell(p_key text, p_title_en text, p_title_ar text, p_body_en text, p_body_ar text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE person uuid; told integer := 0; who uuid[] := app_private.ai_alert_recipients();
BEGIN
  IF cardinality(who) = 0 THEN RAISE WARNING 'ai_tell: % has nobody to tell', p_key; END IF;
  FOREACH person IN ARRAY who LOOP
    IF app_private.lz_notify(person, 'ai_billing', p_title_en, p_title_ar, p_body_en, p_body_ar, '/settings/ai-usage', p_key || ':' || person, now()) THEN
      told := told + 1;
    END IF;
  END LOOP;
  RETURN told;
END $$;

-- Budget alerts: each chosen share of the ceiling once a month, the allowance running out when
-- the ceiling is above it, and reaching the ceiling whatever the shares chosen.
CREATE FUNCTION app_private.ai_budget_alerts(p_month date, p_reached boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months; s public.app_ai_billing_settings; cap numeric; pct numeric; t integer; due integer[] := '{}'; top integer;
BEGIN
  SELECT * INTO m FROM public.app_ai_months WHERE month = p_month;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  IF m.month IS NULL OR m.closed_at IS NOT NULL THEN RETURN; END IF;
  cap := app_private.ai_ceiling(m);
  pct := CASE WHEN cap > 0 THEN m.used_sar / cap * 100 ELSE 100 END;
  FOREACH t IN ARRAY s.alert_pcts LOOP
    IF pct >= t AND NOT t = ANY (m.alerted_pcts) THEN due := due || t; END IF;
  END LOOP;
  IF p_reached AND NOT 100 = ANY (m.alerted_pcts || due) THEN due := due || 100; END IF;
  IF cap > m.allowance_sar AND m.allowance_sar > 0 AND m.used_sar >= m.allowance_sar AND NOT 0 = ANY (m.alerted_pcts) THEN
    UPDATE public.app_ai_months SET alerted_pcts = alerted_pcts || 0 WHERE month = p_month;
    PERFORM app_private.ai_tell('ai_allowance:' || p_month,
      'This month''s AI allowance is used up',
      'انتهى رصيد الذكاء الاصطناعي المشمول في باقتك لهذا الشهر',
      'Further AI use is charged as extra, up to your ceiling of SAR ' || app_private.ai_money(cap) || '. Change the ceiling in Settings > AI use.',
      'ما يُستخدم بعد الآن يُحتسب استخداماً إضافياً حتى سقفك البالغ ' || app_private.ai_money(cap) || ' ريال. يمكن تعديل السقف من الإعدادات > استخدام الذكاء الاصطناعي.');
  END IF;
  IF cardinality(due) = 0 THEN RETURN; END IF;
  UPDATE public.app_ai_months SET alerted_pcts = alerted_pcts || due WHERE month = p_month;
  top := (SELECT max(x) FROM unnest(due) x);
  IF top >= 100 THEN
    PERFORM app_private.ai_tell('ai_budget:' || p_month || ':100',
      'AI has paused: this month''s ceiling is reached',
      'توقف الذكاء الاصطناعي: بلغ الاستخدام سقف هذا الشهر',
      'SAR ' || app_private.ai_money(m.used_sar) || ' of SAR ' || app_private.ai_money(cap) || ' used. The WhatsApp assistant hands chats to your team and background reading waits in its queue. Raise the ceiling in Settings > AI use, or AI resumes when the next month starts.',
      'استُخدم ' || app_private.ai_money(m.used_sar) || ' ريال من ' || app_private.ai_money(cap) || ' ريال. يحوّل مساعد واتساب المحادثات إلى فريقك، وتنتظر القراءة الآلية دورها. ارفع السقف من الإعدادات > استخدام الذكاء الاصطناعي، أو يعود العمل مع بداية الشهر القادم.');
  ELSE
    PERFORM app_private.ai_tell('ai_budget:' || p_month || ':' || top,
      'AI use has reached ' || top || '% of this month''s ceiling',
      'بلغ استخدام الذكاء الاصطناعي ' || top || '٪ من سقف هذا الشهر',
      'SAR ' || app_private.ai_money(m.used_sar) || ' of SAR ' || app_private.ai_money(cap) || ' used. At the ceiling, AI pauses until the ceiling is raised or the month ends.',
      'استُخدم ' || app_private.ai_money(m.used_sar) || ' ريال من ' || app_private.ai_money(cap) || ' ريال. عند بلوغ السقف يتوقف الذكاء الاصطناعي حتى يُرفع السقف أو يبدأ شهر جديد.');
  END IF;
END $$;

-- What a provider's refusal says: a key it no longer accepts, an account out of credit or over a
-- daily limit, or anything else.
CREATE FUNCTION app_private.ai_error_kind(p_error text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_error IS NULL THEN 'other'
    WHEN p_error ~* '(credit balance|insufficient[_ ]?(balance|quota|credit|funds)|exceeded your current quota|quota[_ ]exceeded|payment required|spend(ing)? limit|billing (hard )?limit|(^|HTTP\s*|status\s*:?\s*)402\M)'
      OR (p_error ~* '(^|HTTP\s*|status\s*:?\s*)429\M' AND p_error ~* '(per[ -]day|daily|requests per day|tokens per day|\mRPD\M)') THEN 'quota'
    WHEN p_error ~* '(authentication_error|permission_error|invalid[ _-]?(x-)?api[ _-]?key|incorrect api key|api key (is )?(invalid|revoked|disabled|expired)|(^|HTTP\s*|status\s*:?\s*)40[13]\M)' THEN 'rejected_key'
    ELSE 'other'
  END
$$;

-- A feature's breaker sees every finished call. A success closes it. A rejected key or an
-- exhausted account pauses at once, repeated failures after failure_limit, each with one alert;
-- a paused feature lets one call through at retry_at and stays paused, quietly, if it fails.
CREATE FUNCTION app_private.ai_breaker_observe(p_feature text, p_status text, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE f public.app_ai_features; err_kind text; reason text; wait interval; detail_en text; detail_ar text;
BEGIN
  SELECT * INTO f FROM public.app_ai_features WHERE key = p_feature FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_status = 'ok' THEN
    IF f.state = 'paused' AND f.paused_reason <> 'manual' THEN
      UPDATE public.app_ai_features SET state = 'on', paused_reason = NULL, paused_at = NULL, paused_detail = NULL, retry_at = NULL,
        probe_until = NULL, failures = 0, updated_at = now() WHERE key = f.key;
      UPDATE public.notifications SET read_at = now()
       WHERE kind = 'ai_billing' AND read_at IS NULL AND dedupe_key LIKE 'ai_paused:' || f.key || ':%';
    ELSIF f.failures > 0 THEN
      UPDATE public.app_ai_features SET failures = 0, updated_at = now() WHERE key = f.key;
    END IF;
    RETURN;
  END IF;
  err_kind := app_private.ai_error_kind(p_error);
  IF f.state = 'paused' THEN
    UPDATE public.app_ai_features SET failures = failures + 1, probe_until = NULL, updated_at = now(),
      retry_at = CASE WHEN f.paused_reason = 'manual' THEN NULL
                      WHEN f.paused_reason IN ('rejected_key', 'quota') THEN now() + interval '1 hour' ELSE now() + interval '30 minutes' END
     WHERE key = f.key;
    RETURN;
  END IF;
  IF err_kind = 'other' AND f.failures + 1 < f.failure_limit THEN
    UPDATE public.app_ai_features SET failures = failures + 1, updated_at = now() WHERE key = f.key;
    RETURN;
  END IF;
  reason := CASE WHEN err_kind = 'other' THEN 'failures' ELSE err_kind END;
  wait := CASE WHEN reason = 'failures' THEN interval '30 minutes' ELSE interval '1 hour' END;
  UPDATE public.app_ai_features SET state = 'paused', paused_reason = reason, paused_at = now(), paused_detail = left(p_error, 300),
    retry_at = now() + wait, probe_until = NULL, failures = failures + 1, updated_at = now() WHERE key = f.key;
  detail_en := CASE reason
    WHEN 'rejected_key' THEN 'The AI provider refused the key Wassel uses for your company. Contact Wassel support; the feature tries again every hour.'
    WHEN 'quota' THEN 'The AI provider''s account limit was reached. Contact Wassel support; the feature tries again every hour.'
    ELSE (f.failures + 1) || ' AI calls failed in a row. The feature tries again in 30 minutes, and you can resume it in Settings > AI use.' END;
  detail_ar := CASE reason
    WHEN 'rejected_key' THEN 'رفض مزوّد الذكاء الاصطناعي المفتاح الذي تستخدمه وصل لشركتك. تواصل مع دعم وصل؛ تُعاد المحاولة كل ساعة.'
    WHEN 'quota' THEN 'بلغ حساب مزوّد الذكاء الاصطناعي حدّه. تواصل مع دعم وصل؛ تُعاد المحاولة كل ساعة.'
    ELSE 'فشل ' || (f.failures + 1) || ' طلبات متتالية للذكاء الاصطناعي. تُعاد المحاولة بعد ٣٠ دقيقة، ويمكنك استئنافها من الإعدادات > استخدام الذكاء الاصطناعي.' END;
  PERFORM app_private.ai_tell('ai_paused:' || f.key || ':' || floor(extract(epoch FROM now()))::bigint,
    'AI paused: ' || f.label_en, 'توقف الذكاء الاصطناعي: ' || f.label_ar, detail_en, detail_ar);
END $$;

-- Frees the holds of calls that never reported back.
CREATE FUNCTION app_private.ai_release_expired(p_month date) RETURNS numeric
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE freed numeric;
BEGIN
  WITH gone AS (
    UPDATE public.app_ai_holds SET settled_at = now(), outcome = 'expired'
     WHERE month = p_month AND settled_at IS NULL AND expires_at < now() RETURNING amount_sar)
  SELECT coalesce(sum(amount_sar), 0) INTO freed FROM gone;
  IF freed > 0 THEN
    UPDATE public.app_ai_months SET held_sar = greatest(0, held_sar - freed), updated_at = now() WHERE month = p_month;
  END IF;
  RETURN freed;
END $$;

-- ---------------------------------------------------------------- the check before a call
-- Called by the server before every AI call, as the service role. Locks the month first and the
-- feature second (the ledger trigger takes them in the same order). Never raises for a refusal:
-- the answer says why, and the caller hands over or waits.
CREATE FUNCTION public.app_ai_reserve(p_feature text, p_call_site text, p_user_id uuid DEFAULT NULL,
  p_estimate_usd numeric DEFAULT NULL, p_meta jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE at_ts timestamptz := clock_timestamp(); m public.app_ai_months; f public.app_ai_features; hour_ts timestamptz;
  probe boolean := false; wassel boolean; est numeric; cap numeric; hold uuid; fkey text; person uuid := app_private.ai_person(p_user_id);
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only the server reserves AI budget' USING ERRCODE = 'WS403'; END IF;
  m := app_private.ai_month_open(app_private.ai_month_of(at_ts));
  PERFORM app_private.ai_release_expired(m.month);
  SELECT * INTO m FROM public.app_ai_months WHERE month = m.month;
  fkey := CASE WHEN EXISTS (SELECT 1 FROM public.app_ai_features WHERE key = p_feature) THEN p_feature ELSE 'other' END;
  SELECT * INTO f FROM public.app_ai_features WHERE key = fkey FOR UPDATE;

  IF f.state = 'paused' THEN
    IF f.paused_reason <> 'manual' AND f.retry_at <= at_ts AND (f.probe_until IS NULL OR f.probe_until <= at_ts) THEN
      probe := true;
    ELSE
      RETURN jsonb_build_object('ok', false, 'reason', 'feature_paused', 'feature', f.key, 'paused_reason', f.paused_reason, 'retry_at', f.retry_at);
    END IF;
  END IF;

  hour_ts := date_trunc('hour', at_ts);
  IF f.hour_start IS NOT DISTINCT FROM hour_ts AND f.hour_calls >= f.hourly_cap THEN
    PERFORM app_private.ai_tell('ai_hourly:' || f.key || ':' || to_char(hour_ts AT TIME ZONE 'UTC', 'YYYYMMDDHH24'),
      f.label_en || ' reached its limit of ' || f.hourly_cap || ' AI calls this hour',
      'بلغت «' || f.label_ar || '» حدّها من طلبات الذكاء الاصطناعي لهذه الساعة (' || f.hourly_cap || ')',
      'It continues next hour. A limit this high usually means something is repeating; check its recent activity in Settings > AI use.',
      'تستأنف في الساعة القادمة. بلوغ هذا الحد يعني غالباً أن شيئاً يتكرر؛ راجع نشاطها الأخير في الإعدادات > استخدام الذكاء الاصطناعي.');
    RETURN jsonb_build_object('ok', false, 'reason', 'hourly_cap', 'feature', f.key, 'retry_at', hour_ts + interval '1 hour');
  END IF;

  wassel := app_private.ai_is_wassel(person, coalesce(p_meta, '{}'::jsonb), at_ts);
  est := CASE WHEN wassel THEN 0
    ELSE round(coalesce(nullif(greatest(p_estimate_usd, 0), 0), f.reserve_usd) * m.usd_to_sar * (1 + m.margin_pct / 100), 4) END;
  cap := app_private.ai_ceiling(m);
  IF NOT wassel AND m.used_sar + m.held_sar + est > cap THEN
    UPDATE public.app_ai_months SET refused_calls = refused_calls + 1, reached_at = coalesce(reached_at, at_ts), updated_at = at_ts
     WHERE month = m.month;
    PERFORM app_private.ai_budget_alerts(m.month, true);
    RETURN jsonb_build_object('ok', false, 'reason', 'budget_reached', 'feature', f.key, 'month', m.month,
      'used_sar', round(m.used_sar, 2), 'ceiling_sar', round(cap, 2));
  END IF;

  UPDATE public.app_ai_features SET hour_start = hour_ts,
    hour_calls = CASE WHEN f.hour_start IS NOT DISTINCT FROM hour_ts THEN f.hour_calls + 1 ELSE 1 END,
    probe_until = CASE WHEN probe THEN at_ts + interval '10 minutes' ELSE probe_until END, updated_at = at_ts
   WHERE key = f.key;
  INSERT INTO public.app_ai_holds(month, feature, call_site, user_id, amount_sar, wassel, probe, created_at, expires_at)
  VALUES (m.month, f.key, left(coalesce(p_call_site, ''), 200), person, est, wassel, probe, at_ts, at_ts + interval '30 minutes')
  RETURNING id INTO hold;
  IF est > 0 THEN UPDATE public.app_ai_months SET held_sar = held_sar + est, updated_at = at_ts WHERE month = m.month; END IF;
  RETURN jsonb_build_object('ok', true, 'hold_id', hold, 'feature', f.key, 'month', m.month, 'probe', probe, 'wassel', wassel);
END $$;

-- A call the server reserved for and then did not make gives its hold back.
CREATE FUNCTION public.app_ai_release(p_hold_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE h public.app_ai_holds;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only the server releases AI budget' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO h FROM public.app_ai_holds WHERE id = p_hold_id;
  IF NOT FOUND OR h.settled_at IS NOT NULL THEN RETURN; END IF;
  PERFORM app_private.ai_month_open(h.month);
  UPDATE public.app_ai_holds SET settled_at = now(), outcome = 'released' WHERE id = h.id AND settled_at IS NULL;
  IF FOUND THEN
    UPDATE public.app_ai_months SET held_sar = greatest(0, held_sar - h.amount_sar), updated_at = now() WHERE month = h.month;
    IF h.probe THEN UPDATE public.app_ai_features SET probe_until = NULL WHERE key = h.feature; END IF;
  END IF;
END $$;

-- ---------------------------------------------------------------- the ledger counts
-- Runs after the cost is filled (ai_usage_cost_fill sorts first). Classifies the call, settles its
-- hold and adds it to the month. A bookkeeping trigger: it never fails the write; a row it could
-- not classify keeps bill_class empty and shows in the fleet report.
CREATE FUNCTION app_private.ai_usage_bill() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE h public.app_ai_holds; m public.app_ai_months; cls text; sar numeric; wassel boolean; target date; hold_ref uuid;
BEGIN
  BEGIN
    NEW.user_id := app_private.ai_person(NEW.user_id);
    NEW.feature := app_private.ai_feature_of(NEW.call_site, NEW.area, coalesce(NEW.meta, '{}'::jsonb));
    IF coalesce(NEW.meta->>'ai_hold_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      hold_ref := (NEW.meta->>'ai_hold_id')::uuid;
      SELECT month INTO target FROM public.app_ai_holds WHERE id = hold_ref;
      IF NOT FOUND THEN hold_ref := NULL; END IF;
    END IF;
    target := coalesce(target, app_private.ai_month_of(NEW.created_at));
    m := app_private.ai_month_open(target);
    IF m.closed_at IS NOT NULL THEN
      -- A call that reports after its month closed is counted in the open month instead.
      m := app_private.ai_month_open(app_private.ai_month_of(now()));
    END IF;
    IF hold_ref IS NOT NULL THEN SELECT * INTO h FROM public.app_ai_holds WHERE id = hold_ref FOR UPDATE; END IF;
    wassel := coalesce(h.wassel, app_private.ai_is_wassel(NEW.user_id, coalesce(NEW.meta, '{}'::jsonb), NEW.created_at));
    cls := CASE WHEN NEW.provider = 'runner' THEN 'blocked'
                WHEN NEW.status = 'error' THEN 'failed'
                WHEN wassel THEN 'wassel'
                WHEN NOT NEW.cost_known OR NEW.cost_usd IS NULL THEN 'unknown'
                ELSE 'billable' END;
    sar := CASE WHEN cls = 'billable' THEN round(NEW.cost_usd * m.usd_to_sar * (1 + m.margin_pct / 100), 4) END;
    NEW.bill_month := m.month; NEW.bill_class := cls; NEW.billed_sar := sar; NEW.hold_id := h.id;
    UPDATE public.app_ai_months SET
      used_sar = used_sar + coalesce(sar, 0),
      used_cost_usd = used_cost_usd + CASE WHEN cls = 'billable' THEN NEW.cost_usd ELSE 0 END,
      held_sar = greatest(0, held_sar - CASE WHEN h.id IS NOT NULL AND h.settled_at IS NULL AND h.month = m.month THEN h.amount_sar ELSE 0 END),
      billable_calls = billable_calls + (cls = 'billable')::int,
      failed_calls = failed_calls + (cls = 'failed')::int,
      unknown_calls = unknown_calls + (cls = 'unknown')::int,
      wassel_calls = wassel_calls + (cls = 'wassel')::int,
      wassel_cost_usd = wassel_cost_usd + CASE WHEN cls = 'wassel' THEN coalesce(NEW.cost_usd, 0) ELSE 0 END,
      updated_at = now()
     WHERE month = m.month;
    IF h.id IS NOT NULL AND h.settled_at IS NOT NULL AND h.outcome = 'settled' THEN
      NULL; -- a second report of the same call: counted, the hold is already settled
    ELSIF h.id IS NOT NULL AND h.settled_at IS NULL AND h.month <> m.month THEN
      UPDATE public.app_ai_months SET held_sar = greatest(0, held_sar - h.amount_sar) WHERE month = h.month;
    END IF;
    IF h.id IS NOT NULL THEN
      UPDATE public.app_ai_holds SET settled_at = coalesce(settled_at, now()), outcome = coalesce(outcome, 'settled'), usage_id = coalesce(usage_id, NEW.id)
       WHERE id = h.id;
    END IF;
    PERFORM app_private.ai_breaker_observe(NEW.feature, NEW.status, NEW.error);
    IF cls = 'billable' THEN PERFORM app_private.ai_budget_alerts(m.month); END IF;
    IF cls = 'blocked' AND NOT EXISTS (SELECT 1 FROM public.system_alerts WHERE kind = 'ai_runner_blocked' AND resolved_at IS NULL) THEN
      INSERT INTO public.system_alerts(kind, severity, detail) VALUES ('ai_runner_blocked', 'error',
        jsonb_build_object('call_site', NEW.call_site, 'model', NEW.model, 'at', NEW.created_at));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'ai_usage_bill: % (%)', SQLERRM, SQLSTATE;
    NEW.bill_class := NULL; NEW.billed_sar := NULL;
  END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ai_usage_zz_bill ON public.ai_usage;
CREATE TRIGGER ai_usage_zz_bill BEFORE INSERT ON public.ai_usage FOR EACH ROW EXECUTE FUNCTION app_private.ai_usage_bill();

-- A price entered later reprices calls of unknown cost: in an open month they become billable
-- and count; a closed month is never rewritten.
CREATE FUNCTION app_private.ai_usage_rebill() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months; sar numeric;
BEGIN
  IF NEW.bill_month IS NULL OR NEW.bill_class IS NULL OR NEW.bill_class NOT IN ('billable', 'unknown') THEN RETURN NEW; END IF;
  BEGIN
    SELECT * INTO m FROM public.app_ai_months WHERE month = NEW.bill_month FOR UPDATE;
    IF NOT FOUND OR m.closed_at IS NOT NULL THEN RETURN NEW; END IF;
    sar := CASE WHEN NEW.cost_known AND NEW.cost_usd IS NOT NULL THEN round(NEW.cost_usd * m.usd_to_sar * (1 + m.margin_pct / 100), 4) END;
    UPDATE public.app_ai_months SET
      used_sar = used_sar - coalesce(OLD.billed_sar, 0) + coalesce(sar, 0),
      used_cost_usd = used_cost_usd - CASE WHEN OLD.bill_class = 'billable' THEN coalesce(OLD.cost_usd, 0) ELSE 0 END
                      + CASE WHEN sar IS NOT NULL THEN NEW.cost_usd ELSE 0 END,
      billable_calls = billable_calls - (OLD.bill_class = 'billable')::int + (sar IS NOT NULL)::int,
      unknown_calls = unknown_calls - (OLD.bill_class = 'unknown')::int + (sar IS NULL)::int,
      updated_at = now()
     WHERE month = m.month;
    NEW.bill_class := CASE WHEN sar IS NULL THEN 'unknown' ELSE 'billable' END;
    NEW.billed_sar := sar;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'ai_usage_rebill: % (%)', SQLERRM, SQLSTATE;
  END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ai_usage_zz_rebill ON public.ai_usage;
CREATE TRIGGER ai_usage_zz_rebill BEFORE UPDATE OF cost_usd, cost_known ON public.ai_usage
  FOR EACH ROW WHEN (OLD.cost_usd IS DISTINCT FROM NEW.cost_usd OR OLD.cost_known IS DISTINCT FROM NEW.cost_known)
  EXECUTE FUNCTION app_private.ai_usage_rebill();

-- ---------------------------------------------------------------- the runner never serves a company
-- The runner spends a Claude subscription, which may never answer another company's requests.
-- Its queue takes nothing here, whatever a setting says.
CREATE FUNCTION app_private.runner_refused() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ BEGIN
  RAISE EXCEPTION 'runner_blocked: a Claude subscription never serves a company''s requests' USING ERRCODE = 'WS403';
END $$;
DO $runner$ BEGIN
  IF to_regclass('public.claude_jobs') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS aa_runner_refused ON public.claude_jobs;
    CREATE TRIGGER aa_runner_refused BEFORE INSERT ON public.claude_jobs FOR EACH ROW EXECUTE FUNCTION app_private.runner_refused();
  END IF;
END $runner$;

-- ---------------------------------------------------------------- what people see
-- Work waiting in a queue for AI budget, by feature. 20261103800100_ai_budget_waits fills it in.
CREATE FUNCTION app_private.ai_waiting() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT '{}'::jsonb $$;

CREATE FUNCTION app_private.ai_can_view() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT app_private.has('technical', 'ai.usage_view') OR app_private.has('technical', 'ai.usage_manage') $$;

-- The month's use by feature, person and day, against the allowance and the ceiling. Features,
-- never suppliers, models or Wassel's cost. Reads only.
CREATE FUNCTION public.app_ai_usage(p_month date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE manage boolean := app_private.has('technical', 'ai.usage_manage'); pay boolean := app_private.has('technical', 'ai.billing_pay');
  zone text := app_private.ai_zone(); cur date := app_private.ai_month_of(now()); mon date;
  m public.app_ai_months; s public.app_ai_billing_settings; p public.app_ai_plans; cap numeric; inv public.app_ai_invoices;
BEGIN
  IF NOT app_private.ai_can_view() THEN RAISE EXCEPTION 'Permission required: AI use' USING ERRCODE = 'WS403'; END IF;
  mon := coalesce(date_trunc('month', p_month)::date, cur);
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  m := app_private.ai_month_view(mon);
  SELECT * INTO p FROM public.app_ai_plans WHERE key = m.plan_key;
  SELECT * INTO inv FROM public.app_ai_invoices WHERE month = mon;
  cap := CASE WHEN mon = cur THEN app_private.ai_ceiling(m) END;
  RETURN jsonb_build_object(
    'month', mon, 'current_month', cur, 'is_current', mon = cur, 'closed', m.closed_at IS NOT NULL, 'time_zone', zone,
    'plan', jsonb_build_object('key', m.plan_key, 'label_ar', p.label_ar, 'label_en', p.label_en),
    'allowance_sar', m.allowance_sar,
    'ceiling_sar', round(cap, 2),
    'admin_ceiling_sar', coalesce(s.ceiling_sar, m.allowance_sar),
    'ceiling_is_allowance', s.ceiling_sar IS NULL,
    'prepaid_sar', round(app_private.ai_prepaid_available(cur), 2),
    'used_sar', round(m.used_sar, 2),
    'held_sar', round(m.held_sar, 2),
    'remaining_sar', CASE WHEN cap IS NOT NULL THEN greatest(0, round(cap - m.used_sar - m.held_sar, 2)) END,
    'over_sar', greatest(0, round(m.used_sar - m.allowance_sar, 2)),
    'reached_at', m.reached_at, 'vat_pct', m.vat_pct,
    'waiting', CASE WHEN mon = cur THEN app_private.ai_waiting() ELSE '{}'::jsonb END,
    'calls', jsonb_build_object('billable', m.billable_calls, 'failed', m.failed_calls, 'unknown', m.unknown_calls,
      'free', m.wassel_calls, 'refused', m.refused_calls),
    'features', (SELECT coalesce(jsonb_agg(jsonb_build_object('key', f.key, 'label_ar', f.label_ar, 'label_en', f.label_en,
        'state', f.state, 'paused_reason', f.paused_reason, 'paused_at', f.paused_at, 'retry_at', f.retry_at,
        'calls', coalesce(u.calls, 0), 'sar', round(coalesce(u.sar, 0), 2), 'failed', coalesce(u.failed, 0)) ORDER BY f.sort_order), '[]'::jsonb)
      FROM public.app_ai_features f
      LEFT JOIN (SELECT a.feature, count(*) AS calls, sum(a.billed_sar) AS sar, count(*) FILTER (WHERE a.bill_class = 'failed') AS failed
                   FROM public.ai_usage a WHERE a.bill_month = mon GROUP BY a.feature) u ON u.feature = f.key
     WHERE coalesce(u.calls, 0) > 0 OR f.state = 'paused'),
    'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', x.user_id, 'name_ar', x.name_ar, 'name_en', x.name_en,
        'calls', x.calls, 'sar', round(x.sar, 2)) ORDER BY x.sar DESC NULLS LAST, x.calls DESC), '[]'::jsonb)
      FROM (SELECT a.user_id, u.name_ar, u.name_en, count(*) AS calls, coalesce(sum(a.billed_sar), 0) AS sar
              FROM public.ai_usage a LEFT JOIN public.users u ON u.id = a.user_id
             WHERE a.bill_month = mon GROUP BY a.user_id, u.name_ar, u.name_en) x),
    'days', (SELECT coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'calls', d.calls, 'sar', round(d.sar, 2)) ORDER BY d.day), '[]'::jsonb)
      FROM (SELECT (a.created_at AT TIME ZONE zone)::date AS day, count(*) AS calls, coalesce(sum(a.billed_sar), 0) AS sar
              FROM public.ai_usage a WHERE a.bill_month = mon GROUP BY 1) d),
    'months', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', mm.month, 'used_sar', round(mm.used_sar, 2), 'allowance_sar', mm.allowance_sar,
        'closed', mm.closed_at IS NOT NULL, 'invoice', CASE WHEN i.id IS NOT NULL THEN jsonb_build_object('id', i.id, 'number', i.number,
          'status', i.status, 'total_sar', i.total_sar, 'due_on', i.due_on) END) ORDER BY mm.month DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.app_ai_months ORDER BY month DESC LIMIT 12) mm LEFT JOIN public.app_ai_invoices i ON i.month = mm.month),
    'invoice', CASE WHEN inv.id IS NOT NULL THEN jsonb_build_object('id', inv.id, 'number', inv.number, 'status', inv.status,
      'net_sar', inv.net_sar, 'vat_sar', inv.vat_sar, 'total_sar', inv.total_sar, 'due_on', inv.due_on) END,
    'open_invoices', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'number', i.number, 'month', i.month, 'total_sar', i.total_sar,
        'due_on', i.due_on) ORDER BY i.month), '[]'::jsonb) FROM public.app_ai_invoices i WHERE i.status = 'issued'),
    'can_manage', manage, 'can_pay', pay,
    'topup', jsonb_build_object('min_sar', s.topup_min_sar, 'max_sar', s.topup_max_sar),
    'settings', CASE WHEN manage THEN jsonb_build_object('ceiling_sar', s.ceiling_sar, 'alert_pcts', to_jsonb(s.alert_pcts),
      'alert_user_ids', to_jsonb(s.alert_user_ids), 'version', s.version,
      'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name_ar', u.name_ar, 'name_en', u.name_en) ORDER BY u.name_ar), '[]'::jsonb)
                   FROM public.users u WHERE u.is_active)) END);
END $$;

-- Each AI action of the month and what it cost, newest first, a page at a time. Reads only.
CREATE FUNCTION public.app_ai_usage_actions(p_month date DEFAULT NULL, p_feature text DEFAULT NULL, p_user_id uuid DEFAULT NULL,
  p_before timestamptz DEFAULT NULL, p_before_id uuid DEFAULT NULL, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE mon date; lim integer := least(greatest(coalesce(p_limit, 50), 1), 200);
BEGIN
  IF NOT app_private.ai_can_view() THEN RAISE EXCEPTION 'Permission required: AI use' USING ERRCODE = 'WS403'; END IF;
  mon := coalesce(date_trunc('month', p_month)::date, app_private.ai_month_of(now()));
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'at', r.created_at, 'feature', r.feature,
      'feature_ar', f.label_ar, 'feature_en', f.label_en, 'user_id', r.user_id, 'name_ar', u.name_ar, 'name_en', u.name_en,
      'operation', r.operation, 'class', r.bill_class, 'sar', round(r.billed_sar, 4)) ORDER BY r.created_at DESC, r.id DESC), '[]'::jsonb)
    FROM (SELECT a.* FROM public.ai_usage a
           WHERE a.bill_month = mon
             AND (p_feature IS NULL OR a.feature = p_feature)
             AND (p_user_id IS NULL OR a.user_id = p_user_id)
             AND (p_before IS NULL OR (a.created_at, a.id) < (p_before, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
           ORDER BY a.created_at DESC, a.id DESC LIMIT lim) r
    LEFT JOIN public.app_ai_features f ON f.key = r.feature
    LEFT JOIN public.users u ON u.id = r.user_id);
END $$;

-- The admins' part: the ceiling (empty = the plan's allowance) and who is told at which share.
CREATE FUNCTION public.app_ai_settings_save(p_ceiling_sar numeric, p_alert_pcts integer[], p_alert_user_ids uuid[], p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE s public.app_ai_billing_settings;
  pcts integer[] := coalesce((SELECT array_agg(DISTINCT x ORDER BY x) FROM unnest(p_alert_pcts) x), '{}'::integer[]);
  ids uuid[] := coalesce((SELECT array_agg(DISTINCT x) FROM unnest(p_alert_user_ids) x), '{}'::uuid[]);
BEGIN
  IF NOT app_private.has('technical', 'ai.usage_manage') THEN RAISE EXCEPTION 'Permission required: AI ceiling and alerts' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id FOR UPDATE;
  IF s.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'version_mismatch' USING ERRCODE = 'WS409'; END IF;
  IF p_ceiling_sar IS NOT NULL AND (p_ceiling_sar < 0 OR p_ceiling_sar > 10000000 OR p_ceiling_sar <> round(p_ceiling_sar, 2)) THEN
    RAISE EXCEPTION 'The ceiling is 0 to 10,000,000 riyals, to the halala' USING ERRCODE = 'WS422';
  END IF;
  IF cardinality(pcts) > 5 OR EXISTS (SELECT 1 FROM unnest(pcts) x WHERE x NOT BETWEEN 1 AND 100) THEN
    RAISE EXCEPTION 'Choose up to five alert shares from 1 to 100 percent' USING ERRCODE = 'WS422';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(ids) x WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = x AND u.is_active)) THEN
    RAISE EXCEPTION 'Choose active people only' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_ai_billing_settings SET ceiling_sar = p_ceiling_sar, alert_pcts = pcts, alert_user_ids = ids,
    version = version + 1, updated_at = now(), updated_by = app_private.app_user_id()
   WHERE id;
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (app_private.app_user_id(), app_private.workspace_of_kind('technical'), 'ai_billing_settings_save',
    jsonb_build_object('version', s.version + 1, 'ceiling_from', s.ceiling_sar, 'ceiling_to', p_ceiling_sar,
      'alerts_from', to_jsonb(s.alert_pcts), 'alerts_to', to_jsonb(pcts), 'people_to', cardinality(ids)));
  RETURN public.app_ai_usage(NULL);
END $$;

-- Pause a feature by hand, or resume one the breaker or a person paused.
CREATE FUNCTION public.app_ai_feature_set(p_feature text, p_on boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE f public.app_ai_features;
BEGIN
  IF NOT app_private.has('technical', 'ai.usage_manage') THEN RAISE EXCEPTION 'Permission required: AI ceiling and alerts' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO f FROM public.app_ai_features WHERE key = p_feature FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No such AI feature' USING ERRCODE = 'WS422'; END IF;
  IF p_on THEN
    UPDATE public.app_ai_features SET state = 'on', paused_reason = NULL, paused_at = NULL, paused_detail = NULL, retry_at = NULL,
      probe_until = NULL, failures = 0, updated_at = now() WHERE key = f.key;
    UPDATE public.notifications SET read_at = now() WHERE kind = 'ai_billing' AND read_at IS NULL AND dedupe_key LIKE 'ai_paused:' || f.key || ':%';
  ELSE
    UPDATE public.app_ai_features SET state = 'paused', paused_reason = 'manual', paused_at = now(), paused_detail = NULL, retry_at = NULL,
      probe_until = NULL, updated_at = now() WHERE key = f.key;
  END IF;
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (app_private.app_user_id(), app_private.workspace_of_kind('technical'), 'ai_feature_set',
    jsonb_build_object('feature', f.key, 'on', p_on, 'was', f.state, 'was_reason', f.paused_reason));
  RETURN public.app_ai_usage(NULL);
END $$;

-- What a big job is likely to cost, from what this feature's calls cost here lately, or from its
-- per-call hold when it has no history. The screen shows it and asks before starting.
CREATE FUNCTION public.app_ai_estimate(p_feature text, p_units integer DEFAULT 1) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE f public.app_ai_features; m public.app_ai_months; n integer := greatest(coalesce(p_units, 1), 1); seen integer; avg_sar numeric;
  per numeric; basis text; cap numeric; remaining numeric;
BEGIN
  IF NOT app_private.is_authorized_actor() THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO f FROM public.app_ai_features WHERE key = p_feature;
  IF NOT FOUND THEN RAISE EXCEPTION 'No such AI feature' USING ERRCODE = 'WS422'; END IF;
  m := app_private.ai_month_view(app_private.ai_month_of(now()));
  SELECT count(*), avg(billed_sar) INTO seen, avg_sar FROM public.ai_usage
   WHERE feature = f.key AND bill_class = 'billable' AND created_at > now() - interval '60 days';
  IF seen >= 5 THEN per := avg_sar; basis := 'history';
  ELSE per := f.reserve_usd * m.usd_to_sar * (1 + m.margin_pct / 100); basis := 'limit'; END IF;
  cap := app_private.ai_ceiling(m);
  remaining := greatest(0, cap - m.used_sar - m.held_sar);
  RETURN jsonb_build_object('feature', f.key, 'label_ar', f.label_ar, 'label_en', f.label_en, 'units', n, 'basis', basis, 'calls_seen', seen,
    'per_unit_sar', round(per, 4), 'estimate_sar', round(per * n, 2), 'fits', per * n <= remaining, 'paused', f.state = 'paused',
    'remaining_sar', CASE WHEN app_private.ai_can_view() THEN round(remaining, 2) END);
END $$;

-- An AI invoice as its document shows it.
CREATE FUNCTION public.app_ai_invoice(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE i public.app_ai_invoices; m public.app_ai_months;
BEGIN
  IF NOT app_private.ai_can_view() THEN RAISE EXCEPTION 'Permission required: AI use' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO i FROM public.app_ai_invoices WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'No such invoice' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO m FROM public.app_ai_months WHERE month = i.month;
  RETURN jsonb_build_object('id', i.id, 'number', i.number, 'month', i.month, 'status', i.status, 'issued_at', i.issued_at, 'due_on', i.due_on,
    'currency', i.currency, 'net_sar', i.net_sar, 'vat_pct', i.vat_pct, 'vat_sar', i.vat_sar, 'total_sar', i.total_sar, 'lines', i.lines,
    'issuer', i.issuer, 'buyer', i.buyer, 'connector_status', i.connector_status, 'connector_url', i.connector_url,
    'paid_at', i.paid_at, 'paid_method', i.paid_method,
    'statement', app_private.ai_client_statement(m.summary),
    'can_pay', app_private.has('technical', 'ai.billing_pay') AND i.status = 'issued');
END $$;

-- A person's own open AI notices, for the header.
CREATE FUNCTION public.app_ai_notices() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$ SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'title_ar', n.title_ar, 'title_en', n.title_en, 'body_ar', n.body_ar, 'body_en', n.body_en,
        'url', n.url, 'created_at', n.created_at) ORDER BY n.created_at DESC), '[]'::jsonb)
    FROM public.notifications n
   WHERE n.user_id = app_private.app_user_id() AND n.kind = 'ai_billing' AND n.read_at IS NULL $$;

CREATE FUNCTION public.app_ai_notice_read(p_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$ UPDATE public.notifications SET read_at = now()
   WHERE id = p_id AND user_id = app_private.app_user_id() AND kind = 'ai_billing' AND read_at IS NULL $$;

-- ---------------------------------------------------------------- month close and invoices
-- The month as Wassel bills it: at cost and with the margin, by feature, person and supplier.
CREATE FUNCTION app_private.ai_month_figures(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months; p public.app_ai_plans; beyond numeric; prepaid numeric; from_prepaid numeric; postpaid numeric; vat numeric;
BEGIN
  m := app_private.ai_month_view(p_month);
  SELECT * INTO p FROM public.app_ai_plans WHERE key = m.plan_key;
  beyond := greatest(0, round(m.used_sar - m.allowance_sar, 2));
  prepaid := app_private.ai_prepaid_available(p_month);
  from_prepaid := round(least(beyond, prepaid), 2);
  postpaid := round(beyond - from_prepaid, 2);
  vat := round(postpaid * m.vat_pct / 100, 2);
  RETURN jsonb_build_object('month', p_month, 'plan_key', m.plan_key, 'plan_label_ar', p.label_ar, 'plan_label_en', p.label_en,
    'allowance_sar', m.allowance_sar, 'used_sar', round(m.used_sar, 2), 'over_sar', beyond, 'prepaid_sar', from_prepaid,
    'extra_sar', postpaid, 'vat_pct', m.vat_pct, 'vat_sar', vat, 'total_sar', postpaid + vat,
    'margin_pct', m.margin_pct, 'usd_to_sar', m.usd_to_sar, 'cost_usd', round(m.used_cost_usd, 6),
    'calls', jsonb_build_object('billable', m.billable_calls, 'failed', m.failed_calls, 'unknown', m.unknown_calls,
      'free', m.wassel_calls, 'refused', m.refused_calls),
    'wassel_cost_usd', round(m.wassel_cost_usd, 6),
    'by_feature', (SELECT coalesce(jsonb_agg(jsonb_build_object('feature', x.feature, 'label_ar', f.label_ar, 'label_en', f.label_en,
        'calls', x.calls, 'sar', round(x.sar, 2), 'cost_usd', round(x.cost, 6)) ORDER BY x.sar DESC NULLS LAST), '[]'::jsonb)
      FROM (SELECT a.feature, count(*) AS calls, coalesce(sum(a.billed_sar), 0) AS sar,
                   coalesce(sum(a.cost_usd) FILTER (WHERE a.bill_class = 'billable'), 0) AS cost
              FROM public.ai_usage a WHERE a.bill_month = p_month GROUP BY a.feature) x
      LEFT JOIN public.app_ai_features f ON f.key = x.feature),
    'by_person', (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', x.user_id, 'name_ar', u.name_ar, 'name_en', u.name_en,
        'calls', x.calls, 'sar', round(x.sar, 2)) ORDER BY x.sar DESC NULLS LAST), '[]'::jsonb)
      FROM (SELECT a.user_id, count(*) AS calls, coalesce(sum(a.billed_sar), 0) AS sar
              FROM public.ai_usage a WHERE a.bill_month = p_month GROUP BY a.user_id) x
      LEFT JOIN public.users u ON u.id = x.user_id),
    'by_supplier', (SELECT coalesce(jsonb_agg(jsonb_build_object('provider', a.provider, 'model', a.model, 'calls', a.calls,
        'billable_calls', a.billable, 'unknown_calls', a.unknown, 'cost_usd', round(a.cost, 6)) ORDER BY a.provider, a.model), '[]'::jsonb)
      FROM (SELECT provider, model, count(*) AS calls, count(*) FILTER (WHERE bill_class = 'billable') AS billable,
                   count(*) FILTER (WHERE bill_class = 'unknown') AS unknown,
                   coalesce(sum(cost_usd) FILTER (WHERE bill_class IN ('billable', 'wassel')), 0) AS cost
              FROM public.ai_usage WHERE bill_month = p_month GROUP BY provider, model) a),
    'unclassified', (SELECT count(*) FROM public.ai_usage WHERE bill_class IS NULL
      AND created_at >= app_private.ai_month_start(p_month) AND created_at < app_private.ai_month_end(p_month)));
END $$;

-- What the client sees of a statement: no supplier, model, cost or margin.
CREATE FUNCTION app_private.ai_client_statement(p_summary jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_summary IS NULL THEN NULL ELSE
    (p_summary - 'margin_pct' - 'usd_to_sar' - 'cost_usd' - 'wassel_cost_usd' - 'by_supplier' - 'unclassified')
    || jsonb_build_object('by_feature', (SELECT coalesce(jsonb_agg(e - 'cost_usd'), '[]'::jsonb) FROM jsonb_array_elements(p_summary->'by_feature') e))
  END
$$;

-- Wassel closes a month once it is over and late calls have reported: the statement is frozen,
-- prepaid credit pays for use beyond the allowance first, and what is left is invoiced with VAT.
CREATE FUNCTION public.app_ai_month_close(p_month date, p_force boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months; s public.app_ai_billing_settings; fig jsonb; open_holds integer; num text; inv uuid;
  extra numeric; prepaid numeric; month_label_en text; month_label_ar text;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel closes an AI month' USING ERRCODE = 'WS403'; END IF;
  IF p_month IS NULL OR p_month <> date_trunc('month', p_month)::date THEN RAISE EXCEPTION 'Pass the first day of a month' USING ERRCODE = 'WS422'; END IF;
  IF now() < app_private.ai_month_end(p_month) THEN RAISE EXCEPTION 'The month is not over' USING ERRCODE = 'WS422'; END IF;
  IF NOT p_force AND now() < app_private.ai_month_end(p_month) + interval '2 days' THEN
    RAISE EXCEPTION 'Wait two days after the month so late calls are counted' USING ERRCODE = 'WS422';
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_ai_months WHERE month < p_month AND closed_at IS NULL) THEN
    RAISE EXCEPTION 'Close the earlier months first' USING ERRCODE = 'WS409';
  END IF;
  m := app_private.ai_month_open(p_month);
  IF m.closed_at IS NOT NULL THEN RETURN m.summary || jsonb_build_object('already_closed', true); END IF;
  PERFORM app_private.ai_release_expired(p_month);
  SELECT count(*) INTO open_holds FROM public.app_ai_holds WHERE month = p_month AND settled_at IS NULL;
  IF open_holds > 0 AND NOT p_force THEN RAISE EXCEPTION 'AI calls of that month are still running' USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_ai_holds SET settled_at = now(), outcome = 'released' WHERE month = p_month AND settled_at IS NULL;
  UPDATE public.app_ai_months SET held_sar = 0 WHERE month = p_month;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  fig := app_private.ai_month_figures(p_month);
  prepaid := (fig->>'prepaid_sar')::numeric;
  extra := (fig->>'extra_sar')::numeric;
  IF prepaid > 0 THEN
    INSERT INTO public.app_ai_credit(kind, amount_sar, month, note) VALUES ('applied', -prepaid, p_month, 'AI use beyond the allowance');
  END IF;
  month_label_en := to_char(p_month, 'FMMonth YYYY');
  month_label_ar := to_char(p_month, 'MM/YYYY');
  IF extra > 0 THEN
    num := coalesce(s.invoice_prefix, 'AI') || '-' || to_char(p_month, 'YYYYMM');
    INSERT INTO public.app_ai_invoices(number, month, due_on, net_sar, vat_pct, vat_sar, total_sar, lines, issuer, buyer, connector, connector_status)
    VALUES (num, p_month, (now() AT TIME ZONE app_private.ai_zone())::date + s.payment_terms_days, extra, (fig->>'vat_pct')::numeric,
      (fig->>'vat_sar')::numeric, (fig->>'total_sar')::numeric,
      jsonb_build_array(jsonb_build_object(
        'description_en', 'AI use beyond the ' || (fig->>'plan_label_en') || ' allowance, ' || month_label_en,
        'description_ar', 'استخدام الذكاء الاصطناعي بعد رصيد ' || (fig->>'plan_label_ar') || '، ' || month_label_ar,
        'quantity', 1, 'unit_sar', extra, 'net_sar', extra)),
      s.issuer, s.buyer, s.invoice_connector, CASE WHEN s.invoice_connector = 'none' THEN 'not_connected' ELSE 'pending' END)
    RETURNING id INTO inv;
    fig := fig || jsonb_build_object('invoice_id', inv, 'invoice_number', num);
    PERFORM app_private.ai_tell('ai_invoice:' || p_month,
      'AI invoice ' || num || ': SAR ' || app_private.ai_money((fig->>'total_sar')::numeric) || ' due',
      'فاتورة الذكاء الاصطناعي ' || num || ': ' || app_private.ai_money((fig->>'total_sar')::numeric) || ' ريال مستحقة',
      'AI use in ' || month_label_en || ' went beyond the plan allowance by SAR ' || app_private.ai_money(extra) || ', plus VAT. The invoice and the statement are in Settings > AI use.',
      'تجاوز استخدام الذكاء الاصطناعي في ' || month_label_ar || ' رصيد الباقة بمبلغ ' || app_private.ai_money(extra) || ' ريال، تضاف إليه ضريبة القيمة المضافة. الفاتورة والكشف في الإعدادات > استخدام الذكاء الاصطناعي.');
  END IF;
  UPDATE public.app_ai_months SET closed_at = now(), summary = fig, updated_at = now() WHERE month = p_month;
  DELETE FROM public.app_ai_holds WHERE settled_at IS NOT NULL AND month < (p_month - interval '1 month')::date;
  RETURN fig;
END $$;

-- ---------------------------------------------------------------- payments and credit
-- The server starts a card payment after checking the person's ai.billing_pay. A top-up carries
-- VAT on top of the credit it buys; an invoice is paid at its total.
CREATE FUNCTION public.app_ai_payment_start(p_purpose text, p_amount_sar numeric, p_invoice_id uuid, p_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE s public.app_ai_billing_settings; i public.app_ai_invoices; amount numeric; vat numeric; pay_id uuid; rate numeric;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only the server starts a payment' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  IF p_purpose = 'topup' THEN
    IF p_amount_sar IS NULL OR p_amount_sar <> round(p_amount_sar, 2) OR p_amount_sar < s.topup_min_sar OR p_amount_sar > s.topup_max_sar THEN
      RAISE EXCEPTION 'A top-up is % to % riyals', s.topup_min_sar, s.topup_max_sar USING ERRCODE = 'WS422';
    END IF;
    rate := (app_private.ai_month_view(app_private.ai_month_of(now()))).vat_pct;
    amount := p_amount_sar; vat := round(amount * rate / 100, 2);
    INSERT INTO public.app_ai_payments(purpose, amount_sar, vat_sar, total_sar, created_by) VALUES ('topup', amount, vat, amount + vat, p_user_id) RETURNING app_ai_payments.id INTO pay_id;
  ELSIF p_purpose = 'invoice' THEN
    SELECT * INTO i FROM public.app_ai_invoices WHERE app_ai_invoices.id = p_invoice_id FOR UPDATE;
    IF NOT FOUND OR i.status <> 'issued' THEN RAISE EXCEPTION 'That invoice is not open' USING ERRCODE = 'WS409'; END IF;
    INSERT INTO public.app_ai_payments(purpose, invoice_id, amount_sar, vat_sar, total_sar, created_by)
    VALUES ('invoice', i.id, i.net_sar, i.vat_sar, i.total_sar, p_user_id) RETURNING app_ai_payments.id INTO pay_id;
    amount := i.net_sar; vat := i.vat_sar;
  ELSE
    RAISE EXCEPTION 'Unknown payment' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('id', pay_id, 'purpose', p_purpose, 'amount_sar', amount, 'vat_sar', vat, 'total_sar', amount + vat,
    'amount_halalas', round((amount + vat) * 100)::bigint, 'currency', 'SAR', 'invoice_number', i.number);
END $$;

CREATE FUNCTION public.app_ai_payment_link(p_id uuid, p_provider_invoice_id text, p_pay_url text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only the server links a payment' USING ERRCODE = 'WS403'; END IF;
  UPDATE public.app_ai_payments SET provider_invoice_id = p_provider_invoice_id, pay_url = p_pay_url WHERE id = p_id AND status = 'started';
  IF NOT FOUND THEN RAISE EXCEPTION 'No such payment waiting' USING ERRCODE = 'WS409'; END IF;
END $$;

-- The provider confirmed the payment (the server read it back from the provider, never from the
-- browser). The amount must match to the halala. A top-up raises the ceiling at once.
CREATE FUNCTION public.app_ai_payment_paid(p_id uuid, p_provider_payment_id text, p_amount_halalas bigint) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE pay public.app_ai_payments; i public.app_ai_invoices; cap numeric;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only the server records a payment' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO pay FROM public.app_ai_payments WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No such payment' USING ERRCODE = 'WS422'; END IF;
  IF pay.status = 'paid' THEN RETURN jsonb_build_object('ok', true, 'already', true, 'purpose', pay.purpose); END IF;
  IF p_amount_halalas IS DISTINCT FROM round(pay.total_sar * 100)::bigint THEN
    RAISE EXCEPTION 'amount_mismatch: the provider reports % halalas for a payment of %', p_amount_halalas, round(pay.total_sar * 100)::bigint USING ERRCODE = 'WS409';
  END IF;
  UPDATE public.app_ai_payments SET status = 'paid', provider_payment_id = p_provider_payment_id, paid_at = now(), failed_reason = NULL WHERE id = pay.id;
  IF pay.purpose = 'topup' THEN
    INSERT INTO public.app_ai_credit(kind, amount_sar, payment_id, note) VALUES ('topup', pay.amount_sar, pay.id, 'Card top-up');
    cap := app_private.ai_ceiling(app_private.ai_month_view(app_private.ai_month_of(now())));
    PERFORM app_private.ai_tell('ai_topup:' || pay.id,
      'AI credit added: SAR ' || app_private.ai_money(pay.amount_sar),
      'أضيف رصيد للذكاء الاصطناعي: ' || app_private.ai_money(pay.amount_sar) || ' ريال',
      'This month''s ceiling is now SAR ' || app_private.ai_money(cap) || '. Unused credit stays for next month.',
      'أصبح سقف هذا الشهر ' || app_private.ai_money(cap) || ' ريال. يبقى الرصيد غير المستخدم للشهر القادم.');
  ELSE
    UPDATE public.app_ai_invoices SET status = 'paid', paid_at = now(), paid_method = 'card', paid_ref = p_provider_payment_id
     WHERE id = pay.invoice_id AND status = 'issued' RETURNING * INTO i;
    PERFORM app_private.ai_tell('ai_invoice_paid:' || pay.invoice_id,
      'AI invoice ' || coalesce(i.number, '') || ' is paid', 'سُدّدت فاتورة الذكاء الاصطناعي ' || coalesce(i.number, ''),
      'SAR ' || app_private.ai_money(pay.total_sar) || ' by card.', app_private.ai_money(pay.total_sar) || ' ريال بالبطاقة.');
  END IF;
  RETURN jsonb_build_object('ok', true, 'already', false, 'purpose', pay.purpose);
END $$;

CREATE FUNCTION public.app_ai_payment_failed(p_id uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only the server records a payment' USING ERRCODE = 'WS403'; END IF;
  UPDATE public.app_ai_payments SET status = 'failed', failed_reason = left(p_reason, 300) WHERE id = p_id AND status = 'started';
END $$;

-- The server finds a payment by the provider's invoice id (the webhook names that, not ours).
CREATE FUNCTION public.app_ai_payment_lookup(p_provider_invoice_id text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT to_jsonb(p) - 'pay_url' FROM public.app_ai_payments p WHERE p.provider_invoice_id = p_provider_invoice_id AND auth.uid() IS NULL $$;

-- What the person who paid sees when the provider sends them back.
CREATE FUNCTION public.app_ai_payment_status(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE pay public.app_ai_payments;
BEGIN
  IF NOT (app_private.has('technical', 'ai.billing_pay') OR app_private.ai_can_view()) THEN
    RAISE EXCEPTION 'Permission required: AI payments' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO pay FROM public.app_ai_payments WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'No such payment' USING ERRCODE = 'WS422'; END IF;
  RETURN jsonb_build_object('id', pay.id, 'purpose', pay.purpose, 'status', pay.status, 'amount_sar', pay.amount_sar, 'vat_sar', pay.vat_sar,
    'total_sar', pay.total_sar, 'paid_at', pay.paid_at, 'invoice_id', pay.invoice_id);
END $$;

-- ---------------------------------------------------------------- the fleet's part
-- Wassel's settings for a company: plan, margin, rate, VAT, repair window, staff accounts,
-- issuer and buyer details, invoice prefix and invoicing tool, payment terms, top-up limits.
CREATE FUNCTION public.app_ai_billing_configure(p_patch jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE allowed text[] := ARRAY['plan_key', 'margin_pct', 'usd_to_sar', 'vat_pct', 'repair_until', 'staff_user_ids', 'issuer', 'buyer',
  'invoice_prefix', 'invoice_connector', 'payment_terms_days', 'topup_min_sar', 'topup_max_sar']; k text; s public.app_ai_billing_settings;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel configures AI billing' USING ERRCODE = 'WS403'; END IF;
  FOR k IN SELECT jsonb_object_keys(coalesce(p_patch, '{}'::jsonb)) LOOP
    IF NOT k = ANY (allowed) THEN RAISE EXCEPTION 'Unknown AI billing setting: %', k USING ERRCODE = 'WS422'; END IF;
  END LOOP;
  UPDATE public.app_ai_billing_settings SET
    plan_key = coalesce(p_patch->>'plan_key', plan_key),
    margin_pct = coalesce((p_patch->>'margin_pct')::numeric, margin_pct),
    usd_to_sar = coalesce((p_patch->>'usd_to_sar')::numeric, usd_to_sar),
    vat_pct = coalesce((p_patch->>'vat_pct')::numeric, vat_pct),
    repair_until = CASE WHEN p_patch ? 'repair_until' THEN (p_patch->>'repair_until')::timestamptz ELSE repair_until END,
    staff_user_ids = CASE WHEN p_patch ? 'staff_user_ids' THEN coalesce((SELECT array_agg(x::uuid) FROM jsonb_array_elements_text(p_patch->'staff_user_ids') x), '{}') ELSE staff_user_ids END,
    issuer = coalesce(p_patch->'issuer', issuer),
    buyer = coalesce(p_patch->'buyer', buyer),
    invoice_prefix = CASE WHEN p_patch ? 'invoice_prefix' THEN p_patch->>'invoice_prefix' ELSE invoice_prefix END,
    invoice_connector = coalesce(p_patch->>'invoice_connector', invoice_connector),
    payment_terms_days = coalesce((p_patch->>'payment_terms_days')::integer, payment_terms_days),
    topup_min_sar = coalesce((p_patch->>'topup_min_sar')::numeric, topup_min_sar),
    topup_max_sar = coalesce((p_patch->>'topup_max_sar')::numeric, topup_max_sar),
    version = version + 1, updated_at = now(), updated_by = NULL
   WHERE id RETURNING * INTO s;
  RETURN to_jsonb(s);
END $$;

CREATE FUNCTION public.app_ai_plan_set(p_key text, p_label_ar text, p_label_en text, p_allowance_sar numeric, p_is_active boolean DEFAULT true,
  p_sort_order integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE p public.app_ai_plans;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel sets AI plans' USING ERRCODE = 'WS403'; END IF;
  INSERT INTO public.app_ai_plans(key, label_ar, label_en, allowance_sar, is_active, sort_order)
  VALUES (p_key, p_label_ar, p_label_en, p_allowance_sar, coalesce(p_is_active, true), coalesce(p_sort_order, 0))
  ON CONFLICT (key) DO UPDATE SET label_ar = EXCLUDED.label_ar, label_en = EXCLUDED.label_en, allowance_sar = EXCLUDED.allowance_sar,
    is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = now()
  RETURNING * INTO p;
  RETURN to_jsonb(p);
END $$;

CREATE FUNCTION public.app_ai_feature_configure(p_key text, p_reserve_usd numeric DEFAULT NULL, p_hourly_cap integer DEFAULT NULL,
  p_failure_limit integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE f public.app_ai_features;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel tunes AI features' USING ERRCODE = 'WS403'; END IF;
  UPDATE public.app_ai_features SET reserve_usd = coalesce(p_reserve_usd, reserve_usd), hourly_cap = coalesce(p_hourly_cap, hourly_cap),
    failure_limit = coalesce(p_failure_limit, failure_limit), updated_at = now()
   WHERE key = p_key RETURNING * INTO f;
  IF NOT FOUND THEN RAISE EXCEPTION 'No such AI feature' USING ERRCODE = 'WS422'; END IF;
  RETURN to_jsonb(f);
END $$;

-- Recounts a month from its ledger rows, for repair after a fault.
CREATE FUNCTION public.app_ai_month_recount(p_month date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel recounts an AI month' USING ERRCODE = 'WS403'; END IF;
  m := app_private.ai_month_open(p_month);
  IF m.closed_at IS NOT NULL THEN RAISE EXCEPTION 'A closed month is not recounted' USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_ai_months SET
    used_sar = coalesce((SELECT sum(billed_sar) FROM public.ai_usage WHERE bill_month = p_month AND bill_class = 'billable'), 0),
    used_cost_usd = coalesce((SELECT sum(cost_usd) FROM public.ai_usage WHERE bill_month = p_month AND bill_class = 'billable'), 0),
    held_sar = coalesce((SELECT sum(amount_sar) FROM public.app_ai_holds WHERE month = p_month AND settled_at IS NULL), 0),
    billable_calls = (SELECT count(*) FROM public.ai_usage WHERE bill_month = p_month AND bill_class = 'billable'),
    failed_calls = (SELECT count(*) FROM public.ai_usage WHERE bill_month = p_month AND bill_class = 'failed'),
    unknown_calls = (SELECT count(*) FROM public.ai_usage WHERE bill_month = p_month AND bill_class = 'unknown'),
    wassel_calls = (SELECT count(*) FROM public.ai_usage WHERE bill_month = p_month AND bill_class = 'wassel'),
    wassel_cost_usd = coalesce((SELECT sum(cost_usd) FROM public.ai_usage WHERE bill_month = p_month AND bill_class = 'wassel'), 0),
    updated_at = now()
   WHERE month = p_month RETURNING * INTO m;
  RETURN to_jsonb(m);
END $$;

-- The month's figures for the statement script and the bill check.
CREATE FUNCTION public.app_ai_month_summary(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel reads the month''s figures' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO m FROM public.app_ai_months WHERE month = p_month;
  IF FOUND AND m.closed_at IS NOT NULL THEN RETURN m.summary || jsonb_build_object('closed_at', m.closed_at); END IF;
  RETURN app_private.ai_month_figures(p_month) || jsonb_build_object('closed_at', NULL);
END $$;

-- This company's position now, for Wassel's fleet report.
CREATE FUNCTION public.app_ai_fleet_position() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE cur date := app_private.ai_month_of(now()); m public.app_ai_months; s public.app_ai_billing_settings;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel reads the fleet position' USING ERRCODE = 'WS403'; END IF;
  m := app_private.ai_month_view(cur);
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  RETURN jsonb_build_object('month', cur, 'plan_key', m.plan_key, 'allowance_sar', m.allowance_sar, 'ceiling_sar', round(app_private.ai_ceiling(m), 2),
    'used_sar', round(m.used_sar, 2), 'held_sar', round(m.held_sar, 2), 'cost_usd', round(m.used_cost_usd, 6), 'reached_at', m.reached_at,
    'calls', jsonb_build_object('billable', m.billable_calls, 'failed', m.failed_calls, 'unknown', m.unknown_calls, 'free', m.wassel_calls, 'refused', m.refused_calls),
    'prepaid_sar', round(app_private.ai_prepaid_available(cur), 2), 'margin_pct', s.margin_pct, 'usd_to_sar', s.usd_to_sar, 'repair_until', s.repair_until,
    'paused', (SELECT coalesce(jsonb_agg(jsonb_build_object('feature', key, 'reason', paused_reason, 'since', paused_at, 'retry_at', retry_at, 'detail', paused_detail)), '[]'::jsonb)
                 FROM public.app_ai_features WHERE state = 'paused'),
    'unknown_prices', (SELECT coalesce(jsonb_agg(jsonb_build_object('provider', provider, 'model', model, 'calls', n)), '[]'::jsonb)
                 FROM (SELECT provider, model, count(*) AS n FROM public.ai_usage WHERE bill_class = 'unknown' AND bill_month >= cur - interval '2 months'
                        GROUP BY provider, model) u),
    'unclassified', (SELECT count(*) FROM public.ai_usage WHERE bill_class IS NULL AND created_at > now() - interval '40 days'),
    'open_holds', (SELECT count(*) FROM public.app_ai_holds WHERE settled_at IS NULL),
    'open_months', (SELECT coalesce(jsonb_agg(month ORDER BY month), '[]'::jsonb) FROM public.app_ai_months WHERE closed_at IS NULL AND month < cur),
    'open_invoices', (SELECT coalesce(jsonb_agg(jsonb_build_object('number', number, 'total_sar', total_sar, 'due_on', due_on, 'connector_status', connector_status)), '[]'::jsonb)
                 FROM public.app_ai_invoices WHERE status = 'issued'),
    'last_call_at', (SELECT max(created_at) FROM public.ai_usage));
END $$;

-- The invoicing tool's answer, and a bank transfer Wassel received.
CREATE FUNCTION public.app_ai_invoice_connector_set(p_id uuid, p_connector text, p_status text, p_ref text DEFAULT NULL, p_url text DEFAULT NULL,
  p_error text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel records the invoicing tool' USING ERRCODE = 'WS403'; END IF;
  UPDATE public.app_ai_invoices SET connector = p_connector, connector_status = p_status, connector_ref = p_ref, connector_url = p_url,
    connector_error = left(p_error, 500), connector_at = now() WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'No such invoice' USING ERRCODE = 'WS422'; END IF;
END $$;

CREATE FUNCTION public.app_ai_invoice_mark_paid(p_id uuid, p_ref text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE i public.app_ai_invoices;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel records a bank transfer' USING ERRCODE = 'WS403'; END IF;
  UPDATE public.app_ai_invoices SET status = 'paid', paid_at = now(), paid_method = 'bank_transfer', paid_ref = left(p_ref, 120)
   WHERE id = p_id AND status = 'issued' RETURNING * INTO i;
  IF NOT FOUND THEN RAISE EXCEPTION 'That invoice is not open' USING ERRCODE = 'WS409'; END IF;
  PERFORM app_private.ai_tell('ai_invoice_paid:' || i.id, 'AI invoice ' || i.number || ' is paid', 'سُدّدت فاتورة الذكاء الاصطناعي ' || i.number,
    'Wassel received SAR ' || app_private.ai_money(i.total_sar) || ' by bank transfer.', 'استلمت وصل ' || app_private.ai_money(i.total_sar) || ' ريال بالتحويل البنكي.');
END $$;

-- The invoice in a neutral shape any invoicing tool can take (fleet connectors read this).
CREATE FUNCTION public.app_ai_invoice_export(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE i public.app_ai_invoices;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel exports an invoice' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO i FROM public.app_ai_invoices WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'No such invoice' USING ERRCODE = 'WS422'; END IF;
  RETURN jsonb_build_object('schema', 'wassel.ai_invoice.v1', 'id', i.id, 'number', i.number, 'issue_date', (i.issued_at AT TIME ZONE app_private.ai_zone())::date,
    'due_date', i.due_on, 'period_start', i.month, 'period_end', (i.month + interval '1 month - 1 day')::date, 'currency', i.currency,
    'seller', i.issuer, 'buyer', i.buyer, 'lines', i.lines, 'net_total', i.net_sar, 'vat_rate', i.vat_pct, 'vat_total', i.vat_sar, 'gross_total', i.total_sar,
    'payment_means', 'bank_transfer', 'status', i.status);
END $$;

-- ---------------------------------------------------------------- grants
DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'app_private.ai_zone()', 'app_private.ai_month_of(timestamptz)', 'app_private.ai_month_start(date)', 'app_private.ai_month_end(date)',
    'app_private.ai_money(numeric)',
    'app_private.ai_feature_of(text,text,jsonb)', 'app_private.ai_person(uuid)', 'app_private.ai_is_wassel(uuid,jsonb,timestamptz)', 'app_private.ai_month_open(date)',
    'app_private.ai_month_view(date)', 'app_private.ai_prepaid_available(date)', 'app_private.ai_ceiling(public.app_ai_months)',
    'app_private.ai_alert_recipients()', 'app_private.ai_tell(text,text,text,text,text)', 'app_private.ai_budget_alerts(date,boolean)',
    'app_private.ai_error_kind(text)', 'app_private.ai_breaker_observe(text,text,text)', 'app_private.ai_release_expired(date)',
    'app_private.ai_usage_bill()', 'app_private.ai_usage_rebill()', 'app_private.runner_refused()', 'app_private.ai_can_view()', 'app_private.ai_waiting()',
    'app_private.ai_month_figures(date)', 'app_private.ai_client_statement(jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'public.app_ai_reserve(text,text,uuid,numeric,jsonb)', 'public.app_ai_release(uuid)', 'public.app_ai_month_close(date,boolean)',
    'public.app_ai_payment_start(text,numeric,uuid,uuid)', 'public.app_ai_payment_link(uuid,text,text)', 'public.app_ai_payment_paid(uuid,text,bigint)',
    'public.app_ai_payment_failed(uuid,text)', 'public.app_ai_payment_lookup(text)', 'public.app_ai_billing_configure(jsonb)',
    'public.app_ai_plan_set(text,text,text,numeric,boolean,integer)', 'public.app_ai_feature_configure(text,numeric,integer,integer)',
    'public.app_ai_month_recount(date)', 'public.app_ai_month_summary(date)', 'public.app_ai_fleet_position()',
    'public.app_ai_invoice_connector_set(uuid,text,text,text,text,text)', 'public.app_ai_invoice_mark_paid(uuid,text)',
    'public.app_ai_invoice_export(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'public.app_ai_usage(date)', 'public.app_ai_usage_actions(date,text,uuid,timestamptz,uuid,integer)',
    'public.app_ai_settings_save(numeric,integer[],uuid[],integer)', 'public.app_ai_feature_set(text,boolean)',
    'public.app_ai_estimate(text,integer)', 'public.app_ai_invoice(uuid)', 'public.app_ai_notices()', 'public.app_ai_notice_read(uuid)',
    'public.app_ai_payment_status(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $grants$;

-- Calls of unknown cost are priced once their price is in the list. Only those: ai_usage_recost
-- reprices every row of a provider, and would empty a cost the code computed for a model the list
-- does not hold. The fleet runs this after it adds a price.
CREATE FUNCTION public.app_ai_reprice_unknown() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE n integer;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel reprices AI calls' USING ERRCODE = 'WS403'; END IF;
  WITH priced AS (SELECT u.id, public.ai_usage_cost(u) AS cost FROM public.ai_usage u WHERE NOT u.cost_known)
  UPDATE public.ai_usage a SET cost_usd = p.cost, cost_known = true FROM priced p WHERE a.id = p.id AND p.cost IS NOT NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.app_ai_reprice_unknown() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_ai_reprice_unknown() TO service_role;
-- Both ledgers were empty on 2026-11-03; this prices anything recorded since.
DO $reprice$ BEGIN
  IF to_regprocedure('public.ai_usage_cost(public.ai_usage)') IS NOT NULL THEN PERFORM public.app_ai_reprice_unknown(); END IF;
END $reprice$;

NOTIFY pgrst, 'reload schema';
COMMIT;

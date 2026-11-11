BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE TABLE public.app_price_list (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_key text NOT NULL REFERENCES public.app_wallet_services(service_key),
  unit text NOT NULL,
  label_ar text NOT NULL,
  label_en text NOT NULL,
  cost_basis text NOT NULL CHECK (cost_basis IN ('usd', 'sar', 'fixed')),
  cost_amount numeric(14,6),
  cost_factor numeric(6,4) NOT NULL DEFAULT 1.0 CHECK (cost_factor > 0),
  margin_pct numeric(5,2) NOT NULL DEFAULT 30 CHECK (margin_pct >= 0),
  fixed_price_sar numeric(14,4),
  module text NOT NULL DEFAULT 'core' CHECK (module IN ('core', 'developers', 'marketers')),
  effective_from date NOT NULL,
  source text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  UNIQUE (service_key, effective_from),
  CHECK ((cost_basis = 'fixed') = (fixed_price_sar IS NOT NULL OR cost_amount IS NULL)),
  CHECK (cost_basis = 'fixed' OR cost_amount IS NOT NULL)
);

CREATE OR REPLACE FUNCTION app_private.price_for(p_service text, p_at date DEFAULT (now() AT TIME ZONE 'Asia/Riyadh')::date)
RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE p public.app_price_list; w public.app_wallet; s public.app_ai_billing_settings; price numeric;
BEGIN
  SELECT * INTO p FROM public.app_price_list
   WHERE service_key = p_service AND is_active AND effective_from <= coalesce(p_at, (now() AT TIME ZONE app_private.ai_zone())::date)
   ORDER BY effective_from DESC LIMIT 1;
  IF p.id IS NULL OR (p.cost_basis = 'fixed' AND p.fixed_price_sar IS NULL) THEN RETURN NULL; END IF;
  SELECT * INTO w FROM public.app_wallet WHERE id;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  IF p.cost_basis = 'fixed' THEN price := p.fixed_price_sar;
  ELSIF p.cost_basis = 'usd' THEN
    price := p.cost_amount * coalesce(s.usd_to_sar, 3.75) * p.cost_factor * (1 + p.margin_pct / 100);
  ELSE
    price := p.cost_amount * p.cost_factor * (1 + p.margin_pct / 100);
  END IF;
  RETURN round(price * (1 - w.discount_pct / 100), 4);
END $$;

INSERT INTO public.app_price_list(service_key, unit, label_ar, label_en, cost_basis, cost_amount, cost_factor,
  margin_pct, fixed_price_sar, module, effective_from, source, is_active) VALUES
  ('ads_spend', 'sar', 'الإنفاق الإعلاني', 'Ad spend', 'sar', 1, 1, 30, NULL, 'marketers', '2026-01-01', 'build-decisions-2026-11-11', true),
  ('x_post', 'post', 'منشور على منصة إكس', 'X post', 'usd', 0.015, 1, 30, NULL, 'marketers', '2026-01-01', 'build-decisions-2026-11-11', true),
  ('x_post_link', 'post', 'منشور مع رابط على منصة إكس', 'X post with link', 'usd', 0.20, 1, 30, NULL, 'marketers', '2026-01-01', 'build-decisions-2026-11-11', true),
  ('whatsapp_official_marketing', 'message', 'رسالة واتساب تسويقية رسمية', 'Official WhatsApp marketing message', 'usd', 0.050, 1, 30, NULL, 'core', '2026-01-01', 'build-decisions-2026-11-11', true),
  ('whatsapp_official_utility', 'message', 'رسالة واتساب خدمية رسمية', 'Official WhatsApp utility message', 'usd', 0.011, 1, 30, NULL, 'core', '2026-01-01', 'build-decisions-2026-11-11', true),
  ('whatsapp_official_authentication', 'message', 'رسالة واتساب رسمية للتحقق', 'Official WhatsApp authentication message', 'usd', 0.011, 1, 30, NULL, 'core', '2026-01-01', 'build-decisions-2026-11-11', true),
  ('whatsapp_official_service', 'message', 'رد واتساب رسمي داخل المحادثة', 'Official WhatsApp service reply', 'fixed', NULL, 1, 30, 0, 'core', '2026-01-01', 'build-decisions-2026-11-11', true),
  ('calling_minute', 'minute', 'دقيقة اتصال', 'Calling minute', 'fixed', NULL, 1, 30, 0, 'core', '2026-01-01', 'build-decisions-2026-11-11', true),
  ('base_developers', 'month', 'الباقة الأساسية للمطورين', 'Developers base plan', 'fixed', NULL, 1, 30, NULL, 'developers', '2026-01-01', 'build-decisions-2026-11-11', true),
  ('base_marketers', 'month', 'الباقة الأساسية للمسوقين', 'Marketers base plan', 'fixed', NULL, 1, 30, NULL, 'marketers', '2026-01-01', 'build-decisions-2026-11-11', true),
  ('whatsapp_line_unofficial', 'month', 'خط واتساب مع الهاتف السحابي', 'WhatsApp line with cloud phone', 'fixed', NULL, 1, 30, NULL, 'core', '2026-01-01', 'build-decisions-2026-11-11', true),
  ('whatsapp_line_official', 'month', 'خط واتساب الرسمي', 'Official WhatsApp line', 'fixed', NULL, 1, 30, NULL, 'core', '2026-01-01', 'build-decisions-2026-11-11', true),
  ('storage_pack_50', 'month', 'حزمة تخزين ٥٠ جيجابايت', '50 GB storage pack', 'fixed', NULL, 1, 30, 40, 'core', '2026-01-01', 'build-decisions-2026-11-11', true),
  ('pitr', 'month', 'الاستعادة إلى نقطة زمنية', 'Point-in-time recovery', 'usd', 100, 1, 30, NULL, 'core', '2026-01-01', 'build-decisions-2026-11-11', true)
ON CONFLICT (service_key, effective_from) DO NOTHING;

CREATE TABLE public.app_meter_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_key text NOT NULL REFERENCES public.app_wallet_services(service_key),
  quantity numeric(18,6) NOT NULL CHECK (quantity > 0),
  unit text NOT NULL,
  price_sar numeric(14,4),
  amount_sar numeric(14,4) NOT NULL DEFAULT 0,
  ref text NOT NULL CHECK (btrim(ref) <> ''),
  hold_ref text,
  source text NOT NULL DEFAULT 'segment',
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT now(),
  month date NOT NULL,
  shadow boolean NOT NULL DEFAULT false,
  outcome text NOT NULL CHECK (outcome IN ('charged', 'refused', 'shadow')),
  reason text,
  UNIQUE (service_key, ref)
);
CREATE INDEX app_meter_events_month_service ON public.app_meter_events(month, service_key);
CREATE INDEX app_meter_events_hold ON public.app_meter_events(hold_ref) WHERE hold_ref IS NOT NULL;

CREATE OR REPLACE FUNCTION public.app_meter_record(p_service text, p_quantity numeric, p_ref text,
  p_meta jsonb DEFAULT '{}'::jsonb, p_hold_ref text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; s public.app_wallet_services; p public.app_price_list; e public.app_meter_events;
  price numeric; amount numeric; mode text; charge jsonb; target numeric; h public.app_wallet_holds; charged numeric := 0;
BEGIN
  w := app_private.wallet_lock();
  mode := CASE WHEN w.billing_mode = 'wallet' THEN 'wallet' ELSE 'shadow' END;
  SELECT * INTO s FROM public.app_wallet_services WHERE service_key = p_service;
  IF s.service_key IS NULL THEN RETURN jsonb_build_object('ok', false, 'charged_sar', 0, 'mode', mode, 'reason', 'unknown_service'); END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 OR nullif(btrim(p_ref), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'charged_sar', 0, 'mode', mode, 'reason', 'invalid_input');
  END IF;
  SELECT * INTO e FROM public.app_meter_events WHERE service_key = p_service AND ref = p_ref;
  IF e.id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', e.outcome <> 'refused', 'charged_sar', CASE WHEN e.outcome = 'charged' THEN e.amount_sar ELSE 0 END,
      'price_sar', e.price_sar, 'mode', CASE WHEN e.shadow THEN 'shadow' ELSE 'wallet' END, 'reason', e.reason,
      'owed_sar', coalesce((e.meta->>'owed_sar')::numeric, 0), 'already', true);
  END IF;
  SELECT * INTO p FROM public.app_price_list
   WHERE service_key = p_service AND is_active AND effective_from <= (now() AT TIME ZONE app_private.ai_zone())::date
   ORDER BY effective_from DESC LIMIT 1;
  price := app_private.price_for(p_service);
  IF p.id IS NULL OR price IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'charged_sar', 0, 'price_sar', NULL, 'mode', mode, 'reason', 'no_price');
  END IF;
  amount := round(p_quantity * price, 4);
  IF mode = 'shadow' THEN
    INSERT INTO public.app_meter_events(service_key, quantity, unit, price_sar, amount_sar, ref, hold_ref, source, meta, month, shadow, outcome)
    VALUES (p_service, p_quantity, p.unit, price, amount, p_ref, p_hold_ref,
      coalesce(nullif(p_meta->>'source', ''), 'segment'), coalesce(p_meta, '{}'::jsonb), app_private.ai_month_of(now()), true, 'shadow')
    RETURNING * INTO e;
    RETURN jsonb_build_object('ok', true, 'charged_sar', 0, 'price_sar', price, 'mode', mode);
  END IF;
  IF p_hold_ref IS NOT NULL THEN
    SELECT * INTO h FROM public.app_wallet_holds WHERE ref = p_hold_ref;
    IF h.id IS NULL OR h.service_key <> p_service THEN charge := jsonb_build_object('ok', false, 'reason', 'unknown_hold');
    ELSE
      target := h.settled_sar + amount;
      charge := public.app_wallet_hold_settle(p_hold_ref, target, false, jsonb_build_object('meter_ref', p_ref) || coalesce(p_meta, '{}'::jsonb));
    END IF;
  ELSE
    charge := app_private.wallet_incurred_debit(p_service, amount, 'meter:' || p_service || ':' || p_ref, p_meta);
  END IF;
  charged := coalesce((charge->>'charged_sar')::numeric, (charge->>'settled_sar')::numeric, 0);
  INSERT INTO public.app_meter_events(service_key, quantity, unit, price_sar, amount_sar, ref, hold_ref, source, meta, month, shadow, outcome, reason)
  VALUES (p_service, p_quantity, p.unit, price, CASE WHEN coalesce((charge->>'ok')::boolean, false) THEN charged ELSE 0 END, p_ref, p_hold_ref,
    coalesce(nullif(p_meta->>'source', ''), 'segment'), coalesce(p_meta, '{}'::jsonb) || jsonb_build_object(
      'owed_sar', coalesce((charge->>'owed_sar')::numeric, 0), 'over_hold_sar', coalesce((charge->>'over_hold_sar')::numeric, 0)),
    app_private.ai_month_of(now()), false, CASE WHEN coalesce((charge->>'ok')::boolean, false) THEN 'charged' ELSE 'refused' END,
    charge->>'reason') RETURNING * INTO e;
  IF NOT coalesce((charge->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'charged_sar', 0, 'price_sar', price, 'mode', mode, 'reason', charge->>'reason');
  END IF;
  PERFORM app_private.wallet_check_alerts();
  RETURN jsonb_build_object('ok', true, 'charged_sar', charged, 'price_sar', price, 'mode', mode,
    'owed_sar', coalesce((charge->>'owed_sar')::numeric, 0), 'over_hold_sar', coalesce((charge->>'over_hold_sar')::numeric, 0));
END $$;

DO $meter_grants$
BEGIN
  ALTER TABLE public.app_price_list ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.app_meter_events ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.app_price_list, public.app_meter_events FROM PUBLIC, anon, authenticated;
  GRANT ALL ON public.app_price_list, public.app_meter_events TO service_role;
  REVOKE ALL ON FUNCTION app_private.price_for(text, date) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION app_private.price_for(text, date) TO service_role;
END $meter_grants$;
REVOKE ALL ON FUNCTION public.app_meter_record(text, numeric, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meter_record(text, numeric, text, jsonb, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

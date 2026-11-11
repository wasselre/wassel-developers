BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE TABLE public.app_wallet_services (
  service_key text PRIMARY KEY CHECK (service_key ~ '^[a-z][a-z0-9_]{1,60}$'),
  protected boolean NOT NULL DEFAULT false,
  label_ar text NOT NULL,
  label_en text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('meter', 'subscription', 'ai'))
);

INSERT INTO public.app_wallet_services(service_key, protected, label_ar, label_en, kind) VALUES
  ('ai', false, 'الذكاء الاصطناعي', 'AI use', 'ai'),
  ('ads_spend', false, 'الإنفاق الإعلاني', 'Ad spend', 'meter'),
  ('x_post', false, 'منشور على منصة إكس', 'X post', 'meter'),
  ('x_post_link', false, 'منشور مع رابط على منصة إكس', 'X post with link', 'meter'),
  ('whatsapp_official_marketing', false, 'رسالة واتساب تسويقية رسمية', 'Official WhatsApp marketing message', 'meter'),
  ('whatsapp_official_utility', true, 'رسالة واتساب خدمية رسمية', 'Official WhatsApp utility message', 'meter'),
  ('whatsapp_official_authentication', false, 'رسالة واتساب رسمية للتحقق', 'Official WhatsApp authentication message', 'meter'),
  ('whatsapp_official_service', true, 'رد واتساب رسمي داخل المحادثة', 'Official WhatsApp service reply', 'meter'),
  ('calling_minute', false, 'دقيقة اتصال', 'Calling minute', 'meter'),
  ('base_developers', false, 'الباقة الأساسية للمطورين', 'Developers base plan', 'subscription'),
  ('base_marketers', false, 'الباقة الأساسية للمسوقين', 'Marketers base plan', 'subscription'),
  ('whatsapp_line_unofficial', true, 'خط واتساب مع الهاتف السحابي', 'WhatsApp line with cloud phone', 'subscription'),
  ('whatsapp_line_official', true, 'خط واتساب الرسمي', 'Official WhatsApp line', 'subscription'),
  ('storage_pack_50', false, 'حزمة تخزين ٥٠ جيجابايت', '50 GB storage pack', 'subscription'),
  ('pitr', false, 'الاستعادة إلى نقطة زمنية', 'Point-in-time recovery', 'subscription')
ON CONFLICT (service_key) DO NOTHING;

CREATE TABLE public.app_wallet (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  balance_sar numeric(14,4) NOT NULL DEFAULT 0,
  included_sar numeric(14,4) NOT NULL DEFAULT 0 CHECK (included_sar >= 0),
  included_month date,
  held_sar numeric(14,4) NOT NULL DEFAULT 0 CHECK (held_sar >= 0),
  floor_sar numeric(14,4) NOT NULL DEFAULT 200 CHECK (floor_sar >= 0),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'grace', 'read_only')),
  grace_since timestamptz,
  owed_sar numeric(14,4) NOT NULL DEFAULT 0 CHECK (owed_sar >= 0),
  billing_mode text NOT NULL DEFAULT 'ai_postpaid' CHECK (billing_mode IN ('ai_postpaid', 'wallet')),
  discount_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
  credit_limit_sar numeric(14,4) NOT NULL DEFAULT 0 CHECK (credit_limit_sar >= 0),
  version bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.app_wallet(id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE TABLE public.app_wallet_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('topup', 'charge', 'hold', 'hold_settle', 'hold_release', 'included_grant', 'included_expire', 'adjust', 'refund', 'owed', 'owed_paid')),
  service_key text REFERENCES public.app_wallet_services(service_key),
  amount_sar numeric(14,4) NOT NULL,
  pocket text NOT NULL DEFAULT 'main' CHECK (pocket IN ('included', 'main')),
  ref text NOT NULL CHECK (btrim(ref) <> ''),
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT now(),
  balance_after numeric(14,4),
  by_user uuid,
  UNIQUE (kind, ref)
);
CREATE INDEX app_wallet_ledger_at ON public.app_wallet_ledger(at);
CREATE INDEX app_wallet_ledger_service_at ON public.app_wallet_ledger(service_key, at);

CREATE TABLE public.app_wallet_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_key text NOT NULL REFERENCES public.app_wallet_services(service_key),
  ref text NOT NULL UNIQUE CHECK (btrim(ref) <> ''),
  amount_sar numeric(14,4) NOT NULL CHECK (amount_sar > 0),
  settled_sar numeric(14,4) NOT NULL DEFAULT 0 CHECK (settled_sar >= 0),
  expires_at timestamptz,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'settled', 'released', 'expired')),
  shadow boolean NOT NULL DEFAULT false,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);

CREATE OR REPLACE FUNCTION app_private.wallet_append_only() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'wallet_ledger_append_only' USING ERRCODE = '42501';
END $$;
CREATE TRIGGER app_wallet_ledger_append_only
BEFORE UPDATE OR DELETE OR TRUNCATE ON public.app_wallet_ledger
FOR EACH STATEMENT EXECUTE FUNCTION app_private.wallet_append_only();

CREATE OR REPLACE FUNCTION app_private.wallet_lock() RETURNS public.app_wallet
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet;
BEGIN
  SELECT * INTO w FROM public.app_wallet WHERE id FOR UPDATE;
  RETURN w;
END $$;

CREATE OR REPLACE FUNCTION app_private.wallet_ai_holds() RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
  SELECT coalesce(sum(amount_sar), 0)::numeric FROM public.app_ai_holds WHERE settled_at IS NULL
$$;

CREATE OR REPLACE FUNCTION app_private.wallet_raw_available(p_service text, p_protected boolean DEFAULT NULL)
RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; is_protected boolean; included numeric := 0;
BEGIN
  SELECT * INTO w FROM public.app_wallet WHERE id;
  SELECT coalesce(p_protected, s.protected) INTO is_protected FROM public.app_wallet_services s WHERE s.service_key = p_service;
  IF p_service = 'ai' AND w.included_month = app_private.ai_month_of(now()) THEN included := w.included_sar; END IF;
  RETURN w.balance_sar + included - w.held_sar - app_private.wallet_ai_holds()
    - CASE WHEN coalesce(is_protected, false) THEN 0 ELSE w.floor_sar END;
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_available(p_service text) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$ SELECT greatest(0, round(app_private.wallet_raw_available(p_service), 4)) $$;

CREATE OR REPLACE FUNCTION app_private.wallet_record_owed(p_service text, p_amount numeric, p_ref text,
  p_meta jsonb DEFAULT '{}'::jsonb, p_label_en text DEFAULT NULL, p_label_ar text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; s public.app_wallet_services; label_en text; label_ar text;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN RETURN jsonb_build_object('ok', true, 'owed_sar', 0); END IF;
  w := app_private.wallet_lock();
  SELECT * INTO s FROM public.app_wallet_services WHERE service_key = p_service;
  label_en := coalesce(p_label_en, s.label_en, p_service, 'Paid service');
  label_ar := coalesce(p_label_ar, s.label_ar, p_service, 'الخدمة المدفوعة');
  UPDATE public.app_wallet SET owed_sar = owed_sar + round(p_amount, 4),
    state = CASE WHEN state = 'read_only' THEN 'read_only' ELSE 'grace' END,
    grace_since = coalesce(grace_since, now()), version = version + 1, updated_at = now()
   WHERE id RETURNING * INTO w;
  INSERT INTO public.app_wallet_ledger(kind, service_key, amount_sar, pocket, ref, meta, balance_after, by_user)
  VALUES ('owed', p_service, 0, 'main', p_ref,
    coalesce(p_meta, '{}'::jsonb) || jsonb_build_object('owed_amount_sar', round(p_amount, 4)),
    w.balance_sar, app_private.app_user_id());
  PERFORM app_private.wallet_notice('owed', 'owed:' || p_ref,
    'A payment is owed', 'هناك مبلغ مستحق',
    'SAR ' || app_private.ai_money(p_amount) || ' is owed for ' || label_en || '. The next wallet top-up pays this first.',
    'المبلغ المستحق هو ' || app_private.ai_money(p_amount) || ' ريال مقابل ' || label_ar || '. يُسدد أولاً من شحن المحفظة القادم.');
  RETURN jsonb_build_object('ok', true, 'owed_sar', round(p_amount, 4));
END $$;

CREATE OR REPLACE FUNCTION app_private.wallet_incurred_debit(p_service text, p_amount numeric, p_ref text,
  p_meta jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; s public.app_wallet_services; available numeric; amount numeric := round(p_amount, 4);
  charged numeric; outstanding numeric; debit jsonb; owed jsonb; existing numeric;
BEGIN
  w := app_private.wallet_lock();
  SELECT * INTO s FROM public.app_wallet_services WHERE service_key = p_service;
  IF s.service_key IS NULL THEN RETURN jsonb_build_object('ok', false, 'charged_sar', 0, 'reason', 'unknown_service'); END IF;
  IF amount IS NULL OR amount < 0 OR nullif(btrim(p_ref), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'charged_sar', 0, 'reason', 'invalid_input');
  END IF;
  IF w.billing_mode <> 'wallet' THEN
    RETURN jsonb_build_object('ok', true, 'charged_sar', 0, 'owed_sar', 0, 'mode', 'shadow');
  END IF;
  SELECT -sum(amount_sar) INTO existing FROM public.app_wallet_ledger
   WHERE kind = 'charge' AND ref IN (p_ref, p_ref || ':inc', p_ref || ':main');
  IF existing IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'charged_sar', existing,
      'owed_sar', coalesce((SELECT (meta->>'owed_amount_sar')::numeric FROM public.app_wallet_ledger WHERE kind = 'owed' AND ref = p_ref), 0),
      'mode', 'wallet', 'already', true);
  END IF;
  available := greatest(0, app_private.wallet_raw_available(p_service, true));
  charged := least(amount, available);
  debit := app_private.wallet_write_debit('charge', p_service, charged, p_ref, coalesce(p_meta, '{}'::jsonb));
  outstanding := round(amount - charged, 4);
  owed := app_private.wallet_record_owed(p_service, outstanding, p_ref,
    coalesce(p_meta, '{}'::jsonb) || jsonb_build_object('incurred', true), s.label_en, s.label_ar);
  RETURN jsonb_build_object('ok', true, 'charged_sar', charged, 'owed_sar', outstanding,
    'owed', outstanding > 0, 'mode', 'wallet') || debit;
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_can_spend(p_service text, p_amount_sar numeric) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; s public.app_wallet_services; available numeric; mode text;
BEGIN
  SELECT * INTO w FROM public.app_wallet WHERE id;
  mode := CASE WHEN w.billing_mode = 'wallet' THEN 'wallet' ELSE 'shadow' END;
  SELECT * INTO s FROM public.app_wallet_services WHERE service_key = p_service;
  IF s.service_key IS NULL THEN RETURN jsonb_build_object('ok', false, 'available_sar', 0, 'state', w.state, 'mode', mode, 'reason', 'unknown_service'); END IF;
  IF p_amount_sar IS NULL OR p_amount_sar < 0 THEN
    RETURN jsonb_build_object('ok', false, 'available_sar', 0, 'state', w.state, 'mode', mode, 'reason', 'invalid_amount');
  END IF;
  available := greatest(0, app_private.wallet_raw_available(p_service));
  IF p_amount_sar = 0 THEN
    RETURN jsonb_build_object('ok', true, 'available_sar', round(available, 4), 'state', w.state, 'mode', mode);
  END IF;
  IF NOT s.protected AND w.state = 'read_only' THEN
    RETURN jsonb_build_object('ok', false, 'available_sar', round(available, 4), 'state', w.state, 'mode', mode, 'reason', 'wallet_read_only');
  END IF;
  IF (app_private.wallet_raw_available(p_service) + CASE WHEN s.protected THEN w.credit_limit_sar ELSE 0 END) < p_amount_sar THEN
    RETURN jsonb_build_object('ok', false, 'available_sar', round(available, 4), 'state', w.state, 'mode', mode, 'reason', 'insufficient_funds');
  END IF;
  RETURN jsonb_build_object('ok', true, 'available_sar', round(available, 4), 'state', w.state, 'mode', mode);
END $$;

CREATE OR REPLACE FUNCTION app_private.wallet_alert_values() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$ SELECT jsonb_build_object('low_balance_sar', 200, 'daily_alarm_sar', 100, 'pause_ai_on_alarm', false) $$;

CREATE OR REPLACE FUNCTION app_private.wallet_check_alerts() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$ BEGIN RETURN; END $$;

CREATE OR REPLACE FUNCTION app_private.wallet_notice(p_kind text, p_period text, p_title_en text, p_title_ar text,
  p_body_en text, p_body_ar text, p_url text DEFAULT '/settings/plan') RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$ BEGIN RETURN; END $$;

CREATE OR REPLACE FUNCTION app_private.wallet_read_only_on() RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$ SELECT NULL::timestamptz $$;

CREATE OR REPLACE FUNCTION app_private.wallet_write_debit(p_kind text, p_service text, p_amount numeric, p_ref text,
  p_meta jsonb DEFAULT '{}'::jsonb, p_main_only boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; inc numeric := 0; main numeric; split boolean := false;
BEGIN
  w := app_private.wallet_lock();
  IF p_service = 'ai' AND NOT p_main_only AND w.included_month = app_private.ai_month_of(now()) THEN
    inc := least(p_amount, w.included_sar);
  END IF;
  main := p_amount - inc;
  split := inc > 0 AND main > 0;
  UPDATE public.app_wallet SET included_sar = included_sar - inc, balance_sar = balance_sar - main,
    version = version + 1, updated_at = now() WHERE id RETURNING * INTO w;
  IF split THEN
    INSERT INTO public.app_wallet_ledger(kind, service_key, amount_sar, pocket, ref, meta, balance_after, by_user)
    VALUES (p_kind, p_service, -inc, 'included', p_ref || ':inc', p_meta, w.included_sar, app_private.app_user_id()),
           (p_kind, p_service, -main, 'main', p_ref || ':main', p_meta, w.balance_sar, app_private.app_user_id());
  ELSIF inc > 0 THEN
    INSERT INTO public.app_wallet_ledger(kind, service_key, amount_sar, pocket, ref, meta, balance_after, by_user)
    VALUES (p_kind, p_service, -inc, 'included', p_ref, p_meta, w.included_sar, app_private.app_user_id());
  ELSE
    INSERT INTO public.app_wallet_ledger(kind, service_key, amount_sar, pocket, ref, meta, balance_after, by_user)
    VALUES (p_kind, p_service, -main, 'main', p_ref, p_meta, w.balance_sar, app_private.app_user_id());
  END IF;
  RETURN jsonb_build_object('included_sar', inc, 'main_sar', main);
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_charge(p_service text, p_amount_sar numeric, p_ref text,
  p_meta jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; s public.app_wallet_services; gate jsonb; existing numeric; mode text;
BEGIN
  w := app_private.wallet_lock();
  mode := CASE WHEN w.billing_mode = 'wallet' THEN 'wallet' ELSE 'shadow' END;
  SELECT * INTO s FROM public.app_wallet_services WHERE service_key = p_service;
  IF s.service_key IS NULL THEN RETURN jsonb_build_object('ok', false, 'charged_sar', 0, 'mode', mode, 'reason', 'unknown_service'); END IF;
  IF p_amount_sar IS NULL OR p_amount_sar < 0 OR nullif(btrim(p_ref), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'charged_sar', 0, 'mode', mode, 'reason', 'invalid_input');
  END IF;
  SELECT -sum(amount_sar) INTO existing FROM public.app_wallet_ledger
   WHERE kind = 'charge' AND ref IN (p_ref, p_ref || ':inc', p_ref || ':main');
  IF existing IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'charged_sar', existing, 'mode', 'wallet', 'already', true);
  END IF;
  IF mode = 'shadow' THEN RETURN jsonb_build_object('ok', true, 'charged_sar', 0, 'mode', mode); END IF;
  gate := public.app_wallet_can_spend(p_service, p_amount_sar);
  IF NOT (gate->>'ok')::boolean THEN
    RETURN jsonb_build_object('ok', false, 'charged_sar', 0, 'mode', mode, 'reason', gate->>'reason');
  END IF;
  PERFORM app_private.wallet_write_debit('charge', p_service, round(p_amount_sar, 4), p_ref, coalesce(p_meta, '{}'::jsonb));
  PERFORM app_private.wallet_check_alerts();
  RETURN jsonb_build_object('ok', true, 'charged_sar', round(p_amount_sar, 4), 'mode', mode);
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_credit(p_kind text, p_amount_sar numeric, p_ref text,
  p_reason text DEFAULT NULL, p_meta jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; mode text; paid numeric := 0; service text; pocket text; existing numeric;
  removed record;
BEGIN
  w := app_private.wallet_lock();
  mode := CASE WHEN w.billing_mode = 'wallet' THEN 'wallet' ELSE 'shadow' END;
  IF p_kind NOT IN ('topup', 'adjust', 'refund', 'included_grant') OR p_amount_sar IS NULL OR p_amount_sar <= 0
     OR nullif(btrim(p_ref), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'credited_sar', 0, 'mode', mode, 'reason', 'invalid_input');
  END IF;
  SELECT amount_sar INTO existing FROM public.app_wallet_ledger WHERE kind = p_kind AND ref = p_ref;
  IF existing IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'credited_sar', existing, 'owed_paid_sar', 0, 'mode', 'wallet', 'already', true);
  END IF;
  IF mode = 'shadow' THEN RETURN jsonb_build_object('ok', true, 'credited_sar', 0, 'owed_paid_sar', 0, 'mode', mode); END IF;
  service := CASE WHEN p_kind = 'included_grant' THEN 'ai' ELSE NULL END;
  pocket := CASE WHEN p_kind = 'included_grant' THEN 'included' ELSE 'main' END;
  IF p_kind = 'included_grant' THEN
    UPDATE public.app_wallet SET included_sar = included_sar + round(p_amount_sar, 4), included_month = app_private.ai_month_of(now()),
      version = version + 1, updated_at = now() WHERE id RETURNING * INTO w;
  ELSE
    UPDATE public.app_wallet SET balance_sar = balance_sar + round(p_amount_sar, 4), version = version + 1, updated_at = now()
     WHERE id RETURNING * INTO w;
  END IF;
  INSERT INTO public.app_wallet_ledger(kind, service_key, amount_sar, pocket, ref, meta, balance_after, by_user)
  VALUES (p_kind, service, round(p_amount_sar, 4), pocket, p_ref,
    coalesce(p_meta, '{}'::jsonb) || jsonb_build_object('reason', p_reason),
    CASE WHEN pocket = 'included' THEN w.included_sar ELSE w.balance_sar END, app_private.app_user_id());
  IF p_kind = 'topup' AND w.owed_sar > 0 THEN
    paid := least(p_amount_sar, w.owed_sar);
    UPDATE public.app_wallet SET balance_sar = balance_sar - paid, owed_sar = owed_sar - paid,
      version = version + 1, updated_at = now() WHERE id RETURNING * INTO w;
    INSERT INTO public.app_wallet_ledger(kind, service_key, amount_sar, pocket, ref, meta, balance_after, by_user)
    VALUES ('owed_paid', NULL, -paid, 'main', p_ref || ':owed', jsonb_build_object('reason', p_reason), w.balance_sar, app_private.app_user_id());
  END IF;
  IF p_kind IN ('topup', 'adjust') AND w.owed_sar = 0 THEN
    UPDATE public.app_wallet SET state = 'active', grace_since = NULL, version = version + 1, updated_at = now()
     WHERE id AND (state <> 'active' OR grace_since IS NOT NULL) RETURNING * INTO w;
  END IF;
  IF p_kind = 'topup' AND w.owed_sar = 0 AND to_regclass('public.app_subscriptions') IS NOT NULL THEN
    EXECUTE 'UPDATE public.app_subscriptions SET state = ''active'', meta = meta || ''{"reactivated_by_topup":true}''::jsonb
      WHERE state = ''owed'' OR (state = ''paused'' AND meta ? ''owed_amount_sar'' AND meta->>''provider_removed_at'' IS NULL)';
    FOR removed IN EXECUTE 'SELECT id FROM public.app_subscriptions
      WHERE item = ''pitr'' AND state = ''paused'' AND meta ? ''owed_amount_sar'' AND meta->>''provider_removed_at'' IS NOT NULL' LOOP
      PERFORM app_private.wallet_notice('grace_step', 'provider_removed:' || removed.id || ':' || p_ref,
        'Point-in-time recovery must be requested again', 'يجب طلب الاستعادة إلى نقطة زمنية مرة أخرى',
        'Point-in-time recovery was removed and will stay paused. Request point-in-time recovery again to turn it back on.',
        'أُزيلت الاستعادة إلى نقطة زمنية وستبقى متوقفة. اطلب الاستعادة إلى نقطة زمنية مرة أخرى لإعادة تشغيلها.');
    END LOOP;
  END IF;
  RETURN jsonb_build_object('ok', true, 'credited_sar', round(p_amount_sar, 4), 'owed_paid_sar', paid, 'mode', mode);
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_hold_open(p_service text, p_amount_sar numeric, p_ref text,
  p_expires_at timestamptz DEFAULT NULL, p_meta jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; h public.app_wallet_holds; s public.app_wallet_services; gate jsonb; mode text;
BEGIN
  w := app_private.wallet_lock();
  mode := CASE WHEN w.billing_mode = 'wallet' THEN 'wallet' ELSE 'shadow' END;
  SELECT * INTO s FROM public.app_wallet_services WHERE service_key = p_service;
  IF s.service_key IS NULL THEN RETURN jsonb_build_object('ok', false, 'amount_sar', 0, 'mode', mode, 'reason', 'unknown_service'); END IF;
  IF p_amount_sar IS NULL OR p_amount_sar <= 0 OR nullif(btrim(p_ref), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'amount_sar', 0, 'mode', mode, 'reason', 'invalid_input');
  END IF;
  SELECT * INTO h FROM public.app_wallet_holds WHERE ref = p_ref;
  IF h.id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'hold_ref', h.ref, 'amount_sar', h.amount_sar,
      'mode', CASE WHEN h.shadow THEN 'shadow' ELSE 'wallet' END, 'already', true);
  END IF;
  IF mode = 'wallet' THEN
    gate := public.app_wallet_can_spend(p_service, p_amount_sar);
    IF NOT (gate->>'ok')::boolean THEN
      RETURN jsonb_build_object('ok', false, 'amount_sar', 0, 'mode', mode, 'reason', gate->>'reason');
    END IF;
  END IF;
  INSERT INTO public.app_wallet_holds(service_key, ref, amount_sar, expires_at, shadow, meta)
  VALUES (p_service, p_ref, round(p_amount_sar, 4), p_expires_at, mode = 'shadow', coalesce(p_meta, '{}'::jsonb)) RETURNING * INTO h;
  IF mode = 'wallet' THEN
    UPDATE public.app_wallet SET held_sar = held_sar + h.amount_sar, version = version + 1, updated_at = now() WHERE id;
    INSERT INTO public.app_wallet_ledger(kind, service_key, amount_sar, pocket, ref, meta, balance_after, by_user)
    VALUES ('hold', p_service, 0, 'main', 'hold:' || p_ref,
      jsonb_build_object('hold_ref', p_ref, 'held_amount_sar', h.amount_sar), w.balance_sar, app_private.app_user_id());
  END IF;
  RETURN jsonb_build_object('ok', true, 'hold_ref', h.ref, 'amount_sar', h.amount_sar, 'mode', mode);
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_hold_settle(p_ref text, p_settled_total_sar numeric,
  p_final boolean DEFAULT false, p_meta jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; h public.app_wallet_holds; mode text; delta numeric; outstanding numeric;
  reduction numeric; released numeric := 0; over numeric; over_delta numeric; requested numeric;
  previous_requested numeric; previous_over numeric; target numeric;
BEGIN
  w := app_private.wallet_lock();
  SELECT * INTO h FROM public.app_wallet_holds WHERE ref = p_ref FOR UPDATE;
  IF h.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', 0, 'mode', 'shadow', 'reason', 'unknown_hold'); END IF;
  mode := CASE WHEN h.shadow OR w.billing_mode <> 'wallet' THEN 'shadow' ELSE 'wallet' END;
  IF p_settled_total_sar IS NULL OR p_settled_total_sar < 0 THEN
    RETURN jsonb_build_object('ok', false, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', 0, 'mode', mode, 'reason', 'invalid_amount');
  END IF;
  requested := round(p_settled_total_sar, 4);
  previous_requested := coalesce((h.meta->>'requested_settled_sar')::numeric, h.settled_sar);
  previous_over := coalesce((h.meta->>'over_hold_sar')::numeric, 0);
  over := greatest(0, requested - h.amount_sar);
  over_delta := greatest(0, over - previous_over);
  IF h.state IN ('settled', 'released', 'expired') THEN
    IF h.state = 'settled' AND requested = previous_requested THEN
      RETURN jsonb_build_object('ok', true, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', over, 'mode', mode, 'already', true);
    END IF;
    RETURN jsonb_build_object('ok', false, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', over, 'mode', mode, 'reason', 'hold_closed');
  END IF;
  IF requested < previous_requested THEN
    RETURN jsonb_build_object('ok', false, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', over, 'mode', mode, 'reason', 'settlement_regresses');
  END IF;
  IF h.meta ? 'requested_settled_sar' AND requested = previous_requested THEN
    RETURN jsonb_build_object('ok', true, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', over, 'mode', mode, 'already', true);
  END IF;
  target := least(requested, h.amount_sar);
  delta := target - h.settled_sar;
  outstanding := greatest(0, h.amount_sar - h.settled_sar);
  IF p_final THEN released := greatest(0, h.amount_sar - target); END IF;
  IF mode = 'shadow' THEN
    UPDATE public.app_wallet_holds SET settled_sar = target,
      state = CASE WHEN p_final THEN 'settled' ELSE 'open' END, closed_at = CASE WHEN p_final THEN now() ELSE closed_at END,
      meta = meta || coalesce(p_meta, '{}'::jsonb) || jsonb_build_object('requested_settled_sar', requested, 'over_hold_sar', over) WHERE id = h.id;
    RETURN jsonb_build_object('ok', true, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', over, 'mode', mode);
  END IF;
  reduction := CASE WHEN p_final THEN outstanding ELSE delta END;
  IF delta > 0 OR over_delta > 0 THEN
    PERFORM app_private.wallet_write_debit('hold_settle', h.service_key, round(delta, 4),
      'hold:' || p_ref || ':settle:' || trim(to_char(requested, 'FM999999999999990.0000')),
      jsonb_build_object('hold_ref', p_ref, 'over_hold_sar', over, 'over_hold_delta_sar', over_delta) || coalesce(p_meta, '{}'::jsonb));
  END IF;
  UPDATE public.app_wallet SET held_sar = greatest(0, held_sar - reduction), version = version + 1, updated_at = now()
   WHERE id RETURNING * INTO w;
  UPDATE public.app_wallet_holds SET settled_sar = target,
    state = CASE WHEN p_final THEN 'settled' ELSE 'open' END, closed_at = CASE WHEN p_final THEN now() ELSE closed_at END,
    meta = meta || coalesce(p_meta, '{}'::jsonb) || jsonb_build_object('requested_settled_sar', requested, 'over_hold_sar', over) WHERE id = h.id;
  IF p_final THEN
    INSERT INTO public.app_wallet_ledger(kind, service_key, amount_sar, pocket, ref, meta, balance_after, by_user)
    VALUES ('hold_release', h.service_key, 0, 'main', 'hold:' || p_ref || ':final',
      jsonb_build_object('hold_ref', p_ref, 'released_sar', released) || coalesce(p_meta, '{}'::jsonb), w.balance_sar, app_private.app_user_id());
  END IF;
  PERFORM app_private.wallet_check_alerts();
  RETURN jsonb_build_object('ok', true, 'settled_sar', round(delta, 4), 'released_sar', round(released, 4),
    'over_hold_sar', round(over, 4), 'mode', mode);
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_hold_release(p_ref text, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; h public.app_wallet_holds; released numeric; mode text;
BEGIN
  w := app_private.wallet_lock();
  SELECT * INTO h FROM public.app_wallet_holds WHERE ref = p_ref FOR UPDATE;
  IF h.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'released_sar', 0, 'reason', 'unknown_hold'); END IF;
  mode := CASE WHEN h.shadow OR w.billing_mode <> 'wallet' THEN 'shadow' ELSE 'wallet' END;
  IF h.state <> 'open' THEN RETURN jsonb_build_object('ok', true, 'released_sar', 0, 'mode', mode, 'already', true); END IF;
  released := greatest(0, h.amount_sar - h.settled_sar);
  UPDATE public.app_wallet_holds SET state = CASE WHEN p_reason = 'expired' THEN 'expired' ELSE 'released' END,
    closed_at = now(), meta = meta || jsonb_build_object('release_reason', p_reason) WHERE id = h.id;
  IF mode = 'wallet' THEN
    UPDATE public.app_wallet SET held_sar = greatest(0, held_sar - released), version = version + 1, updated_at = now() WHERE id RETURNING * INTO w;
    INSERT INTO public.app_wallet_ledger(kind, service_key, amount_sar, pocket, ref, meta, balance_after, by_user)
    VALUES ('hold_release', h.service_key, 0, 'main', 'hold:' || p_ref || ':release',
      jsonb_build_object('hold_ref', p_ref, 'released_sar', released, 'reason', p_reason), w.balance_sar, app_private.app_user_id());
  END IF;
  RETURN jsonb_build_object('ok', true, 'released_sar', released, 'mode', mode);
END $$;

CREATE OR REPLACE FUNCTION app_private.wallet_expire_holds() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; h record; n integer := 0;
BEGIN
  w := app_private.wallet_lock();
  IF w.billing_mode <> 'wallet' THEN RETURN 0; END IF;
  FOR h IN SELECT ref FROM public.app_wallet_holds WHERE state = 'open' AND expires_at <= now() ORDER BY opened_at FOR UPDATE LOOP
    PERFORM public.app_wallet_hold_release(h.ref, 'expired');
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_summary() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; s public.app_ai_billing_settings; held numeric; included numeric := 0; available numeric; avg_daily numeric;
  today_spend numeric; alerts jsonb; low_threshold numeric; alarm numeric; start_day date;
BEGIN
  IF NOT app_private.has('technical', 'billing.view') THEN RAISE EXCEPTION 'Permission required: billing view' USING ERRCODE = '42501'; END IF;
  SELECT * INTO w FROM public.app_wallet WHERE id;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  IF w.included_month = app_private.ai_month_of(now()) THEN included := w.included_sar; END IF;
  held := w.held_sar + app_private.wallet_ai_holds();
  available := greatest(0, w.balance_sar + included - held - w.floor_sar);
  start_day := (now() AT TIME ZONE app_private.ai_zone())::date - 13;
  SELECT coalesce(-sum(amount_sar) / 14, 0), coalesce(-sum(amount_sar) FILTER (WHERE (l.at AT TIME ZONE app_private.ai_zone())::date = (now() AT TIME ZONE app_private.ai_zone())::date), 0)
    INTO avg_daily, today_spend FROM public.app_wallet_ledger l
   WHERE l.kind IN ('charge', 'hold_settle') AND l.amount_sar < 0
     AND (l.at AT TIME ZONE app_private.ai_zone())::date BETWEEN start_day AND (now() AT TIME ZONE app_private.ai_zone())::date;
  alerts := app_private.wallet_alert_values();
  low_threshold := coalesce((alerts->>'low_balance_sar')::numeric, greatest(200, avg_daily * 7));
  alarm := coalesce((alerts->>'daily_alarm_sar')::numeric, greatest(100, avg_daily * 3));
  RETURN jsonb_build_object(
    'mode', w.billing_mode, 'shadow', w.billing_mode <> 'wallet', 'state', w.state,
    'balance_sar', round(w.balance_sar, 2), 'included_sar', round(included, 2), 'included_month', w.included_month,
    'held_sar', round(held, 2), 'floor_sar', round(w.floor_sar, 2), 'available_sar', round(available, 2),
    'owed_sar', round(w.owed_sar, 2), 'grace_since', w.grace_since, 'read_only_on', app_private.wallet_read_only_on(),
    'runway_days', CASE WHEN avg_daily > 0 THEN round(available / avg_daily, 1) END,
    'today_spend_sar', round(today_spend, 2), 'alarm_sar', round(alarm, 2), 'low_balance_sar', round(low_threshold, 2),
    'topup_min_sar', s.topup_min_sar, 'topup_max_sar', s.topup_max_sar,
    'low', w.billing_mode = 'wallet' AND available <= low_threshold);
END $$;

DO $wallet_grants$
DECLARE t text; f text;
BEGIN
  FOREACH t IN ARRAY ARRAY['app_wallet_services', 'app_wallet', 'app_wallet_ledger', 'app_wallet_holds'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'app_private.wallet_append_only()', 'app_private.wallet_lock()', 'app_private.wallet_ai_holds()',
    'app_private.wallet_raw_available(text,boolean)', 'app_private.wallet_alert_values()', 'app_private.wallet_check_alerts()',
    'app_private.wallet_notice(text,text,text,text,text,text,text)', 'app_private.wallet_read_only_on()',
    'app_private.wallet_record_owed(text,numeric,text,jsonb,text,text)',
    'app_private.wallet_incurred_debit(text,numeric,text,jsonb)',
    'app_private.wallet_write_debit(text,text,numeric,text,jsonb,boolean)', 'app_private.wallet_expire_holds()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'public.app_wallet_available(text)', 'public.app_wallet_can_spend(text,numeric)',
    'public.app_wallet_charge(text,numeric,text,jsonb)', 'public.app_wallet_credit(text,numeric,text,text,jsonb)',
    'public.app_wallet_hold_open(text,numeric,text,timestamptz,jsonb)', 'public.app_wallet_hold_settle(text,numeric,boolean,jsonb)',
    'public.app_wallet_hold_release(text,text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $wallet_grants$;
REVOKE ALL ON FUNCTION public.app_wallet_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_wallet_summary() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

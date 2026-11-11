BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.app_wallet ADD COLUMN IF NOT EXISTS subscriptions_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE public.app_subscription_items (
  item text PRIMARY KEY REFERENCES public.app_wallet_services(service_key),
  label_ar text NOT NULL,
  label_en text NOT NULL,
  module text NOT NULL CHECK (module IN ('core', 'developers', 'marketers')),
  self_serve boolean NOT NULL DEFAULT false,
  needs_fleet boolean NOT NULL DEFAULT false
);
INSERT INTO public.app_subscription_items(item, label_ar, label_en, module, self_serve, needs_fleet) VALUES
  ('base_developers', 'الباقة الأساسية للمطورين', 'Developers base plan', 'developers', false, false),
  ('base_marketers', 'الباقة الأساسية للمسوقين', 'Marketers base plan', 'marketers', false, false),
  ('whatsapp_line_unofficial', 'خط واتساب مع الهاتف السحابي', 'WhatsApp line with cloud phone', 'core', false, true),
  ('whatsapp_line_official', 'خط واتساب الرسمي', 'Official WhatsApp line', 'core', false, true),
  ('storage_pack_50', 'حزمة تخزين ٥٠ جيجابايت', '50 GB storage pack', 'core', true, false),
  ('pitr', 'الاستعادة إلى نقطة زمنية', 'Point-in-time recovery', 'core', true, true)
ON CONFLICT (item) DO NOTHING;

CREATE TABLE public.app_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item text NOT NULL REFERENCES public.app_subscription_items(item),
  quantity integer NOT NULL CHECK (quantity > 0),
  ref text NOT NULL UNIQUE CHECK (btrim(ref) <> ''),
  starts_on date NOT NULL,
  renews_on date NOT NULL,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'owed', 'paused', 'cancelled')),
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  shadow boolean NOT NULL DEFAULT false,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX app_subscriptions_due ON public.app_subscriptions(state, renews_on);

CREATE TABLE public.app_addon_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item text NOT NULL REFERENCES public.app_subscription_items(item),
  quantity integer NOT NULL CHECK (quantity > 0),
  state text NOT NULL DEFAULT 'requested' CHECK (state IN ('requested', 'in_progress', 'done', 'refused')),
  requested_by uuid,
  ref text NOT NULL UNIQUE CHECK (btrim(ref) <> ''),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION app_private.wallet_entitlement(p_item text, p_ref text, p_entitled boolean,
  p_paid_until date, p_note text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE module text := CASE p_item
  WHEN 'pitr' THEN 'recovery'
  WHEN 'whatsapp_line_unofficial' THEN 'whatsapp_line'
  WHEN 'whatsapp_line_official' THEN 'whatsapp_official'
  WHEN 'calling_connection_month' THEN 'calling' END;
BEGIN
  IF module IS NOT NULL AND pg_catalog.to_regprocedure('app_private.entitlement_set(text,boolean,text,date,text)') IS NOT NULL THEN
    EXECUTE 'SELECT app_private.entitlement_set($1, $2, $3, $4, $5)'
      USING module, p_entitled, 'addon', p_paid_until, 'wallet subscription ' || p_ref || ': ' || p_note;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION app_private.wallet_subscription_entitlement() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE wallet_mode text;
BEGIN
  SELECT billing_mode INTO wallet_mode FROM public.app_wallet WHERE id;
  IF NOT NEW.shadow AND wallet_mode = 'wallet' THEN
    PERFORM app_private.wallet_entitlement(NEW.item, NEW.ref, NEW.state IN ('active', 'owed'),
      CASE WHEN NEW.state IN ('active', 'owed') THEN NEW.renews_on ELSE (now() AT TIME ZONE app_private.ai_zone())::date END,
      'state ' || NEW.state || CASE WHEN NEW.cancel_at_period_end THEN ', cancellation at period end' ELSE '' END);
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER app_wallet_subscription_entitlement
AFTER UPDATE OF state, cancel_at_period_end, renews_on ON public.app_subscriptions
FOR EACH ROW EXECUTE FUNCTION app_private.wallet_subscription_entitlement();

CREATE OR REPLACE FUNCTION app_private.wallet_subscription_debit(p_subscription uuid, p_amount numeric, p_ref text, p_meta jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; s public.app_subscriptions; charge jsonb;
BEGIN
  w := app_private.wallet_lock();
  SELECT * INTO s FROM public.app_subscriptions WHERE id = p_subscription FOR UPDATE;
  charge := public.app_wallet_charge(s.item, p_amount, p_ref, p_meta);
  IF coalesce((charge->>'ok')::boolean, false) THEN
    UPDATE public.app_subscriptions SET state = 'active', meta = meta || jsonb_build_object('last_charge_ref', p_ref, 'last_charged_sar', p_amount) WHERE id = s.id;
    RETURN jsonb_build_object('ok', true, 'charged_sar', p_amount, 'owed', false);
  END IF;
  IF (charge->>'reason') NOT IN ('insufficient_funds', 'wallet_read_only') THEN RETURN charge; END IF;
  UPDATE public.app_wallet SET owed_sar = owed_sar + p_amount, state = 'grace', grace_since = coalesce(grace_since, now()),
    version = version + 1, updated_at = now() WHERE id;
  UPDATE public.app_subscriptions SET state = CASE WHEN s.item = 'pitr' THEN 'paused' ELSE 'owed' END,
    meta = meta || jsonb_build_object('owed_ref', p_ref, 'owed_amount_sar', p_amount) WHERE id = s.id;
  INSERT INTO public.app_wallet_ledger(kind, service_key, amount_sar, pocket, ref, meta, balance_after, by_user)
  VALUES ('owed', s.item, 0, 'main', p_ref, jsonb_build_object('owed_amount_sar', p_amount, 'subscription_id', s.id), w.balance_sar, app_private.app_user_id());
  PERFORM app_private.wallet_notice('owed', 'owed:' || p_ref,
    'A subscription payment is owed', 'هناك مبلغ مستحق لاشتراك',
    'SAR ' || app_private.ai_money(p_amount) || ' is owed for ' || s.item || '. The next wallet top-up pays this first.',
    'المبلغ المستحق هو ' || app_private.ai_money(p_amount) || ' ريال للاشتراك ' || s.item || '. يُسدد أولاً من شحن المحفظة القادم.');
  RETURN jsonb_build_object('ok', true, 'charged_sar', 0, 'owed', true, 'reason', 'insufficient_funds');
END $$;

CREATE OR REPLACE FUNCTION public.app_subscription_activate(p_item text, p_quantity integer, p_ref text,
  p_meta jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; i public.app_subscription_items; s public.app_subscriptions; today date;
  next_month date; price numeric; amount numeric; days_in_month integer; days_left integer; mode text; charge jsonb;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only the server activates a subscription' USING ERRCODE = '42501'; END IF;
  w := app_private.wallet_lock();
  mode := CASE WHEN w.billing_mode = 'wallet' THEN 'wallet' ELSE 'shadow' END;
  SELECT * INTO i FROM public.app_subscription_items WHERE item = p_item;
  IF i.item IS NULL THEN RETURN jsonb_build_object('ok', false, 'charged_sar', 0, 'mode', mode, 'reason', 'unknown_service'); END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 OR nullif(btrim(p_ref), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'charged_sar', 0, 'mode', mode, 'reason', 'invalid_input');
  END IF;
  SELECT * INTO s FROM public.app_subscriptions WHERE ref = p_ref;
  IF s.id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'subscription_id', s.id, 'charged_sar', 0,
      'mode', CASE WHEN s.shadow THEN 'shadow' ELSE 'wallet' END, 'already', true);
  END IF;
  today := (now() AT TIME ZONE app_private.ai_zone())::date;
  next_month := (date_trunc('month', today) + interval '1 month')::date;
  INSERT INTO public.app_subscriptions(item, quantity, ref, starts_on, renews_on, shadow, meta)
  VALUES (p_item, p_quantity, p_ref, today, next_month, mode = 'shadow', coalesce(p_meta, '{}'::jsonb)) RETURNING * INTO s;
  IF mode = 'shadow' THEN RETURN jsonb_build_object('ok', true, 'subscription_id', s.id, 'charged_sar', 0, 'mode', mode); END IF;
  price := app_private.price_for(p_item, today);
  days_in_month := extract(day FROM (next_month - interval '1 day')::date)::integer;
  days_left := days_in_month - extract(day FROM today)::integer + 1;
  amount := CASE WHEN price IS NULL THEN 0 ELSE round(price * p_quantity * days_left / days_in_month, 4) END;
  charge := app_private.wallet_subscription_debit(s.id, amount, 'sub:' || p_ref,
    coalesce(p_meta, '{}'::jsonb) || jsonb_build_object('prorated_days', days_left, 'days_in_month', days_in_month,
      'price_unset', price IS NULL, 'subscription_id', s.id));
  IF NOT coalesce((charge->>'ok')::boolean, false) THEN
    UPDATE public.app_subscriptions SET state = 'paused', meta = meta || jsonb_build_object('activation_error', charge->>'reason') WHERE id = s.id;
    RETURN jsonb_build_object('ok', false, 'subscription_id', s.id, 'charged_sar', 0, 'mode', mode, 'reason', charge->>'reason');
  END IF;
  SELECT * INTO s FROM public.app_subscriptions WHERE id = s.id;
  PERFORM app_private.wallet_entitlement(s.item, s.ref, s.state IN ('active', 'owed'), s.renews_on, 'activated');
  RETURN jsonb_build_object('ok', true, 'subscription_id', s.id, 'charged_sar', charge->>'charged_sar', 'mode', mode,
    'owed', coalesce((charge->>'owed')::boolean, false));
END $$;

CREATE OR REPLACE FUNCTION public.app_subscription_end(p_ref text, p_at_period_end boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE s public.app_subscriptions;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only the server ends a subscription' USING ERRCODE = '42501'; END IF;
  PERFORM app_private.wallet_lock();
  UPDATE public.app_subscriptions SET cancel_at_period_end = p_at_period_end,
    state = CASE WHEN p_at_period_end THEN state ELSE 'cancelled' END WHERE ref = p_ref RETURNING * INTO s;
  IF s.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'unknown_subscription'); END IF;
  RETURN jsonb_build_object('ok', true, 'subscription_id', s.id, 'state', s.state, 'cancel_at_period_end', s.cancel_at_period_end);
END $$;

CREATE OR REPLACE FUNCTION app_private.wallet_subscription_renew_on(p_today date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; s record; today date; mon date; price numeric; amount numeric; charge jsonb;
  charged numeric := 0; renewed integer := 0; cancelled integer := 0; grace_days numeric;
BEGIN
  IF p_today IS NULL THEN RAISE EXCEPTION 'A renewal date is required' USING ERRCODE = 'WS422'; END IF;
  w := app_private.wallet_lock();
  IF NOT w.subscriptions_enabled OR w.billing_mode <> 'wallet' THEN
    RETURN jsonb_build_object('ok', true, 'charged_sar', 0, 'mode', 'shadow', 'renewed', 0);
  END IF;
  today := p_today;
  mon := date_trunc('month', today)::date;
  IF extract(day FROM today)::integer = 1 THEN
    FOR s IN SELECT q.* FROM public.app_subscriptions q WHERE q.state IN ('active', 'owed') AND q.cancel_at_period_end FOR UPDATE LOOP
      UPDATE public.app_subscriptions SET state = 'cancelled' WHERE id = s.id;
      cancelled := cancelled + 1;
    END LOOP;
    FOR s IN SELECT q.* FROM public.app_subscriptions q WHERE q.state = 'active' AND q.renews_on <= today ORDER BY q.renews_on, q.id FOR UPDATE LOOP
      IF EXISTS (SELECT 1 FROM public.app_wallet_ledger WHERE kind = 'charge' AND ref = 'renew:' || s.id || ':' || to_char(mon, 'YYYY-MM'))
         OR EXISTS (SELECT 1 FROM public.app_wallet_ledger WHERE kind = 'owed' AND ref = 'renew:' || s.id || ':' || to_char(mon, 'YYYY-MM')) THEN
        UPDATE public.app_subscriptions SET renews_on = (mon + interval '1 month')::date WHERE id = s.id;
        CONTINUE;
      END IF;
      price := app_private.price_for(s.item, mon);
      amount := CASE WHEN price IS NULL THEN 0 ELSE round(price * s.quantity, 4) END;
      charge := app_private.wallet_subscription_debit(s.id, amount, 'renew:' || s.id || ':' || to_char(mon, 'YYYY-MM'),
        jsonb_build_object('subscription_id', s.id, 'month', mon, 'price_unset', price IS NULL));
      IF coalesce((charge->>'ok')::boolean, false) THEN
        charged := charged + coalesce((charge->>'charged_sar')::numeric, 0);
        renewed := renewed + 1;
        UPDATE public.app_subscriptions SET renews_on = (mon + interval '1 month')::date WHERE id = s.id;
      END IF;
    END LOOP;
  END IF;
  SELECT * INTO w FROM public.app_wallet WHERE id;
  FOR s IN SELECT q.* FROM public.app_subscriptions q WHERE q.state = 'owed' ORDER BY q.starts_on, q.id FOR UPDATE LOOP
    grace_days := coalesce(extract(epoch FROM (now() - w.grace_since)) / 86400, 0);
    IF s.item LIKE 'base_%' AND grace_days >= 14 AND w.state <> 'read_only' THEN
      UPDATE public.app_wallet SET state = 'read_only', version = version + 1, updated_at = now() WHERE id RETURNING * INTO w;
      PERFORM app_private.wallet_notice('read_only', 'read_only:' || to_char(mon, 'YYYY-MM'),
        'The workspace is now read-only', 'أصبحت مساحة العمل للقراءة فقط',
        'The base plan has been owed for 14 days. Records and messages remain available; paid changes wait until the balance is topped up.',
        'مضى ١٤ يوماً على استحقاق الباقة الأساسية. تبقى السجلات والرسائل متاحة، وتنتظر التغييرات المدفوعة حتى شحن الرصيد.');
    ELSIF s.item NOT LIKE 'base_%' AND grace_days >= 7 THEN
      PERFORM app_private.wallet_notice('grace_step', 'grace:' || s.id || ':' || today,
        'A paid add-on is still waiting for payment', 'خدمة مدفوعة ما زالت تنتظر السداد',
        s.item || ' is still active while its payment is owed. Top up the wallet to keep it running.',
        'الخدمة ' || s.item || ' ما زالت تعمل مع وجود مبلغ مستحق. اشحن المحفظة لاستمرارها.');
    END IF;
    IF s.item IN ('whatsapp_line_unofficial', 'whatsapp_line_official') AND grace_days >= 30 THEN
      UPDATE public.app_subscriptions SET state = 'paused' WHERE id = s.id;
      PERFORM app_private.wallet_notice('grace_step', 'paused:' || s.id || ':' || to_char(mon, 'YYYY-MM'),
        'A WhatsApp line subscription is paused', 'توقف اشتراك خط واتساب',
        'The line is paused after 30 days owed. Incoming records are kept. Top up and contact Wassel to restore the line.',
        'توقف الخط بعد ٣٠ يوماً من الاستحقاق مع بقاء السجلات. اشحن المحفظة وتواصل مع وصل لإعادته.');
    END IF;
  END LOOP;
  PERFORM app_private.wallet_check_alerts();
  RETURN jsonb_build_object('ok', true, 'charged_sar', charged, 'mode', 'wallet', 'renewed', renewed, 'cancelled', cancelled);
END $$;

CREATE OR REPLACE FUNCTION public.app_subscription_renew() RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$ SELECT app_private.wallet_subscription_renew_on((now() AT TIME ZONE app_private.ai_zone())::date) $$;

CREATE OR REPLACE FUNCTION app_private.wallet_read_only_on() RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.app_subscriptions WHERE state = 'owed' AND item LIKE 'base_%')
    THEN (SELECT grace_since + interval '14 days' FROM public.app_wallet WHERE id) ELSE NULL END
$$;

CREATE OR REPLACE FUNCTION public.app_subscriptions_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
BEGIN
  IF NOT app_private.has('technical', 'billing.view') THEN RAISE EXCEPTION 'Permission required: billing view' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'item', s.item, 'label_ar', i.label_ar, 'label_en', i.label_en,
      'price_sar', app_private.price_for(s.item), 'quantity', s.quantity, 'state', s.state, 'starts_on', s.starts_on,
      'renews_on', s.renews_on, 'cancel_at_period_end', s.cancel_at_period_end) ORDER BY s.starts_on, s.id), '[]'::jsonb)
      FROM public.app_subscriptions s JOIN public.app_subscription_items i ON i.item = s.item WHERE NOT s.shadow),
    'catalogue', (SELECT coalesce(jsonb_agg(jsonb_build_object('item', i.item, 'label_ar', i.label_ar, 'label_en', i.label_en,
      'price_sar', app_private.price_for(i.item), 'self_serve', i.self_serve) ORDER BY i.item), '[]'::jsonb) FROM public.app_subscription_items i),
    'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'item', r.item, 'quantity', r.quantity,
      'state', r.state, 'created_at', r.created_at, 'note', r.note) ORDER BY r.created_at DESC), '[]'::jsonb) FROM public.app_addon_requests r));
END $$;

CREATE OR REPLACE FUNCTION public.app_addon_request(p_item text, p_quantity integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE i public.app_subscription_items; r public.app_addon_requests;
BEGIN
  IF NOT app_private.has('technical', 'billing.subscriptions_manage') THEN RAISE EXCEPTION 'Permission required: subscriptions manage' USING ERRCODE = '42501'; END IF;
  SELECT * INTO i FROM public.app_subscription_items WHERE item = p_item;
  IF i.item IS NULL OR NOT i.self_serve THEN RAISE EXCEPTION 'This add-on is not self-serve' USING ERRCODE = 'WS422'; END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 THEN RAISE EXCEPTION 'Choose a quantity of at least one' USING ERRCODE = 'WS422'; END IF;
  INSERT INTO public.app_addon_requests(item, quantity, requested_by, ref)
  VALUES (p_item, p_quantity, app_private.app_user_id(), 'addon:' || gen_random_uuid()::text) RETURNING * INTO r;
  RETURN jsonb_build_object('ok', true, 'id', r.id, 'item', r.item, 'quantity', r.quantity, 'state', r.state, 'created_at', r.created_at);
END $$;

CREATE OR REPLACE FUNCTION public.app_subscription_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE s public.app_subscriptions; i public.app_subscription_items;
BEGIN
  IF NOT app_private.has('technical', 'billing.subscriptions_manage') THEN RAISE EXCEPTION 'Permission required: subscriptions manage' USING ERRCODE = '42501'; END IF;
  PERFORM app_private.wallet_lock();
  SELECT * INTO s FROM public.app_subscriptions WHERE id = p_id FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'No such subscription' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO i FROM public.app_subscription_items WHERE item = s.item;
  IF NOT i.self_serve OR s.state = 'cancelled' THEN RAISE EXCEPTION 'This subscription cannot be cancelled here' USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_subscriptions SET cancel_at_period_end = true WHERE id = s.id;
  RETURN jsonb_build_object('ok', true, 'id', s.id, 'cancel_at_period_end', true, 'renews_on', s.renews_on);
END $$;

DO $subscription_cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'app-billing-renew';
    PERFORM cron.schedule('app-billing-renew', '10 21 * * *', 'select public.app_subscription_renew(); select app_private.wallet_check_alerts();');
  END IF;
END $subscription_cron$;

DO $subscription_grants$
DECLARE t text; f text;
BEGIN
  FOREACH t IN ARRAY ARRAY['app_subscription_items', 'app_subscriptions', 'app_addon_requests'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['app_private.wallet_entitlement(text,text,boolean,date,text)',
    'app_private.wallet_subscription_entitlement()', 'app_private.wallet_subscription_debit(uuid,numeric,text,jsonb)',
    'app_private.wallet_subscription_renew_on(date)',
    'public.app_subscription_activate(text,integer,text,jsonb)', 'public.app_subscription_end(text,boolean)', 'public.app_subscription_renew()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $subscription_grants$;
REVOKE ALL ON FUNCTION public.app_subscriptions_list(), public.app_addon_request(text, integer), public.app_subscription_cancel(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_subscriptions_list(), public.app_addon_request(text, integer), public.app_subscription_cancel(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

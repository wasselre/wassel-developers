-- Wassel-line limits, recheck 1 (Sales V1 S3).
--
-- 1. When a Wassel line's grace days run out while the wallet is owed, the assistant's new messages on it wait.
--    That is now shown to people in the app: app_whatsapp_lines_billing_wait() lists those lines for the line
--    banner, behind the same permissions as the down-line banner (Sales conversations.line_status, Technical
--    connections.view). One rule decides both the wait and the banner: app_private.wa_line_billing_wait.
-- 2. The wallet's 7-day notice no longer says a Wassel line "is still active": it says what happens when the line's
--    grace days end. The wallet's renewal body (20261112100003) is otherwise unchanged and is replaced only where
--    it exists.
-- 3. A retry a Wassel person asks for after three wrong codes or two wrong PINs starts the count again:
--    app_whatsapp_line_order_reset_attempts (service role only, called by the signed callback).
SET LOCAL lock_timeout = '5s';

-- Does a live Wassel line wait for billing now? Its subscription is paused, or it is owed and the wallet has been
-- owed for longer than the line's grace days.
CREATE OR REPLACE FUNCTION app_private.wa_line_billing_wait(p_session text, p_at timestamptz DEFAULT now()) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_order uuid; v_paused boolean; v_owed boolean; v_since timestamptz; v_grace integer;
BEGIN
  IF to_regprocedure('public.app_wallet_status()') IS NULL
     OR to_regclass('public.app_subscriptions') IS NULL
     OR to_regclass('public.app_whatsapp_line_orders') IS NULL THEN RETURN false; END IF;
  FOR v_order IN
    SELECT o.id FROM public.app_whatsapp_line_orders o
     WHERE o.connection_session = p_session AND o.state = 'live'
  LOOP
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.app_subscriptions WHERE ref = $1 AND state = ''paused''),
                    EXISTS (SELECT 1 FROM public.app_subscriptions WHERE ref = $1 AND state = ''owed'' AND NOT shadow)'
      INTO v_paused, v_owed USING 'wa_line:' || v_order::text;
    IF coalesce(v_paused, false) THEN
      EXECUTE 'SELECT public.app_wallet_status()';  -- as 20261112700500 did
      RETURN true;
    END IF;
    IF coalesce(v_owed, false) AND to_regclass('public.app_wallet') IS NOT NULL THEN
      EXECUTE 'SELECT grace_since FROM public.app_wallet WHERE id' INTO v_since;
      v_grace := coalesce((app_private.wa_line_caps(p_session) ->> 'grace_days')::integer, 7);
      IF v_since IS NOT NULL AND p_at >= v_since + make_interval(days => v_grace) THEN RETURN true; END IF;
    END IF;
  END LOOP;
  RETURN false;
END $$;

-- 20261116950000's rule, now through wa_line_billing_wait. Replies inside the 24-hour window are never held.
CREATE OR REPLACE FUNCTION app_private.wa_agent_billing_paused(p_session text, p_chat text, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.wa_agent_recent_inbound(p_session, p_chat, p_at) THEN RETURN false; END IF;
  RETURN app_private.wa_line_billing_wait(p_session, p_at);
END $$;

-- The lines whose assistant is waiting for the wallet, for the banner.
CREATE OR REPLACE FUNCTION public.app_whatsapp_lines_billing_wait()
RETURNS TABLE (session_name text, label_ar text, label_en text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT (app_private.has('sales', 'conversations.line_status') OR app_private.has('technical', 'connections.view')) THEN
    RAISE EXCEPTION 'Permission required: WhatsApp line status' USING ERRCODE = 'WS403';
  END IF;
  RETURN QUERY
  SELECT c.session_name, coalesce(nullif(c.label_ar, ''), c.session_name), coalesce(nullif(c.label_en, ''), c.session_name)
    FROM public.app_whatsapp_connections c
   WHERE EXISTS (SELECT 1 FROM public.app_whatsapp_line_orders o WHERE o.connection_session = c.session_name AND o.state = 'live')
     AND app_private.wa_line_billing_wait(c.session_name, now())
   ORDER BY c.session_name;
END $$;

-- Service role only (the signed callback): a retry from HQ starts the wrong-code and wrong-PIN counts again.
CREATE OR REPLACE FUNCTION public.app_whatsapp_line_order_reset_attempts(p_order uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_order public.app_whatsapp_line_orders;
BEGIN
  UPDATE public.app_whatsapp_line_orders SET attempts = 0, wrong_pins = 0, updated_at = now()
   WHERE id = p_order AND state IN ('waiting_for_code', 'pin_needed') RETURNING * INTO v_order;
  IF NOT FOUND THEN RAISE EXCEPTION 'Line order not waiting for a code or PIN' USING ERRCODE = 'WS409'; END IF;
  RETURN to_jsonb(v_order);
END $$;

REVOKE ALL ON FUNCTION app_private.wa_line_billing_wait(text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_whatsapp_lines_billing_wait() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_lines_billing_wait() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.app_whatsapp_line_order_reset_attempts(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_order_reset_attempts(uuid) TO service_role;

-- 20261112100003's renewal, with the Wassel-line wording of the 7-day notice. Replaced only where it exists.
DO $do$
BEGIN
  IF to_regprocedure('app_private.wallet_subscription_renew_on(date)') IS NOT NULL THEN
    EXECUTE $f$
CREATE OR REPLACE FUNCTION app_private.wallet_subscription_renew_on(p_today date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; s record; i public.app_subscription_items; today date; mon date; price numeric; amount numeric; charge jsonb;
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
    FOR s IN SELECT q.* FROM public.app_subscriptions q WHERE q.state IN ('active', 'owed') AND q.cancel_at_period_end AND NOT q.shadow FOR UPDATE LOOP
      UPDATE public.app_subscriptions SET state = 'cancelled' WHERE id = s.id;
      cancelled := cancelled + 1;
    END LOOP;
    FOR s IN SELECT q.* FROM public.app_subscriptions q WHERE q.state = 'active' AND q.renews_on <= today AND NOT q.shadow ORDER BY q.renews_on, q.id FOR UPDATE LOOP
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
  FOR s IN SELECT q.* FROM public.app_subscriptions q WHERE q.state = 'owed' AND NOT q.shadow ORDER BY q.starts_on, q.id FOR UPDATE LOOP
    SELECT * INTO i FROM public.app_subscription_items WHERE item = s.item;
    grace_days := coalesce(extract(epoch FROM (now() - w.grace_since)) / 86400, 0);
    IF s.item LIKE 'base_%' AND grace_days >= 14 AND w.state <> 'read_only' THEN
      UPDATE public.app_wallet SET state = 'read_only', version = version + 1, updated_at = now() WHERE id RETURNING * INTO w;
      PERFORM app_private.wallet_notice('read_only', 'read_only:' || to_char(mon, 'YYYY-MM'),
        'New paid services are paused', 'تم إيقاف الخدمات المدفوعة الجديدة',
        'The base plan has been owed for 14 days. New paid services are paused until the amount due is paid. Existing records and messages remain available.',
        'مضى ١٤ يوماً على استحقاق الباقة الأساسية. تم إيقاف الخدمات المدفوعة الجديدة حتى سداد المبلغ المستحق. تبقى السجلات والرسائل الحالية متاحة.');
    ELSIF s.item NOT LIKE 'base_%' AND grace_days >= 7 THEN
      IF s.item = 'whatsapp_line_unofficial' THEN
        -- A Wassel line: after its grace days (set in Wassel HQ) the assistant's new messages wait (20261116960000).
        PERFORM app_private.wallet_notice('grace_step', 'grace:' || s.id || ':' || mon,
          'A WhatsApp line is waiting for payment', 'خط واتساب ينتظر السداد',
          i.label_en || ': once this line''s grace days end, the assistant''s new messages on it wait until the wallet is topped up; replies and your own messages continue.',
          'خط «' || i.label_ar || '»: بعد انتهاء أيام السماح لهذا الخط تنتظر رسائل المساعد الجديدة عليه حتى شحن المحفظة؛ الردود ورسائلكم أنتم مستمرة.');
      ELSE
        PERFORM app_private.wallet_notice('grace_step', 'grace:' || s.id || ':' || mon,
          'A paid add-on is still waiting for payment', 'خدمة مدفوعة ما زالت تنتظر السداد',
          i.label_en || ' is still active while its payment is owed. Top up the wallet to keep it running.',
          'الخدمة «' || i.label_ar || '» ما زالت تعمل مع وجود مبلغ مستحق. اشحن المحفظة لاستمرارها.');
      END IF;
      IF s.item = 'pitr' THEN
        UPDATE public.app_subscriptions SET state = 'paused', meta = meta || jsonb_build_object('paused_after_owed', true) WHERE id = s.id;
      END IF;
    END IF;
    IF s.item IN ('whatsapp_line_unofficial', 'whatsapp_line_official') AND grace_days >= 30 THEN
      UPDATE public.app_subscriptions SET state = 'paused', meta = meta || jsonb_build_object('paused_after_owed', true) WHERE id = s.id;
      PERFORM app_private.wallet_notice('grace_step', 'paused:' || s.id || ':' || to_char(mon, 'YYYY-MM'),
        'A WhatsApp line subscription is paused', 'توقف اشتراك خط واتساب',
        i.label_en || ' is paused after 30 days owed. Incoming records are kept. Top up the wallet to restore the line.',
        'توقفت خدمة «' || i.label_ar || '» بعد ٣٠ يوماً من الاستحقاق مع بقاء السجلات. اشحن المحفظة لإعادتها.');
    END IF;
  END LOOP;
  PERFORM app_private.wallet_check_alerts();
  RETURN jsonb_build_object('ok', true, 'charged_sar', charged, 'mode', 'wallet', 'renewed', renewed, 'cancelled', cancelled);
END $$;
$f$;
  END IF;
END $do$;

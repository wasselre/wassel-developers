-- Official WhatsApp broadcasts on route 3 (the client's card pays Meta), Sales V1 S2 review round 1.
-- 1. app_whatsapp_broadcast_estimate keeps its signature and its wallet fields (price_sar, total_sar: Wassel's
--    resale price, used only by the opt-in route-1 hold) and adds Meta's list rate without Wassel's margin or
--    discount: meta_price_usd, meta_price_sar, meta_total_sar, usd_to_sar. The rate is the price list's recorded
--    cost for whatsapp_official_marketing (a USD 0.05 placeholder today, not Saudi Arabia's published rate). The
--    server picks which basis to show from walletMetaBillingEnabled. No price is invented: no row, a non-USD row
--    or no exchange rate gives null.
-- 2. app_whatsapp_broadcast_spend_month(p_month): this month's official-line messages that Meta priced, for
--    holders of Sales broadcasts.view or broadcasts.send. Company totals by pricing category only, never a line,
--    a customer or a message. Per-line usage stays behind Technical whatsapp.usage.view.
-- Backward compatible: same estimate signature (old callers ignore the new keys); one new read-only function.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_estimate(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_count integer; v_price numeric; v_broadcast public.app_whatsapp_broadcasts;
  v_usd numeric; v_rate numeric; v_meta numeric;
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  IF NOT app_private.has('sales', 'broadcasts.send') THEN RAISE EXCEPTION 'Broadcast permission required' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO v_broadcast FROM public.app_whatsapp_broadcasts WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown broadcast' USING ERRCODE = 'WS404'; END IF;
  IF v_broadcast.status = 'draft' THEN SELECT count(*) INTO v_count FROM app_private.whatsapp_audience(v_broadcast.audience);
  ELSE SELECT count(*) INTO v_count FROM public.app_whatsapp_broadcast_recipients WHERE broadcast_id = p_id AND status <> 'skipped'; END IF;
  IF to_regprocedure('app_private.wa_wallet_price(text)') IS NOT NULL THEN v_price := app_private.wa_wallet_price('whatsapp_official_marketing'); END IF;
  -- Meta's list rate: the recorded USD cost per message, no margin, no discount.
  IF to_regclass('public.app_price_list') IS NOT NULL THEN
    EXECUTE $q$SELECT cost_amount * cost_factor FROM public.app_price_list
      WHERE service_key = 'whatsapp_official_marketing' AND is_active AND cost_basis = 'usd'
        AND effective_from <= (now() AT TIME ZONE 'Asia/Riyadh')::date
      ORDER BY effective_from DESC LIMIT 1$q$ INTO v_usd;
  END IF;
  IF v_usd IS NOT NULL AND to_regclass('public.app_ai_billing_settings') IS NOT NULL THEN
    EXECUTE 'SELECT usd_to_sar FROM public.app_ai_billing_settings LIMIT 1' INTO v_rate;
  END IF;
  IF v_usd IS NOT NULL AND v_rate IS NOT NULL AND v_rate > 0 THEN v_meta := round(v_usd * v_rate, 4); END IF;
  RETURN jsonb_build_object('count', v_count, 'price_sar', v_price,
    'total_sar', CASE WHEN v_price IS NULL THEN NULL ELSE v_count * v_price END, 'currency', 'SAR',
    'meta_price_usd', v_usd, 'usd_to_sar', CASE WHEN v_meta IS NULL THEN NULL ELSE v_rate END,
    'meta_price_sar', v_meta, 'meta_total_sar', CASE WHEN v_meta IS NULL THEN NULL ELSE round(v_count * v_meta, 2) END);
END $$;

CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_spend_month(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_month date; v_from timestamptz; v_to timestamptz; v_result jsonb;
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  IF NOT (app_private.has('sales', 'broadcasts.view') OR app_private.has('sales', 'broadcasts.send')) THEN
    RAISE EXCEPTION 'Broadcast permission required' USING ERRCODE = 'WS403';
  END IF;
  IF p_month IS NULL THEN RAISE EXCEPTION 'month is required' USING ERRCODE = 'WS422'; END IF;
  v_month := date_trunc('month', p_month)::date;
  -- The month in Riyadh, as people read it.
  v_from := v_month::timestamp AT TIME ZONE 'Asia/Riyadh';
  v_to := (v_month + interval '1 month')::timestamp AT TIME ZONE 'Asia/Riyadh';
  -- Meta prices a message once per status; a message counts once, by the category Meta gave it.
  WITH messages AS (
    SELECT e.message_id, max(e.pricing_category) AS category,
      bool_or(e.billable IS TRUE) AS paid, bool_and(e.billable IS FALSE) AS free
      FROM public.app_whatsapp_usage_events e
      JOIN public.app_whatsapp_cloud_lines l ON l.session_name = e.line
     WHERE coalesce(e.happened_at, e.created_at) >= v_from AND coalesce(e.happened_at, e.created_at) < v_to
     GROUP BY e.message_id
  )
  SELECT jsonb_build_object(
    'month', v_month,
    'paid', jsonb_build_object(
      'marketing', count(*) FILTER (WHERE paid AND category = 'marketing'),
      'utility', count(*) FILTER (WHERE paid AND category = 'utility'),
      'authentication', count(*) FILTER (WHERE paid AND category = 'authentication'),
      'other', count(*) FILTER (WHERE paid AND coalesce(category, '') NOT IN ('marketing', 'utility', 'authentication'))),
    'paid_total', count(*) FILTER (WHERE paid),
    'free_total', count(*) FILTER (WHERE free),
    'unknown_total', count(*) FILTER (WHERE NOT paid AND NOT free))
    INTO v_result FROM messages;
  RETURN v_result;
END $$;

REVOKE ALL ON FUNCTION public.app_whatsapp_broadcast_spend_month(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_broadcast_spend_month(date) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

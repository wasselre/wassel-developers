-- WhatsApp workspace «الاستهلاك والتكلفة» (docs/whatsapp/workspace.md "Usage and costs").
-- 1. app_whatsapp_cloud_usage_prepare counted a message once per receipt (sent, delivered, read each added to the
--    day), against its own rule that the first receipt alone counts. Now only a message's first receipt adds to
--    app_whatsapp_usage; later receipts still keep their own event row. The receipts of one message wait for each
--    other (a transaction lock on the message id), so two at once cannot both count it.
-- 2. The official lines' daily counts are rebuilt from the receipt log: each message once, on the day and line of
--    its first receipt, by the category Meta gave it. Cloud-phone data and recorded costs are kept as they are.
-- 3. app_whatsapp_usage_overview(p_month): seats (employee lines and official numbers) and the month's paid Meta
--    messages by category with Meta's list rate (USD from the price list, no margin, converted with the AI
--    billing rate), for holders of whatsapp.usage.view. No rate, no amount: nothing is invented.
-- Backward compatible: same prepare signature and result; one new read-only function. No key changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_usage_prepare(
  p_message_id text, p_status text, p_line text, p_happened_at timestamptz,
  p_category text, p_model text, p_type text, p_deprecated_billable boolean DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_billable boolean; v_meter text; v_source text; v_hold text; v_event public.app_whatsapp_usage_events;
  v_inserted boolean; v_first boolean;
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  IF p_message_id IS NULL OR p_status IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_whatsapp_cloud_lines WHERE session_name = p_line) THEN
    RAISE EXCEPTION 'A registered line and Meta message status are required';
  END IF;
  -- pricing.billable is deprecated: regular is billable, every free_* type is not.
  v_billable := CASE WHEN p_type = 'regular' THEN true WHEN p_type LIKE 'free\_%' ESCAPE '\' THEN false ELSE NULL END;
  v_meter := CASE p_category WHEN 'marketing' THEN 'whatsapp_official_marketing'
    WHEN 'utility' THEN 'whatsapp_official_utility' WHEN 'authentication' THEN 'whatsapp_official_authentication'
    WHEN 'service' THEN 'whatsapp_official_service' ELSE NULL END;
  SELECT send_source INTO v_source FROM public.chat_messages WHERE id = p_message_id;
  -- Only a broadcast whose hold is still open takes this message; a late one is plain usage.
  SELECT b.wallet_hold_ref INTO v_hold
    FROM public.app_whatsapp_broadcast_recipients r JOIN public.app_whatsapp_broadcasts b ON b.id = r.broadcast_id
   WHERE r.message_id = p_message_id AND app_private.wa_broadcast_hold_open(b.wallet_hold_ref) LIMIT 1;
  -- The receipts of one message wait for each other, so only one of them is its first.
  PERFORM pg_advisory_xact_lock(hashtextextended('wa_usage:' || p_message_id, 0));
  v_first := NOT EXISTS (SELECT 1 FROM public.app_whatsapp_usage_events WHERE message_id = p_message_id);
  INSERT INTO public.app_whatsapp_usage_events(message_id, status, line, happened_at, pricing_category,
    pricing_model, pricing_type, billable, deprecated_billable, send_source, meter, hold_ref)
  VALUES (p_message_id, p_status, p_line, p_happened_at, p_category, p_model, p_type, v_billable,
    p_deprecated_billable, v_source, v_meter, v_hold)
  ON CONFLICT (message_id, status) DO NOTHING
  RETURNING * INTO v_event;
  v_inserted := FOUND;
  -- A retry keeps the event's hold: the wallet's answer to the hold charge decides (hold_closed → plain usage).
  IF NOT v_inserted THEN SELECT * INTO v_event FROM public.app_whatsapp_usage_events WHERE message_id = p_message_id AND status = p_status; END IF;
  -- A message counts once in the day's use: on its first receipt.
  IF v_inserted AND v_first THEN
    PERFORM public.app_whatsapp_usage_record(p_line, 'official', coalesce(p_happened_at, now())::date, 0,
      CASE WHEN p_category = 'marketing' THEN 1 ELSE 0 END,
      CASE WHEN p_category = 'utility' THEN 1 ELSE 0 END,
      CASE WHEN p_category = 'authentication' THEN 1 ELSE 0 END,
      CASE WHEN p_category = 'service' THEN 1 ELSE 0 END,
      CASE WHEN v_billable AND v_meter IS NOT NULL THEN 1 ELSE 0 END, NULL);
  END IF;
  RETURN jsonb_build_object('recorded', v_inserted, 'message_id', v_event.message_id, 'status', v_event.status,
    'meter', v_event.meter, 'billable', v_event.billable, 'send_source', v_event.send_source,
    'hold_ref', v_event.hold_ref, 'wallet_completed', v_event.wallet_completed, 'charged_sar', v_event.charged_sar);
END $$;

-- Rebuild the official lines' message counts from the receipt log (each message once, as above).
UPDATE public.app_whatsapp_usage
   SET meta_marketing = 0, meta_utility = 0, meta_authentication = 0, meta_service = 0, billable_count = 0, updated_at = now()
 WHERE kind = 'official';
WITH first_receipt AS (
  SELECT DISTINCT ON (e.message_id) e.line, coalesce(e.happened_at, e.created_at)::date AS day,
    e.pricing_category AS category, (e.billable IS TRUE AND e.meter IS NOT NULL) AS billable
    FROM public.app_whatsapp_usage_events e
   ORDER BY e.message_id, e.created_at
)
INSERT INTO public.app_whatsapp_usage(line, kind, day, meta_marketing, meta_utility, meta_authentication, meta_service, billable_count)
SELECT line, 'official', day,
  count(*) FILTER (WHERE category = 'marketing'), count(*) FILTER (WHERE category = 'utility'),
  count(*) FILTER (WHERE category = 'authentication'), count(*) FILTER (WHERE category = 'service'),
  count(*) FILTER (WHERE billable)
  FROM first_receipt GROUP BY line, day
ON CONFLICT (line, day) DO UPDATE SET
  meta_marketing = EXCLUDED.meta_marketing, meta_utility = EXCLUDED.meta_utility,
  meta_authentication = EXCLUDED.meta_authentication, meta_service = EXCLUDED.meta_service,
  billable_count = EXCLUDED.billable_count, updated_at = now();

-- Meta's list rate for one category in SAR: the price list's USD cost (no margin) times the AI billing rate.
CREATE FUNCTION app_private.wa_meta_list_rate_sar(p_category text) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_usd numeric; v_rate numeric;
BEGIN
  IF to_regclass('public.app_price_list') IS NULL OR to_regclass('public.app_ai_billing_settings') IS NULL THEN RETURN NULL; END IF;
  EXECUTE $q$SELECT cost_amount * cost_factor FROM public.app_price_list
    WHERE service_key = $1 AND is_active AND cost_basis = 'usd'
      AND effective_from <= (now() AT TIME ZONE 'Asia/Riyadh')::date
    ORDER BY effective_from DESC LIMIT 1$q$ INTO v_usd USING 'whatsapp_official_' || p_category;
  IF v_usd IS NULL THEN RETURN NULL; END IF;
  EXECUTE 'SELECT usd_to_sar FROM public.app_ai_billing_settings LIMIT 1' INTO v_rate;
  IF v_rate IS NULL OR v_rate <= 0 THEN RETURN NULL; END IF;
  RETURN round(v_usd * v_rate, 4);
END $$;
REVOKE ALL ON FUNCTION app_private.wa_meta_list_rate_sar(text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.app_whatsapp_usage_overview(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_month date; v_from timestamptz; v_to timestamptz; v_paid jsonb; v_free integer; v_rates jsonb;
  v_estimate numeric; v_priced boolean; v_employee integer; v_employee_paired integer; v_official integer;
BEGIN
  IF NOT app_private.has('whatsapp', 'whatsapp.usage.view') THEN
    RAISE EXCEPTION 'Permission required: WhatsApp usage' USING ERRCODE = 'WS403';
  END IF;
  IF p_month IS NULL THEN RAISE EXCEPTION 'month is required' USING ERRCODE = 'WS422'; END IF;
  v_month := date_trunc('month', p_month)::date;
  v_from := v_month::timestamp AT TIME ZONE 'Asia/Riyadh';
  v_to := (v_month + interval '1 month')::timestamp AT TIME ZONE 'Asia/Riyadh';

  -- Seats: every line the company holds today. An employee line counts from the moment it is added; the
  -- connected ones are those with a paired number.
  SELECT count(*) FILTER (WHERE l.session_name IS NULL), count(*) FILTER (WHERE l.session_name IS NULL AND c.paired_phone IS NOT NULL),
         count(*) FILTER (WHERE l.session_name IS NOT NULL)
    INTO v_employee, v_employee_paired, v_official
    FROM public.app_whatsapp_connections c LEFT JOIN public.app_whatsapp_cloud_lines l ON l.session_name = c.session_name;

  -- Paid messages this month, each once, by the category Meta gave it, in the month of its first stored receipt
  -- (as the daily rows count it), so a message sent on the last day and read on the next counts in one month only.
  WITH messages AS (
    SELECT e.message_id, max(e.pricing_category) AS category,
      bool_or(e.billable IS TRUE) AS paid, bool_and(e.billable IS FALSE) AS free,
      (array_agg(coalesce(e.happened_at, e.created_at) ORDER BY e.created_at))[1] AS first_at
      FROM public.app_whatsapp_usage_events e
     WHERE coalesce(e.happened_at, e.created_at) >= v_from - interval '3 days' AND coalesce(e.happened_at, e.created_at) < v_to + interval '3 days'
     GROUP BY e.message_id
  ), month_messages AS (
    SELECT * FROM messages WHERE first_at >= v_from AND first_at < v_to
  )
  SELECT jsonb_build_object(
      'marketing', count(*) FILTER (WHERE paid AND category = 'marketing'),
      'utility', count(*) FILTER (WHERE paid AND category = 'utility'),
      'authentication', count(*) FILTER (WHERE paid AND category = 'authentication'),
      'other', count(*) FILTER (WHERE paid AND coalesce(category, '') NOT IN ('marketing', 'utility', 'authentication'))),
    count(*) FILTER (WHERE free)
    INTO v_paid, v_free FROM month_messages;

  v_rates := jsonb_build_object('marketing', app_private.wa_meta_list_rate_sar('marketing'),
    'utility', app_private.wa_meta_list_rate_sar('utility'), 'authentication', app_private.wa_meta_list_rate_sar('authentication'));
  -- An amount only when every paid category has a rate; otherwise none, never a partial sum shown as the total.
  v_priced := (v_paid->>'other')::int = 0 AND NOT EXISTS (
    SELECT 1 FROM jsonb_each_text(v_rates) r WHERE r.value IS NULL AND (v_paid->>r.key)::int > 0);
  IF v_priced THEN
    SELECT round(coalesce(sum((v_paid->>r.key)::int * r.value::numeric), 0), 2) INTO v_estimate
      FROM jsonb_each_text(v_rates) r WHERE r.value IS NOT NULL;
  END IF;

  RETURN jsonb_build_object(
    'month', v_month,
    'seats', jsonb_build_object('employee', v_employee, 'employee_connected', v_employee_paired, 'official', v_official),
    'paid', v_paid, 'paid_total', (SELECT sum(value::int) FROM jsonb_each_text(v_paid)), 'free_total', v_free,
    'rates_sar', v_rates, 'estimate_sar', v_estimate, 'currency', 'SAR');
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_usage_overview(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_usage_overview(date) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

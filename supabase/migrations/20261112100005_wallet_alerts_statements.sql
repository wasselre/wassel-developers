BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE TABLE public.app_wallet_alert_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  low_balance_sar numeric(14,2) CHECK (low_balance_sar >= 0),
  daily_alarm_sar numeric(14,2) CHECK (daily_alarm_sar >= 0),
  recipients uuid[] NOT NULL DEFAULT '{}'::uuid[],
  pause_ai_on_alarm boolean NOT NULL DEFAULT false,
  low_alerted boolean NOT NULL DEFAULT false,
  low_cycle bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.app_wallet_alert_settings(id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE TABLE public.app_billing_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('low_balance', 'daily_alarm', 'owed', 'grace_step', 'read_only', 'storage_80', 'storage_100', 'topup_paid')),
  period text NOT NULL,
  recipient_ids uuid[] NOT NULL,
  read_by uuid[] NOT NULL DEFAULT '{}'::uuid[],
  title_ar text NOT NULL,
  title_en text NOT NULL,
  body_ar text NOT NULL,
  body_en text NOT NULL,
  url text NOT NULL DEFAULT '/settings/plan',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, period)
);

CREATE TABLE public.app_wallet_months (
  month date PRIMARY KEY CHECK (month = date_trunc('month', month)::date),
  opening_sar numeric(14,4) NOT NULL,
  topups_sar numeric(14,4) NOT NULL,
  money_in_sar numeric(14,4) NOT NULL,
  money_out_sar numeric(14,4) NOT NULL,
  charges_by_service jsonb NOT NULL DEFAULT '{}'::jsonb,
  holds_open_sar numeric(14,4) NOT NULL,
  included_granted_sar numeric(14,4) NOT NULL,
  included_expired_sar numeric(14,4) NOT NULL,
  owed_sar numeric(14,4) NOT NULL,
  closing_sar numeric(14,4) NOT NULL,
  closed_at timestamptz NOT NULL DEFAULT now(),
  frozen boolean NOT NULL DEFAULT true CHECK (frozen)
);

CREATE OR REPLACE FUNCTION app_private.wallet_alert_recipients() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
  WITH chosen AS (
    SELECT u.id FROM public.app_wallet_alert_settings s JOIN public.users u ON u.id = ANY (s.recipients) AND u.is_active WHERE s.id
  ), holders AS (
    SELECT u.id FROM public.users u
     WHERE u.is_active AND app_private.user_scope(app_private.workspace_of_kind('technical'), u.id, 'billing.view') <> 'none'
  )
  SELECT coalesce(array_agg(DISTINCT x.id), '{}'::uuid[])
    FROM (SELECT id FROM chosen UNION ALL SELECT id FROM holders WHERE NOT EXISTS (SELECT 1 FROM chosen)) x
$$;

CREATE OR REPLACE FUNCTION app_private.wallet_notice(p_kind text, p_period text, p_title_en text, p_title_ar text,
  p_body_en text, p_body_ar text, p_url text DEFAULT '/settings/plan') RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_wallet WHERE id AND billing_mode = 'wallet') THEN RETURN; END IF;
  INSERT INTO public.app_billing_notices(kind, period, recipient_ids, title_en, title_ar, body_en, body_ar, url)
  VALUES (p_kind, p_period, app_private.wallet_alert_recipients(), p_title_en, p_title_ar, p_body_en, p_body_ar, p_url)
  ON CONFLICT (kind, period) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION app_private.wallet_alert_values() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE s public.app_wallet_alert_settings; avg_daily numeric; today date := (now() AT TIME ZONE app_private.ai_zone())::date;
BEGIN
  SELECT * INTO s FROM public.app_wallet_alert_settings WHERE id;
  SELECT coalesce(-sum(amount_sar) / 14, 0) INTO avg_daily FROM public.app_wallet_ledger
   WHERE kind IN ('charge', 'hold_settle') AND amount_sar < 0
     AND at >= ((today - 13)::timestamp AT TIME ZONE app_private.ai_zone());
  RETURN jsonb_build_object('low_balance_sar', coalesce(s.low_balance_sar, greatest(200, avg_daily * 7)),
    'daily_alarm_sar', coalesce(s.daily_alarm_sar, greatest(100, avg_daily * 3)),
    'pause_ai_on_alarm', s.pause_ai_on_alarm, 'average_daily_sar', avg_daily);
END $$;

CREATE OR REPLACE FUNCTION app_private.wallet_check_alerts() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; s public.app_wallet_alert_settings; alerts jsonb; available numeric; today_spend numeric;
  low numeric; alarm numeric; today date := (now() AT TIME ZONE app_private.ai_zone())::date; low_now boolean; alarm_now boolean;
BEGIN
  SELECT * INTO w FROM public.app_wallet WHERE id FOR UPDATE;
  IF w.billing_mode <> 'wallet' THEN RETURN; END IF;
  SELECT * INTO s FROM public.app_wallet_alert_settings WHERE id FOR UPDATE;
  alerts := app_private.wallet_alert_values();
  low := (alerts->>'low_balance_sar')::numeric;
  alarm := (alerts->>'daily_alarm_sar')::numeric;
  available := greatest(0, w.balance_sar + CASE WHEN w.included_month = app_private.ai_month_of(now()) THEN w.included_sar ELSE 0 END
    - w.held_sar - app_private.wallet_ai_holds() - w.floor_sar);
  SELECT coalesce(-sum(amount_sar), 0) INTO today_spend FROM public.app_wallet_ledger
   WHERE kind IN ('charge', 'hold_settle') AND amount_sar < 0
     AND at >= (today::timestamp AT TIME ZONE app_private.ai_zone())
     AND at < ((today + 1)::timestamp AT TIME ZONE app_private.ai_zone());
  low_now := available <= low;
  alarm_now := today_spend >= alarm;
  IF low_now AND NOT s.low_alerted THEN
    UPDATE public.app_wallet_alert_settings SET low_alerted = true, low_cycle = low_cycle + 1, updated_at = now()
      WHERE id RETURNING * INTO s;
    PERFORM app_private.wallet_notice('low_balance', 'low:' || s.low_cycle,
      'Wallet balance is low: SAR ' || trim(to_char(round(available, 2), 'FM999999999990.00')),
      'رصيد المحفظة منخفض: ' || trim(to_char(round(available, 2), 'FM999999999990.00')) || ' ريال',
      'SAR ' || trim(to_char(round(available, 2), 'FM999999999990.00')) || ' is available after holds and the reserve. Top up to keep paid services running.',
      'المتاح بعد الحجوزات والحد الاحتياطي ' || trim(to_char(round(available, 2), 'FM999999999990.00')) || ' ريال. اشحن المحفظة لاستمرار الخدمات المدفوعة.');
  ELSIF NOT low_now AND s.low_alerted THEN
    UPDATE public.app_wallet_alert_settings SET low_alerted = false, updated_at = now() WHERE id;
  END IF;
  IF alarm_now THEN
    PERFORM app_private.wallet_notice('daily_alarm', 'day:' || today::text,
      'Today''s wallet spend reached SAR ' || trim(to_char(round(today_spend, 2), 'FM999999999990.00')),
      'بلغ صرف المحفظة اليوم ' || trim(to_char(round(today_spend, 2), 'FM999999999990.00')) || ' ريال',
      'The daily spending alarm is SAR ' || trim(to_char(round(alarm, 2), 'FM999999999990.00')) || '. Review usage in the wallet.',
      'حد التنبيه اليومي ' || trim(to_char(round(alarm, 2), 'FM999999999990.00')) || ' ريال. راجع الاستخدام في المحفظة.');
    IF s.pause_ai_on_alarm THEN
      UPDATE public.app_ai_features SET state = 'paused', paused_reason = 'manual', paused_at = now(),
        retry_at = ((today + 1)::timestamp AT TIME ZONE app_private.ai_zone()),
        paused_detail = 'Paused by the wallet daily spending alarm', updated_at = now()
       WHERE state = 'on';
    END IF;
  ELSE
    UPDATE public.app_ai_features SET state = 'on', paused_reason = NULL, paused_at = NULL, paused_detail = NULL,
      retry_at = NULL, probe_until = NULL, updated_at = now()
     WHERE paused_reason = 'manual' AND paused_detail = 'Paused by the wallet daily spending alarm';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.app_billing_notices_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE person uuid := app_private.app_user_id();
BEGIN
  IF person IS NULL THEN RAISE EXCEPTION 'Sign in to read billing notices' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'title_ar', n.title_ar, 'title_en', n.title_en,
    'body_ar', n.body_ar, 'body_en', n.body_en, 'url', n.url, 'created_at', n.created_at) ORDER BY n.created_at DESC)
    FROM public.app_billing_notices n WHERE person = ANY (n.recipient_ids) AND NOT person = ANY (n.read_by)), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.app_billing_notice_read(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE person uuid := app_private.app_user_id();
BEGIN
  IF person IS NULL THEN RAISE EXCEPTION 'Sign in to read billing notices' USING ERRCODE = '42501'; END IF;
  UPDATE public.app_billing_notices SET read_by = array_append(read_by, person)
   WHERE id = p_id AND person = ANY (recipient_ids) AND NOT person = ANY (read_by);
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_alert_settings_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE s public.app_wallet_alert_settings; w public.app_wallet; values_json jsonb;
BEGIN
  IF NOT app_private.has('technical', 'billing.view') THEN RAISE EXCEPTION 'Permission required: billing view' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM public.app_wallet_alert_settings WHERE id;
  SELECT * INTO w FROM public.app_wallet WHERE id;
  values_json := app_private.wallet_alert_values();
  RETURN jsonb_build_object('low_balance_sar', s.low_balance_sar, 'daily_alarm_sar', s.daily_alarm_sar,
    'effective_low_balance_sar', round((values_json->>'low_balance_sar')::numeric, 2),
    'effective_daily_alarm_sar', round((values_json->>'daily_alarm_sar')::numeric, 2),
    'floor_sar', round(w.floor_sar, 2), 'recipients', to_jsonb(app_private.wallet_alert_recipients()),
    'pause_ai_on_alarm', s.pause_ai_on_alarm,
    'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name_ar', u.name_ar, 'name_en', u.name_en) ORDER BY u.name_ar), '[]'::jsonb)
      FROM public.users u WHERE u.is_active));
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_alert_settings_save(p_low numeric, p_alarm numeric, p_floor numeric,
  p_recipients uuid[], p_pause_ai boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE ids uuid[] := coalesce((SELECT array_agg(DISTINCT x) FROM unnest(p_recipients) x), '{}'::uuid[]);
BEGIN
  IF NOT app_private.has('technical', 'billing.manage') THEN RAISE EXCEPTION 'Permission required: billing manage' USING ERRCODE = '42501'; END IF;
  IF (p_low IS NOT NULL AND (p_low < 0 OR p_low <> round(p_low, 2)))
     OR (p_alarm IS NOT NULL AND (p_alarm < 0 OR p_alarm <> round(p_alarm, 2)))
     OR p_floor IS NULL OR p_floor < 0 OR p_floor <> round(p_floor, 2) THEN
    RAISE EXCEPTION 'Wallet limits must be zero or more, to the halala' USING ERRCODE = 'WS422';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(ids) x WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = x AND u.is_active)) THEN
    RAISE EXCEPTION 'Choose active people only' USING ERRCODE = 'WS422';
  END IF;
  PERFORM app_private.wallet_lock();
  UPDATE public.app_wallet SET floor_sar = p_floor, version = version + 1, updated_at = now() WHERE id;
  UPDATE public.app_wallet_alert_settings SET low_balance_sar = p_low, daily_alarm_sar = p_alarm,
    recipients = ids, pause_ai_on_alarm = coalesce(p_pause_ai, false), updated_at = now() WHERE id;
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (app_private.app_user_id(), app_private.workspace_of_kind('technical'), 'wallet_alert_settings_save',
    jsonb_build_object('low_balance_sar', p_low, 'daily_alarm_sar', p_alarm, 'floor_sar', p_floor,
      'people', cardinality(ids), 'pause_ai_on_alarm', coalesce(p_pause_ai, false)));
  RETURN public.app_wallet_alert_settings_get();
END $$;

CREATE OR REPLACE FUNCTION app_private.wallet_month_public(p_month public.app_wallet_months) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
  SELECT jsonb_build_object('month', p_month.month, 'opening_sar', round(p_month.opening_sar, 2),
    'topups_sar', round(p_month.topups_sar, 2), 'money_in_sar', round(p_month.money_in_sar, 2),
    'money_out_sar', round(p_month.money_out_sar, 2),
    'charges_by_service', coalesce((SELECT jsonb_object_agg(e.key, round(e.value::numeric, 2)) FROM jsonb_each_text(p_month.charges_by_service) e), '{}'::jsonb),
    'holds_open_sar', round(p_month.holds_open_sar, 2), 'included_granted_sar', round(p_month.included_granted_sar, 2),
    'included_expired_sar', round(p_month.included_expired_sar, 2), 'owed_sar', round(p_month.owed_sar, 2),
    'closing_sar', round(p_month.closing_sar, 2), 'closed_at', p_month.closed_at, 'frozen', p_month.frozen)
$$;

CREATE OR REPLACE FUNCTION public.app_wallet_month_close(p_month date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; m public.app_wallet_months; previous public.app_wallet_months;
  opening numeric; incoming numeric; outgoing numeric; topups numeric; closing numeric; at_close numeric;
  charges jsonb; holds numeric; granted numeric; expired numeric; owed numeric;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel closes a wallet month' USING ERRCODE = '42501'; END IF;
  IF p_month IS NULL OR p_month <> date_trunc('month', p_month)::date THEN RAISE EXCEPTION 'Pass the first day of a month' USING ERRCODE = 'WS422'; END IF;
  IF now() < app_private.ai_month_end(p_month) + interval '2 days' THEN
    RAISE EXCEPTION 'Wait two days after the month so late entries are counted' USING ERRCODE = 'WS422';
  END IF;
  w := app_private.wallet_lock();
  SELECT * INTO m FROM public.app_wallet_months WHERE month = p_month;
  IF m.month IS NOT NULL THEN RETURN app_private.wallet_month_public(m) || jsonb_build_object('already_closed', true); END IF;
  opening := (SELECT coalesce(sum(amount_sar), 0) FROM public.app_wallet_ledger
    WHERE pocket = 'main' AND at < app_private.ai_month_start(p_month));
  SELECT coalesce(sum(amount_sar) FILTER (WHERE amount_sar > 0), 0),
    coalesce(-sum(amount_sar) FILTER (WHERE amount_sar < 0), 0),
    coalesce(sum(amount_sar) FILTER (WHERE kind = 'topup'), 0)
    INTO incoming, outgoing, topups FROM public.app_wallet_ledger
   WHERE pocket = 'main' AND at >= app_private.ai_month_start(p_month) AND at < app_private.ai_month_end(p_month);
  closing := opening + incoming - outgoing;
  at_close := w.balance_sar - coalesce((SELECT sum(amount_sar) FROM public.app_wallet_ledger
    WHERE pocket = 'main' AND at >= app_private.ai_month_end(p_month)), 0);
  IF round(opening + incoming - outgoing, 2) <> round(closing, 2) OR round(closing, 2) <> round(at_close, 2) THEN
    RAISE EXCEPTION 'Wallet month does not reconcile to the halala' USING ERRCODE = 'WS409';
  END IF;
  SELECT coalesce(jsonb_object_agg(service_key, amount), '{}'::jsonb) INTO charges
    FROM (SELECT service_key, round(-sum(amount_sar), 4) AS amount FROM public.app_wallet_ledger
      WHERE kind IN ('charge', 'hold_settle') AND amount_sar < 0
        AND at >= app_private.ai_month_start(p_month) AND at < app_private.ai_month_end(p_month)
      GROUP BY service_key) x;
  SELECT coalesce(sum(amount_sar - settled_sar), 0) INTO holds FROM public.app_wallet_holds WHERE state = 'open' AND NOT shadow;
  SELECT coalesce(sum(amount_sar) FILTER (WHERE kind = 'included_grant'), 0),
    coalesce(-sum(amount_sar) FILTER (WHERE kind = 'included_expire'), 0) INTO granted, expired
    FROM public.app_wallet_ledger WHERE pocket = 'included'
      AND at >= app_private.ai_month_start(p_month) AND at < app_private.ai_month_end(p_month);
  owed := greatest(0, coalesce((SELECT sum((meta->>'owed_amount_sar')::numeric) FROM public.app_wallet_ledger
      WHERE kind = 'owed' AND at < app_private.ai_month_end(p_month)), 0)
    + coalesce((SELECT sum(amount_sar) FROM public.app_wallet_ledger WHERE kind = 'owed_paid' AND at < app_private.ai_month_end(p_month)), 0));
  INSERT INTO public.app_wallet_months(month, opening_sar, topups_sar, money_in_sar, money_out_sar,
    charges_by_service, holds_open_sar, included_granted_sar, included_expired_sar, owed_sar, closing_sar)
  VALUES (p_month, opening, topups, incoming, outgoing, charges, holds, granted, expired, owed, closing) RETURNING * INTO m;
  RETURN app_private.wallet_month_public(m);
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_usage(p_month date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE mon date := coalesce(date_trunc('month', p_month)::date, app_private.ai_month_of(now()));
BEGIN
  IF NOT app_private.has('technical', 'billing.view') THEN RAISE EXCEPTION 'Permission required: billing view' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('month', mon,
    'by_service', (SELECT coalesce(jsonb_agg(jsonb_build_object('service_key', x.service_key, 'label_ar', s.label_ar, 'label_en', s.label_en,
      'amount_sar', round(x.amount_sar, 2), 'quantity', coalesce(e.quantity, 0), 'unit', coalesce(e.unit, 'unit')) ORDER BY x.amount_sar DESC), '[]'::jsonb)
      FROM (SELECT l.service_key, -sum(l.amount_sar) AS amount_sar FROM public.app_wallet_ledger l
        WHERE l.kind IN ('charge', 'hold_settle') AND l.amount_sar < 0
          AND l.at >= app_private.ai_month_start(mon) AND l.at < app_private.ai_month_end(mon) GROUP BY l.service_key) x
      JOIN public.app_wallet_services s ON s.service_key = x.service_key
      LEFT JOIN (SELECT m.service_key, sum(m.quantity) AS quantity, max(m.unit) AS unit FROM public.app_meter_events m
        WHERE m.month = mon AND m.outcome = 'charged' GROUP BY m.service_key) e ON e.service_key = x.service_key),
    'by_day', (SELECT coalesce(jsonb_agg(jsonb_build_object('day', x.day, 'amount_sar', round(x.amount_sar, 2)) ORDER BY x.day), '[]'::jsonb)
      FROM (SELECT (l.at AT TIME ZONE app_private.ai_zone())::date AS day, -sum(l.amount_sar) AS amount_sar FROM public.app_wallet_ledger l
        WHERE l.kind IN ('charge', 'hold_settle') AND l.amount_sar < 0
          AND l.at >= app_private.ai_month_start(mon) AND l.at < app_private.ai_month_end(mon) GROUP BY 1) x));
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_statements() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
BEGIN
  IF NOT app_private.has('technical', 'billing.statements_view') THEN RAISE EXCEPTION 'Permission required: statements view' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'months', (SELECT coalesce(jsonb_agg(app_private.wallet_month_public(m) ORDER BY m.month DESC), '[]'::jsonb) FROM public.app_wallet_months m),
    'topups', (SELECT coalesce(jsonb_agg(jsonb_build_object('payment_id', p.id, 'net_sar', p.net_sar, 'vat_sar', p.vat_sar,
      'gross_sar', p.gross_sar, 'paid_at', p.paid_at, 'method', p.method, 'bank_ref', p.bank_ref,
      'tax_export_status', coalesce(t.status, 'pending')) ORDER BY p.paid_at DESC), '[]'::jsonb)
      FROM public.app_wallet_payments p LEFT JOIN public.app_wallet_tax_exports t ON t.payment_id = p.id
      WHERE p.status = 'paid'));
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_statement(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE mon date := date_trunc('month', p_month)::date; m public.app_wallet_months;
BEGIN
  IF NOT app_private.has('technical', 'billing.statements_view') THEN RAISE EXCEPTION 'Permission required: statements view' USING ERRCODE = '42501'; END IF;
  SELECT * INTO m FROM public.app_wallet_months WHERE month = mon;
  IF m.month IS NULL THEN RAISE EXCEPTION 'That wallet month is not closed' USING ERRCODE = 'WS422'; END IF;
  RETURN app_private.wallet_month_public(m) || jsonb_build_object('lines', (SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', l.id, 'kind', l.kind, 'service_key', l.service_key, 'label_ar', s.label_ar, 'label_en', s.label_en,
    'amount_sar', round(l.amount_sar, 2), 'pocket', l.pocket, 'ref', l.ref, 'at', l.at,
    'balance_after', round(l.balance_after, 2)) ORDER BY l.at, l.id), '[]'::jsonb)
    FROM public.app_wallet_ledger l LEFT JOIN public.app_wallet_services s ON s.service_key = l.service_key
    WHERE l.at >= app_private.ai_month_start(mon) AND l.at < app_private.ai_month_end(mon)));
END $$;

CREATE OR REPLACE FUNCTION app_private.wallet_monitor_summary() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE w public.app_wallet; avg_daily pg_catalog.numeric; available pg_catalog.numeric; today pg_catalog.date;
BEGIN
  SELECT * INTO w FROM public.app_wallet WHERE id;
  today := (pg_catalog.now() AT TIME ZONE app_private.ai_zone())::date;
  SELECT -pg_catalog.sum(l.amount_sar) / 14 INTO avg_daily
    FROM public.app_wallet_ledger l
   WHERE l.kind IN ('charge', 'hold_settle') AND l.amount_sar < 0
     AND l.at >= ((today - 13)::timestamp AT TIME ZONE app_private.ai_zone());
  avg_daily := CASE WHEN avg_daily IS NULL THEN 0 ELSE avg_daily END;
  available := w.balance_sar
    + CASE WHEN w.included_month = app_private.ai_month_of(pg_catalog.now()) THEN w.included_sar ELSE 0 END
    - w.held_sar - app_private.wallet_ai_holds() - w.floor_sar;
  IF available < 0 THEN available := 0; END IF;
  RETURN pg_catalog.jsonb_build_object(
    'balance', pg_catalog.round(w.balance_sar, 2),
    'daysLeft', CASE WHEN avg_daily > 0 THEN pg_catalog.floor(available / avg_daily)::integer END);
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; available numeric;
BEGIN
  SELECT * INTO w FROM public.app_wallet WHERE id;
  available := greatest(0, w.balance_sar + CASE WHEN w.included_month = app_private.ai_month_of(now()) THEN w.included_sar ELSE 0 END
    - w.held_sar - app_private.wallet_ai_holds() - w.floor_sar);
  RETURN jsonb_build_object('mode', w.billing_mode, 'state', w.state, 'grace_since', w.grace_since,
    'grace_until', w.grace_since + interval '7 days', 'read_only_on', app_private.wallet_read_only_on(),
    'owed_sar', round(w.owed_sar, 2), 'available_sar', round(available, 2),
    'subscriptions', (SELECT coalesce(jsonb_agg(jsonb_build_object('ref', s.ref, 'item', s.item, 'state', s.state)
      ORDER BY s.ref), '[]'::jsonb) FROM public.app_subscriptions s WHERE NOT s.shadow));
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_debit(p_kind text, p_amount_sar numeric, p_ref text,
  p_reason text, p_meta jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; m public.app_wallet_months; mode text; amount numeric := round(p_amount_sar, 4);
  existing numeric; meta jsonb;
BEGIN
  w := app_private.wallet_lock();
  mode := CASE WHEN w.billing_mode = 'wallet' THEN 'wallet' ELSE 'shadow' END;
  IF p_kind IS NULL OR p_kind NOT IN ('adjust', 'refund') OR amount IS NULL OR amount <= 0 OR nullif(btrim(p_ref), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'balance_sar', w.balance_sar, 'mode', mode, 'reason', 'invalid_input');
  END IF;
  SELECT -amount_sar INTO existing FROM public.app_wallet_ledger WHERE kind = p_kind AND ref = p_ref;
  IF existing IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'balance_sar', w.balance_sar, 'mode', 'wallet', 'already', true);
  END IF;
  IF p_kind = 'refund' AND (p_meta IS NULL OR nullif(btrim(p_meta->>'credit_note'), '') IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'balance_sar', w.balance_sar, 'mode', mode, 'reason', 'credit_note_required');
  END IF;
  IF mode = 'shadow' THEN
    RETURN jsonb_build_object('ok', true, 'balance_sar', w.balance_sar, 'mode', mode);
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_wallet_holds WHERE state = 'open' AND NOT shadow)
     OR EXISTS (SELECT 1 FROM public.app_ai_holds WHERE settled_at IS NULL) THEN
    IF p_kind = 'refund' THEN
      RETURN jsonb_build_object('ok', false, 'balance_sar', w.balance_sar, 'mode', mode, 'reason', 'open_holds');
    END IF;
  END IF;
  IF amount > w.balance_sar THEN
    RETURN jsonb_build_object('ok', false, 'balance_sar', w.balance_sar, 'mode', mode, 'reason', 'insufficient_funds');
  END IF;
  IF p_kind = 'refund' THEN
    SELECT * INTO m FROM public.app_wallet_months ORDER BY month DESC LIMIT 1;
    IF m.month IS NULL OR NOT m.frozen OR m.month <> (date_trunc('month', now() AT TIME ZONE app_private.ai_zone()) - interval '1 month')::date THEN
      RETURN jsonb_build_object('ok', false, 'balance_sar', w.balance_sar, 'mode', mode, 'reason', 'month_not_closed');
    END IF;
    IF EXISTS (SELECT 1 FROM public.app_wallet_ledger l
      WHERE l.kind <> 'refund' AND l.pocket = 'main' AND l.amount_sar <> 0
        AND l.at >= app_private.ai_month_end(m.month)) THEN
      RETURN jsonb_build_object('ok', false, 'balance_sar', w.balance_sar, 'mode', mode, 'reason', 'activity_after_close');
    END IF;
  END IF;
  meta := coalesce(p_meta, '{}'::jsonb) || jsonb_build_object('reason', p_reason);
  IF p_kind = 'refund' THEN meta := meta || jsonb_build_object('credit_note', btrim(p_meta->>'credit_note')); END IF;
  PERFORM app_private.wallet_write_debit(p_kind, NULL, amount, p_ref, meta, true);
  PERFORM app_private.wallet_check_alerts();
  SELECT * INTO w FROM public.app_wallet WHERE id;
  RETURN jsonb_build_object('ok', true, 'balance_sar', round(w.balance_sar, 4), 'mode', mode);
END $$;

CREATE OR REPLACE FUNCTION app_private.wallet_over_hold_month(p_month date DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
  WITH selected AS (SELECT coalesce(date_trunc('month', p_month)::date, app_private.ai_month_of(now())) AS month)
  SELECT jsonb_build_object('month', selected.month, 'over_hold_sar', round(coalesce(sum(
    (l.meta->>'over_hold_delta_sar')::numeric) FILTER (WHERE l.kind = 'hold_settle'), 0), 4))
  FROM selected LEFT JOIN public.app_wallet_ledger l ON l.at >= app_private.ai_month_start(selected.month)
    AND l.at < app_private.ai_month_end(selected.month)
  GROUP BY selected.month
$$;

REVOKE ALL ON FUNCTION app_private.wallet_monitor_summary(), app_private.wallet_over_hold_month(date), public.app_wallet_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.wallet_monitor_summary(), app_private.wallet_over_hold_month(date), public.app_wallet_status() TO service_role;

DO $statement_grants$
DECLARE t text; f text;
BEGIN
  FOREACH t IN ARRAY ARRAY['app_wallet_alert_settings', 'app_billing_notices', 'app_wallet_months'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['app_private.wallet_alert_recipients()', 'app_private.wallet_month_public(public.app_wallet_months)',
    'public.app_wallet_month_close(date)', 'public.app_wallet_debit(text,numeric,text,text,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $statement_grants$;
REVOKE ALL ON FUNCTION public.app_billing_notices_list(), public.app_billing_notice_read(uuid),
  public.app_wallet_alert_settings_get(), public.app_wallet_alert_settings_save(numeric,numeric,numeric,uuid[],boolean),
  public.app_wallet_usage(date), public.app_wallet_statements(), public.app_wallet_statement(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_billing_notices_list(), public.app_billing_notice_read(uuid),
  public.app_wallet_alert_settings_get(), public.app_wallet_alert_settings_save(numeric,numeric,numeric,uuid[],boolean),
  public.app_wallet_usage(date), public.app_wallet_statements(), public.app_wallet_statement(date) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

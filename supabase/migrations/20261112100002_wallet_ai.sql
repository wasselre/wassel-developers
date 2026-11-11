BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION app_private.wallet_ai_debit(p_feature text, p_amount numeric, p_ref text, p_meta jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
BEGIN
  RETURN app_private.wallet_incurred_debit('ai', p_amount, p_ref,
    coalesce(p_meta, '{}'::jsonb) || jsonb_build_object('feature', p_feature));
END $$;

CREATE OR REPLACE FUNCTION app_private.wallet_ai_reserve(p_feature text, p_call_site text, p_user_id uuid,
  p_estimate_usd numeric, p_meta jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE at_ts timestamptz := clock_timestamp(); w public.app_wallet; m public.app_ai_months; f public.app_ai_features;
  hour_ts timestamptz; probe boolean := false; wassel boolean; est numeric; available numeric; hold uuid; fkey text;
  person uuid := app_private.ai_person(p_user_id); protected boolean;
BEGIN
  w := app_private.wallet_lock();
  m := app_private.ai_month_open(app_private.ai_month_of(at_ts));
  PERFORM app_private.ai_release_expired(m.month);
  SELECT * INTO m FROM public.app_ai_months WHERE month = m.month;
  fkey := CASE WHEN EXISTS (SELECT 1 FROM public.app_ai_features WHERE key = p_feature) THEN p_feature ELSE 'other' END;
  SELECT * INTO f FROM public.app_ai_features WHERE key = fkey FOR UPDATE;
  IF f.state = 'paused' THEN
    IF f.paused_reason <> 'manual' AND f.retry_at <= at_ts AND (f.probe_until IS NULL OR f.probe_until <= at_ts) THEN probe := true;
    ELSE RETURN jsonb_build_object('ok', false, 'reason', 'feature_paused', 'feature', f.key, 'paused_reason', f.paused_reason, 'retry_at', f.retry_at); END IF;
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
  est := CASE WHEN wassel THEN 0 ELSE round(coalesce(nullif(greatest(p_estimate_usd, 0), 0), f.reserve_usd) * m.usd_to_sar * (1 + m.margin_pct / 100), 4) END;
  protected := fkey = 'whatsapp_assistant';
  available := app_private.wallet_raw_available('ai', protected);
  IF NOT wassel AND est > 0 AND ((NOT protected AND w.state = 'read_only') OR available + (CASE WHEN protected THEN w.credit_limit_sar ELSE 0 END) < est) THEN
    UPDATE public.app_ai_months SET refused_calls = refused_calls + 1, reached_at = coalesce(reached_at, at_ts), updated_at = at_ts WHERE month = m.month;
    PERFORM app_private.wallet_check_alerts();
    RETURN jsonb_build_object('ok', false, 'reason', 'budget_reached', 'feature', f.key, 'month', m.month,
      'available_sar', round(greatest(0, available), 2), 'wallet_state', w.state);
  END IF;
  UPDATE public.app_ai_features SET hour_start = hour_ts,
    hour_calls = CASE WHEN f.hour_start IS NOT DISTINCT FROM hour_ts THEN f.hour_calls + 1 ELSE 1 END,
    probe_until = CASE WHEN probe THEN at_ts + interval '10 minutes' ELSE probe_until END, updated_at = at_ts WHERE key = f.key;
  INSERT INTO public.app_ai_holds(month, feature, call_site, user_id, amount_sar, wassel, probe, created_at, expires_at)
  VALUES (m.month, f.key, left(coalesce(p_call_site, ''), 200), person, est, wassel, probe, at_ts, at_ts + interval '30 minutes')
  RETURNING id INTO hold;
  IF est > 0 THEN UPDATE public.app_ai_months SET held_sar = held_sar + est, updated_at = at_ts WHERE month = m.month; END IF;
  RETURN jsonb_build_object('ok', true, 'hold_id', hold, 'feature', f.key, 'month', m.month, 'probe', probe, 'wassel', wassel, 'mode', 'wallet');
END $$;

CREATE OR REPLACE FUNCTION public.app_ai_reserve(p_feature text, p_call_site text, p_user_id uuid DEFAULT NULL,
  p_estimate_usd numeric DEFAULT NULL, p_meta jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE at_ts timestamptz := clock_timestamp(); m public.app_ai_months; f public.app_ai_features; hour_ts timestamptz;
  probe boolean := false; wassel boolean; est numeric; cap numeric; hold uuid; fkey text; person uuid := app_private.ai_person(p_user_id);
  wallet_mode text; offered boolean;
BEGIN
  IF pg_catalog.to_regprocedure('app_private.ai_feature_in_plan(text)') IS NOT NULL THEN
    EXECUTE 'SELECT app_private.ai_feature_in_plan($1)' INTO offered USING p_feature;
    IF NOT coalesce(offered, false) THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'reason', 'feature_not_offered', 'feature', p_feature);
    END IF;
  END IF;
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only the server reserves AI budget' USING ERRCODE = 'WS403'; END IF;
  SELECT billing_mode INTO wallet_mode FROM public.app_wallet WHERE id;
  IF wallet_mode = 'wallet' THEN RETURN app_private.wallet_ai_reserve(p_feature, p_call_site, p_user_id, p_estimate_usd, p_meta); END IF;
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

CREATE OR REPLACE FUNCTION app_private.ai_ceiling(m public.app_ai_months) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE admin numeric; wallet_mode text;
BEGIN
  SELECT billing_mode INTO wallet_mode FROM public.app_wallet WHERE id;
  IF wallet_mode = 'wallet' THEN RETURN m.used_sar + m.held_sar + public.app_wallet_available('ai'); END IF;
  SELECT coalesce(s.ceiling_sar, m.allowance_sar) INTO admin FROM public.app_ai_billing_settings s WHERE s.id;
  admin := coalesce(admin, m.allowance_sar);
  IF admin < m.allowance_sar THEN RETURN admin; END IF;
  RETURN admin + app_private.ai_prepaid_available(m.month);
END $$;

CREATE OR REPLACE FUNCTION app_private.wallet_ai_usage_bill(p_new public.ai_usage) RETURNS public.ai_usage
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE n public.ai_usage := p_new; w public.app_wallet; h public.app_ai_holds; m public.app_ai_months;
  cls text; sar numeric; wassel boolean; target date; hold_ref uuid; debit jsonb;
BEGIN
  w := app_private.wallet_lock();
  n.user_id := app_private.ai_person(n.user_id);
  n.feature := app_private.ai_feature_of(n.call_site, n.area, coalesce(n.meta, '{}'::jsonb));
  IF coalesce(n.meta->>'ai_hold_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    hold_ref := (n.meta->>'ai_hold_id')::uuid;
    SELECT month INTO target FROM public.app_ai_holds WHERE id = hold_ref;
    IF NOT FOUND THEN hold_ref := NULL; END IF;
  END IF;
  target := coalesce(target, app_private.ai_month_of(n.created_at));
  m := app_private.ai_month_open(target);
  IF m.closed_at IS NOT NULL THEN m := app_private.ai_month_open(app_private.ai_month_of(now())); END IF;
  IF hold_ref IS NOT NULL THEN SELECT * INTO h FROM public.app_ai_holds WHERE id = hold_ref FOR UPDATE; END IF;
  wassel := coalesce(h.wassel, app_private.ai_is_wassel(n.user_id, coalesce(n.meta, '{}'::jsonb), n.created_at));
  cls := CASE WHEN n.provider = 'runner' THEN 'blocked' WHEN n.status = 'error' THEN 'failed' WHEN wassel THEN 'wassel'
              WHEN NOT n.cost_known OR n.cost_usd IS NULL THEN 'unknown' ELSE 'billable' END;
  sar := CASE WHEN cls = 'billable' THEN round(n.cost_usd * m.usd_to_sar * (1 + m.margin_pct / 100), 4) END;
  n.bill_month := m.month; n.bill_class := cls; n.billed_sar := sar; n.hold_id := h.id;
  UPDATE public.app_ai_months SET
    used_sar = used_sar + coalesce(sar, 0), used_cost_usd = used_cost_usd + CASE WHEN cls = 'billable' THEN n.cost_usd ELSE 0 END,
    held_sar = greatest(0, held_sar - CASE WHEN h.id IS NOT NULL AND h.settled_at IS NULL AND h.month = m.month THEN h.amount_sar ELSE 0 END),
    billable_calls = billable_calls + (cls = 'billable')::int, failed_calls = failed_calls + (cls = 'failed')::int,
    unknown_calls = unknown_calls + (cls = 'unknown')::int, wassel_calls = wassel_calls + (cls = 'wassel')::int,
    wassel_cost_usd = wassel_cost_usd + CASE WHEN cls = 'wassel' THEN coalesce(n.cost_usd, 0) ELSE 0 END, updated_at = now()
   WHERE month = m.month;
  IF h.id IS NOT NULL AND h.settled_at IS NOT NULL AND h.outcome = 'settled' THEN NULL;
  ELSIF h.id IS NOT NULL AND h.settled_at IS NULL AND h.month <> m.month THEN
    UPDATE public.app_ai_months SET held_sar = greatest(0, held_sar - h.amount_sar) WHERE month = h.month;
  END IF;
  IF h.id IS NOT NULL THEN
    UPDATE public.app_ai_holds SET settled_at = coalesce(settled_at, now()), outcome = coalesce(outcome, 'settled'), usage_id = coalesce(usage_id, n.id) WHERE id = h.id;
  END IF;
  IF cls = 'billable' THEN
    debit := app_private.wallet_ai_debit(n.feature, sar, n.id::text, jsonb_build_object('ai_month', m.month, 'feature', n.feature));
    IF NOT (debit->>'ok')::boolean THEN RAISE EXCEPTION 'wallet_ai_bill: %', debit->>'reason' USING ERRCODE = 'WS409'; END IF;
  END IF;
  PERFORM app_private.ai_breaker_observe(n.feature, n.status, n.error);
  IF cls = 'billable' THEN PERFORM app_private.wallet_check_alerts(); END IF;
  IF cls = 'blocked' AND NOT EXISTS (SELECT 1 FROM public.system_alerts WHERE kind = 'ai_runner_blocked' AND resolved_at IS NULL) THEN
    INSERT INTO public.system_alerts(kind, severity, detail) VALUES ('ai_runner_blocked', 'error',
      jsonb_build_object('title_en', 'AI billing safeguard', 'title_ar', 'حماية فوترة الذكاء الاصطناعي',
        'body_en', 'An AI call that should have been refused reached billing. It is not charged, and Wassel''s AI report lists it.',
        'body_ar', 'وصل إلى الفوترة طلب ذكاء اصطناعي كان يجب رفضه. لم يُحتسب، ويسرده تقرير وصل للذكاء الاصطناعي.', 'at', n.created_at));
  END IF;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION app_private.ai_usage_bill() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE h public.app_ai_holds; m public.app_ai_months; cls text; sar numeric; wassel boolean; target date; hold_ref uuid;
  wallet_mode text;
BEGIN
  BEGIN
    SELECT billing_mode INTO wallet_mode FROM public.app_wallet WHERE id;
    IF wallet_mode = 'wallet' THEN
      NEW := app_private.wallet_ai_usage_bill(NEW);
      RETURN NEW;
    END IF;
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
      NULL;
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
        jsonb_build_object('title_en', 'AI billing safeguard', 'title_ar', 'حماية فوترة الذكاء الاصطناعي',
          'body_en', 'An AI call that should have been refused reached billing. It is not charged, and Wassel''s AI report lists it.',
          'body_ar', 'وصل إلى الفوترة طلب ذكاء اصطناعي كان يجب رفضه. لم يُحتسب، ويسرده تقرير وصل للذكاء الاصطناعي.', 'at', NEW.created_at));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'ai_usage_bill: % (%)', SQLERRM, SQLSTATE;
    IF wallet_mode = 'wallet' THEN
      NEW.user_id := app_private.ai_person(NEW.user_id);
      NEW.feature := app_private.ai_feature_of(NEW.call_site, NEW.area, coalesce(NEW.meta, '{}'::jsonb));
      IF hold_ref IS NULL AND coalesce(NEW.meta->>'ai_hold_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        hold_ref := (NEW.meta->>'ai_hold_id')::uuid;
      END IF;
      IF hold_ref IS NOT NULL THEN SELECT * INTO h FROM public.app_ai_holds WHERE id = hold_ref FOR UPDATE; END IF;
      wassel := coalesce(h.wassel, app_private.ai_is_wassel(NEW.user_id, coalesce(NEW.meta, '{}'::jsonb), NEW.created_at));
      cls := CASE WHEN NEW.provider = 'runner' THEN 'blocked' WHEN NEW.status = 'error' THEN 'failed' WHEN wassel THEN 'wassel'
        WHEN NOT NEW.cost_known OR NEW.cost_usd IS NULL THEN 'unknown' ELSE 'billable' END;
      target := coalesce(h.month, app_private.ai_month_of(NEW.created_at));
      m := app_private.ai_month_open(target);
      NEW.bill_month := m.month;
      NEW.bill_class := cls;
      NEW.billed_sar := CASE WHEN cls = 'billable' THEN round(NEW.cost_usd * m.usd_to_sar * (1 + m.margin_pct / 100), 4) END;
      NEW.hold_id := h.id;
      IF h.id IS NOT NULL THEN
        UPDATE public.app_ai_months SET held_sar = greatest(0, held_sar - h.amount_sar), updated_at = now() WHERE month = h.month AND h.settled_at IS NULL;
        UPDATE public.app_ai_holds SET settled_at = coalesce(settled_at, now()), outcome = coalesce(outcome, 'settled'),
          usage_id = coalesce(usage_id, NEW.id) WHERE id = h.id;
      END IF;
    ELSE
      NEW.bill_class := NULL; NEW.billed_sar := NULL;
    END IF;
  END;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION app_private.wallet_ai_month_close(p_month date, p_force boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; m public.app_ai_months; fig jsonb; open_holds integer;
BEGIN
  w := app_private.wallet_lock();
  m := app_private.ai_month_open(p_month);
  IF m.closed_at IS NOT NULL THEN RETURN m.summary || jsonb_build_object('already_closed', true); END IF;
  PERFORM app_private.ai_release_expired(p_month);
  SELECT count(*) INTO open_holds FROM public.app_ai_holds WHERE month = p_month AND settled_at IS NULL;
  IF open_holds > 0 AND NOT p_force THEN RAISE EXCEPTION 'AI calls of that month are still running' USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_ai_holds SET settled_at = now(), outcome = 'released' WHERE month = p_month AND settled_at IS NULL;
  UPDATE public.app_ai_months SET held_sar = 0 WHERE month = p_month;
  fig := app_private.ai_month_figures(p_month) || jsonb_build_object('billing_mode', 'wallet', 'wallet_charged_sar', m.used_sar,
    'prepaid_sar', 0, 'extra_sar', 0, 'vat_sar', 0, 'total_sar', 0);
  UPDATE public.app_ai_months SET closed_at = now(), summary = fig, updated_at = now() WHERE month = p_month;
  DELETE FROM public.app_ai_holds WHERE settled_at IS NOT NULL AND month < (p_month - interval '1 month')::date;
  RETURN fig;
END $$;

CREATE OR REPLACE FUNCTION public.app_ai_month_close(p_month date, p_force boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months; s public.app_ai_billing_settings; fig jsonb; open_holds integer; num text; inv uuid;
  extra numeric; prepaid numeric; wallet_mode text;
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
  SELECT billing_mode INTO wallet_mode FROM public.app_wallet WHERE id;
  IF wallet_mode = 'wallet' THEN RETURN app_private.wallet_ai_month_close(p_month, p_force); END IF;
  m := app_private.ai_month_open(p_month);
  IF m.closed_at IS NOT NULL THEN RETURN m.summary || jsonb_build_object('already_closed', true); END IF;
  PERFORM app_private.ai_release_expired(p_month);
  SELECT count(*) INTO open_holds FROM public.app_ai_holds WHERE month = p_month AND settled_at IS NULL;
  IF open_holds > 0 AND NOT p_force THEN RAISE EXCEPTION 'AI calls of that month are still running' USING ERRCODE = 'WS409'; END IF;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  fig := app_private.ai_month_figures(p_month);
  prepaid := (fig->>'prepaid_sar')::numeric;
  extra := (fig->>'extra_sar')::numeric;
  IF extra > 0 AND cardinality(app_private.ai_party_problems('issuer', s.issuer) || app_private.ai_party_problems('buyer', s.buyer)) > 0 THEN
    RAISE EXCEPTION 'Set Wassel''s and the buyer''s details before an invoice is issued (scripts/fleet/ai-billing.mjs configure)' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_ai_holds SET settled_at = now(), outcome = 'released' WHERE month = p_month AND settled_at IS NULL;
  UPDATE public.app_ai_months SET held_sar = 0 WHERE month = p_month;
  IF prepaid > 0 THEN
    INSERT INTO public.app_ai_credit(kind, amount_sar, month, note) VALUES ('applied', -prepaid, p_month, 'AI use beyond the allowance');
  END IF;
  IF extra > 0 THEN
    num := coalesce(s.invoice_prefix, 'AI') || '-' || to_char(p_month, 'YYYYMM');
    inv := app_private.ai_invoice_issue(p_month, num, fig, s);
    fig := fig || jsonb_build_object('invoice_id', inv, 'invoice_number', num);
  END IF;
  UPDATE public.app_ai_months SET closed_at = now(), summary = fig, updated_at = now() WHERE month = p_month;
  DELETE FROM public.app_ai_holds WHERE settled_at IS NOT NULL AND month < (p_month - interval '1 month')::date;
  RETURN fig;
END $$;

CREATE OR REPLACE FUNCTION app_private.wallet_month_roll() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; cur date := app_private.ai_month_of(now()); previous date; s public.app_ai_billing_settings;
  p public.app_ai_plans; expired numeric := 0; granted numeric := 0; credit jsonb;
BEGIN
  w := app_private.wallet_lock();
  IF w.billing_mode <> 'wallet' THEN RETURN jsonb_build_object('ok', true, 'mode', 'shadow', 'granted_sar', 0, 'expired_sar', 0); END IF;
  IF w.included_month = cur THEN RETURN jsonb_build_object('ok', true, 'mode', 'wallet', 'granted_sar', w.included_sar, 'expired_sar', 0, 'already', true); END IF;
  previous := coalesce(w.included_month, (cur - interval '1 month')::date);
  IF w.included_sar > 0 THEN
    expired := w.included_sar;
    UPDATE public.app_wallet SET included_sar = 0, version = version + 1, updated_at = now() WHERE id;
    INSERT INTO public.app_wallet_ledger(kind, service_key, amount_sar, pocket, ref, meta, balance_after)
    VALUES ('included_expire', 'ai', -expired, 'included', 'inc:' || to_char(previous, 'YYYY-MM') || ':expire',
      jsonb_build_object('month', previous), 0);
  END IF;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  SELECT * INTO p FROM public.app_ai_plans WHERE key = s.plan_key;
  IF coalesce(p.allowance_sar, 0) > 0 THEN
    credit := public.app_wallet_credit('included_grant', p.allowance_sar, 'inc:' || to_char(cur, 'YYYY-MM'),
      'Monthly plan allowance', jsonb_build_object('month', cur));
    granted := coalesce((credit->>'credited_sar')::numeric, 0);
  ELSE
    UPDATE public.app_wallet SET included_month = cur, version = version + 1, updated_at = now() WHERE id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'mode', 'wallet', 'granted_sar', granted, 'expired_sar', expired, 'month', cur);
END $$;

CREATE TABLE public.app_wallet_mode_changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_mode text NOT NULL CHECK (from_mode IN ('ai_postpaid', 'wallet')),
  to_mode text NOT NULL CHECK (to_mode IN ('ai_postpaid', 'wallet')),
  reason text,
  forced boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_wallet_mode_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_wallet_mode_changes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_wallet_mode_changes TO service_role;

CREATE OR REPLACE FUNCTION app_private.wallet_switch_mode_on(p_mode text, p_reason text, p_force boolean, p_today date)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; cur date; carried numeric := 0; credit jsonb;
  open_topup boolean := false; activated jsonb; forced boolean := coalesce(p_force, false);
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel switches billing mode' USING ERRCODE = '42501'; END IF;
  IF p_mode NOT IN ('wallet', 'ai_postpaid') THEN RAISE EXCEPTION 'Unknown billing mode' USING ERRCODE = 'WS422'; END IF;
  IF p_today IS NULL THEN RAISE EXCEPTION 'A switch date is required' USING ERRCODE = 'WS422'; END IF;
  cur := date_trunc('month', p_today)::date;
  w := app_private.wallet_lock();
  IF to_regprocedure('app_private.wallet_expire_payments()') IS NOT NULL THEN
    EXECUTE 'SELECT app_private.wallet_expire_payments()';
  END IF;
  IF w.billing_mode = p_mode THEN RETURN jsonb_build_object('ok', true, 'mode', p_mode, 'carried_sar', 0, 'already', true); END IF;
  IF to_regclass('public.app_wallet_payments') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.app_wallet_payments WHERE status = ''started'')' INTO open_topup;
  END IF;
  IF open_topup THEN
    RETURN jsonb_build_object('ok', false, 'mode', w.billing_mode, 'reason', 'open_topup',
      'message_en', 'Finish or expire the open wallet top-up before changing billing mode.',
      'message_ar', 'أكمل عملية شحن المحفظة المفتوحة أو أغلقها قبل تغيير وضع الفوترة.');
  END IF;
  IF p_mode = 'wallet' AND extract(day FROM p_today) > 3 AND (NOT forced OR nullif(btrim(p_reason), '') IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'mode', w.billing_mode, 'reason', 'switch_window',
      'message_en', 'Switch to wallet mode on days 1 to 3 of the Riyadh month, or use force with a reason.',
      'message_ar', 'يتم التحويل إلى وضع المحفظة خلال الأيام ١ إلى ٣ من الشهر بتوقيت الرياض، أو باستخدام التجاوز مع ذكر السبب.');
  END IF;
  IF p_mode = 'wallet' THEN
    IF EXISTS (SELECT 1 FROM public.app_ai_months WHERE month < cur AND closed_at IS NULL) THEN
      RAISE EXCEPTION 'Close the previous AI month first' USING ERRCODE = 'WS409';
    END IF;
    carried := app_private.ai_prepaid_available(cur);
    UPDATE public.app_wallet SET billing_mode = 'wallet', version = version + 1, updated_at = now() WHERE id;
    INSERT INTO public.app_wallet_mode_changes(from_mode, to_mode, reason, forced)
    VALUES (w.billing_mode, p_mode, p_reason, forced);
    IF carried > 0 THEN
      credit := public.app_wallet_credit('adjust', carried, 'mode_switch:' || to_char(cur, 'YYYY-MM'), p_reason,
        jsonb_build_object('from', 'ai_postpaid', 'reason', p_reason));
      IF NOT coalesce((credit->>'already')::boolean, false) THEN
        INSERT INTO public.app_ai_credit(kind, amount_sar, month, note) VALUES ('adjust', -carried, cur, 'Carried to the wallet: ' || coalesce(p_reason, ''));
      END IF;
    END IF;
    IF extract(day FROM p_today) = 1 THEN
      credit := app_private.wallet_month_roll();
    ELSE
      UPDATE public.app_wallet SET included_month = cur, version = version + 1, updated_at = now() WHERE id;
    END IF;
    IF to_regprocedure('public.app_subscription_activate_shadow()') IS NOT NULL THEN
      EXECUTE 'SELECT public.app_subscription_activate_shadow()' INTO activated;
    END IF;
  ELSE
    IF w.balance_sar <> 0 OR w.included_sar <> 0 OR w.owed_sar <> 0 OR w.held_sar <> 0
       OR EXISTS (SELECT 1 FROM public.app_wallet_holds WHERE state = 'open')
       OR EXISTS (SELECT 1 FROM public.app_ai_holds WHERE settled_at IS NULL) THEN
      RAISE EXCEPTION 'The wallet must have zero balance and no open holds' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_wallet SET billing_mode = 'ai_postpaid', version = version + 1, updated_at = now() WHERE id;
    INSERT INTO public.app_wallet_mode_changes(from_mode, to_mode, reason, forced)
    VALUES (w.billing_mode, p_mode, p_reason, forced);
  END IF;
  RETURN jsonb_build_object('ok', true, 'mode', p_mode, 'carried_sar', carried);
END $$;

DROP FUNCTION IF EXISTS public.app_wallet_switch_mode(text, text);
CREATE OR REPLACE FUNCTION public.app_wallet_switch_mode(p_mode text, p_reason text, p_force boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
BEGIN
  RETURN app_private.wallet_switch_mode_on(p_mode, p_reason, p_force, (now() AT TIME ZONE app_private.ai_zone())::date);
END $$;

CREATE OR REPLACE FUNCTION app_private.ai_usage_rebill() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months; sar numeric; wallet_mode text; difference numeric; correction_ref text; debit jsonb;
BEGIN
  IF NEW.bill_month IS NULL OR NEW.bill_class IS NULL OR NEW.bill_class NOT IN ('billable', 'unknown') THEN RETURN NEW; END IF;
  BEGIN
    SELECT billing_mode INTO wallet_mode FROM public.app_wallet WHERE id;
    IF wallet_mode = 'wallet' THEN PERFORM app_private.wallet_lock(); END IF;
    SELECT * INTO m FROM public.app_ai_months WHERE month = NEW.bill_month FOR UPDATE;
    IF NOT FOUND OR m.closed_at IS NOT NULL THEN RETURN NEW; END IF;
    IF OLD.bill_class = 'unknown' THEN
      IF NEW.cost_known AND NEW.cost_usd IS NOT NULL THEN
        UPDATE public.app_ai_months SET unknown_calls = greatest(0, unknown_calls - 1), priced_late_calls = priced_late_calls + 1,
          priced_late_cost_usd = priced_late_cost_usd + NEW.cost_usd, updated_at = now() WHERE month = m.month;
        NEW.bill_class := 'priced_late';
        NEW.billed_sar := NULL;
      END IF;
      RETURN NEW;
    END IF;
    sar := CASE WHEN NEW.cost_known AND NEW.cost_usd IS NOT NULL THEN round(NEW.cost_usd * m.usd_to_sar * (1 + m.margin_pct / 100), 4) END;
    UPDATE public.app_ai_months SET
      used_sar = used_sar - coalesce(OLD.billed_sar, 0) + coalesce(sar, 0),
      used_cost_usd = used_cost_usd - coalesce(OLD.cost_usd, 0) + CASE WHEN sar IS NOT NULL THEN NEW.cost_usd ELSE 0 END,
      billable_calls = billable_calls - 1 + (sar IS NOT NULL)::int,
      unknown_calls = unknown_calls + (sar IS NULL)::int,
      updated_at = now()
     WHERE month = m.month;
    NEW.bill_class := CASE WHEN sar IS NULL THEN 'unknown' ELSE 'billable' END;
    NEW.billed_sar := sar;
    IF wallet_mode = 'wallet' THEN
      difference := coalesce(sar, 0) - coalesce(OLD.billed_sar, 0);
      IF difference <> 0 THEN
        SELECT 'ai-correct:' || NEW.id::text || ':' || (count(*) + 1)::text INTO correction_ref
          FROM public.app_wallet_ledger WHERE meta->>'ai_usage_id' = NEW.id::text AND meta->>'correction' = 'true';
        IF difference > 0 THEN
          debit := app_private.wallet_ai_debit(NEW.feature, difference, correction_ref,
            jsonb_build_object('ai_usage_id', NEW.id, 'correction', true, 'previous_billed_sar', OLD.billed_sar, 'new_billed_sar', sar));
          IF NOT (debit->>'ok')::boolean THEN RAISE EXCEPTION 'wallet_ai_correction: %', debit->>'reason' USING ERRCODE = 'WS409'; END IF;
        ELSE
          PERFORM public.app_wallet_credit('refund', -difference, correction_ref, 'AI price correction',
            jsonb_build_object('ai_usage_id', NEW.id, 'correction', true, 'previous_billed_sar', OLD.billed_sar, 'new_billed_sar', sar));
        END IF;
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'ai_usage_rebill: % (%)', SQLERRM, SQLSTATE;
  END;
  RETURN NEW;
END $$;

DO $wallet_ai_grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'app_private.wallet_ai_debit(text,numeric,text,jsonb)', 'app_private.wallet_ai_reserve(text,text,uuid,numeric,jsonb)',
    'app_private.wallet_ai_usage_bill(public.ai_usage)', 'app_private.wallet_ai_month_close(date,boolean)',
    'app_private.wallet_month_roll()', 'app_private.wallet_switch_mode_on(text,text,boolean,date)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $wallet_ai_grants$;
REVOKE ALL ON FUNCTION public.app_wallet_switch_mode(text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_wallet_switch_mode(text, text, boolean) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

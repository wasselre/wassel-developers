-- Anthropic's organization spend cap and workspace usage-limit stop are Wassel-side pauses.
-- One such refusal pauses every registered AI feature until 00:00 UTC on the first of next month.
-- The existing quota reason and fleet-position rows make every pause visible to ai-report.mjs.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION app_private.ai_is_spend_cap(p_error text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_error IS NULL THEN false
    WHEN p_error ~* '(^|HTTP\s*|status\s*:?\s*)429\M'
      AND p_error ~* 'enforced_spend_limit_reached'
      AND p_error !~* 'retry[-_ ]?after\s*[:=]' THEN true
    WHEN p_error ~* '(^|HTTP\s*|status\s*:?\s*)400\M'
      AND p_error ~* 'you have reached your specified api usage limits?' THEN true
    ELSE false
  END
$$;

CREATE OR REPLACE FUNCTION app_private.ai_spend_cap_pause(p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE f public.app_ai_features; retry timestamptz; already boolean; contact text;
  email_ws CONSTANT text := chr(9) || chr(10) || chr(11) || chr(12) || chr(13) || chr(32) || chr(160) || chr(5760)
    || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199)
    || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279);
  email_pattern CONSTANT text := '^[^@' || email_ws || ']+@[^@' || email_ws || ']+$';
BEGIN
  retry := (date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC';
  SELECT CASE WHEN jsonb_typeof(s.support_contact) = 'object' THEN nullif(concat_ws(' · ',
    CASE WHEN jsonb_typeof(s.support_contact->'email') = 'string'
      AND btrim(s.support_contact->>'email', email_ws) ~ email_pattern THEN nullif(btrim(s.support_contact->>'email', email_ws), '') END,
    CASE WHEN jsonb_typeof(s.support_contact->'phone') = 'string'
      AND s.support_contact->>'phone' ~ '[0-9]' THEN nullif(btrim(s.support_contact->>'phone'), '') END), '') END
    INTO contact FROM public.app_ai_billing_settings s WHERE s.id;
  FOR f IN SELECT * FROM public.app_ai_features ORDER BY key FOR UPDATE LOOP
    already := f.state = 'paused' AND f.paused_reason = 'quota' AND app_private.ai_is_spend_cap(f.paused_detail);
    UPDATE public.app_ai_features SET state = 'paused', paused_reason = 'quota',
      paused_at = CASE WHEN already THEN paused_at ELSE now() END,
      paused_detail = CASE WHEN already THEN paused_detail ELSE left(p_error, 300) END,
      retry_at = retry, probe_until = NULL, failures = failures + 1, updated_at = now() WHERE key = f.key;
    IF NOT already THEN
      UPDATE public.notifications SET read_at = now()
       WHERE kind = 'ai_billing' AND read_at IS NULL AND dedupe_key LIKE 'ai_paused:' || f.key || ':%';
      PERFORM app_private.ai_tell('ai_paused:' || f.key || ':spend_cap:' || to_char(retry AT TIME ZONE 'UTC', 'YYYYMM'),
        'AI paused: ' || f.label_en, 'توقف الذكاء الاصطناعي: ' || f.label_ar,
        'A problem on Wassel''s side: its AI provider organization reached its spend limit. Contact Wassel'
          || coalesce(' at ' || contact, '') || '. AI tries again at 00:00 UTC on the first of next month.',
        'مشكلة من جهة وصل: بلغت منظمة مزوّد الذكاء الاصطناعي لديها حدّ الإنفاق. تواصل مع وصل'
          || coalesce(' على ' || chr(8296) || contact || chr(8297), '') || '. يُعاد المحاولة الساعة 00:00 UTC في اليوم الأول من الشهر القادم.');
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION app_private.ai_usage_bill() RETURNS trigger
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
    IF NEW.provider = 'anthropic' AND NEW.status = 'error' AND app_private.ai_is_spend_cap(NEW.error) THEN
      PERFORM app_private.ai_spend_cap_pause(NEW.error);
    ELSE
      PERFORM app_private.ai_breaker_observe(NEW.feature, NEW.status, NEW.error);
    END IF;
    IF cls = 'billable' THEN PERFORM app_private.ai_budget_alerts(m.month); END IF;
    IF cls = 'blocked' AND NOT EXISTS (SELECT 1 FROM public.system_alerts WHERE kind = 'ai_runner_blocked' AND resolved_at IS NULL) THEN
      INSERT INTO public.system_alerts(kind, severity, detail) VALUES ('ai_runner_blocked', 'error',
        jsonb_build_object('title_en', 'AI billing safeguard', 'title_ar', 'حماية فوترة الذكاء الاصطناعي',
          'body_en', 'An AI call that should have been refused reached billing. It is not charged, and Wassel''s AI report lists it.',
          'body_ar', 'وصل إلى الفوترة طلب ذكاء اصطناعي كان يجب رفضه. لم يُحتسب، ويسرده تقرير وصل للذكاء الاصطناعي.', 'at', NEW.created_at));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'ai_usage_bill: % (%)', SQLERRM, SQLSTATE;
    NEW.bill_class := NULL; NEW.billed_sar := NULL;
  END;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION app_private.ai_is_spend_cap(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.ai_spend_cap_pause(text) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

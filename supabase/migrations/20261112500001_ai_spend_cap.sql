-- Anthropic's organization spend cap and workspace usage-limit stop are Wassel-side pauses.
-- Only features with an Anthropic call path pause, until 00:00 UTC on the first of next month.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION app_private.ai_is_spend_cap(p_error text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_error IS NULL THEN false
    -- The role lane retains the structured cause even when its outer error has no HTTP status.
    WHEN p_error ~* 'enforced_spend_limit_reached'
      AND p_error !~* 'retry[-_ ]?after\s*[:=]' THEN true
    WHEN p_error ~* '\m400\M'
      AND p_error ~* 'you have reached your specified (workspace )?api usage limits?' THEN true
    ELSE false
  END
$$;

CREATE OR REPLACE FUNCTION app_private.ai_spend_cap_pause(p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE f public.app_ai_features; retry timestamptz; local_at timestamp; already boolean; was_spend_cap boolean; contact text;
  paused_keys text[] := '{}'; when_en text; when_ar text; month_ar text; day_ar text;
  email_ws CONSTANT text := chr(9) || chr(10) || chr(11) || chr(12) || chr(13) || chr(32) || chr(160) || chr(5760)
    || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199)
    || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279);
  email_pattern CONSTANT text := '^[^@' || email_ws || ']+@[^@' || email_ws || ']+$';
BEGIN
  -- Lock the current month before feature rows, matching app_ai_reserve's month -> hold -> feature order.
  PERFORM app_private.ai_month_open(app_private.ai_month_of(now()));
  retry := (date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC';
  local_at := retry AT TIME ZONE 'Asia/Riyadh';
  when_en := to_char(local_at, 'FMDay FMDD FMMonth')
    || CASE WHEN extract(year FROM local_at) <> extract(year FROM now()) THEN to_char(local_at, ' YYYY') ELSE '' END
    || to_char(local_at, ', FMHH12:MI AM');
  day_ar := (ARRAY['الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد'])[extract(isodow FROM local_at)::integer];
  month_ar := (ARRAY['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'])[extract(month FROM local_at)::integer];
  when_ar := day_ar || ' ' || extract(day FROM local_at)::integer || ' ' || month_ar
    || CASE WHEN extract(year FROM local_at) <> extract(year FROM now()) THEN ' ' || extract(year FROM local_at)::integer ELSE '' END
    || ' · ' || to_char(local_at, 'FMHH12:MI') || CASE WHEN extract(hour FROM local_at) < 12 THEN ' ص' ELSE ' م' END;
  SELECT CASE WHEN jsonb_typeof(s.support_contact) = 'object' THEN nullif(concat_ws(' · ',
    CASE WHEN jsonb_typeof(s.support_contact->'email') = 'string'
      AND btrim(s.support_contact->>'email', email_ws) ~ email_pattern THEN nullif(btrim(s.support_contact->>'email', email_ws), '') END,
    CASE WHEN jsonb_typeof(s.support_contact->'phone') = 'string'
      AND s.support_contact->>'phone' ~ '[0-9]' THEN nullif(btrim(s.support_contact->>'phone'), '') END), '') END
    INTO contact FROM public.app_ai_billing_settings s WHERE s.id;
  already := EXISTS (SELECT 1 FROM public.app_ai_features x
    WHERE x.state = 'paused' AND x.paused_reason = 'quota' AND app_private.ai_is_spend_cap(x.paused_detail));
  -- Reviewed call sites: api/_lib/appAgent; Anthropic role lanes; file enrichment;
  -- call/chat/media/clean-text jobs; studioDesigner/context.ts ask() read/build steps;
  -- migrateAgent; edge/project-details-ai-v2; marketing content/research; other Anthropic wrappers.
  -- client_summary is Kimi-only. Translation is DeepSeek-first: only its Haiku fallback fails
  -- while capped, so the DeepSeek feature stays on. fal picture generation also stays on.
  FOR f IN SELECT * FROM public.app_ai_features
    WHERE key IN ('whatsapp_assistant', 'studio_writer', 'file_tagging', 'conversation_reading',
      'document_reader', 'project_details', 'marketing_research', 'image_design', 'other')
    ORDER BY key FOR UPDATE LOOP
    IF f.paused_reason = 'manual' THEN CONTINUE; END IF;
    was_spend_cap := f.state = 'paused' AND app_private.ai_is_spend_cap(f.paused_detail);
    UPDATE public.app_ai_features SET state = 'paused', paused_reason = 'quota',
      paused_at = CASE WHEN was_spend_cap THEN paused_at ELSE now() END,
      paused_detail = CASE WHEN was_spend_cap THEN paused_detail ELSE left(p_error, 2000) END,
      retry_at = retry, probe_until = NULL, failures = failures + 1, updated_at = now() WHERE key = f.key;
    paused_keys := paused_keys || f.key;
  END LOOP;
  UPDATE public.notifications AS n SET read_at = now()
   WHERE n.kind = 'ai_billing' AND n.read_at IS NULL
     AND EXISTS (SELECT 1 FROM unnest(paused_keys) AS paused_feature(key)
       WHERE n.dedupe_key LIKE 'ai_paused:' || paused_feature.key || ':%');
  IF NOT already THEN
    PERFORM app_private.ai_tell('ai_spend_cap:' || to_char(retry AT TIME ZONE 'UTC', 'YYYYMM'),
      'AI paused: Wassel''s provider spending limit', 'توقف الذكاء الاصطناعي: حدّ الإنفاق لدى مزوّد وصل',
      'AI is paused for a reason on Wassel''s side: Wassel''s AI provider account reached its monthly spending limit. Contact Wassel'
        || coalesce(' at ' || contact, '') || '. It starts again by itself on ' || when_en || ' (Riyadh time).',
      'الذكاء الاصطناعي متوقف لسبب من جهة وصل: بلغ حساب وصل لدى مزوّد الذكاء الاصطناعي حدّ الإنفاق الشهري. تواصل مع وصل'
        || coalesce(' على ' || chr(8296) || contact || chr(8297), '') || '. يعود تلقائيًا يوم '
        || chr(8296) || when_ar || chr(8297) || ' بتوقيت الرياض.');
  END IF;
END $$;

-- The provider is not an argument of ai_breaker_observe, whose public signature stays unchanged.
-- This ledger trigger supplies that missing context before the generic bookkeeping trigger runs.
CREATE OR REPLACE FUNCTION app_private.ai_usage_spend_cap() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.provider = 'anthropic' AND NEW.status <> 'ok' AND app_private.ai_is_spend_cap(NEW.error) THEN
    BEGIN
      PERFORM app_private.ai_spend_cap_pause(NEW.error);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'ai_usage_spend_cap: % (%)', SQLERRM, SQLSTATE;
    END;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ai_usage_zy_spend_cap ON public.ai_usage;
CREATE TRIGGER ai_usage_zy_spend_cap BEFORE INSERT ON public.ai_usage
FOR EACH ROW EXECUTE FUNCTION app_private.ai_usage_spend_cap();

CREATE OR REPLACE FUNCTION app_private.ai_breaker_observe(p_feature text, p_status text, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE f public.app_ai_features; err_kind text; reason text; wait interval; detail_en text; detail_ar text; contact text;
  email_ws CONSTANT text := chr(9) || chr(10) || chr(11) || chr(12) || chr(13) || chr(32) || chr(160) || chr(5760)
    || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199)
    || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279);
  email_pattern CONSTANT text := '^[^@' || email_ws || ']+@[^@' || email_ws || ']+$';
BEGIN
  -- Anthropic rows have already been handled by ai_usage_zy_spend_cap. A matching
  -- error from another provider must never pause Anthropic's feature set.
  IF p_status <> 'ok' AND app_private.ai_is_spend_cap(p_error) THEN RETURN; END IF;
  SELECT * INTO f FROM public.app_ai_features WHERE key = p_feature FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_status = 'ok' THEN
    IF f.state = 'paused' AND f.paused_reason <> 'manual' THEN
      UPDATE public.app_ai_features SET state = 'on', paused_reason = NULL, paused_at = NULL, paused_detail = NULL, retry_at = NULL,
        probe_until = NULL, failures = 0, updated_at = now() WHERE key = f.key;
      UPDATE public.notifications SET read_at = now()
       WHERE kind = 'ai_billing' AND read_at IS NULL AND dedupe_key LIKE 'ai_paused:' || f.key || ':%';
      UPDATE public.notifications n SET read_at = now()
       WHERE n.kind = 'ai_billing' AND n.read_at IS NULL AND n.dedupe_key LIKE 'ai_spend_cap:%'
         AND NOT EXISTS (SELECT 1 FROM public.app_ai_features x WHERE x.state = 'paused'
           AND x.paused_reason = 'quota' AND app_private.ai_is_spend_cap(x.paused_detail));
    ELSIF f.failures > 0 THEN
      UPDATE public.app_ai_features SET failures = 0, updated_at = now() WHERE key = f.key;
    END IF;
    RETURN;
  END IF;
  err_kind := app_private.ai_error_kind(p_error);
  IF f.state = 'paused' THEN
    UPDATE public.app_ai_features SET failures = failures + 1, probe_until = NULL, updated_at = now(),
      retry_at = CASE WHEN f.paused_reason = 'manual' THEN NULL
                      WHEN app_private.ai_is_spend_cap(f.paused_detail) THEN retry_at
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
  SELECT CASE WHEN jsonb_typeof(s.support_contact) = 'object' THEN nullif(concat_ws(' · ',
    CASE WHEN jsonb_typeof(s.support_contact->'email') = 'string'
      AND btrim(s.support_contact->>'email', email_ws) ~ email_pattern THEN nullif(btrim(s.support_contact->>'email', email_ws), '') END,
    CASE WHEN jsonb_typeof(s.support_contact->'phone') = 'string'
      AND s.support_contact->>'phone' ~ '[0-9]' THEN nullif(btrim(s.support_contact->>'phone'), '') END), '') END
    INTO contact FROM public.app_ai_billing_settings s WHERE s.id;
  detail_en := CASE reason
    WHEN 'rejected_key' THEN 'A problem on Wassel''s side: the AI provider refused its key. The feature tries again every hour; if it stays paused, contact Wassel' || coalesce(' at ' || contact, '') || '.'
    WHEN 'quota' THEN 'A problem on Wassel''s side: its AI provider account reached its limit. The feature tries again every hour; if it stays paused, contact Wassel' || coalesce(' at ' || contact, '') || '.'
    ELSE (f.failures + 1) || ' AI calls failed in a row. The feature tries again in 30 minutes, and you can resume it in Settings > AI use.' END;
  detail_ar := CASE reason
    WHEN 'rejected_key' THEN 'مشكلة من جهة وصل: رفض مزوّد الذكاء الاصطناعي مفتاحها. تُعاد المحاولة كل ساعة، وإن بقيت متوقفة فتواصل مع وصل' || coalesce(' على ' || chr(8296) || contact || chr(8297), '') || '.'
    WHEN 'quota' THEN 'مشكلة من جهة وصل: بلغ حسابها لدى مزوّد الذكاء الاصطناعي حدّه. تُعاد المحاولة كل ساعة، وإن بقيت متوقفة فتواصل مع وصل' || coalesce(' على ' || chr(8296) || contact || chr(8297), '') || '.'
    ELSE 'فشلت عدة طلبات متتالية للذكاء الاصطناعي (' || (f.failures + 1) || '). تُعاد المحاولة بعد 30 دقيقة، ويمكنك استئنافها من الإعدادات > استخدام الذكاء الاصطناعي.' END;
  PERFORM app_private.ai_tell('ai_paused:' || f.key || ':' || floor(extract(epoch FROM now()))::bigint,
    'AI paused: ' || f.label_en, 'توقف الذكاء الاصطناعي: ' || f.label_ar, detail_en, detail_ar);
END $$;

-- After Wassel raises the cap, let each capped feature make its normal single probe now.
CREATE OR REPLACE FUNCTION public.app_ai_spend_cap_resume() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE n integer;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel resumes the Anthropic spend cap' USING ERRCODE = 'WS403'; END IF;
  UPDATE public.app_ai_features SET retry_at = now(), probe_until = NULL, updated_at = now()
   WHERE state = 'paused' AND paused_reason = 'quota' AND app_private.ai_is_spend_cap(paused_detail);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.app_ai_usage(p_month date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE manage boolean := app_private.has('technical', 'ai.usage_manage'); pay boolean := app_private.has('technical', 'ai.billing_pay');
  zone text := app_private.ai_zone(); cur date := app_private.ai_month_of(now()); mon date; tws uuid := app_private.workspace_of_kind('technical');
  m public.app_ai_months; s public.app_ai_billing_settings; p public.app_ai_plans; cap numeric; inv public.app_ai_invoices; fig jsonb;
  waiting jsonb; left_sar numeric; live_state text;
BEGIN
  IF NOT app_private.ai_can_view() THEN RAISE EXCEPTION 'Permission required: AI use' USING ERRCODE = 'WS403'; END IF;
  mon := coalesce(date_trunc('month', p_month)::date, cur);
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  m := app_private.ai_month_view(mon);
  SELECT * INTO p FROM public.app_ai_plans WHERE key = m.plan_key;
  SELECT * INTO inv FROM public.app_ai_invoices WHERE month = mon AND status <> 'void';
  fig := CASE WHEN m.closed_at IS NOT NULL THEN m.summary ELSE app_private.ai_month_figures(mon) END;
  waiting := CASE WHEN mon = cur THEN app_private.ai_waiting() ELSE '{}'::jsonb END;
  IF mon = cur THEN
    cap := app_private.ai_ceiling(m);
    left_sar := greatest(0, cap - m.used_sar - m.held_sar);
    live_state := CASE WHEN left_sar < app_private.ai_smallest_hold_sar(m) THEN 'closed'
                  WHEN m.reached_at IS NOT NULL
                    OR EXISTS (SELECT 1 FROM public.app_ai_features f WHERE f.state = 'on' AND app_private.ai_budget_closed(f.key) = 'budget_reached') THEN 'tight'
                  ELSE 'open' END;
  END IF;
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
    'remaining_sar', round(left_sar, 2),
    'budget_state', live_state,
    'reached_at', m.reached_at, 'vat_pct', m.vat_pct,
    'over_sar', (fig->>'over_sar')::numeric, 'from_credit_sar', (fig->>'prepaid_sar')::numeric,
    'extra_sar', (fig->>'extra_sar')::numeric, 'absorbed_sar', coalesce((fig->>'absorbed_sar')::numeric, 0),
    'max_extra_sar', CASE WHEN mon = cur THEN greatest(coalesce((fig->>'extra_sar')::numeric, 0),
      coalesce((fig->>'approved_ceiling_sar')::numeric,
        greatest(coalesce(m.approved_ceiling_sar, s.ceiling_sar, m.allowance_sar), m.allowance_sar)) - m.allowance_sar,
      coalesce(s.ceiling_sar, m.allowance_sar) - m.allowance_sar, 0) END,
    'waiting', waiting,
    'provider_ceiling_sar', CASE WHEN mon = cur AND s.provider_limit_usd IS NOT NULL THEN round(s.provider_limit_usd * m.usd_to_sar * (1 + m.margin_pct / 100), 2) END,
    'admins', (SELECT coalesce(jsonb_agg(jsonb_build_object('name_ar', u.name_ar, 'name_en', u.name_en) ORDER BY u.name_ar), '[]'::jsonb)
                 FROM public.users u WHERE u.is_active AND app_private.user_scope(tws, u.id, 'ai.usage_manage') <> 'none'),
    'support', s.support_contact,
    'calls', jsonb_build_object('billable', m.billable_calls, 'failed', m.failed_calls, 'unknown', m.unknown_calls,
      'free', m.wassel_calls, 'refused', m.refused_calls, 'priced_late', m.priced_late_calls),
    'features', (SELECT coalesce(jsonb_agg(jsonb_build_object('key', f.key, 'label_ar', f.label_ar, 'label_en', f.label_en,
        'state', f.state, 'paused_reason', f.paused_reason, 'paused_at', f.paused_at, 'retry_at', f.retry_at,
        'paused_kind', CASE WHEN f.state = 'paused' AND f.paused_reason = 'quota'
          AND app_private.ai_is_spend_cap(f.paused_detail) THEN 'spend_cap' ELSE NULL END,
        'blocked', CASE WHEN bc.b = 'budget_reached' AND live_state = 'tight' THEN 'budget_tight' ELSE bc.b END,
        'waiting', coalesce((waiting->>f.key)::int, 0),
        'calls', coalesce(u.calls, 0), 'sar', round(coalesce(u.sar, 0), 2), 'failed', coalesce(u.failed, 0)) ORDER BY f.sort_order), '[]'::jsonb)
      FROM public.app_ai_features f
      LEFT JOIN LATERAL (SELECT CASE WHEN mon = cur THEN app_private.ai_budget_closed(f.key) END AS b) bc ON true
      LEFT JOIN (SELECT a.feature, count(*) AS calls, sum(a.billed_sar) AS sar, count(*) FILTER (WHERE a.bill_class = 'failed') AS failed
                   FROM public.ai_usage a WHERE a.bill_month = mon GROUP BY a.feature) u ON u.feature = f.key
     WHERE coalesce(u.calls, 0) > 0 OR f.state = 'paused' OR (manage AND mon = cur) OR coalesce((waiting->>f.key)::int, 0) > 0),
    'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', x.user_id, 'name_ar', x.name_ar, 'name_en', x.name_en,
        'calls', x.calls, 'sar', round(x.sar, 2)) ORDER BY x.sar DESC NULLS LAST, x.calls DESC), '[]'::jsonb)
      FROM (SELECT a.user_id, u.name_ar, u.name_en, count(*) AS calls, coalesce(sum(a.billed_sar), 0) AS sar
              FROM public.ai_usage a LEFT JOIN public.users u ON u.id = a.user_id
             WHERE a.bill_month = mon GROUP BY a.user_id, u.name_ar, u.name_en) x),
    'days', (SELECT coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'calls', d.calls, 'sar', round(d.sar, 2)) ORDER BY d.day), '[]'::jsonb)
      FROM (SELECT (greatest(a.created_at, app_private.ai_month_start(mon)) AT TIME ZONE zone)::date AS day, count(*) AS calls, coalesce(sum(a.billed_sar), 0) AS sar
              FROM public.ai_usage a WHERE a.bill_month = mon GROUP BY 1) d),
    'months', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', mm.month, 'used_sar', round(mm.used_sar, 2), 'allowance_sar', mm.allowance_sar,
        'closed', mm.closed_at IS NOT NULL,
        'from_credit_sar', coalesce((mm.summary->>'prepaid_sar')::numeric, 0), 'extra_sar', coalesce((mm.summary->>'extra_sar')::numeric, 0),
        'absorbed_sar', coalesce((mm.summary->>'absorbed_sar')::numeric, 0),
        'invoice', CASE WHEN i.id IS NOT NULL THEN jsonb_build_object('id', i.id, 'number', i.number,
          'status', i.status, 'total_sar', i.total_sar, 'due_on', i.due_on) END) ORDER BY mm.month DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.app_ai_months ORDER BY month DESC LIMIT 12) mm
      LEFT JOIN public.app_ai_invoices i ON i.month = mm.month AND i.status <> 'void'),
    'invoice', CASE WHEN inv.id IS NOT NULL THEN jsonb_build_object('id', inv.id, 'number', inv.number, 'status', inv.status,
      'net_sar', inv.net_sar, 'vat_sar', inv.vat_sar, 'total_sar', inv.total_sar, 'due_on', inv.due_on) END,
    'open_invoices', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'number', i.number, 'month', i.month, 'total_sar', i.total_sar,
        'due_on', i.due_on) ORDER BY i.month), '[]'::jsonb) FROM public.app_ai_invoices i WHERE i.status = 'issued'),
    'can_manage', manage, 'can_pay', pay,
    'push_on', coalesce((SELECT (w.settings->'push'->>'enabled')::boolean FROM public.app_workspaces w WHERE w.kind = 'sales' LIMIT 1), false),
    'topup', jsonb_build_object('min_sar', s.topup_min_sar, 'max_sar', s.topup_max_sar),
    'settings', CASE WHEN manage THEN jsonb_build_object('ceiling_sar', s.ceiling_sar, 'alert_pcts', to_jsonb(s.alert_pcts),
      'alert_user_ids', to_jsonb(s.alert_user_ids), 'version', s.version,
      'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name_ar', u.name_ar, 'name_en', u.name_en) ORDER BY u.name_ar), '[]'::jsonb)
                   FROM public.users u WHERE u.is_active
                    AND (app_private.user_scope(tws, u.id, 'ai.usage_view') <> 'none' OR app_private.user_scope(tws, u.id, 'ai.usage_manage') <> 'none'))) END);
END $function$;

REVOKE ALL ON FUNCTION app_private.ai_is_spend_cap(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.ai_spend_cap_pause(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_ai_spend_cap_resume() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.app_ai_spend_cap_resume() TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Corrections to client AI billing from its fourth independent review (2026-11-04, docs/ai-billing.md):
-- * invoice details count only as text: a number or an object in a field would print wrong;
-- * Wassel's support contact merges (setting the phone keeps the email) and a fault on Wassel's
--   side names it in the company's notice;
-- * a plan change that leaves the ceiling above the new allowance says how much can now be
--   invoiced each month, with VAT, as well as the other way round;
-- * the fleet position counts invoice details as set only when they would print.
-- Backward compatible: functions keep their names and arguments.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- A field is there only as non-empty text, in the plain field or a language's.
CREATE OR REPLACE FUNCTION app_private.ai_party_has(p jsonb, f text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT EXISTS (SELECT 1 FROM unnest(ARRAY[f, f || '_ar', f || '_en']) k WHERE jsonb_typeof(p->k) = 'string' AND btrim(p->>k) <> '')
$$;

CREATE OR REPLACE FUNCTION app_private.ai_party_problems(p_kind text, p jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p IS NULL OR jsonb_typeof(p) <> 'object' THEN ARRAY[p_kind || ': not an object'] ELSE array_remove(ARRAY[
    (SELECT p_kind || ': unknown field ' || string_agg(k, ', ') FROM jsonb_object_keys(p) k
      WHERE k !~ '^(name|vat_number|cr_number|address|bank_name|iban|account_name|phone|email)(_ar|_en)?$'),
    (SELECT p_kind || ': not text: ' || string_agg(e.key, ', ') FROM jsonb_each(p) e WHERE jsonb_typeof(e.value) <> 'string'),
    CASE WHEN NOT app_private.ai_party_has(p, 'name') THEN p_kind || ': a name is needed' END,
    CASE WHEN p_kind = 'issuer' AND NOT app_private.ai_party_has(p, 'vat_number') THEN 'issuer: vat_number is needed' END,
    CASE WHEN p_kind = 'issuer' AND NOT app_private.ai_party_has(p, 'address') THEN 'issuer: address is needed' END,
    CASE WHEN p_kind = 'issuer' AND NOT app_private.ai_party_has(p, 'iban') THEN 'issuer: iban is needed' END
  ], NULL) END
$$;

CREATE OR REPLACE FUNCTION public.app_ai_billing_configure(p_patch jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE allowed text[] := ARRAY['plan_key', 'margin_pct', 'usd_to_sar', 'vat_pct', 'repair_until', 'staff_user_ids', 'issuer', 'buyer',
  'invoice_prefix', 'invoice_connector', 'payment_terms_days', 'topup_min_sar', 'topup_max_sar',
  'provider_limit_usd', 'provider_workspace_id', 'support_contact']; k text; s public.app_ai_billing_settings; was public.app_ai_billing_settings;
  np public.app_ai_plans; starts date;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel configures AI billing' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO was FROM public.app_ai_billing_settings WHERE id;
  FOR k IN SELECT jsonb_object_keys(coalesce(p_patch, '{}'::jsonb)) LOOP
    IF NOT k = ANY (allowed) THEN RAISE EXCEPTION 'Unknown AI billing setting: %', k USING ERRCODE = 'WS422'; END IF;
  END LOOP;
  IF p_patch ? 'issuer' AND cardinality(app_private.ai_party_problems('issuer', p_patch->'issuer')) > 0 THEN
    RAISE EXCEPTION 'Invoice details: %', array_to_string(app_private.ai_party_problems('issuer', p_patch->'issuer'), '; ') USING ERRCODE = 'WS422';
  END IF;
  IF p_patch ? 'buyer' AND cardinality(app_private.ai_party_problems('buyer', p_patch->'buyer')) > 0 THEN
    RAISE EXCEPTION 'Invoice details: %', array_to_string(app_private.ai_party_problems('buyer', p_patch->'buyer'), '; ') USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_ai_billing_settings SET
    plan_key = coalesce(p_patch->>'plan_key', plan_key),
    margin_pct = coalesce((p_patch->>'margin_pct')::numeric, margin_pct),
    usd_to_sar = coalesce((p_patch->>'usd_to_sar')::numeric, usd_to_sar),
    vat_pct = coalesce((p_patch->>'vat_pct')::numeric, vat_pct),
    repair_until = CASE WHEN p_patch ? 'repair_until' THEN (p_patch->>'repair_until')::timestamptz ELSE repair_until END,
    staff_user_ids = CASE WHEN p_patch ? 'staff_user_ids' THEN coalesce((SELECT array_agg(x::uuid) FROM jsonb_array_elements_text(p_patch->'staff_user_ids') x), '{}') ELSE staff_user_ids END,
    issuer = coalesce(p_patch->'issuer', issuer),
    buyer = coalesce(p_patch->'buyer', buyer),
    invoice_prefix = CASE WHEN p_patch ? 'invoice_prefix' THEN p_patch->>'invoice_prefix' ELSE invoice_prefix END,
    invoice_connector = coalesce(p_patch->>'invoice_connector', invoice_connector),
    payment_terms_days = coalesce((p_patch->>'payment_terms_days')::integer, payment_terms_days),
    topup_min_sar = coalesce((p_patch->>'topup_min_sar')::numeric, topup_min_sar),
    topup_max_sar = coalesce((p_patch->>'topup_max_sar')::numeric, topup_max_sar),
    provider_limit_usd = CASE WHEN p_patch ? 'provider_limit_usd' THEN (p_patch->>'provider_limit_usd')::numeric ELSE provider_limit_usd END,
    provider_workspace_id = CASE WHEN p_patch ? 'provider_workspace_id' THEN p_patch->>'provider_workspace_id' ELSE provider_workspace_id END,
    support_contact = CASE WHEN p_patch ? 'support_contact' THEN jsonb_strip_nulls(support_contact || coalesce(p_patch->'support_contact', '{}'::jsonb)) ELSE support_contact END,
    version = version + 1, updated_at = now(), updated_by = NULL
   WHERE id RETURNING * INTO s;
  -- A new plan is told to the company: from when, what it includes, and a ceiling now below it.
  IF s.plan_key IS DISTINCT FROM was.plan_key THEN
    SELECT * INTO np FROM public.app_ai_plans WHERE key = s.plan_key;
    starts := CASE WHEN EXISTS (SELECT 1 FROM public.app_ai_months WHERE month = app_private.ai_month_of(now()))
                   THEN (app_private.ai_month_of(now()) + interval '1 month')::date ELSE app_private.ai_month_of(now()) END;
    PERFORM app_private.ai_tell('ai_plan:' || s.plan_key || ':' || starts,
      'Your AI plan is now ' || np.label_en, 'أصبحت باقة الذكاء الاصطناعي: ' || np.label_ar,
      'From ' || to_char(starts, 'FMMonth YYYY') || ', SAR ' || app_private.ai_money(np.allowance_sar) || ' of AI a month is included.'
        || CASE WHEN s.ceiling_sar IS NOT NULL AND s.ceiling_sar < np.allowance_sar THEN ' Your ceiling of SAR ' || app_private.ai_money(s.ceiling_sar)
             || ' is below it, so AI pauses there: change it in Settings > AI use.'
             WHEN s.ceiling_sar IS NOT NULL AND s.ceiling_sar > np.allowance_sar THEN ' Your ceiling of SAR ' || app_private.ai_money(s.ceiling_sar)
             || ' stays, so up to SAR ' || app_private.ai_money(s.ceiling_sar - np.allowance_sar) || ' beyond the allowance (SAR '
             || app_private.ai_money(round((s.ceiling_sar - np.allowance_sar) * (1 + s.vat_pct / 100), 2)) || ' with VAT) can be invoiced each month: change it in Settings > AI use.' ELSE '' END,
      'ابتداءً من ' || app_private.ai_month_name_ar(starts) || ' يشمل كل شهر ما قيمته ' || app_private.ai_money(np.allowance_sar) || ' ريال من الذكاء الاصطناعي.'
        || CASE WHEN s.ceiling_sar IS NOT NULL AND s.ceiling_sar < np.allowance_sar THEN ' سقفك البالغ ' || app_private.ai_money(s.ceiling_sar)
             || ' ريال أقل منه، فيتوقف الذكاء الاصطناعي عنده: يمكن تعديله من الإعدادات > استخدام الذكاء الاصطناعي.'
             WHEN s.ceiling_sar IS NOT NULL AND s.ceiling_sar > np.allowance_sar THEN ' يبقى سقفك البالغ ' || app_private.ai_money(s.ceiling_sar)
             || ' ريال، فقد يُفوتر كل شهر بعد المشمول حتى ' || app_private.ai_money(s.ceiling_sar - np.allowance_sar) || ' ريال ('
             || app_private.ai_money(round((s.ceiling_sar - np.allowance_sar) * (1 + s.vat_pct / 100), 2)) || ' ريال مع الضريبة): يمكن تعديله من الإعدادات > استخدام الذكاء الاصطناعي.' ELSE '' END);
  END IF;
  RETURN to_jsonb(s);
END $$;

CREATE OR REPLACE FUNCTION app_private.ai_breaker_observe(p_feature text, p_status text, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE f public.app_ai_features; err_kind text; reason text; wait interval; detail_en text; detail_ar text; contact text;
BEGIN
  SELECT * INTO f FROM public.app_ai_features WHERE key = p_feature FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_status = 'ok' THEN
    IF f.state = 'paused' AND f.paused_reason <> 'manual' THEN
      UPDATE public.app_ai_features SET state = 'on', paused_reason = NULL, paused_at = NULL, paused_detail = NULL, retry_at = NULL,
        probe_until = NULL, failures = 0, updated_at = now() WHERE key = f.key;
      UPDATE public.notifications SET read_at = now()
       WHERE kind = 'ai_billing' AND read_at IS NULL AND dedupe_key LIKE 'ai_paused:' || f.key || ':%';
    ELSIF f.failures > 0 THEN
      UPDATE public.app_ai_features SET failures = 0, updated_at = now() WHERE key = f.key;
    END IF;
    RETURN;
  END IF;
  err_kind := app_private.ai_error_kind(p_error);
  IF f.state = 'paused' THEN
    UPDATE public.app_ai_features SET failures = failures + 1, probe_until = NULL, updated_at = now(),
      retry_at = CASE WHEN f.paused_reason = 'manual' THEN NULL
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
  SELECT nullif(concat_ws(' · ', s.support_contact->>'email', s.support_contact->>'phone'), '') INTO contact FROM public.app_ai_billing_settings s WHERE s.id;
  detail_en := CASE reason
    WHEN 'rejected_key' THEN 'A problem on Wassel''s side: the AI provider refused its key. The feature tries again every hour; if it stays paused, contact Wassel' || coalesce(' at ' || contact, '') || '.'
    WHEN 'quota' THEN 'A problem on Wassel''s side: its AI provider account reached its limit. The feature tries again every hour; if it stays paused, contact Wassel' || coalesce(' at ' || contact, '') || '.'
    ELSE (f.failures + 1) || ' AI calls failed in a row. The feature tries again in 30 minutes, and you can resume it in Settings > AI use.' END;
  detail_ar := CASE reason
    WHEN 'rejected_key' THEN 'مشكلة من جهة وصل: رفض مزوّد الذكاء الاصطناعي مفتاحها. تُعاد المحاولة كل ساعة، وإن بقيت متوقفة فتواصل مع وصل' || coalesce(' على ' || contact, '') || '.'
    WHEN 'quota' THEN 'مشكلة من جهة وصل: بلغ حسابها لدى مزوّد الذكاء الاصطناعي حدّه. تُعاد المحاولة كل ساعة، وإن بقيت متوقفة فتواصل مع وصل' || coalesce(' على ' || contact, '') || '.'
    ELSE 'فشلت عدة طلبات متتالية للذكاء الاصطناعي (' || (f.failures + 1) || '). تُعاد المحاولة بعد ٣٠ دقيقة، ويمكنك استئنافها من الإعدادات > استخدام الذكاء الاصطناعي.' END;
  PERFORM app_private.ai_tell('ai_paused:' || f.key || ':' || floor(extract(epoch FROM now()))::bigint,
    'AI paused: ' || f.label_en, 'توقف الذكاء الاصطناعي: ' || f.label_ar, detail_en, detail_ar);
END $$;

CREATE OR REPLACE FUNCTION public.app_ai_fleet_position() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE cur date := app_private.ai_month_of(now()); m public.app_ai_months; s public.app_ai_billing_settings;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel reads the fleet position' USING ERRCODE = 'WS403'; END IF;
  m := app_private.ai_month_view(cur);
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  RETURN jsonb_build_object('month', cur, 'plan_key', m.plan_key, 'allowance_sar', m.allowance_sar, 'ceiling_sar', round(app_private.ai_ceiling(m), 2),
    'admin_ceiling_sar', coalesce(s.ceiling_sar, m.allowance_sar), 'approved_ceiling_sar', m.approved_ceiling_sar,
    'used_sar', round(m.used_sar, 2), 'held_sar', round(m.held_sar, 2), 'cost_usd', round(m.used_cost_usd, 6), 'reached_at', m.reached_at,
    'calls', jsonb_build_object('billable', m.billable_calls, 'failed', m.failed_calls, 'unknown', m.unknown_calls, 'free', m.wassel_calls,
      'refused', m.refused_calls, 'priced_late', m.priced_late_calls),
    'prepaid_sar', round(app_private.ai_prepaid_available(cur), 2), 'margin_pct', s.margin_pct, 'usd_to_sar', s.usd_to_sar, 'repair_until', s.repair_until,
    'invoice_details', jsonb_build_object('issuer', cardinality(app_private.ai_party_problems('issuer', s.issuer)) = 0,
      'buyer', cardinality(app_private.ai_party_problems('buyer', s.buyer)) = 0, 'prefix', s.invoice_prefix),
    'provider_limit_usd', s.provider_limit_usd, 'provider_workspace_id', s.provider_workspace_id, 'support_set', s.support_contact <> '{}'::jsonb,
    -- A closed month with use to invoice and no live invoice (voided, never reissued).
    'uninvoiced_months', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', mm.month, 'extra_sar', mm.summary->>'extra_sar') ORDER BY mm.month), '[]'::jsonb)
                 FROM public.app_ai_months mm WHERE mm.closed_at IS NOT NULL AND coalesce((mm.summary->>'extra_sar')::numeric, 0) > 0
                  AND NOT EXISTS (SELECT 1 FROM public.app_ai_invoices i WHERE i.month = mm.month AND i.status <> 'void')),
    'paused', (SELECT coalesce(jsonb_agg(jsonb_build_object('feature', key, 'reason', paused_reason, 'since', paused_at, 'retry_at', retry_at, 'detail', paused_detail)), '[]'::jsonb)
                 FROM public.app_ai_features WHERE state = 'paused'),
    'unknown_prices', (SELECT coalesce(jsonb_agg(jsonb_build_object('provider', provider, 'model', model, 'calls', n)), '[]'::jsonb)
                 FROM (SELECT provider, model, count(*) AS n FROM public.ai_usage WHERE bill_class = 'unknown' AND bill_month >= cur - interval '2 months'
                        GROUP BY provider, model) u),
    'unclassified', (SELECT count(*) FROM public.ai_usage WHERE bill_class IS NULL AND created_at > now() - interval '40 days'),
    'open_holds', (SELECT count(*) FROM public.app_ai_holds WHERE settled_at IS NULL),
    'open_months', (SELECT coalesce(jsonb_agg(month ORDER BY month), '[]'::jsonb) FROM public.app_ai_months WHERE closed_at IS NULL AND month < cur),
    'open_invoices', (SELECT coalesce(jsonb_agg(jsonb_build_object('number', number, 'total_sar', total_sar, 'due_on', due_on, 'connector_status', connector_status)), '[]'::jsonb)
                 FROM public.app_ai_invoices WHERE status = 'issued'),
    'last_call_at', (SELECT max(created_at) FROM public.ai_usage));
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

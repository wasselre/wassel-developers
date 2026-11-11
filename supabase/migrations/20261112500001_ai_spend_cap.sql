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
      AND p_error ~* 'you have reached your specified (workspace )?api usage limits?' THEN true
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
      paused_detail = CASE WHEN already THEN paused_detail ELSE left(p_error, 2000) END,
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

CREATE OR REPLACE FUNCTION app_private.ai_breaker_observe(p_feature text, p_status text, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE f public.app_ai_features; err_kind text; reason text; wait interval; detail_en text; detail_ar text; contact text;
  email_ws CONSTANT text := chr(9) || chr(10) || chr(11) || chr(12) || chr(13) || chr(32) || chr(160) || chr(5760)
    || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199)
    || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279);
  email_pattern CONSTANT text := '^[^@' || email_ws || ']+@[^@' || email_ws || ']+$';
BEGIN
  IF p_status <> 'ok' AND app_private.ai_is_spend_cap(p_error) THEN
    PERFORM app_private.ai_spend_cap_pause(p_error);
    RETURN;
  END IF;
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
    ELSE 'فشلت عدة طلبات متتالية للذكاء الاصطناعي (' || (f.failures + 1) || '). تُعاد المحاولة بعد ٣٠ دقيقة، ويمكنك استئنافها من الإعدادات > استخدام الذكاء الاصطناعي.' END;
  PERFORM app_private.ai_tell('ai_paused:' || f.key || ':' || floor(extract(epoch FROM now()))::bigint,
    'AI paused: ' || f.label_en, 'توقف الذكاء الاصطناعي: ' || f.label_ar, detail_en, detail_ar);
END $$;

REVOKE ALL ON FUNCTION app_private.ai_is_spend_cap(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.ai_spend_cap_pause(text) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

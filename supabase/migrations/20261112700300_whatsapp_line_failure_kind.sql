-- Why a WAHA line failed: a temporary ban, an outdated client or a logout.
-- The status observer remains the only health-state writer. p_detail is optional, so existing
-- callers keep working; a late webhook may explain the current outage without moving its status.
-- This product has no automatic restart worker. The restart outcome and lock are recorded for a
-- future reviewed worker; Settings restarts remain manual and do not take the lock.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.app_whatsapp_line_state
  ADD COLUMN IF NOT EXISTS failure_kind text CHECK (failure_kind IN ('banned', 'outdated', 'logged_out')),
  ADD COLUMN IF NOT EXISTS failure_detail jsonb,
  ADD COLUMN IF NOT EXISTS failure_at timestamptz,
  ADD COLUMN IF NOT EXISTS restart_outcome text;

CREATE OR REPLACE FUNCTION public._waha_failure_kind(p_reason jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $$
  SELECT CASE
    WHEN p_reason IS NULL OR jsonb_typeof(p_reason) <> 'object' THEN NULL
    WHEN p_reason->>'event' = 'TemporaryBan' OR p_reason->>'Reason' IN ('402', '403', '406') THEN 'banned'
    WHEN p_reason->>'event' = 'ClientOutdated' OR p_reason->>'Reason' = '405' THEN 'outdated'
    WHEN p_reason->>'event' = 'LoggedOut' OR p_reason->>'Reason' = '401' THEN 'logged_out'
    ELSE NULL
  END
$$;
REVOKE ALL ON FUNCTION public._waha_failure_kind(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._waha_failure_kind(jsonb) TO service_role;

DROP FUNCTION public.app_whatsapp_line_observe(text, text, text, timestamptz);
CREATE FUNCTION public.app_whatsapp_line_observe(
  p_session text,
  p_status text,
  p_source text DEFAULT NULL,
  p_at timestamptz DEFAULT NULL,
  p_detail jsonb DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_status text := upper(btrim(coalesce(p_status, '')));
  v_at timestamptz := least(coalesce(p_at, now()), now());
  v_up boolean := upper(btrim(coalesce(p_status, ''))) = 'WORKING';
  v_reason jsonb := p_detail->'reason';
  v_failure text := public._waha_failure_kind(p_detail->'reason');
  v_expires_at timestamptz;
  v_detail jsonb;
BEGIN
  IF coalesce(p_session, '') = '' OR v_status = '' THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_whatsapp_connections c WHERE c.session_name = p_session) THEN RETURN false; END IF;
  IF coalesce(v_reason->>'Expire', '') ~ '^[1-9][0-9]*$' THEN
    v_expires_at := v_at + make_interval(secs => ((v_reason->>'Expire')::numeric / 1000000000)::double precision);
  END IF;
  v_detail := CASE WHEN v_failure IS NOT NULL THEN
    jsonb_strip_nulls(jsonb_build_object('reason', v_reason, 'expires_at', v_expires_at)) END;

  INSERT INTO public.app_whatsapp_line_state AS s(
    session_name, status, status_at, source, down_since, last_good_at,
    failure_kind, failure_detail, failure_at, restart_outcome)
  VALUES (
    p_session, v_status, v_at, left(p_source, 40), CASE WHEN v_up THEN NULL ELSE v_at END, CASE WHEN v_up THEN v_at END,
    CASE WHEN v_up THEN NULL ELSE v_failure END,
    CASE WHEN v_up THEN NULL ELSE v_detail END,
    CASE WHEN NOT v_up AND v_failure IS NOT NULL THEN v_at END,
    CASE WHEN v_up THEN NULL WHEN p_source = 'automatic_restart' THEN v_status END)
  ON CONFLICT (session_name) DO UPDATE
    SET status = excluded.status, status_at = excluded.status_at, source = excluded.source,
        down_since = CASE WHEN v_up THEN NULL ELSE coalesce(s.down_since, excluded.status_at) END,
        last_good_at = CASE WHEN v_up THEN excluded.status_at ELSE s.last_good_at END,
        recovered_at = CASE WHEN v_up AND s.down_since IS NOT NULL THEN excluded.status_at ELSE s.recovered_at END,
        failure_kind = CASE WHEN v_up THEN NULL WHEN v_failure IS NOT NULL THEN v_failure
                            WHEN s.down_since IS NULL THEN NULL ELSE s.failure_kind END,
        failure_detail = CASE WHEN v_up THEN NULL WHEN v_failure IS NOT NULL THEN v_detail
                              WHEN s.down_since IS NULL THEN NULL ELSE s.failure_detail END,
        failure_at = CASE WHEN v_up THEN NULL WHEN v_failure IS NOT NULL THEN v_at
                          WHEN s.down_since IS NULL THEN NULL ELSE s.failure_at END,
        restart_outcome = CASE WHEN v_up THEN NULL WHEN s.restart_outcome = 'SCAN_QR_CODE' THEN s.restart_outcome
                               WHEN p_source = 'automatic_restart' THEN v_status ELSE s.restart_outcome END,
        updated_at = now()
    WHERE excluded.status_at >= s.status_at;

  IF NOT FOUND THEN
    -- A probe can record bare FAILED just before the webhook's reason arrives. Explain only
    -- the outage still in progress; never rewrite the ordered status or an already-known reason.
    UPDATE public.app_whatsapp_line_state s
       SET failure_kind = v_failure, failure_detail = v_detail, failure_at = v_at, updated_at = now()
     WHERE s.session_name = p_session AND s.status_at > v_at AND s.down_since IS NOT NULL
       AND s.failure_kind IS NULL AND v_failure IS NOT NULL
       AND v_at > s.down_since - interval '10 minutes';
    RETURN false;
  END IF;
  IF v_up AND to_regprocedure('app_private.wa_line_order_working(text)') IS NOT NULL THEN
    PERFORM app_private.wa_line_order_working(p_session);
  END IF;
  RETURN true;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'app_whatsapp_line_observe: % failed: % (%)', p_session, SQLERRM, SQLSTATE;
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_line_observe(text, text, text, timestamptz, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_observe(text, text, text, timestamptz, jsonb) TO service_role;

-- True means an automatic restart is locked. There is no caller in this product yet: the generic
-- worker is off and Settings restarts are deliberate, manual actions. WORKING clears the outcome.
CREATE FUNCTION app_private.whatsapp_line_restart_lock(p_session text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_whatsapp_line_state s
     WHERE s.session_name = p_session AND s.down_since IS NOT NULL
       AND (s.restart_outcome = 'SCAN_QR_CODE' OR s.failure_kind IN ('banned', 'outdated', 'logged_out'))
  )
$$;
REVOKE ALL ON FUNCTION app_private.whatsapp_line_restart_lock(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.whatsapp_line_restart_lock(text) TO service_role;

CREATE OR REPLACE FUNCTION public.app_whatsapp_line_down_state(p_session text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT jsonb_build_object(
      'session_name', c.session_name,
      'label_ar', coalesce(nullif(c.label_ar, ''), c.session_name),
      'label_en', coalesce(nullif(c.label_en, ''), c.session_name),
      'status', s.status,
      'down_since', s.down_since,
      'needs_relink', (s.status = 'SCAN_QR_CODE' OR coalesce(s.failure_kind = 'logged_out', false))
        AND s.failure_kind IS DISTINCT FROM 'banned' AND s.failure_kind IS DISTINCT FROM 'outdated',
      'failure_kind', s.failure_kind,
      'banned_until', CASE WHEN s.failure_kind = 'banned' THEN (s.failure_detail->>'expires_at')::timestamptz END,
      'time_zone', app_private.ws_tz(app_private.workspace_of_kind('sales')))
    FROM public.app_whatsapp_line_state s JOIN public.app_whatsapp_connections c ON c.session_name = s.session_name
   WHERE s.session_name = p_session AND s.down_since IS NOT NULL AND c.inbound_enabled $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_line_down_state(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_down_state(text) TO service_role;

DROP FUNCTION public.app_whatsapp_lines_down();
CREATE FUNCTION public.app_whatsapp_lines_down()
RETURNS TABLE (
  session_name text, label_ar text, label_en text, status text, down_since timestamptz,
  last_good_at timestamptz, is_outage boolean, needs_relink boolean, time_zone text,
  failure_kind text, banned_until timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
BEGIN
  IF NOT (app_private.has('sales', 'conversations.line_status') OR app_private.has('technical', 'connections.view')) THEN
    RAISE EXCEPTION 'Permission required: WhatsApp line status' USING ERRCODE = 'WS403';
  END IF;
  RETURN QUERY
  SELECT c.session_name, coalesce(nullif(c.label_ar, ''), c.session_name), coalesce(nullif(c.label_en, ''), c.session_name),
         s.status, s.down_since, s.last_good_at, s.down_since <= now() - app_private.whatsapp_line_grace(),
         (s.status = 'SCAN_QR_CODE' OR coalesce(s.failure_kind = 'logged_out', false))
           AND s.failure_kind IS DISTINCT FROM 'banned' AND s.failure_kind IS DISTINCT FROM 'outdated',
         app_private.ws_tz(app_private.workspace_of_kind('sales')), s.failure_kind,
         CASE WHEN s.failure_kind = 'banned' THEN (s.failure_detail->>'expires_at')::timestamptz END
    FROM public.app_whatsapp_line_state s JOIN public.app_whatsapp_connections c ON c.session_name = s.session_name
   WHERE s.down_since IS NOT NULL AND c.inbound_enabled
   ORDER BY s.down_since;
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_lines_down() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_lines_down() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  IF to_regprocedure(p_sig) IS NULL THEN RETURN; END IF;
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

SELECT pg_temp.fn_patch('app_private.channel_health(timestamptz)',
  $p$'needs_relink', s.status = 'SCAN_QR_CODE')$p$,
  $p$'needs_relink', (s.status = 'SCAN_QR_CODE' OR coalesce(s.failure_kind = 'logged_out', false))
        AND s.failure_kind IS DISTINCT FROM 'banned' AND s.failure_kind IS DISTINCT FROM 'outdated',
        'failure_kind', s.failure_kind,
        'banned_until', CASE WHEN s.failure_kind = 'banned' THEN (s.failure_detail->>'expires_at')::timestamptz END)$p$);

-- A moment in a person's words, in Arabic (design standard B6.3): "الخميس 12 نوفمبر · 4:29 م", Latin digits.
CREATE OR REPLACE FUNCTION app_private.wa_when_ar(p_at timestamp) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_at IS NULL THEN NULL ELSE
    (ARRAY['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'])[extract(dow FROM p_at)::int + 1]
    || ' ' || extract(day FROM p_at)::int || ' '
    || (ARRAY['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'])[extract(month FROM p_at)::int]
    || ' · ' || to_char(p_at, 'FMHH12:MI') || CASE WHEN extract(hour FROM p_at) < 12 THEN ' ص' ELSE ' م' END END
$$;

-- Notifications carry the same reason as the banner and never advise re-linking a ban or an
-- outdated client. The generic restart and logged-out wording remains unchanged.
CREATE OR REPLACE FUNCTION app_private.whatsapp_line_told(p_ws uuid, p_alert bigint, p_label_en text, p_label_ar text, p_detail jsonb, p_now timestamptz) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE who uuid[] := app_private.whatsapp_line_recipients(p_ws); person uuid; told integer := 0;
  relink boolean := coalesce((p_detail->>'needs_relink')::boolean, false);
  failure text := p_detail->>'failure_kind';
  banned_local timestamp := nullif(p_detail->>'banned_until', '')::timestamptz AT TIME ZONE app_private.ws_tz(p_ws);
  at_local timestamp := (p_detail->>'down_since')::timestamptz AT TIME ZONE app_private.ws_tz(p_ws);
  banned_until text := to_char(banned_local, 'FMDay FMDD FMMonth · FMHH12:MI AM');
  banned_until_ar text := app_private.wa_when_ar(banned_local);
  at_text text := to_char(at_local, 'FMDay FMDD FMMonth · FMHH12:MI AM');
  at_text_ar text := app_private.wa_when_ar(at_local);
  body_en text; body_ar text;
BEGIN
  IF cardinality(who) = 0 THEN RAISE WARNING 'whatsapp_line_told: alert % has nobody to tell', p_alert; END IF;
  body_en := CASE
    WHEN failure = 'banned' THEN 'WhatsApp banned this number'||coalesce(' until '||banned_until, '')||'. Do not re-link or restart it: that does not lift the ban.'
    WHEN failure = 'outdated' THEN 'Wassel needs to update the connection; we have been told.'
    WHEN relink THEN 'A restart cannot bring it back: re-link it from the company phone in Settings > WhatsApp.'
    ELSE 'Restart it from Settings > WhatsApp. If it asks for a code, re-link it from the company phone.' END;
  body_ar := CASE
    WHEN failure = 'banned' THEN 'حظر واتساب هذا الرقم'||coalesce(' حتى '||banned_until_ar, '')||'. لا تعد ربطه أو تشغيله: ذلك لا يرفع الحظر.'
    WHEN failure = 'outdated' THEN 'تحتاج وصل إلى تحديث الاتصال؛ وقد أُبلغ الفريق بذلك.'
    WHEN relink THEN 'لا يرجع بإعادة التشغيل: أعد ربطه من جوال الشركة في الإعدادات > واتساب.'
    ELSE 'أعد تشغيله من الإعدادات > واتساب، وإن طلب رمزاً فأعد ربطه من جوال الشركة.' END;
  FOREACH person IN ARRAY who LOOP
    IF app_private.lz_notify(person, 'whatsapp_line_down',
      'WhatsApp line "'||p_label_en||'" is down',
      'خط واتساب «'||p_label_ar||'» مقطوع',
      'Since '||at_text||'. Nothing goes out or comes in on this line, and the assistant''s messages wait until it is back. '||body_en,
      'منذ '||at_text_ar||'. لا تُرسل منه رسائل ولا تصل، ورسائل المساعد تنتظر عودته. '||body_ar,
      '/settings/whatsapp?tab=numbers', 'whatsapp_line_down:'||p_alert||':'||person, p_now) THEN told := told + 1; END IF;
  END LOOP;
  RETURN told;
END $$;
REVOKE ALL ON FUNCTION app_private.whatsapp_line_told(uuid, bigint, text, text, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

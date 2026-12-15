-- WhatsApp workspace step 3, lines and health (docs/whatsapp/workspace.md "Lines and health").
-- An official line's health (Meta's number status, name review, quality rating and daily limit) is read again
-- without activating anything: on the official lines' timer when an open line's facts are six hours old, when the
-- lines page opens on such a line, and on TEST when Meta reports an account change. A read Meta refuses is kept with
-- its reason, so the page can say why. Activation stays app_whatsapp_cloud_line_activate's alone.
-- Additive: three nullable columns, two service-role functions and one more due condition. No business rows.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.app_whatsapp_cloud_lines ADD COLUMN IF NOT EXISTS meta_status text CHECK (length(meta_status) <= 40);
ALTER TABLE public.app_whatsapp_cloud_lines ADD COLUMN IF NOT EXISTS health_error text CHECK (length(health_error) <= 80);
ALTER TABLE public.app_whatsapp_cloud_lines ADD COLUMN IF NOT EXISTS health_error_at timestamptz;
-- Read beside the other facts (the browser reads the lines through column grants, 20261112700600).
GRANT SELECT (meta_status, health_error, health_error_at) ON public.app_whatsapp_cloud_lines TO authenticated;

CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_line_health(p_session text, p_phone_number_id text, p_facts jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE l public.app_whatsapp_cloud_lines;
BEGIN
  SELECT * INTO l FROM public.app_whatsapp_cloud_lines WHERE session_name = p_session FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown official WhatsApp line'; END IF;
  IF l.phone_number_id IS DISTINCT FROM p_phone_number_id THEN RAISE EXCEPTION 'Meta answered for a different number'; END IF;
  -- Only the facts Meta gave: a missing one keeps what was known. A read that worked clears the last refusal.
  UPDATE public.app_whatsapp_cloud_lines
     SET verified_name = coalesce(left(p_facts->>'verified_name', 200), verified_name),
         name_status = coalesce(left(p_facts->>'name_status', 60), name_status),
         quality_rating = coalesce(left(p_facts->>'quality_rating', 40), quality_rating),
         messaging_limit = coalesce(left(p_facts->>'messaging_limit', 60), messaging_limit),
         meta_status = coalesce(left(p_facts->>'status', 40), meta_status),
         health_error = NULL, health_error_at = NULL,
         checked_at = now(), updated_at = now()
   WHERE session_name = p_session RETURNING * INTO l;
  RETURN jsonb_build_object('session_name', l.session_name, 'verified_name', l.verified_name, 'name_status', l.name_status,
    'quality_rating', l.quality_rating, 'messaging_limit', l.messaging_limit, 'meta_status', l.meta_status,
    'health_error', l.health_error, 'health_error_at', l.health_error_at, 'checked_at', l.checked_at);
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_cloud_line_health(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_cloud_line_health(text, text, jsonb) TO service_role;

-- Meta refused the read: its reason code is kept (never a message or a token) until a read works again.
CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_line_health_failed(p_session text, p_code text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE l public.app_whatsapp_cloud_lines;
BEGIN
  IF p_code IS NULL OR p_code !~ '^[A-Z_]{1,80}$' THEN RAISE EXCEPTION 'A refusal code is required'; END IF;
  UPDATE public.app_whatsapp_cloud_lines SET health_error = p_code, health_error_at = now(), updated_at = now()
   WHERE session_name = p_session RETURNING * INTO l;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown official WhatsApp line'; END IF;
  RETURN jsonb_build_object('session_name', l.session_name, 'health_error', l.health_error, 'health_error_at', l.health_error_at);
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_cloud_line_health_failed(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_cloud_line_health_failed(text, text) TO service_role;

-- The open official lines whose health is due: facts six hours old, and no refusal in the last hour.
CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_health_due() RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT l.session_name FROM public.app_whatsapp_cloud_lines l
    JOIN public.app_whatsapp_connections c ON c.session_name = l.session_name
   WHERE c.provider = 'meta_cloud' AND c.pairing_enabled AND l.checked_at IS NOT NULL
     AND l.checked_at < now() - interval '6 hours'
     AND (l.health_error_at IS NULL OR l.health_error_at < now() - interval '1 hour')
   ORDER BY l.checked_at
$$;
REVOKE ALL ON FUNCTION public.app_whatsapp_cloud_health_due() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_cloud_health_due() TO service_role;

-- The official lines' timer (20261112050100) also wakes for due health.
CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_due() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app_private.module_on('whatsapp_official') AND (
    EXISTS (SELECT 1 FROM public.app_whatsapp_flow_runs r WHERE r.status IN ('running', 'waiting_reply', 'waiting_timer') AND r.wake_at <= now())
      OR EXISTS (SELECT 1 FROM public.app_whatsapp_broadcasts b WHERE b.status IN ('scheduled', 'sending') AND b.scheduled_at <= now())
      OR EXISTS (SELECT 1 FROM public.app_whatsapp_templates t WHERE t.status IN ('PENDING', 'IN_APPEAL') AND t.synced_at < now() - interval '10 minutes')
      OR EXISTS (SELECT 1 FROM public.app_whatsapp_cloud_health_due()))
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;

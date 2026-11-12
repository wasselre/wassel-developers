-- WhatsApp restrictions limit new-contact sends on a WORKING line; they are not outages.
-- Replies on a chat where the customer already wrote remain allowed, and the existing down-line
-- gates are deliberately untouched. Only the service role may record or evaluate a restriction.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.app_whatsapp_line_state
  ADD COLUMN IF NOT EXISTS restricted_until timestamptz,
  ADD COLUMN IF NOT EXISTS restriction_kind text CHECK (restriction_kind IN ('timelock', 'capped', 'capping_warning')),
  ADD COLUMN IF NOT EXISTS restriction_seen_at timestamptz;

CREATE FUNCTION public.app_whatsapp_line_restriction_observe(
  p_session text,
  p_kind text,
  p_until timestamptz DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF coalesce(p_session, '') = '' OR (p_kind IS NOT NULL AND p_kind NOT IN ('timelock', 'capped', 'capping_warning')) THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_whatsapp_connections c WHERE c.session_name = p_session) THEN RETURN false; END IF;

  IF p_kind IS NULL OR (p_until IS NOT NULL AND p_until <= now()) THEN
    UPDATE public.app_whatsapp_line_state s
       SET restriction_kind = NULL, restricted_until = NULL, restriction_seen_at = now(), updated_at = now()
     WHERE s.session_name = p_session;
  ELSE
    -- A restriction never creates a line row and never changes WORKING/down state.
    UPDATE public.app_whatsapp_line_state s
       SET restriction_kind = p_kind, restricted_until = p_until, restriction_seen_at = now(), updated_at = now()
     WHERE s.session_name = p_session AND s.status = 'WORKING' AND s.down_since IS NULL;
  END IF;
  RETURN FOUND;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'app_whatsapp_line_restriction_observe: % failed: % (%)', p_session, SQLERRM, SQLSTATE;
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_line_restriction_observe(text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_restriction_observe(text, text, timestamptz) TO service_role;

-- A warning is information, not a refusal. Active timelock/capping blocks only a chat with no
-- inbound message on this line. Sending on any other line is independent.
CREATE FUNCTION public.app_whatsapp_new_contact_send_blocked(p_session text, p_chat_wid text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_whatsapp_line_state s
     WHERE s.session_name = p_session AND s.status = 'WORKING' AND s.down_since IS NULL
       AND s.restriction_kind IN ('timelock', 'capped')
       AND (s.restricted_until IS NULL OR s.restricted_until > now())
       AND NOT EXISTS (
         SELECT 1 FROM public.chat_messages m
          WHERE m.device_id = p_session AND m.chat_wid = p_chat_wid AND m.flow = 'in'
       )
  )
$$;
REVOKE ALL ON FUNCTION public.app_whatsapp_new_contact_send_blocked(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_new_contact_send_blocked(text, text) TO service_role;

CREATE FUNCTION public.app_whatsapp_new_contact_send_restriction(p_session text, p_chat_wid text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('restricted_until', s.restricted_until)
    FROM public.app_whatsapp_line_state s
   WHERE s.session_name = p_session AND s.status = 'WORKING' AND s.down_since IS NULL
     AND s.restriction_kind IN ('timelock', 'capped')
     AND (s.restricted_until IS NULL OR s.restricted_until > now())
     AND NOT EXISTS (
       SELECT 1 FROM public.chat_messages m
        WHERE m.device_id = p_session AND m.chat_wid = p_chat_wid AND m.flow = 'in'
     )
   LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.app_whatsapp_new_contact_send_restriction(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_new_contact_send_restriction(text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- WhatsApp workspace step 3, lines and health (docs/whatsapp/workspace.md "Lines and health").
-- An official line's health (Meta's name review, quality rating and daily limit) is read again without activating
-- anything: when the lines page opens on a stale line, and when Meta reports a change for the line's account.
-- Activation stays app_whatsapp_cloud_line_activate's alone. No table, permission or business row changes.
BEGIN;

CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_line_health(p_session text, p_phone_number_id text, p_facts jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE l public.app_whatsapp_cloud_lines;
BEGIN
  SELECT * INTO l FROM public.app_whatsapp_cloud_lines WHERE session_name = p_session FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown official WhatsApp line'; END IF;
  IF l.phone_number_id IS DISTINCT FROM p_phone_number_id THEN RAISE EXCEPTION 'Meta answered for a different number'; END IF;
  -- Only the facts Meta gave: a missing one keeps what was known.
  UPDATE public.app_whatsapp_cloud_lines
     SET verified_name = coalesce(left(p_facts->>'verified_name', 200), verified_name),
         name_status = coalesce(left(p_facts->>'name_status', 60), name_status),
         quality_rating = coalesce(left(p_facts->>'quality_rating', 40), quality_rating),
         messaging_limit = coalesce(left(p_facts->>'messaging_limit', 60), messaging_limit),
         checked_at = now(), updated_at = now()
   WHERE session_name = p_session RETURNING * INTO l;
  RETURN jsonb_build_object('session_name', l.session_name, 'verified_name', l.verified_name, 'name_status', l.name_status,
    'quality_rating', l.quality_rating, 'messaging_limit', l.messaging_limit, 'checked_at', l.checked_at);
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_cloud_line_health(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_cloud_line_health(text, text, jsonb) TO service_role;

COMMIT;

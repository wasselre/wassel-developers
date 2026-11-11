-- Meta business-scoped user ids are valid conversation identities when a phone is withheld.
-- A bsuid:<user_id> thread is still a one-to-one conversation; replies use recipient, not to.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.app_whatsapp_broadcast_recipients DROP CONSTRAINT IF EXISTS app_whatsapp_broadcast_recipients_chat_wid_check;
ALTER TABLE public.app_whatsapp_broadcast_recipients ADD CONSTRAINT app_whatsapp_broadcast_recipients_chat_wid_check
  CHECK (chat_wid ~ '^[1-9][0-9]{6,14}@c\.us$' OR chat_wid ~ '^bsuid:[A-Z]{2}\.(ENT\.)?[A-Za-z0-9]{1,128}$') NOT VALID;
ALTER TABLE public.app_whatsapp_broadcast_recipients VALIDATE CONSTRAINT app_whatsapp_broadcast_recipients_chat_wid_check;

CREATE OR REPLACE FUNCTION app_private.whatsapp_audience(p_audience jsonb)
RETURNS TABLE (chat_record_id uuid, chat_wid text, name text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH a AS (
    SELECT coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p_audience->'include_tags', '[]'::jsonb))::uuid), '{}'::uuid[]) AS inc,
           coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p_audience->'exclude_tags', '[]'::jsonb))::uuid), '{}'::uuid[]) AS exc,
           nullif(p_audience->>'wrote_within_days', '')::integer AS days
  )
  SELECT r.id, r.data->>'wid', nullif(btrim(coalesce(cl.data->>'client_name', '')), '')
    FROM a
    JOIN public.records r ON r.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'chats')
    LEFT JOIN public.records cl ON cl.id = CASE WHEN r.data->>'client_link' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (r.data->>'client_link')::uuid END
   WHERE (r.data->>'wid' ~ '^[1-9][0-9]{6,14}@c\.us$' OR r.data->>'wid' ~ '^bsuid:[A-Z]{2}\.(ENT\.)?[A-Za-z0-9]{1,128}$')
     AND (cardinality(a.inc) > 0 OR a.days IS NOT NULL)
     AND (cardinality(a.inc) = 0 OR EXISTS (SELECT 1 FROM public.app_whatsapp_chat_tags t WHERE t.chat_record_id = r.id AND t.tag_id = ANY (a.inc)))
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_chat_tags t WHERE t.chat_record_id = r.id AND t.tag_id = ANY (a.exc))
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = r.data->>'wid')
     AND (a.days IS NULL OR EXISTS (SELECT 1 FROM public.chat_messages m
            WHERE m.chat_wid = r.data->>'wid' AND m.flow = 'in' AND m.date >= now() - make_interval(days => a.days)))
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;

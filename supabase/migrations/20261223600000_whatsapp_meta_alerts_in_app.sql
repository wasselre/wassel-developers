-- WhatsApp Meta alerts shown in the app (release check RV-1 on 20261223200000, 15 Dec).
-- Meta alerts (20261222300000, 20261223200000) were written as notifications of kind whatsapp_meta_alert, but the
-- header's WhatsApp list read only whatsapp_line_down, so without browser push nobody saw them. The same list now
-- holds both kinds, newest first, each with its kind so the screen can word it, and either kind is marked read
-- there. Same people, same rows: a person sees only their own notifications.
-- Backward compatible: the two functions keep their names, arguments, grants and the fields they returned.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.app_whatsapp_line_notices() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$ SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'title_ar', n.title_ar, 'title_en', n.title_en,
        'body_ar', n.body_ar, 'body_en', n.body_en, 'url', n.url, 'created_at', n.created_at) ORDER BY n.created_at DESC), '[]'::jsonb)
    FROM public.notifications n
   WHERE n.user_id = app_private.app_user_id() AND n.kind IN ('whatsapp_line_down', 'whatsapp_meta_alert') AND n.read_at IS NULL $$;

CREATE OR REPLACE FUNCTION public.app_whatsapp_line_notice_read(p_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$ UPDATE public.notifications SET read_at = now()
   WHERE id = p_id AND user_id = app_private.app_user_id() AND kind IN ('whatsapp_line_down', 'whatsapp_meta_alert') AND read_at IS NULL $$;

REVOKE ALL ON FUNCTION public.app_whatsapp_line_notices(), public.app_whatsapp_line_notice_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_notices(), public.app_whatsapp_line_notice_read(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

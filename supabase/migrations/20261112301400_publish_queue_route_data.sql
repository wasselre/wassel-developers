-- B1/B5: a queued post keeps the exact connection it goes through, and the post settings chosen when
-- it was scheduled (the TikTok posting panel's privacy, interaction and disclosure choices).
--
-- Posts now go either through Wassel's own connection for a platform or through bundle.social (the
-- bridge), chosen per platform by the app (api/_lib/instagram/route.ts). The app marks an in-house
-- destination with bundle_account_id 'inhouse:<connection id>'; this file adds two things to what the
-- queue records on the job:
--   * destination.connection_id: the app_social_connections row the post goes through;
--   * data: the post settings object the app checked (at most 2 KB), read by the in-house adapter.
-- The approval comparison is untouched: the settings never enter app_marketing_execution.snapshot.
--
-- Add-only and backward compatible: a caller that sends neither key gets the job exactly as before.
-- The function body is matched by its one enqueue line, as earlier patches of this function do.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $patch$
DECLARE
  d text := pg_get_functiondef('public.app_instagram_service(text,jsonb)'::regprocedure);
  old_line text := $o$'handle',p_payload->>'handle')))) RETURNING * INTO j;$o$;
  new_line text := $n$'handle',p_payload->>'handle','connection_id',p_payload->>'connection_id')))||CASE WHEN jsonb_typeof(p_payload->'data')='object' AND length((p_payload->'data')::text)<=2048 THEN jsonb_build_object('data',p_payload->'data') ELSE '{}'::jsonb END) RETURNING * INTO j;$n$;
BEGIN
  IF position($c$'connection_id',p_payload->>'connection_id'$c$ IN d) > 0 THEN
    RETURN; -- already applied
  END IF;
  IF (length(d) - length(replace(d, old_line, ''))) / length(old_line) <> 1 THEN
    RAISE EXCEPTION 'app_instagram_service: expected one enqueue destination line';
  END IF;
  EXECUTE replace(d, old_line, new_line);
END $patch$;

REVOKE ALL ON FUNCTION public.app_instagram_service(text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_instagram_service(text,jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- B1/B5: the publishing queue for two routes (Wassel's own connection, or the partner service as a bridge).
--
-- Posts now go either through Wassel's own connection for a platform or through bundle.social, chosen
-- per platform by the app (api/_lib/instagram/route.ts). The app marks an in-house destination with
-- bundle_account_id 'inhouse:<connection id>'. This file changes app_instagram_service in place, each
-- change matched by its one line, as earlier patches of this function do:
--
--   1. enqueue records destination.connection_id (the app_social_connections row the post goes
--      through) and data (the post settings object the app checked, at most 2 KB).
--   2. hold keeps those checked settings on the held publication (mos_publications.post_settings), so
--      the person who releases it sends the same choices (TikTok's posting panel).
--   3. finish takes an optional next_check_at, never earlier than now(): an in-house post waiting for
--      its time is next checked at that time, so waiting posts never crowd out due ones.
--   4. claim does not count a check of a post still waiting for its time as an attempt.
--   5. resolve: for a post whose result the platform cannot report (Snapchat, X), a person records
--      "it was published" (with an optional link) or "it was not published" (the post can then be
--      scheduled again). Who and when are kept on the job.
--
-- The approval comparison is untouched: the settings never enter app_marketing_execution.snapshot.
-- Add-only and backward compatible: a caller that sends none of the new keys gets the old behaviour.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.mos_publications ADD COLUMN IF NOT EXISTS post_settings jsonb;
COMMENT ON COLUMN public.mos_publications.post_settings IS
  'Post settings checked by the app when this publication was scheduled (for example TikTok privacy and disclosure), sent again on release.';
ALTER TABLE public.app_instagram_jobs ADD COLUMN IF NOT EXISTS resolved_by uuid;
ALTER TABLE public.app_instagram_jobs ADD COLUMN IF NOT EXISTS resolved_at timestamptz;
ALTER TABLE public.app_instagram_jobs ADD COLUMN IF NOT EXISTS resolution text
  CHECK (resolution IS NULL OR resolution IN ('published','not_published'));

DO $patch$
DECLARE
  d text := pg_get_functiondef('public.app_instagram_service(text,jsonb)'::regprocedure);
  edits text[][] := ARRAY[
    -- 1. enqueue: the connection and the checked settings
    ARRAY[$o$'handle',p_payload->>'handle')))) RETURNING * INTO j;$o$,
          $n$'handle',p_payload->>'handle','connection_id',p_payload->>'connection_id')))||CASE WHEN jsonb_typeof(p_payload->'data')='object' AND length((p_payload->'data')::text)<=2048 THEN jsonb_build_object('data',p_payload->'data') ELSE '{}'::jsonb END) RETURNING * INTO j;$n$],
    -- 2. hold: keep the checked settings with the held publication
    ARRAY[$o$hold_detail='Waiting for someone who can publish to send it.',updated_at=now()$o$,
          $n$hold_detail='Waiting for someone who can publish to send it.',post_settings=CASE WHEN jsonb_typeof(p_payload->'data')='object' AND length((p_payload->'data')::text)<=2048 THEN p_payload->'data' ELSE NULL END,updated_at=now()$n$],
    -- 3. finish: the next check, never earlier than now
    ARRAY[$o$lease_token=NULL,lease_until=NULL,next_check_at=now()+interval '5 minutes',updated_at=now() WHERE id=j.id;$o$,
          $n$lease_token=NULL,lease_until=NULL,next_check_at=GREATEST(now(),COALESCE(NULLIF(p_payload->>'next_check_at','')::timestamptz,now()+interval '5 minutes')),updated_at=now() WHERE id=j.id;$n$],
    -- 4. claim: a waiting post's check is not an attempt
    ARRAY[$o$SET status='processing',reason=NULL,attempts=attempts+1,updated_at=now() WHERE id=j.execution_id;$o$,
          $n$SET status='processing',reason=NULL,attempts=attempts+CASE WHEN j.provider_status='WAITING' THEN 0 ELSE 1 END,updated_at=now() WHERE id=j.execution_id;$n$],
    -- 5. resolve: a person records what happened to a post the platform cannot report on
    ARRAY[$o$ELSIF p_action='finish' THEN$o$,
          $n$ELSIF p_action='resolve' THEN
    SELECT * INTO j FROM public.app_instagram_jobs WHERE id=(p_payload->>'id')::uuid AND status='uncertain' AND (lease_until IS NULL OR lease_until<now()) FOR UPDATE;
    IF j.id IS NULL THEN RAISE EXCEPTION 'INSTAGRAM:NOT_UNCERTAIN'; END IF;
    IF NULLIF(p_payload->>'user_id','') IS NULL THEN RAISE EXCEPTION 'INSTAGRAM:RESOLVER_REQUIRED'; END IF;
    ext_url:=NULLIF(p_payload->>'external_url','');
    IF p_payload->>'outcome'='published' THEN
      posted:=now();
      UPDATE public.app_instagram_jobs SET status='posted',provider_id=COALESCE(provider_id,'manual:'||j.id::text),provider_status='POSTED',error=NULL,
        resolved_by=(p_payload->>'user_id')::uuid,resolved_at=now(),resolution='published',updated_at=now() WHERE id=j.id;
      UPDATE public.app_marketing_execution SET status='succeeded',reason=NULL,external_id=COALESCE(j.provider_id,'manual:'||j.id::text),external_url=ext_url,published_at=posted,updated_at=now() WHERE id=j.execution_id;
      UPDATE public.mos_publications SET status='published',bundle_status='POSTED',bundle_error=NULL,hold_reason=NULL,hold_detail=NULL,published_at=posted,external_url=ext_url,
        external_id=COALESCE(j.provider_id,'manual:'||j.id::text),updated_at=now() WHERE id=j.publication_id;
    ELSIF p_payload->>'outcome'='not_published' THEN
      UPDATE public.app_instagram_jobs SET status='cancelled',error='Marked as not published.',
        resolved_by=(p_payload->>'user_id')::uuid,resolved_at=now(),resolution='not_published',updated_at=now() WHERE id=j.id;
      UPDATE public.app_marketing_execution SET status='failed',reason='It was not posted. Schedule it again.',external_id=NULL,external_url=NULL,updated_at=now() WHERE id=j.execution_id;
      UPDATE public.mos_publications SET status='scheduled',bundle_post_id=NULL,bundle_status=NULL,bundle_error='It was not posted. Schedule it again.',
        hold_reason='error',hold_detail='It was not posted. Schedule it again.',external_id=NULL,external_url=NULL,updated_at=now() WHERE id=j.publication_id;
    ELSE
      RAISE EXCEPTION 'INSTAGRAM:INVALID_STATE';
    END IF;
    RETURN '{}'::jsonb;
  ELSIF p_action='finish' THEN$n$]
  ];
  i int;
BEGIN
  IF position($c$p_action='resolve'$c$ IN d) > 0 THEN
    RETURN; -- already applied
  END IF;
  FOR i IN 1..array_length(edits, 1) LOOP
    IF (length(d) - length(replace(d, edits[i][1], ''))) / length(edits[i][1]) <> 1 THEN
      RAISE EXCEPTION 'app_instagram_service: expected exactly one line for change %', i;
    END IF;
    d := replace(d, edits[i][1], edits[i][2]);
  END LOOP;
  EXECUTE d;
END $patch$;

REVOKE ALL ON FUNCTION public.app_instagram_service(text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_instagram_service(text,jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

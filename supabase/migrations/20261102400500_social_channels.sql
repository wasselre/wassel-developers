-- Social: one publishing path for Instagram, TikTok and Snapchat.
--
-- The queue behind /api/instagram was written for one Instagram account. A company
-- has one bundle.social team, and a team keeps one account per platform, so the
-- same queue now carries each platform's account. Publishing stays off until the
-- company's capability is activated; this only widens what the queue accepts.
--
-- publishing.schedule puts a post on the calendar. publishing.publish hands it to
-- bundle.social. Someone holding only the first leaves the post 'waiting_release',
-- and the 'hold' action records that, so the calendar says what it is waiting for.
--
-- app_social_results: published posts with their newest numbers, for performance.view.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Deployed copies of this function differ in the account they name, so the lines
-- are matched by shape. Everything else in the function stays as each company has it.
DO $patch$
DECLARE d text := pg_get_functiondef('public.app_instagram_service(text,jsonb)'::regprocedure);
BEGIN
  d := regexp_replace(d, $r$VALUES\('instagram',.*?,'INSTAGRAM',now\(\)\)$r$,
    $n$VALUES(COALESCE(p_payload->>'platform','instagram'),p_payload->>'handle',p_payload->>'handle',p_payload->>'handle',COALESCE((p_payload->>'connected')::boolean,false),COALESCE((p_payload->>'connected')::boolean,false),false,p_payload->>'bundle_account_id',upper(COALESCE(p_payload->>'platform','instagram')),now())$n$);
  d := replace(d, $o$bundle_account_type='INSTAGRAM',bundle_synced_at=now()$o$, $n$bundle_account_type=EXCLUDED.bundle_account_type,bundle_synced_at=now()$n$);
  d := regexp_replace(d, $r$IF e\.snapshot->>'platform'<>'instagram' OR NOT EXISTS\(SELECT 1 FROM public\.mos_platform_accounts a WHERE a\.id=\(e\.snapshot->>'account_id'\)::uuid AND a\.platform='instagram' AND a\.handle=[^ ]+ AND a\.bundle_account_id=[^ ]+ AND$r$,
    $n$IF e.snapshot->>'platform' NOT IN ('instagram','tiktok','snapchat') OR NOT EXISTS(SELECT 1 FROM public.mos_platform_accounts a WHERE a.id=(e.snapshot->>'account_id')::uuid AND a.platform=e.snapshot->>'platform' AND a.handle=p_payload->>'handle' AND a.bundle_account_id=p_payload->>'bundle_account_id' AND$n$);
  d := replace(d, $o$IF p_action='account' THEN$o$, $n$IF p_action='hold' THEN
    UPDATE public.app_marketing_execution SET status='blocked',reason='waiting_release',updated_at=now()
     WHERE publication_id=(p_payload->>'publication_id')::uuid AND kind='organic' AND status IN ('blocked','queued','failed');
    UPDATE public.mos_publications SET hold_reason='waiting_release',hold_detail='Waiting for someone who can publish to send it.',updated_at=now()
     WHERE id=(p_payload->>'publication_id')::uuid;
    RETURN '{}'::jsonb;
  ELSIF p_action='account' THEN$n$);
  IF position($c$upper(COALESCE(p_payload->>'platform','instagram'))$c$ IN d) = 0
    OR position($c$NOT IN ('instagram','tiktok','snapchat')$c$ IN d) = 0
    OR position($c$bundle_account_type=EXCLUDED.bundle_account_type$c$ IN d) = 0
    OR position($c$p_action='hold'$c$ IN d) = 0 THEN
    RAISE EXCEPTION 'app_instagram_service: an expected line was not found';
  END IF;
  EXECUTE d;
END $patch$;
REVOKE ALL ON FUNCTION public.app_instagram_service(text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_instagram_service(text,jsonb) TO service_role;

CREATE FUNCTION public.app_social_results(p_from date DEFAULT NULL, p_to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t date := coalesce(p_to, (now() AT TIME ZONE 'Asia/Riyadh')::date); f date := coalesce(p_from, t - 29);
BEGIN
  IF NOT app_private.has('marketing', 'performance.view') THEN
    RAISE EXCEPTION 'Permission required: results' USING ERRCODE = '42501';
  END IF;
  IF t < f OR t - f > 400 THEN RAISE EXCEPTION 'Choose a period of up to 400 days' USING ERRCODE = 'WS422'; END IF;
  RETURN jsonb_build_object('from', f, 'to', t, 'posts', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
        'publication_id', p.id, 'content_id', p.content_id, 'title', c.title, 'platform', p.platform, 'placement', p.placement,
        'published_at', p.published_at, 'external_url', p.external_url, 'views', m.views, 'engagement', m.engagement,
        'likes', m.likes, 'comments', m.comments, 'saves', m.saves, 'measured_at', m.captured_at) ORDER BY p.published_at DESC)
      FROM public.mos_publications p
      JOIN public.mos_content c ON c.id = p.content_id
      LEFT JOIN LATERAL (SELECT s.* FROM public.mos_metric_snapshots s WHERE s.publication_id = p.id ORDER BY s.captured_at DESC LIMIT 1) m ON true
     WHERE p.status = 'published' AND p.published_at IS NOT NULL
       AND (p.published_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN f AND t), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.app_social_results(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_results(date, date) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

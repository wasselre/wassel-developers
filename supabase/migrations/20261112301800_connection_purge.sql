-- Privacy retention: once a client-owned connection has been revoked for 30 days, the daily
-- app-connection-purge job deletes it through the same Vault-and-rows erase helper as admin erase.
-- Disconnect has no revoked_at column; it sets health = 'revoked' and updated_at = now(), so updated_at
-- is the retention timestamp (a later edit can only postpone eligibility). Within each set found by
-- social_connections_with_children, only revoked client-owned rows go to the shared erase helper; live and
-- Wassel-managed members stay, and a revoked child may go with its eligible parent before its own 30 days.
-- As in the latest admin erase, deletion rows containing an ad account, Google customer or Google login
-- wait while that platform has an open app_ad_holds row; later runs retry the affected set.
-- No spend/billing/ledger table has a foreign key to app_social_connections: holds, daily spend, top-ups,
-- platform objects, insights and client fees use campaign/provider ids and are never deleted here. Thus
-- there is no RESTRICT/cascade constraint to alter, and those financial records survive the purge.
-- One run that deleted rows writes one app_platform_data_deletions row (source retention_purge, platform
-- all, no person); an empty run writes none. The job makes no outbound request (owner decision 2026-11-16).
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.app_platform_data_deletions DROP CONSTRAINT IF EXISTS app_platform_data_deletions_source_check;
ALTER TABLE public.app_platform_data_deletions ADD CONSTRAINT app_platform_data_deletions_source_check
  CHECK (source IN ('platform_request','company_admin','retention_purge'));

ALTER TABLE public.app_platform_data_deletions DROP CONSTRAINT IF EXISTS app_platform_data_deletions_platform_check;
ALTER TABLE public.app_platform_data_deletions ADD CONSTRAINT app_platform_data_deletions_platform_check
  CHECK (platform IN ('meta','instagram','facebook','tiktok','snapchat','google_ads','linkedin','x','all'));

CREATE INDEX app_social_connections_retention_purge
  ON public.app_social_connections(updated_at)
  WHERE health = 'revoked' AND mode = 'client_owned';

CREATE FUNCTION app_private.social_connections_purge_revoked(p_after interval DEFAULT interval '30 days')
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  v_cutoff timestamptz;
  v_candidate record;
  v_root_id uuid;
  v_ids uuid[];
  v_delete_ids uuid[];
  v_handled uuid[] := '{}';
  v_ad_platforms text[];
  v_open_hold boolean;
  v_deleted integer;
  v_count integer := 0;
  v_sets_purged integer := 0;
  v_sets_skipped integer := 0;
  v_code text;
BEGIN
  IF p_after IS NULL OR p_after < interval '1 day' THEN
    RAISE EXCEPTION 'Retention must be at least one day' USING ERRCODE = 'WS422';
  END IF;
  v_cutoff := now() - p_after;
  PERFORM pg_advisory_xact_lock(hashtext('app_social_connections_purge_revoked'));

  FOR v_candidate IN
    SELECT c.id
      FROM public.app_social_connections c
     WHERE c.health = 'revoked' AND c.mode = 'client_owned' AND c.updated_at < v_cutoff
       -- An eligible parent handles its child set, so a child cannot bypass a set-level open-hold wait.
       AND NOT EXISTS (
         SELECT 1 FROM public.app_social_connections p
          WHERE p.external_id = c.parent_external_id
            AND p.health = 'revoked' AND p.mode = 'client_owned' AND p.updated_at < v_cutoff)
     ORDER BY c.id
  LOOP
    IF v_candidate.id = ANY(v_handled) THEN CONTINUE; END IF;

    v_root_id := NULL;
    SELECT c.id INTO v_root_id
      FROM public.app_social_connections c
     WHERE c.id = v_candidate.id AND c.health = 'revoked' AND c.mode = 'client_owned' AND c.updated_at < v_cutoff
     FOR UPDATE;
    IF v_root_id IS NULL THEN CONTINUE; END IF;

    v_ids := app_private.social_connections_with_children(ARRAY[v_root_id]);
    v_handled := v_handled || v_ids;
    PERFORM c.id FROM public.app_social_connections c WHERE c.id = ANY(v_ids) ORDER BY c.id FOR UPDATE;

    SELECT COALESCE(array_agg(DISTINCT c.id), '{}') INTO v_delete_ids
      FROM public.app_social_connections c
     WHERE c.id = ANY(v_ids) AND c.health = 'revoked' AND c.mode = 'client_owned';

    SELECT COALESCE(array_agg(DISTINCT c.platform), '{}') INTO v_ad_platforms
      FROM public.app_social_connections c
     WHERE c.id = ANY(v_delete_ids) AND c.account_kind IN ('ad_account','customer','login');
    v_open_hold := false;
    IF cardinality(v_ad_platforms) > 0 AND to_regclass('public.app_ad_holds') IS NOT NULL THEN
      EXECUTE $q$SELECT EXISTS(
        SELECT 1 FROM public.app_ad_holds h WHERE h.status = 'open' AND h.platform = ANY($1)
      )$q$ INTO v_open_hold USING v_ad_platforms;
    END IF;
    IF v_open_hold THEN
      v_sets_skipped := v_sets_skipped + 1;
      CONTINUE;
    END IF;

    v_deleted := app_private.social_connections_erase(v_delete_ids);
    v_count := v_count + v_deleted;
    IF v_deleted > 0 THEN v_sets_purged := v_sets_purged + 1; END IF;
  END LOOP;

  IF v_count > 0 THEN
    v_code := substr(replace(gen_random_uuid()::text, '-', ''), 1, 20);
    INSERT INTO public.app_platform_data_deletions(
      confirmation_code, platform, source, status, held, connections_deleted,
      unlinked_remaining, requested_at, completed_at, requested_by)
    VALUES (
      v_code, 'all', 'retention_purge', 'completed', true, v_count, 0, now(), now(), NULL);
  END IF;

  RETURN jsonb_build_object(
    'connections_deleted', v_count,
    'sets_purged', v_sets_purged,
    'sets_skipped', v_sets_skipped,
    'confirmation_code', v_code);
END
$fn$;
REVOKE ALL ON FUNCTION app_private.social_connections_purge_revoked(interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.social_connections_purge_revoked(interval) TO service_role;

DO $purge_cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'app-connection-purge';
    PERFORM cron.schedule(
      'app-connection-purge',
      '20 22 * * *',
      $job$select app_private.social_connections_purge_revoked(interval '30 days')$job$);
  END IF;
END
$purge_cron$;

DO $check$
BEGIN
  IF to_regprocedure('app_private.social_connections_purge_revoked(interval)') IS NULL THEN
    RAISE EXCEPTION 'connection purge: function missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF NOT EXISTS (
      SELECT 1 FROM cron.job
       WHERE jobname = 'app-connection-purge' AND schedule = '20 22 * * *'
         AND command = 'select app_private.social_connections_purge_revoked(interval ''30 days'')'
         AND active
    ) THEN
      RAISE EXCEPTION 'connection purge: job not scheduled';
    END IF;
  END IF;
END
$check$;

NOTIFY pgrst, 'reload schema';
COMMIT;

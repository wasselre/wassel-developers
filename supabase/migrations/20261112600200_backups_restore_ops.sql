-- Closes the point-in-time recovery restore loop. A nullable progress field avoids changing the
-- applied state CHECK and its one-open-request index: requested stays open while an operator works.
-- Snapshots and wallet exports are service-role reads; finish writes only the restore request.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.app_backup_addon_requests
  ADD COLUMN IF NOT EXISTS progress text CHECK (progress IS NULL OR progress = 'in_progress'),
  ADD COLUMN IF NOT EXISTS confirmation_ref text,
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;

CREATE OR REPLACE FUNCTION public.app_backups_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE
  v_price numeric;
  v_subscription uuid;
  v_requests jsonb;
BEGIN
  IF NOT app_private.has('technical', 'backups.manage') THEN
    RAISE EXCEPTION 'Permission required: backups manage' USING ERRCODE = '42501';
  END IF;

  IF to_regclass('public.app_price_list') IS NOT NULL
     AND to_regprocedure('app_private.price_for(text,date)') IS NOT NULL THEN
    EXECUTE $wallet$SELECT app_private.price_for('pitr', (now() AT TIME ZONE 'Asia/Riyadh')::date)$wallet$
      INTO v_price;
  END IF;
  IF to_regclass('public.app_subscriptions') IS NOT NULL THEN
    EXECUTE $wallet$SELECT s.id FROM public.app_subscriptions s
      WHERE s.item = 'pitr' AND NOT s.shadow AND s.state IN ('active', 'owed')
      ORDER BY s.starts_on DESC, s.id DESC LIMIT 1$wallet$ INTO v_subscription;
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'action', r.action, 'restore_to', r.restore_to,
    'requested_at', r.requested_at, 'state', r.state, 'progress', r.progress,
    'decided_at', r.decided_at, 'decided_note', r.decided_note,
    'requested_by_name', coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''))
  ) ORDER BY r.requested_at DESC), '[]'::jsonb)
  INTO v_requests
  FROM (
    SELECT * FROM public.app_backup_addon_requests
    ORDER BY requested_at DESC LIMIT 10
  ) r
  LEFT JOIN public.users u ON u.id = r.requested_by;

  RETURN jsonb_build_object(
    'addon', app_private.backups_addon_state(),
    'dailyBackupsDays', 7,
    'monthlyPriceSar', v_price,
    'subscriptionId', v_subscription,
    'addonRequestAvailable', to_regprocedure('public.app_addon_request(text,integer)') IS NOT NULL,
    'requests', v_requests
  );
END $$;
REVOKE ALL ON FUNCTION public.app_backups_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_backups_status() TO authenticated;

CREATE OR REPLACE FUNCTION app_private.backups_offer_set(p_on boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_count integer;
BEGIN
  IF coalesce(current_setting('role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Only the service role changes the backups offer' USING ERRCODE = '42501';
  END IF;
  IF p_on IS NULL THEN RAISE EXCEPTION 'Choose whether PITR is offered' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_workspaces w
    SET settings = coalesce(w.settings, '{}'::jsonb) || jsonb_build_object(
      'backups', coalesce(w.settings->'backups', '{}'::jsonb) || jsonb_build_object(
        'pitr_offered', CASE WHEN p_on THEN 'on' ELSE 'off' END))
    WHERE w.kind = 'technical';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count = 0 THEN RAISE EXCEPTION 'No Technical workspace exists' USING ERRCODE = 'WS409'; END IF;
  RETURN jsonb_build_object('ok', true, 'offered', p_on);
END $$;
REVOKE ALL ON FUNCTION app_private.backups_offer_set(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.backups_offer_set(boolean) TO service_role;

CREATE OR REPLACE FUNCTION app_private.backups_restore_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF coalesce(current_setting('role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Only the service role lists restore operations' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(
    to_jsonb(r) || jsonb_build_object('actBy', r.restore_to + interval '7 days')
    ORDER BY r.requested_at DESC)
    FROM public.app_backup_addon_requests r), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION app_private.backups_restore_list() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.backups_restore_list() TO service_role;

CREATE OR REPLACE FUNCTION app_private.backups_restore_snapshot(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_request public.app_backup_addon_requests;
  v_ledger jsonb := '[]'::jsonb;
  v_renewals jsonb := '[]'::jsonb;
  v_topups jsonb := '[]'::jsonb;
  v_addons jsonb := '[]'::jsonb;
BEGIN
  IF coalesce(current_setting('role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Only the service role snapshots a restore' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_request FROM public.app_backup_addon_requests WHERE id = p_id;
  IF v_request.id IS NULL OR v_request.restore_to IS NULL THEN
    RAISE EXCEPTION 'No restore request with that id' USING ERRCODE = 'WS409';
  END IF;

  IF to_regclass('public.app_wallet_ledger') IS NOT NULL THEN
    EXECUTE $wallet$SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.at, l.id), '[]'::jsonb)
      FROM public.app_wallet_ledger l WHERE l.at >= $1$wallet$
      INTO v_ledger USING v_request.restore_to;
    EXECUTE $wallet$SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.at, l.id), '[]'::jsonb)
      FROM public.app_wallet_ledger l WHERE l.at >= $1 AND l.ref LIKE 'renew:%'$wallet$
      INTO v_renewals USING v_request.restore_to;
  END IF;
  IF to_regclass('public.app_wallet_payments') IS NOT NULL THEN
    EXECUTE $wallet$SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.created_at, p.id), '[]'::jsonb)
      FROM public.app_wallet_payments p WHERE p.created_at >= $1$wallet$
      INTO v_topups USING v_request.restore_to;
  END IF;
  IF to_regclass('public.app_addon_requests') IS NOT NULL THEN
    EXECUTE $wallet$SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.created_at, r.id), '[]'::jsonb)
      FROM public.app_addon_requests r WHERE r.created_at >= $1$wallet$
      INTO v_addons USING v_request.restore_to;
  END IF;

  RETURN jsonb_build_object(
    'format', 'wassel.pitr-restore.v1',
    'exportedAt', now(),
    'request', to_jsonb(v_request) || jsonb_build_object('actBy', v_request.restore_to + interval '7 days'),
    'wallet', jsonb_build_object(
      'ledgerEntries', v_ledger,
      'topUps', v_topups,
      'subscriptionRenewals', v_renewals,
      'addonRequests', v_addons
    )
  );
END $$;
REVOKE ALL ON FUNCTION app_private.backups_restore_snapshot(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.backups_restore_snapshot(uuid) TO service_role;

CREATE OR REPLACE FUNCTION app_private.backups_restore_start(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_request public.app_backup_addon_requests;
  v_already boolean := false;
BEGIN
  IF coalesce(current_setting('role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Only the service role starts a restore operation' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_request FROM public.app_backup_addon_requests WHERE id = p_id FOR UPDATE;
  IF v_request.id IS NULL OR v_request.state <> 'requested' OR v_request.restore_to IS NULL THEN
    RAISE EXCEPTION 'No open restore request with that id' USING ERRCODE = 'WS409';
  END IF;
  IF v_request.restore_to + interval '7 days' < now() THEN
    RAISE EXCEPTION 'The restore act-by time has passed' USING ERRCODE = 'WS409';
  END IF;
  IF v_request.progress = 'in_progress' THEN
    v_already := true;
  ELSE
    UPDATE public.app_backup_addon_requests SET progress = 'in_progress' WHERE id = p_id
      RETURNING * INTO v_request;
  END IF;
  RETURN to_jsonb(v_request) || jsonb_build_object(
    'actBy', v_request.restore_to + interval '7 days', 'already', v_already);
END $$;
REVOKE ALL ON FUNCTION app_private.backups_restore_start(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.backups_restore_start(uuid) TO service_role;

CREATE OR REPLACE FUNCTION app_private.backups_request_decide_v2(
  p_id uuid, p_state text, p_note text, p_confirmation_ref text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_request public.app_backup_addon_requests;
  v_confirmation text := nullif(left(btrim(coalesce(p_confirmation_ref, '')), 2000), '');
BEGIN
  IF coalesce(current_setting('role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Only the service role decides a restore request' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_state, '') NOT IN ('done', 'refused', 'cancelled') THEN
    RAISE EXCEPTION 'A decision is done, refused or cancelled' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_backup_addon_requests
    SET state = p_state, decided_at = now(),
        decided_note = nullif(left(btrim(coalesce(p_note, '')), 2000), ''),
        confirmation_ref = v_confirmation,
        confirmed_at = CASE WHEN v_confirmation IS NULL THEN NULL ELSE now() END
  WHERE id = p_id AND state = 'requested'
  RETURNING * INTO v_request;
  IF v_request.id IS NULL THEN
    RAISE EXCEPTION 'No open restore request with that id' USING ERRCODE = 'WS409';
  END IF;
  RETURN jsonb_build_object(
    'id', v_request.id, 'state', v_request.state, 'decided_at', v_request.decided_at,
    'decided_note', v_request.decided_note, 'confirmation_ref', v_request.confirmation_ref,
    'confirmed_at', v_request.confirmed_at);
END $$;
REVOKE ALL ON FUNCTION app_private.backups_request_decide_v2(uuid, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.backups_request_decide_v2(uuid, text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION app_private.backups_restore_finish(
  p_id uuid, p_request jsonb, p_note text DEFAULT NULL, p_confirmation_ref text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_request public.app_backup_addon_requests;
  v_note text := coalesce(
    nullif(left(btrim(coalesce(p_note, '')), 2000), ''),
    nullif(left(btrim(coalesce(p_request->>'decided_note', '')), 2000), ''));
  v_confirmation text := coalesce(
    nullif(left(btrim(coalesce(p_confirmation_ref, '')), 2000), ''),
    nullif(left(btrim(coalesce(p_request->>'confirmation_ref', '')), 2000), ''));
  v_confirmed_at timestamptz;
BEGIN
  IF coalesce(current_setting('role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Only the service role finishes a restore operation' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR jsonb_typeof(p_request) <> 'object'
     OR p_request->>'id' IS DISTINCT FROM p_id::text
     OR p_request->>'action' IS DISTINCT FROM 'restore'
     OR nullif(p_request->>'restore_to', '') IS NULL THEN
    RAISE EXCEPTION 'The kept request does not match this restore' USING ERRCODE = 'WS422';
  END IF;
  v_confirmed_at := CASE
    WHEN nullif(btrim(coalesce(p_confirmation_ref, '')), '') IS NOT NULL THEN now()
    WHEN v_confirmation IS NOT NULL THEN coalesce(nullif(p_request->>'confirmed_at', '')::timestamptz, now())
    ELSE NULL END;

  INSERT INTO public.app_backup_addon_requests(
    id, action, restore_to, note, requested_by, requested_at, state, progress,
    decided_at, decided_note, confirmation_ref, confirmed_at)
  SELECT p_id, 'restore', (p_request->>'restore_to')::timestamptz,
    nullif(left(btrim(coalesce(p_request->>'note', '')), 2000), ''),
    (SELECT u.id FROM public.users u WHERE u.id = nullif(p_request->>'requested_by', '')::uuid),
    coalesce(nullif(p_request->>'requested_at', '')::timestamptz, now()),
    'done', 'in_progress', now(), v_note, v_confirmation, v_confirmed_at
  ON CONFLICT (id) DO UPDATE SET
    state = 'done', progress = 'in_progress',
    decided_at = coalesce(public.app_backup_addon_requests.decided_at, now()),
    decided_note = coalesce(public.app_backup_addon_requests.decided_note, EXCLUDED.decided_note),
    confirmation_ref = coalesce(public.app_backup_addon_requests.confirmation_ref, EXCLUDED.confirmation_ref),
    confirmed_at = coalesce(public.app_backup_addon_requests.confirmed_at, EXCLUDED.confirmed_at),
    note = coalesce(public.app_backup_addon_requests.note, EXCLUDED.note),
    requested_by = coalesce(public.app_backup_addon_requests.requested_by, EXCLUDED.requested_by)
  RETURNING * INTO v_request;
  RETURN to_jsonb(v_request) || jsonb_build_object('restoredRequest', true);
END $$;
REVOKE ALL ON FUNCTION app_private.backups_restore_finish(uuid, jsonb, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.backups_restore_finish(uuid, jsonb, text, text) TO service_role;

CREATE OR REPLACE FUNCTION app_private.backups_subscription_closed() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.item = 'pitr' AND NEW.state IN ('paused', 'cancelled') AND NEW.state IS DISTINCT FROM OLD.state THEN
    UPDATE public.app_backup_addon_requests
      SET state = 'cancelled', decided_at = now(), decided_note = 'PITR subscription ended'
      WHERE state = 'requested';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.backups_subscription_closed() FROM PUBLIC, anon, authenticated;

DO $trigger$
BEGIN
  IF to_regclass('public.app_subscriptions') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS app_backups_subscription_closed ON public.app_subscriptions;
    CREATE TRIGGER app_backups_subscription_closed
      AFTER UPDATE OF state ON public.app_subscriptions
      FOR EACH ROW EXECUTE FUNCTION app_private.backups_subscription_closed();
  END IF;
END $trigger$;

CREATE OR REPLACE FUNCTION app_private.fleet_monitor_summary() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_version text;
  v_health jsonb;
  v_blocked integer;
  v_jobs jsonb := '[]'::jsonb;
  v_whatsapp jsonb := jsonb_build_object('byState', '{}'::jsonb, 'downSince', '[]'::jsonb);
  v_ai jsonb;
  v_wallet jsonb;
  v_restores jsonb := jsonb_build_object('open', 0, 'oldestRequestedAt', NULL);
BEGIN
  IF to_regclass('fleet.releases') IS NOT NULL THEN
    EXECUTE $monitor$SELECT r.sha FROM fleet.releases r ORDER BY r.started_at DESC LIMIT 1$monitor$
      INTO v_version;
  END IF;

  IF to_regprocedure('app_private.health_report()') IS NOT NULL THEN
    EXECUTE $monitor$SELECT app_private.health_report()$monitor$ INTO v_health;
    IF jsonb_typeof(v_health->'blocked') = 'array' THEN
      v_blocked := jsonb_array_length(v_health->'blocked');
    END IF;
  END IF;

  IF to_regclass('cron.job') IS NOT NULL AND to_regclass('cron.job_run_details') IS NOT NULL THEN
    EXECUTE $monitor$WITH last AS (
      SELECT DISTINCT ON (r.jobid) r.jobid, r.start_time, r.status
        FROM cron.job_run_details r ORDER BY r.jobid, r.runid DESC
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'name', j.jobname, 'lastRunAt', l.start_time,
        'lastOk', CASE WHEN l.jobid IS NULL THEN NULL ELSE l.status = 'succeeded' END)
      ORDER BY j.jobname), '[]'::jsonb)
      FROM cron.job j LEFT JOIN last l ON l.jobid = j.jobid$monitor$ INTO v_jobs;
  END IF;

  IF to_regclass('public.app_whatsapp_connections') IS NOT NULL
     AND to_regclass('public.app_whatsapp_line_state') IS NOT NULL THEN
    EXECUTE $monitor$WITH counts AS (
      SELECT coalesce(s.status, 'UNKNOWN') AS state, count(*) AS n
        FROM public.app_whatsapp_connections c
        LEFT JOIN public.app_whatsapp_line_state s ON s.session_name = c.session_name
       GROUP BY 1
    ), down AS (
      SELECT jsonb_agg(s.down_since ORDER BY s.down_since) AS stamps
        FROM public.app_whatsapp_connections c
        JOIN public.app_whatsapp_line_state s ON s.session_name = c.session_name
       WHERE s.status <> 'WORKING' AND s.down_since IS NOT NULL
    )
    SELECT jsonb_build_object(
      'byState', coalesce((SELECT jsonb_object_agg(c.state, c.n) FROM counts c), '{}'::jsonb),
      'downSince', coalesce((SELECT d.stamps FROM down d), '[]'::jsonb))$monitor$ INTO v_whatsapp;
  END IF;

  IF to_regclass('public.ai_usage') IS NOT NULL
     AND to_regclass('public.app_ai_months') IS NOT NULL
     AND to_regclass('public.app_ai_features') IS NOT NULL
     AND to_regprocedure('app_private.ai_ceiling(public.app_ai_months)') IS NOT NULL THEN
    EXECUTE $monitor$SELECT jsonb_build_object(
      'spentToday', coalesce((SELECT sum(a.billed_sar) FROM public.ai_usage a
        WHERE a.created_at >= date_trunc('day', now())
          AND a.created_at < date_trunc('day', now()) + interval '1 day'), 0),
      'spentMonth', coalesce((SELECT sum(a.billed_sar) FROM public.ai_usage a
        WHERE a.created_at >= date_trunc('month', now())
          AND a.created_at < date_trunc('month', now()) + interval '1 month'), 0),
      'monthCeiling', (SELECT app_private.ai_ceiling(m) FROM public.app_ai_months m
        WHERE m.month = date_trunc('month', now())::date),
      'trippedBreakers', (SELECT count(*) FROM public.app_ai_features f
        WHERE f.state = 'paused' AND f.paused_reason IN ('failures', 'rejected_key', 'quota')))$monitor$
      INTO v_ai;
  END IF;

  IF to_regprocedure('app_private.wallet_monitor_summary()') IS NOT NULL THEN
    EXECUTE $monitor$SELECT app_private.wallet_monitor_summary()$monitor$ INTO v_wallet;
  END IF;

  IF to_regclass('public.app_backup_addon_requests') IS NOT NULL THEN
    EXECUTE $monitor$SELECT jsonb_build_object(
      'open', count(*), 'oldestRequestedAt', min(r.requested_at))
      FROM public.app_backup_addon_requests r WHERE r.state = 'requested'$monitor$
      INTO v_restores;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'version', v_version,
    'pendingMigrations', NULL,
    'blocked', v_blocked,
    'jobs', v_jobs,
    'whatsapp', v_whatsapp,
    'ai', v_ai,
    'wallet', v_wallet,
    'restores', v_restores,
    'disk', jsonb_build_object('bytes', pg_database_size(current_database()), 'usedPct', NULL),
    'roles', NULL,
    'backup', NULL);
END $$;
REVOKE ALL ON FUNCTION app_private.fleet_monitor_summary() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.fleet_monitor_summary() TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

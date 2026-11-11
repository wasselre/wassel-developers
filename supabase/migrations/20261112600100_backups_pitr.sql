-- Point-in-time recovery is a paid add-on requested through the wallet. This migration owns only
-- restore requests: Wassel performs each restore after written confirmation, then records the decision.
-- The Technical workspace settings JSON keeps backups.pitr_offered off until the owner offers it.
-- Wallet tables and prices are optional here so the company chain also replays without the wallet.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('backups.manage', 'technical', false, false,
    'Manage backups and point-in-time recovery', 'إدارة النسخ الاحتياطية والاستعادة لنقطة زمنية', 86),
  -- Also inserted by the wallet chain. Keeping the row idempotent lets this branch's access check
  -- and UI integrate before that chain lands. The wallet migration seeds its role access.
  ('billing.subscriptions_manage', 'technical', false, false,
    'Add or cancel paid add-ons', 'إضافة الخدمات المدفوعة أو إلغاؤها', 103)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'backups.manage', 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'technical'
 WHERE rp.permission_key = 'connections.manage'
ON CONFLICT DO NOTHING;

CREATE TABLE public.app_backup_addon_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  action text NOT NULL CHECK (action IN ('restore')),
  restore_to timestamptz,
  note text,
  requested_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  state text NOT NULL DEFAULT 'requested' CHECK (state IN ('requested', 'done', 'refused', 'cancelled')),
  decided_at timestamptz,
  decided_note text
);
CREATE UNIQUE INDEX app_backup_addon_requests_one_open
  ON public.app_backup_addon_requests ((state = 'requested')) WHERE state = 'requested';
ALTER TABLE public.app_backup_addon_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_backup_addon_requests FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_backup_addon_requests TO service_role;

-- 'unknown' means the wallet is not in this chain; it never means off. An open wallet request
-- takes precedence over the current subscription, so the page does not invite a duplicate request.
CREATE FUNCTION app_private.backups_addon_state() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_active boolean;
  v_requested boolean;
BEGIN
  IF to_regclass('public.app_subscriptions') IS NULL OR to_regclass('public.app_addon_requests') IS NULL THEN
    RETURN 'unknown';
  END IF;
  EXECUTE $wallet$SELECT
    EXISTS (SELECT 1 FROM public.app_subscriptions s
      WHERE s.item = 'pitr' AND NOT s.shadow AND s.state IN ('active', 'owed')),
    EXISTS (SELECT 1 FROM public.app_addon_requests r
      WHERE r.item = 'pitr' AND r.state IN ('requested', 'in_progress'))$wallet$
  INTO v_active, v_requested;
  RETURN CASE WHEN v_requested THEN 'requested' WHEN v_active THEN 'on' ELSE 'off' END;
END $$;
REVOKE ALL ON FUNCTION app_private.backups_addon_state() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.backups_addon_state() TO service_role;

CREATE FUNCTION public.app_backups_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE
  v_price numeric;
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

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'action', r.action, 'restore_to', r.restore_to,
    'requested_at', r.requested_at, 'state', r.state, 'decided_at', r.decided_at,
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
    'addonRequestAvailable', to_regprocedure('public.app_addon_request(text,integer)') IS NOT NULL,
    'requests', v_requests
  );
END $$;
REVOKE ALL ON FUNCTION public.app_backups_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_backups_status() TO authenticated;

CREATE FUNCTION public.app_backups_request(p_action text, p_restore_to timestamptz, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE
  v_actor uuid := app_private.app_user_id();
  v_offered text;
  v_request public.app_backup_addon_requests;
BEGIN
  IF NOT app_private.has('technical', 'backups.manage') THEN
    RAISE EXCEPTION 'Permission required: backups manage' USING ERRCODE = '42501';
  END IF;
  SELECT w.settings #>> '{backups,pitr_offered}' INTO v_offered
    FROM public.app_workspaces w WHERE w.kind = 'technical' ORDER BY w.created_at LIMIT 1;
  IF coalesce(v_offered, '') <> 'on' THEN
    RAISE EXCEPTION 'backups add-on is not offered yet' USING ERRCODE = '0A000';
  END IF;
  IF p_action IS DISTINCT FROM 'restore' THEN
    RAISE EXCEPTION 'Only a restore request belongs here; use the wallet for the add-on' USING ERRCODE = 'WS422';
  END IF;
  IF app_private.backups_addon_state() <> 'on' THEN
    RAISE EXCEPTION 'Point-in-time recovery must be on before requesting a restore' USING ERRCODE = 'WS409';
  END IF;
  IF p_restore_to IS NULL OR p_restore_to > now() OR p_restore_to < now() - interval '7 days' THEN
    RAISE EXCEPTION 'Choose a restore minute within the last 7 days' USING ERRCODE = 'WS422';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('public.app_backup_addon_requests'));
  IF EXISTS (SELECT 1 FROM public.app_backup_addon_requests WHERE state = 'requested') THEN
    RAISE EXCEPTION 'There is already an open restore request' USING ERRCODE = 'WS409';
  END IF;
  INSERT INTO public.app_backup_addon_requests(action, restore_to, note, requested_by)
  VALUES ('restore', date_trunc('minute', p_restore_to), nullif(left(btrim(coalesce(p_note, '')), 2000), ''), v_actor)
  RETURNING * INTO v_request;
  RETURN jsonb_build_object(
    'id', v_request.id, 'action', v_request.action, 'restore_to', v_request.restore_to,
    'requested_at', v_request.requested_at, 'state', v_request.state
  );
END $$;
REVOKE ALL ON FUNCTION public.app_backups_request(text, timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_backups_request(text, timestamptz, text) TO authenticated;

CREATE FUNCTION app_private.backups_request_decide(p_id uuid, p_state text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_request public.app_backup_addon_requests;
BEGIN
  IF coalesce(current_setting('role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Only the service role decides a restore request' USING ERRCODE = '42501';
  END IF;
  IF p_state NOT IN ('done', 'refused', 'cancelled') THEN
    RAISE EXCEPTION 'A decision is done, refused or cancelled' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_backup_addon_requests
    SET state = p_state, decided_at = now(),
        decided_note = nullif(left(btrim(coalesce(p_note, '')), 2000), '')
  WHERE id = p_id AND state = 'requested'
  RETURNING * INTO v_request;
  IF v_request.id IS NULL THEN
    RAISE EXCEPTION 'No open restore request with that id' USING ERRCODE = 'WS409';
  END IF;
  RETURN jsonb_build_object('id', v_request.id, 'state', v_request.state, 'decided_at', v_request.decided_at);
END $$;
REVOKE ALL ON FUNCTION app_private.backups_request_decide(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.backups_request_decide(uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

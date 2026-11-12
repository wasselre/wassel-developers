-- AI-10: the client summary gets its own permission (AGENTS.md "Access comes from workspace roles").
-- «ملخص العميل» used to follow clients.view. It is now client_summary.view in the Sales workspace,
-- seeded to every role that holds clients.view, so the release changes no one's access. The owner
-- switches it per role in Sales → Roles afterwards. The saved-summary read and the rewrite request
-- check it in the database; the card and /api/client-summary check it too.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('client_summary.view', 'sales', false, false, 'Client summary', 'ملخص العميل', 49)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'client_summary.view', 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'sales'
 WHERE rp.permission_key = 'clients.view'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- As 20261112500002_ai_feature_in_plan.sql, with the permission checked first.
CREATE OR REPLACE FUNCTION public.app_client_summary(p_client uuid, p_check boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE s public.app_client_summaries; q public.app_client_summary_queue; latest timestamptz; stale boolean; live_wait text;
  tws uuid := app_private.workspace_of_kind('technical');
  in_plan boolean;
  manage_ai boolean;
BEGIN
  IF app_private.can('sales', 'client_summary.view') = 'none' THEN RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501'; END IF;
  IF NOT app_private.client_summary_allowed(p_client) THEN RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501'; END IF;
  in_plan := app_private.ai_feature_in_plan('client_summary');
  manage_ai := app_private.has('technical', 'ai.usage_manage');
  SELECT * INTO s FROM public.app_client_summaries WHERE client_id = p_client;
  SELECT * INTO q FROM public.app_client_summary_queue WHERE client_id = p_client;
  IF in_plan AND q.client_id IS NOT NULL THEN live_wait := app_private.ai_budget_closed('client_summary'); END IF;
  IF p_check THEN latest := app_private.client_summary_latest(p_client); END IF;
  stale := s.client_id IS NULL OR (p_check AND latest IS NOT NULL AND (s.covered_until IS NULL OR latest > s.covered_until));
  IF stale AND p_check AND in_plan THEN PERFORM app_private.client_summary_enqueue(p_client, CASE WHEN s.client_id IS NULL THEN 'opened_no_summary' ELSE 'opened_new_activity' END); END IF;
  RETURN jsonb_build_object('summary', s.summary, 'covered_until', s.covered_until, 'generated_at', s.generated_at, 'mode', s.mode,
    'stale', stale, 'pending', in_plan AND EXISTS (SELECT 1 FROM public.app_client_summary_queue WHERE client_id = p_client),
    'last_error', (SELECT last_error FROM public.app_client_summary_queue WHERE client_id = p_client AND attempts > 0),
    'waiting_for', live_wait,
    'billing_mode', app_private.ai_billing_mode(),
    'not_in_plan', NOT in_plan,
    'can_manage_ai', manage_ai,
    'support', CASE WHEN manage_ai THEN coalesce((SELECT support_contact FROM public.app_ai_billing_settings WHERE id), '{}'::jsonb) ELSE '{}'::jsonb END,
    'ask_admins', CASE WHEN live_wait IS NOT NULL THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('name_ar', u.name_ar, 'name_en', u.name_en) ORDER BY u.name_ar), '[]'::jsonb)
      FROM public.users u WHERE u.is_active AND app_private.user_scope(tws, u.id, 'ai.usage_manage') <> 'none') ELSE '[]'::jsonb END);
END $$;

-- «تحديث» asks for a full rewrite: the same permission.
CREATE OR REPLACE FUNCTION public.app_client_summary_refresh(p_client uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.can('sales', 'client_summary.view') = 'none' THEN RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501'; END IF;
  IF NOT app_private.client_summary_allowed(p_client) THEN RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501'; END IF;
  PERFORM app_private.client_summary_enqueue(p_client, 'refresh', true);
END $$;

REVOKE ALL ON FUNCTION public.app_client_summary(uuid, boolean), public.app_client_summary_refresh(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_client_summary(uuid, boolean), public.app_client_summary_refresh(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

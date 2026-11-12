-- Edition entitlements decide which metered AI features a company may use.
-- Before the editions migration exists, every feature keeps its previous behaviour.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE FUNCTION app_private.ai_feature_module(p_feature text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE p_feature
    WHEN 'whatsapp_assistant' THEN 'ai_agent'
    WHEN 'client_summary' THEN 'ai_summary'
    WHEN 'file_tagging' THEN 'ai_file'
    WHEN 'transcription' THEN 'ai_transcription'
    WHEN 'studio_writer' THEN 'ai_writer'
    WHEN 'image_design' THEN 'ai_designer'
    WHEN 'brochure_design' THEN 'ai_brochures'
    ELSE NULL
  END
$$;

CREATE FUNCTION app_private.ai_feature_in_plan(p_feature text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_module text := app_private.ai_feature_module(p_feature);
  v_in_plan boolean;
BEGIN
  IF v_module IS NULL OR to_regprocedure('app_private.module_on(text)') IS NULL THEN
    RETURN true;
  END IF;
  EXECUTE 'SELECT app_private.module_on($1)' INTO v_in_plan USING v_module;
  RETURN coalesce(v_in_plan, false);
END
$$;

ALTER TABLE public.app_ai_features ADD COLUMN shown boolean NOT NULL DEFAULT true;
INSERT INTO public.app_ai_features(key, label_ar, label_en, sort_order, reserve_usd, hourly_cap, shown) VALUES
  ('transcription', 'تحويل الصوت إلى نص', 'Audio transcription', 45, 0.02, 600, true),
  ('brochure_design', 'تصميم البروشورات', 'Brochure design', 110, 0.15, 200, false)
ON CONFLICT (key) DO NOTHING;
UPDATE public.app_ai_features SET shown = true WHERE key = 'transcription';
UPDATE public.app_ai_features SET shown = false WHERE key = 'brochure_design';

-- The wallet migration is optional on a blank database. Only its mode crosses
-- into AI billing; balances stay behind the wallet's own permissioned reads.
CREATE FUNCTION app_private.ai_billing_mode() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_mode text;
BEGIN
  IF to_regclass('public.app_wallet') IS NULL THEN
    RETURN 'ai_postpaid';
  END IF;
  EXECUTE 'SELECT billing_mode FROM public.app_wallet LIMIT 1' INTO v_mode;
  RETURN v_mode;
END
$$;

CREATE FUNCTION public.app_ai_billing_mode() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT app_private.ai_can_view() THEN RAISE EXCEPTION 'Permission required: AI use' USING ERRCODE = 'WS403'; END IF;
  RETURN app_private.ai_billing_mode();
END
$$;

-- One read-only companion to app_ai_usage, so its wallet-owned shape stays unchanged.
CREATE FUNCTION public.app_ai_features_in_plan() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT app_private.ai_can_view() THEN RAISE EXCEPTION 'Permission required: AI use' USING ERRCODE = 'WS403'; END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'key', f.key,
      'in_plan', app_private.ai_feature_in_plan(f.key),
      'shown', f.shown
    ) ORDER BY f.sort_order, f.key), '[]'::jsonb)
    FROM public.app_ai_features f
  );
END
$$;

-- Keep the established two-argument completion door for ordinary failures. The
-- entitlement skip also records its machine-readable kind, separately from the
-- bilingual explanation shown to a person.
CREATE OR REPLACE FUNCTION public.file_enrichment_fail(p_job_id uuid, p_error text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE v_file uuid;
BEGIN
  UPDATE public.file_enrichment_jobs SET status='failed', finished_at=now(), error=p_error, error_kind=NULL
   WHERE id=p_job_id AND status='running' RETURNING file_id INTO v_file;
  RETURN v_file IS NOT NULL;
END
$$;

ALTER TABLE public.file_enrichment_jobs ADD COLUMN error_kind text;
CREATE FUNCTION public.file_enrichment_fail(p_job_id uuid, p_error text, p_error_kind text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE v_file uuid;
BEGIN
  UPDATE public.file_enrichment_jobs SET status='failed', finished_at=now(), error=p_error, error_kind=p_error_kind
   WHERE id=p_job_id AND status='running' RETURNING file_id INTO v_file;
  RETURN v_file IS NOT NULL;
END
$$;

-- Preserve the saved-summary read and its live budget reporting. An unavailable
-- edition keeps the last summary readable, but cannot add work to the queue.
CREATE OR REPLACE FUNCTION public.app_client_summary(p_client uuid, p_check boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE s public.app_client_summaries; q public.app_client_summary_queue; latest timestamptz; stale boolean; live_wait text;
  tws uuid := app_private.workspace_of_kind('technical');
  in_plan boolean;
  manage_ai boolean;
BEGIN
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

REVOKE ALL ON FUNCTION app_private.ai_feature_module(text), app_private.ai_feature_in_plan(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.ai_feature_in_plan(text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.ai_billing_mode() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.ai_billing_mode() TO postgres, service_role;
REVOKE ALL ON FUNCTION public.app_ai_billing_mode() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_ai_billing_mode() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.app_ai_features_in_plan() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_ai_features_in_plan() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.file_enrichment_fail(uuid, text), public.file_enrichment_fail(uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.file_enrichment_fail(uuid, text), public.file_enrichment_fail(uuid, text, text) TO postgres, service_role;
REVOKE ALL ON FUNCTION public.app_client_summary(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_client_summary(uuid, boolean) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

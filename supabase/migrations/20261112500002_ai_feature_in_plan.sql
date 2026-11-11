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

INSERT INTO public.app_ai_features(key, label_ar, label_en, sort_order, reserve_usd, hourly_cap) VALUES
  ('transcription', 'تحويل الصوت إلى نص', 'Audio transcription', 45, 0.02, 600),
  ('brochure_design', 'تصميم البروشورات', 'Brochure design', 110, 0.15, 200)
ON CONFLICT (key) DO NOTHING;

-- One read-only companion to app_ai_usage, so its wallet-owned shape stays unchanged.
CREATE FUNCTION public.app_ai_features_in_plan() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT app_private.ai_can_view() THEN RAISE EXCEPTION 'Permission required: AI use' USING ERRCODE = 'WS403'; END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'key', f.key,
      'in_plan', app_private.ai_feature_in_plan(f.key)
    ) ORDER BY f.sort_order, f.key), '[]'::jsonb)
    FROM public.app_ai_features f
  );
END
$$;

REVOKE ALL ON FUNCTION app_private.ai_feature_module(text), app_private.ai_feature_in_plan(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.ai_feature_in_plan(text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.app_ai_features_in_plan() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_ai_features_in_plan() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

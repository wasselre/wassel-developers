-- WhatsApp assistant v2 (9 Dec 2026): the simpler settings screen (owner review, Saad).
--   1. Personality: three more tones (energetic, calm, expert), seven in all.
--   2. knows_all_projects: one switch, and the assistant knows every project in the Projects workspace
--      (and so their inventory), including projects added later. Off keeps today's per-project approval.
-- In-place patches (pg_temp.fn_patch), so every earlier fix stays.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    IF position(p_pairs[i] IN substr(def, position(p_pairs[i] IN def) + 1)) > 0 THEN RAISE EXCEPTION '%: text found twice: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- 1. Seven tones (the same keys as src/lib/whatsappAgent/settings.ts ASSISTANT_TONES).
SELECT pg_temp.fn_patch('app_private.wa_agent_options()',
  $p$'tones','["warm","saudi","formal","brief"]'::jsonb$p$,
  $p$'tones','["warm","saudi","formal","brief","energetic","calm","expert"]'::jsonb$p$);

-- 2. The switch is a boolean policy key.
SELECT pg_temp.fn_patch('app_private.wa_agent_settings_check(jsonb)',
  $p$'broker_policy','handover','followups')$p$,
  $p$'broker_policy','handover','followups','knows_all_projects')$p$,
  $p$IF p ? 'followups' THEN$p$,
  $p$IF p ? 'knows_all_projects' AND jsonb_typeof(p->'knows_all_projects') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Invalid project scope' USING ERRCODE='WS422'; END IF;
 IF p ? 'followups' THEN$p$);

-- Every project in the Projects workspace, approved for the assistant; knowledge already saved stays.
CREATE OR REPLACE FUNCTION app_private.wa_agent_enable_all_projects() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
  INSERT INTO public.app_wa_agent_projects(project_id, enabled)
  SELECT r.id, true FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE m.name = 'all_projects'
  ON CONFLICT (project_id) DO UPDATE SET enabled = true, version = public.app_wa_agent_projects.version + 1
    WHERE NOT public.app_wa_agent_projects.enabled
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_enable_all_projects() FROM PUBLIC, anon, authenticated;

SELECT pg_temp.fn_patch('app_private.wa_agent_save(jsonb,jsonb,integer)',
  $p$ SELECT count(*) INTO after_count FROM public.app_wa_agent_projects WHERE enabled;$p$,
  $p$ IF coalesce((merged->>'knows_all_projects')::boolean, false) THEN PERFORM app_private.wa_agent_enable_all_projects(); END IF;
 SELECT count(*) INTO after_count FROM public.app_wa_agent_projects WHERE enabled;$p$);

-- A project added later is known at once while the switch is on.
CREATE OR REPLACE FUNCTION app_private.wa_agent_new_project() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
BEGIN
  IF NEW.model_id = (SELECT id FROM public.models WHERE name = 'all_projects')
     AND coalesce((SELECT (config->>'knows_all_projects')::boolean FROM public.app_wa_agent_policy WHERE id), false) THEN
    INSERT INTO public.app_wa_agent_projects(project_id, enabled) VALUES (NEW.id, true) ON CONFLICT (project_id) DO NOTHING;
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'assistant project approval skipped: %', SQLERRM;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_agent_new_project() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS records_wa_agent_new_project ON public.records;
CREATE TRIGGER records_wa_agent_new_project AFTER INSERT ON public.records FOR EACH ROW EXECUTE FUNCTION app_private.wa_agent_new_project();

COMMIT;

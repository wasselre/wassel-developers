-- Projects & Inventory V1 (owner-approved plan, 16 November 2026): the project reader, its
-- per-project rules (unit codes, bathrooms, tax), a buildings list per project, and two unit
-- fields the reader fills (the price including tax, and bathrooms by kind).
--
-- The reader saves units through the app's own record_save path, so this file adds no write
-- path to units. It records each confirm as a run, so the person can undo it.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- permissions
DO $perm$
BEGIN
  IF to_regclass('public.app_permission_catalog') IS NULL THEN RETURN; END IF;
  INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
    ('inventory.reader', 'inventory', false, false, 'Read files into units (price lists, plans, brochures)', 'قراءة الملفات إلى وحدات (قوائم الأسعار والمخططات والبروشورات)', 64),
    ('inventory.reader_settings', 'inventory', false, false, 'Reader settings: AI reading, unit codes, bathrooms, tax', 'إعدادات القراءة: القراءة بالذكاء الاصطناعي والأكواد ودورات المياه والضريبة', 65)
  ON CONFLICT (key) DO NOTHING;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = to_regclass('public.app_permission_catalog') AND attname = 'module' AND attnum > 0 AND NOT attisdropped) THEN
    EXECUTE $m$UPDATE public.app_permission_catalog SET module = 'inventory' WHERE key IN ('inventory.reader', 'inventory.reader_settings') AND module IS DISTINCT FROM 'inventory'$m$;
  END IF;
  IF to_regclass('public.app_workspace_role_permissions') IS NULL THEN RETURN; END IF;
  -- Whoever edits projects may read files into them; whoever runs bulk updates sets the reader's rules.
  WITH follows(held, added) AS (VALUES ('projects.edit', 'inventory.reader'), ('inventory.import', 'inventory.reader_settings'))
  INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
  SELECT DISTINCT p.role_id, f.added, 'all'
    FROM public.app_workspace_role_permissions p
    JOIN follows f ON f.held = p.permission_key
  ON CONFLICT DO NOTHING;
END $perm$;

-- Reading documents belongs to the "AI file reading" module (editions): a plan without it refuses the call.
CREATE OR REPLACE FUNCTION app_private.ai_feature_module(p_feature text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE p_feature
    WHEN 'whatsapp_assistant' THEN 'ai_agent'
    WHEN 'client_summary' THEN 'ai_summary'
    WHEN 'file_tagging' THEN 'ai_file'
    WHEN 'document_reader' THEN 'ai_file'
    WHEN 'transcription' THEN 'ai_transcription'
    WHEN 'studio_writer' THEN 'ai_writer'
    WHEN 'image_design' THEN 'ai_designer'
    WHEN 'brochure_design' THEN 'ai_brochures'
    ELSE NULL
  END
$$;

-- ---------------------------------------------------------------- the company's switch
CREATE TABLE public.app_reader_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  is_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO public.app_reader_settings(id) VALUES (true) ON CONFLICT DO NOTHING;
ALTER TABLE public.app_reader_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_reader_settings FROM PUBLIC, anon, authenticated;

/** True only while the company has the reader on and the caller may use it. */
CREATE FUNCTION public.app_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT coalesce((SELECT is_enabled FROM public.app_reader_settings WHERE id), false)
     AND app_private.has('inventory', 'inventory.reader')
$$;

CREATE FUNCTION public.app_reader_settings_save(p_enabled boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT app_private.has('inventory', 'inventory.reader_settings') THEN
    RAISE EXCEPTION 'permission_required: inventory.reader_settings' USING ERRCODE = 'WS403';
  END IF;
  INSERT INTO public.app_reader_settings(id, is_enabled, updated_at, updated_by)
  VALUES (true, coalesce(p_enabled, false), now(), app_private.app_user_id())
  ON CONFLICT (id) DO UPDATE SET is_enabled = EXCLUDED.is_enabled, updated_at = now(), updated_by = EXCLUDED.updated_by;
  RETURN coalesce(p_enabled, false);
END
$$;

CREATE FUNCTION public.app_reader_settings_get() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN app_private.has('inventory', 'inventory.reader') OR app_private.has('inventory', 'inventory.reader_settings')
    THEN jsonb_build_object('is_enabled', coalesce((SELECT is_enabled FROM public.app_reader_settings WHERE id), false),
      'can_use', app_private.has('inventory', 'inventory.reader'), 'can_manage', app_private.has('inventory', 'inventory.reader_settings'))
    ELSE NULL END
$$;

-- ---------------------------------------------------------------- per-project rules
CREATE TABLE public.app_project_reader_rules (
  project_id uuid PRIMARY KEY REFERENCES public.records(id) ON DELETE CASCADE,
  rules jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(rules) = 'object' AND octet_length(rules::text) < 4000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
ALTER TABLE public.app_project_reader_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_project_reader_rules FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.app_project_reader_rules_get(p_project uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN app_private.has('inventory', 'projects.view')
    THEN coalesce((SELECT rules FROM public.app_project_reader_rules WHERE project_id = p_project), '{}'::jsonb) END
$$;

CREATE FUNCTION public.app_project_reader_rules_save(p_project uuid, p_rules jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE v_rules jsonb := '{}'::jsonb; v_key text;
BEGIN
  IF NOT app_private.has('inventory', 'inventory.reader_settings') THEN
    RAISE EXCEPTION 'permission_required: inventory.reader_settings' USING ERRCODE = 'WS403';
  END IF;
  IF jsonb_typeof(p_rules) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'rules must be an object' USING ERRCODE = '22023'; END IF;
  -- Only known settings are kept, each checked; anything else is dropped.
  FOREACH v_key IN ARRAY ARRAY['codeMatch', 'codePattern', 'numberingTemplate', 'numberingReset', 'numberingStart', 'bathroomKinds', 'taxRate'] LOOP
    IF p_rules ? v_key THEN v_rules := v_rules || jsonb_build_object(v_key, p_rules->v_key); END IF;
  END LOOP;
  IF v_rules ? 'codeMatch' AND (v_rules->>'codeMatch') NOT IN ('exact', 'ignore_letters_zeros', 'last_number', 'pattern') THEN RAISE EXCEPTION 'unknown code rule' USING ERRCODE = '22023'; END IF;
  IF v_rules ? 'numberingReset' AND (v_rules->>'numberingReset') NOT IN ('project', 'building', 'floor') THEN RAISE EXCEPTION 'unknown numbering reset' USING ERRCODE = '22023'; END IF;
  IF v_rules ? 'taxRate' AND (jsonb_typeof(v_rules->'taxRate') <> 'number' OR (v_rules->>'taxRate')::numeric NOT BETWEEN 0 AND 50) THEN RAISE EXCEPTION 'tax rate must be 0 to 50' USING ERRCODE = '22023'; END IF;
  IF v_rules ? 'numberingStart' AND (jsonb_typeof(v_rules->'numberingStart') <> 'number' OR (v_rules->>'numberingStart')::numeric NOT BETWEEN 0 AND 100000) THEN RAISE EXCEPTION 'numbering start must be 0 to 100000' USING ERRCODE = '22023'; END IF;
  IF v_rules ? 'bathroomKinds' AND (jsonb_typeof(v_rules->'bathroomKinds') <> 'array'
    OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_rules->'bathroomKinds') k WHERE k NOT IN ('full', 'guest', 'maid'))) THEN RAISE EXCEPTION 'unknown bathroom kind' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.app_project_reader_rules(project_id, rules, updated_at, updated_by)
  VALUES (p_project, v_rules, now(), app_private.app_user_id())
  ON CONFLICT (project_id) DO UPDATE SET rules = EXCLUDED.rules, updated_at = now(), updated_by = EXCLUDED.updated_by;
  RETURN v_rules;
END
$$;

-- ---------------------------------------------------------------- buildings per project
CREATE TABLE public.app_project_buildings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  phase text CHECK (phase IS NULL OR length(phase) <= 60),
  floors integer CHECK (floors IS NULL OR floors BETWEEN 0 AND 200),
  handover_date date,
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX app_project_buildings_name ON public.app_project_buildings (project_id, lower(btrim(name)));
ALTER TABLE public.app_project_buildings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_project_buildings FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.app_project_buildings_list(p_project uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN app_private.has('inventory', 'projects.view') THEN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'phase', b.phase, 'floors', b.floors, 'handover_date', b.handover_date, 'sort', b.sort) ORDER BY b.sort, b.name)
      FROM public.app_project_buildings b WHERE b.project_id = p_project), '[]'::jsonb) END
$$;

CREATE FUNCTION public.app_project_building_save(p_project uuid, p_id uuid, p_name text, p_phase text, p_floors integer, p_handover date) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT app_private.has('inventory', 'projects.edit') THEN
    RAISE EXCEPTION 'permission_required: projects.edit' USING ERRCODE = 'WS403';
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.app_project_buildings(project_id, name, phase, floors, handover_date, sort)
    VALUES (p_project, btrim(p_name), nullif(btrim(p_phase), ''), p_floors, p_handover,
      coalesce((SELECT max(sort) + 1 FROM public.app_project_buildings WHERE project_id = p_project), 0))
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.app_project_buildings SET name = btrim(p_name), phase = nullif(btrim(p_phase), ''), floors = p_floors, handover_date = p_handover, updated_at = now()
     WHERE id = p_id AND project_id = p_project RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'building_not_found' USING ERRCODE = 'P0002'; END IF;
  END IF;
  RETURN v_id;
END
$$;

CREATE FUNCTION public.app_project_building_delete(p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT app_private.has('inventory', 'projects.edit') THEN
    RAISE EXCEPTION 'permission_required: projects.edit' USING ERRCODE = 'WS403';
  END IF;
  -- Units keep their building text; only the list entry goes.
  DELETE FROM public.app_project_buildings WHERE id = p_id;
  RETURN FOUND;
END
$$;

-- Existing building texts become the first list, per project. Nothing on the units changes.
DO $backfill$
BEGIN
  IF to_regclass('public.models') IS NULL OR (SELECT count(*) FROM public.models WHERE name = 'units') <> 1 THEN RETURN; END IF;
  INSERT INTO public.app_project_buildings(project_id, name, sort)
  SELECT DISTINCT ON (p.id, lower(btrim(u.data->>'building_number'))) p.id, btrim(u.data->>'building_number'), 0
    FROM public.records u
    JOIN public.models m ON m.id = u.model_id AND m.name = 'units'
    JOIN public.records p ON p.id::text = u.data->>'project_id'
   WHERE length(btrim(coalesce(u.data->>'building_number', ''))) BETWEEN 1 AND 60
  ON CONFLICT DO NOTHING;
END $backfill$;

-- ---------------------------------------------------------------- reading drafts and runs
-- A person's reading in progress for one project: the files read so far and the review table,
-- so a long file's work survives leaving the page. One per person and project.
CREATE TABLE public.app_reader_drafts (
  project_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  files jsonb NOT NULL DEFAULT '[]'::jsonb,
  rows jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, user_id),
  CHECK (octet_length(rows::text) < 8000000)
);
ALTER TABLE public.app_reader_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_reader_drafts FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.app_reader_draft_get(p_project uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN app_private.has('inventory', 'inventory.reader') THEN (
    SELECT jsonb_build_object('files', d.files, 'rows', d.rows, 'updated_at', d.updated_at)
      FROM public.app_reader_drafts d WHERE d.project_id = p_project AND d.user_id = app_private.app_user_id()) END
$$;

CREATE FUNCTION public.app_reader_draft_save(p_project uuid, p_files jsonb, p_rows jsonb) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE v_user uuid := app_private.app_user_id(); v_at timestamptz := now();
BEGIN
  IF NOT app_private.has('inventory', 'inventory.reader') THEN
    RAISE EXCEPTION 'permission_required: inventory.reader' USING ERRCODE = 'WS403';
  END IF;
  IF v_user IS NULL THEN RAISE EXCEPTION 'not signed in' USING ERRCODE = 'WS401'; END IF;
  INSERT INTO public.app_reader_drafts(project_id, user_id, files, rows, updated_at)
  VALUES (p_project, v_user, coalesce(p_files, '[]'::jsonb), coalesce(p_rows, '[]'::jsonb), v_at)
  ON CONFLICT (project_id, user_id) DO UPDATE SET files = EXCLUDED.files, rows = EXCLUDED.rows, updated_at = v_at;
  RETURN v_at;
END
$$;

CREATE FUNCTION public.app_reader_draft_discard(p_project uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT app_private.has('inventory', 'inventory.reader') THEN
    RAISE EXCEPTION 'permission_required: inventory.reader' USING ERRCODE = 'WS403';
  END IF;
  DELETE FROM public.app_reader_drafts WHERE project_id = p_project AND user_id = app_private.app_user_id();
  RETURN FOUND;
END
$$;

-- One confirmed reading: which units it added and which it changed, with their values before,
-- so the person can undo it while nobody has changed those units since.
CREATE TABLE public.app_reader_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  files jsonb NOT NULL DEFAULT '[]'::jsonb,
  changes jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(changes) = 'array'),
  undone_at timestamptz,
  undone_by uuid
);
CREATE INDEX app_reader_runs_project ON public.app_reader_runs (project_id, created_at DESC);
ALTER TABLE public.app_reader_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_reader_runs FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.app_reader_run_record(p_project uuid, p_files jsonb, p_changes jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT app_private.has('inventory', 'inventory.reader') THEN
    RAISE EXCEPTION 'permission_required: inventory.reader' USING ERRCODE = 'WS403';
  END IF;
  IF jsonb_typeof(p_changes) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'changes must be a list' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.app_reader_runs(project_id, created_by, files, changes)
  VALUES (p_project, app_private.app_user_id(), coalesce(p_files, '[]'::jsonb), p_changes) RETURNING id INTO v_id;
  RETURN v_id;
END
$$;

CREATE FUNCTION public.app_reader_runs_list(p_project uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN app_private.has('inventory', 'inventory.reader') THEN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', r.id, 'created_at', r.created_at, 'created_by', r.created_by, 'files', r.files, 'changes', r.changes,
        'undone_at', r.undone_at) ORDER BY r.created_at DESC)
      FROM (SELECT * FROM public.app_reader_runs WHERE project_id = p_project ORDER BY created_at DESC LIMIT 20) r), '[]'::jsonb) END
$$;

CREATE FUNCTION public.app_reader_run_mark_undone(p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT app_private.has('inventory', 'inventory.reader') THEN
    RAISE EXCEPTION 'permission_required: inventory.reader' USING ERRCODE = 'WS403';
  END IF;
  UPDATE public.app_reader_runs SET undone_at = now(), undone_by = app_private.app_user_id() WHERE id = p_id AND undone_at IS NULL;
  RETURN FOUND;
END
$$;

REVOKE ALL ON FUNCTION public.app_reader_enabled(), public.app_reader_settings_save(boolean), public.app_reader_settings_get(),
  public.app_project_reader_rules_get(uuid), public.app_project_reader_rules_save(uuid, jsonb),
  public.app_project_buildings_list(uuid), public.app_project_building_save(uuid, uuid, text, text, integer, date), public.app_project_building_delete(uuid),
  public.app_reader_draft_get(uuid), public.app_reader_draft_save(uuid, jsonb, jsonb), public.app_reader_draft_discard(uuid),
  public.app_reader_run_record(uuid, jsonb, jsonb), public.app_reader_runs_list(uuid), public.app_reader_run_mark_undone(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_reader_enabled(), public.app_reader_settings_save(boolean), public.app_reader_settings_get(),
  public.app_project_reader_rules_get(uuid), public.app_project_reader_rules_save(uuid, jsonb),
  public.app_project_buildings_list(uuid), public.app_project_building_save(uuid, uuid, text, text, integer, date), public.app_project_building_delete(uuid),
  public.app_reader_draft_get(uuid), public.app_reader_draft_save(uuid, jsonb, jsonb), public.app_reader_draft_discard(uuid),
  public.app_reader_run_record(uuid, jsonb, jsonb), public.app_reader_runs_list(uuid), public.app_reader_run_mark_undone(uuid) TO authenticated;

-- ---------------------------------------------------------------- payment plans set once on the project
-- The plans a project offers, as %-splits with an optional name and schedule. A unit with no plans of its
-- own offers these, priced by its own total price; a unit's own plans still win (owner plan, P1).
CREATE TABLE public.app_project_payment_plans (
  project_id uuid PRIMARY KEY REFERENCES public.records(id) ON DELETE CASCADE,
  plans jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(plans) = 'array' AND jsonb_array_length(plans) <= 20),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
ALTER TABLE public.app_project_payment_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_project_payment_plans FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.app_project_payment_plans_get(p_project uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN app_private.has('inventory', 'projects.view')
    THEN coalesce((SELECT plans FROM public.app_project_payment_plans WHERE project_id = p_project), '[]'::jsonb) END
$$;

CREATE FUNCTION public.app_project_payment_plans_save(p_project uuid, p_plans jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE v_plan jsonb; v_out jsonb := '[]'::jsonb; v_sum numeric;
BEGIN
  IF NOT app_private.has('inventory', 'projects.edit') THEN
    RAISE EXCEPTION 'permission_required: projects.edit' USING ERRCODE = 'WS403';
  END IF;
  IF jsonb_typeof(p_plans) IS DISTINCT FROM 'array' OR jsonb_array_length(p_plans) > 20 THEN
    RAISE EXCEPTION 'plans must be a list of at most 20' USING ERRCODE = '22023';
  END IF;
  FOR v_plan IN SELECT value FROM jsonb_array_elements(p_plans) LOOP
    IF jsonb_typeof(v_plan) <> 'object' THEN RAISE EXCEPTION 'each plan must be an object' USING ERRCODE = '22023'; END IF;
    v_out := v_out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'plan', nullif(left(btrim(coalesce(v_plan->>'plan', '')), 60), ''),
        'down', coalesce((v_plan->>'down')::numeric, 0),
        'before_handover', coalesce((v_plan->>'before_handover')::numeric, 0),
        'on_handover', coalesce((v_plan->>'on_handover')::numeric, 0),
        'after_handover', coalesce((v_plan->>'after_handover')::numeric, 0),
        'schedule', nullif(left(btrim(coalesce(v_plan->>'schedule', '')), 1000), ''))));
    v_sum := coalesce((v_plan->>'down')::numeric, 0) + coalesce((v_plan->>'before_handover')::numeric, 0)
      + coalesce((v_plan->>'on_handover')::numeric, 0) + coalesce((v_plan->>'after_handover')::numeric, 0);
    IF v_sum <> 100 THEN RAISE EXCEPTION 'plan shares must add up to 100' USING ERRCODE = '22023'; END IF;
  END LOOP;
  INSERT INTO public.app_project_payment_plans(project_id, plans, updated_at, updated_by)
  VALUES (p_project, v_out, now(), app_private.app_user_id())
  ON CONFLICT (project_id) DO UPDATE SET plans = EXCLUDED.plans, updated_at = now(), updated_by = EXCLUDED.updated_by;
  RETURN v_out;
END
$$;
REVOKE ALL ON FUNCTION public.app_project_payment_plans_get(uuid), public.app_project_payment_plans_save(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_project_payment_plans_get(uuid), public.app_project_payment_plans_save(uuid, jsonb) TO authenticated;

-- ---------------------------------------------------------------- floor plans per unit type
-- One plan file for every unit of a model (owner plan, P1): a file already among the project's managed
-- files is chosen for a model; a unit of that model with no plan of its own shows it.
CREATE TABLE public.app_project_type_plans (
  project_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  unit_model text NOT NULL CHECK (length(btrim(unit_model)) BETWEEN 1 AND 80),
  file_id uuid NOT NULL REFERENCES public.files(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  PRIMARY KEY (project_id, unit_model)
);
ALTER TABLE public.app_project_type_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_project_type_plans FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.app_project_type_plans_list(p_project uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN app_private.has('inventory', 'projects.view') THEN coalesce((
    SELECT jsonb_agg(jsonb_build_object('unit_model', t.unit_model, 'file_id', t.file_id) ORDER BY t.unit_model)
      FROM public.app_project_type_plans t WHERE t.project_id = p_project), '[]'::jsonb) END
$$;

CREATE FUNCTION public.app_project_type_plan_set(p_project uuid, p_model text, p_file uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT app_private.has('inventory', 'project_files.manage') THEN
    RAISE EXCEPTION 'permission_required: project_files.manage' USING ERRCODE = 'WS403';
  END IF;
  IF p_file IS NULL THEN
    DELETE FROM public.app_project_type_plans WHERE project_id = p_project AND unit_model = btrim(p_model);
    RETURN FOUND;
  END IF;
  -- Only a file already among the project's managed files: the plan never widens who can see a file.
  IF to_regclass('public.file_links') IS NULL OR NOT EXISTS (SELECT 1 FROM public.file_links l WHERE l.file_id = p_file AND l.record_id = p_project) THEN
    RAISE EXCEPTION 'the file is not one of the project''s files' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.app_project_type_plans(project_id, unit_model, file_id, updated_at, updated_by)
  VALUES (p_project, btrim(p_model), p_file, now(), app_private.app_user_id())
  ON CONFLICT (project_id, unit_model) DO UPDATE SET file_id = EXCLUDED.file_id, updated_at = now(), updated_by = EXCLUDED.updated_by;
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION public.app_project_type_plans_list(uuid), public.app_project_type_plan_set(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_project_type_plans_list(uuid), public.app_project_type_plan_set(uuid, text, uuid) TO authenticated;

-- ---------------------------------------------------------------- unit fields the reader fills
-- total_price stays the list price before tax; price_with_tax beside it (owner: "Both"). Bathrooms by
-- kind, so each project chooses which kinds its bathroom number counts.
DO $unit_fields$
DECLARE
  v_id uuid; v_schema jsonb; v_sections jsonb; v_section jsonb; v_fields jsonb; v_index integer; v_add jsonb;
  v_want jsonb := '[
    {"section": "11111111-0000-4000-8000-000000000002", "name": "price_with_tax", "type": "currency", "label_ar": "السعر شامل الضريبة", "label_en": "Price including tax"},
    {"section": "11111111-0000-4000-8000-000000000003", "name": "full_bathrooms", "type": "number", "label_ar": "دورات مياه كاملة", "label_en": "Full bathrooms"},
    {"section": "11111111-0000-4000-8000-000000000003", "name": "guest_toilets", "type": "number", "label_ar": "دورات مياه الضيوف", "label_en": "Guest toilets"},
    {"section": "11111111-0000-4000-8000-000000000003", "name": "maid_bathrooms", "type": "number", "label_ar": "دورة مياه الخادمة", "label_en": "Maid''s bathroom"}
  ]'::jsonb;
BEGIN
  IF to_regclass('public.models') IS NULL OR (SELECT count(*) FROM public.models WHERE name = 'units') <> 1 THEN RETURN; END IF;
  SELECT id, schema INTO v_id, v_schema FROM public.models WHERE name = 'units' FOR UPDATE;
  v_sections := v_schema->'sections';
  IF jsonb_typeof(v_sections) IS DISTINCT FROM 'array' THEN RETURN; END IF;
  FOR v_add IN SELECT value FROM jsonb_array_elements(v_want) LOOP
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_sections) s, jsonb_array_elements(s->'fields') f WHERE f->>'name' = v_add->>'name') THEN CONTINUE; END IF;
    SELECT (s.ordinality - 1)::int, s.value INTO v_index, v_section
      FROM jsonb_array_elements(v_sections) WITH ORDINALITY s WHERE s.value->>'id' = v_add->>'section';
    IF v_section IS NULL THEN SELECT 0, v_sections->0 INTO v_index, v_section; END IF;
    v_fields := coalesce(v_section->'fields', '[]'::jsonb);
    v_fields := v_fields || jsonb_build_array(jsonb_build_object(
      'id', gen_random_uuid()::text, 'name', v_add->>'name', 'type', v_add->>'type', 'width', 'half', 'required', false,
      'show_in_table', false, 'order', jsonb_array_length(v_fields), 'section_id', v_section->>'id',
      'label_ar', v_add->>'label_ar', 'label_en', v_add->>'label_en'));
    v_sections := jsonb_set(v_sections, ARRAY[v_index::text], jsonb_set(v_section, '{fields}', v_fields));
  END LOOP;
  IF v_sections IS DISTINCT FROM v_schema->'sections' THEN
    UPDATE public.models SET schema = jsonb_set(v_schema, '{sections}', v_sections), updated_at = now() WHERE id = v_id;
  END IF;
END $unit_fields$;

COMMIT;

-- Marketing on the workspace access model (phase 2).
-- * alkhoyool_marketing checks workspace permissions per action instead of
--   "administrator only", and runs as definer so members need no table writes.
-- * New content takes its steps from the Marketing workspace's workflow
--   (alk_workflows): deadlines run backward from the posting date on the Riyadh
--   work week, and each step is assigned per its rule (automatic by free
--   capacity, a specific person, or an open pool). Content in progress keeps
--   the step snapshot it was created with.
-- * Members read what they are allowed to see: content per content.view
--   (own / team / all), plus anything they hold a task on.
BEGIN;

-- ---------------------------------------------------------------- schema
ALTER TABLE public.workflow_role_tasks DROP CONSTRAINT IF EXISTS workflow_role_tasks_role_check;
ALTER TABLE public.workflow_role_tasks ADD CONSTRAINT workflow_role_tasks_role_check CHECK (role_key ~ '^[a-z0-9_]{1,80}$');
ALTER TABLE public.workflow_role_tasks
  ADD COLUMN IF NOT EXISTS workspace_role_id uuid REFERENCES public.alk_workspace_roles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS task_type_id uuid REFERENCES public.alk_task_types(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assignment text CHECK (assignment IS NULL OR assignment IN ('automatic','specific','pool'));
CREATE INDEX IF NOT EXISTS workflow_role_tasks_assignee_due ON public.workflow_role_tasks(assignee_user_id, step_key, due_at);
CREATE INDEX IF NOT EXISTS workflow_role_tasks_subject ON public.workflow_role_tasks(subject_table, subject_id);

-- Decision 1: one workspace per kind, but business rows carry workspace_id.
ALTER TABLE public.mos_content ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES public.alk_workspaces(id) ON DELETE RESTRICT;
ALTER TABLE public.mos_campaigns ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES public.alk_workspaces(id) ON DELETE RESTRICT;
UPDATE public.mos_content SET workspace_id = (SELECT id FROM public.alk_workspaces WHERE kind = 'marketing') WHERE workspace_id IS NULL;
UPDATE public.mos_campaigns SET workspace_id = (SELECT id FROM public.alk_workspaces WHERE kind = 'marketing') WHERE workspace_id IS NULL;

-- Legacy task role keys map onto the Marketing template roles.
CREATE FUNCTION alkhoyool_private.mk_role_for_key(p_key text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT r.id FROM public.alk_workspace_roles r
  WHERE r.workspace_id = alkhoyool_private.workspace_of_kind('marketing')
    AND r.key = CASE p_key WHEN 'marketing_manager' THEN 'manager' WHEN 'writer' THEN 'content_writer' WHEN 'montage' THEN 'designer' WHEN 'ceo' THEN 'manager' WHEN 'ops_supervisor' THEN 'manager' ELSE p_key END
  LIMIT 1 $$;
UPDATE public.workflow_role_tasks SET workspace_role_id = alkhoyool_private.mk_role_for_key(role_key)
 WHERE workspace_role_id IS NULL AND subject_table IN ('mos_content','mos_content_rows');

-- ---------------------------------------------------------------- calendar
CREATE FUNCTION alkhoyool_private.mk_working_day(p_day date) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT extract(dow FROM p_day) NOT IN (5, 6) AND NOT EXISTS (SELECT 1 FROM public.mos_holidays h WHERE h.day = p_day) $$;

-- Move a timestamp by a duration on the Riyadh work week (Fri/Sat and
-- holidays skipped for day units). p_dir is +1 (forward) or -1 (backward).
CREATE FUNCTION alkhoyool_private.mk_shift(p_at timestamptz, p_value numeric, p_unit text, p_dir int) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE local timestamp := p_at AT TIME ZONE 'Asia/Riyadh'; whole int; i int;
BEGIN
  IF p_value IS NULL OR p_value <= 0 THEN RETURN p_at; END IF;
  IF p_unit = 'hours' THEN RETURN p_at + make_interval(secs => p_dir * p_value * 3600); END IF;
  whole := floor(p_value)::int;
  FOR i IN 1..whole LOOP
    local := local + make_interval(days => p_dir);
    WHILE NOT alkhoyool_private.mk_working_day(local::date) LOOP local := local + make_interval(days => p_dir); END LOOP;
  END LOOP;
  local := local + make_interval(secs => p_dir * (p_value - whole) * 86400);
  RETURN local AT TIME ZONE 'Asia/Riyadh';
END $$;

-- ---------------------------------------------------------------- workflow snapshot
-- Enabled steps of the workflow that applies to a content type, in the shape
-- the content engine consumes. Requirements stay with the built-in step keys:
-- writing needs the writing fields, design needs the final file, and the last
-- approval needs a confirmed caption and final files.
CREATE FUNCTION alkhoyool_private.mk_steps(p_content_type_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('marketing'); wf uuid; out jsonb := '[]'::jsonb; s record; n int; i int := 0; video boolean := p_content_type_key = 'video';
BEGIN
  SELECT id INTO wf FROM public.alk_workflows WHERE workspace_id = ws AND p_content_type_key = ANY(applies_to) ORDER BY is_default DESC, updated_at DESC LIMIT 1;
  IF wf IS NULL THEN SELECT id INTO wf FROM public.alk_workflows WHERE workspace_id = ws AND is_default LIMIT 1; END IF;
  IF wf IS NULL THEN RETURN NULL; END IF;
  SELECT count(*) INTO n FROM public.alk_workflow_steps WHERE workflow_id = wf AND enabled;
  FOR s IN
    SELECT st.*, tt.key AS tt_key, tt.kind, tt.name_en, tt.name_ar, tt.duration_value AS tt_value, tt.duration_unit AS tt_unit,
      coalesce(st.responsible_role_id, (SELECT ttr.role_id FROM public.alk_task_type_roles ttr JOIN public.alk_workspace_roles r ON r.id = ttr.role_id WHERE ttr.task_type_id = tt.id ORDER BY r.created_at LIMIT 1)) AS role_id,
      (SELECT t2.key FROM public.alk_workflow_steps s2 JOIN public.alk_task_types t2 ON t2.id = s2.task_type_id WHERE s2.workflow_id = wf AND s2.position = st.return_to_position AND s2.enabled) AS return_key
    FROM public.alk_workflow_steps st JOIN public.alk_task_types tt ON tt.id = st.task_type_id
    WHERE st.workflow_id = wf AND st.enabled ORDER BY st.position
  LOOP
    i := i + 1;
    out := out || jsonb_build_array(jsonb_build_object(
      'key', s.tt_key, 'label_en', s.name_en, 'label_ar', s.name_ar,
      'task_type_id', s.task_type_id, 'kind', s.kind, 'is_approval', s.kind = 'approval', 'creates_revision', s.kind = 'work',
      'role_id', s.role_id, 'role_key', coalesce((SELECT r.key FROM public.alk_workspace_roles r WHERE r.id = s.role_id), 'role'),
      'assignment', s.assignment, 'specific_user_id', s.specific_user_id,
      'duration_value', coalesce(s.duration_value, s.tt_value), 'duration_unit', coalesce(s.duration_unit, s.tt_unit),
      'return_to_key', s.return_key,
      'required_fields', CASE WHEN s.tt_key = 'writing' THEN CASE WHEN video THEN '["idea","hook","script","caption"]'::jsonb ELSE '["headlines","caption","design_brief"]'::jsonb END
                              WHEN i = n AND s.kind = 'approval' THEN '["caption"]'::jsonb ELSE '[]'::jsonb END,
      'required_files', CASE WHEN s.tt_key = 'design' OR (i = n AND s.kind = 'approval') THEN '["final"]'::jsonb ELSE '[]'::jsonb END,
      'auto_meta_ad', i = n));
  END LOOP;
  RETURN CASE WHEN jsonb_array_length(out) = 0 THEN NULL ELSE out END;
END $$;

-- Deadlines for every step: backward from the posting date when there is
-- one (the last step is due at posting time), otherwise forward from now.
CREATE FUNCTION alkhoyool_private.mk_plan(p_steps jsonb, p_publish timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE n int := jsonb_array_length(p_steps); i int; cur timestamptz; st jsonb; nxt timestamptz;
BEGIN
  IF p_publish IS NOT NULL THEN
    cur := p_publish;
    FOR i IN REVERSE n - 1..0 LOOP
      st := p_steps->i;
      nxt := alkhoyool_private.mk_shift(cur, (st->>'duration_value')::numeric, st->>'duration_unit', -1);
      p_steps := jsonb_set(p_steps, ARRAY[i::text], st || jsonb_build_object('due_at', cur, 'start_at', nxt));
      cur := nxt;
    END LOOP;
  ELSE
    cur := now();
    FOR i IN 0..n - 1 LOOP
      st := p_steps->i;
      nxt := alkhoyool_private.mk_shift(cur, (st->>'duration_value')::numeric, st->>'duration_unit', 1);
      p_steps := jsonb_set(p_steps, ARRAY[i::text], st || jsonb_build_object('due_at', nxt, 'start_at', cur));
      cur := nxt;
    END LOOP;
  END IF;
  RETURN p_steps;
END $$;

-- ---------------------------------------------------------------- capacity & assignment
-- Daily limit for a person and task type: personal override for the type,
-- personal override for any type, best role default for the type, best role
-- default for any type. NULL means no limit.
CREATE FUNCTION alkhoyool_private.mk_capacity(p_user uuid, p_task_type uuid) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH ws AS (SELECT alkhoyool_private.workspace_of_kind('marketing') AS id),
  roles AS (SELECT mr.role_id FROM public.alk_workspace_members m JOIN public.alk_workspace_member_roles mr ON mr.member_id = m.id, ws WHERE m.workspace_id = ws.id AND m.user_id = p_user AND m.status = 'active')
  SELECT coalesce(
    (SELECT c.per_day FROM public.alk_capacity c, ws WHERE c.workspace_id = ws.id AND c.user_id = p_user AND c.task_type_id = p_task_type),
    (SELECT c.per_day FROM public.alk_capacity c, ws WHERE c.workspace_id = ws.id AND c.user_id = p_user AND c.task_type_id IS NULL),
    (SELECT max(c.per_day) FROM public.alk_capacity c, ws WHERE c.workspace_id = ws.id AND c.role_id IN (SELECT role_id FROM roles) AND c.task_type_id = p_task_type),
    (SELECT max(c.per_day) FROM public.alk_capacity c, ws WHERE c.workspace_id = ws.id AND c.role_id IN (SELECT role_id FROM roles) AND c.task_type_id IS NULL))
$$;

CREATE FUNCTION alkhoyool_private.mk_load(p_user uuid, p_step_key text, p_day date) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT count(*)::int FROM public.workflow_role_tasks t
  WHERE t.assignee_user_id = p_user AND t.step_key = p_step_key AND t.status <> 'skipped'
    AND (t.due_at AT TIME ZONE 'Asia/Riyadh')::date = p_day $$;

-- Member of the role with the most free capacity on the task's day; people
-- under their limit first, then the lowest load ratio, then a stable order.
CREATE FUNCTION alkhoyool_private.mk_pick(p_role uuid, p_task_type uuid, p_step_key text, p_due timestamptz) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH c AS (
    SELECT m.user_id,
      alkhoyool_private.mk_load(m.user_id, p_step_key, (coalesce(p_due, now()) AT TIME ZONE 'Asia/Riyadh')::date) AS load,
      alkhoyool_private.mk_capacity(m.user_id, p_task_type) AS cap
    FROM public.alk_workspace_members m
    JOIN public.alk_workspace_member_roles mr ON mr.member_id = m.id AND mr.role_id = p_role
    JOIN public.users u ON u.id = m.user_id AND u.is_active
    WHERE m.workspace_id = alkhoyool_private.workspace_of_kind('marketing') AND m.status = 'active')
  SELECT user_id FROM c
  ORDER BY (cap IS NULL OR load < cap) DESC,
    CASE WHEN cap IS NULL OR cap = 0 THEN load::numeric ELSE load::numeric / cap END, load, user_id
  LIMIT 1
$$;

CREATE FUNCTION alkhoyool_private.mk_assignee(p_step jsonb, p_due timestamptz, p_overrides jsonb) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE o text := coalesce(nullif(p_overrides->>(p_step->>'key'), ''), nullif(p_overrides->>(p_step->>'role_key'), ''));
BEGIN
  IF o IS NOT NULL AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = o::uuid AND u.is_active) THEN RETURN o::uuid; END IF;
  IF p_step->>'assignment' = 'specific' THEN RETURN nullif(p_step->>'specific_user_id', '')::uuid; END IF;
  IF p_step->>'assignment' = 'pool' THEN RETURN NULL; END IF;
  RETURN alkhoyool_private.mk_pick(nullif(p_step->>'role_id', '')::uuid, nullif(p_step->>'task_type_id', '')::uuid, p_step->>'key', p_due);
END $$;

-- ---------------------------------------------------------------- who may act / see
CREATE FUNCTION alkhoyool_private.mk_participant() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT alkhoyool_private.is_workspace_participant(alkhoyool_private.workspace_of_kind('marketing')) $$;

-- The caller may complete this task: assignee, an unassigned pool task for a
-- role they hold, or anyone with content.override.
CREATE FUNCTION alkhoyool_private.mk_task_actor(p_task uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT alkhoyool_private.has('marketing', 'content.override') OR EXISTS (
    SELECT 1 FROM public.workflow_role_tasks t, (SELECT alkhoyool_private.app_user_id() AS id) me
    WHERE t.id = p_task AND (t.assignee_user_id = me.id OR (t.assignee_user_id IS NULL AND coalesce(t.workspace_role_id, alkhoyool_private.mk_role_for_key(t.role_key))
      IN (SELECT alkhoyool_private.user_role_ids(alkhoyool_private.workspace_of_kind('marketing'), me.id)))))
$$;

-- The caller holds an open task on this content (directly or through its group).
CREATE FUNCTION alkhoyool_private.mk_open_task_on(p_content uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM public.workflow_role_tasks t JOIN public.mos_content c ON c.id = p_content
  WHERE t.status = 'open' AND ((t.subject_table = 'mos_content' AND t.subject_id = c.id) OR (t.subject_table = 'mos_content_rows' AND t.subject_id = c.row_id))
    AND alkhoyool_private.mk_task_actor(t.id)) $$;

CREATE FUNCTION alkhoyool_private.mk_content_visible(p_content uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE s text := alkhoyool_private.can('marketing', 'content.view'); me uuid := alkhoyool_private.app_user_id(); c public.mos_content;
BEGIN
  IF s = 'all' THEN RETURN true; END IF;
  IF me IS NULL THEN RETURN false; END IF;
  SELECT * INTO c FROM public.mos_content WHERE id = p_content;
  IF c.id IS NULL THEN RETURN false; END IF;
  -- Anyone working on an item sees it, whatever their visibility.
  IF EXISTS (SELECT 1 FROM public.workflow_role_tasks t WHERE ((t.subject_table = 'mos_content' AND t.subject_id = c.id) OR (t.subject_table = 'mos_content_rows' AND t.subject_id = c.row_id)) AND t.assignee_user_id = me) THEN RETURN true; END IF;
  IF alkhoyool_private.mk_open_task_on(c.id) THEN RETURN true; END IF;
  IF s = 'none' THEN RETURN false; END IF;
  IF c.created_by_user_id = me THEN RETURN true; END IF;
  IF s = 'team' THEN
    RETURN c.created_by_user_id IN (SELECT alkhoyool_private.team_user_ids(alkhoyool_private.workspace_of_kind('marketing')))
      OR EXISTS (SELECT 1 FROM public.workflow_role_tasks t WHERE ((t.subject_table = 'mos_content' AND t.subject_id = c.id) OR (t.subject_table = 'mos_content_rows' AND t.subject_id = c.row_id))
        AND t.assignee_user_id IN (SELECT alkhoyool_private.team_user_ids(alkhoyool_private.workspace_of_kind('marketing'))));
  END IF;
  RETURN false;
END $$;

CREATE FUNCTION alkhoyool_private.mk_require(p_key text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ BEGIN
  IF NOT alkhoyool_private.has('marketing', p_key) THEN RAISE EXCEPTION 'MARKETING:ACCESS_DENIED %', p_key USING ERRCODE = '42501'; END IF;
END $$;

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mk_role_for_key(text)','mk_working_day(date)','mk_shift(timestamptz,numeric,text,int)','mk_steps(text)','mk_plan(jsonb,timestamptz)',
    'mk_capacity(uuid,uuid)','mk_load(uuid,text,date)','mk_pick(uuid,uuid,text,timestamptz)','mk_assignee(jsonb,timestamptz,jsonb)','mk_participant()',
    'mk_task_actor(uuid)','mk_open_task_on(uuid)','mk_content_visible(uuid)','mk_require(text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION alkhoyool_private.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION alkhoyool_private.%s TO authenticated, service_role', f);
  END LOOP;
END $grants$;

-- ---------------------------------------------------------------- content engine
CREATE OR REPLACE FUNCTION public.alkhoyool_marketing(p_action text,p_payload jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, pg_temp
AS $fn$
#variable_conflict use_variable
DECLARE
  actor uuid; id uuid; c public.mos_content; t public.workflow_role_tasks;
  ver uuid; steps jsonb; step jsonb; next_step jsonb; idx integer; round_no integer;
  member public.mos_content; asset uuid; file_row public.files;
  snapshot jsonb; files_snapshot jsonb; preset jsonb; event_id uuid; replay jsonb;
  pub uuid; channel text; data_patch jsonb; result text; final_step boolean;
  account_uuid uuid; destination_key text; type_key text; due timestamptz; who uuid; ex public.alkhoyool_marketing_execution;
  ws uuid := alkhoyool_private.workspace_of_kind('marketing');
BEGIN
  SELECT u.id INTO actor FROM public.users u WHERE u.auth_uid=auth.uid() AND u.is_active;
  IF actor IS NULL THEN RAISE EXCEPTION 'MARKETING:ACCESS_DENIED' USING ERRCODE='42501'; END IF;
  id := NULLIF(p_payload->>'id','')::uuid;
  IF p_action='campaign_create' THEN
    PERFORM alkhoyool_private.mk_require('campaigns.manage');
    id := COALESCE(id,gen_random_uuid());
    IF EXISTS(SELECT 1 FROM public.mos_campaigns WHERE mos_campaigns.id=id) THEN RETURN jsonb_build_object('id',id); END IF;
    IF NOT COALESCE((p_payload->>'confirmed')::boolean,false) THEN RAISE EXCEPTION 'MARKETING:REVIEW_REQUIRED'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.v_all_projects p WHERE p.id=(p_payload->>'project_id')::uuid) THEN RAISE EXCEPTION 'MARKETING:PROJECT_REQUIRED'; END IF;
    SELECT mp.settings INTO STRICT preset FROM public.alkhoyool_marketing_presets mp WHERE mp.id=(p_payload->>'preset_id')::uuid;
    preset := preset || COALESCE(p_payload->'settings','{}'::jsonb) || '{"creation_status":"PAUSED"}'::jsonb;
    IF NULLIF(btrim(p_payload->>'name'),'') IS NULL OR COALESCE((preset->>'daily_budget')::numeric,0)<=0 THEN RAISE EXCEPTION 'MARKETING:CAMPAIGN_DETAILS_REQUIRED'; END IF;
    INSERT INTO public.mos_campaigns(id,name,project_id,project_ids,objective,starts_on,ends_on,audience,destination_url,created_by_user_id,requirements,workspace_id)
      VALUES(id,btrim(p_payload->>'name'),(p_payload->>'project_id')::uuid,jsonb_build_array(p_payload->>'project_id'),preset->>'objective',NULLIF(p_payload->>'starts_on','')::date,NULLIF(p_payload->>'ends_on','')::date,preset->>'audience',preset->>'destination_url',actor,jsonb_build_object('preset_id',p_payload->>'preset_id','execution_settings',preset),ws);
    INSERT INTO public.alkhoyool_marketing_execution(kind,subject_id,campaign_id,destination,status,reason,snapshot)
      VALUES('meta_structure',id,id,'meta','blocked','meta_not_configured',jsonb_build_object('campaign_id',id,'settings',preset,'project_id',p_payload->>'project_id','starts_on',p_payload->>'starts_on','ends_on',p_payload->>'ends_on'));
    RETURN jsonb_build_object('id',id);
  ELSIF p_action='preset_save' THEN
    PERFORM alkhoyool_private.mk_require('campaigns.manage');
    IF NULLIF(btrim(p_payload->>'name_en'),'') IS NULL OR NULLIF(btrim(p_payload->>'name_ar'),'') IS NULL THEN RAISE EXCEPTION 'MARKETING:NAME_REQUIRED'; END IF;
    INSERT INTO public.alkhoyool_marketing_presets(id,key,name_ar,name_en,settings)
      VALUES(COALESCE(id,gen_random_uuid()),COALESCE(p_payload->>'key',gen_random_uuid()::text),p_payload->>'name_ar',p_payload->>'name_en',COALESCE(p_payload->'settings','{}'::jsonb)||'{"creation_status":"PAUSED"}'::jsonb)
      ON CONFLICT (id) DO UPDATE SET name_ar=EXCLUDED.name_ar,name_en=EXCLUDED.name_en,settings=EXCLUDED.settings;
    RETURN '{}'::jsonb;
  ELSIF p_action='content_create' THEN
    PERFORM alkhoyool_private.mk_require('content.plan');
    id := COALESCE(id,gen_random_uuid());
    IF EXISTS(SELECT 1 FROM public.mos_content mc WHERE mc.id=id) THEN RETURN jsonb_build_object('id',id); END IF;
    IF NULLIF(btrim(p_payload->>'title'),'') IS NULL THEN RAISE EXCEPTION 'MARKETING:TITLE_REQUIRED'; END IF;
    IF p_payload->>'purpose' IN ('paid','both') AND NOT EXISTS(SELECT 1 FROM public.mos_campaigns cm WHERE cm.id=NULLIF(p_payload->>'campaign_id','')::uuid AND cm.archived_at IS NULL) THEN RAISE EXCEPTION 'MARKETING:CAMPAIGN_REQUIRED'; END IF;
    IF NULLIF(p_payload->>'project_id','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.v_all_projects p WHERE p.id=(p_payload->>'project_id')::uuid) THEN RAISE EXCEPTION 'MARKETING:PROJECT_NOT_FOUND'; END IF;
    IF EXISTS(SELECT 1 FROM public.mos_campaigns cm WHERE cm.id=NULLIF(p_payload->>'campaign_id','')::uuid AND cm.project_id IS DISTINCT FROM NULLIF(p_payload->>'project_id','')::uuid) THEN RAISE EXCEPTION 'MARKETING:PROJECT_CAMPAIGN_MISMATCH'; END IF;
    SELECT ct.key INTO STRICT type_key FROM public.mos_content_types ct WHERE ct.id=(p_payload->>'content_type_id')::uuid AND ct.is_active;
    -- The workspace workflow, scheduled backward from the posting date.
    steps := alkhoyool_private.mk_plan(alkhoyool_private.mk_steps(type_key), NULLIF(p_payload->>'target_publish_at','')::timestamptz);
    IF steps IS NULL THEN RAISE EXCEPTION 'MARKETING:WORKFLOW_REQUIRED'; END IF;
    INSERT INTO public.mos_content(id,title,content_type_id,workflow_id,workflow_version_id,project_id,campaign_id,purpose,due_at,target_publish_at,organic_platforms,data,created_by_user_id,workspace_id)
      SELECT id,btrim(p_payload->>'title'),ct.id,NULL,NULL,NULLIF(p_payload->>'project_id','')::uuid,NULLIF(p_payload->>'campaign_id','')::uuid,COALESCE(p_payload->>'purpose','organic'),
        COALESCE(NULLIF(p_payload->>'due_at','')::timestamptz,(steps->(jsonb_array_length(steps)-1)->>'due_at')::timestamptz),NULLIF(p_payload->>'target_publish_at','')::timestamptz,
        ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_payload->'channels','[]'::jsonb))),
        jsonb_build_object('brief',COALESCE(p_payload->>'brief',''),'message',COALESCE(p_payload->>'message',''),'assignees',COALESCE(p_payload->'assignees','{}'::jsonb),'alk_steps',steps),actor,ws
      FROM public.mos_content_types ct WHERE ct.id=(p_payload->>'content_type_id')::uuid;
    step := steps->0; due := (step->>'due_at')::timestamptz;
    INSERT INTO public.workflow_role_tasks(subject_table,subject_id,step_key,role_key,assignee_user_id,due_at,plan_due_at,workspace_role_id,task_type_id,assignment,assigned_at)
      VALUES('mos_content',id,step->>'key',step->>'role_key',alkhoyool_private.mk_assignee(step,due,COALESCE(p_payload->'assignees','{}'::jsonb)),due,due,
        NULLIF(step->>'role_id','')::uuid,NULLIF(step->>'task_type_id','')::uuid,step->>'assignment',now());
    RETURN jsonb_build_object('id',id,'steps',steps);
  ELSIF p_action='content_save' THEN
    SELECT * INTO STRICT c FROM public.mos_content mc WHERE mc.id=id FOR UPDATE;
    IF NOT (alkhoyool_private.has('marketing','content.plan') OR alkhoyool_private.mk_open_task_on(c.id)) THEN RAISE EXCEPTION 'MARKETING:ACCESS_DENIED' USING ERRCODE='42501'; END IF;
    IF c.updated_at IS DISTINCT FROM (p_payload->>'expected_updated_at')::timestamptz THEN RAISE EXCEPTION 'MARKETING:STALE_CONTENT' USING ERRCODE='40001'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.workflow_role_tasks wt WHERE wt.status='open' AND ((wt.subject_table='mos_content' AND wt.subject_id=id) OR (wt.subject_table='mos_content_rows' AND wt.subject_id=c.row_id))) THEN RAISE EXCEPTION 'MARKETING:OPEN_REVISION_REQUIRED'; END IF;
    data_patch := COALESCE(p_payload->'data','{}'::jsonb);
    -- Never accept approval, revision, confirmation, step or snapshot evidence from the browser.
    SELECT COALESCE(jsonb_object_agg(e.key,e.value),'{}'::jsonb) INTO data_patch FROM jsonb_each(data_patch) e
      WHERE e.key IN ('brief','message','headlines','caption','design_brief','visual_references','idea','hook','core_message','script','production_instructions','notes');
    IF data_patch ? 'caption' AND data_patch->>'caption' IS DISTINCT FROM c.data->>'caption' THEN c.data := c.data - 'caption_confirmed_text' - 'caption_confirmed_at'; END IF;
    c.data := c.data || data_patch;
    IF COALESCE((p_payload->>'confirm_caption')::boolean,false) THEN
      IF NULLIF(btrim(c.data->>'caption'),'') IS NULL THEN RAISE EXCEPTION 'MARKETING:CAPTION_REQUIRED'; END IF;
      c.data := c.data || jsonb_build_object('caption_confirmed_text',c.data->>'caption','caption_confirmed_at',now(),'caption_confirmed_by',actor);
    END IF;
    UPDATE public.mos_content mc SET data=c.data WHERE mc.id=id;
    RETURN jsonb_build_object('id',id);
  ELSIF p_action='asset_attach' THEN
    SELECT * INTO STRICT c FROM public.mos_content mc WHERE mc.id=id FOR UPDATE;
    IF NOT (alkhoyool_private.has('marketing','content.plan') OR alkhoyool_private.mk_open_task_on(c.id)) THEN RAISE EXCEPTION 'MARKETING:ACCESS_DENIED' USING ERRCODE='42501'; END IF;
    IF COALESCE(p_payload->>'role','final')='final' AND NOT EXISTS(SELECT 1 FROM public.workflow_role_tasks wt WHERE wt.status='open' AND wt.step_key='design' AND ((wt.subject_table='mos_content' AND wt.subject_id=id) OR (wt.subject_table='mos_content_rows' AND wt.subject_id=c.row_id))) THEN RAISE EXCEPTION 'MARKETING:PRODUCTION_STAGE_REQUIRED'; END IF;
    SELECT * INTO STRICT file_row FROM public.files f WHERE f.id=(p_payload->>'file_id')::uuid AND f.archived_at IS NULL;
    -- Only your own uploads, unless you plan content.
    IF file_row.uploaded_by_user_id IS DISTINCT FROM actor AND NOT alkhoyool_private.has('marketing','assets.library') THEN RAISE EXCEPTION 'MARKETING:ACCESS_DENIED' USING ERRCODE='42501'; END IF;
    IF p_payload->>'role' IS DISTINCT FROM 'reference' AND file_row.kind NOT IN ('image','video') THEN RAISE EXCEPTION 'MARKETING:IMAGE_OR_VIDEO_REQUIRED'; END IF;
    INSERT INTO public.mos_assets(title,kind,source,file_id,project_id,mime_type,size_bytes,original_name,created_by_user_id)
      VALUES(COALESCE(file_row.title,file_row.original_name),CASE file_row.kind WHEN 'image' THEN 'photo' WHEN 'video' THEN 'video' ELSE 'document' END,'design',file_row.id,c.project_id,file_row.mime_type,file_row.size_bytes,file_row.original_name,actor) RETURNING mos_assets.id INTO asset;
    INSERT INTO public.mos_asset_links(asset_id,content_id,role,uploaded_by_user_id) VALUES(asset,id,COALESCE(p_payload->>'role','final'),actor);
    RETURN jsonb_build_object('asset_id',asset);
  ELSIF p_action='comment_add' THEN
    IF NULLIF(p_payload->>'content_id','') IS NOT NULL AND NOT alkhoyool_private.mk_content_visible((p_payload->>'content_id')::uuid) THEN RAISE EXCEPTION 'MARKETING:ACCESS_DENIED' USING ERRCODE='42501'; END IF;
    IF NULLIF(p_payload->>'content_id','') IS NULL AND NOT alkhoyool_private.has('marketing','campaigns.view') THEN RAISE EXCEPTION 'MARKETING:ACCESS_DENIED' USING ERRCODE='42501'; END IF;
    INSERT INTO public.mos_comments(content_id,campaign_id,body,author_user_id)
      VALUES(NULLIF(p_payload->>'content_id','')::uuid,NULLIF(p_payload->>'campaign_id','')::uuid,NULLIF(btrim(p_payload->>'body'),''),actor);
    RETURN '{}'::jsonb;
  ELSIF p_action='task_complete' THEN
    event_id := (p_payload->>'event_id')::uuid;
    IF event_id IS NULL THEN RAISE EXCEPTION 'MARKETING:EVENT_REQUIRED'; END IF;
    SELECT ce.outcome INTO replay FROM public.mos_completion_events ce WHERE ce.event_id=event_id AND ce.actor_user_id=actor AND ce.request_hash=md5(p_payload::text);
    IF replay IS NOT NULL THEN RETURN replay; END IF;
    SELECT * INTO STRICT t FROM public.workflow_role_tasks wt WHERE wt.id=(p_payload->>'task_id')::uuid FOR UPDATE;
    IF NOT alkhoyool_private.mk_task_actor(t.id) THEN RAISE EXCEPTION 'MARKETING:NOT_YOUR_TASK' USING ERRCODE='42501'; END IF;
    IF t.status<>'open' OR t.blocked THEN RAISE EXCEPTION 'MARKETING:TASK_CLOSED_OR_BLOCKED' USING ERRCODE='40001'; END IF;
    IF t.subject_table NOT IN ('mos_content','mos_content_rows') THEN RAISE EXCEPTION 'MARKETING:CONTENT_TASK_REQUIRED'; END IF;
    -- New content carries its own step snapshot; legacy content uses its pinned version.
    SELECT mc.data->'alk_steps' INTO steps FROM public.mos_content mc WHERE (t.subject_table='mos_content' AND mc.id=t.subject_id) OR (t.subject_table='mos_content_rows' AND mc.row_id=t.subject_id) ORDER BY mc.id LIMIT 1;
    IF steps IS NULL THEN SELECT v.definition->'metadata'->'steps' INTO STRICT steps FROM public.workflow_versions v WHERE v.id=t.workflow_version_id; END IF;
    SELECT e.value,(e.ordinality-1)::integer INTO STRICT step,idx FROM jsonb_array_elements(steps) WITH ORDINALITY e WHERE e.value->>'key'=t.step_key;
    result := p_payload->>'result';
    IF result NOT IN ('submitted','approved','changes_requested') OR result IS NULL THEN RAISE EXCEPTION 'MARKETING:INVALID_RESULT'; END IF;
    IF result<>'changes_requested' AND COALESCE((step->>'is_approval')::boolean,false) IS DISTINCT FROM (result='approved') THEN RAISE EXCEPTION 'MARKETING:INVALID_STAGE_ACTION'; END IF;
    IF result='changes_requested' AND (NOT COALESCE((step->>'is_approval')::boolean,false) OR NULLIF(btrim(p_payload->>'note'),'') IS NULL) THEN RAISE EXCEPTION 'MARKETING:REVIEW_COMMENT_REQUIRED'; END IF;
    final_step := idx=jsonb_array_length(steps)-1 AND result='approved';
    -- Validate EVERY member of a legacy group, not just the item currently open.
    FOR member IN SELECT mc.* FROM public.mos_content mc WHERE (t.subject_table='mos_content' AND mc.id=t.subject_id) OR (t.subject_table='mos_content_rows' AND mc.row_id=t.subject_id) ORDER BY mc.id FOR UPDATE LOOP
      IF result<>'changes_requested' THEN
        IF EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(step->'required_fields','[]'::jsonb)) e WHERE NULLIF(btrim(member.data->>COALESCE(e->>'key',e#>>'{}')),'') IS NULL) THEN RAISE EXCEPTION 'MARKETING:REQUIRED_WRITING_MISSING %',member.title; END IF;
        IF (step->'required_fields' @> '["caption"]'::jsonb OR final_step) AND (NULLIF(btrim(member.data->>'caption'),'') IS NULL OR member.data->>'caption_confirmed_text' IS DISTINCT FROM member.data->>'caption') THEN RAISE EXCEPTION 'MARKETING:CAPTION_CONFIRMATION_REQUIRED %',member.title; END IF;
        IF EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(step->'required_files','[]'::jsonb)) e WHERE NOT EXISTS(SELECT 1 FROM public.mos_asset_links al JOIN public.mos_assets a ON a.id=al.asset_id JOIN public.files f ON f.id=a.file_id AND f.archived_at IS NULL WHERE al.content_id=member.id AND al.role=COALESCE(e->>'role',e#>>'{}') AND al.superseded_at IS NULL)) THEN RAISE EXCEPTION 'MARKETING:REQUIRED_FILES_MISSING %',member.title; END IF;
        IF final_step AND EXISTS(SELECT 1 FROM public.mos_content_types ct JOIN public.mos_asset_links al ON al.content_id=member.id AND al.role='final' AND al.superseded_at IS NULL JOIN public.mos_assets a ON a.id=al.asset_id WHERE ct.id=member.content_type_id AND ct.key='video' AND a.kind<>'video') THEN RAISE EXCEPTION 'MARKETING:VIDEO_REQUIRED'; END IF;
      END IF;
      INSERT INTO public.mos_content_events(content_id,kind,actor_user_id,detail) VALUES(member.id,'stage_'||result,actor,jsonb_build_object('step',t.step_key,'note',p_payload->>'note','round',t.round));
      IF result='submitted' THEN
        INSERT INTO public.mos_content_versions(content_id,round,data,submitted_by_user_id) VALUES(member.id,t.round,member.data,actor)
          ON CONFLICT(content_id,round) DO UPDATE SET data=EXCLUDED.data,submitted_by_user_id=actor;
      END IF;
      IF result='approved' THEN
        INSERT INTO public.mos_content_approvals(content_id,step_key,round,approved_by_user_id,caption_hash) VALUES(member.id,t.step_key,t.round,actor,md5(COALESCE(member.data->>'caption','')));
      END IF;
      IF final_step THEN
        SELECT COALESCE(jsonb_agg(jsonb_build_object('asset_id',a.id,'file_id',f.id,'bucket',f.storage_bucket,'path',f.storage_path,'mime_type',f.mime_type,'size_bytes',f.size_bytes,'etag',to_jsonb(f)->'content_etag') ORDER BY al.created_at),'[]'::jsonb) INTO files_snapshot
          FROM public.mos_asset_links al JOIN public.mos_assets a ON a.id=al.asset_id JOIN public.files f ON f.id=a.file_id AND f.archived_at IS NULL WHERE al.content_id=member.id AND al.role IN ('final','final_square','final_vertical') AND al.superseded_at IS NULL;
        IF jsonb_array_length(files_snapshot)=0 THEN RAISE EXCEPTION 'MARKETING:FINAL_FILES_REQUIRED'; END IF;
        snapshot := jsonb_build_object('content_id',member.id,'round',t.round,'data',member.data-'alk_approval'-'alk_steps','caption',member.data->>'caption','files',files_snapshot,'approved_by',actor,'approved_at',now());
        UPDATE public.mos_content mc SET data=(member.data||jsonb_build_object('alk_approval',snapshot)) #- '{revision,skip_steps}' WHERE mc.id=member.id;
        -- Close any revision only AFTER its final approval, preserving old approvals.
        UPDATE public.mos_content mc SET data=jsonb_set(mc.data,'{revision,closed_at}',to_jsonb(now())) WHERE mc.id=member.id AND mc.data ? 'revision';
        IF member.purpose IN ('paid','both') THEN
          IF member.campaign_id IS NULL THEN RAISE EXCEPTION 'MARKETING:CAMPAIGN_REQUIRED'; END IF;
          INSERT INTO public.alkhoyool_marketing_execution(kind,subject_id,campaign_id,content_id,revision,destination,status,reason,snapshot)
            VALUES('meta_ad',member.id,member.campaign_id,member.id,t.round,'meta','blocked','meta_not_configured',snapshot) ON CONFLICT(kind,subject_id,revision,destination) DO NOTHING;
        END IF;
      END IF;
    END LOOP;
    UPDATE public.workflow_role_tasks wt SET status='done',result=result,note=p_payload->>'note',closed_at=now(),closed_by_user_id=actor WHERE wt.id=t.id;
    round_no := t.round;
    IF result='changes_requested' THEN
      -- Back to the step chosen in the workflow, else the previous work step.
      SELECT e.value INTO next_step FROM jsonb_array_elements(steps) WITH ORDINALITY e WHERE e.ordinality-1<idx AND e.value->>'key'=step->>'return_to_key' LIMIT 1;
      IF next_step IS NULL THEN
        SELECT e.value INTO next_step FROM jsonb_array_elements(steps) WITH ORDINALITY e WHERE e.ordinality-1<idx AND COALESCE((e.value->>'creates_revision')::boolean,false) ORDER BY e.ordinality DESC LIMIT 1;
      END IF;
      next_step := COALESCE(next_step,steps->0); round_no := t.round+1;
      UPDATE public.mos_content mc SET data=mc.data||jsonb_build_object('revision',jsonb_build_object('opened_at',now(),'note',p_payload->>'note')) WHERE (t.subject_table='mos_content' AND mc.id=t.subject_id) OR (t.subject_table='mos_content_rows' AND mc.row_id=t.subject_id);
      due := alkhoyool_private.mk_shift(now(), COALESCE((next_step->>'duration_value')::numeric,(next_step->>'due_days')::numeric,1), COALESCE(next_step->>'duration_unit','days'), 1);
    ELSE
      next_step := steps->(idx+1);
      -- Planned deadline from the backward schedule; legacy steps keep due_days.
      due := COALESCE((next_step->>'due_at')::timestamptz, now()+make_interval(days=>COALESCE((next_step->>'due_days')::integer,1)));
    END IF;
    IF next_step IS NOT NULL THEN
      SELECT mc.data INTO data_patch FROM public.mos_content mc WHERE (t.subject_table='mos_content' AND mc.id=t.subject_id) OR (t.subject_table='mos_content_rows' AND mc.row_id=t.subject_id) ORDER BY mc.id LIMIT 1;
      -- Returning work goes back to whoever did that step before.
      SELECT wt.assignee_user_id INTO who FROM public.workflow_role_tasks wt WHERE wt.subject_table=t.subject_table AND wt.subject_id=t.subject_id AND wt.step_key=next_step->>'key' AND wt.assignee_user_id IS NOT NULL ORDER BY wt.created_at DESC LIMIT 1;
      IF next_step ? 'assignment' THEN
        who := COALESCE(CASE WHEN result='changes_requested' THEN who END, alkhoyool_private.mk_assignee(next_step,due,COALESCE(data_patch->'assignees','{}'::jsonb)));
      ELSE
        who := NULLIF(data_patch->'assignees'->>(next_step->>'role_key'),'')::uuid;
      END IF;
      INSERT INTO public.workflow_role_tasks(subject_table,subject_id,workflow_version_id,step_key,role_key,round,assignee_user_id,due_at,plan_due_at,workspace_role_id,task_type_id,assignment,assigned_at)
        VALUES(t.subject_table,t.subject_id,t.workflow_version_id,next_step->>'key',next_step->>'role_key',round_no,who,due,due,
          COALESCE(NULLIF(next_step->>'role_id','')::uuid,alkhoyool_private.mk_role_for_key(next_step->>'role_key')),NULLIF(next_step->>'task_type_id','')::uuid,next_step->>'assignment',now())
        RETURNING workflow_role_tasks.id INTO id;
    ELSE id := NULL; END IF;
    replay := jsonb_build_object('opened_task_id',id,'done',next_step IS NULL);
    INSERT INTO public.mos_completion_events(event_id,operation,task_id,subject_table,subject_id,actor_user_id,request_hash,request_snapshot,outcome) VALUES(event_id,'content.complete',t.id,t.subject_table,t.subject_id,actor,md5(p_payload::text),p_payload,replay);
    RETURN replay;
  ELSIF p_action='content_revise' THEN
    PERFORM alkhoyool_private.mk_require('content.override');
    SELECT * INTO STRICT c FROM public.mos_content mc WHERE mc.id=id FOR UPDATE;
    IF c.row_id IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:GROUP_REVISION_REQUIRED'; END IF;
    IF EXISTS(SELECT 1 FROM public.workflow_role_tasks wt WHERE wt.subject_table='mos_content' AND wt.subject_id=id AND wt.status='open') THEN RAISE EXCEPTION 'MARKETING:REVISION_ALREADY_OPEN'; END IF;
    IF NULLIF(btrim(p_payload->>'note'),'') IS NULL THEN RAISE EXCEPTION 'MARKETING:REVISION_REASON_REQUIRED'; END IF;
    IF EXISTS(SELECT 1 FROM public.alkhoyool_marketing_execution e2 WHERE e2.content_id=id AND e2.status IN ('processing','submitted')) THEN RAISE EXCEPTION 'MARKETING:EXECUTION_IN_PROGRESS'; END IF;
    steps := c.data->'alk_steps';
    IF steps IS NULL THEN SELECT v.definition->'metadata'->'steps' INTO STRICT steps FROM public.workflow_versions v WHERE v.id=c.workflow_version_id; END IF;
    SELECT e.value INTO STRICT step FROM jsonb_array_elements(steps) e WHERE COALESCE((e.value->>'creates_revision')::boolean,false) ORDER BY CASE WHEN e.value->>'key'='writing' THEN 0 ELSE 1 END LIMIT 1;
    SELECT COALESCE(max(wt.round),0)+1 INTO round_no FROM public.workflow_role_tasks wt WHERE wt.subject_table='mos_content' AND wt.subject_id=id;
    UPDATE public.mos_content mc SET data=mc.data||jsonb_build_object('revision',jsonb_build_object('opened_at',now(),'note',p_payload->>'note')) WHERE mc.id=id;
    UPDATE public.alkhoyool_marketing_execution e2 SET status='cancelled',reason='creative_revision',updated_at=now() WHERE e2.content_id=id AND e2.status IN ('blocked','queued','failed');
    UPDATE public.mos_publications mp SET status='cancelled' WHERE mp.content_id=id AND mp.status NOT IN ('published','cancelled');
    due := alkhoyool_private.mk_shift(now(), COALESCE((step->>'duration_value')::numeric,2), COALESCE(step->>'duration_unit','days'), 1);
    SELECT wt.assignee_user_id INTO who FROM public.workflow_role_tasks wt WHERE wt.subject_table='mos_content' AND wt.subject_id=id AND wt.step_key=step->>'key' AND wt.assignee_user_id IS NOT NULL ORDER BY wt.created_at DESC LIMIT 1;
    INSERT INTO public.workflow_role_tasks(subject_table,subject_id,workflow_version_id,step_key,role_key,round,assignee_user_id,due_at,plan_due_at,workspace_role_id,task_type_id,assignment,assigned_at)
      VALUES('mos_content',id,c.workflow_version_id,step->>'key',step->>'role_key',round_no,
        COALESCE(who,NULLIF(c.data->'assignees'->>(step->>'role_key'),'')::uuid,CASE WHEN step ? 'assignment' THEN alkhoyool_private.mk_assignee(step,due,'{}'::jsonb) END),due,due,
        COALESCE(NULLIF(step->>'role_id','')::uuid,alkhoyool_private.mk_role_for_key(step->>'role_key')),NULLIF(step->>'task_type_id','')::uuid,step->>'assignment',now());
    INSERT INTO public.mos_content_events(content_id,kind,actor_user_id,detail) VALUES(id,'revision_opened',actor,jsonb_build_object('note',p_payload->>'note','round',round_no));
    RETURN '{}'::jsonb;
  ELSIF p_action='publication_schedule' THEN
    PERFORM alkhoyool_private.mk_require('publishing.schedule');
    SELECT * INTO STRICT c FROM public.mos_content mc WHERE mc.id=(p_payload->>'content_id')::uuid FOR UPDATE;
    snapshot := c.data->'alk_approval';
    IF snapshot IS NULL OR c.purpose='paid' OR EXISTS(SELECT 1 FROM public.workflow_role_tasks wt WHERE wt.status='open' AND ((wt.subject_table='mos_content' AND wt.subject_id=c.id) OR (wt.subject_table='mos_content_rows' AND wt.subject_id=c.row_id))) THEN RAISE EXCEPTION 'MARKETING:FINAL_APPROVAL_REQUIRED'; END IF;
    IF (p_payload->>'scheduled_at')::timestamptz<=now() THEN RAISE EXCEPTION 'MARKETING:FUTURE_DATE_REQUIRED'; END IF;
    channel := p_payload->>'platform';
    IF channel NOT IN ('instagram','facebook','tiktok','snapchat','youtube','linkedin','x') THEN RAISE EXCEPTION 'MARKETING:INVALID_DESTINATION'; END IF;
    account_uuid := NULLIF(p_payload->>'account_id','')::uuid;
    IF account_uuid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.mos_platform_accounts a WHERE a.id=account_uuid AND a.platform=channel AND a.archived_at IS NULL) THEN RAISE EXCEPTION 'MARKETING:INVALID_ACCOUNT'; END IF;
    destination_key := channel||':'||COALESCE(account_uuid::text,'unconfigured');
    IF NULLIF(p_payload->>'publication_id','') IS NOT NULL THEN
      SELECT e2.publication_id INTO STRICT pub FROM public.alkhoyool_marketing_execution e2 WHERE e2.publication_id=(p_payload->>'publication_id')::uuid AND e2.content_id=c.id AND e2.revision=(snapshot->>'round')::integer AND e2.kind='organic' FOR UPDATE;
    ELSE
      SELECT e2.publication_id INTO pub FROM public.alkhoyool_marketing_execution e2 WHERE e2.kind='organic' AND e2.subject_id=c.id AND e2.revision=(snapshot->>'round')::integer AND e2.destination=destination_key FOR UPDATE;
    END IF;
    IF pub IS NOT NULL AND EXISTS(SELECT 1 FROM public.alkhoyool_marketing_execution e2 WHERE e2.publication_id=pub AND e2.status IN ('processing','submitted','succeeded')) THEN RAISE EXCEPTION 'MARKETING:ALREADY_SUBMITTED'; END IF;
    IF pub IS NULL THEN
      INSERT INTO public.mos_publications(content_id,campaign_id,platform,account_id,caption,scheduled_at,status,file_id,hold_reason,hold_detail)
        VALUES(c.id,c.campaign_id,channel,account_uuid,snapshot->>'caption',(p_payload->>'scheduled_at')::timestamptz,'scheduled',(snapshot->'files'->0->>'file_id')::uuid,'account_not_connected','Connect an independent destination account and publishing service.') RETURNING mos_publications.id INTO pub;
      INSERT INTO public.alkhoyool_marketing_execution(kind,subject_id,campaign_id,content_id,publication_id,revision,destination,status,reason,snapshot)
        VALUES('organic',c.id,c.campaign_id,c.id,pub,(snapshot->>'round')::integer,destination_key,'blocked','account_not_connected',snapshot||jsonb_build_object('scheduled_at',p_payload->>'scheduled_at','platform',channel,'account_id',account_uuid));
    ELSE
      UPDATE public.mos_publications mp SET scheduled_at=(p_payload->>'scheduled_at')::timestamptz,account_id=account_uuid,status='scheduled',hold_reason='account_not_connected' WHERE mp.id=pub;
      UPDATE public.alkhoyool_marketing_execution e2 SET destination=destination_key,status='blocked',reason='account_not_connected',snapshot=snapshot||jsonb_build_object('scheduled_at',p_payload->>'scheduled_at','platform',channel,'account_id',account_uuid),updated_at=now() WHERE e2.publication_id=pub;
    END IF;
    RETURN jsonb_build_object('id',pub);
  ELSIF p_action IN ('execution_cancel','execution_retry') THEN
    SELECT * INTO ex FROM public.alkhoyool_marketing_execution e2 WHERE e2.id=id;
    IF ex.id IS NULL THEN RAISE EXCEPTION 'MARKETING:UNKNOWN_EXECUTION'; END IF;
    PERFORM alkhoyool_private.mk_require(CASE WHEN ex.kind='organic' THEN 'publishing.schedule' ELSE 'campaigns.push' END);
    IF p_action='execution_cancel' THEN
      IF ex.status IN ('processing','submitted','succeeded') THEN RAISE EXCEPTION 'MARKETING:ALREADY_SUBMITTED'; END IF;
      UPDATE public.alkhoyool_marketing_execution e2 SET status='cancelled',updated_at=now() WHERE e2.id=id;
      UPDATE public.mos_publications mp SET status='cancelled' WHERE mp.id=ex.publication_id;
    ELSE
      -- No credentials configured: retries remain visibly blocked, never pretend success.
      UPDATE public.alkhoyool_marketing_execution e2 SET status='blocked',reason=CASE WHEN e2.kind='organic' THEN 'account_not_connected' ELSE 'meta_not_configured' END,updated_at=now() WHERE e2.id=id AND e2.status IN ('blocked','failed','cancelled');
    END IF;
    RETURN '{}'::jsonb;
  ELSIF p_action='task_assign' THEN
    PERFORM alkhoyool_private.mk_require('content.assign');
    IF NULLIF(p_payload->>'user_id','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=(p_payload->>'user_id')::uuid AND u.is_active) THEN RAISE EXCEPTION 'MARKETING:INVALID_OWNER'; END IF;
    UPDATE public.workflow_role_tasks wt SET assignee_user_id=NULLIF(p_payload->>'user_id','')::uuid,assigned_at=now(),due_at=COALESCE(NULLIF(p_payload->>'due_at','')::timestamptz,wt.due_at),blocked=COALESCE((p_payload->>'blocked')::boolean,false),blocked_reason=NULLIF(p_payload->>'blocked_reason','') WHERE wt.id=id AND wt.status='open';
    RETURN '{}'::jsonb;
  ELSIF p_action='task_claim' THEN
    -- Take an unassigned pool task for a role you hold.
    SELECT * INTO STRICT t FROM public.workflow_role_tasks wt WHERE wt.id=id FOR UPDATE;
    IF t.status<>'open' OR t.assignee_user_id IS NOT NULL OR NOT alkhoyool_private.mk_task_actor(t.id) THEN RAISE EXCEPTION 'MARKETING:NOT_CLAIMABLE' USING ERRCODE='42501'; END IF;
    UPDATE public.workflow_role_tasks wt SET assignee_user_id=actor,assigned_at=now() WHERE wt.id=t.id;
    RETURN '{}'::jsonb;
  ELSE RAISE EXCEPTION 'MARKETING:UNKNOWN_ACTION';
  END IF;
END $fn$;
REVOKE ALL ON FUNCTION public.alkhoyool_marketing(text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.alkhoyool_marketing(text,jsonb) TO authenticated;

-- Per-person daily load against limits for a date range (the batch preview
-- and Capacity views). Readable by anyone who can plan or assign content.
CREATE FUNCTION public.alk_marketing_capacity(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('marketing');
BEGIN
  IF NOT (alkhoyool_private.has('marketing','content.plan') OR alkhoyool_private.has('marketing','content.assign') OR alkhoyool_private.has('marketing','workspace.capacity.manage')) THEN
    RAISE EXCEPTION 'MARKETING:ACCESS_DENIED' USING ERRCODE='42501';
  END IF;
  IF p_to < p_from OR p_to - p_from > 92 THEN RAISE EXCEPTION 'MARKETING:RANGE_TOO_LONG'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('user_id', x.user_id, 'day', x.day, 'step_key', x.step_key, 'task_type_id', x.task_type_id, 'load', x.load,
      'limit', alkhoyool_private.mk_capacity(x.user_id, x.task_type_id)) ORDER BY x.day, x.user_id, x.step_key)
    FROM (
      SELECT t.assignee_user_id AS user_id, (t.due_at AT TIME ZONE 'Asia/Riyadh')::date AS day, t.step_key, max(t.task_type_id::text)::uuid AS task_type_id, count(*)::int AS load
      FROM public.workflow_role_tasks t
      WHERE t.assignee_user_id IS NOT NULL AND t.status <> 'skipped' AND t.subject_table IN ('mos_content','mos_content_rows')
        AND (t.due_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN p_from AND p_to
      GROUP BY 1, 2, 3) x), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.alk_marketing_capacity(date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.alk_marketing_capacity(date,date) TO authenticated;

-- The Meta/Instagram endpoints authorize through this RPC. Phase 2 keeps the
-- signature and widens it to marketing members who can push campaigns or
-- schedule posts; connection management moves to the Technical workspace.
CREATE OR REPLACE FUNCTION public.alkhoyool_instagram_authorize() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT alkhoyool_private.is_foundation_administrator()
    OR alkhoyool_private.has('marketing','campaigns.push') OR alkhoyool_private.has('marketing','publishing.schedule')
$$;
CREATE FUNCTION public.alk_authorize(p_kind text, p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT alkhoyool_private.has(p_kind, p_key) $$;
REVOKE ALL ON FUNCTION public.alk_authorize(text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.alk_authorize(text,text) TO authenticated;

-- ---------------------------------------------------------------- read access for members
-- Permissive SELECT policies alongside the existing administrator policies.
-- Tables that do not exist in a given environment are skipped.
DO $read$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('mos_content',            '(SELECT alkhoyool_private.mk_content_visible(id))'),
    ('workflow_role_tasks',    'CASE subject_table WHEN ''mos_content'' THEN alkhoyool_private.mk_content_visible(subject_id) WHEN ''mos_content_rows'' THEN EXISTS (SELECT 1 FROM public.mos_content c WHERE c.row_id = subject_id AND alkhoyool_private.mk_content_visible(c.id)) ELSE assignee_user_id = (SELECT alkhoyool_private.app_user_id()) END'),
    ('mos_content_types',      '(SELECT alkhoyool_private.mk_participant())'),
    ('workflow_versions',      '(SELECT alkhoyool_private.mk_participant())'),
    ('alkhoyool_marketing_presets', '(SELECT alkhoyool_private.mk_participant())'),
    ('mos_platform_accounts',  '(SELECT alkhoyool_private.mk_participant())'),
    ('mos_holidays',           '(SELECT alkhoyool_private.mk_participant())'),
    ('mos_campaigns',          '(SELECT alkhoyool_private.has(''marketing'',''campaigns.view'')) OR EXISTS (SELECT 1 FROM public.mos_content c WHERE c.campaign_id = mos_campaigns.id AND alkhoyool_private.mk_content_visible(c.id))'),
    ('mos_campaign_executions','(SELECT alkhoyool_private.has(''marketing'',''campaigns.view''))'),
    ('mos_ad_sets',            '(SELECT alkhoyool_private.has(''marketing'',''campaigns.view''))'),
    ('mos_execution_ads',      '(SELECT alkhoyool_private.has(''marketing'',''campaigns.view''))'),
    ('alkhoyool_meta_campaign_drafts', '(SELECT alkhoyool_private.has(''marketing'',''campaigns.view''))'),
    ('alkhoyool_meta_workflows',       '(SELECT alkhoyool_private.has(''marketing'',''campaigns.view''))'),
    ('alkhoyool_meta_workflow_steps',  '(SELECT alkhoyool_private.has(''marketing'',''campaigns.view''))'),
    ('alkhoyool_marketing_execution',  '(SELECT alkhoyool_private.has(''marketing'',''campaigns.view'')) OR (content_id IS NOT NULL AND alkhoyool_private.mk_content_visible(content_id))'),
    ('mos_publications',       'content_id IS NOT NULL AND alkhoyool_private.mk_content_visible(content_id)'),
    ('mos_asset_links',        'alkhoyool_private.mk_content_visible(content_id)'),
    ('mos_assets',             'created_by_user_id = (SELECT alkhoyool_private.app_user_id()) OR (SELECT alkhoyool_private.has(''marketing'',''assets.library'')) OR EXISTS (SELECT 1 FROM public.mos_asset_links l WHERE l.asset_id = mos_assets.id AND alkhoyool_private.mk_content_visible(l.content_id))'),
    ('mos_comments',           'CASE WHEN content_id IS NOT NULL THEN alkhoyool_private.mk_content_visible(content_id) ELSE (SELECT alkhoyool_private.has(''marketing'',''campaigns.view'')) END'),
    ('mos_content_events',     'alkhoyool_private.mk_content_visible(content_id)'),
    ('mos_content_versions',   'alkhoyool_private.mk_content_visible(content_id)'),
    ('mos_content_approvals',  'alkhoyool_private.mk_content_visible(content_id)'),
    ('files',                  'uploaded_by_user_id = (SELECT alkhoyool_private.app_user_id()) OR EXISTS (SELECT 1 FROM public.mos_assets a JOIN public.mos_asset_links l ON l.asset_id = a.id WHERE a.file_id = files.id AND alkhoyool_private.mk_content_visible(l.content_id)) OR ((SELECT alkhoyool_private.has(''marketing'',''assets.library'')) AND EXISTS (SELECT 1 FROM public.mos_assets a WHERE a.file_id = files.id))'),
    -- Coworkers' names for assignees and owners.
    ('users',                  'is_active AND (SELECT alkhoyool_private.is_authorized_actor())')
  ) v(tbl, expr) LOOP
    IF to_regclass('public.' || r.tbl) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS alk_workspace_read ON public.%I', r.tbl);
      EXECUTE format('CREATE POLICY alk_workspace_read ON public.%I FOR SELECT TO authenticated USING (%s)', r.tbl, r.expr);
      EXECUTE format('GRANT SELECT ON public.%I TO authenticated', r.tbl);
    END IF;
  END LOOP;
END $read$;

-- Projects and units for everyone holding projects.view (Projects & Inventory).
DO $projects$
BEGIN
  IF to_regclass('public.records') IS NOT NULL AND to_regclass('public.models') IS NOT NULL THEN
    DROP POLICY IF EXISTS alk_projects_read ON public.records;
    CREATE POLICY alk_projects_read ON public.records FOR SELECT TO authenticated USING (
      (SELECT alkhoyool_private.has('inventory','projects.view'))
      AND EXISTS (SELECT 1 FROM public.models m WHERE m.id = records.model_id AND m.name IN ('all_projects','our_projects','units')));
  END IF;
END $projects$;

-- Marketing members upload production files into their own storage folder and
-- read files attached to content they can see.
DO $storage$
BEGIN
  IF to_regclass('storage.objects') IS NOT NULL THEN
    DROP POLICY IF EXISTS alk_marketing_upload ON storage.objects;
    CREATE POLICY alk_marketing_upload ON storage.objects FOR INSERT TO authenticated WITH CHECK (
      bucket_id = 'wassel-files' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text AND (SELECT alkhoyool_private.mk_participant()));
    DROP POLICY IF EXISTS alk_marketing_read ON storage.objects;
    CREATE POLICY alk_marketing_read ON storage.objects FOR SELECT TO authenticated USING (
      bucket_id = 'wassel-files' AND EXISTS (SELECT 1 FROM public.files f WHERE f.storage_bucket = storage.objects.bucket_id
        AND (f.storage_path = storage.objects.name OR f.preview_storage_path = storage.objects.name OR f.thumb_path = storage.objects.name)));
    -- Orphan cleanup after a failed metadata insert: own folder, unreferenced only.
    DROP POLICY IF EXISTS alk_marketing_orphan_delete ON storage.objects;
    CREATE POLICY alk_marketing_orphan_delete ON storage.objects FOR DELETE TO authenticated USING (
      bucket_id = 'wassel-files' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text AND (SELECT alkhoyool_private.mk_participant())
      AND NOT EXISTS (SELECT 1 FROM public.files f WHERE f.storage_path = storage.objects.name));
  END IF;
  IF to_regclass('public.files') IS NOT NULL THEN
    DROP POLICY IF EXISTS alk_marketing_file_insert ON public.files;
    CREATE POLICY alk_marketing_file_insert ON public.files FOR INSERT TO authenticated WITH CHECK (
      uploaded_by_user_id = (SELECT alkhoyool_private.app_user_id()) AND owner_user_id = (SELECT alkhoyool_private.app_user_id())
      AND split_part(storage_path, '/', 1) = (SELECT auth.uid())::text AND (SELECT alkhoyool_private.mk_participant()));
    GRANT INSERT ON public.files TO authenticated;
  END IF;
END $storage$;

NOTIFY pgrst, 'reload schema';
COMMIT;

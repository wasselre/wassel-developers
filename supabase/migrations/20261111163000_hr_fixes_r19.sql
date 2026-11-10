-- HR, corrections from the parent's three reviews of 43ad138 (round R19; docs/hr.md).
--
-- R19-B-1  Lists, counts and Today work out the caller's reach once per call (app_private.hr_ctx: every HR
--          key's scope from one read of their roles, their own employee ids and, only when a key is held at
--          'team', their team's), then test each row with plain lookups (hr_c_*), as the groundwork does.
-- R19-B-2  Someone who owns a checklist item but does not run checklists reads only the checklist's kind,
--          date, person and their own items. Terms summaries follow the terms file's rule. An item goes only
--          to someone who will see it: whoever runs checklists or opens My HR (a guard on the items table),
--          and the owner picker says who that is (app_hr_staff.sees_items).
-- R19-B-3  Evidence recorded on HR's handoffs opens to checklist people only while no workspace keeps the
--          file: a kept HR paper opens by its own row's rule, never through a handoff.
-- R19-B-4  Today's "Legal reviews back with changes" counts each open checklist whose newest terms version's
--          newest review asked for changes or was refused.
-- R19-B-5  Cover has its own scoped key, hr.cover.plan: Line manager at 'team' (the plan's "line managers
--          plan cover"), and every role that decided cover before (hr.assignments.manage) at 'all'.
-- R19-B-6  Team & Access's holders of users.invite open Today for the access requests waiting for them.
-- R19-B-7  Legal reads the terms under review without HR's free-text checklist note.
-- R19-U-3  The People list opens for the keys its page opens for: hr.people.view by its scope; manage,
--          sensitive and health see everyone, as the person page lets them.
--
-- Additive and backward compatible: one new key with its seeds, a clearer label on hr.assignments.manage,
-- new helper functions, one trigger. Every other change replaces a function of 20261111150000/150100 with
-- the same signature, or adds an overload that takes the reach next to it.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- R19-B-5: a key for cover
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('hr.cover.plan', 'hr', true, false, 'Decide who covers an absence on a project (team: for the people you manage)',
  'تحديد من يغطي الغياب على المشاريع (الفريق: لمن تديرهم)', 21)
ON CONFLICT (key) DO NOTHING;

UPDATE public.app_permission_catalog
   SET label_en = 'Assign people to projects with dates', label_ar = 'تعيين الموظفين على المشاريع بتواريخ'
 WHERE key = 'hr.assignments.manage';

-- The Manager holds every HR key; every role that decided cover before keeps doing so, for everyone.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, 'hr.cover.plan', 'all'
  FROM public.app_workspace_roles r JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'hr'
 WHERE r.key = 'manager'
    OR EXISTS (SELECT 1 FROM public.app_workspace_role_permissions rp
                WHERE rp.role_id = r.id AND rp.permission_key = 'hr.assignments.manage' AND rp.scope IN ('own', 'team', 'all'))
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- Line managers plan cover for the people they manage (the plan).
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, 'hr.cover.plan', 'team'
  FROM public.app_workspace_roles r JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'hr'
 WHERE r.key = 'line_manager'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- R19-B-1: the reach, once per call
-- Every HR key's scope for the caller, read once from their roles in HR with the same rules as
-- app_private.hr_scope (system owners 'all'; a key without scopes held at all counts as 'all'), their own
-- employee ids, and their team's (app_private.hr_team_ids) only when some key is held at 'team'.
CREATE FUNCTION app_private.hr_ctx() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH me AS MATERIALIZED (
    SELECT app_private.hr_actor() AS id, app_private.is_system_owner() AS is_owner, app_private.workspace_of_kind('hr') AS ws),
  roles AS MATERIALIZED (
    SELECT r AS role_id FROM me CROSS JOIN LATERAL app_private.user_role_ids(me.ws, me.id) r WHERE me.id IS NOT NULL AND me.ws IS NOT NULL),
  best AS MATERIALIZED (
    SELECT DISTINCT ON (rp.permission_key) rp.permission_key AS key, rp.scope
      FROM public.app_workspace_role_permissions rp
     WHERE rp.role_id IN (SELECT role_id FROM roles) AND rp.permission_key LIKE 'hr.%'
     ORDER BY rp.permission_key, app_private.scope_rank(rp.scope) DESC),
  held AS MATERIALIZED (
    SELECT c.key, CASE WHEN (SELECT is_owner FROM me) THEN 'all'
                       WHEN b.scope IS NULL OR b.scope NOT IN ('own', 'team', 'all') THEN 'none'
                       WHEN c.scoped THEN b.scope
                       ELSE 'all' END AS s
      FROM public.app_permission_catalog c LEFT JOIN best b ON b.key = c.key
     WHERE c.key LIKE 'hr.%')
  SELECT jsonb_build_object('me', me.id, 'owner', me.is_owner,
    'keys', coalesce((SELECT jsonb_object_agg(h.key, h.s) FROM held h), '{}'::jsonb),
    'mine', coalesce((SELECT jsonb_agg(e.id) FROM public.app_hr_employees e WHERE me.id IS NOT NULL AND e.user_id = me.id), '[]'::jsonb),
    'team', CASE WHEN EXISTS (SELECT 1 FROM held WHERE held.s = 'team')
                 THEN coalesce((SELECT jsonb_agg(t) FROM app_private.hr_team_ids() t), '[]'::jsonb) END)
  FROM me $$;

-- The checklists' reach: HR's keys and HR's two handoff types, together.
CREATE FUNCTION app_private.hr_case_ctx() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.hr_handoff_reach() || app_private.hr_ctx() $$;

-- Plain lookups in a reach worked out once: no permission check runs here.
CREATE FUNCTION app_private.hr_c_holds(p_ctx jsonb, p_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(p_ctx->'keys'->>p_key, 'none') <> 'none' $$;

CREATE FUNCTION app_private.hr_c_is_me(p_ctx jsonb, p_employee uuid) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_employee IS NOT NULL AND coalesce(p_ctx->'mine' ? p_employee::text, false) $$;

-- As app_private.hr_sees: own is the caller's own record, team hr_team_ids, all everyone.
CREATE FUNCTION app_private.hr_c_sees(p_ctx jsonb, p_key text, p_employee uuid) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE coalesce(p_ctx->'keys'->>p_key, 'none')
           WHEN 'all' THEN true
           WHEN 'own' THEN p_employee IS NOT NULL AND coalesce(p_ctx->'mine' ? p_employee::text, false)
           WHEN 'team' THEN p_employee IS NOT NULL AND coalesce(p_ctx->'team' ? p_employee::text, false)
           ELSE false END $$;

-- The employees a key reaches, for `employee_id = ANY (ids)`: NULL for everyone, empty for no one.
CREATE FUNCTION app_private.hr_c_ids(p_ctx jsonb, p_key text) RETURNS uuid[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE coalesce(p_ctx->'keys'->>p_key, 'none')
           WHEN 'all' THEN NULL
           WHEN 'own' THEN ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(coalesce(p_ctx->'mine', '[]'::jsonb)) x)
           WHEN 'team' THEN ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(coalesce(p_ctx->'team', '[]'::jsonb)) x)
           ELSE '{}'::uuid[] END $$;

CREATE FUNCTION app_private.hr_c_mine(p_ctx jsonb) RETURNS uuid[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(coalesce(p_ctx->'mine', '[]'::jsonb)) x) $$;

-- ---------------------------------------------------------------- JSON, with the reach passed in
CREATE FUNCTION app_private.hr_employee_json(e public.app_hr_employees, p_ctx jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', e.id, 'employee_number', e.employee_number, 'name', app_private.hr_name(e),
    'name_ar', e.name_ar, 'name_en', e.name_en, 'employer', e.employer, 'job_title', e.job_title, 'department', e.department,
    'email', e.email, 'phone', e.phone, 'status', e.status, 'manager', app_private.hr_brief(e.manager_id),
    'has_sign_in', e.user_id IS NOT NULL, 'service_start', app_private.hr_service_start(e.id), 'version', e.version,
    'is_me', app_private.hr_c_is_me(p_ctx, e.id)) $$;

CREATE OR REPLACE FUNCTION app_private.hr_employee_json(e public.app_hr_employees) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.hr_employee_json(e, app_private.hr_ctx()) $$;

-- A line manager approves dates and sees only whether a leave draws from the annual balance; the
-- employee and HR's checkers see it in full (as app_private.hr_leave_full).
CREATE FUNCTION app_private.hr_leave_json(r public.app_hr_leave_requests, p_ctx jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t public.app_hr_leave_types; mine boolean := app_private.hr_c_is_me(p_ctx, r.employee_id);
  val boolean := app_private.hr_c_holds(p_ctx, 'hr.leave.validate'); v_full boolean; today date := app_private.gw_today(); v_out jsonb;
BEGIN
  v_full := mine OR val;
  SELECT * INTO t FROM public.app_hr_leave_types WHERE key = r.type_key;
  v_out := jsonb_build_object('id', r.id, 'employee', app_private.hr_brief(r.employee_id),
    'category', CASE WHEN t.balance THEN 'annual' ELSE 'other' END,
    'starts_on', r.starts_on, 'ends_on', r.ends_on, 'days', r.days, 'status', r.status,
    'requested_at', r.requested_at, 'approved_by', app_private.person_json(r.approved_by), 'approved_at', r.approved_at,
    'validated_by', app_private.person_json(r.validated_by), 'validated_at', r.validated_at,
    'closed_at', r.closed_at, 'version', r.version, 'full', v_full,
    'can', jsonb_build_object(
      'approve', r.status = 'requested' AND NOT mine AND app_private.hr_c_sees(p_ctx, 'hr.leave.approve', r.employee_id),
      'reject', NOT mine AND ((r.status = 'requested' AND app_private.hr_c_sees(p_ctx, 'hr.leave.approve', r.employee_id))
                OR (r.status IN ('requested', 'approved') AND val)),
      'validate', r.status = 'approved' AND NOT mine AND val,
      'cancel', (r.status IN ('requested', 'approved') AND mine AND r.starts_on > today)
                OR (r.status IN ('requested', 'approved', 'validated') AND NOT mine AND val)));
  IF v_full THEN
    v_out := v_out || jsonb_build_object('type_key', r.type_key, 'type_name_ar', t.name_ar, 'type_name_en', t.name_en, 'pay', t.pay,
      'pay_split', r.pay_split, 'event_date', r.event_date, 'reason', r.reason, 'warnings', r.warnings, 'close_reason', r.close_reason,
      'files', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'file_id', x.file_id, 'name', f.original_name) ORDER BY x.added_at)
        FROM public.app_hr_files x JOIN public.files f ON f.id = x.file_id
        WHERE x.entity = 'leave' AND x.entity_id = r.id AND x.removed_at IS NULL), '[]'::jsonb));
  END IF;
  RETURN v_out;
END $$;

CREATE OR REPLACE FUNCTION app_private.hr_leave_json(r public.app_hr_leave_requests) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN app_private.hr_leave_json(r, app_private.hr_ctx());
END $$;

CREATE FUNCTION app_private.hr_time_json(x public.app_hr_time_entries, p_ctx jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', x.id, 'employee', app_private.hr_brief(x.employee_id), 'work_date', x.work_date, 'kind', x.kind,
    'minutes', x.minutes, 'original_minutes', x.original_minutes, 'note', x.note, 'status', x.status,
    'project', CASE WHEN x.project_id IS NULL THEN NULL ELSE jsonb_build_object('id', x.project_id, 'name', app_private.hr_project_name(x.project_id)) END,
    'recorded_by', app_private.person_json(x.recorded_by), 'recorded_at', x.recorded_at,
    'decided_by', app_private.person_json(x.decided_by), 'decided_at', x.decided_at, 'decision_note', x.decision_note, 'version', x.version,
    'corrections', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'from_minutes', c.from_minutes, 'to_minutes', c.to_minutes,
        'reason', c.reason, 'status', c.status, 'requested_by', app_private.person_json(c.requested_by), 'requested_at', c.requested_at,
        'decided_by', app_private.person_json(c.decided_by), 'decided_at', c.decided_at, 'decision_note', c.decision_note) ORDER BY c.requested_at)
      FROM public.app_hr_time_corrections c WHERE c.entry_id = x.id), '[]'::jsonb),
    'can', jsonb_build_object(
      'decide', x.status = 'recorded' AND NOT app_private.hr_c_is_me(p_ctx, x.employee_id) AND app_private.hr_c_sees(p_ctx, 'hr.time.approve', x.employee_id),
      'correct', app_private.hr_c_is_me(p_ctx, x.employee_id) OR app_private.hr_c_sees(p_ctx, 'hr.time.approve', x.employee_id))) $$;

CREATE OR REPLACE FUNCTION app_private.hr_time_json(x public.app_hr_time_entries) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.hr_time_json(x, app_private.hr_ctx()) $$;

CREATE FUNCTION app_private.hr_job_json(j public.app_hr_jobs, p_ctx jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', j.id, 'number', j.number, 'title_ar', j.title_ar, 'title_en', j.title_en,
    'title', coalesce(nullif(btrim(j.title_ar), ''), j.title_en), 'department', j.department,
    'project', CASE WHEN j.project_id IS NULL THEN NULL ELSE jsonb_build_object('id', j.project_id, 'name', app_private.hr_project_name(j.project_id)) END,
    'start_date', j.start_date, 'headcount', j.headcount, 'budget', to_char(j.budget, 'FM999999999990.00'), 'justification', j.justification,
    'status', j.status, 'requested_by', app_private.person_json(j.requested_by), 'submitted_at', j.submitted_at,
    'decided_by', app_private.person_json(j.decided_by), 'decided_at', j.decided_at, 'decision_note', j.decision_note,
    'filled', (SELECT count(*)::int FROM public.app_hr_employment_periods p WHERE p.job_id = j.id AND p.ends_on IS NULL),
    'joining', (SELECT count(*)::int FROM public.app_hr_cases c WHERE c.job_id = j.id AND c.kind = 'joining' AND c.status = 'open'),
    'version', j.version,
    'can', jsonb_build_object(
      'edit', j.status IN ('draft', 'rejected') AND (j.requested_by = k.me OR k.approve),
      'submit', j.status IN ('draft', 'rejected') AND (j.requested_by = k.me OR k.approve),
      'decide', j.status = 'submitted' AND k.approve AND (j.requested_by IS DISTINCT FROM k.me OR k.owner),
      'close', j.status IN ('draft', 'submitted', 'approved', 'rejected') AND (j.requested_by = k.me OR k.approve)))
  FROM (SELECT (p_ctx->>'me')::uuid AS me, coalesce((p_ctx->>'owner')::boolean, false) AS owner,
               app_private.hr_c_holds(p_ctx, 'hr.jobs.approve') AS approve) k $$;

CREATE OR REPLACE FUNCTION app_private.hr_job_json(j public.app_hr_jobs) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.hr_job_json(j, app_private.hr_ctx()) $$;

-- The item's reader comes from the reach when the caller passes one; handoff flags only from a reach that has them.
CREATE OR REPLACE FUNCTION app_private.hr_task_json(t public.app_hr_case_tasks, p_reach jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', t.id, 'key', t.key, 'title_ar', t.title_ar, 'title_en', t.title_en, 'required', t.required,
    'needs_evidence', t.needs_evidence, 'link', t.link, 'owner', app_private.person_json(t.owner_user_id), 'due_on', t.due_on,
    'done_by', app_private.person_json(t.done_by), 'done_at', t.done_at, 'note', t.note, 'round', t.round, 'version', t.version,
    'mine', t.owner_user_id IS NOT NULL AND t.owner_user_id = coalesce((p_reach->>'me')::uuid, app_private.hr_actor()),
    'files', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'file_id', x.file_id, 'name', f.original_name) ORDER BY x.added_at)
      FROM public.app_hr_files x JOIN public.files f ON f.id = x.file_id
      WHERE x.entity = 'task' AND x.entity_id = t.id AND x.removed_at IS NULL), '[]'::jsonb))
  || app_private.hr_task_state(t, CASE WHEN p_reach ? 'types' THEN p_reach END) $$;

-- R19-B-2: whoever does not run checklists (an item's owner) reads only the checklist's kind, date and
-- person and their own items, without what Legal or Team & Access answered. Terms summaries follow the
-- terms file's rule: hr.people.sensitive, or whoever added them. p_reach: the reach worked out once by
-- the list (app_private.hr_case_ctx), or here.
CREATE OR REPLACE FUNCTION app_private.hr_case_json(c public.app_hr_cases, p_reach jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH rr AS MATERIALIZED (
    SELECT CASE WHEN p_reach ? 'keys' AND p_reach ? 'types' THEN p_reach ELSE app_private.hr_case_ctx() END AS r),
  who AS MATERIALIZED (
    SELECT rr.r, (rr.r->>'me')::uuid AS me, app_private.hr_c_holds(rr.r, 'hr.cases.manage') AS manage,
           app_private.hr_c_holds(rr.r, 'hr.people.sensitive') AS sens FROM rr),
  tasks AS (
    SELECT app_private.hr_task_json(t, (SELECT r FROM rr)) j, t.required, t.sort, t.created_at, t.owner_user_id
      FROM public.app_hr_case_tasks t WHERE t.case_id = c.id)
  SELECT CASE WHEN NOT who.manage THEN
    jsonb_build_object('id', c.id, 'kind', c.kind, 'employee', app_private.hr_brief(c.employee_id), 'target_date', c.target_date,
      'status', c.status, 'version', c.version, 'limited', true, 'terms', '[]'::jsonb,
      'tasks', coalesce((SELECT jsonb_agg(tasks.j - 'handoff' ORDER BY tasks.sort, tasks.created_at) FROM tasks
                          WHERE tasks.owner_user_id IS NOT NULL AND tasks.owner_user_id = who.me), '[]'::jsonb))
  ELSE jsonb_build_object('id', c.id, 'kind', c.kind, 'employee', app_private.hr_brief(c.employee_id),
    'job', (SELECT app_private.hr_job_json(j, who.r) FROM public.app_hr_jobs j WHERE j.id = c.job_id),
    'target_date', c.target_date, 'reason', c.reason, 'contested', c.contested, 'note', c.note, 'status', c.status,
    'closed_by', app_private.person_json(c.closed_by), 'closed_at', c.closed_at, 'close_reason', c.close_reason,
    'created_by', app_private.person_json(c.created_by), 'created_at', c.created_at, 'version', c.version,
    'tasks', coalesce((SELECT jsonb_agg(tasks.j ORDER BY tasks.sort, tasks.created_at) FROM tasks), '[]'::jsonb),
    'open_required', (SELECT count(*)::int FROM tasks WHERE tasks.required AND NOT (tasks.j->>'done')::boolean),
    'ready', c.status = 'open' AND NOT EXISTS (SELECT 1 FROM tasks WHERE tasks.required AND NOT (tasks.j->>'done')::boolean),
    'terms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'version', t.version, 'effective_from', t.effective_from,
        'summary_ar', CASE WHEN who.sens OR t.created_by = who.me THEN t.summary_ar END,
        'summary_en', CASE WHEN who.sens OR t.created_by = who.me THEN t.summary_en END, 'created_at', t.created_at,
        'file_id', CASE WHEN who.sens OR t.created_by = who.me THEN t.file_id END,
        'review', (SELECT jsonb_build_object('id', h.id, 'status', h.status, 'outcome', h.outcome, 'answer', h.answer, 'answered_mode', h.answered_mode,
             'refusal_code', h.refusal_code, 'reason', h.reason)
             || (app_private.hr_handoff_can(h, who.r) - 'can_answer')
           FROM public.app_handoffs h WHERE h.type = 'hr_terms_review' AND h.source_table = 'app_hr_cases' AND h.source_id = c.id
            AND h.source_version = t.version ORDER BY h.opened_at DESC LIMIT 1)) ORDER BY t.version DESC)
      FROM public.app_hr_terms t WHERE t.case_id = c.id), '[]'::jsonb)) END
  FROM who $$;

-- ---------------------------------------------------------------- R19-B-2: items go to people who see them
-- Who sees a checklist item given to them: system owners, and whoever holds in HR the key that runs
-- checklists (hr.cases.manage) or one that opens My HR (hr.leave.request, hr.time.record). For every
-- person at once, with the roles of app_private.user_role_ids: an active membership's roles, and the
-- workspace's default role for every active person not removed from it.
CREATE FUNCTION app_private.hr_item_owner_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH w AS MATERIALIZED (SELECT x.id, x.default_role_id FROM public.app_workspaces x WHERE x.id = app_private.workspace_of_kind('hr')),
  keyed AS MATERIALIZED (
    SELECT DISTINCT rp.role_id FROM public.app_workspace_role_permissions rp
     WHERE rp.permission_key IN ('hr.cases.manage', 'hr.leave.request', 'hr.time.record') AND rp.scope IN ('own', 'team', 'all'))
  SELECT coalesce(array_agg(DISTINCT p.id), '{}'::uuid[]) FROM (
    SELECT m.user_id AS id FROM public.app_workspace_members m JOIN w ON w.id = m.workspace_id
      JOIN public.app_workspace_member_roles mr ON mr.member_id = m.id JOIN public.users u ON u.id = m.user_id AND u.is_active
     WHERE m.status = 'active' AND mr.role_id IN (SELECT role_id FROM keyed)
    UNION ALL
    SELECT u.id FROM public.users u JOIN w ON w.default_role_id IN (SELECT role_id FROM keyed)
     WHERE u.is_active AND NOT EXISTS (SELECT 1 FROM public.app_workspace_members m WHERE m.workspace_id = w.id AND m.user_id = u.id AND m.status <> 'active')
    UNION ALL
    SELECT o.user_id FROM public.app_system_owners o JOIN public.users u ON u.id = o.user_id AND u.is_active) p $$;

-- An item is given only to someone who will see it, whichever function gives it.
CREATE FUNCTION app_private.hr_task_owner_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NEW.owner_user_id IS NULL OR (TG_OP = 'UPDATE' AND NEW.owner_user_id IS NOT DISTINCT FROM OLD.owner_user_id) THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM unnest(ARRAY['hr.cases.manage', 'hr.leave.request', 'hr.time.record']) k
                  WHERE app_private.user_scope(app_private.workspace_of_kind('hr'), NEW.owner_user_id, k) <> 'none') THEN
    RAISE EXCEPTION 'owner_cannot_see: give them a role in HR that opens My HR, or pick someone who has one' USING ERRCODE = 'WS422';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_hr_case_tasks_owner_guard BEFORE INSERT OR UPDATE OF owner_user_id ON public.app_hr_case_tasks
  FOR EACH ROW EXECUTE FUNCTION app_private.hr_task_owner_guard();

-- People who can be picked: sign-ins to link, owners of checklist items (sees_items: they will see one).
CREATE OR REPLACE FUNCTION public.app_hr_staff() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); cx jsonb := app_private.hr_ctx();
BEGIN
  IF NOT (app_private.hr_c_holds(cx, 'hr.people.manage') OR app_private.hr_c_holds(cx, 'hr.cases.manage')) THEN
    RAISE EXCEPTION 'permission_required: hr.people.manage' USING ERRCODE = 'WS403';
  END IF;
  RETURN coalesce((WITH seers AS MATERIALIZED (SELECT app_private.hr_item_owner_ids() AS ids)
    SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name_ar, 'name_en', u.name_en, 'email', u.email,
      'employee_id', (SELECT e.id FROM public.app_hr_employees e WHERE e.user_id = u.id),
      'sees_items', u.id = ANY (seers.ids)) ORDER BY coalesce(nullif(u.name_ar, ''), u.name_en))
    FROM public.users u CROSS JOIN seers WHERE u.is_active), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------- people (R19-B-1, R19-U-3)
CREATE OR REPLACE FUNCTION public.app_hr_people(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); cx jsonb := app_private.hr_ctx(); f jsonb := coalesce(p_filters, '{}'::jsonb);
  q text := lower(app_private.hr_text(f->>'q', 80)); st text := app_private.hr_text(f->>'status', 20); v_every boolean; v_ids uuid[];
BEGIN
  -- The list opens for the People page's keys; manage, sensitive and health see everyone, as the person page lets them.
  v_every := app_private.hr_c_holds(cx, 'hr.people.manage') OR app_private.hr_c_holds(cx, 'hr.people.sensitive')
          OR app_private.hr_c_holds(cx, 'hr.people.health');
  IF NOT (v_every OR app_private.hr_c_holds(cx, 'hr.people.view')) THEN
    RAISE EXCEPTION 'permission_required: hr.people.view' USING ERRCODE = 'WS403';
  END IF;
  v_ids := CASE WHEN v_every THEN NULL ELSE app_private.hr_c_ids(cx, 'hr.people.view') END;
  RETURN jsonb_build_object('people', coalesce((SELECT jsonb_agg(app_private.hr_employee_json(e, cx) ORDER BY upper(e.employee_number))
      FROM public.app_hr_employees e
     WHERE (v_ids IS NULL OR e.id = ANY (v_ids))
       AND (st IS NULL OR e.status = st) AND (st IS NOT NULL OR e.status <> 'left' OR coalesce((f->>'include_left')::boolean, false))
       AND (q IS NULL OR lower(concat_ws(' ', e.employee_number, e.name_ar, e.name_en, e.job_title, e.department, e.email, e.phone)) LIKE '%' || q || '%')), '[]'::jsonb),
    'can', jsonb_build_object('manage', app_private.hr_c_holds(cx, 'hr.people.manage'), 'sensitive', app_private.hr_c_holds(cx, 'hr.people.sensitive'),
      'cases', app_private.hr_c_holds(cx, 'hr.cases.manage')));
END $$;

CREATE OR REPLACE FUNCTION public.app_hr_person(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); cx jsonb := app_private.hr_ctx(); e public.app_hr_employees; s public.app_hr_sensitive; v_out jsonb;
  sens boolean; health boolean; manage boolean; mine boolean;
BEGIN
  sens := app_private.hr_c_holds(cx, 'hr.people.sensitive'); health := app_private.hr_c_holds(cx, 'hr.people.health');
  manage := app_private.hr_c_holds(cx, 'hr.people.manage');
  SELECT * INTO e FROM public.app_hr_employees WHERE id = p_id;
  -- Whoever may not see the person learns nothing, not even that the record exists. Health papers hang on
  -- the record, so their key opens every record, as the People list does (R19-U-3).
  IF e.id IS NULL OR NOT (app_private.hr_c_sees(cx, 'hr.people.view', e.id) OR manage OR sens OR health) THEN
    RAISE EXCEPTION 'not_found: employee' USING ERRCODE = 'WS404';
  END IF;
  mine := app_private.hr_c_is_me(cx, e.id);
  v_out := app_private.hr_employee_json(e, cx) || jsonb_build_object(
    'notes', CASE WHEN manage THEN e.notes END,
    'sign_in', CASE WHEN manage THEN app_private.person_json(e.user_id) END,
    'periods', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'starts_on', p.starts_on, 'ends_on', p.ends_on, 'employer', p.employer,
        'contract_type', p.contract_type, 'job', (SELECT jsonb_build_object('id', j.id, 'number', j.number, 'title', coalesce(j.title_ar, j.title_en)) FROM public.app_hr_jobs j WHERE j.id = p.job_id))
        ORDER BY p.starts_on) FROM public.app_hr_employment_periods p WHERE p.employee_id = e.id), '[]'::jsonb),
    'assignments', coalesce((SELECT jsonb_agg(app_private.hr_assignment_json(a) ORDER BY a.from_date DESC)
        FROM public.app_hr_assignments a WHERE a.employee_id = e.id AND a.status <> 'cancelled'), '[]'::jsonb),
    'leave', coalesce((SELECT jsonb_agg(app_private.hr_leave_json(r, cx) ORDER BY r.starts_on DESC) FROM (
        SELECT * FROM public.app_hr_leave_requests r WHERE r.employee_id = e.id ORDER BY r.starts_on DESC LIMIT 40) r), '[]'::jsonb),
    'balance', CASE WHEN e.status IN ('active', 'leaving') THEN app_private.hr_balance_json(e.id, app_private.gw_today()) END,
    'cases', CASE WHEN app_private.hr_c_holds(cx, 'hr.cases.manage') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind,
        'status', c.status, 'target_date', c.target_date) ORDER BY c.created_at DESC) FROM public.app_hr_cases c WHERE c.employee_id = e.id), '[]'::jsonb) END,
    -- Only the kinds of file the reader may open are listed at all.
    'files', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'file_id', x.file_id, 'kind', x.kind, 'name', f.original_name,
        'added_at', x.added_at, 'added_by', app_private.person_json(x.added_by)) ORDER BY x.added_at DESC)
        FROM public.app_hr_files x JOIN public.files f ON f.id = x.file_id
       WHERE x.entity = 'employee' AND x.entity_id = e.id AND x.removed_at IS NULL
         AND CASE x.kind WHEN 'health' THEN health ELSE sens END), '[]'::jsonb),
    'can', jsonb_build_object('edit', manage, 'sensitive', sens, 'health', health,
      'cases', app_private.hr_c_holds(cx, 'hr.cases.manage'), 'assign', app_private.hr_c_holds(cx, 'hr.assignments.manage'),
      'leave_for', app_private.hr_c_holds(cx, 'hr.leave.validate') AND NOT mine, 'history', app_private.hr_c_holds(cx, 'hr.history.view')),
    'owners_open_files', true);
  IF sens THEN
    SELECT * INTO s FROM public.app_hr_sensitive WHERE employee_id = e.id;
    v_out := v_out || jsonb_build_object('sensitive', jsonb_build_object('basic_salary', to_char(s.basic_salary, 'FM999999999990.00'),
      'allowances', coalesce(s.allowances, '[]'::jsonb), 'bank_name', s.bank_name, 'iban', s.iban, 'id_type', s.id_type,
      'id_number', s.id_number, 'id_expiry', s.id_expiry, 'nationality', s.nationality, 'version', coalesce(s.version, 0),
      'terms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'version', t.version, 'case_id', t.case_id, 'file_id', t.file_id,
          'effective_from', t.effective_from, 'summary_ar', t.summary_ar, 'summary_en', t.summary_en, 'created_at', t.created_at) ORDER BY t.version DESC)
        FROM public.app_hr_terms t WHERE t.employee_id = e.id), '[]'::jsonb)));
  END IF;
  RETURN v_out;
END $$;

-- ---------------------------------------------------------------- jobs and checklists (R19-B-1, R19-B-2)
CREATE OR REPLACE FUNCTION public.app_hr_jobs(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); cx jsonb := app_private.hr_ctx(); v_all boolean;
  st text := app_private.hr_text(coalesce(p_filters, '{}'::jsonb)->>'status', 20);
BEGIN
  v_all := app_private.hr_c_holds(cx, 'hr.jobs.approve') OR app_private.hr_c_holds(cx, 'hr.cases.manage');
  IF NOT (v_all OR app_private.hr_c_holds(cx, 'hr.jobs.request')) THEN RAISE EXCEPTION 'permission_required: hr.jobs.request' USING ERRCODE = 'WS403'; END IF;
  RETURN jsonb_build_object('jobs', coalesce((SELECT jsonb_agg(app_private.hr_job_json(j, cx) ORDER BY j.created_at DESC) FROM public.app_hr_jobs j
      WHERE (v_all OR coalesce(j.requested_by = me, false)) AND (st IS NULL OR j.status = st)), '[]'::jsonb),
    'can', jsonb_build_object('request', app_private.hr_c_holds(cx, 'hr.jobs.request') OR app_private.hr_c_holds(cx, 'hr.jobs.approve'),
      'approve', app_private.hr_c_holds(cx, 'hr.jobs.approve')));
END $$;

CREATE OR REPLACE FUNCTION public.app_hr_cases(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.cases.manage'); f jsonb := coalesce(p_filters, '{}'::jsonb);
  st text := coalesce(app_private.hr_text(f->>'status', 20), 'open');
BEGIN
  -- The caller's reach on HR's keys and handoffs is worked out once for the whole list.
  RETURN jsonb_build_object('cases', coalesce((WITH rr AS MATERIALIZED (SELECT app_private.hr_case_ctx() AS r)
      SELECT jsonb_agg(app_private.hr_case_json(c, rr.r) ORDER BY c.target_date, c.created_at) FROM public.app_hr_cases c CROSS JOIN rr
      WHERE (st = 'all' OR c.status = st) AND (f->>'kind' IS NULL OR c.kind = f->>'kind')
        AND (app_private.hr_uuid(f->>'employee_id') IS NULL OR c.employee_id = app_private.hr_uuid(f->>'employee_id'))), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.app_hr_case(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); c public.app_hr_cases; rx jsonb; manage boolean;
BEGIN
  SELECT * INTO c FROM public.app_hr_cases WHERE id = p_id;
  rx := app_private.hr_case_ctx();
  manage := app_private.hr_c_holds(rx, 'hr.cases.manage');
  -- The checklist is for HR; the owner of one of its items reads that item (app_private.hr_case_json).
  IF c.id IS NULL OR NOT (manage OR EXISTS (SELECT 1 FROM public.app_hr_case_tasks t WHERE t.case_id = c.id AND t.owner_user_id = me)) THEN
    RAISE EXCEPTION 'not_found: checklist' USING ERRCODE = 'WS404';
  END IF;
  RETURN app_private.hr_case_json(c, rx) || jsonb_build_object('can', jsonb_build_object('manage', manage, 'terms', manage));
END $$;

-- ---------------------------------------------------------------- R19-B-7: Legal reads ids, terms and dates
-- For Legal's reviewer of that hr_terms_review only (app_private.hr_legal_reviews), for that case and
-- version, while the review is with Legal; HR's checklist people read it too. HR's free-text checklist
-- note stays in HR. The file then opens through app_files_follow_hr.
CREATE OR REPLACE FUNCTION public.app_hr_terms_for_review(p_handoff uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs; tm public.app_hr_terms; c public.app_hr_cases;
BEGIN
  PERFORM app_private.gw_signed_in();
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff AND type = 'hr_terms_review';
  IF h.id IS NULL OR NOT (app_private.hr_legal_reviews(h.id) OR app_private.hr_holds('hr.cases.manage')) THEN
    RAISE EXCEPTION 'not_found: review' USING ERRCODE = 'WS404';
  END IF;
  SELECT * INTO c FROM public.app_hr_cases WHERE id = h.source_id;
  SELECT * INTO tm FROM public.app_hr_terms WHERE case_id = c.id AND version = h.source_version;
  RETURN jsonb_build_object('handoff_id', h.id, 'case', jsonb_build_object('id', c.id, 'kind', c.kind, 'reason', c.reason,
      'contested', c.contested, 'target_date', c.target_date, 'note', NULL),
    'employee', app_private.hr_brief(c.employee_id) - 'status',
    'employer', (SELECT e.employer FROM public.app_hr_employees e WHERE e.id = c.employee_id),
    'terms', jsonb_build_object('id', tm.id, 'version', tm.version, 'effective_from', tm.effective_from, 'file_id', tm.file_id,
      'file_name', (SELECT f.original_name FROM public.files f WHERE f.id = tm.file_id), 'summary_ar', tm.summary_ar, 'summary_en', tm.summary_en));
END $$;

-- ---------------------------------------------------------------- R19-B-3: kept papers never open through a handoff
-- As 20261111150000, except the last branch: evidence recorded on HR's own handoffs opens to HR's
-- checklist people only while no workspace keeps that file (app_private.file_kept_by). A kept HR paper
-- named as evidence opens by its own row's rule (health papers with hr.people.health, and so on).
CREATE OR REPLACE FUNCTION app_private.hr_file_visible(p_file uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  -- The index lookups come first, so a file that is not HR's costs three probes and no permission check.
  SELECT EXISTS (SELECT 1 FROM public.app_hr_files x WHERE x.file_id = p_file AND x.removed_at IS NULL
      AND CASE x.kind
            WHEN 'health' THEN app_private.hr_holds('hr.people.health')
            WHEN 'evidence' THEN app_private.hr_holds('hr.cases.manage')
            WHEN 'leave' THEN app_private.hr_holds('hr.leave.validate')
            WHEN 'pack' THEN app_private.hr_holds('hr.paypacks.prepare') OR app_private.hr_holds('hr.paypacks.receive')
            ELSE app_private.hr_holds('hr.people.sensitive') END)
    OR EXISTS (SELECT 1 FROM public.app_hr_pay_packs p WHERE p.export_file_id = p_file
      AND (app_private.hr_holds('hr.paypacks.prepare') OR app_private.hr_holds('hr.paypacks.receive')))
    OR EXISTS (SELECT 1 FROM public.app_hr_terms t WHERE t.file_id = p_file AND (app_private.hr_holds('hr.people.sensitive')
      OR EXISTS (SELECT 1 FROM public.app_handoffs h
                  WHERE h.type = 'hr_terms_review' AND h.source_table = 'app_hr_cases' AND h.source_id = t.case_id
                    AND h.source_version = t.version AND app_private.hr_legal_reviews(h.id))))
    OR (EXISTS (SELECT 1 FROM public.app_handoff_files hf JOIN public.app_handoffs h ON h.id = hf.handoff_id
                 WHERE hf.file_id = p_file AND hf.named_as = 'evidence' AND h.type IN ('hr_terms_review', 'hr_access'))
        AND app_private.file_kept_by(p_file) IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.app_hr_files x WHERE x.file_id = p_file)
        AND app_private.hr_holds('hr.cases.manage')) $$;

-- ---------------------------------------------------------------- assignments, availability and cover
CREATE OR REPLACE FUNCTION public.app_hr_assignments(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); cx jsonb := app_private.hr_ctx(); f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_all boolean; v_ids uuid[];
BEGIN
  v_all := app_private.hr_c_holds(cx, 'hr.assignments.manage');
  IF NOT (v_all OR app_private.hr_c_holds(cx, 'hr.availability.view')) THEN RAISE EXCEPTION 'permission_required: hr.assignments.manage' USING ERRCODE = 'WS403'; END IF;
  v_ids := CASE WHEN v_all THEN NULL ELSE app_private.hr_c_ids(cx, 'hr.availability.view') END;
  RETURN jsonb_build_object('assignments', coalesce((SELECT jsonb_agg(app_private.hr_assignment_json(a) ORDER BY a.from_date DESC) FROM public.app_hr_assignments a
      WHERE (v_ids IS NULL OR a.employee_id = ANY (v_ids))
        AND (coalesce((f->>'include_ended')::boolean, false) OR a.status = 'active')
        AND (app_private.hr_uuid(f->>'employee_id') IS NULL OR a.employee_id = app_private.hr_uuid(f->>'employee_id'))
        AND (app_private.hr_uuid(f->>'project_id') IS NULL OR a.project_id = app_private.hr_uuid(f->>'project_id'))), '[]'::jsonb),
    'can', jsonb_build_object('manage', v_all));
END $$;

CREATE OR REPLACE FUNCTION public.app_hr_availability(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.availability.view'); cx jsonb := app_private.hr_ctx();
  f date := coalesce(p_from, app_private.gw_today()); t date; v_ids uuid[];
BEGIN
  t := coalesce(p_to, f + 27);
  IF t < f OR t - f > 92 THEN RAISE EXCEPTION 'dates_invalid: up to three months at a time' USING ERRCODE = 'WS422'; END IF;
  v_ids := app_private.hr_c_ids(cx, 'hr.availability.view');
  RETURN jsonb_build_object('from', f, 'to', t,
    'holidays', coalesce((SELECT jsonb_agg(d ORDER BY d) FROM app_private.hr_holiday_dates(f, t) d), '[]'::jsonb),
    'weekend', app_private.hr_settings()->'weekend',
    'people', coalesce((SELECT jsonb_agg(jsonb_build_object('employee', app_private.hr_brief(e.id), 'manager', app_private.hr_brief(e.manager_id),
        'away', coalesce((SELECT jsonb_agg(jsonb_build_object('from', greatest(r.starts_on, f), 'to', least(r.ends_on, t)) ORDER BY r.starts_on)
          FROM public.app_hr_leave_requests r WHERE r.employee_id = e.id AND r.status IN ('approved', 'validated') AND r.starts_on <= t AND r.ends_on >= f), '[]'::jsonb),
        'assignments', coalesce((SELECT jsonb_agg(app_private.hr_assignment_json(a) ORDER BY a.from_date) FROM public.app_hr_assignments a
          WHERE a.employee_id = e.id AND a.status IN ('active', 'ended') AND a.from_date <= t AND coalesce(a.to_date, t) >= f), '[]'::jsonb))
        ORDER BY upper(e.employee_number))
      FROM public.app_hr_employees e WHERE e.status IN ('active', 'leaving') AND (v_ids IS NULL OR e.id = ANY (v_ids))), '[]'::jsonb),
    'cover', coalesce((SELECT jsonb_agg(jsonb_build_object('id', cv.id, 'status', cv.status, 'note', cv.note, 'version', cv.version,
        'employee', app_private.hr_brief(r.employee_id), 'from', r.starts_on, 'to', r.ends_on, 'assignment', app_private.hr_assignment_json(a),
        'cover_employee', app_private.hr_brief(cv.cover_employee_id), 'decided_by', app_private.person_json(cv.decided_by), 'decided_at', cv.decided_at,
        -- R19-B-5: cover is decided with hr.cover.plan, for the absences its scope reaches.
        'can_decide', app_private.hr_c_sees(cx, 'hr.cover.plan', r.employee_id))
        ORDER BY r.starts_on)
      FROM public.app_hr_cover cv JOIN public.app_hr_leave_requests r ON r.id = cv.leave_request_id JOIN public.app_hr_assignments a ON a.id = cv.assignment_id
      WHERE cv.status <> 'withdrawn' AND r.starts_on <= t AND r.ends_on >= f AND (v_ids IS NULL OR r.employee_id = ANY (v_ids))), '[]'::jsonb),
    'can', jsonb_build_object('cover', app_private.hr_c_holds(cx, 'hr.cover.plan')));
END $$;

CREATE OR REPLACE FUNCTION public.app_hr_cover_decide(p_id uuid, p_version integer, p_status text, p_cover_employee uuid DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.cover.plan'); cx jsonb := app_private.hr_ctx(); cv public.app_hr_cover; r public.app_hr_leave_requests;
BEGIN
  PERFORM app_private.hr_require_on();
  SELECT * INTO cv FROM public.app_hr_cover WHERE id = p_id FOR UPDATE;
  IF cv.id IS NOT NULL THEN SELECT * INTO r FROM public.app_hr_leave_requests WHERE id = cv.leave_request_id; END IF;
  -- R19-B-5: whoever plans cover decides it for the absences their scope reaches, and picks the cover among them.
  IF cv.id IS NULL OR cv.status = 'withdrawn' OR NOT app_private.hr_c_sees(cx, 'hr.cover.plan', r.employee_id) THEN
    RAISE EXCEPTION 'not_found: cover' USING ERRCODE = 'WS404';
  END IF;
  PERFORM app_private.hr_check_version(cv.version, p_version);
  IF p_status NOT IN ('accepted', 'replacement_needed') THEN RAISE EXCEPTION 'invalid_field: status' USING ERRCODE = 'WS422'; END IF;
  IF p_cover_employee IS NOT NULL AND (p_cover_employee = r.employee_id
      OR NOT EXISTS (SELECT 1 FROM public.app_hr_employees WHERE id = p_cover_employee AND status IN ('active', 'leaving'))
      OR NOT app_private.hr_c_sees(cx, 'hr.cover.plan', p_cover_employee)) THEN
    RAISE EXCEPTION 'invalid_field: cover_employee' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_hr_cover SET status = p_status, cover_employee_id = p_cover_employee, note = app_private.hr_text(p_note, 500),
    decided_by = me, decided_at = now(), version = version + 1 WHERE id = cv.id RETURNING * INTO cv;
  PERFORM app_private.hr_log('cover', cv.id, 'cover_' || p_status, r.employee_id, jsonb_build_object('assignment_id', cv.assignment_id,
    'cover_employee_id', p_cover_employee), p_note);
  RETURN to_jsonb(cv);
END $$;

-- ---------------------------------------------------------------- leave and time (R19-B-1)
CREATE OR REPLACE FUNCTION public.app_hr_leave(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); cx jsonb := app_private.hr_ctx(); f jsonb := coalesce(p_filters, '{}'::jsonb);
  val boolean; appr boolean; st text := app_private.hr_text(f->>'status', 20); v_ids uuid[];
BEGIN
  val := app_private.hr_c_holds(cx, 'hr.leave.validate'); appr := app_private.hr_c_holds(cx, 'hr.leave.approve');
  IF NOT (val OR appr) THEN RAISE EXCEPTION 'permission_required: hr.leave.approve' USING ERRCODE = 'WS403'; END IF;
  v_ids := CASE WHEN val THEN NULL ELSE app_private.hr_c_ids(cx, 'hr.leave.approve') END;
  RETURN jsonb_build_object('requests', coalesce((SELECT jsonb_agg(app_private.hr_leave_json(r, cx) ORDER BY r.starts_on) FROM (
      SELECT * FROM public.app_hr_leave_requests r
       WHERE (v_ids IS NULL OR r.employee_id = ANY (v_ids))
         AND (st IS NULL OR r.status = st) AND (st IS NOT NULL OR r.status IN ('requested', 'approved') OR r.ends_on >= app_private.gw_today() - 31)
         AND (app_private.hr_uuid(f->>'employee_id') IS NULL OR r.employee_id = app_private.hr_uuid(f->>'employee_id'))
       ORDER BY r.starts_on LIMIT 300) r), '[]'::jsonb),
    'can', jsonb_build_object('validate', val, 'approve', appr, 'enter_for_others', val));
END $$;

CREATE OR REPLACE FUNCTION public.app_hr_time(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.time.approve'); cx jsonb := app_private.hr_ctx(); f jsonb := coalesce(p_filters, '{}'::jsonb);
  df date := coalesce(app_private.hr_date(f->>'from'), app_private.gw_today() - 31); dt date := coalesce(app_private.hr_date(f->>'to'), app_private.gw_today());
  v_ids uuid[]; v_mine uuid[];
BEGIN
  v_ids := app_private.hr_c_ids(cx, 'hr.time.approve'); v_mine := app_private.hr_c_mine(cx);
  RETURN jsonb_build_object('entries', coalesce((SELECT jsonb_agg(app_private.hr_time_json(x, cx) ORDER BY x.work_date DESC) FROM (
      SELECT * FROM public.app_hr_time_entries x WHERE (v_ids IS NULL OR x.employee_id = ANY (v_ids))
         AND NOT (x.employee_id = ANY (v_mine)) AND x.work_date BETWEEN df AND dt
         AND (f->>'status' IS NULL OR x.status = f->>'status')
         AND (app_private.hr_uuid(f->>'employee_id') IS NULL OR x.employee_id = app_private.hr_uuid(f->>'employee_id'))
       ORDER BY x.work_date DESC LIMIT 500) x), '[]'::jsonb),
    'corrections', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'entry', app_private.hr_time_json(x, cx), 'from_minutes', c.from_minutes,
        'to_minutes', c.to_minutes, 'reason', c.reason, 'requested_at', c.requested_at) ORDER BY c.requested_at)
      FROM public.app_hr_time_corrections c JOIN public.app_hr_time_entries x ON x.id = c.entry_id
      WHERE c.status = 'requested' AND (v_ids IS NULL OR x.employee_id = ANY (v_ids)) AND NOT (x.employee_id = ANY (v_mine))), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------- My HR and Today (R19-B-1, B-4, B-5, B-6)
CREATE OR REPLACE FUNCTION public.app_hr_my() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); cx jsonb := app_private.hr_ctx(); e public.app_hr_employees;
BEGIN
  SELECT * INTO e FROM public.app_hr_employees WHERE user_id = me;
  RETURN jsonb_build_object(
    'employee', CASE WHEN e.id IS NULL THEN NULL ELSE app_private.hr_employee_json(e, cx) END,
    'balance', CASE WHEN e.status IN ('active', 'leaving') THEN app_private.hr_balance_json(e.id, app_private.gw_today()) END,
    'leave', coalesce((SELECT jsonb_agg(app_private.hr_leave_json(r, cx) ORDER BY r.starts_on DESC) FROM (
        SELECT * FROM public.app_hr_leave_requests r WHERE r.employee_id = e.id ORDER BY r.starts_on DESC LIMIT 40) r), '[]'::jsonb),
    'time', coalesce((SELECT jsonb_agg(app_private.hr_time_json(x, cx) ORDER BY x.work_date DESC) FROM public.app_hr_time_entries x
        WHERE x.employee_id = e.id AND x.work_date >= app_private.gw_today() - 45), '[]'::jsonb),
    'assignments', coalesce((SELECT jsonb_agg(app_private.hr_assignment_json(a) ORDER BY a.from_date) FROM public.app_hr_assignments a
        WHERE a.employee_id = e.id AND a.status = 'active' AND coalesce(a.to_date, app_private.gw_today()) >= app_private.gw_today()), '[]'::jsonb),
    -- Checklist items someone gave this person to do.
    'tasks', coalesce((SELECT jsonb_agg(app_private.hr_task_json(t, cx) || jsonb_build_object('case', jsonb_build_object('id', c.id, 'kind', c.kind,
          'target_date', c.target_date, 'employee', app_private.hr_brief(c.employee_id))) ORDER BY t.due_on NULLS LAST)
        FROM public.app_hr_case_tasks t JOIN public.app_hr_cases c ON c.id = t.case_id
        WHERE t.owner_user_id = me AND t.status = 'open' AND t.link = 'none' AND c.status = 'open'), '[]'::jsonb),
    'can', jsonb_build_object('leave', app_private.hr_c_holds(cx, 'hr.leave.request') AND e.id IS NOT NULL,
      'time', app_private.hr_c_holds(cx, 'hr.time.record') AND e.id IS NOT NULL));
END $$;

CREATE OR REPLACE FUNCTION public.app_hr_today() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); cx jsonb := app_private.hr_ctx(); today date := app_private.gw_today(); v_out jsonb := '{}'::jsonb;
  v_access boolean := app_private.handoff_side('hr_access', 'to'); v_mine uuid[]; v_ids uuid[];
BEGIN
  -- R19-B-6: Team & Access's holders of users.invite open Today for the access requests waiting for them.
  IF NOT (app_private.hr_c_holds(cx, 'hr.today.view') OR v_access) THEN
    RAISE EXCEPTION 'permission_required: hr.today.view' USING ERRCODE = 'WS403';
  END IF;
  v_mine := app_private.hr_c_mine(cx);
  IF app_private.hr_c_holds(cx, 'hr.leave.approve') THEN
    v_ids := app_private.hr_c_ids(cx, 'hr.leave.approve');
    v_out := v_out || jsonb_build_object('leave_to_approve', (SELECT count(*)::int FROM public.app_hr_leave_requests r WHERE r.status = 'requested'
      AND NOT (r.employee_id = ANY (v_mine)) AND (v_ids IS NULL OR r.employee_id = ANY (v_ids))));
  END IF;
  IF app_private.hr_c_holds(cx, 'hr.leave.validate') THEN
    v_out := v_out || jsonb_build_object('leave_to_validate', (SELECT count(*)::int FROM public.app_hr_leave_requests r WHERE r.status = 'approved'
      AND NOT (r.employee_id = ANY (v_mine))));
  END IF;
  IF app_private.hr_c_holds(cx, 'hr.time.approve') THEN
    v_ids := app_private.hr_c_ids(cx, 'hr.time.approve');
    v_out := v_out || jsonb_build_object('time_to_approve', (SELECT count(*)::int FROM public.app_hr_time_entries x WHERE x.status = 'recorded'
      AND NOT (x.employee_id = ANY (v_mine)) AND (v_ids IS NULL OR x.employee_id = ANY (v_ids)))
      + (SELECT count(*)::int FROM public.app_hr_time_corrections c JOIN public.app_hr_time_entries x ON x.id = c.entry_id WHERE c.status = 'requested'
      AND NOT (x.employee_id = ANY (v_mine)) AND (v_ids IS NULL OR x.employee_id = ANY (v_ids))));
  END IF;
  IF app_private.hr_c_holds(cx, 'hr.jobs.approve') THEN
    v_out := v_out || jsonb_build_object('jobs_to_approve', (SELECT count(*)::int FROM public.app_hr_jobs j WHERE j.status = 'submitted'
      AND (j.requested_by IS DISTINCT FROM me OR coalesce((cx->>'owner')::boolean, false))));
  END IF;
  IF app_private.hr_c_holds(cx, 'hr.cases.manage') THEN
    v_out := v_out || jsonb_build_object('cases_open', (SELECT count(*)::int FROM public.app_hr_cases WHERE status = 'open'),
      'tasks_overdue', (SELECT count(*)::int FROM public.app_hr_case_tasks t JOIN public.app_hr_cases c ON c.id = t.case_id
        WHERE c.status = 'open' AND t.status = 'open' AND t.due_on < today),
      -- R19-B-4: an open checklist whose newest terms version's newest review asked for changes or was refused.
      'reviews_back', (SELECT count(*)::int FROM public.app_hr_cases c
        CROSS JOIN LATERAL (SELECT h.status, h.outcome, h.answered_mode, h.source_version FROM public.app_handoffs h
            WHERE h.type = 'hr_terms_review' AND h.source_table = 'app_hr_cases' AND h.source_id = c.id
            ORDER BY h.source_version DESC, h.opened_at DESC LIMIT 1) h
        WHERE c.status = 'open' AND h.source_version = (SELECT max(t.version) FROM public.app_hr_terms t WHERE t.case_id = c.id)
          AND (h.status = 'refused' OR (h.status = 'answered' AND h.outcome = 'changes_required' AND h.answered_mode IS DISTINCT FROM 'manual'))));
  END IF;
  IF app_private.hr_c_holds(cx, 'hr.paypacks.receive') THEN
    v_out := v_out || jsonb_build_object('packs_to_receive', (SELECT count(*)::int FROM public.app_hr_pay_packs p WHERE p.status = 'frozen' AND p.frozen_by IS DISTINCT FROM me));
  END IF;
  IF app_private.hr_c_holds(cx, 'hr.cover.plan') THEN
    v_ids := app_private.hr_c_ids(cx, 'hr.cover.plan');
    v_out := v_out || jsonb_build_object('cover_needed', (SELECT count(*)::int FROM public.app_hr_cover cv
      JOIN public.app_hr_leave_requests r ON r.id = cv.leave_request_id WHERE cv.status = 'needed' AND (v_ids IS NULL OR r.employee_id = ANY (v_ids))));
  END IF;
  IF app_private.hr_c_holds(cx, 'hr.people.sensitive') THEN
    v_out := v_out || jsonb_build_object('ids_expiring', (SELECT count(*)::int FROM public.app_hr_sensitive s JOIN public.app_hr_employees e ON e.id = s.employee_id
      WHERE e.status <> 'left' AND s.id_expiry IS NOT NULL AND s.id_expiry <= today + 60));
  END IF;
  IF v_access THEN
    -- The receiving key's reach, worked out once for the count.
    v_out := v_out || jsonb_build_object('access_requests', (WITH rr AS MATERIALIZED (SELECT app_private.hr_handoff_reach() AS r)
      SELECT count(*)::int FROM public.app_handoffs h CROSS JOIN rr WHERE h.type = 'hr_access' AND h.status IN ('open', 'accepted')
        AND app_private.hr_reached(h, rr.r, 'to')));
  END IF;
  RETURN v_out || jsonb_build_object('my_tasks', (SELECT count(*)::int FROM public.app_hr_case_tasks t JOIN public.app_hr_cases c ON c.id = t.case_id
      WHERE t.owner_user_id = me AND t.status = 'open' AND t.link = 'none' AND c.status = 'open'),
    'my_leave_waiting', (SELECT count(*)::int FROM public.app_hr_leave_requests r WHERE r.employee_id = ANY (v_mine) AND r.status = 'requested'),
    'today', today, 'enabled', app_private.workspace_on('hr'));
END $$;

REVOKE ALL ON FUNCTION app_private.hr_ctx(), app_private.hr_case_ctx(), app_private.hr_c_holds(jsonb, text), app_private.hr_c_is_me(jsonb, uuid),
  app_private.hr_c_sees(jsonb, text, uuid), app_private.hr_c_ids(jsonb, text), app_private.hr_c_mine(jsonb),
  app_private.hr_employee_json(public.app_hr_employees, jsonb), app_private.hr_leave_json(public.app_hr_leave_requests, jsonb),
  app_private.hr_time_json(public.app_hr_time_entries, jsonb), app_private.hr_job_json(public.app_hr_jobs, jsonb),
  app_private.hr_item_owner_ids(), app_private.hr_task_owner_guard()
  FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- HR, corrections from the parent's rechecks of cd3da38 (round R23; docs/hr.md).
--
-- R23-B-1  Nobody decides cover for their own absence: HR's "team" includes the caller's own record, so the
--          cover key at 'team' reached a line manager's own leave. Deciding (own_request), Availability's
--          can_decide and Today's needs-cover count leave out the caller's own records, as the leave rules do.
-- R23-U-2  Availability says per person whether the reader may name them as cover (can_cover, the same
--          hr.cover.plan reach the decision checks), and a cover person outside that reach is refused with
--          its own code (cover_not_reached) instead of a bare invalid_field.
--
-- Replaces three functions of 20261111163000 with the same signatures. No table, data or key changes.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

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
        -- R23-U-2: whether the reader may name this person as cover (the reach app_hr_cover_decide checks).
        'can_cover', app_private.hr_c_sees(cx, 'hr.cover.plan', e.id),
        'away', coalesce((SELECT jsonb_agg(jsonb_build_object('from', greatest(r.starts_on, f), 'to', least(r.ends_on, t)) ORDER BY r.starts_on)
          FROM public.app_hr_leave_requests r WHERE r.employee_id = e.id AND r.status IN ('approved', 'validated') AND r.starts_on <= t AND r.ends_on >= f), '[]'::jsonb),
        'assignments', coalesce((SELECT jsonb_agg(app_private.hr_assignment_json(a) ORDER BY a.from_date) FROM public.app_hr_assignments a
          WHERE a.employee_id = e.id AND a.status IN ('active', 'ended') AND a.from_date <= t AND coalesce(a.to_date, t) >= f), '[]'::jsonb))
        ORDER BY upper(e.employee_number))
      FROM public.app_hr_employees e WHERE e.status IN ('active', 'leaving') AND (v_ids IS NULL OR e.id = ANY (v_ids))), '[]'::jsonb),
    'cover', coalesce((SELECT jsonb_agg(jsonb_build_object('id', cv.id, 'status', cv.status, 'note', cv.note, 'version', cv.version,
        'employee', app_private.hr_brief(r.employee_id), 'from', r.starts_on, 'to', r.ends_on, 'assignment', app_private.hr_assignment_json(a),
        'cover_employee', app_private.hr_brief(cv.cover_employee_id), 'decided_by', app_private.person_json(cv.decided_by), 'decided_at', cv.decided_at,
        -- Cover is decided with hr.cover.plan, for the absences its scope reaches, never one's own (R23-B-1).
        'can_decide', app_private.hr_c_sees(cx, 'hr.cover.plan', r.employee_id) AND NOT app_private.hr_c_is_me(cx, r.employee_id))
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
  -- Whoever plans cover decides it for the absences their scope reaches, and picks the cover among them.
  IF cv.id IS NULL OR cv.status = 'withdrawn' OR NOT app_private.hr_c_sees(cx, 'hr.cover.plan', r.employee_id) THEN
    RAISE EXCEPTION 'not_found: cover' USING ERRCODE = 'WS404';
  END IF;
  -- R23-B-1: never for one's own absence, system owners included (as leave and time).
  IF app_private.hr_c_is_me(cx, r.employee_id) THEN
    RAISE EXCEPTION 'own_request: someone else decides cover for your absence' USING ERRCODE = 'WS403';
  END IF;
  PERFORM app_private.hr_check_version(cv.version, p_version);
  IF p_status NOT IN ('accepted', 'replacement_needed') THEN RAISE EXCEPTION 'invalid_field: status' USING ERRCODE = 'WS422'; END IF;
  IF p_cover_employee IS NOT NULL AND (p_cover_employee = r.employee_id
      OR NOT EXISTS (SELECT 1 FROM public.app_hr_employees WHERE id = p_cover_employee AND status IN ('active', 'leaving'))) THEN
    RAISE EXCEPTION 'invalid_field: cover_employee' USING ERRCODE = 'WS422';
  END IF;
  -- R23-U-2: a cover person outside the planner's reach has its own words.
  IF p_cover_employee IS NOT NULL AND NOT app_private.hr_c_sees(cx, 'hr.cover.plan', p_cover_employee) THEN
    RAISE EXCEPTION 'cover_not_reached: pick the cover among the people you plan cover for' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_hr_cover SET status = p_status, cover_employee_id = p_cover_employee, note = app_private.hr_text(p_note, 500),
    decided_by = me, decided_at = now(), version = version + 1 WHERE id = cv.id RETURNING * INTO cv;
  PERFORM app_private.hr_log('cover', cv.id, 'cover_' || p_status, r.employee_id, jsonb_build_object('assignment_id', cv.assignment_id,
    'cover_employee_id', p_cover_employee), p_note);
  RETURN to_jsonb(cv);
END $$;

-- As 20261111163000, except that the needs-cover count leaves out the caller's own absences (R23-B-1).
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
    -- R23-B-1: never one's own absence.
    v_out := v_out || jsonb_build_object('cover_needed', (SELECT count(*)::int FROM public.app_hr_cover cv
      JOIN public.app_hr_leave_requests r ON r.id = cv.leave_request_id WHERE cv.status = 'needed' AND (v_ids IS NULL OR r.employee_id = ANY (v_ids))
        AND NOT (r.employee_id = ANY (v_mine))));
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

NOTIFY pgrst, 'reload schema';
COMMIT;

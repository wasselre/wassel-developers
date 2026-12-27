-- HQ sales, fifth part (owner, 27 Dec 2026): visits and follow-ups as two separate places (docs/hq/sales.md).
--
-- «المتابعات»: every open company with something to do after a contact: the step, its day and who does it. A step is a
-- follow-up or another visit. Another visit goes straight into that person's plan, so it is not repeated here; it comes
-- back when it left the plan or its day passed more than a week ago (until then «لم تتم زيارتها» shows it). Companies
-- visited where nobody said what comes next are listed too, so none is forgotten; «لا شيء» is an answer, and it takes the
-- company out of both places.
-- «الزيارات»: the whole week with its counts, and those with the new key plan other people's visits.
-- Additive: the functions replaced keep every earlier rule, and the calls of the version of HQ before this one still work.

ALTER TABLE public.hq_sales_prospects
  ADD COLUMN next_step_kind text CHECK (next_step_kind IS NULL OR next_step_kind IN ('follow', 'visit', 'none')),
  ADD COLUMN next_step_by uuid REFERENCES public.fleet_operators(user_id) ON DELETE SET NULL;
CREATE INDEX hq_sales_prospects_next_step_by ON public.hq_sales_prospects(next_step_by);

-- The steps there are today: a visit when that is what the step says (the text HQ wrote for «تحتاج زيارة أخرى»), done by
-- whoever last contacted the company, else its owner.
UPDATE public.hq_sales_prospects p SET
  next_step_kind = CASE WHEN p.next_step IN ('زُرها مرة أخرى', 'Visit again') THEN 'visit' ELSE 'follow' END,
  next_step_by = coalesce(
    (SELECT a.by_user FROM public.hq_sales_activities a JOIN public.fleet_operators o ON o.user_id = a.by_user
     WHERE a.prospect_id = p.id ORDER BY a.happened_at DESC, a.id DESC LIMIT 1), p.owner_id)
WHERE p.next_step IS NOT NULL OR p.next_step_on IS NOT NULL;

-- A step written by any path has a kind and a person; a cleared one has neither. 'none' is kept only as the answer «لا شيء».
CREATE FUNCTION control_private.hq_sales_next_follow() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF NEW.next_step IS NULL AND NEW.next_step_on IS NULL THEN
    NEW.next_step_kind := CASE WHEN NEW.next_step_kind = 'none' THEN 'none' END; NEW.next_step_by := NULL;
  ELSE
    -- The words of a visit step replaced by hand: it is a follow-up from then on.
    IF TG_OP = 'UPDATE' AND NEW.next_step IS DISTINCT FROM OLD.next_step AND OLD.next_step_kind = 'visit'
        AND NEW.next_step_kind = 'visit' AND NEW.next_step IS DISTINCT FROM 'زُرها مرة أخرى' THEN
      NEW.next_step_kind := 'follow';
    END IF;
    NEW.next_step_kind := coalesce(nullif(NEW.next_step_kind, 'none'), 'follow');
    NEW.next_step_by := coalesce(NEW.next_step_by, NEW.owner_id, auth.uid());
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER hq_sales_prospects_next_step BEFORE INSERT OR UPDATE OF next_step, next_step_on, next_step_kind, next_step_by
  ON public.hq_sales_prospects FOR EACH ROW EXECUTE FUNCTION control_private.hq_sales_next_follow();

INSERT INTO public.fleet_permission_catalog(key, label_en, label_ar) VALUES
  ('hq.sales.followups', 'See sales follow-ups', 'عرض متابعات المبيعات'),
  ('hq.sales.visits.plan_all', 'Plan other people''s visits', 'تخطيط زيارات الآخرين')
ON CONFLICT (key) DO NOTHING;
-- Follow-ups show what those who see the companies already see; planning for others goes to those who manage HQ's users.
INSERT INTO public.fleet_operator_permissions(user_id, key)
SELECT p.user_id, 'hq.sales.followups' FROM public.fleet_operator_permissions p
JOIN public.fleet_operators o ON o.user_id = p.user_id AND o.active WHERE p.key = 'hq.sales.view'
ON CONFLICT DO NOTHING;
INSERT INTO public.fleet_operator_permissions(user_id, key)
SELECT p.user_id, 'hq.sales.visits.plan_all' FROM public.fleet_operator_permissions p
JOIN public.fleet_operators o ON o.user_id = p.user_id AND o.active WHERE p.key = 'hq.users.manage'
ON CONFLICT DO NOTHING;

-- Whether the caller may change this person's plan: their own with hq.sales.visits, another's with
-- hq.sales.visits.plan_all, and then only the plan of someone active who makes visits.
CREATE FUNCTION control_private.hq_sales_plan_guard(p_user uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF p_user = auth.uid() THEN
    PERFORM control_private.hq_guard('hq.sales.visits');
    RETURN;
  END IF;
  PERFORM control_private.hq_guard('hq.sales.visits.plan_all');
  IF NOT EXISTS (SELECT 1 FROM public.fleet_operators o JOIN public.fleet_operator_permissions k ON k.user_id = o.user_id
      WHERE o.user_id = p_user AND o.active AND k.key = 'hq.sales.visits') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'user';
  END IF;
END $$;

-- Sets what comes next for a company: {kind: 'follow', step, on, by}, {kind: 'visit', on, by} or {kind: 'none'}. A visit
-- goes into that person's plan (a visit of theirs to the company already planned for another coming day moves to it).
-- A visit that was the next step and no longer is leaves the plan; «لا شيء» takes the company out of the caller's plan, and
-- out of everyone's for those who plan for others. A visit someone planned separately stays beside a follow-up.
CREATE FUNCTION control_private.hq_sales_next_apply(p_prospect uuid, p_next jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_today date := control_private.hq_today();
  v_kind text; v_step text; v_on date; v_by uuid; v_plan boolean := control_private.can('hq.sales.visits.plan_all');
  v_was public.hq_sales_prospects;
BEGIN
  IF jsonb_typeof(p_next) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'next';
  END IF;
  v_kind := control_private.hq_sales_in(control_private.hq_sales_text(p_next, 'kind', 20), ARRAY['follow', 'visit', 'none'], 'next');
  IF v_kind IS NULL THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'next'; END IF;
  IF v_kind = 'none' THEN
    UPDATE public.hq_sales_visits v SET status = 'dropped', updated_at = now()
    WHERE v.prospect_id = p_prospect AND v.status = 'planned' AND (v.user_id = auth.uid() OR v_plan);
    UPDATE public.hq_sales_prospects SET next_step = NULL, next_step_on = NULL, next_step_kind = 'none', updated_at = now() WHERE id = p_prospect;
    RETURN;
  END IF;
  SELECT * INTO v_was FROM public.hq_sales_prospects WHERE id = p_prospect;
  IF v_was.stage = 'lost' THEN RAISE EXCEPTION 'prospect_closed' USING ERRCODE = '22023'; END IF;
  v_on := control_private.hq_sales_date(p_next, 'on');
  v_by := coalesce(control_private.hq_sales_uuid(p_next, 'by'), auth.uid());
  IF v_on IS NULL OR v_on < v_today OR v_on > v_today + 366 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'nextOn';
  END IF;
  IF v_kind = 'follow' THEN
    v_step := control_private.hq_sales_text(p_next, 'step', 300);
    IF v_step IS NULL THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'nextStep'; END IF;
    -- Someone who works on the companies: they must be able to record what they did.
    IF NOT EXISTS (SELECT 1 FROM public.fleet_operators o JOIN public.fleet_operator_permissions k ON k.user_id = o.user_id
        WHERE o.user_id = v_by AND o.active AND k.key = 'hq.sales.manage') THEN
      RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'nextBy';
    END IF;
  ELSE
    IF v_on > v_today + 30 THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'nextOn'; END IF;
    PERFORM control_private.hq_sales_plan_guard(v_by);
    IF EXISTS (SELECT 1 FROM public.hq_sales_visits v WHERE v.user_id = v_by AND v.day = v_on AND v.prospect_id = p_prospect AND v.status = 'visited') THEN
      RAISE EXCEPTION 'visit_done' USING ERRCODE = '22023';
    END IF;
    DELETE FROM public.hq_sales_visits v
    WHERE v.user_id = v_by AND v.prospect_id = p_prospect AND v.status = 'planned' AND v.day >= v_today AND v.day <> v_on;
    INSERT INTO public.hq_sales_visits AS v(user_id, day, prospect_id, position)
    SELECT v_by, v_on, p_prospect, coalesce(max(x.position), 0) + 1 FROM public.hq_sales_visits x WHERE x.user_id = v_by AND x.day = v_on
    ON CONFLICT (user_id, day, prospect_id) DO UPDATE SET status = 'planned', position = EXCLUDED.position, updated_at = now()
      WHERE v.status = 'dropped';
    v_step := 'زُرها مرة أخرى';
  END IF;
  IF v_was.next_step_kind = 'visit' AND (v_kind <> 'visit' OR v_was.next_step_by <> v_by) THEN
    UPDATE public.hq_sales_visits v SET status = 'dropped', updated_at = now()
    WHERE v.prospect_id = p_prospect AND v.status = 'planned' AND v.user_id = v_was.next_step_by AND v.day = v_was.next_step_on
      AND (v.user_id = auth.uid() OR v_plan);
  END IF;
  UPDATE public.hq_sales_prospects SET next_step = v_step, next_step_on = v_on, next_step_kind = v_kind, next_step_by = v_by, updated_at = now()
  WHERE id = p_prospect;
END $$;

-- The same choice on its own, from «المتابعات» and the company page.
CREATE FUNCTION public.hq_sales_next_save(p_prospect uuid, p_next jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_number bigint;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.manage');
  SELECT number INTO v_number FROM public.hq_sales_prospects WHERE id = p_prospect FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'prospect_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM control_private.hq_sales_next_apply(p_prospect, p_next);
  PERFORM control_private.hq_audit('sales_next_step_set', NULL, jsonb_build_object('number', v_number, 'kind', p_next ->> 'kind', 'by', p_next ->> 'by'));
  RETURN jsonb_build_object('ok', true, 'id', p_prospect);
END $$;

-- «المتابعات»: see the top of this file for what is in it. Oldest day first; no day after those; no step last.
CREATE FUNCTION public.hq_sales_followups() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_today date := control_private.hq_today();
BEGIN
  PERFORM control_private.hq_guard('hq.sales.view');
  PERFORM control_private.hq_guard('hq.sales.followups');
  RETURN jsonb_build_object(
    'today', v_today,
    'userId', auth.uid(),
    'people', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.user_id, 'name', o.full_name, 'email', o.email)
        ORDER BY o.user_id <> auth.uid(), coalesce(o.full_name, o.email)), '[]'::jsonb)
      FROM public.fleet_operators o
      WHERE o.active AND EXISTS (SELECT 1 FROM public.fleet_operator_permissions k WHERE k.user_id = o.user_id AND k.key = 'hq.sales.manage')),
    'items', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'prospectId', p.id, 'name', p.name, 'stage', p.stage, 'nextStep', p.next_step, 'nextStepOn', p.next_step_on,
        'kind', p.next_step_kind,
        'byId', CASE WHEN p.next_step IS NULL AND p.next_step_on IS NULL THEN coalesce(l.by_user, p.owner_id) ELSE p.next_step_by END,
        'lastAt', l.happened_at, 'lastKind', l.kind, 'lastResult', l.visit_result, 'lastWith', l.with_whom,
        'lastText', coalesce(l.outcome, f.transcript),
        'districtAr', gd.name_ar, 'districtEn', gd.name_en, 'cityAr', gc.name_ar, 'cityEn', gc.name_en, 'city', p.city)
        ORDER BY (p.next_step IS NULL AND p.next_step_on IS NULL), p.next_step_on NULLS LAST, l.happened_at DESC NULLS LAST, p.number), '[]'::jsonb)
      FROM public.hq_sales_prospects p
      LEFT JOIN public.hq_geo_districts gd ON gd.id = p.district_id
      LEFT JOIN public.hq_geo_cities gc ON gc.id = p.city_id
      LEFT JOIN LATERAL (
        SELECT a.* FROM public.hq_sales_activities a WHERE a.prospect_id = p.id ORDER BY a.happened_at DESC, a.id DESC LIMIT 1) l ON true
      LEFT JOIN LATERAL (
        SELECT x.transcript FROM public.hq_sales_files x WHERE x.activity_id = l.id AND x.transcript IS NOT NULL LIMIT 1) f ON true
      WHERE p.stage <> 'lost' AND CASE
        WHEN p.next_step IS NOT NULL OR p.next_step_on IS NOT NULL THEN
          p.next_step_kind = 'follow' OR NOT EXISTS (SELECT 1 FROM public.hq_sales_visits v
            WHERE v.prospect_id = p.id AND v.status = 'planned' AND v.day >= v_today - 7)
        -- Visited, still open, nobody said what comes next and no visit coming.
        ELSE p.next_step_kind IS NULL AND p.stage <> 'won' AND EXISTS (SELECT 1 FROM public.hq_sales_activities a WHERE a.prospect_id = p.id AND a.kind = 'visit')
          AND NOT EXISTS (SELECT 1 FROM public.hq_sales_visits v WHERE v.prospect_id = p.id AND v.status = 'planned' AND v.day >= v_today - 7)
        END)
  );
END $$;

-- The functions below are those of 20261216100000 and 20261217100000 with only these additions.

-- Whose plan: the caller's, or p_user's for those who plan for others. (A new argument needs a new function.)
DROP FUNCTION public.hq_sales_visit_add(date, uuid[]);
CREATE FUNCTION public.hq_sales_visit_add(p_day date, p_prospects uuid[], p_user uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_user uuid := coalesce(p_user, auth.uid()); v_today date := control_private.hq_today(); v_next integer; v_ids jsonb;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.view');
  PERFORM control_private.hq_sales_plan_guard(v_user);
  IF p_day IS NULL OR p_day < v_today OR p_day > v_today + 30 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'day';
  END IF;
  IF p_prospects IS NULL OR cardinality(p_prospects) = 0 OR cardinality(p_prospects) > 100 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'prospects';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_prospects) x(id) WHERE x.id IS NULL
      OR NOT EXISTS (SELECT 1 FROM public.hq_sales_prospects p WHERE p.id = x.id)) THEN
    RAISE EXCEPTION 'prospect_not_found' USING ERRCODE = 'P0002';
  END IF;
  -- The companies first, as recording a contact does, so the two never wait for each other.
  PERFORM 1 FROM public.hq_sales_prospects p WHERE p.id = ANY(p_prospects) ORDER BY p.id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.hq_sales_prospects p WHERE p.id = ANY(p_prospects) AND p.stage = 'lost') THEN
    RAISE EXCEPTION 'prospect_closed' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(max(v.position), 0) INTO v_next FROM public.hq_sales_visits v WHERE v.user_id = v_user AND v.day = p_day;
  WITH wanted AS (
    SELECT x.id, min(x.n) AS n FROM unnest(p_prospects) WITH ORDINALITY x(id, n) GROUP BY x.id
  ), put AS (
    INSERT INTO public.hq_sales_visits AS v(user_id, day, prospect_id, position)
    SELECT v_user, p_day, w.id, v_next + row_number() OVER (ORDER BY w.n) FROM wanted w
    ON CONFLICT (user_id, day, prospect_id) DO UPDATE SET status = 'planned', position = EXCLUDED.position, updated_at = now()
      WHERE v.status = 'dropped'
    RETURNING v.id
  ) SELECT coalesce(jsonb_agg(put.id), '[]'::jsonb) INTO v_ids FROM put;
  -- A next step that is a visit, planned here again: it is this day's now.
  UPDATE public.hq_sales_prospects p SET next_step_on = p_day, next_step_by = v_user, updated_at = now()
  FROM public.hq_sales_visits v
  WHERE v.id IN (SELECT (jsonb_array_elements_text(v_ids))::uuid) AND p.id = v.prospect_id AND p.next_step_kind = 'visit'
    AND NOT EXISTS (SELECT 1 FROM public.hq_sales_visits o WHERE o.prospect_id = p.id AND o.status = 'planned' AND o.day >= v_today AND o.id <> v.id);
  PERFORM control_private.hq_audit('sales_visits_planned', NULL, jsonb_build_object('day', p_day, 'added', jsonb_array_length(v_ids), 'forOther', v_user <> auth.uid(), 'user', v_user));
  RETURN jsonb_build_object('ok', true, 'added', jsonb_array_length(v_ids), 'ids', v_ids);
END $$;

-- A change to someone else's plan is on the record, with whose plan it is.
CREATE FUNCTION control_private.hq_sales_plan_audit(p_change text, p_visit public.hq_sales_visits, p_to date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF p_visit.user_id = auth.uid() THEN RETURN; END IF;
  PERFORM control_private.hq_audit('sales_visit_changed', NULL, jsonb_build_object('change', p_change, 'user', p_visit.user_id,
    'prospect', p_visit.prospect_id, 'day', p_visit.day, 'to', p_to));
END $$;

-- As in 20261214200000, and a company that ends leaves everyone's plan.
CREATE OR REPLACE FUNCTION control_private.hq_sales_set_stage(p_id uuid, p_from text, p_to text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF p_from IS NOT DISTINCT FROM p_to THEN RETURN; END IF;
  UPDATE public.hq_sales_prospects SET stage_changed_at = now() WHERE id = p_id;
  INSERT INTO public.hq_sales_stage_history(prospect_id, from_stage, to_stage, by_user)
  VALUES (p_id, p_from, p_to, auth.uid());
  IF p_to = 'lost' THEN
    UPDATE public.hq_sales_visits SET status = 'dropped', updated_at = now() WHERE prospect_id = p_id AND status = 'planned';
  END IF;
  IF p_to = 'won' THEN
    UPDATE public.hq_sales_referrals SET status = 'due', updated_at = now() WHERE prospect_id = p_id AND status = 'pending';
  ELSIF p_from = 'won' THEN
    UPDATE public.hq_sales_referrals SET status = 'pending', updated_at = now() WHERE prospect_id = p_id AND status = 'due';
  END IF;
END $$;

-- Its owner, or someone who plans for others.
CREATE OR REPLACE FUNCTION public.hq_sales_visit_remove(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v public.hq_sales_visits;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.view');
  SELECT * INTO v FROM public.hq_sales_visits x
  WHERE x.id = p_id AND (x.user_id = auth.uid() OR control_private.can('hq.sales.visits.plan_all')) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'visit_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM control_private.hq_sales_plan_guard(v.user_id);
  IF v.status = 'visited' THEN RAISE EXCEPTION 'visit_done' USING ERRCODE = '22023'; END IF;
  DELETE FROM public.hq_sales_visits WHERE id = p_id;
  PERFORM control_private.hq_sales_plan_audit('removed', v, NULL);
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END $$;

-- The same; a next step that is this visit follows it.
CREATE OR REPLACE FUNCTION public.hq_sales_visit_move(p_id uuid, p_day date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v public.hq_sales_visits; v_today date := control_private.hq_today(); v_there public.hq_sales_visits; v_next integer;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.view');
  IF p_day IS NULL OR p_day < v_today OR p_day > v_today + 30 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'day';
  END IF;
  -- The company first, as recording a contact does, so the two never wait for each other.
  PERFORM 1 FROM public.hq_sales_prospects p WHERE p.id = (SELECT x.prospect_id FROM public.hq_sales_visits x WHERE x.id = p_id) FOR UPDATE;
  SELECT * INTO v FROM public.hq_sales_visits x
  WHERE x.id = p_id AND (x.user_id = auth.uid() OR control_private.can('hq.sales.visits.plan_all')) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'visit_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM control_private.hq_sales_plan_guard(v.user_id);
  IF v.status = 'visited' THEN RAISE EXCEPTION 'visit_done' USING ERRCODE = '22023'; END IF;
  IF v.day = p_day THEN RETURN jsonb_build_object('ok', true, 'id', v.id); END IF;
  PERFORM control_private.hq_sales_plan_audit('moved', v, p_day);
  -- A next step that is this visit follows it to its new day.
  UPDATE public.hq_sales_prospects p SET next_step_on = p_day, updated_at = now()
  WHERE p.id = v.prospect_id AND p.next_step_kind = 'visit' AND p.next_step_by = v.user_id AND p.next_step_on = v.day;
  SELECT coalesce(max(x.position), 0) + 1 INTO v_next FROM public.hq_sales_visits x WHERE x.user_id = v.user_id AND x.day = p_day;
  SELECT * INTO v_there FROM public.hq_sales_visits x
  WHERE x.user_id = v.user_id AND x.day = p_day AND x.prospect_id = v.prospect_id FOR UPDATE;
  IF FOUND AND v_there.status <> 'dropped' THEN
    DELETE FROM public.hq_sales_visits WHERE id = v.id;
    RETURN jsonb_build_object('ok', true, 'id', v_there.id, 'merged', true);
  END IF;
  IF FOUND THEN DELETE FROM public.hq_sales_visits WHERE id = v_there.id; END IF;
  UPDATE public.hq_sales_visits SET day = p_day, position = v_next, status = 'planned', updated_at = now() WHERE id = v.id;
  RETURN jsonb_build_object('ok', true, 'id', v.id, 'merged', false);
END $$;

-- The same.
CREATE OR REPLACE FUNCTION public.hq_sales_visit_drop(p_id uuid, p_undo boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v public.hq_sales_visits;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.view');
  SELECT * INTO v FROM public.hq_sales_visits x
  WHERE x.id = p_id AND (x.user_id = auth.uid() OR control_private.can('hq.sales.visits.plan_all')) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'visit_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM control_private.hq_sales_plan_guard(v.user_id);
  UPDATE public.hq_sales_visits SET status = CASE WHEN p_undo THEN 'planned' ELSE 'dropped' END, updated_at = now()
  WHERE id = p_id AND status = CASE WHEN p_undo THEN 'dropped' ELSE 'planned' END;
  IF NOT FOUND THEN RAISE EXCEPTION 'visit_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM control_private.hq_sales_plan_audit(CASE WHEN p_undo THEN 'returned' ELSE 'dropped' END, v, NULL);
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END $$;

-- The week's counts; those who plan for others may change the plan and pick anyone who makes visits.
CREATE OR REPLACE FUNCTION public.hq_sales_visits(p_day date, p_user uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_user uuid := coalesce(p_user, auth.uid());
  v_plan boolean := control_private.can('hq.sales.visits.plan_all');
  v_all boolean := control_private.can('hq.sales.visits.all') OR control_private.can('hq.sales.visits.plan_all');
  v_today date := control_private.hq_today();
BEGIN
  -- Every visit call also needs the section itself.
  PERFORM control_private.hq_guard('hq.sales.view');
  IF v_user = auth.uid() AND NOT v_all THEN
    PERFORM control_private.hq_guard('hq.sales.visits');
  ELSIF NOT v_plan THEN
    PERFORM control_private.hq_guard('hq.sales.visits.all');
  END IF;
  IF p_day IS NULL OR p_day < v_today - 366 OR p_day > v_today + 366 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'day';
  END IF;
  RETURN jsonb_build_object(
    'today', v_today,
    'day', p_day,
    'userId', v_user,
    'own', v_user = auth.uid(),
    'canPlan', CASE WHEN v_user = auth.uid() THEN control_private.can('hq.sales.visits')
      ELSE v_plan AND EXISTS (SELECT 1 FROM public.fleet_operators o JOIN public.fleet_operator_permissions k ON k.user_id = o.user_id
        WHERE o.user_id = v_user AND o.active AND k.key = 'hq.sales.visits') END,
    -- The week (Sunday to Saturday) the day falls in, each day with its visits still planned and done.
    'week', (
      SELECT jsonb_agg(jsonb_build_object('day', d.day, 'planned', coalesce(c.planned, 0), 'visited', coalesce(c.visited, 0)) ORDER BY d.day)
      FROM (SELECT p_day - extract(dow FROM p_day)::integer + n AS day FROM generate_series(0, 6) n) d
      LEFT JOIN LATERAL (
        SELECT count(*) FILTER (WHERE v.status = 'planned') AS planned, count(*) FILTER (WHERE v.status = 'visited') AS visited
        FROM public.hq_sales_visits v WHERE v.user_id = v_user AND v.day = d.day) c ON true),
    'items', (
      SELECT coalesce(jsonb_agg(control_private.hq_sales_visit_json(v) ORDER BY v.position, v.created_at), '[]'::jsonb)
      FROM public.hq_sales_visits v WHERE v.user_id = v_user AND v.day = p_day AND v.status <> 'dropped'),
    'leftover', CASE WHEN p_day = v_today THEN (
      SELECT coalesce(jsonb_agg(control_private.hq_sales_visit_json(v) ORDER BY v.day DESC, v.position), '[]'::jsonb)
      FROM public.hq_sales_visits v
      WHERE v.user_id = v_user AND v.status = 'planned' AND v.day BETWEEN v_today - 7 AND v_today - 1
        -- Already planned again for today: not a leftover.
        AND NOT EXISTS (SELECT 1 FROM public.hq_sales_visits t WHERE t.user_id = v_user AND t.day = v_today
          AND t.prospect_id = v.prospect_id AND t.status <> 'dropped')) ELSE '[]'::jsonb END,
    -- Who has plans around these days, for the person picker of those who see everyone's.
    'people', CASE WHEN v_all THEN (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.user_id, 'name', o.full_name, 'email', o.email)
        ORDER BY o.user_id <> auth.uid(), coalesce(o.full_name, o.email)), '[]'::jsonb)
      FROM public.fleet_operators o
      WHERE o.user_id = auth.uid() OR (o.active AND v_plan AND EXISTS (SELECT 1 FROM public.fleet_operator_permissions k
        WHERE k.user_id = o.user_id AND k.key = 'hq.sales.visits')) OR (o.active AND EXISTS (SELECT 1 FROM public.hq_sales_visits v
        WHERE v.user_id = o.user_id AND v.day BETWEEN v_today - 7 AND v_today + 7))) ELSE NULL END
  );
END $$;

-- With what comes next.
CREATE OR REPLACE FUNCTION public.hq_sales_activity_add(p_prospect uuid, p_activity jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_number bigint;
  v_at timestamptz;
  v_kind text;
  v_outcome text;
  v_id bigint;
  v_voice public.hq_sales_files;
  v_visit uuid;
  v_result text;
  v_stage text;
  v_to text;
  v_reason text;
  v_last timestamptz;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.manage');
  IF jsonb_typeof(p_activity) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'activity';
  END IF;
  SELECT number INTO v_number FROM public.hq_sales_prospects WHERE id = p_prospect FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'prospect_not_found' USING ERRCODE = 'P0002'; END IF;
  v_kind := control_private.hq_sales_in(control_private.hq_sales_text(p_activity, 'kind', 20),
    ARRAY['call', 'whatsapp', 'email', 'meeting', 'demo', 'visit', 'other'], 'kind');
  IF v_kind IS NULL THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'kind'; END IF;
  -- A visit from the caller's own plan: it must be theirs, for this company, not done yet and planned for today or an
  -- earlier day (a company not reached last week may still be recorded); the contact is a visit.
  IF coalesce(jsonb_typeof(p_activity -> 'visitId'), 'null') <> 'null' THEN
    PERFORM control_private.hq_guard('hq.sales.visits');
    v_visit := control_private.hq_sales_uuid(p_activity, 'visitId');
    PERFORM 1 FROM public.hq_sales_visits v
    WHERE v.id = v_visit AND v.user_id = auth.uid() AND v.prospect_id = p_prospect AND v.status = 'planned'
      AND v.day <= control_private.hq_today()
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'visit_not_found' USING ERRCODE = 'P0002'; END IF;
    v_kind := 'visit';
  END IF;
  -- How the visit went. Only a visit carries one; it moves the company's stage below.
  v_result := control_private.hq_sales_in(control_private.hq_sales_text(p_activity, 'visitResult', 20),
    ARRAY['interested', 'revisit', 'not_interested', 'not_fit'], 'visitResult');
  IF v_result IS NOT NULL AND v_kind <> 'visit' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'visitResult';
  END IF;
  v_outcome := control_private.hq_sales_text(p_activity, 'outcome', 2000);
  -- What happened, in words or in a voice note: at least one of them.
  IF v_outcome IS NULL AND coalesce(jsonb_typeof(p_activity -> 'voice'), 'null') = 'null' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'outcome';
  END IF;
  BEGIN
    v_at := coalesce(nullif(p_activity ->> 'at', '')::timestamptz, now());
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'at';
  END;
  IF v_at > now() + interval '5 minutes' OR v_at < now() - interval '2 years' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'at';
  END IF;
  -- Why a visit ends the company, when the person says («غير مهتمة» / «لا تناسبنا»); otherwise a default below.
  v_reason := control_private.hq_sales_in(control_private.hq_sales_text(p_activity, 'lostReason', 30),
    ARRAY['price', 'other_system', 'timing', 'no_need', 'no_reply', 'not_developer', 'other'], 'lostReason');
  -- A visit recorded from the company page also completes the caller's own plan: their latest planned visit to this
  -- company on the visit's own day or in the week before it (never a later day, never tomorrow), so it never shows
  -- under «لم تتم زيارتها» after it happened.
  IF v_visit IS NULL AND v_kind = 'visit' THEN
    SELECT v.id INTO v_visit FROM public.hq_sales_visits v
    WHERE v.user_id = auth.uid() AND v.prospect_id = p_prospect AND v.status = 'planned'
      AND v.day <= least(control_private.hq_today(), (v_at AT TIME ZONE 'Asia/Riyadh')::date)
      AND v.day >= (v_at AT TIME ZONE 'Asia/Riyadh')::date - 7
    ORDER BY v.day DESC LIMIT 1
    FOR UPDATE;
  END IF;
  -- The latest visit before this one: an older visit recorded late keeps its result but moves nothing.
  SELECT max(a.happened_at) INTO v_last FROM public.hq_sales_activities a WHERE a.prospect_id = p_prospect AND a.kind = 'visit';
  INSERT INTO public.hq_sales_activities(prospect_id, happened_at, kind, with_whom, outcome, by_user, visit_result)
  VALUES (p_prospect, v_at, v_kind, control_private.hq_sales_text(p_activity, 'withWhom', 120), v_outcome, auth.uid(), v_result)
  RETURNING id INTO v_id;
  IF coalesce(jsonb_typeof(p_activity -> 'voice'), 'null') <> 'null' THEN
    v_voice := control_private.hq_sales_file_take(p_prospect, v_id, 'voice', p_activity -> 'voice');
  END IF;
  IF v_visit IS NOT NULL THEN
    UPDATE public.hq_sales_visits SET status = 'visited', activity_id = v_id, updated_at = now() WHERE id = v_visit;
  END IF;
  UPDATE public.hq_sales_prospects x SET
    next_step = CASE WHEN p_activity ? 'nextStep' THEN control_private.hq_sales_text(p_activity, 'nextStep', 300) ELSE x.next_step END,
    next_step_on = CASE WHEN p_activity ? 'nextStepOn' THEN control_private.hq_sales_date(p_activity, 'nextStepOn') ELSE x.next_step_on END,
    -- A new visit asks again what comes next.
    next_step_kind = CASE WHEN v_kind = 'visit' AND x.next_step_kind = 'none' THEN NULL ELSE x.next_step_kind END,
    updated_at = now()
  WHERE x.id = p_prospect;
  -- The visit's result moves the stage, never backwards past a later stage nor out of «تعاقد»:
  --   interested: a lead (or a company marked «لم تتم») becomes «تواصل أولي»;
  --   not interested / not a fit: an open company becomes «لم تتم», with the reason the person chose (by default no
  --   need / other), and its next step is cleared;
  --   revisit: the stage stays, but a company marked «لم تتم» is open again («تواصل أولي»).
  -- Only the newest visit moves it: one dated before an earlier-recorded visit keeps its result and moves nothing.
  -- (HQ's window states the same rule before saving: visitStageMove in control/app/src/data/sales.ts.)
  SELECT x.stage INTO v_stage FROM public.hq_sales_prospects x WHERE x.id = p_prospect;
  v_to := CASE WHEN v_last IS NOT NULL AND v_at < v_last THEN NULL ELSE CASE v_result
    WHEN 'interested' THEN CASE WHEN v_stage IN ('lead', 'lost') THEN 'contacted' END
    WHEN 'revisit' THEN CASE WHEN v_stage = 'lost' THEN 'contacted' END
    WHEN 'not_interested' THEN CASE WHEN v_stage NOT IN ('won', 'lost') THEN 'lost' END
    WHEN 'not_fit' THEN CASE WHEN v_stage NOT IN ('won', 'lost') THEN 'lost' END
  END END;
  IF v_to IS NOT NULL THEN
    UPDATE public.hq_sales_prospects x SET stage = v_to,
      lost_reason = CASE WHEN v_to = 'lost' THEN coalesce(v_reason, CASE v_result WHEN 'not_fit' THEN 'other' ELSE 'no_need' END) END,
      next_step = CASE WHEN v_to = 'lost' THEN NULL ELSE x.next_step END,
      next_step_on = CASE WHEN v_to = 'lost' THEN NULL ELSE x.next_step_on END
    WHERE x.id = p_prospect;
    PERFORM control_private.hq_sales_set_stage(p_prospect, v_stage, v_to);
  END IF;
  -- What comes next, chosen with the contact: another visit, a follow-up, or nothing. A company this visit ended has none.
  IF coalesce(jsonb_typeof(p_activity -> 'next'), 'null') <> 'null' AND v_to IS DISTINCT FROM 'lost' THEN
    PERFORM control_private.hq_sales_next_apply(p_prospect, p_activity -> 'next');
  END IF;
  PERFORM control_private.hq_audit('sales_activity_added', NULL, jsonb_build_object('number', v_number, 'kind', v_kind,
    'voice', v_voice.id IS NOT NULL, 'planned', v_visit IS NOT NULL, 'result', v_result, 'stage', v_to));
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'voiceId', v_voice.id, 'stage', coalesce(v_to, v_stage));
END $$;

-- With the kind of the next step and who does it.
CREATE OR REPLACE FUNCTION public.hq_sales_prospect(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE p public.hq_sales_prospects; v_brokers boolean;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.view');
  v_brokers := control_private.can('hq.sales.brokers.view');
  SELECT * INTO p FROM public.hq_sales_prospects x WHERE x.id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'prospect_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object(
    -- Who may be given what comes next: follow-ups to those who work on companies, visits to those who make them.
    'team', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.user_id, 'name', o.full_name, 'email', o.email, 'follows', k.follows, 'visits', k.visits)
        ORDER BY o.user_id <> auth.uid(), coalesce(o.full_name, o.email)), '[]'::jsonb)
      FROM public.fleet_operators o
      CROSS JOIN LATERAL (SELECT coalesce(bool_or(x.key = 'hq.sales.manage'), false) AS follows, coalesce(bool_or(x.key = 'hq.sales.visits'), false) AS visits
        FROM public.fleet_operator_permissions x WHERE x.user_id = o.user_id) k
      WHERE o.active AND (k.follows OR k.visits)),
    'prospect', jsonb_build_object(
      'id', p.id, 'number', p.number, 'ref', p.ref, 'name', p.name, 'city', p.city, 'cities', p.cities,
      'checked', p.checked, 'dataSource', p.data_source, 'wafiLicences', p.wafi_licences, 'crNumber', p.cr_number,
      'projects', p.projects, 'units', p.units, 'projectTypes', p.project_types, 'sizeClass', p.size_class,
      'website', p.website, 'phone', p.phone, 'email', p.email, 'social', p.social, 'about', p.about,
      'ownerId', p.owner_id, 'stage', p.stage, 'source', p.lead_source, 'nextStep', p.next_step,
      'nextStepOn', p.next_step_on, 'nextStepKind', p.next_step_kind, 'nextStepBy', p.next_step_by, 'lostReason', p.lost_reason, 'notes', p.notes, 'clientSlug', p.client_slug,
      'websiteRequestId', p.website_request_id, 'stageChangedAt', p.stage_changed_at, 'createdAt', p.created_at,
      'updatedAt', p.updated_at,
      'officeLat', p.office_lat, 'officeLng', p.office_lng, 'officeMapsUrl', p.office_maps_url,
      'projectsValueSar', p.projects_value_sar, 'dealValueSar', p.deal_value_sar,
      'size', p.size, 'sizeFrom', p.size_from),
    'location', jsonb_build_object(
      'countryId', p.country_id, 'countryAr', (SELECT g.name_ar FROM public.hq_geo_countries g WHERE g.id = p.country_id),
      'countryEn', (SELECT g.name_en FROM public.hq_geo_countries g WHERE g.id = p.country_id),
      'regionId', p.region_id, 'regionAr', (SELECT g.name_ar FROM public.hq_geo_regions g WHERE g.id = p.region_id),
      'regionEn', (SELECT g.name_en FROM public.hq_geo_regions g WHERE g.id = p.region_id),
      'cityId', p.city_id, 'cityAr', (SELECT g.name_ar FROM public.hq_geo_cities g WHERE g.id = p.city_id),
      'cityEn', (SELECT g.name_en FROM public.hq_geo_cities g WHERE g.id = p.city_id),
      'districtId', p.district_id, 'districtAr', (SELECT g.name_ar FROM public.hq_geo_districts g WHERE g.id = p.district_id),
      'districtEn', (SELECT g.name_en FROM public.hq_geo_districts g WHERE g.id = p.district_id),
      -- With no location yet, the place the research city text reads as, for the editor to start from.
      'suggested', CASE WHEN p.country_id IS NULL AND p.region_id IS NULL AND p.city_id IS NULL AND p.district_id IS NULL
        THEN control_private.hq_sales_text_place(p.city) END),
    'contacts', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'role', c.role, 'phone', c.phone,
        'email', c.email, 'main', c.main) ORDER BY c.main DESC, c.created_at), '[]'::jsonb)
      FROM public.hq_sales_contacts c WHERE c.prospect_id = p.id),
    'activities', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'at', a.happened_at, 'kind', a.kind,
        'withWhom', a.with_whom, 'outcome', a.outcome, 'visitResult', a.visit_result, 'byName', CASE WHEN o.user_id IS NULL THEN NULL ELSE coalesce(o.full_name, '') END,
        'voice', (SELECT control_private.hq_sales_file_json(f) FROM public.hq_sales_files f WHERE f.activity_id = a.id),
        'voiceRemoved', a.voice_removed_at IS NOT NULL)
        ORDER BY a.happened_at DESC, a.id DESC), '[]'::jsonb)
      FROM public.hq_sales_activities a LEFT JOIN public.fleet_operators o ON o.user_id = a.by_user
      WHERE a.prospect_id = p.id),
    'history', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('from', h.from_stage, 'to', h.to_stage, 'at', h.at,
        'byName', CASE WHEN o.user_id IS NULL THEN NULL ELSE coalesce(o.full_name, '') END) ORDER BY h.at DESC, h.id DESC), '[]'::jsonb)
      FROM public.hq_sales_stage_history h LEFT JOIN public.fleet_operators o ON o.user_id = h.by_user
      WHERE h.prospect_id = p.id),
    'files', (
      SELECT coalesce(jsonb_agg(control_private.hq_sales_file_json(f) ORDER BY f.created_at DESC, f.id), '[]'::jsonb)
      FROM public.hq_sales_files f WHERE f.prospect_id = p.id),
    'brokersVisible', v_brokers,
    'referrals', CASE WHEN v_brokers THEN (
      SELECT coalesce(jsonb_agg(control_private.hq_sales_referral_json(r) ORDER BY r.referred_on), '[]'::jsonb)
      FROM public.hq_sales_referrals r WHERE r.prospect_id = p.id) ELSE NULL END
  );
END $$;


REVOKE ALL ON FUNCTION control_private.hq_sales_next_follow(), control_private.hq_sales_plan_guard(uuid),
  control_private.hq_sales_next_apply(uuid, jsonb), control_private.hq_sales_plan_audit(text, public.hq_sales_visits, date) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.hq_sales_visit_add(date, uuid[], uuid), public.hq_sales_next_save(uuid, jsonb),
  public.hq_sales_followups() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.hq_sales_visit_add(date, uuid[], uuid), public.hq_sales_next_save(uuid, jsonb),
  public.hq_sales_followups() TO authenticated;

-- Two plans for a product or a goal (docs/hq/products.md): the business plan (what we imagine and why) and the technical
-- plan (how we build it). Each is its own document with its own versions, so every earlier version stays readable.
-- A technical version remembers the business version it was written for; when a newer business plan is agreed, the
-- technical plan is marked to be checked again. Earlier plans are technical ones. The current screens keep working on
-- this database: 'plan' still answers with the technical plan, and a plan saved without a type is a technical one.

ALTER TABLE public.hq_product_docs DROP CONSTRAINT hq_product_docs_doc_type_check;
UPDATE public.hq_product_docs SET doc_type = 'technical', title = left(regexp_replace(title, '^خطة ', 'الخطة التقنية: '), 200) WHERE kind = 'plan';
UPDATE public.hq_product_docs SET doc_type = 'other' WHERE kind = 'document' AND doc_type = 'plan';
ALTER TABLE public.hq_product_docs ADD CONSTRAINT hq_product_docs_doc_type_check
  CHECK (CASE kind WHEN 'plan' THEN doc_type IN ('business', 'technical') ELSE doc_type IN ('spec', 'research', 'notes', 'guide', 'design', 'other') END);
DROP INDEX public.hq_product_docs_plan_product;
DROP INDEX public.hq_product_docs_plan_goal;
CREATE UNIQUE INDEX hq_product_docs_plan_product ON public.hq_product_docs(product_id, doc_type) WHERE kind = 'plan' AND product_id IS NOT NULL;
CREATE UNIQUE INDEX hq_product_docs_plan_goal ON public.hq_product_docs(goal_id, doc_type) WHERE kind = 'plan' AND goal_id IS NOT NULL;

-- The business version a technical version was written for, which never changes, and the later one it was confirmed to
-- fit, with who and when.
ALTER TABLE public.hq_product_doc_versions
  ADD COLUMN written_for_id uuid REFERENCES public.hq_product_doc_versions(id) ON DELETE SET NULL,
  ADD COLUMN fits_id uuid REFERENCES public.hq_product_doc_versions(id) ON DELETE SET NULL,
  ADD COLUMN fits_by uuid, ADD COLUMN fits_at timestamptz;

-- The agreed business version beside a plan.
CREATE FUNCTION control_private.hq_pr_business(p_doc uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT b.current_id FROM public.hq_product_docs t JOIN public.hq_product_docs b ON b.kind = 'plan' AND b.doc_type = 'business' AND (b.goal_id = t.goal_id OR b.product_id = t.product_id)
  WHERE t.id = p_doc AND t.kind = 'plan' AND t.doc_type = 'technical';
$$;

-- An agreed technical plan that was not yet looked at beside the current business plan.
CREATE FUNCTION control_private.hq_pr_plan_again(p_doc uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT coalesce((SELECT coalesce(v.fits_id, v.written_for_id) IS DISTINCT FROM b.id FROM public.hq_product_docs t JOIN public.hq_product_doc_versions v ON v.id = t.current_id
    CROSS JOIN (SELECT control_private.hq_pr_business(p_doc) AS id) b WHERE t.id = p_doc AND b.id IS NOT NULL), false);
$$;

CREATE FUNCTION control_private.hq_pr_plans(p_product uuid, p_goal uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('business', NULL, 'technical', NULL) || coalesce(jsonb_object_agg(d.doc_type, control_private.hq_pr_doc(d, true)), '{}'::jsonb)
  FROM public.hq_product_docs d WHERE d.kind = 'plan' AND (d.product_id = p_product OR d.goal_id = p_goal);
$$;
REVOKE ALL ON FUNCTION control_private.hq_pr_business(uuid), control_private.hq_pr_plan_again(uuid), control_private.hq_pr_plans(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- The functions below keep everything else as it is; each change must find its exact place once, or nothing is applied.
CREATE FUNCTION pg_temp.swap(p_function regprocedure, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_text text := pg_get_functiondef(p_function);
BEGIN
  IF (length(v_text) - length(replace(v_text, p_old, ''))) / length(p_old) <> 1 THEN RAISE EXCEPTION 'hq_plan_types: % does not hold this once: %', p_function, left(p_old, 120); END IF;
  EXECUTE replace(v_text, p_old, p_new);
END $$;

-- What is read -------------------------------------------------------------------------------------------------------
SELECT pg_temp.swap('control_private.hq_pr_version(public.hq_product_doc_versions, boolean)', $q$'agreedAt', v.agreed_at,$q$,
  $q$'agreedAt', v.agreed_at,
    'writtenFor', (SELECT jsonb_build_object('id', b.id, 'docId', b.doc_id, 'no', b.no) FROM public.hq_product_doc_versions b WHERE b.id = v.written_for_id),
    'fits', (SELECT jsonb_build_object('id', b.id, 'docId', b.doc_id, 'no', b.no, 'by', control_private.hq_pr_person(v.fits_by), 'at', v.fits_at) FROM public.hq_product_doc_versions b WHERE b.id = v.fits_id),$q$);
SELECT pg_temp.swap('control_private.hq_pr_doc(public.hq_product_docs, boolean)', $q$'archivedAt', d.archived_at,$q$,
  $q$'archivedAt', d.archived_at, 'again', control_private.hq_pr_plan_again(d.id),$q$);
SELECT pg_temp.swap('control_private.hq_pr_read(uuid, text, jsonb)', $q$WHERE z.product_id = p.id AND z.kind = 'plan'),$q$,
  $q$WHERE z.product_id = p.id AND z.kind = 'plan' AND z.doc_type = 'technical'), 'plans', control_private.hq_pr_plans(p.id, NULL),$q$);
SELECT pg_temp.swap('control_private.hq_pr_read(uuid, text, jsonb)', $q$WHERE z.goal_id = g.id AND z.kind = 'plan'),$q$,
  $q$WHERE z.goal_id = g.id AND z.kind = 'plan' AND z.doc_type = 'technical'), 'plans', control_private.hq_pr_plans(NULL, g.id),$q$);
SELECT pg_temp.swap('control_private.hq_pr_read(uuid, text, jsonb)', $q$'myAnswer', EXISTS$q$,
  $q$'canFit', control_private.hq_pr_plan_again(d.id) AND control_private.hq_goals_can(p_actor, 'hq.products.check') AND p_actor IN (control_private.hq_pr_owner(),
        control_private.hq_pr_lead(coalesce(d.product_id, (SELECT y.product_id FROM public.hq_dev_goals y WHERE y.id = d.goal_id)))) IS TRUE,
      'business', (SELECT jsonb_build_object('id', y.id, 'docId', y.doc_id, 'no', y.no) FROM public.hq_product_doc_versions y WHERE y.id = control_private.hq_pr_business(d.id)),
      'myAnswer', EXISTS$q$);
-- Beside a discussion: the plan written last opens first, and one still waiting to be agreed can be talked about too.
SELECT pg_temp.swap('control_private.hq_pr_read(uuid, text, jsonb)',
  $q$WHERE z.kind = 'plan' AND (z.goal_id = x.goal_id OR z.product_id = x.product_id)),$q$,
  $q$WHERE z.kind = 'plan' AND (z.goal_id = x.goal_id OR z.product_id = x.product_id)
        ORDER BY (SELECT max(y.at) FROM public.hq_product_doc_versions y WHERE y.doc_id = z.id AND y.state IN ('proposed', 'current')) DESC NULLS LAST, z.id LIMIT 1),$q$);
SELECT pg_temp.swap('control_private.hq_pr_read(uuid, text, jsonb)',
  $q$'title', z.title, 'kind', z.kind) ORDER BY z.kind DESC, z.created_at), '[]'::jsonb) FROM public.hq_product_docs z
        WHERE z.archived_at IS NULL AND z.current_id IS NOT NULL AND$q$,
  $q$'title', z.title, 'kind', z.kind, 'type', z.doc_type, 'ofProduct', z.goal_id IS NULL AND x.goal_id IS NOT NULL)
          ORDER BY z.kind DESC, (z.goal_id IS NULL), CASE WHEN z.kind = 'plan' THEN z.doc_type END, z.created_at), '[]'::jsonb) FROM public.hq_product_docs z
        WHERE z.archived_at IS NULL AND EXISTS (SELECT 1 FROM public.hq_product_doc_versions y WHERE y.doc_id = z.id AND y.state IN ('proposed', 'current')) AND$q$);

-- My turn: the technical lead writes the technical plan once the business plan is agreed, and looks at it again when
-- the business plan changed.
SELECT pg_temp.swap('control_private.hq_pr_turn(uuid)', $q$SELECT 2, g.sort, jsonb_build_object('type', 'goal',$q$,
  $q$SELECT 1, 1, jsonb_build_object('type', CASE WHEN t.current_id IS NULL THEN 'write' ELSE 'again' END, 'id', b.id, 'title', coalesce(g.title, p.name_en), 'titleAr', coalesce(g.title, p.name_ar),
        'by', control_private.hq_pr_person(v.author), 'at', coalesce(v.agreed_at, v.at), 'docId', coalesce(t.id, b.id), 'goalId', b.goal_id, 'productId', b.product_id,
        'product', control_private.hq_pr_label(coalesce(b.product_id, g.product_id)),
        'place', CASE WHEN t.current_id IS NOT NULL THEN '#/doc/' || t.id WHEN b.goal_id IS NOT NULL THEN '#/goal/' || b.goal_id ELSE '#/product/' || b.product_id END)
      FROM public.hq_product_docs b JOIN public.hq_product_doc_versions v ON v.id = b.current_id
      LEFT JOIN public.hq_dev_goals g ON g.id = b.goal_id LEFT JOIN public.hq_products p ON p.id = b.product_id
      LEFT JOIN public.hq_product_docs t ON t.kind = 'plan' AND t.doc_type = 'technical' AND (t.goal_id = b.goal_id OR t.product_id = b.product_id)
      WHERE b.kind = 'plan' AND b.doc_type = 'business' AND p_user = coalesce((SELECT z.who FROM (SELECT control_private.hq_pr_lead(coalesce(b.product_id, g.product_id)) AS who) z WHERE control_private.hq_goals_can(z.who, 'hq.products.check')), control_private.hq_pr_owner())
        AND (g.id IS NULL OR (g.step <> 'live' AND g.status NOT IN ('done', 'dropped', 'paused'))) AND NOT EXISTS (SELECT 1 FROM public.hq_products z WHERE z.id = coalesce(b.product_id, g.product_id) AND z.archived_at IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM public.hq_product_doc_versions w WHERE w.doc_id = t.id AND w.state = 'proposed')
        AND (t.current_id IS NULL OR control_private.hq_pr_plan_again(t.id))
      UNION ALL
      SELECT 2, g.sort, jsonb_build_object('type', 'goal',$q$);

-- What is written ----------------------------------------------------------------------------------------------------
-- Two people stand behind every plan: the owner answers for a lead the product does not have.
SELECT pg_temp.swap('control_private.hq_pr_plan_waits(uuid)',
  $q$SELECT coalesce(array_agg(DISTINCT u), '{}') INTO v_need FROM unnest(ARRAY[control_private.hq_pr_manager(v_product), control_private.hq_pr_lead(v_product)]) u
  WHERE u IS NOT NULL AND control_private.hq_goals_can(u, 'hq.products.check');$q$,
  $q$SELECT coalesce(array_agg(DISTINCT x.who), '{}') INTO v_need FROM (
    SELECT CASE WHEN u IS NOT NULL AND control_private.hq_goals_can(u, 'hq.products.check') THEN u ELSE v_owner END AS who
    FROM unnest(ARRAY[control_private.hq_pr_manager(v_product), control_private.hq_pr_lead(v_product)]) u) x WHERE x.who IS NOT NULL;$q$);

-- Only the technical plan is needed to build. A business plan waiting for an answer is answered first, and the technical
-- plan fits the agreed one; a business plan that was refused holds nothing up. Work that already started is not stopped.
SELECT pg_temp.swap('control_private.hq_pr_work(uuid, text, text, jsonb)',
  $q$IF NOT EXISTS (SELECT 1 FROM public.hq_product_docs y WHERE y.goal_id = g.id AND y.kind = 'plan' AND y.current_id IS NOT NULL) THEN RAISE EXCEPTION 'goal_needs_plan' USING ERRCODE = '22023'; END IF;$q$,
  $q$IF g.step IN ('wanted', 'planning') AND EXISTS (SELECT 1 FROM public.hq_product_docs y JOIN public.hq_product_doc_versions z ON z.doc_id = y.id AND z.state = 'proposed'
        WHERE y.goal_id = g.id AND y.kind = 'plan' AND y.doc_type = 'business' AND y.current_id IS NULL) THEN RAISE EXCEPTION 'goal_needs_business_plan' USING ERRCODE = '22023'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.hq_product_docs y WHERE y.goal_id = g.id AND y.kind = 'plan' AND y.doc_type = 'technical' AND y.current_id IS NOT NULL) THEN RAISE EXCEPTION 'goal_needs_plan' USING ERRCODE = '22023'; END IF;
      IF g.step IN ('wanted', 'planning') AND EXISTS (SELECT 1 FROM public.hq_product_docs y WHERE y.goal_id = g.id AND y.kind = 'plan' AND control_private.hq_pr_plan_again(y.id)) THEN RAISE EXCEPTION 'plan_check_again' USING ERRCODE = '22023'; END IF;$q$);
SELECT pg_temp.swap('control_private.hq_pr_work(uuid, text, text, jsonb)',
  $q$IF v_text = 'plan' THEN SELECT * INTO d FROM public.hq_product_docs y WHERE y.kind = 'plan' AND (y.goal_id = s.goal OR y.product_id = s.product) FOR UPDATE; END IF;$q$,
  $q$IF v_text = 'plan' THEN
        v_note := nullif(control_private.hq_dev_text(a, 'type', 0, 20), '');
        -- Claude says which plan it writes; the screens from before had only the technical one.
        IF v_note IS NULL AND p_via = 'connector' THEN RAISE EXCEPTION 'plan_type_required' USING ERRCODE = '22023'; END IF;
        v_note := coalesce(v_note, 'technical');
        IF v_note NOT IN ('business', 'technical') THEN RAISE EXCEPTION 'invalid_type' USING ERRCODE = '22023'; END IF;
        SELECT * INTO d FROM public.hq_product_docs y WHERE y.kind = 'plan' AND y.doc_type = v_note AND (y.goal_id = s.goal OR y.product_id = s.product) FOR UPDATE;
      END IF;$q$);
SELECT pg_temp.swap('control_private.hq_pr_work(uuid, text, text, jsonb)', $q$CASE v_text WHEN 'plan' THEN 'plan' ELSE 'other' END,$q$, $q$CASE v_text WHEN 'plan' THEN v_note ELSE 'other' END,$q$);
SELECT pg_temp.swap('control_private.hq_pr_work(uuid, text, text, jsonb)', $q$left('خطة ' || coalesce(y.title, z.name_ar), 200)$q$,
  $q$left(CASE v_note WHEN 'business' THEN 'خطة العمل: ' ELSE 'الخطة التقنية: ' END || coalesce(y.title, z.name_ar), 200)$q$);
SELECT pg_temp.swap('control_private.hq_pr_work(uuid, text, text, jsonb)', $q$d.current_id, v.comment_id, p_actor, p_via) RETURNING * INTO v;$q$,
  $q$d.current_id, v.comment_id, p_actor, p_via) RETURNING * INTO v;
      IF d.doc_type = 'technical' THEN UPDATE public.hq_product_doc_versions SET written_for_id = control_private.hq_pr_business(d.id) WHERE id = v.id RETURNING * INTO v; END IF;$q$);
SELECT pg_temp.swap('control_private.hq_pr_work(uuid, text, text, jsonb)', $q$  WHEN 'plan.answer' THEN$q$,
  $q$  -- The technical lead looked at the newer business plan and the technical plan needs no change.
  WHEN 'plan.fits' THEN
    SELECT * INTO d FROM public.hq_product_docs WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'doc_not_found' USING ERRCODE = 'P0002'; END IF;
    SELECT coalesce(d.product_id, (SELECT y.product_id FROM public.hq_dev_goals y WHERE y.id = d.goal_id)) INTO v_id;
    IF p_actor IS DISTINCT FROM control_private.hq_pr_lead(v_id) AND p_actor IS DISTINCT FROM control_private.hq_pr_owner() THEN RAISE EXCEPTION 'technical_lead_required' USING ERRCODE = '42501'; END IF;
    IF NOT control_private.hq_pr_plan_again(d.id) THEN RAISE EXCEPTION 'already_answered' USING ERRCODE = '22023'; END IF;
    -- Read once: what is confirmed is the very version the person named, even when a newer one is agreed meanwhile.
    SELECT * INTO v FROM public.hq_product_doc_versions WHERE id = control_private.hq_pr_business(d.id);
    IF control_private.hq_dev_uuid(a, 'businessVersionId', true) IS DISTINCT FROM v.id THEN RAISE EXCEPTION 'version_conflict' USING ERRCODE = '40001'; END IF;
    UPDATE public.hq_product_doc_versions SET fits_id = v.id, fits_by = p_actor, fits_at = now() WHERE id = d.current_id;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_plan_fits', jsonb_build_object('doc', d.id, 'version', d.current_id, 'business', v.id));
    RETURN control_private.hq_pr_read(p_actor, 'doc', jsonb_build_object('id', d.id));

  WHEN 'plan.answer' THEN$q$);
SELECT pg_temp.swap('control_private.hq_pr_run(uuid, text, text, jsonb)', $q$('line.result', 'plan.answer')$q$, $q$('line.result', 'plan.answer', 'plan.fits')$q$);

-- An agreed business plan is news for whoever writes the technical one.
SELECT pg_temp.swap('control_private.hq_pr_make_current(uuid, uuid)', $q$  -- Whoever builds the goal hears that its plan is agreed (in the morning summary).$q$,
  $q$  IF d.kind = 'plan' AND d.doc_type = 'business' THEN
    PERFORM control_private.hq_pr_tell(coalesce(control_private.hq_pr_lead(x.product), control_private.hq_pr_owner()), p_actor, 'news', 'technical:' || v.id, v_place, NULL,
      jsonb_build_object('title', d.title, 'what', CASE WHEN x.has THEN 'plan_again' ELSE 'plan_write' END))
    FROM (SELECT coalesce(d.product_id, (SELECT g.product_id FROM public.hq_dev_goals g WHERE g.id = d.goal_id)) AS product,
      EXISTS (SELECT 1 FROM public.hq_product_docs t WHERE t.kind = 'plan' AND t.doc_type = 'technical' AND t.current_id IS NOT NULL AND (t.goal_id = d.goal_id OR t.product_id = d.product_id)) AS has) x;
  END IF;
  -- Whoever builds the goal hears that its plan is agreed (in the morning summary).$q$);

DROP FUNCTION pg_temp.swap(regprocedure, text, text);

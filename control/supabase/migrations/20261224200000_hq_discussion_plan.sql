-- A discussion is never loose (docs/hq/products.md): it says its product, its subproduct, its goal and the plan it is
-- about. The plan is one of the plans over that place: the goal's own, its subproduct's or its product's. Until now the
-- plan beside a discussion was only guessed from the place. The screens from before keep working on this database: they
-- send no plan, and a discussion without one says so.

-- `plan_none` is a person's answer that it is about no plan; neither one means nobody has said yet.
ALTER TABLE public.hq_product_discussions ADD COLUMN plan_id uuid REFERENCES public.hq_product_docs(id) ON DELETE SET NULL,
  ADD COLUMN plan_none boolean NOT NULL DEFAULT false, ADD CHECK (NOT (plan_none AND plan_id IS NOT NULL));
CREATE INDEX hq_product_discussions_plan ON public.hq_product_discussions(plan_id) WHERE plan_id IS NOT NULL;

-- The plans over a place, nearest first: the goal's, then the subproduct's, then the product's. Only plans with words.
CREATE FUNCTION control_private.hq_pr_plans_over(p_product uuid, p_goal uuid) RETURNS TABLE(id uuid, near integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  WITH at AS (SELECT coalesce(p_product, (SELECT g.product_id FROM public.hq_dev_goals g WHERE g.id = p_goal)) AS product)
  SELECT d.id, CASE WHEN d.goal_id IS NOT NULL THEN 0 WHEN d.product_id = at.product THEN 1 ELSE 2 END
  FROM at JOIN public.hq_product_docs d ON d.goal_id = p_goal OR d.product_id = at.product
    OR d.product_id = (SELECT p.parent_id FROM public.hq_products p WHERE p.id = at.product)
  WHERE d.kind = 'plan' AND d.archived_at IS NULL
    AND EXISTS (SELECT 1 FROM public.hq_product_doc_versions v WHERE v.doc_id = d.id AND v.state IN ('proposed', 'current'));
$$;

-- A plan by its kind and whose it is.
CREATE FUNCTION control_private.hq_pr_plan_label(p_doc uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', d.id, 'type', d.doc_type, 'goalId', d.goal_id, 'goalTitle', g.title, 'product', control_private.hq_pr_label(coalesce(d.product_id, g.product_id)))
  FROM public.hq_product_docs d LEFT JOIN public.hq_dev_goals g ON g.id = d.goal_id WHERE d.id = p_doc;
$$;

-- The plan a person names must be over the place the discussion is in.
CREATE FUNCTION control_private.hq_pr_plan_for(a jsonb, p_product uuid, p_goal uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_id uuid := control_private.hq_dev_uuid(a, 'planId', false);
BEGIN
  IF v_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM control_private.hq_pr_plans_over(p_product, p_goal) o WHERE o.id = v_id) THEN
    RAISE EXCEPTION 'plan_not_here' USING ERRCODE = '22023';
  END IF;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION control_private.hq_pr_plans_over(uuid, uuid), control_private.hq_pr_plan_label(uuid), control_private.hq_pr_plan_for(jsonb, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- A discussion that already commented on a plan's lines is about that plan (the first one it quoted).
UPDATE public.hq_product_discussions t SET plan_id = (
  SELECT v.doc_id FROM public.hq_product_comments c JOIN public.hq_product_doc_versions v ON v.id = c.version_id JOIN public.hq_product_messages m ON m.id = c.message_id
  WHERE c.discussion_id = t.id AND v.doc_id IN (SELECT o.id FROM control_private.hq_pr_plans_over(t.product_id, t.goal_id) o) ORDER BY m.at, c.sort LIMIT 1);

-- The functions below keep everything else as it is; each change must find its exact place once, or nothing is applied.
CREATE FUNCTION pg_temp.swap(p_function regprocedure, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_text text := pg_get_functiondef(p_function);
BEGIN
  IF (length(v_text) - length(replace(v_text, p_old, ''))) / length(p_old) <> 1 THEN RAISE EXCEPTION 'hq_discussion_plan: % does not hold this once: %', p_function, left(p_old, 120); END IF;
  EXECUTE replace(v_text, p_old, p_new);
END $$;

-- What is read. A plan that is no longer over the place (the discussion or its goal moved) is not shown.
SELECT pg_temp.swap('control_private.hq_pr_talk(public.hq_product_discussions, uuid)', $q$'by', control_private.hq_pr_person(d.created_by), 'at', d.created_at,$q$,
  $q$'plan', CASE WHEN d.plan_id IS NOT NULL THEN (SELECT control_private.hq_pr_plan_label(o.id) FROM control_private.hq_pr_plans_over(d.product_id, d.goal_id) o WHERE o.id = d.plan_id) END, 'noPlan', d.plan_none,
    'by', control_private.hq_pr_person(d.created_by), 'at', d.created_at,$q$);
SELECT pg_temp.swap('control_private.hq_pr_read(uuid, text, jsonb)', $q$  WHEN 'docs' THEN$q$,
  $q$  -- The plans a discussion in this place can be about, nearest first.
  WHEN 'plans' THEN
    SELECT * INTO s FROM control_private.hq_pr_subject(a, true);
    RETURN (SELECT coalesce(jsonb_agg(control_private.hq_pr_plan_label(o.id) ORDER BY o.near, z.doc_type), '[]'::jsonb)
      FROM control_private.hq_pr_plans_over(s.product, s.goal) o JOIN public.hq_product_docs z ON z.id = o.id);

  WHEN 'docs' THEN$q$);
-- Beside a discussion: its own plan first; without one, as before, the plan of its place that was written last.
SELECT pg_temp.swap('control_private.hq_pr_read(uuid, text, jsonb)', $q$'planId', (SELECT z.id FROM public.hq_product_docs z WHERE z.kind = 'plan' AND (z.goal_id = x.goal_id OR z.product_id = x.product_id)
        ORDER BY (SELECT max(y.at) FROM public.hq_product_doc_versions y WHERE y.doc_id = z.id AND y.state IN ('proposed', 'current')) DESC NULLS LAST, z.id LIMIT 1),$q$,
  $q$'planId', coalesce((SELECT o.id FROM control_private.hq_pr_plans_over(x.product_id, x.goal_id) o WHERE o.id = x.plan_id), (SELECT z.id FROM public.hq_product_docs z WHERE z.kind = 'plan' AND (z.goal_id = x.goal_id OR z.product_id = x.product_id)
        ORDER BY (SELECT max(y.at) FROM public.hq_product_doc_versions y WHERE y.doc_id = z.id AND y.state IN ('proposed', 'current')) DESC NULLS LAST, z.id LIMIT 1)),$q$);
SELECT pg_temp.swap('control_private.hq_pr_read(uuid, text, jsonb)', $q$'ofProduct', z.goal_id IS NULL AND x.goal_id IS NOT NULL)$q$,
  $q$'ofProduct', z.goal_id IS NULL AND x.goal_id IS NOT NULL,
          'plan', CASE WHEN z.kind = 'plan' THEN control_private.hq_pr_plan_label(z.id) END)$q$);
SELECT pg_temp.swap('control_private.hq_pr_read(uuid, text, jsonb)',
  $q$OR z.product_id = (SELECT y.product_id FROM public.hq_dev_goals y WHERE y.id = x.goal_id))),$q$,
  $q$OR z.product_id = (SELECT y.product_id FROM public.hq_dev_goals y WHERE y.id = x.goal_id)
          OR z.id IN (SELECT o.id FROM control_private.hq_pr_plans_over(x.product_id, x.goal_id) o))),$q$);
SELECT pg_temp.swap('control_private.hq_pr_run(uuid, text, text, jsonb)', $q$'discussions', 'discussion', 'docs',$q$, $q$'discussions', 'discussion', 'plans', 'docs',$q$);

-- A product's own page lists every open discussion under it: its subproducts' and its goals' too, and counts the same ones.
CREATE FUNCTION control_private.hq_pr_under(p_product uuid) RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  WITH mine AS (SELECT p.id FROM public.hq_products p WHERE p.id = p_product OR (p.parent_id = p_product AND p.archived_at IS NULL))
  SELECT t.id FROM public.hq_product_discussions t WHERE t.product_id IN (SELECT m.id FROM mine m)
    OR t.goal_id IN (SELECT g.id FROM public.hq_dev_goals g WHERE g.product_id IN (SELECT m.id FROM mine m));
$$;
REVOKE ALL ON FUNCTION control_private.hq_pr_under(uuid) FROM PUBLIC, anon, authenticated;
SELECT pg_temp.swap('control_private.hq_pr_read(uuid, text, jsonb)', $q$OR (v_all AND s.product IS NOT NULL AND t.goal_id IN (SELECT y.id FROM public.hq_dev_goals y WHERE y.product_id = s.product)));$q$,
  $q$OR (v_all AND s.product IS NOT NULL AND t.id IN (SELECT o.id FROM control_private.hq_pr_under(s.product) o)));$q$);
SELECT pg_temp.swap('control_private.hq_pr_counts(uuid, uuid)', $q$t.closed_at IS NULL AND (t.goal_id = p_goal OR t.product_id = p_product)),$q$,
  $q$t.closed_at IS NULL AND (t.goal_id = p_goal OR t.id IN (SELECT o.id FROM control_private.hq_pr_under(p_product) o))),$q$);

-- My turn says the plan of a discussion that waits for an answer.
SELECT pg_temp.swap('control_private.hq_pr_turn(uuid)', $q$'title', d.title, 'kind', d.kind, 'discussionId', d.id, 'messageId', m.id,$q$,
  $q$'title', d.title, 'kind', d.kind, 'discussionId', d.id, 'messageId', m.id,
        'plan', CASE WHEN d.plan_id IS NOT NULL THEN (SELECT control_private.hq_pr_plan_label(o.id) FROM control_private.hq_pr_plans_over(d.product_id, d.goal_id) o WHERE o.id = d.plan_id) END,$q$);

-- What is written. Claude says where a discussion belongs; the new screens ask for it too.
SELECT pg_temp.swap('control_private.hq_pr_say(uuid, text, text, jsonb)', $q$    INSERT INTO public.hq_product_discussions(product_id, goal_id, kind, title, created_by, via)
    VALUES (s.product, s.goal, v_text, control_private.hq_pr_text(a, 'title', 2, 200), p_actor, p_via) RETURNING * INTO d;$q$,
  $q$    IF s.product IS NULL AND s.goal IS NULL AND p_via = 'connector' THEN RAISE EXCEPTION 'place_required' USING ERRCODE = '22023'; END IF;
    INSERT INTO public.hq_product_discussions(product_id, goal_id, plan_id, plan_none, kind, title, created_by, via)
    VALUES (s.product, s.goal, control_private.hq_pr_plan_for(a, s.product, s.goal), a ->> 'planId' IS NULL AND coalesce(control_private.hq_pr_bool(a, 'noPlan'), false), v_text, control_private.hq_pr_text(a, 'title', 2, 200), p_actor, p_via) RETURNING * INTO d;$q$);
SELECT pg_temp.swap('control_private.hq_pr_say(uuid, text, text, jsonb)', $q$    IF a ? 'closed' THEN$q$,
  $q$    IF a ? 'planId' OR a ? 'noPlan' THEN
      d.plan_id := control_private.hq_pr_plan_for(a, d.product_id, d.goal_id);
      d.plan_none := d.plan_id IS NULL AND coalesce(control_private.hq_pr_bool(a, 'noPlan'), false);
    ELSIF d.plan_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM control_private.hq_pr_plans_over(d.product_id, d.goal_id) o WHERE o.id = d.plan_id) THEN
      d.plan_id := NULL; -- moved away from its plan
    END IF;
    IF a ? 'closed' THEN$q$);
SELECT pg_temp.swap('control_private.hq_pr_say(uuid, text, text, jsonb)', $q$SET title = d.title, product_id = d.product_id, goal_id = d.goal_id,$q$,
  $q$SET title = d.title, product_id = d.product_id, goal_id = d.goal_id, plan_id = d.plan_id, plan_none = d.plan_none,$q$);
-- Commenting on a plan's lines links a discussion that has no plan yet.
SELECT pg_temp.swap('control_private.hq_pr_post(uuid, text, uuid, jsonb)', $q$  PERFORM control_private.hq_pr_read_links(v_all, m.id, NULL, p_actor);$q$,
  $q$  UPDATE public.hq_product_discussions t SET plan_id = q.doc_id, plan_none = false
    FROM (SELECT v.doc_id FROM public.hq_product_comments y JOIN public.hq_product_doc_versions v ON v.id = y.version_id
      JOIN control_private.hq_pr_plans_over(d.product_id, d.goal_id) o ON o.id = v.doc_id WHERE y.message_id = m.id ORDER BY y.sort LIMIT 1) q
    WHERE t.id = d.id AND NOT EXISTS (SELECT 1 FROM control_private.hq_pr_plans_over(d.product_id, d.goal_id) o WHERE o.id = t.plan_id);
  PERFORM control_private.hq_pr_read_links(v_all, m.id, NULL, p_actor);$q$);

DROP FUNCTION pg_temp.swap(regprocedure, text, text);

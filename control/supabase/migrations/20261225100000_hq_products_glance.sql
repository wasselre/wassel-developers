-- The Products page answers at a glance (docs/hq/products.md): what step each product is at, whether its two plans
-- exist, its open discussions, what is new in them for the person reading, who mentioned them, and what changed last.
-- Reads only. The screens from before keep working: they ignore the new part.

-- A product's row covers its subproducts, as its page does; the two plans are the product's own.
CREATE FUNCTION control_private.hq_pr_glance(p_product uuid, p_actor uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  WITH mine AS MATERIALIZED (SELECT p.id, p.updated_at FROM public.hq_products p WHERE p.id = p_product OR (p.parent_id = p_product AND p.archived_at IS NULL)),
  goals AS MATERIALIZED (SELECT g.id, g.step, g.status, g.target_on, g.updated_at FROM public.hq_dev_goals g WHERE g.product_id IN (SELECT m.id FROM mine m)),
  talks AS MATERIALIZED (SELECT t.id, t.last_at, t.closed_at FROM public.hq_product_discussions t WHERE t.id IN (SELECT o.id FROM control_private.hq_pr_under(p_product) o)),
  docs AS MATERIALIZED (SELECT d.id, d.kind FROM public.hq_product_docs d WHERE d.archived_at IS NULL AND (d.product_id IN (SELECT m.id FROM mine m) OR d.goal_id IN (SELECT g.id FROM goals g))),
  working AS (SELECT g.* FROM goals g WHERE g.step <> 'live' AND g.status NOT IN ('done', 'dropped', 'paused')),
  changes AS (
    SELECT m.updated_at AS at, 'details' AS what FROM mine m
    UNION ALL SELECT g.updated_at, 'goal' FROM goals g
    UNION ALL SELECT n.at, 'now' FROM public.hq_product_now n WHERE n.product_id IN (SELECT m.id FROM mine m) OR n.goal_id IN (SELECT g.id FROM goals g)
    UNION ALL SELECT v.at, CASE d.kind WHEN 'plan' THEN 'plan' ELSE 'document' END FROM docs d JOIN public.hq_product_doc_versions v ON v.doc_id = d.id
    UNION ALL SELECT t.last_at, 'discussion' FROM talks t
    UNION ALL SELECT greatest(x.at, x.decided_at), 'decision' FROM public.hq_product_decisions x WHERE x.product_id IN (SELECT m.id FROM mine m) OR x.goal_id IN (SELECT g.id FROM goals g))
  SELECT jsonb_build_object(
    -- The furthest goal still being worked on; when none is, whether everything is live, postponed or not started.
    'status', coalesce((SELECT w.step FROM working w ORDER BY array_position(ARRAY['on_test', 'building', 'planning', 'wanted'], w.step) LIMIT 1),
      CASE WHEN EXISTS (SELECT 1 FROM goals g WHERE g.step <> 'live' AND g.status = 'paused') THEN 'paused'
        WHEN EXISTS (SELECT 1 FROM goals g WHERE g.status <> 'dropped') THEN 'live' ELSE 'none' END),
    'late', (SELECT count(*) FROM working w WHERE w.target_on < control_private.hq_today()),
    'plans', jsonb_build_object('business', NULL, 'technical', NULL) || coalesce((SELECT jsonb_object_agg(z.doc_type, jsonb_build_object('id', z.id, 'state',
        CASE WHEN z.proposed AND z.current_id IS NOT NULL THEN 'changing' WHEN z.proposed THEN 'waiting' WHEN control_private.hq_pr_plan_again(z.id) THEN 'again' ELSE 'agreed' END))
      FROM (SELECT d.id, d.doc_type, d.current_id, EXISTS (SELECT 1 FROM public.hq_product_doc_versions v WHERE v.doc_id = d.id AND v.state = 'proposed') AS proposed
        FROM public.hq_product_docs d WHERE d.product_id = p_product AND d.kind = 'plan' AND d.archived_at IS NULL) z WHERE z.proposed OR z.current_id IS NOT NULL), '{}'::jsonb),
    'talks', (SELECT count(*) FROM talks t WHERE t.closed_at IS NULL),
    -- New as a discussion's own row counts it: written by someone else since this person last read it.
    'unread', (SELECT count(*) FROM talks t JOIN public.hq_product_messages m ON m.discussion_id = t.id
      LEFT JOIN public.hq_product_reads r ON r.discussion_id = t.id AND r.user_id = p_actor
      WHERE t.closed_at IS NULL AND m.author IS DISTINCT FROM p_actor AND m.brought_at IS NULL AND m.at > coalesce(r.at, '-infinity'::timestamptz)),
    -- Every mention that My turn still holds for this person, in a message or in a plan.
    'mentions', (SELECT count(*) FROM public.hq_product_mentions n LEFT JOIN public.hq_product_messages m ON m.id = n.message_id LEFT JOIN public.hq_product_doc_versions v ON v.id = n.version_id
      WHERE n.user_id = p_actor AND n.closed_at IS NULL AND (m.discussion_id IN (SELECT t.id FROM talks t) OR v.doc_id IN (SELECT d.id FROM docs d))),
    'last', (SELECT jsonb_build_object('at', c.at, 'what', c.what) FROM changes c WHERE c.at IS NOT NULL ORDER BY c.at DESC, c.what LIMIT 1));
$$;
REVOKE ALL ON FUNCTION control_private.hq_pr_glance(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- The list keeps everything else as it is; the change must find its exact place once, or nothing is applied.
DO $do$
DECLARE v_text text := pg_get_functiondef('control_private.hq_pr_read(uuid, text, jsonb)'::regprocedure); v_old text := $q$'ownManager', q.manager_id, 'ownLead', q.lead_id, 'now',$q$;
BEGIN
  IF (length(v_text) - length(replace(v_text, v_old, ''))) / length(v_old) <> 1 THEN RAISE EXCEPTION 'hq_products_glance: the products list was not found once'; END IF;
  EXECUTE replace(v_text, v_old, $q$'ownManager', q.manager_id, 'ownLead', q.lead_id, 'glance', control_private.hq_pr_glance(q.id, p_actor), 'now',$q$);
END $do$;

-- The Wassel map after its first deployed review (2026-12-02).
-- 1. Coverage (DBW-1): a start or end box of the map (step kind 'start') that one of the flow's starts, ends or handoffs
--    names is placed by the flow itself: it counts as covered in full, and each step says which of the flow's points name
--    it ("points": start, end, handoff). Before, every flow carried each covered process's start and end boxes as gaps
--    that no station could close.
-- 2. Names (DBW-3): two flows of one workspace cannot share a name (compared without case and outer spaces); a retried
--    create is refused with flow_exists instead of making a twin.
-- Replaces control_private.hq_flow_coverage only; adds one trigger. Backward compatible: the coverage JSON gains a key.

CREATE OR REPLACE FUNCTION control_private.hq_flow_coverage(p_flow uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  WITH f AS (SELECT starts, ends, handoffs FROM public.hq_dev_flows WHERE id = p_flow),
  steps AS (
    SELECT st.*, fp.flow_id,
      -- The flow's own points that name this box (only start and end boxes are placed this way).
      CASE WHEN st.kind = 'start' THEN array_remove(ARRAY[
        CASE WHEN f.starts @> jsonb_build_array(jsonb_build_object('stepId', st.id::text)) THEN 'start' END,
        CASE WHEN f.ends @> jsonb_build_array(jsonb_build_object('stepId', st.id::text)) THEN 'end' END,
        CASE WHEN f.handoffs @> jsonb_build_array(jsonb_build_object('stepId', st.id::text)) THEN 'handoff' END], NULL)
      ELSE '{}'::text[] END AS points,
      EXISTS (SELECT 1 FROM public.hq_dev_flow_station_steps x JOIN public.hq_dev_flow_stations s ON s.id = x.station_id
        WHERE x.step_id = st.id AND s.flow_id = p_flow) AS by_station,
      EXISTS (SELECT 1 FROM public.hq_dev_flow_station_steps x JOIN public.hq_dev_flow_stations s ON s.id = x.station_id
        WHERE x.step_id = st.id AND s.flow_id = p_flow AND x.coverage = 'full') AS by_station_full,
      EXISTS (SELECT 1 FROM public.hq_dev_flow_questions q WHERE q.flow_id = p_flow AND st.id = ANY (q.step_ids)) AS by_question
    FROM public.hq_dev_flow_processes fp
    JOIN public.hq_dev_steps st ON st.process_id = fp.process_id AND st.kind <> 'note'
    CROSS JOIN f
    WHERE fp.flow_id = p_flow
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('processId', p.id, 'title', p.title, 'workspace', p.workspace, 'stage', p.stage,
      'confirmed', p.confirmed,
      'steps', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'title', st.title, 'kind', st.kind,
          'points', to_jsonb(st.points),
          'stations', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'number', s.sort, 'title', s.title,
              'coverage', x.coverage, 'part', x.part) ORDER BY s.sort), '[]'::jsonb)
            FROM public.hq_dev_flow_station_steps x JOIN public.hq_dev_flow_stations s ON s.id = x.station_id
            WHERE x.step_id = st.id AND s.flow_id = p_flow),
          'questions', (SELECT coalesce(jsonb_agg(q.number ORDER BY q.number), '[]'::jsonb) FROM public.hq_dev_flow_questions q
            WHERE q.flow_id = p_flow AND st.id = ANY (q.step_ids))) ORDER BY st.sort, st.created_at), '[]'::jsonb)
        FROM steps st WHERE st.process_id = p.id),
      'total', (SELECT count(*) FROM steps st WHERE st.process_id = p.id),
      -- Placed: covered by a station, or a start or end box the flow's own points name.
      'covered', (SELECT count(*) FROM steps st WHERE st.process_id = p.id AND (st.by_station OR cardinality(st.points) > 0)),
      'full', (SELECT count(*) FROM steps st WHERE st.process_id = p.id AND (st.by_station_full OR cardinality(st.points) > 0)),
      -- Not placed, but a question of the flow cites it: left out on purpose for now.
      'leftOut', (SELECT count(*) FROM steps st WHERE st.process_id = p.id AND NOT st.by_station AND cardinality(st.points) = 0
        AND st.by_question))
    ORDER BY fp.sort, p.sort, p.created_at), '[]'::jsonb)
  FROM public.hq_dev_flow_processes fp JOIN public.hq_dev_processes p ON p.id = fp.process_id WHERE fp.flow_id = p_flow;
$$;

-- One name per flow in a workspace (DBW-3).
CREATE FUNCTION control_private.hq_flow_title_unique() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.hq_dev_flows o WHERE o.workspace = NEW.workspace AND o.id <> NEW.id
      AND lower(btrim(o.title)) = lower(btrim(NEW.title))) THEN
    RAISE EXCEPTION 'flow_exists' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION control_private.hq_flow_title_unique() FROM PUBLIC;

CREATE TRIGGER hq_dev_flows_title_unique BEFORE INSERT OR UPDATE OF title, workspace ON public.hq_dev_flows
  FOR EACH ROW EXECUTE FUNCTION control_private.hq_flow_title_unique();

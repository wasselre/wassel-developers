-- HQ development space: the Wassel map («خريطة وصل»), owner decision 2026-12-02 (docs/hq/dev-space.md, "The Wassel map").
-- A flow is how a piece of work should run inside Wassel, drafted from the business map: it covers one or more
-- processes (many to many), is made of stations (who does what, where, with which fields), creates or changes records
-- whose states it moves, and hands off to other flows. The business map (processes, steps, sources, status,
-- confirmation) stays as it is.
--
-- Stages (owner decision 2026-12-02): the work stages move to flows (drafting, comparing with the app, refining the flow
-- and the map, building, testing, ready). A process keeps the map's own two: mapping and mapped (its map is enough to
-- draft a flow from). No live process was past mapping when this was decided.
--
-- Control chain only. Flows have their own dispatcher, control_private.hq_flows_run(actor, via, op, args), reached from
-- HQ through public.hq_dev_flows (hq.dev.use) and from Claude through public.hq_dev_flows_connector (service role, the
-- same personal hqd_ tokens), like development goals. The development space's own dispatcher is not rewritten.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- Process stages: the business map's own two.

ALTER TABLE public.hq_dev_processes DROP CONSTRAINT hq_dev_processes_stage_check;
INSERT INTO public.fleet_audit(actor, action, slug, detail)
SELECT 'migration', 'hq_dev_process_stage', NULL,
  jsonb_build_object('process', p.id, 'workspace', p.workspace, 'stage', 'mapped', 'from', p.stage, 'via', 'migration')
FROM public.hq_dev_processes p WHERE p.stage NOT IN ('mapping', 'mapped');
UPDATE public.hq_dev_processes SET stage = 'mapped', stage_at = now() WHERE stage NOT IN ('mapping', 'mapped');
ALTER TABLE public.hq_dev_processes ADD CONSTRAINT hq_dev_processes_stage_check CHECK (stage IN ('mapping', 'mapped'));

-- ---------------------------------------------------------------------------------------------------------------
-- Tables

CREATE TABLE public.hq_dev_flows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace text NOT NULL REFERENCES public.hq_dev_workspaces(key),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 200),
  summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 20000),
  stage text NOT NULL DEFAULT 'drafting' CHECK (stage IN ('drafting', 'comparing', 'refining', 'building', 'testing', 'ready')),
  stage_at timestamptz,
  -- [{text, stepId?, flowId?}]: where it starts (a step of the map, or a flow that hands off to it). Several allowed.
  starts jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(starts) = 'array'),
  -- [{text, stepId?}]
  ends jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(ends) = 'array'),
  -- [{text, flowId?, stepId?}]: what it hands off, to which flow, at which step of the map.
  handoffs jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(handoffs) = 'array'),
  -- [{name, detail}]: what it needs from the company's settings (a list of services, a grace period).
  settings jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(settings) = 'array'),
  sort integer NOT NULL DEFAULT 0,
  -- The last open question's number: numbers are never reused, since stations and notes cite them.
  question_seq integer NOT NULL DEFAULT 0,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
CREATE INDEX hq_dev_flows_workspace ON public.hq_dev_flows(workspace, sort, created_at);

-- The processes a flow covers (its scope on the business map).
CREATE TABLE public.hq_dev_flow_processes (
  flow_id uuid NOT NULL REFERENCES public.hq_dev_flows(id) ON DELETE CASCADE,
  process_id uuid NOT NULL REFERENCES public.hq_dev_processes(id) ON DELETE CASCADE,
  sort integer NOT NULL DEFAULT 0,
  PRIMARY KEY (flow_id, process_id)
);
CREATE INDEX hq_dev_flow_processes_process ON public.hq_dev_flow_processes(process_id);

-- Records a flow creates or changes (a management request, a schedule of payments), with their states.
CREATE TABLE public.hq_dev_flow_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  flow_id uuid NOT NULL REFERENCES public.hq_dev_flows(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  action text NOT NULL DEFAULT 'creates' CHECK (action IN ('creates', 'changes')),
  -- The items inside it that have their own states (each payment of a schedule); empty when none.
  item_name text NOT NULL DEFAULT '' CHECK (char_length(item_name) <= 200),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 4000),
  sort integer NOT NULL DEFAULT 0,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
CREATE INDEX hq_dev_flow_records_flow ON public.hq_dev_flow_records(flow_id, sort);

CREATE TABLE public.hq_dev_flow_states (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_id uuid NOT NULL REFERENCES public.hq_dev_flow_records(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  -- Of the record as a whole, or of each item in it.
  scope text NOT NULL DEFAULT 'record' CHECK (scope IN ('record', 'item')),
  -- Moved by a station, or by time (its rule says when: "two weeks before it is due").
  changed_by text NOT NULL DEFAULT 'station' CHECK (changed_by IN ('station', 'time')),
  time_rule text NOT NULL DEFAULT '' CHECK (char_length(time_rule) <= 1000),
  -- A state the map does not settle yet (an open question).
  open boolean NOT NULL DEFAULT false,
  -- States shown on one line together (the main line, the late line...); empty is the first line.
  line text NOT NULL DEFAULT '' CHECK (char_length(line) <= 200),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
  sort integer NOT NULL DEFAULT 0,
  CHECK (changed_by = 'time' OR time_rule = '')
);
CREATE INDEX hq_dev_flow_states_record ON public.hq_dev_flow_states(record_id, sort);

CREATE TABLE public.hq_dev_flow_stations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  flow_id uuid NOT NULL REFERENCES public.hq_dev_flows(id) ON DELETE CASCADE,
  -- Its number in the flow, 1..n, kept without gaps.
  sort integer NOT NULL,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 200),
  -- system user, the system on its own, or an external party (the owner, a tenant, a supplier).
  executor text NOT NULL CHECK (executor IN ('user', 'system', 'external')),
  role text NOT NULL DEFAULT '' CHECK (char_length(role) <= 200),
  place text CHECK (place IS NULL OR place IN ('phone', 'desk', 'both')),
  -- When a system station runs (an event or a time).
  runs_when text NOT NULL DEFAULT '' CHECK (char_length(runs_when) <= 2000),
  what_happens text NOT NULL DEFAULT '' CHECK (char_length(what_happens) <= 20000),
  -- [{recordId?, record, detail}]: records it reads, from an earlier flow or station.
  reads jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(reads) = 'array'),
  -- [{text, source: map|proposal, stepId?, appMark?, appNote?}]: what Wassel refuses or warns about, each marked
  -- against the app when the flow is compared.
  checks jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(checks) = 'array'),
  screen_idea text NOT NULL DEFAULT '' CHECK (char_length(screen_idea) <= 20000),
  screen_file uuid REFERENCES public.hq_dev_files(id) ON DELETE SET NULL,
  -- Then: the new states (of this flow's records), what else changes, and who is told.
  then_states uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(then_states) <= 20),
  then_note text NOT NULL DEFAULT '' CHECK (char_length(then_note) <= 2000),
  then_notify text NOT NULL DEFAULT '' CHECK (char_length(then_notify) <= 1000),
  -- Compared with the app (filled at the comparing stage): already there, there but different, or missing.
  app_mark text CHECK (app_mark IS NULL OR app_mark IN ('exists', 'differs', 'missing')),
  app_note text NOT NULL DEFAULT '' CHECK (char_length(app_note) <= 4000),
  -- What the app has here that the flow does not (found when comparing).
  app_extras text NOT NULL DEFAULT '' CHECK (char_length(app_extras) <= 4000),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
CREATE INDEX hq_dev_flow_stations_flow ON public.hq_dev_flow_stations(flow_id, sort);

-- The business steps a station covers, in full or in part (and which part).
-- A step deleted from the map leaves its row with step_id NULL and its title kept, so the station shows it as removed
-- instead of silently covering less.
CREATE TABLE public.hq_dev_flow_station_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id uuid NOT NULL REFERENCES public.hq_dev_flow_stations(id) ON DELETE CASCADE,
  step_id uuid REFERENCES public.hq_dev_steps(id) ON DELETE SET NULL,
  step_title text NOT NULL DEFAULT '' CHECK (char_length(step_title) <= 200),
  coverage text NOT NULL DEFAULT 'full' CHECK (coverage IN ('full', 'partial')),
  part text NOT NULL DEFAULT '' CHECK (char_length(part) <= 1000),
  sort integer NOT NULL DEFAULT 0,
  UNIQUE (station_id, step_id),
  CHECK (coverage = 'full' OR char_length(btrim(part)) > 0)
);
CREATE INDEX hq_dev_flow_station_steps_step ON public.hq_dev_flow_station_steps(step_id);

CREATE TABLE public.hq_dev_flow_fields (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id uuid NOT NULL REFERENCES public.hq_dev_flow_stations(id) ON DELETE CASCADE,
  sort integer NOT NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  -- A heading inside the screen (fees, permissions...), empty when the screen has none.
  section text NOT NULL DEFAULT '' CHECK (char_length(section) <= 200),
  need text NOT NULL CHECK (need IN ('required', 'conditional', 'optional')),
  condition text NOT NULL DEFAULT '' CHECK (char_length(condition) <= 1000),
  -- Where the value comes from: typed, picked from a list, filled by Wassel, the camera, a file.
  origin text NOT NULL CHECK (origin IN ('typed', 'picked', 'wassel', 'camera', 'file')),
  origin_note text NOT NULL DEFAULT '' CHECK (char_length(origin_note) <= 1000),
  -- Why: a step in any process of the map, and a few words. A field with no source in the map is a proposal.
  reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 2000),
  reason_step uuid REFERENCES public.hq_dev_steps(id) ON DELETE SET NULL,
  -- The reason step's title, kept when that step is deleted from the map (then reason_step is NULL).
  reason_step_title text NOT NULL DEFAULT '' CHECK (char_length(reason_step_title) <= 200),
  proposal boolean NOT NULL DEFAULT false,
  app_mark text CHECK (app_mark IS NULL OR app_mark IN ('exists', 'differs', 'missing')),
  app_note text NOT NULL DEFAULT '' CHECK (char_length(app_note) <= 4000),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CHECK (need <> 'conditional' OR char_length(btrim(condition)) > 0),
  CHECK (NOT (proposal AND reason_step IS NOT NULL))
);
CREATE INDEX hq_dev_flow_fields_station ON public.hq_dev_flow_fields(station_id, sort);
CREATE INDEX hq_dev_flow_fields_reason ON public.hq_dev_flow_fields(reason_step);

-- Open questions a flow brings up, numbered per flow (stations cite them by number), for Muhammad or an operator.
CREATE TABLE public.hq_dev_flow_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  flow_id uuid NOT NULL REFERENCES public.hq_dev_flows(id) ON DELETE CASCADE,
  number integer NOT NULL CHECK (number > 0),
  text text NOT NULL CHECK (char_length(btrim(text)) BETWEEN 2 AND 4000),
  station_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(station_ids) <= 50),
  -- Business steps it concerns: an uncovered step a question cites is deliberately left out for now, not forgotten.
  step_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(step_ids) <= 50),
  -- Raised from outside the map (a tax rule, a platform), marked as such.
  outside_map boolean NOT NULL DEFAULT false,
  -- Whom it is for: the product owner or an operator in the field; NULL when not said.
  ask_of text CHECK (ask_of IS NULL OR ask_of IN ('product', 'operator')),
  -- The flow's stage when it was raised (a question from comparing with the app reads differently from a draft's).
  raised_stage text NOT NULL DEFAULT 'drafting' CHECK (raised_stage IN ('drafting', 'comparing', 'refining', 'building', 'testing', 'ready')),
  answer text NOT NULL DEFAULT '' CHECK (char_length(answer) <= 4000),
  answered_by text,
  answered_at timestamptz,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  UNIQUE (flow_id, number)
);

-- Development tickets opened from (or linked to) a station. The ticket also targets the steps the station covers.
CREATE TABLE public.hq_dev_ticket_stations (
  ticket_id uuid NOT NULL REFERENCES public.hq_dev_tickets(id) ON DELETE CASCADE,
  station_id uuid NOT NULL REFERENCES public.hq_dev_flow_stations(id) ON DELETE CASCADE,
  PRIMARY KEY (ticket_id, station_id)
);
CREATE INDEX hq_dev_ticket_stations_station ON public.hq_dev_ticket_stations(station_id);

-- A station's screen idea: a picture or a standalone HTML mockup, in the same private bucket.
ALTER TABLE public.hq_dev_files DROP CONSTRAINT hq_dev_files_owner_kind_check;
ALTER TABLE public.hq_dev_files ADD CONSTRAINT hq_dev_files_owner_kind_check CHECK (owner_kind IN ('source', 'ticket', 'screen', 'station'));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hq_dev_flows', 'hq_dev_flow_processes', 'hq_dev_flow_records', 'hq_dev_flow_states',
    'hq_dev_flow_stations', 'hq_dev_flow_station_steps', 'hq_dev_flow_fields', 'hq_dev_flow_questions', 'hq_dev_ticket_stations'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Argument helpers (errors name the argument: invalid_<name>)

-- A JSON array argument: NULL when absent; invalid_<name> when not an array or longer than p_max.
CREATE FUNCTION control_private.hq_flow_array(a jsonb, p_name text, p_max integer) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF a IS NULL OR NOT a ? p_name OR jsonb_typeof(a -> p_name) = 'null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(a -> p_name) <> 'array' OR jsonb_array_length(a -> p_name) > p_max THEN
    RAISE EXCEPTION 'invalid_%', p_name USING ERRCODE = '22023';
  END IF;
  RETURN a -> p_name;
END $$;

-- A string inside an array element: trimmed; '' when absent and p_min is 0; invalid_<err> otherwise.
CREATE FUNCTION control_private.hq_flow_str(e jsonb, p_key text, p_min integer, p_max integer, p_err text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v text;
BEGIN
  IF jsonb_typeof(e) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_%', p_err USING ERRCODE = '22023'; END IF;
  IF NOT e ? p_key OR jsonb_typeof(e -> p_key) = 'null' THEN
    IF p_min > 0 THEN RAISE EXCEPTION 'invalid_%', p_err USING ERRCODE = '22023'; END IF;
    RETURN '';
  END IF;
  IF jsonb_typeof(e -> p_key) <> 'string' THEN RAISE EXCEPTION 'invalid_%', p_err USING ERRCODE = '22023'; END IF;
  v := btrim(e ->> p_key);
  IF char_length(v) < p_min OR char_length(v) > p_max THEN RAISE EXCEPTION 'invalid_%', p_err USING ERRCODE = '22023'; END IF;
  RETURN v;
END $$;

-- A UUID inside an array element: NULL when absent or empty; invalid_<err> when malformed.
CREATE FUNCTION control_private.hq_flow_id(e jsonb, p_key text, p_err text) RETURNS uuid
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v text;
BEGIN
  IF jsonb_typeof(e) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_%', p_err USING ERRCODE = '22023'; END IF;
  IF NOT e ? p_key OR jsonb_typeof(e -> p_key) = 'null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(e -> p_key) <> 'string' THEN RAISE EXCEPTION 'invalid_%', p_err USING ERRCODE = '22023'; END IF;
  v := e ->> p_key;
  IF v = '' THEN RETURN NULL; END IF;
  IF v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'invalid_%', p_err USING ERRCODE = '22023'; END IF;
  RETURN v::uuid;
END $$;

-- A boolean argument: NULL when absent; invalid_<name> when not a boolean.
CREATE FUNCTION control_private.hq_flow_bool(a jsonb, p_name text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF a IS NULL OR NOT a ? p_name OR jsonb_typeof(a -> p_name) = 'null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(a -> p_name) <> 'boolean' THEN RAISE EXCEPTION 'invalid_%', p_name USING ERRCODE = '22023'; END IF;
  RETURN (a ->> p_name)::boolean;
END $$;

-- Starts, ends and handoffs: [{text, stepId?, flowId?}] (ends take no flowId). Steps and flows must exist; a flow does
-- not start from or hand off to itself.
CREATE FUNCTION control_private.hq_flow_points(a jsonb, p_name text, p_self uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE arr jsonb; e jsonb; result jsonb := '[]'::jsonb; v_text text; v_step uuid; v_flow uuid; v_removed text;
BEGIN
  arr := control_private.hq_flow_array(a, p_name, 20);
  IF arr IS NULL THEN RETURN NULL; END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(arr) LOOP
    v_text := control_private.hq_flow_str(e, 'text', 1, 1000, p_name);
    v_step := control_private.hq_flow_id(e, 'stepId', p_name);
    v_flow := CASE WHEN p_name = 'ends' THEN NULL ELSE control_private.hq_flow_id(e, 'flowId', p_name) END;
    -- A step removed from the map is kept by name (removedStep) until the line is given another step or deleted.
    v_removed := CASE WHEN v_step IS NULL THEN nullif(control_private.hq_flow_str(e, 'removedStep', 0, 200, p_name), '') END;
    IF v_step IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.hq_dev_steps s WHERE s.id = v_step) THEN
      RAISE EXCEPTION 'step_not_found' USING ERRCODE = 'P0002';
    END IF;
    IF v_flow IS NOT NULL AND (v_flow = p_self OR NOT EXISTS (SELECT 1 FROM public.hq_dev_flows f WHERE f.id = v_flow)) THEN
      RAISE EXCEPTION 'flow_not_found' USING ERRCODE = 'P0002';
    END IF;
    result := result || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('text', v_text, 'stepId', v_step, 'flowId', v_flow, 'removedStep', v_removed)));
  END LOOP;
  RETURN result;
END $$;

-- What a step is called and where it sits, for any stored step id (NULL fields when the step was deleted).
CREATE FUNCTION control_private.hq_flow_step_ref(p_step uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('stepId', p_step, 'stepTitle', st.title, 'stepKind', st.kind, 'processId', p.id,
    'processTitle', p.title, 'workspace', p.workspace)
  FROM (SELECT p_step AS id) x LEFT JOIN public.hq_dev_steps st ON st.id = x.id LEFT JOIN public.hq_dev_processes p ON p.id = st.process_id;
$$;

-- Starts, ends and handoffs as read: each with its step's and flow's names.
CREATE FUNCTION control_private.hq_flow_points_json(p jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT coalesce(jsonb_agg(
    jsonb_build_object('text', e ->> 'text', 'flowId', e ->> 'flowId', 'removedStep', e ->> 'removedStep',
      'flowTitle', (SELECT f.title FROM public.hq_dev_flows f WHERE f.id::text = e ->> 'flowId'),
      'flowStage', (SELECT f.stage FROM public.hq_dev_flows f WHERE f.id::text = e ->> 'flowId'))
    || CASE WHEN e ? 'stepId' THEN control_private.hq_flow_step_ref((e ->> 'stepId')::uuid) ELSE '{}'::jsonb END
    ORDER BY i), '[]'::jsonb)
  FROM jsonb_array_elements(coalesce(p, '[]'::jsonb)) WITH ORDINALITY AS t(e, i);
$$;

-- Stations of a flow numbered 1..n without gaps, in their order.
CREATE FUNCTION control_private.hq_flow_renumber(p_flow uuid) RETURNS void
LANGUAGE sql SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.hq_dev_flow_stations s SET sort = r.n
  FROM (SELECT x.id, row_number() OVER (ORDER BY x.sort, x.created_at, x.id) AS n FROM public.hq_dev_flow_stations x WHERE x.flow_id = p_flow) r
  WHERE s.id = r.id AND s.sort IS DISTINCT FROM r.n;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- How things read

CREATE FUNCTION control_private.hq_flow_field_json(fd public.hq_dev_flow_fields) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', fd.id, 'stationId', fd.station_id, 'sort', fd.sort, 'name', fd.name, 'section', fd.section,
    'need', fd.need, 'condition', fd.condition, 'origin', fd.origin, 'originNote', fd.origin_note, 'reason', fd.reason,
    'reasonStepId', fd.reason_step, 'reasonStepRemoved', CASE WHEN fd.reason_step IS NULL AND fd.reason_step_title <> '' THEN fd.reason_step_title END,
    'proposal', fd.proposal, 'appMark', fd.app_mark, 'appNote', fd.app_note,
    'updatedAt', fd.updated_at, 'version', fd.version)
  || CASE WHEN fd.reason_step IS NULL THEN '{}'::jsonb ELSE jsonb_build_object(
      'reasonStepTitle', (SELECT st.title FROM public.hq_dev_steps st WHERE st.id = fd.reason_step),
      'reasonProcessId', (SELECT st.process_id FROM public.hq_dev_steps st WHERE st.id = fd.reason_step),
      'reasonProcessTitle', (SELECT p.title FROM public.hq_dev_steps st JOIN public.hq_dev_processes p ON p.id = st.process_id WHERE st.id = fd.reason_step)) END;
$$;

CREATE FUNCTION control_private.hq_flow_station_json(s public.hq_dev_flow_stations) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', s.id, 'flowId', s.flow_id, 'number', s.sort, 'title', s.title, 'executor', s.executor,
    'role', s.role, 'place', s.place, 'runsWhen', s.runs_when, 'whatHappens', s.what_happens,
    'covers', (SELECT coalesce(jsonb_agg(jsonb_build_object('coverage', x.coverage, 'part', x.part)
        || CASE WHEN x.step_id IS NULL THEN jsonb_build_object('stepId', NULL, 'stepTitle', x.step_title, 'removed', true)
           ELSE control_private.hq_flow_step_ref(x.step_id) || jsonb_build_object('removed', false) END ORDER BY x.sort, x.id), '[]'::jsonb)
      FROM public.hq_dev_flow_station_steps x WHERE x.station_id = s.id),
    'reads', (SELECT coalesce(jsonb_agg(jsonb_build_object('recordId', r.id, 'record', coalesce(r.name, e ->> 'record'),
        'detail', coalesce(e ->> 'detail', ''), 'flowId', r.flow_id, 'flowTitle', f.title) ORDER BY i), '[]'::jsonb)
      FROM jsonb_array_elements(s.reads) WITH ORDINALITY AS t(e, i)
      LEFT JOIN public.hq_dev_flow_records r ON r.id::text = e ->> 'recordId'
      LEFT JOIN public.hq_dev_flows f ON f.id = r.flow_id),
    'checks', (SELECT coalesce(jsonb_agg(jsonb_build_object('text', e ->> 'text', 'source', e ->> 'source',
        'appMark', e ->> 'appMark', 'appNote', coalesce(e ->> 'appNote', ''), 'removedStep', e ->> 'removedStep')
        || CASE WHEN e ? 'stepId' THEN control_private.hq_flow_step_ref((e ->> 'stepId')::uuid) ELSE '{}'::jsonb END ORDER BY i), '[]'::jsonb)
      FROM jsonb_array_elements(s.checks) WITH ORDINALITY AS t(e, i)),
    'fields', (SELECT coalesce(jsonb_agg(control_private.hq_flow_field_json(fd) ORDER BY fd.sort, fd.created_at), '[]'::jsonb)
      FROM public.hq_dev_flow_fields fd WHERE fd.station_id = s.id),
    'screenIdea', s.screen_idea,
    'screenFile', (SELECT control_private.hq_dev_file_json(fl) FROM public.hq_dev_files fl WHERE fl.id = s.screen_file),
    'thenStates', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'scope', st.scope,
        'recordId', r.id, 'record', r.name, 'itemName', r.item_name) ORDER BY array_position(s.then_states, st.id)), '[]'::jsonb)
      FROM public.hq_dev_flow_states st JOIN public.hq_dev_flow_records r ON r.id = st.record_id WHERE st.id = ANY (s.then_states)),
    'thenNote', s.then_note, 'notify', s.then_notify, 'appMark', s.app_mark, 'appNote', s.app_note, 'appExtras', s.app_extras,
    'questions', (SELECT coalesce(jsonb_agg(q.number ORDER BY q.number), '[]'::jsonb) FROM public.hq_dev_flow_questions q
      WHERE q.flow_id = s.flow_id AND s.id = ANY (q.station_ids)),
    'tickets', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'number', t.number, 'title', t.title, 'status', t.status)
        ORDER BY t.number), '[]'::jsonb)
      FROM public.hq_dev_ticket_stations x JOIN public.hq_dev_tickets t ON t.id = x.ticket_id WHERE x.station_id = s.id),
    'updatedAt', s.updated_at, 'version', s.version);
$$;

CREATE FUNCTION control_private.hq_flow_record_json(r public.hq_dev_flow_records) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', r.id, 'flowId', r.flow_id, 'name', r.name, 'action', r.action, 'itemName', r.item_name,
    'note', r.note, 'sort', r.sort, 'updatedAt', r.updated_at, 'version', r.version,
    'states', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'scope', st.scope, 'by', st.changed_by,
        'timeRule', st.time_rule, 'open', st.open, 'line', st.line, 'note', st.note, 'sort', st.sort) ORDER BY st.sort, st.id), '[]'::jsonb)
      FROM public.hq_dev_flow_states st WHERE st.record_id = r.id),
    -- Stations (of any flow) that read this record.
    'readBy', (SELECT coalesce(jsonb_agg(jsonb_build_object('stationId', s.id, 'station', s.title, 'number', s.sort,
        'flowId', f.id, 'flowTitle', f.title) ORDER BY f.title, s.sort), '[]'::jsonb)
      FROM public.hq_dev_flow_stations s JOIN public.hq_dev_flows f ON f.id = s.flow_id
      WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(s.reads) e WHERE e ->> 'recordId' = r.id::text)));
$$;

-- Steps (not notes) of the processes a flow covers, each with the stations of this flow that cover it.
CREATE FUNCTION control_private.hq_flow_coverage(p_flow uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('processId', p.id, 'title', p.title, 'workspace', p.workspace, 'stage', p.stage,
      'confirmed', p.confirmed,
      'steps', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'title', st.title, 'kind', st.kind,
          'stations', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'number', s.sort, 'title', s.title,
              'coverage', x.coverage, 'part', x.part) ORDER BY s.sort), '[]'::jsonb)
            FROM public.hq_dev_flow_station_steps x JOIN public.hq_dev_flow_stations s ON s.id = x.station_id
            WHERE x.step_id = st.id AND s.flow_id = p_flow),
          'questions', (SELECT coalesce(jsonb_agg(q.number ORDER BY q.number), '[]'::jsonb) FROM public.hq_dev_flow_questions q
            WHERE q.flow_id = p_flow AND st.id = ANY (q.step_ids))) ORDER BY st.sort, st.created_at), '[]'::jsonb)
        FROM public.hq_dev_steps st WHERE st.process_id = p.id AND st.kind <> 'note'),
      'total', (SELECT count(*) FROM public.hq_dev_steps st WHERE st.process_id = p.id AND st.kind <> 'note'),
      'covered', (SELECT count(*) FROM public.hq_dev_steps st WHERE st.process_id = p.id AND st.kind <> 'note'
        AND EXISTS (SELECT 1 FROM public.hq_dev_flow_station_steps x JOIN public.hq_dev_flow_stations s ON s.id = x.station_id
          WHERE x.step_id = st.id AND s.flow_id = p_flow)),
      -- Covered by at least one station in full.
      'full', (SELECT count(*) FROM public.hq_dev_steps st WHERE st.process_id = p.id AND st.kind <> 'note'
        AND EXISTS (SELECT 1 FROM public.hq_dev_flow_station_steps x JOIN public.hq_dev_flow_stations s ON s.id = x.station_id
          WHERE x.step_id = st.id AND s.flow_id = p_flow AND x.coverage = 'full')),
      -- Not covered, but a question of the flow cites it: left out on purpose for now.
      'leftOut', (SELECT count(*) FROM public.hq_dev_steps st WHERE st.process_id = p.id AND st.kind <> 'note'
        AND NOT EXISTS (SELECT 1 FROM public.hq_dev_flow_station_steps x JOIN public.hq_dev_flow_stations s ON s.id = x.station_id
          WHERE x.step_id = st.id AND s.flow_id = p_flow)
        AND EXISTS (SELECT 1 FROM public.hq_dev_flow_questions q WHERE q.flow_id = p_flow AND st.id = ANY (q.step_ids))))
    ORDER BY fp.sort, p.sort, p.created_at), '[]'::jsonb)
  FROM public.hq_dev_flow_processes fp JOIN public.hq_dev_processes p ON p.id = fp.process_id WHERE fp.flow_id = p_flow;
$$;

-- A flow as listed (p_full false) or in full.
CREATE FUNCTION control_private.hq_flow_json(f public.hq_dev_flows, p_full boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_cov jsonb := control_private.hq_flow_coverage(f.id); v jsonb;
BEGIN
  v := jsonb_build_object('id', f.id, 'workspace', f.workspace, 'title', f.title, 'stage', f.stage, 'stageAt', f.stage_at,
    'sort', f.sort, 'createdAt', f.created_at, 'updatedAt', f.updated_at, 'version', f.version,
    'processes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'workspace', p.workspace)
        ORDER BY fp.sort, p.sort, p.created_at), '[]'::jsonb)
      FROM public.hq_dev_flow_processes fp JOIN public.hq_dev_processes p ON p.id = fp.process_id WHERE fp.flow_id = f.id),
    -- Processes its stations touch beyond the ones it covers (a step of process 5 split with another flow).
    'touches', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'workspace', p.workspace) ORDER BY p.workspace, p.sort, p.created_at), '[]'::jsonb)
      FROM public.hq_dev_processes p WHERE p.id IN (SELECT st.process_id FROM public.hq_dev_flow_station_steps x
          JOIN public.hq_dev_flow_stations s ON s.id = x.station_id JOIN public.hq_dev_steps st ON st.id = x.step_id WHERE s.flow_id = f.id)
        AND p.id NOT IN (SELECT fp.process_id FROM public.hq_dev_flow_processes fp WHERE fp.flow_id = f.id)),
    'strip', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'number', s.sort, 'title', s.title, 'executor', s.executor,
        'appMark', s.app_mark) ORDER BY s.sort), '[]'::jsonb) FROM public.hq_dev_flow_stations s WHERE s.flow_id = f.id),
    'roles', (SELECT coalesce(jsonb_agg(DISTINCT s.role), '[]'::jsonb) FROM public.hq_dev_flow_stations s WHERE s.flow_id = f.id AND s.role <> ''),
    'fieldCounts', (SELECT jsonb_build_object('total', count(*), 'required', count(*) FILTER (WHERE fd.need = 'required'),
        'conditional', count(*) FILTER (WHERE fd.need = 'conditional'), 'optional', count(*) FILTER (WHERE fd.need = 'optional'),
        'proposals', count(*) FILTER (WHERE fd.proposal), 'marked', count(*) FILTER (WHERE fd.app_mark IS NOT NULL))
      FROM public.hq_dev_flow_fields fd JOIN public.hq_dev_flow_stations s ON s.id = fd.station_id WHERE s.flow_id = f.id),
    'questionCounts', (SELECT jsonb_build_object('total', count(*), 'open', count(*) FILTER (WHERE q.answer = ''))
      FROM public.hq_dev_flow_questions q WHERE q.flow_id = f.id),
    'coverageCounts', jsonb_build_object(
      'total', (SELECT coalesce(sum((c ->> 'total')::integer), 0) FROM jsonb_array_elements(v_cov) c),
      'covered', (SELECT coalesce(sum((c ->> 'covered')::integer), 0) FROM jsonb_array_elements(v_cov) c),
      'full', (SELECT coalesce(sum((c ->> 'full')::integer), 0) FROM jsonb_array_elements(v_cov) c),
      'leftOut', (SELECT coalesce(sum((c ->> 'leftOut')::integer), 0) FROM jsonb_array_elements(v_cov) c)),
    -- How far the comparison with the app has got (BW-4): marked and missing, per kind.
    'markCounts', jsonb_build_object(
      'stations', (SELECT jsonb_build_object('total', count(*), 'marked', count(*) FILTER (WHERE s.app_mark IS NOT NULL),
          'missing', count(*) FILTER (WHERE s.app_mark = 'missing'), 'differs', count(*) FILTER (WHERE s.app_mark = 'differs'))
        FROM public.hq_dev_flow_stations s WHERE s.flow_id = f.id),
      'fields', (SELECT jsonb_build_object('total', count(*), 'marked', count(*) FILTER (WHERE fd.app_mark IS NOT NULL),
          'missing', count(*) FILTER (WHERE fd.app_mark = 'missing'), 'differs', count(*) FILTER (WHERE fd.app_mark = 'differs'))
        FROM public.hq_dev_flow_fields fd JOIN public.hq_dev_flow_stations s ON s.id = fd.station_id WHERE s.flow_id = f.id),
      'checks', (SELECT jsonb_build_object('total', count(*), 'marked', count(*) FILTER (WHERE e ? 'appMark'),
          'missing', count(*) FILTER (WHERE e ->> 'appMark' = 'missing'), 'differs', count(*) FILTER (WHERE e ->> 'appMark' = 'differs'))
        FROM public.hq_dev_flow_stations s, jsonb_array_elements(s.checks) e WHERE s.flow_id = f.id)),
    -- Its records, for other flows' stations to read from (BW-3).
    'recordList', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'itemName', r.item_name) ORDER BY r.sort, r.created_at), '[]'::jsonb)
      FROM public.hq_dev_flow_records r WHERE r.flow_id = f.id),
    'handoffs', control_private.hq_flow_points_json(f.handoffs),
    'tickets', (SELECT jsonb_build_object('open', count(DISTINCT t.id) FILTER (WHERE t.status NOT IN ('done', 'dropped')), 'total', count(DISTINCT t.id))
      FROM public.hq_dev_ticket_stations x JOIN public.hq_dev_flow_stations s ON s.id = x.station_id
      JOIN public.hq_dev_tickets t ON t.id = x.ticket_id WHERE s.flow_id = f.id));
  IF NOT p_full THEN RETURN v || jsonb_build_object('summaryStart', left(f.summary, 240)); END IF;
  RETURN v || jsonb_build_object('summary', f.summary,
    'starts', control_private.hq_flow_points_json(f.starts),
    'ends', control_private.hq_flow_points_json(f.ends),
    'settings', f.settings,
    -- Flows that hand off to this one.
    'handedFrom', (SELECT coalesce(jsonb_agg(jsonb_build_object('flowId', o.id, 'flowTitle', o.title, 'text', e ->> 'text') ORDER BY o.title), '[]'::jsonb)
      FROM public.hq_dev_flows o, jsonb_array_elements(o.handoffs) e WHERE e ->> 'flowId' = f.id::text),
    'records', (SELECT coalesce(jsonb_agg(control_private.hq_flow_record_json(r) ORDER BY r.sort, r.created_at), '[]'::jsonb)
      FROM public.hq_dev_flow_records r WHERE r.flow_id = f.id),
    'stations', (SELECT coalesce(jsonb_agg(control_private.hq_flow_station_json(s) ORDER BY s.sort), '[]'::jsonb)
      FROM public.hq_dev_flow_stations s WHERE s.flow_id = f.id),
    'questions', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'number', q.number, 'text', q.text, 'stationIds', to_jsonb(q.station_ids),
        'stations', (SELECT coalesce(jsonb_agg(s.sort ORDER BY s.sort), '[]'::jsonb) FROM public.hq_dev_flow_stations s WHERE s.id = ANY (q.station_ids)),
        'outsideMap', q.outside_map, 'askOf', q.ask_of, 'raisedStage', q.raised_stage, 'answer', q.answer, 'answeredAt', q.answered_at,
        'stepIds', to_jsonb(q.step_ids),
        'steps', (SELECT coalesce(jsonb_agg(control_private.hq_flow_step_ref(x) ORDER BY i), '[]'::jsonb) FROM unnest(q.step_ids) WITH ORDINALITY AS t(x, i)),
        'answeredByEmail', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id::text = q.answered_by),
        'updatedAt', q.updated_at, 'version', q.version) ORDER BY q.number), '[]'::jsonb)
      FROM public.hq_dev_flow_questions q WHERE q.flow_id = f.id),
    'coverage', v_cov,
    'createdByEmail', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id::text = f.created_by));
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Writing parts

-- One field: created on a station (no id) or changed (id, of that station). Keys left out keep their value.
CREATE FUNCTION control_private.hq_flow_field_apply(p_actor uuid, p_station uuid, e jsonb, p_sort integer) RETURNS public.hq_dev_flow_fields
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE fd public.hq_dev_flow_fields; v_id uuid; v_new boolean;
BEGIN
  IF jsonb_typeof(e) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_fields' USING ERRCODE = '22023'; END IF;
  v_id := control_private.hq_dev_uuid(e, 'id', false);
  v_new := v_id IS NULL;
  IF NOT v_new THEN
    SELECT * INTO fd FROM public.hq_dev_flow_fields WHERE id = v_id FOR UPDATE;
    IF NOT FOUND OR fd.station_id <> p_station THEN RAISE EXCEPTION 'field_not_found' USING ERRCODE = 'P0002'; END IF;
    PERFORM control_private.hq_dev_version_ok(e, fd.version);
  ELSE
    fd.station_id := p_station;
    fd.name := control_private.hq_dev_text(e, 'name', 1, 200);
    fd.need := control_private.hq_dev_text(e, 'need', 1, 20);
    fd.origin := control_private.hq_dev_text(e, 'origin', 1, 20);
    fd.section := ''; fd.condition := ''; fd.origin_note := ''; fd.reason := ''; fd.proposal := false; fd.app_note := ''; fd.reason_step_title := '';
  END IF;
  IF e ? 'name' THEN fd.name := control_private.hq_dev_text(e, 'name', 1, 200); END IF;
  IF e ? 'section' THEN fd.section := coalesce(control_private.hq_dev_text(e, 'section', 0, 200), ''); END IF;
  IF e ? 'need' THEN fd.need := control_private.hq_dev_text(e, 'need', 1, 20); END IF;
  IF fd.need NOT IN ('required', 'conditional', 'optional') THEN RAISE EXCEPTION 'invalid_need' USING ERRCODE = '22023'; END IF;
  IF e ? 'condition' THEN fd.condition := coalesce(control_private.hq_dev_text(e, 'condition', 0, 1000), ''); END IF;
  IF fd.need = 'conditional' AND fd.condition = '' THEN RAISE EXCEPTION 'condition_required' USING ERRCODE = '22023'; END IF;
  IF fd.need <> 'conditional' THEN fd.condition := ''; END IF;
  IF e ? 'origin' THEN fd.origin := control_private.hq_dev_text(e, 'origin', 1, 20); END IF;
  IF fd.origin NOT IN ('typed', 'picked', 'wassel', 'camera', 'file') THEN RAISE EXCEPTION 'invalid_origin' USING ERRCODE = '22023'; END IF;
  IF e ? 'originNote' THEN fd.origin_note := coalesce(control_private.hq_dev_text(e, 'originNote', 0, 1000), ''); END IF;
  IF e ? 'reason' THEN fd.reason := coalesce(control_private.hq_dev_text(e, 'reason', 0, 2000), ''); END IF;
  IF e ? 'reasonStepId' THEN
    fd.reason_step := control_private.hq_dev_uuid(e, 'reasonStepId', false);
    IF fd.reason_step IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.hq_dev_steps s WHERE s.id = fd.reason_step) THEN
      RAISE EXCEPTION 'step_not_found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  IF e ? 'proposal' THEN fd.proposal := coalesce(control_private.hq_flow_bool(e, 'proposal'), false); END IF;
  IF fd.proposal AND fd.reason_step IS NOT NULL THEN RAISE EXCEPTION 'invalid_proposal' USING ERRCODE = '22023'; END IF;
  -- Every field says why: a step of the map, a reason in words, or that it is a proposal with no source.
  IF fd.reason_step IS NOT NULL THEN
    fd.reason_step_title := (SELECT st.title FROM public.hq_dev_steps st WHERE st.id = fd.reason_step);
  ELSIF e ? 'reasonStepId' OR fd.proposal THEN
    fd.reason_step_title := '';
  END IF;
  fd.reason_step_title := coalesce(fd.reason_step_title, '');
  -- A field whose reason step was later removed from the map keeps that as its reason until someone gives another.
  IF NOT fd.proposal AND fd.reason_step IS NULL AND fd.reason = '' AND fd.reason_step_title = '' THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023';
  END IF;
  IF v_new THEN
    INSERT INTO public.hq_dev_flow_fields(station_id, sort, name, section, need, condition, origin, origin_note, reason, reason_step, reason_step_title, proposal, created_by)
    VALUES (p_station, p_sort, fd.name, fd.section, fd.need, fd.condition, fd.origin, fd.origin_note, fd.reason, fd.reason_step, fd.reason_step_title, fd.proposal, p_actor::text)
    RETURNING * INTO fd;
  ELSE
    UPDATE public.hq_dev_flow_fields SET sort = coalesce(p_sort, sort), name = fd.name, section = fd.section, need = fd.need,
      condition = fd.condition, origin = fd.origin, origin_note = fd.origin_note, reason = fd.reason, reason_step = fd.reason_step,
      reason_step_title = fd.reason_step_title, proposal = fd.proposal, updated_at = now(), version = version + 1
    WHERE id = fd.id RETURNING * INTO fd;
  END IF;
  RETURN fd;
END $$;

-- Fields of a station numbered 1..n in their order.
CREATE FUNCTION control_private.hq_flow_field_renumber(p_station uuid) RETURNS void
LANGUAGE sql SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.hq_dev_flow_fields f SET sort = r.n
  FROM (SELECT x.id, row_number() OVER (ORDER BY x.sort, x.created_at, x.id) AS n FROM public.hq_dev_flow_fields x WHERE x.station_id = p_station) r
  WHERE f.id = r.id AND f.sort IS DISTINCT FROM r.n;
$$;

-- Forget ids that point at something deleted: states in stations' "then", stations in questions, records and flows
-- in other flows' starts, handoffs and reads (their words stay).
CREATE FUNCTION control_private.hq_flow_tidy() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.hq_dev_flow_stations s SET then_states = ARRAY(SELECT x FROM unnest(s.then_states) x
      WHERE EXISTS (SELECT 1 FROM public.hq_dev_flow_states st WHERE st.id = x))
    WHERE EXISTS (SELECT 1 FROM unnest(s.then_states) x WHERE NOT EXISTS (SELECT 1 FROM public.hq_dev_flow_states st WHERE st.id = x));
  UPDATE public.hq_dev_flow_questions q SET station_ids = ARRAY(SELECT x FROM unnest(q.station_ids) x
      WHERE EXISTS (SELECT 1 FROM public.hq_dev_flow_stations s WHERE s.id = x))
    WHERE EXISTS (SELECT 1 FROM unnest(q.station_ids) x WHERE NOT EXISTS (SELECT 1 FROM public.hq_dev_flow_stations s WHERE s.id = x));
  UPDATE public.hq_dev_flow_stations s SET reads = (SELECT coalesce(jsonb_agg(CASE WHEN e ? 'recordId'
        AND NOT EXISTS (SELECT 1 FROM public.hq_dev_flow_records r WHERE r.id::text = e ->> 'recordId') THEN e - 'recordId' ELSE e END ORDER BY i), '[]'::jsonb)
      FROM jsonb_array_elements(s.reads) WITH ORDINALITY AS t(e, i))
    WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(s.reads) e WHERE e ? 'recordId'
      AND NOT EXISTS (SELECT 1 FROM public.hq_dev_flow_records r WHERE r.id::text = e ->> 'recordId'));
  UPDATE public.hq_dev_flows f SET
    starts = (SELECT coalesce(jsonb_agg(CASE WHEN e ? 'flowId' AND NOT EXISTS (SELECT 1 FROM public.hq_dev_flows o WHERE o.id::text = e ->> 'flowId')
        THEN e - 'flowId' ELSE e END ORDER BY i), '[]'::jsonb) FROM jsonb_array_elements(f.starts) WITH ORDINALITY AS t(e, i)),
    handoffs = (SELECT coalesce(jsonb_agg(CASE WHEN e ? 'flowId' AND NOT EXISTS (SELECT 1 FROM public.hq_dev_flows o WHERE o.id::text = e ->> 'flowId')
        THEN e - 'flowId' ELSE e END ORDER BY i), '[]'::jsonb) FROM jsonb_array_elements(f.handoffs) WITH ORDINALITY AS t(e, i))
    WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(f.starts || f.handoffs) e WHERE e ? 'flowId'
      AND NOT EXISTS (SELECT 1 FROM public.hq_dev_flows o WHERE o.id::text = e ->> 'flowId'));
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- The dispatcher. p_actor is the operator (auth.uid() in HQ, the token's owner for the connector); p_via is 'app' or
-- 'connector'. Callers check the token or the session; this checks hq.dev.use again and validates every argument.

CREATE FUNCTION control_private.hq_flows_run(p_actor uuid, p_via text, p_op text, p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  a jsonb := coalesce(p_args, '{}'::jsonb);
  actor text := p_actor::text;
  f public.hq_dev_flows; r public.hq_dev_flow_records; s public.hq_dev_flow_stations; fd public.hq_dev_flow_fields;
  q public.hq_dev_flow_questions; tk public.hq_dev_tickets; fl public.hq_dev_files;
  v_id uuid; v_ws text; v_text text; v_new boolean; v_arr jsonb; e jsonb; v_list uuid[]; v_keep uuid[]; v_n integer;
  v_step uuid; v_cov text; v_part text; v_paths jsonb; v_after integer; v_json jsonb; v_old uuid;
BEGIN
  IF p_actor IS NULL OR NOT control_private.hq_dev_allowed(p_actor) THEN
    RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501', DETAIL = 'hq.dev.use';
  END IF;
  IF p_via NOT IN ('app', 'connector') THEN RAISE EXCEPTION 'invalid_via' USING ERRCODE = '22023'; END IF;
  IF jsonb_typeof(a) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_args' USING ERRCODE = '22023'; END IF;

  CASE p_op
  -- ---------------------------------------------------------------- flows
  WHEN 'flows.list' THEN
    -- {workspace}: its flows in order, and its processes no flow covers yet.
    v_ws := control_private.hq_dev_text(a, 'workspace', 1, 40);
    IF NOT EXISTS (SELECT 1 FROM public.hq_dev_workspaces w WHERE w.key = v_ws) THEN RAISE EXCEPTION 'workspace_not_found' USING ERRCODE = 'P0002'; END IF;
    RETURN jsonb_build_object(
      'flows', (SELECT coalesce(jsonb_agg(control_private.hq_flow_json(x, false) ORDER BY x.sort, x.created_at), '[]'::jsonb)
        FROM public.hq_dev_flows x WHERE x.workspace = v_ws),
      'uncovered', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'stage', p.stage) ORDER BY p.sort, p.created_at), '[]'::jsonb)
        FROM public.hq_dev_processes p WHERE p.workspace = v_ws
          AND NOT EXISTS (SELECT 1 FROM public.hq_dev_flow_processes fp WHERE fp.process_id = p.id)));

  WHEN 'flow.get' THEN
    SELECT * INTO f FROM public.hq_dev_flows WHERE id = control_private.hq_dev_uuid(a, 'id', true);
    IF NOT FOUND THEN RAISE EXCEPTION 'flow_not_found' USING ERRCODE = 'P0002'; END IF;
    RETURN control_private.hq_flow_json(f, true);

  WHEN 'flow.save' THEN
    -- {id?, workspace, title, summary, processIds, starts, ends, handoffs, settings, version}. Lists replace.
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    v_new := v_id IS NULL;
    IF NOT v_new THEN
      SELECT * INTO f FROM public.hq_dev_flows WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'flow_not_found' USING ERRCODE = 'P0002'; END IF;
      PERFORM control_private.hq_dev_version_ok(a, f.version);
    ELSE
      f.workspace := control_private.hq_dev_text(a, 'workspace', 1, 40);
      IF NOT EXISTS (SELECT 1 FROM public.hq_dev_workspaces w WHERE w.key = f.workspace) THEN RAISE EXCEPTION 'workspace_not_found' USING ERRCODE = 'P0002'; END IF;
      f.title := control_private.hq_dev_text(a, 'title', 2, 200);
      f.summary := ''; f.starts := '[]'; f.ends := '[]'; f.handoffs := '[]'; f.settings := '[]';
      f.sort := coalesce((SELECT max(x.sort) FROM public.hq_dev_flows x WHERE x.workspace = f.workspace), 0) + 1;
      f.id := gen_random_uuid();
    END IF;
    IF a ? 'title' THEN f.title := control_private.hq_dev_text(a, 'title', 2, 200); END IF;
    IF a ? 'summary' THEN f.summary := coalesce(control_private.hq_dev_text(a, 'summary', 0, 20000), ''); END IF;
    f.starts := coalesce(control_private.hq_flow_points(a, 'starts', f.id), f.starts);
    f.ends := coalesce(control_private.hq_flow_points(a, 'ends', f.id), f.ends);
    f.handoffs := coalesce(control_private.hq_flow_points(a, 'handoffs', f.id), f.handoffs);
    v_arr := control_private.hq_flow_array(a, 'settings', 50);
    IF v_arr IS NOT NULL THEN
      f.settings := (SELECT coalesce(jsonb_agg(jsonb_build_object('name', control_private.hq_flow_str(x, 'name', 1, 200, 'settings'),
          'detail', control_private.hq_flow_str(x, 'detail', 0, 1000, 'settings')) ORDER BY i), '[]'::jsonb)
        FROM jsonb_array_elements(v_arr) WITH ORDINALITY AS t(x, i));
    END IF;
    IF v_new THEN
      INSERT INTO public.hq_dev_flows(id, workspace, title, summary, starts, ends, handoffs, settings, sort, created_by)
      VALUES (f.id, f.workspace, f.title, f.summary, f.starts, f.ends, f.handoffs, f.settings, f.sort, actor) RETURNING * INTO f;
    ELSE
      UPDATE public.hq_dev_flows SET title = f.title, summary = f.summary, starts = f.starts, ends = f.ends, handoffs = f.handoffs,
        settings = f.settings, updated_at = now(), version = version + 1
      WHERE id = f.id RETURNING * INTO f;
    END IF;
    IF a ? 'processIds' THEN
      v_arr := control_private.hq_flow_array(a, 'processIds', 50);
      IF v_arr IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_arr) x WHERE jsonb_typeof(x) <> 'string'
          OR x #>> '{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
        RAISE EXCEPTION 'invalid_processIds' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_arr) x WHERE NOT EXISTS (SELECT 1 FROM public.hq_dev_processes p WHERE p.id::text = lower(x))) THEN
        RAISE EXCEPTION 'process_not_found' USING ERRCODE = 'P0002';
      END IF;
      DELETE FROM public.hq_dev_flow_processes WHERE flow_id = f.id;
      INSERT INTO public.hq_dev_flow_processes(flow_id, process_id, sort)
      SELECT f.id, lower(x)::uuid, min(i) FROM jsonb_array_elements_text(v_arr) WITH ORDINALITY AS t(x, i) GROUP BY lower(x);
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_flow_save', jsonb_build_object('flow', f.id, 'workspace', f.workspace, 'title', f.title, 'new', v_new));
    RETURN control_private.hq_flow_json(f, true);

  WHEN 'flow.stage' THEN
    -- {id, stage, version?}
    SELECT * INTO f FROM public.hq_dev_flows WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'flow_not_found' USING ERRCODE = 'P0002'; END IF;
    v_text := control_private.hq_dev_text(a, 'stage', 1, 20);
    IF v_text NOT IN ('drafting', 'comparing', 'refining', 'building', 'testing', 'ready') THEN RAISE EXCEPTION 'invalid_stage' USING ERRCODE = '22023'; END IF;
    PERFORM control_private.hq_dev_version_ok(a, f.version);
    IF f.stage IS DISTINCT FROM v_text THEN
      UPDATE public.hq_dev_flows SET stage = v_text, stage_at = now(), updated_at = now(), version = version + 1 WHERE id = f.id RETURNING * INTO f;
      PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_flow_stage', jsonb_build_object('flow', f.id, 'workspace', f.workspace, 'stage', v_text));
    END IF;
    RETURN control_private.hq_flow_json(f, false);

  WHEN 'flow.delete' THEN
    SELECT * INTO f FROM public.hq_dev_flows WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'flow_not_found' USING ERRCODE = 'P0002'; END IF;
    v_paths := (SELECT coalesce(jsonb_agg(fl2.path), '[]'::jsonb) FROM public.hq_dev_files fl2
      WHERE fl2.owner_kind = 'station' AND fl2.owner_id IN (SELECT st.id::text FROM public.hq_dev_flow_stations st WHERE st.flow_id = f.id));
    DELETE FROM public.hq_dev_files WHERE owner_kind = 'station' AND owner_id IN (SELECT st.id::text FROM public.hq_dev_flow_stations st WHERE st.flow_id = f.id);
    DELETE FROM public.hq_dev_flows WHERE id = f.id;
    PERFORM control_private.hq_flow_tidy();
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_flow_delete', jsonb_build_object('flow', f.id, 'workspace', f.workspace, 'title', f.title));
    RETURN jsonb_build_object('deleted', f.id, 'paths', v_paths);

  -- ---------------------------------------------------------------- records and their states
  WHEN 'record.save' THEN
    -- {id?, flowId, name, action, itemName, note, states: [{id?, name, scope, by, timeRule, open, line, note}], version}
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    v_new := v_id IS NULL;
    IF NOT v_new THEN
      SELECT * INTO r FROM public.hq_dev_flow_records WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'record_not_found' USING ERRCODE = 'P0002'; END IF;
      PERFORM control_private.hq_dev_version_ok(a, r.version);
    ELSE
      r.flow_id := control_private.hq_dev_uuid(a, 'flowId', true);
      IF NOT EXISTS (SELECT 1 FROM public.hq_dev_flows x WHERE x.id = r.flow_id) THEN RAISE EXCEPTION 'flow_not_found' USING ERRCODE = 'P0002'; END IF;
      r.name := control_private.hq_dev_text(a, 'name', 1, 200);
      r.action := 'creates'; r.item_name := ''; r.note := '';
      r.sort := coalesce((SELECT max(x.sort) FROM public.hq_dev_flow_records x WHERE x.flow_id = r.flow_id), 0) + 1;
    END IF;
    IF a ? 'name' THEN r.name := control_private.hq_dev_text(a, 'name', 1, 200); END IF;
    IF a ? 'action' THEN r.action := control_private.hq_dev_text(a, 'action', 1, 20); END IF;
    IF r.action NOT IN ('creates', 'changes') THEN RAISE EXCEPTION 'invalid_action' USING ERRCODE = '22023'; END IF;
    IF a ? 'itemName' THEN r.item_name := coalesce(control_private.hq_dev_text(a, 'itemName', 0, 200), ''); END IF;
    IF a ? 'note' THEN r.note := coalesce(control_private.hq_dev_text(a, 'note', 0, 4000), ''); END IF;
    IF v_new THEN
      INSERT INTO public.hq_dev_flow_records(flow_id, name, action, item_name, note, sort, created_by)
      VALUES (r.flow_id, r.name, r.action, r.item_name, r.note, r.sort, actor) RETURNING * INTO r;
    ELSE
      UPDATE public.hq_dev_flow_records SET name = r.name, action = r.action, item_name = r.item_name, note = r.note,
        updated_at = now(), version = version + 1 WHERE id = r.id RETURNING * INTO r;
    END IF;
    v_arr := control_private.hq_flow_array(a, 'states', 60);
    IF v_arr IS NOT NULL THEN
      v_keep := '{}'; v_n := 0;
      FOR e IN SELECT value FROM jsonb_array_elements(v_arr) LOOP
        v_n := v_n + 1;
        v_id := control_private.hq_flow_id(e, 'id', 'states');
        v_text := control_private.hq_flow_str(e, 'scope', 0, 10, 'states');
        IF v_text NOT IN ('', 'record', 'item') OR (v_text = 'item' AND r.item_name = '') THEN RAISE EXCEPTION 'invalid_states' USING ERRCODE = '22023'; END IF;
        v_cov := control_private.hq_flow_str(e, 'by', 0, 10, 'states');
        IF v_cov NOT IN ('', 'station', 'time') THEN RAISE EXCEPTION 'invalid_states' USING ERRCODE = '22023'; END IF;
        v_cov := coalesce(nullif(v_cov, ''), 'station');
        v_part := control_private.hq_flow_str(e, 'timeRule', 0, 1000, 'states');
        IF v_cov = 'station' THEN v_part := ''; END IF;
        IF v_id IS NOT NULL THEN
          UPDATE public.hq_dev_flow_states SET name = control_private.hq_flow_str(e, 'name', 1, 200, 'states'),
            scope = coalesce(nullif(v_text, ''), 'record'), changed_by = v_cov, time_rule = v_part,
            open = coalesce(control_private.hq_flow_bool(e, 'open'), false), line = control_private.hq_flow_str(e, 'line', 0, 200, 'states'),
            note = control_private.hq_flow_str(e, 'note', 0, 2000, 'states'), sort = v_n
          WHERE id = v_id AND record_id = r.id;
          IF NOT FOUND THEN RAISE EXCEPTION 'state_not_found' USING ERRCODE = 'P0002'; END IF;
        ELSE
          INSERT INTO public.hq_dev_flow_states(record_id, name, scope, changed_by, time_rule, open, line, note, sort)
          VALUES (r.id, control_private.hq_flow_str(e, 'name', 1, 200, 'states'), coalesce(nullif(v_text, ''), 'record'), v_cov, v_part,
            coalesce(control_private.hq_flow_bool(e, 'open'), false), control_private.hq_flow_str(e, 'line', 0, 200, 'states'),
            control_private.hq_flow_str(e, 'note', 0, 2000, 'states'), v_n)
          RETURNING id INTO v_id;
        END IF;
        v_keep := v_keep || v_id;
      END LOOP;
      DELETE FROM public.hq_dev_flow_states WHERE record_id = r.id AND NOT (id = ANY (v_keep));
      PERFORM control_private.hq_flow_tidy();
    END IF;
    IF r.item_name = '' AND EXISTS (SELECT 1 FROM public.hq_dev_flow_states st WHERE st.record_id = r.id AND st.scope = 'item') THEN
      RAISE EXCEPTION 'item_name_required' USING ERRCODE = '22023';
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_flow_record_save', jsonb_build_object('flow', r.flow_id, 'record', r.id, 'name', r.name, 'new', v_new));
    RETURN control_private.hq_flow_record_json(r);

  WHEN 'record.delete' THEN
    DELETE FROM public.hq_dev_flow_records WHERE id = control_private.hq_dev_uuid(a, 'id', true) RETURNING * INTO r;
    IF NOT FOUND THEN RAISE EXCEPTION 'record_not_found' USING ERRCODE = 'P0002'; END IF;
    PERFORM control_private.hq_flow_tidy();
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_flow_record_delete', jsonb_build_object('flow', r.flow_id, 'record', r.id, 'name', r.name));
    RETURN jsonb_build_object('deleted', r.id);

  -- ---------------------------------------------------------------- stations
  WHEN 'station.save' THEN
    -- {id?, flowId, after?, title, executor, role, place, runsWhen, whatHappens, covers, reads, checks, screenIdea,
    --  thenStates, thenNote, notify, fields, version}. Lists replace when given; fields keep their ids.
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    v_new := v_id IS NULL;
    IF NOT v_new THEN
      SELECT * INTO s FROM public.hq_dev_flow_stations WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'station_not_found' USING ERRCODE = 'P0002'; END IF;
      PERFORM control_private.hq_dev_version_ok(a, s.version);
    ELSE
      s.flow_id := control_private.hq_dev_uuid(a, 'flowId', true);
      IF NOT EXISTS (SELECT 1 FROM public.hq_dev_flows x WHERE x.id = s.flow_id) THEN RAISE EXCEPTION 'flow_not_found' USING ERRCODE = 'P0002'; END IF;
      s.title := control_private.hq_dev_text(a, 'title', 2, 200);
      s.executor := control_private.hq_dev_text(a, 'executor', 1, 20);
      s.role := ''; s.runs_when := ''; s.what_happens := ''; s.reads := '[]'; s.checks := '[]'; s.screen_idea := '';
      s.then_states := '{}'; s.then_note := ''; s.then_notify := ''; s.app_note := ''; s.app_extras := '';
      -- At the end, or right after the station named in after.
      v_id := control_private.hq_dev_uuid(a, 'after', false);
      IF v_id IS NOT NULL THEN
        SELECT x.sort INTO v_after FROM public.hq_dev_flow_stations x WHERE x.id = v_id AND x.flow_id = s.flow_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'station_not_found' USING ERRCODE = 'P0002'; END IF;
        UPDATE public.hq_dev_flow_stations SET sort = sort + 1 WHERE flow_id = s.flow_id AND sort > v_after;
        s.sort := v_after + 1;
      ELSE
        s.sort := coalesce((SELECT max(x.sort) FROM public.hq_dev_flow_stations x WHERE x.flow_id = s.flow_id), 0) + 1;
      END IF;
    END IF;
    IF a ? 'title' THEN s.title := control_private.hq_dev_text(a, 'title', 2, 200); END IF;
    IF a ? 'executor' THEN s.executor := control_private.hq_dev_text(a, 'executor', 1, 20); END IF;
    IF s.executor NOT IN ('user', 'system', 'external') THEN RAISE EXCEPTION 'invalid_executor' USING ERRCODE = '22023'; END IF;
    IF a ? 'role' THEN s.role := coalesce(control_private.hq_dev_text(a, 'role', 0, 200), ''); END IF;
    IF a ? 'place' THEN
      s.place := control_private.hq_dev_text(a, 'place', 0, 10);
      IF s.place = '' THEN s.place := NULL; END IF;
      IF s.place IS NOT NULL AND s.place NOT IN ('phone', 'desk', 'both') THEN RAISE EXCEPTION 'invalid_place' USING ERRCODE = '22023'; END IF;
    END IF;
    IF a ? 'runsWhen' THEN s.runs_when := coalesce(control_private.hq_dev_text(a, 'runsWhen', 0, 2000), ''); END IF;
    IF a ? 'whatHappens' THEN s.what_happens := coalesce(control_private.hq_dev_text(a, 'whatHappens', 0, 20000), ''); END IF;
    IF a ? 'screenIdea' THEN s.screen_idea := coalesce(control_private.hq_dev_text(a, 'screenIdea', 0, 20000), ''); END IF;
    IF a ? 'thenNote' THEN s.then_note := coalesce(control_private.hq_dev_text(a, 'thenNote', 0, 2000), ''); END IF;
    IF a ? 'notify' THEN s.then_notify := coalesce(control_private.hq_dev_text(a, 'notify', 0, 1000), ''); END IF;
    IF a ? 'appExtras' THEN s.app_extras := coalesce(control_private.hq_dev_text(a, 'appExtras', 0, 4000), ''); END IF;
    v_arr := control_private.hq_flow_array(a, 'reads', 30);
    IF v_arr IS NOT NULL THEN
      s.reads := '[]';
      FOR e IN SELECT value FROM jsonb_array_elements(v_arr) LOOP
        v_id := control_private.hq_flow_id(e, 'recordId', 'reads');
        v_text := control_private.hq_flow_str(e, 'record', 0, 200, 'reads');
        IF v_id IS NOT NULL THEN
          SELECT x.name INTO v_text FROM public.hq_dev_flow_records x WHERE x.id = v_id;
          IF NOT FOUND THEN RAISE EXCEPTION 'record_not_found' USING ERRCODE = 'P0002'; END IF;
        ELSIF v_text = '' THEN
          RAISE EXCEPTION 'invalid_reads' USING ERRCODE = '22023';
        END IF;
        s.reads := s.reads || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('recordId', v_id, 'record', v_text,
          'detail', control_private.hq_flow_str(e, 'detail', 0, 1000, 'reads'))));
      END LOOP;
    END IF;
    v_arr := control_private.hq_flow_array(a, 'checks', 50);
    IF v_arr IS NOT NULL THEN
      v_json := s.checks;  -- the checks as they were, to keep a comparison the caller did not resend
      s.checks := '[]';
      FOR e IN SELECT value FROM jsonb_array_elements(v_arr) LOOP
        v_text := control_private.hq_flow_str(e, 'source', 1, 10, 'check');
        IF v_text NOT IN ('map', 'proposal') THEN RAISE EXCEPTION 'invalid_check' USING ERRCODE = '22023'; END IF;
        v_step := control_private.hq_flow_id(e, 'stepId', 'check');
        IF v_step IS NOT NULL AND (v_text = 'proposal' OR NOT EXISTS (SELECT 1 FROM public.hq_dev_steps st WHERE st.id = v_step)) THEN
          RAISE EXCEPTION '%', CASE WHEN v_text = 'proposal' THEN 'invalid_check' ELSE 'step_not_found' END USING ERRCODE = '22023';
        END IF;
        v_cov := nullif(control_private.hq_flow_str(e, 'appMark', 0, 10, 'check'), '');
        IF v_cov IS NOT NULL AND v_cov NOT IN ('exists', 'differs', 'missing') THEN RAISE EXCEPTION 'invalid_mark' USING ERRCODE = '22023'; END IF;
        v_part := control_private.hq_flow_str(e, 'text', 1, 2000, 'check');
        IF NOT e ? 'appMark' THEN
          -- Not resent: the same check (same words and source) keeps its comparison with the app.
          SELECT o ->> 'appMark', o ->> 'appNote' INTO v_cov, v_ws FROM jsonb_array_elements(coalesce(v_json, '[]'::jsonb)) o
          WHERE o ->> 'text' = v_part AND o ->> 'source' = v_text AND o ? 'appMark' LIMIT 1;
        ELSE
          v_ws := CASE WHEN v_cov IS NULL THEN NULL ELSE nullif(control_private.hq_flow_str(e, 'appNote', 0, 4000, 'check'), '') END;
        END IF;
        s.checks := s.checks || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('text', v_part,
          'source', v_text, 'stepId', v_step, 'appMark', v_cov, 'appNote', CASE WHEN v_cov IS NULL THEN NULL ELSE nullif(v_ws, '') END,
          'removedStep', CASE WHEN v_step IS NULL AND v_text = 'map' THEN nullif(control_private.hq_flow_str(e, 'removedStep', 0, 200, 'check'), '') END)));
      END LOOP;
    END IF;
    IF a ? 'thenStates' THEN
      v_arr := control_private.hq_flow_array(a, 'thenStates', 20);
      IF v_arr IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_arr) x WHERE jsonb_typeof(x) <> 'string'
          OR x #>> '{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
        RAISE EXCEPTION 'invalid_thenStates' USING ERRCODE = '22023';
      END IF;
      v_list := ARRAY(SELECT DISTINCT lower(x)::uuid FROM jsonb_array_elements_text(v_arr) x);
      -- Only states of this flow's own records.
      IF EXISTS (SELECT 1 FROM unnest(v_list) x WHERE NOT EXISTS (SELECT 1 FROM public.hq_dev_flow_states st
          JOIN public.hq_dev_flow_records rr ON rr.id = st.record_id WHERE st.id = x AND rr.flow_id = s.flow_id)) THEN
        RAISE EXCEPTION 'state_not_found' USING ERRCODE = 'P0002';
      END IF;
      s.then_states := ARRAY(SELECT lower(x)::uuid FROM jsonb_array_elements_text(v_arr) WITH ORDINALITY AS t(x, i)
        GROUP BY lower(x) ORDER BY min(i));
    END IF;
    IF v_new THEN
      INSERT INTO public.hq_dev_flow_stations(flow_id, sort, title, executor, role, place, runs_when, what_happens, reads, checks,
        screen_idea, then_states, then_note, then_notify, app_extras, created_by)
      VALUES (s.flow_id, s.sort, s.title, s.executor, s.role, s.place, s.runs_when, s.what_happens, s.reads, s.checks,
        s.screen_idea, s.then_states, s.then_note, s.then_notify, s.app_extras, actor) RETURNING * INTO s;
    ELSE
      UPDATE public.hq_dev_flow_stations SET title = s.title, executor = s.executor, role = s.role, place = s.place,
        runs_when = s.runs_when, what_happens = s.what_happens, reads = s.reads, checks = s.checks, screen_idea = s.screen_idea,
        then_states = s.then_states, then_note = s.then_note, then_notify = s.then_notify, app_extras = s.app_extras,
        updated_at = now(), version = version + 1
      WHERE id = s.id RETURNING * INTO s;
    END IF;
    v_arr := control_private.hq_flow_array(a, 'covers', 100);
    IF v_arr IS NOT NULL THEN
      DELETE FROM public.hq_dev_flow_station_steps WHERE station_id = s.id;
      v_n := 0;
      FOR e IN SELECT value FROM jsonb_array_elements(v_arr) LOOP
        v_n := v_n + 1;
        v_step := control_private.hq_flow_id(e, 'stepId', 'covers');
        IF v_step IS NULL THEN RAISE EXCEPTION 'invalid_covers' USING ERRCODE = '22023'; END IF;
        IF NOT EXISTS (SELECT 1 FROM public.hq_dev_steps st WHERE st.id = v_step) THEN RAISE EXCEPTION 'step_not_found' USING ERRCODE = 'P0002'; END IF;
        v_cov := coalesce(nullif(control_private.hq_flow_str(e, 'coverage', 0, 10, 'covers'), ''), 'full');
        IF v_cov NOT IN ('full', 'partial') THEN RAISE EXCEPTION 'invalid_covers' USING ERRCODE = '22023'; END IF;
        v_part := control_private.hq_flow_str(e, 'part', 0, 1000, 'covers');
        IF v_cov = 'partial' AND v_part = '' THEN RAISE EXCEPTION 'part_required' USING ERRCODE = '22023'; END IF;
        IF v_cov = 'full' THEN v_part := ''; END IF;
        INSERT INTO public.hq_dev_flow_station_steps(station_id, step_id, step_title, coverage, part, sort)
        VALUES (s.id, v_step, (SELECT st.title FROM public.hq_dev_steps st WHERE st.id = v_step), v_cov, v_part, v_n)
        ON CONFLICT (station_id, step_id) DO UPDATE SET step_title = EXCLUDED.step_title, coverage = EXCLUDED.coverage, part = EXCLUDED.part, sort = EXCLUDED.sort;
      END LOOP;
    END IF;
    v_arr := control_private.hq_flow_array(a, 'fields', 100);
    IF v_arr IS NOT NULL THEN
      v_keep := '{}'; v_n := 0;
      FOR e IN SELECT value FROM jsonb_array_elements(v_arr) LOOP
        v_n := v_n + 1;
        -- A field sent without its id but with the name of one of the station's fields is that field (it keeps its mark).
        IF jsonb_typeof(e) = 'object' AND control_private.hq_dev_uuid(e, 'id', false) IS NULL AND jsonb_typeof(e -> 'name') = 'string' THEN
          SELECT x.id INTO v_old FROM public.hq_dev_flow_fields x WHERE x.station_id = s.id AND lower(btrim(x.name)) = lower(btrim(e ->> 'name'))
            AND NOT (x.id = ANY (v_keep)) ORDER BY x.sort LIMIT 1;
          IF FOUND THEN e := e || jsonb_build_object('id', v_old); END IF;
        END IF;
        fd := control_private.hq_flow_field_apply(p_actor, s.id, e, v_n);
        v_keep := v_keep || fd.id;
      END LOOP;
      DELETE FROM public.hq_dev_flow_fields WHERE station_id = s.id AND NOT (id = ANY (v_keep));
    END IF;
    PERFORM control_private.hq_flow_renumber(s.flow_id);
    SELECT * INTO s FROM public.hq_dev_flow_stations WHERE id = s.id;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_flow_station_save', jsonb_build_object('flow', s.flow_id, 'station', s.id, 'title', s.title, 'new', v_new));
    RETURN control_private.hq_flow_station_json(s);

  WHEN 'station.delete' THEN
    SELECT * INTO s FROM public.hq_dev_flow_stations WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'station_not_found' USING ERRCODE = 'P0002'; END IF;
    v_paths := (SELECT coalesce(jsonb_agg(fl2.path), '[]'::jsonb) FROM public.hq_dev_files fl2 WHERE fl2.owner_kind = 'station' AND fl2.owner_id = s.id::text);
    DELETE FROM public.hq_dev_files WHERE owner_kind = 'station' AND owner_id = s.id::text;
    DELETE FROM public.hq_dev_flow_stations WHERE id = s.id;
    PERFORM control_private.hq_flow_renumber(s.flow_id);
    PERFORM control_private.hq_flow_tidy();
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_flow_station_delete', jsonb_build_object('flow', s.flow_id, 'station', s.id, 'title', s.title));
    RETURN jsonb_build_object('deleted', s.id, 'paths', v_paths);

  WHEN 'stations.order' THEN
    -- {flowId, ids}: these stations first, in this order; the others keep their order after them.
    v_id := control_private.hq_dev_uuid(a, 'flowId', true);
    IF NOT EXISTS (SELECT 1 FROM public.hq_dev_flows x WHERE x.id = v_id) THEN RAISE EXCEPTION 'flow_not_found' USING ERRCODE = 'P0002'; END IF;
    v_arr := control_private.hq_flow_array(a, 'ids', 200);
    IF v_arr IS NULL OR jsonb_array_length(v_arr) = 0 OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_arr) x WHERE jsonb_typeof(x) <> 'string'
        OR NOT EXISTS (SELECT 1 FROM public.hq_dev_flow_stations st WHERE st.id::text = lower(x #>> '{}') AND st.flow_id = v_id))
       OR (SELECT count(DISTINCT lower(x)) FROM jsonb_array_elements_text(v_arr) x) <> jsonb_array_length(v_arr) THEN
      RAISE EXCEPTION 'invalid_ids' USING ERRCODE = '22023';
    END IF;
    UPDATE public.hq_dev_flow_stations st SET sort = CASE WHEN o.i IS NOT NULL THEN o.i ELSE 1000 + st.sort END
    FROM public.hq_dev_flow_stations st2 LEFT JOIN (SELECT lower(x) AS id, i FROM jsonb_array_elements_text(v_arr) WITH ORDINALITY AS t(x, i)) o ON o.id = st2.id::text
    WHERE st.id = st2.id AND st.flow_id = v_id;
    PERFORM control_private.hq_flow_renumber(v_id);
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_flow_station_order', jsonb_build_object('flow', v_id));
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'number', st.sort, 'title', st.title) ORDER BY st.sort), '[]'::jsonb)
      FROM public.hq_dev_flow_stations st WHERE st.flow_id = v_id);

  -- ---------------------------------------------------------------- fields
  WHEN 'field.save' THEN
    -- {id?, stationId, after?, name, section, need, condition, origin, originNote, reason, reasonStepId, proposal, version}
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    IF v_id IS NOT NULL THEN
      SELECT * INTO fd FROM public.hq_dev_flow_fields WHERE id = v_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'field_not_found' USING ERRCODE = 'P0002'; END IF;
      fd := control_private.hq_flow_field_apply(p_actor, fd.station_id, a, NULL);
    ELSE
      v_id := control_private.hq_dev_uuid(a, 'stationId', true);
      IF NOT EXISTS (SELECT 1 FROM public.hq_dev_flow_stations st WHERE st.id = v_id) THEN RAISE EXCEPTION 'station_not_found' USING ERRCODE = 'P0002'; END IF;
      v_old := control_private.hq_dev_uuid(a, 'after', false);
      IF v_old IS NOT NULL THEN
        SELECT x.sort INTO v_after FROM public.hq_dev_flow_fields x WHERE x.id = v_old AND x.station_id = v_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'field_not_found' USING ERRCODE = 'P0002'; END IF;
        UPDATE public.hq_dev_flow_fields SET sort = sort + 1 WHERE station_id = v_id AND sort > v_after;
        v_n := v_after + 1;
      ELSE
        v_n := coalesce((SELECT max(x.sort) FROM public.hq_dev_flow_fields x WHERE x.station_id = v_id), 0) + 1;
      END IF;
      fd := control_private.hq_flow_field_apply(p_actor, v_id, a - 'id', v_n);
    END IF;
    PERFORM control_private.hq_flow_field_renumber(fd.station_id);
    SELECT * INTO fd FROM public.hq_dev_flow_fields WHERE id = fd.id;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_flow_field_save', jsonb_build_object('station', fd.station_id, 'field', fd.id, 'name', fd.name));
    RETURN control_private.hq_flow_field_json(fd);

  WHEN 'field.delete' THEN
    DELETE FROM public.hq_dev_flow_fields WHERE id = control_private.hq_dev_uuid(a, 'id', true) RETURNING * INTO fd;
    IF NOT FOUND THEN RAISE EXCEPTION 'field_not_found' USING ERRCODE = 'P0002'; END IF;
    PERFORM control_private.hq_flow_field_renumber(fd.station_id);
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_flow_field_delete', jsonb_build_object('station', fd.station_id, 'field', fd.id, 'name', fd.name));
    RETURN jsonb_build_object('deleted', fd.id);

  -- ---------------------------------------------------------------- questions
  WHEN 'question.save' THEN
    -- {id?, flowId, text, stationIds, stepIds (business steps it concerns, e.g. one left out on purpose), outsideMap,
    --  askOf (product|operator|null), answer, version}
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    v_new := v_id IS NULL;
    IF NOT v_new THEN
      SELECT * INTO q FROM public.hq_dev_flow_questions WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'question_not_found' USING ERRCODE = 'P0002'; END IF;
      PERFORM control_private.hq_dev_version_ok(a, q.version);
    ELSE
      q.flow_id := control_private.hq_dev_uuid(a, 'flowId', true);
      q.text := control_private.hq_dev_text(a, 'text', 2, 4000);
      UPDATE public.hq_dev_flows SET question_seq = question_seq + 1 WHERE id = q.flow_id RETURNING question_seq INTO q.number;
      IF NOT FOUND THEN RAISE EXCEPTION 'flow_not_found' USING ERRCODE = 'P0002'; END IF;
      q.station_ids := '{}'; q.step_ids := '{}'; q.outside_map := false; q.answer := '';
      q.raised_stage := (SELECT x.stage FROM public.hq_dev_flows x WHERE x.id = q.flow_id);
    END IF;
    IF a ? 'text' THEN q.text := control_private.hq_dev_text(a, 'text', 2, 4000); END IF;
    IF a ? 'outsideMap' THEN q.outside_map := coalesce(control_private.hq_flow_bool(a, 'outsideMap'), false); END IF;
    IF a ? 'stepIds' THEN
      v_arr := control_private.hq_flow_array(a, 'stepIds', 50);
      IF v_arr IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_arr) x WHERE jsonb_typeof(x) <> 'string'
          OR x #>> '{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
        RAISE EXCEPTION 'invalid_stepIds' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_arr) x WHERE NOT EXISTS (SELECT 1 FROM public.hq_dev_steps st WHERE st.id::text = lower(x))) THEN
        RAISE EXCEPTION 'step_not_found' USING ERRCODE = 'P0002';
      END IF;
      q.step_ids := ARRAY(SELECT lower(x)::uuid FROM jsonb_array_elements_text(v_arr) WITH ORDINALITY AS t(x, i) GROUP BY lower(x) ORDER BY min(i));
    END IF;
    IF a ? 'askOf' THEN
      q.ask_of := nullif(control_private.hq_dev_text(a, 'askOf', 0, 10), '');
      IF q.ask_of IS NOT NULL AND q.ask_of NOT IN ('product', 'operator') THEN RAISE EXCEPTION 'invalid_askOf' USING ERRCODE = '22023'; END IF;
    END IF;
    IF a ? 'stationIds' THEN
      v_arr := control_private.hq_flow_array(a, 'stationIds', 50);
      IF v_arr IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_arr) x WHERE jsonb_typeof(x) <> 'string'
          OR NOT EXISTS (SELECT 1 FROM public.hq_dev_flow_stations st WHERE st.id::text = lower(x #>> '{}') AND st.flow_id = q.flow_id)) THEN
        RAISE EXCEPTION 'invalid_stationIds' USING ERRCODE = '22023';
      END IF;
      q.station_ids := ARRAY(SELECT DISTINCT lower(x)::uuid FROM jsonb_array_elements_text(v_arr) x);
    END IF;
    IF a ? 'answer' THEN
      v_text := coalesce(control_private.hq_dev_text(a, 'answer', 0, 4000), '');
      IF v_text IS DISTINCT FROM q.answer THEN
        q.answered_by := CASE WHEN v_text = '' THEN NULL ELSE actor END;
        q.answered_at := CASE WHEN v_text = '' THEN NULL ELSE now() END;
      END IF;
      q.answer := v_text;
    END IF;
    IF v_new THEN
      INSERT INTO public.hq_dev_flow_questions(flow_id, number, text, station_ids, step_ids, outside_map, ask_of, raised_stage, answer, answered_by, answered_at, created_by)
      VALUES (q.flow_id, q.number, q.text, q.station_ids, q.step_ids, q.outside_map, q.ask_of, q.raised_stage, q.answer, q.answered_by, q.answered_at, actor) RETURNING * INTO q;
    ELSE
      UPDATE public.hq_dev_flow_questions SET text = q.text, station_ids = q.station_ids, step_ids = q.step_ids, outside_map = q.outside_map, ask_of = q.ask_of, answer = q.answer,
        answered_by = q.answered_by, answered_at = q.answered_at, updated_at = now(), version = version + 1
      WHERE id = q.id RETURNING * INTO q;
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_flow_question_save', jsonb_build_object('flow', q.flow_id, 'question', q.id,
      'number', q.number, 'answered', q.answer <> '', 'new', v_new));
    RETURN jsonb_build_object('id', q.id, 'flowId', q.flow_id, 'number', q.number, 'text', q.text, 'stationIds', to_jsonb(q.station_ids),
      'stations', (SELECT coalesce(jsonb_agg(st.sort ORDER BY st.sort), '[]'::jsonb) FROM public.hq_dev_flow_stations st WHERE st.id = ANY (q.station_ids)),
      'outsideMap', q.outside_map, 'askOf', q.ask_of, 'raisedStage', q.raised_stage, 'answer', q.answer, 'answeredAt', q.answered_at,
      'stepIds', to_jsonb(q.step_ids),
      'steps', (SELECT coalesce(jsonb_agg(control_private.hq_flow_step_ref(x) ORDER BY i), '[]'::jsonb) FROM unnest(q.step_ids) WITH ORDINALITY AS t(x, i)),
      'answeredByEmail', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id::text = q.answered_by),
      'updatedAt', q.updated_at, 'version', q.version);

  WHEN 'question.delete' THEN
    DELETE FROM public.hq_dev_flow_questions WHERE id = control_private.hq_dev_uuid(a, 'id', true) RETURNING * INTO q;
    IF NOT FOUND THEN RAISE EXCEPTION 'question_not_found' USING ERRCODE = 'P0002'; END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_flow_question_delete', jsonb_build_object('flow', q.flow_id, 'question', q.id, 'number', q.number));
    RETURN jsonb_build_object('deleted', q.id);

  -- ---------------------------------------------------------------- comparing with the app
  WHEN 'mark.set' THEN
    -- {kind: station|field|check, id (a station's for check), index (check: 1..n), mark: exists|differs|missing|null, note, version?}
    v_text := control_private.hq_dev_text(a, 'mark', 0, 10);
    IF v_text = '' THEN v_text := NULL; END IF;
    IF v_text IS NOT NULL AND v_text NOT IN ('exists', 'differs', 'missing') THEN RAISE EXCEPTION 'invalid_mark' USING ERRCODE = '22023'; END IF;
    v_part := CASE WHEN a ? 'note' THEN coalesce(control_private.hq_dev_text(a, 'note', 0, 4000), '') END;
    v_cov := control_private.hq_dev_text(a, 'kind', 1, 10);
    IF v_cov = 'station' THEN
      SELECT * INTO s FROM public.hq_dev_flow_stations WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'station_not_found' USING ERRCODE = 'P0002'; END IF;
      PERFORM control_private.hq_dev_version_ok(a, s.version);
      UPDATE public.hq_dev_flow_stations SET app_mark = v_text, app_note = CASE WHEN v_text IS NULL THEN '' ELSE coalesce(v_part, app_note) END,
        updated_at = now(), version = version + 1 WHERE id = s.id RETURNING * INTO s;
      PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_flow_mark', jsonb_build_object('flow', s.flow_id, 'station', s.id, 'mark', v_text));
      RETURN control_private.hq_flow_station_json(s);
    ELSIF v_cov = 'check' THEN
      SELECT * INTO s FROM public.hq_dev_flow_stations WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'station_not_found' USING ERRCODE = 'P0002'; END IF;
      PERFORM control_private.hq_dev_version_ok(a, s.version);
      IF jsonb_typeof(a -> 'index') IS DISTINCT FROM 'number' OR (a ->> 'index')::numeric <> floor((a ->> 'index')::numeric)
         OR (a ->> 'index')::numeric NOT BETWEEN 1 AND jsonb_array_length(s.checks) THEN
        RAISE EXCEPTION 'invalid_index' USING ERRCODE = '22023';
      END IF;
      v_n := (a ->> 'index')::integer - 1;
      UPDATE public.hq_dev_flow_stations SET checks = jsonb_set(checks, ARRAY[v_n::text],
          CASE WHEN v_text IS NULL THEN (checks -> v_n) - 'appMark' - 'appNote'
            ELSE (checks -> v_n) || jsonb_build_object('appMark', v_text) || CASE WHEN coalesce(v_part, '') = '' THEN '{}'::jsonb ELSE jsonb_build_object('appNote', v_part) END END),
        updated_at = now(), version = version + 1
      WHERE id = s.id RETURNING * INTO s;
      PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_flow_mark', jsonb_build_object('flow', s.flow_id, 'station', s.id, 'check', v_n + 1, 'mark', v_text));
      RETURN control_private.hq_flow_station_json(s);
    ELSIF v_cov = 'field' THEN
      SELECT * INTO fd FROM public.hq_dev_flow_fields WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'field_not_found' USING ERRCODE = 'P0002'; END IF;
      PERFORM control_private.hq_dev_version_ok(a, fd.version);
      UPDATE public.hq_dev_flow_fields SET app_mark = v_text, app_note = CASE WHEN v_text IS NULL THEN '' ELSE coalesce(v_part, app_note) END,
        updated_at = now(), version = version + 1 WHERE id = fd.id RETURNING * INTO fd;
      PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_flow_mark', jsonb_build_object('station', fd.station_id, 'field', fd.id, 'mark', v_text));
      RETURN control_private.hq_flow_field_json(fd);
    END IF;
    RAISE EXCEPTION 'invalid_kind' USING ERRCODE = '22023';

  -- ---------------------------------------------------------------- tickets and files
  WHEN 'station.ticket' THEN
    -- {stationId, title, problem?, checkText?}: a development ticket in the flow's workspace about the station's steps there.
    SELECT * INTO s FROM public.hq_dev_flow_stations WHERE id = control_private.hq_dev_uuid(a, 'stationId', true);
    IF NOT FOUND THEN RAISE EXCEPTION 'station_not_found' USING ERRCODE = 'P0002'; END IF;
    SELECT * INTO f FROM public.hq_dev_flows WHERE id = s.flow_id;
    v_text := control_private.hq_dev_text(a, 'title', 3, 200);
    v_json := jsonb_build_object('workspace', f.workspace, 'title', v_text,
      'problem', coalesce(nullif(control_private.hq_dev_text(a, 'problem', 0, 20000), ''), v_text),
      'targets', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', 'step', 'id', x.step_id) ORDER BY x.sort), '[]'::jsonb)
        FROM public.hq_dev_flow_station_steps x JOIN public.hq_dev_steps st ON st.id = x.step_id JOIN public.hq_dev_processes p ON p.id = st.process_id
        WHERE x.station_id = s.id AND p.workspace = f.workspace));
    IF a ? 'checkText' THEN v_json := v_json || jsonb_build_object('checkText', coalesce(control_private.hq_dev_text(a, 'checkText', 0, 20000), '')); END IF;
    v_json := control_private.hq_dev_run(p_actor, p_via, 'ticket.save', v_json);
    INSERT INTO public.hq_dev_ticket_stations(ticket_id, station_id) VALUES ((v_json ->> 'id')::uuid, s.id) ON CONFLICT DO NOTHING;
    SELECT * INTO tk FROM public.hq_dev_tickets WHERE id = (v_json ->> 'id')::uuid;
    RETURN control_private.hq_dev_ticket_json(tk, true);

  WHEN 'station.link_ticket' THEN
    -- {stationId, ticketId | number, remove?}: link an existing ticket of the flow's workspace, or unlink it.
    SELECT * INTO s FROM public.hq_dev_flow_stations WHERE id = control_private.hq_dev_uuid(a, 'stationId', true);
    IF NOT FOUND THEN RAISE EXCEPTION 'station_not_found' USING ERRCODE = 'P0002'; END IF;
    v_id := control_private.hq_dev_uuid(a, 'ticketId', false);
    IF v_id IS NOT NULL THEN
      SELECT * INTO tk FROM public.hq_dev_tickets WHERE id = v_id;
    ELSIF jsonb_typeof(a -> 'number') = 'number' THEN
      SELECT * INTO tk FROM public.hq_dev_tickets WHERE number::numeric = (a ->> 'number')::numeric;
    ELSE
      RAISE EXCEPTION 'invalid_ticketId' USING ERRCODE = '22023';
    END IF;
    IF tk.id IS NULL THEN RAISE EXCEPTION 'ticket_not_found' USING ERRCODE = 'P0002'; END IF;
    IF coalesce(control_private.hq_flow_bool(a, 'remove'), false) THEN
      DELETE FROM public.hq_dev_ticket_stations WHERE ticket_id = tk.id AND station_id = s.id;
    ELSE
      IF tk.workspace <> (SELECT x.workspace FROM public.hq_dev_flows x WHERE x.id = s.flow_id) THEN RAISE EXCEPTION 'invalid_ticketId' USING ERRCODE = '22023'; END IF;
      INSERT INTO public.hq_dev_ticket_stations(ticket_id, station_id) VALUES (tk.id, s.id) ON CONFLICT DO NOTHING;
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_flow_ticket', jsonb_build_object('station', s.id, 'ticket', tk.id,
      'remove', coalesce(control_private.hq_flow_bool(a, 'remove'), false)));
    RETURN control_private.hq_flow_station_json(s);

  WHEN 'station.file' THEN
    -- {stationId, role: picture|mockup, path, name, mime, size}: the station's screen idea, stored first (HQ's reserved
    -- up/ path, or the connector's api/ path). It replaces the station's earlier one, whose path comes back in replaced.
    SELECT * INTO s FROM public.hq_dev_flow_stations WHERE id = control_private.hq_dev_uuid(a, 'stationId', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'station_not_found' USING ERRCODE = 'P0002'; END IF;
    fl.role := control_private.hq_dev_text(a, 'role', 1, 20);
    fl.path := control_private.hq_dev_text(a, 'path', 1, 300);
    fl.name := control_private.hq_dev_text(a, 'name', 1, 200);
    fl.mime := lower(control_private.hq_dev_text(a, 'mime', 3, 120));
    IF jsonb_typeof(a -> 'size') IS DISTINCT FROM 'number' OR (a ->> 'size')::numeric NOT BETWEEN 1 AND 52428800 THEN
      RAISE EXCEPTION 'invalid_size' USING ERRCODE = '22023';
    END IF;
    fl.size := (a ->> 'size')::bigint;
    IF NOT (CASE fl.role WHEN 'mockup' THEN fl.mime = 'text/html' WHEN 'picture' THEN fl.mime IN ('image/png', 'image/jpeg', 'image/webp') ELSE false END) THEN
      RAISE EXCEPTION '%', CASE WHEN fl.role IN ('mockup', 'picture') THEN 'invalid_mime' ELSE 'invalid_role' END USING ERRCODE = '22023';
    END IF;
    IF fl.path !~ '^(up|api)/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$'
       OR (fl.path LIKE 'up/%' AND (p_via <> 'app' OR NOT EXISTS (SELECT 1 FROM public.hq_dev_upload_slots u WHERE u.path = fl.path AND u.user_id = p_actor)))
       OR (fl.path LIKE 'api/%' AND p_via <> 'connector') THEN
      RAISE EXCEPTION 'invalid_path' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'hq-dev' AND o.name = fl.path) THEN
      RAISE EXCEPTION 'file_not_stored' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO public.hq_dev_files(owner_kind, owner_id, role, path, name, mime, size, created_by)
    VALUES ('station', s.id::text, fl.role, fl.path, fl.name, fl.mime, fl.size, actor) RETURNING * INTO fl;
    DELETE FROM public.hq_dev_upload_slots WHERE path = fl.path;
    v_paths := (SELECT coalesce(jsonb_agg(x.path), '[]'::jsonb) FROM public.hq_dev_files x WHERE x.owner_kind = 'station' AND x.owner_id = s.id::text AND x.id <> fl.id);
    DELETE FROM public.hq_dev_files WHERE owner_kind = 'station' AND owner_id = s.id::text AND id <> fl.id;
    UPDATE public.hq_dev_flow_stations SET screen_file = fl.id, updated_at = now(), version = version + 1 WHERE id = s.id;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_file_add', jsonb_build_object('file', fl.id, 'owner', 'station:' || s.id, 'role', fl.role));
    RETURN control_private.hq_dev_file_json(fl) || jsonb_build_object('replaced', v_paths);

  ELSE
    RAISE EXCEPTION 'unknown_operation' USING ERRCODE = '22023', DETAIL = p_op;
  END CASE;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Where the work stands: process stages are the map's two, and each workspace counts its flows by stage.

CREATE OR REPLACE FUNCTION control_private.hq_dev_progress(p_actor uuid, p_via text, p_op text, p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  a jsonb := coalesce(p_args, '{}'::jsonb);
  v_id uuid; v_stage text; v_ws text; pr public.hq_dev_processes;
BEGIN
  IF p_actor IS NULL OR NOT control_private.hq_dev_allowed(p_actor) THEN
    RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501', DETAIL = 'hq.dev.use';
  END IF;
  IF p_via NOT IN ('app', 'connector') THEN RAISE EXCEPTION 'invalid_via' USING ERRCODE = '22023'; END IF;
  IF jsonb_typeof(a) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_args' USING ERRCODE = '22023'; END IF;

  CASE p_op
  WHEN 'board.stage' THEN
    -- {id, stage, version?}: mapping, or mapped (its map is enough to draft a flow from).
    v_id := control_private.hq_dev_uuid(a, 'id', true);
    v_stage := control_private.hq_dev_text(a, 'stage', 1, 20);
    IF v_stage IN ('app_mapping', 'understanding', 'designing', 'building', 'testing', 'ready') THEN
      -- The work stages moved to the flows covering the process (set_flow_stage).
      RAISE EXCEPTION 'stage_moved_to_flows' USING ERRCODE = '22023';
    END IF;
    IF v_stage NOT IN ('mapping', 'mapped') THEN
      RAISE EXCEPTION 'invalid_stage' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO pr FROM public.hq_dev_processes WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'process_not_found' USING ERRCODE = 'P0002'; END IF;
    PERFORM control_private.hq_dev_version_ok(a, pr.version);
    IF pr.stage IS DISTINCT FROM v_stage THEN
      UPDATE public.hq_dev_processes SET stage = v_stage, stage_at = now(), updated_at = now(), version = version + 1
      WHERE id = v_id RETURNING * INTO pr;
      PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_process_stage',
        jsonb_build_object('process', pr.id, 'workspace', pr.workspace, 'stage', v_stage));
    END IF;
    RETURN control_private.hq_dev_board_process(pr);

  WHEN 'board.list' THEN
    -- One row per process of a workspace: its stage, status, confirmation, how far the map and the app have got, and the
    -- flows that cover it with their stages.
    v_ws := control_private.hq_dev_text(a, 'workspace', 1, 40);
    IF NOT EXISTS (SELECT 1 FROM public.hq_dev_workspaces w WHERE w.key = v_ws) THEN RAISE EXCEPTION 'workspace_not_found' USING ERRCODE = 'P0002'; END IF;
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'stage', p.stage, 'stageAt', p.stage_at,
        'status', p.status, 'confirmed', p.confirmed, 'updatedAt', p.updated_at, 'version', p.version,
        'steps', (SELECT count(*) FROM public.hq_dev_steps s WHERE s.process_id = p.id AND s.kind <> 'note'),
        'stepsWithScreens', (SELECT count(*) FROM public.hq_dev_steps s WHERE s.process_id = p.id AND s.kind <> 'note'
          AND EXISTS (SELECT 1 FROM public.hq_dev_step_screens x WHERE x.step_id = s.id)),
        'sources', (SELECT count(DISTINCT l.source_id) FROM public.hq_dev_source_links l WHERE (l.target_kind = 'process' AND l.target_id = p.id::text)
          OR (l.target_kind = 'step' AND l.target_id IN (SELECT s.id::text FROM public.hq_dev_steps s WHERE s.process_id = p.id))),
        'openTickets', (SELECT count(DISTINCT t.id) FROM public.hq_dev_tickets t JOIN public.hq_dev_ticket_targets x ON x.ticket_id = t.id
          WHERE t.status NOT IN ('done', 'dropped') AND ((x.target_kind = 'process' AND x.target_id = p.id)
            OR (x.target_kind = 'step' AND x.target_id IN (SELECT s.id FROM public.hq_dev_steps s WHERE s.process_id = p.id)))),
        'flows', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'title', f.title, 'stage', f.stage) ORDER BY f.sort, f.created_at), '[]'::jsonb)
          FROM public.hq_dev_flow_processes fp JOIN public.hq_dev_flows f ON f.id = fp.flow_id WHERE fp.process_id = p.id))
        ORDER BY p.sort, p.created_at), '[]'::jsonb)
      FROM public.hq_dev_processes p WHERE p.workspace = v_ws);

  WHEN 'board.overview' THEN
    -- Every workspace: its processes by map stage and by status, and its flows by stage.
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('key', w.key, 'nameEn', w.name_en, 'nameAr', w.name_ar,
        'processes', (SELECT count(*) FROM public.hq_dev_processes p WHERE p.workspace = w.key),
        'confirmed', (SELECT count(*) FROM public.hq_dev_processes p WHERE p.workspace = w.key AND p.confirmed),
        'stages', (SELECT jsonb_object_agg(st, (SELECT count(*) FROM public.hq_dev_processes p WHERE p.workspace = w.key AND p.stage = st))
          FROM unnest(ARRAY['mapping', 'mapped']) st),
        'flows', (SELECT count(*) FROM public.hq_dev_flows f WHERE f.workspace = w.key),
        'flowStages', (SELECT jsonb_object_agg(st, (SELECT count(*) FROM public.hq_dev_flows f WHERE f.workspace = w.key AND f.stage = st))
          FROM unnest(ARRAY['drafting', 'comparing', 'refining', 'building', 'testing', 'ready']) st),
        'uncovered', (SELECT count(*) FROM public.hq_dev_processes p WHERE p.workspace = w.key
          AND NOT EXISTS (SELECT 1 FROM public.hq_dev_flow_processes fp WHERE fp.process_id = p.id)),
        'status', jsonb_build_object(
          'unrated', (SELECT count(*) FROM public.hq_dev_processes p WHERE p.workspace = w.key AND p.status IS NULL),
          'not_usable', (SELECT count(*) FROM public.hq_dev_processes p WHERE p.workspace = w.key AND p.status = 'not_usable'),
          'works', (SELECT count(*) FROM public.hq_dev_processes p WHERE p.workspace = w.key AND p.status = 'works'),
          'proven', (SELECT count(*) FROM public.hq_dev_processes p WHERE p.workspace = w.key AND p.status = 'proven')))
        ORDER BY w.sort, w.key), '[]'::jsonb) FROM public.hq_dev_workspaces w);

  ELSE
    RAISE EXCEPTION 'unknown_operation' USING ERRCODE = '22023', DETAIL = p_op;
  END CASE;
END $$;

-- A ticket also names the stations it was opened from or linked to.
CREATE OR REPLACE FUNCTION control_private.hq_dev_ticket_json(t public.hq_dev_tickets, p_full boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', t.id, 'number', t.number, 'workspace', t.workspace, 'title', t.title, 'status', t.status,
    'assignee', t.assignee, 'assigneeEmail', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id = t.assignee),
    'rank', t.rank, 'createdBy', t.created_by,
    'createdByEmail', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id::text = t.created_by),
    'createdAt', t.created_at, 'updatedAt', t.updated_at, 'closedAt', t.closed_at, 'version', t.version,
    'hasMockup', t.mockup_file IS NOT NULL,
    'comments', (SELECT count(*) FROM public.hq_dev_ticket_comments c WHERE c.ticket_id = t.id),
    'targets', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', x.target_kind, 'id', x.target_id,
        'title', CASE x.target_kind WHEN 'process' THEN (SELECT p.title FROM public.hq_dev_processes p WHERE p.id = x.target_id)
          ELSE (SELECT st.title FROM public.hq_dev_steps st WHERE st.id = x.target_id) END,
        'processId', CASE x.target_kind WHEN 'process' THEN x.target_id
          ELSE (SELECT st.process_id FROM public.hq_dev_steps st WHERE st.id = x.target_id) END,
        'processTitle', CASE WHEN x.target_kind = 'step' THEN (SELECT p.title FROM public.hq_dev_steps st JOIN public.hq_dev_processes p ON p.id = st.process_id WHERE st.id = x.target_id) END)
        ORDER BY x.target_kind, x.target_id), '[]'::jsonb) FROM public.hq_dev_ticket_targets x WHERE x.ticket_id = t.id),
    'screens', (SELECT coalesce(jsonb_agg(jsonb_build_object('key', s.key, 'labelEn', s.label_en, 'labelAr', s.label_ar, 'workspace', s.workspace)
        ORDER BY s.key), '[]'::jsonb) FROM public.hq_dev_ticket_screens x JOIN public.hq_dev_screens s ON s.key = x.screen_key WHERE x.ticket_id = t.id),
    'stations', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'number', s.sort, 'title', s.title, 'flowId', f.id, 'flowTitle', f.title)
        ORDER BY f.title, s.sort), '[]'::jsonb)
      FROM public.hq_dev_ticket_stations x JOIN public.hq_dev_flow_stations s ON s.id = x.station_id JOIN public.hq_dev_flows f ON f.id = s.flow_id
      WHERE x.ticket_id = t.id))
  || CASE WHEN p_full THEN jsonb_build_object('problem', t.problem, 'checkText', t.check_text,
      -- What the builder needs on the ticket itself: each step's roles, rules, real exceptions and screens.
      'stepDetails', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'title', st.title, 'processId', st.process_id,
          'processTitle', (SELECT p.title FROM public.hq_dev_processes p WHERE p.id = st.process_id),
          'description', st.description, 'roles', to_jsonb(st.roles), 'rules', st.rules, 'exceptions', to_jsonb(st.exceptions),
          'screens', (SELECT coalesce(jsonb_agg(control_private.hq_dev_screen_json(scr) ORDER BY scr.key), '[]'::jsonb)
            FROM public.hq_dev_step_screens y JOIN public.hq_dev_screens scr ON scr.key = y.screen_key WHERE y.step_id = st.id))
          ORDER BY st.process_id, st.sort, st.created_at), '[]'::jsonb)
        FROM public.hq_dev_steps st WHERE st.id IN (SELECT x.target_id FROM public.hq_dev_ticket_targets x WHERE x.ticket_id = t.id AND x.target_kind = 'step')
          OR st.process_id IN (SELECT x.target_id FROM public.hq_dev_ticket_targets x WHERE x.ticket_id = t.id AND x.target_kind = 'process')),
      'screenDetails', (SELECT coalesce(jsonb_agg(control_private.hq_dev_screen_json(s) ORDER BY s.key), '[]'::jsonb)
        FROM public.hq_dev_ticket_screens x JOIN public.hq_dev_screens s ON s.key = x.screen_key WHERE x.ticket_id = t.id),
      'mockup', (SELECT control_private.hq_dev_file_json(f) FROM public.hq_dev_files f WHERE f.id = t.mockup_file),
      'files', (SELECT coalesce(jsonb_agg(control_private.hq_dev_file_json(f) ORDER BY f.created_at), '[]'::jsonb)
        FROM public.hq_dev_files f WHERE f.owner_kind = 'ticket' AND f.owner_id = t.id::text),
      'commentList', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'at', c.at, 'author', c.author, 'via', c.via,
          'authorEmail', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id::text = c.author), 'body', c.body)
          ORDER BY c.at, c.id), '[]'::jsonb) FROM public.hq_dev_ticket_comments c WHERE c.ticket_id = t.id))
    ELSE jsonb_build_object('problemStart', left(t.problem, 240)) END;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- A business step deleted from the map (alone or with its process) stays visible where a flow used it: a station's
-- coverage and a field's reason keep its title, starts, ends, handoffs and checks keep it as removedStep, and questions
-- forget it. Nothing a person wrote is dropped silently, and later saves of those flows and stations still work.

CREATE FUNCTION control_private.hq_flow_forget_step(p jsonb, p_step uuid, p_title text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(CASE WHEN e ->> 'stepId' = p_step::text THEN (e - 'stepId') || jsonb_build_object('removedStep', p_title) ELSE e END ORDER BY i), '[]'::jsonb)
  FROM jsonb_array_elements(coalesce(p, '[]'::jsonb)) WITH ORDINALITY AS t(e, i);
$$;

CREATE FUNCTION control_private.hq_flow_step_gone() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_ref jsonb := jsonb_build_array(jsonb_build_object('stepId', OLD.id::text));
BEGIN
  UPDATE public.hq_dev_flow_station_steps SET step_title = left(OLD.title, 200) WHERE step_id = OLD.id;
  UPDATE public.hq_dev_flow_fields SET reason_step_title = left(OLD.title, 200) WHERE reason_step = OLD.id;
  UPDATE public.hq_dev_flow_questions SET step_ids = array_remove(step_ids, OLD.id) WHERE OLD.id = ANY (step_ids);
  UPDATE public.hq_dev_flows f SET starts = control_private.hq_flow_forget_step(f.starts, OLD.id, OLD.title),
      ends = control_private.hq_flow_forget_step(f.ends, OLD.id, OLD.title),
      handoffs = control_private.hq_flow_forget_step(f.handoffs, OLD.id, OLD.title)
    WHERE f.starts @> v_ref OR f.ends @> v_ref OR f.handoffs @> v_ref;
  UPDATE public.hq_dev_flow_stations s SET checks = control_private.hq_flow_forget_step(s.checks, OLD.id, OLD.title)
    WHERE s.checks @> v_ref;
  RETURN OLD;
END $$;

CREATE TRIGGER hq_dev_steps_flow_refs BEFORE DELETE ON public.hq_dev_steps
  FOR EACH ROW EXECUTE FUNCTION control_private.hq_flow_step_gone();

-- ticket.save also takes stations as targets ({kind: "station", id}, coordinating session 2026-12-02). Given with the
-- targets, they replace the ticket's station links; targets without any station leave its station links as they are, so
-- the ticket page (which edits steps, processes and screens) never drops them.
CREATE FUNCTION control_private.hq_flow_ticket_save(p_actor uuid, p_via text, p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE a jsonb := coalesce(p_args, '{}'::jsonb); v jsonb; v_stations uuid[]; v_has boolean := false; tk public.hq_dev_tickets; v_ws text;
BEGIN
  IF jsonb_typeof(a -> 'targets') = 'array' AND EXISTS (SELECT 1 FROM jsonb_array_elements(a -> 'targets') e
      WHERE jsonb_typeof(e) = 'object' AND e ->> 'kind' = 'station') THEN
    v_has := true;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(a -> 'targets') e WHERE jsonb_typeof(e) = 'object' AND e ->> 'kind' = 'station'
        AND coalesce(e ->> 'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
      RAISE EXCEPTION 'invalid_targets' USING ERRCODE = '22023';
    END IF;
    v_stations := ARRAY(SELECT DISTINCT lower(e ->> 'id')::uuid FROM jsonb_array_elements(a -> 'targets') e
      WHERE jsonb_typeof(e) = 'object' AND e ->> 'kind' = 'station');
    a := jsonb_set(a, '{targets}', (SELECT coalesce(jsonb_agg(e ORDER BY i), '[]'::jsonb) FROM jsonb_array_elements(a -> 'targets') WITH ORDINALITY AS t(e, i)
      WHERE NOT (jsonb_typeof(e) = 'object' AND e ->> 'kind' = 'station')));
    -- Only stations of flows in the ticket's own workspace, checked before saving so a refusal uses no ticket number.
    v_ws := CASE WHEN jsonb_typeof(a -> 'id') = 'string' THEN (SELECT t.workspace FROM public.hq_dev_tickets t WHERE t.id::text = lower(a ->> 'id'))
      ELSE a ->> 'workspace' END;
    IF v_ws IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(v_stations) x WHERE NOT EXISTS (SELECT 1 FROM public.hq_dev_flow_stations s
        JOIN public.hq_dev_flows f ON f.id = s.flow_id WHERE s.id = x AND f.workspace = v_ws)) THEN
      RAISE EXCEPTION 'invalid_targets' USING ERRCODE = '22023';
    END IF;
  END IF;
  v := control_private.hq_dev_run(p_actor, p_via, 'ticket.save', a);
  IF v_has THEN
    IF EXISTS (SELECT 1 FROM unnest(v_stations) x WHERE NOT EXISTS (SELECT 1 FROM public.hq_dev_flow_stations s
        JOIN public.hq_dev_flows f ON f.id = s.flow_id WHERE s.id = x AND f.workspace = v ->> 'workspace')) THEN
      RAISE EXCEPTION 'invalid_targets' USING ERRCODE = '22023';
    END IF;
    DELETE FROM public.hq_dev_ticket_stations WHERE ticket_id = (v ->> 'id')::uuid;
    INSERT INTO public.hq_dev_ticket_stations(ticket_id, station_id) SELECT (v ->> 'id')::uuid, x FROM unnest(v_stations) x;
    SELECT * INTO tk FROM public.hq_dev_tickets WHERE id = (v ->> 'id')::uuid;
    v := control_private.hq_dev_ticket_json(tk, true);
  END IF;
  RETURN v;
END $$;

-- One routing for both development-space entry points (it was repeated in each): the same as before, plus stations as
-- ticket targets and, in the week's summary (the Thursday demo), the flows that were started or changed stage.
CREATE FUNCTION control_private.hq_dev_entry(p_actor uuid, p_via text, p_op text, p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE a jsonb := coalesce(p_args, '{}'::jsonb); v jsonb;
BEGIN
  PERFORM control_private.hq_dev_args_check(p_op, a);
  IF p_op = 'operators.list' THEN RETURN control_private.hq_dev_assignees(); END IF;
  IF p_op IN ('board.stage', 'board.list', 'board.overview') THEN RETURN control_private.hq_dev_progress(p_actor, p_via, p_op, a); END IF;
  IF p_op LIKE 'board.%' THEN RETURN control_private.hq_dev_board(p_actor, p_via, p_op, a); END IF;
  IF p_op = 'process.save' THEN RETURN control_private.hq_dev_process_save(p_actor, p_via, a); END IF;
  IF p_op = 'ticket.save' THEN RETURN control_private.hq_flow_ticket_save(p_actor, p_via, a); END IF;
  v := control_private.hq_dev_run(p_actor, p_via, p_op, a);
  IF p_op = 'workspace.week' AND jsonb_typeof(v) = 'object' THEN
    v := v || jsonb_build_object('flowChanges', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'title', f.title, 'stage', f.stage,
        'new', f.created_at >= now() - interval '7 days', 'at', greatest(f.created_at, coalesce(f.stage_at, f.created_at)))
        ORDER BY greatest(f.created_at, coalesce(f.stage_at, f.created_at)) DESC), '[]'::jsonb)
      FROM public.hq_dev_flows f WHERE f.workspace = a ->> 'workspace'
        AND (f.created_at >= now() - interval '7 days' OR f.stage_at >= now() - interval '7 days')));
  END IF;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.hq_dev(p_op text, p_args jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.dev.use');
  IF p_op = 'screens.sync' THEN RAISE EXCEPTION 'unknown_operation' USING ERRCODE = '22023', DETAIL = p_op; END IF;
  RETURN control_private.hq_dev_entry(auth.uid(), 'app', p_op, p_args);
END $$;

CREATE OR REPLACE FUNCTION public.hq_dev_connector(p_token text, p_op text, p_args jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE tok public.hq_dev_tokens;
BEGIN
  IF p_token IS NULL OR p_token !~ '^hqd_[0-9a-f]{64}$' THEN RAISE EXCEPTION 'invalid_token' USING ERRCODE = '28000'; END IF;
  SELECT * INTO tok FROM public.hq_dev_tokens WHERE token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  IF NOT FOUND OR tok.revoked_at IS NOT NULL OR tok.expires_at <= now() OR NOT control_private.hq_dev_allowed(tok.user_id) THEN
    RAISE EXCEPTION 'invalid_token' USING ERRCODE = '28000';
  END IF;
  -- At most one write a minute for the last-used time.
  IF tok.last_used_at IS NULL OR tok.last_used_at < now() - interval '1 minute' THEN
    UPDATE public.hq_dev_tokens SET last_used_at = now() WHERE id = tok.id;
  END IF;
  IF p_op = 'whoami' THEN
    RETURN jsonb_build_object('operator', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id = tok.user_id),
      'userId', tok.user_id, 'token', tok.label, 'expiresAt', tok.expires_at);
  END IF;
  RETURN control_private.hq_dev_entry(tok.user_id, 'connector', p_op, p_args);
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Entry points of the Wassel map

-- HQ screens: the signed-in operator holding hq.dev.use (and the second factor when HQ requires it).
CREATE FUNCTION public.hq_dev_flows(p_op text, p_args jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.dev.use');
  RETURN control_private.hq_flows_run(auth.uid(), 'app', p_op, p_args);
END $$;

-- Claude's connector: the hq-dev Edge Function (service role) with the operator's personal token.
CREATE FUNCTION public.hq_dev_flows_connector(p_token text, p_op text, p_args jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE tok public.hq_dev_tokens;
BEGIN
  IF p_token IS NULL OR p_token !~ '^hqd_[0-9a-f]{64}$' THEN RAISE EXCEPTION 'invalid_token' USING ERRCODE = '28000'; END IF;
  SELECT * INTO tok FROM public.hq_dev_tokens WHERE token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  IF NOT FOUND OR tok.revoked_at IS NOT NULL OR tok.expires_at <= now() OR NOT control_private.hq_dev_allowed(tok.user_id) THEN
    RAISE EXCEPTION 'invalid_token' USING ERRCODE = '28000';
  END IF;
  RETURN control_private.hq_flows_run(tok.user_id, 'connector', p_op, p_args);
END $$;

REVOKE ALL ON FUNCTION control_private.hq_flow_array(jsonb, text, integer), control_private.hq_flow_str(jsonb, text, integer, integer, text),
  control_private.hq_flow_id(jsonb, text, text), control_private.hq_flow_bool(jsonb, text), control_private.hq_flow_points(jsonb, text, uuid),
  control_private.hq_flow_step_ref(uuid), control_private.hq_flow_points_json(jsonb), control_private.hq_flow_renumber(uuid),
  control_private.hq_flow_field_json(public.hq_dev_flow_fields), control_private.hq_flow_station_json(public.hq_dev_flow_stations),
  control_private.hq_flow_record_json(public.hq_dev_flow_records), control_private.hq_flow_coverage(uuid),
  control_private.hq_flow_json(public.hq_dev_flows, boolean), control_private.hq_flow_field_apply(uuid, uuid, jsonb, integer),
  control_private.hq_flow_field_renumber(uuid), control_private.hq_flow_tidy(), control_private.hq_flows_run(uuid, text, text, jsonb),
  control_private.hq_flow_forget_step(jsonb, uuid, text), control_private.hq_flow_step_gone(), control_private.hq_flow_ticket_save(uuid, text, jsonb),
  control_private.hq_dev_entry(uuid, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hq_dev(text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hq_dev_connector(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hq_dev(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hq_dev_connector(text, text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.hq_dev_flows(text, jsonb), public.hq_dev_flows_connector(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hq_dev_flows(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hq_dev_flows_connector(text, text, jsonb) TO service_role;

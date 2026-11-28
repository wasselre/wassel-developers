-- HQ development space: one whiteboard per workspace (owner decision 2026-11-28, forward only).
--
-- Each process is a frame on its workspace's board and its steps sit inside it; zoomed out the frames read as the
-- process map. A step can be a step, a decision, a start/end or a note. Arrows may join steps of different processes
-- in the same workspace, and processes may be joined by arrows of their own (hq_dev_process_links). Sub-processes
-- (parent_id) become such arrows: the board has two kinds of boxes only, processes and steps.
--
-- Positions: a process frame's x/y/w/h are board coordinates; a step's x/y are its box's top-left corner inside its
-- process frame. Existing data is laid out here once: frames in two columns per workspace, steps kept in their shape.

ALTER TABLE public.hq_dev_processes
  ADD COLUMN frame_x double precision,
  ADD COLUMN frame_y double precision,
  ADD COLUMN frame_w double precision CHECK (frame_w IS NULL OR frame_w BETWEEN 200 AND 20000),
  ADD COLUMN frame_h double precision CHECK (frame_h IS NULL OR frame_h BETWEEN 120 AND 20000),
  ADD COLUMN rules text NOT NULL DEFAULT '' CHECK (char_length(rules) <= 20000);

ALTER TABLE public.hq_dev_steps
  ADD COLUMN kind text NOT NULL DEFAULT 'step' CHECK (kind IN ('step', 'decide', 'start', 'note'));

ALTER TABLE public.hq_dev_edges ADD COLUMN dashed boolean NOT NULL DEFAULT false;

CREATE TABLE public.hq_dev_process_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace text NOT NULL REFERENCES public.hq_dev_workspaces(key),
  from_process uuid NOT NULL REFERENCES public.hq_dev_processes(id) ON DELETE CASCADE,
  to_process uuid NOT NULL REFERENCES public.hq_dev_processes(id) ON DELETE CASCADE,
  label text NOT NULL DEFAULT '' CHECK (char_length(label) <= 200),
  dashed boolean NOT NULL DEFAULT false,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (from_process, to_process),
  CHECK (from_process <> to_process)
);
CREATE INDEX hq_dev_process_links_workspace ON public.hq_dev_process_links(workspace);
ALTER TABLE public.hq_dev_process_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hq_dev_process_links FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.hq_dev_process_links TO service_role;

-- Sub-processes become arrows from their parent.
INSERT INTO public.hq_dev_process_links(workspace, from_process, to_process, dashed, created_by)
SELECT c.workspace, c.parent_id, c.id, true, 'migration'
FROM public.hq_dev_processes c WHERE c.parent_id IS NOT NULL
ON CONFLICT DO NOTHING;
-- The arrow replaces the hierarchy: deleting the former parent must not take the other process with it.
UPDATE public.hq_dev_processes SET parent_id = NULL WHERE parent_id IS NOT NULL;

-- Lay out what exists: each process's steps keep their shape, moved to start inside the frame; frames in two
-- columns per workspace, the first on the right (the boards read right to left).
DO $$
DECLARE
  ws record; p record; s record; v_minx double precision; v_miny double precision; v_maxx double precision; v_maxy double precision;
  v_w double precision; v_h double precision; v_i integer; v_col integer; v_row_y double precision; v_row_h double precision; v_colw double precision;
BEGIN
  -- Each process: its placed steps moved to start inside the frame, unplaced ones in a row below, the frame sized to fit.
  FOR p IN SELECT * FROM public.hq_dev_processes LOOP
    SELECT min(position_x), min(position_y), max(position_x), max(position_y) INTO v_minx, v_miny, v_maxx, v_maxy
    FROM public.hq_dev_steps WHERE process_id = p.id AND position_x IS NOT NULL AND position_y IS NOT NULL;
    IF v_minx IS NOT NULL THEN
      -- The old canvas drew Arabic boards mirrored (stored left to right, shown right to left); the board draws what is
      -- stored, so the shape is mirrored once here to keep the direction people drew it in.
      UPDATE public.hq_dev_steps SET position_x = (v_maxx - v_minx + 40) - (position_x - v_minx + 40) + 40, position_y = position_y - v_miny + 80
      WHERE process_id = p.id AND position_x IS NOT NULL AND position_y IS NOT NULL;
      v_maxx := v_maxx - v_minx + 40; v_maxy := v_maxy - v_miny + 80;
    ELSE
      v_maxx := 40; v_maxy := -40;
    END IF;
    v_i := 0;
    FOR s IN SELECT id FROM public.hq_dev_steps WHERE process_id = p.id AND (position_x IS NULL OR position_y IS NULL) ORDER BY sort, created_at LOOP
      UPDATE public.hq_dev_steps SET position_x = 40 + v_i * 220, position_y = v_maxy + 120 WHERE id = s.id;
      v_i := v_i + 1;
    END LOOP;
    IF v_i > 0 THEN v_maxx := greatest(v_maxx, 40 + (v_i - 1) * 220); v_maxy := v_maxy + 120; END IF;
    v_w := least(3000, greatest(640, v_maxx + 180 + 60));
    v_h := least(3000, greatest(300, v_maxy + 80 + 60));
    IF v_i > 0 AND v_minx IS NULL THEN
      -- Only unplaced steps: mirror the row so the first step is on the right (the boards read right to left).
      UPDATE public.hq_dev_steps SET position_x = v_w - 220 - position_x + 40 WHERE process_id = p.id;
    END IF;
    UPDATE public.hq_dev_processes SET frame_w = v_w, frame_h = v_h WHERE id = p.id;
  END LOOP;
  -- Frames in two columns per workspace, the first on the right.
  FOR ws IN SELECT workspace, max(frame_w) AS widest FROM public.hq_dev_processes GROUP BY workspace LOOP
    v_colw := ws.widest + 160; v_col := 0; v_row_y := 0; v_row_h := 0;
    FOR p IN SELECT * FROM public.hq_dev_processes WHERE workspace = ws.workspace ORDER BY sort, created_at LOOP
      IF v_col = 2 THEN v_col := 0; v_row_y := v_row_y + v_row_h + 160; v_row_h := 0; END IF;
      UPDATE public.hq_dev_processes SET frame_x = CASE v_col WHEN 0 THEN v_colw ELSE 0 END + (v_colw - 160 - p.frame_w), frame_y = v_row_y
      WHERE id = p.id;
      v_row_h := greatest(v_row_h, p.frame_h);
      v_col := v_col + 1;
    END LOOP;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- The board's operations. Callers (public.hq_dev, public.hq_dev_connector) check the operator first, as for hq_dev_run.

CREATE FUNCTION control_private.hq_dev_board_tickets(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'number', t.number, 'title', t.title, 'status', t.status) ORDER BY t.number), '[]'::jsonb)
  FROM public.hq_dev_ticket_targets x JOIN public.hq_dev_tickets t ON t.id = x.ticket_id
  WHERE x.target_kind = p_kind AND x.target_id = p_id AND t.status <> 'dropped';
$$;

CREATE FUNCTION control_private.hq_dev_board_process(p public.hq_dev_processes) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', p.id, 'title', p.title, 'note', p.description, 'rules', p.rules, 'status', p.status,
    'confirmed', p.confirmed, 'confirmedNote', p.confirmed_note, 'confirmedSource', p.confirmed_source, 'x', p.frame_x, 'y', p.frame_y, 'w', p.frame_w, 'h', p.frame_h,
    'version', p.version,
    'sourceIds', (SELECT coalesce(jsonb_agg(l.source_id ORDER BY l.source_id), '[]'::jsonb) FROM public.hq_dev_source_links l
      WHERE l.target_kind = 'process' AND l.target_id = p.id::text),
    'tickets', control_private.hq_dev_board_tickets('process', p.id));
$$;

CREATE FUNCTION control_private.hq_dev_board_step(s public.hq_dev_steps) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', s.id, 'processId', s.process_id, 'kind', s.kind, 'title', s.title, 'note', s.description,
    'rules', s.rules, 'x', s.position_x, 'y', s.position_y, 'version', s.version,
    'sourceIds', (SELECT coalesce(jsonb_agg(l.source_id ORDER BY l.source_id), '[]'::jsonb) FROM public.hq_dev_source_links l
      WHERE l.target_kind = 'step' AND l.target_id = s.id::text),
    'screenKeys', (SELECT coalesce(jsonb_agg(x.screen_key ORDER BY x.screen_key), '[]'::jsonb) FROM public.hq_dev_step_screens x WHERE x.step_id = s.id),
    'tickets', control_private.hq_dev_board_tickets('step', s.id));
$$;

-- A frame size within bounds, refused in words otherwise.
CREATE FUNCTION control_private.hq_dev_board_size(a jsonb, p_name text, p_min double precision) RETURNS double precision
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, control_private, pg_temp AS $$
DECLARE v double precision := control_private.hq_dev_number(a, p_name);
BEGIN
  IF v IS NOT NULL AND (v < p_min OR v > 20000) THEN RAISE EXCEPTION 'invalid_%', p_name USING ERRCODE = '22023'; END IF;
  RETURN v;
END $$;

-- A process left with no steps can no longer be Works or Proven: back to not rated, in the change log.
CREATE FUNCTION control_private.hq_dev_board_unrate(p_actor uuid, p_via text, p_process uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE pr public.hq_dev_processes;
BEGIN
  IF EXISTS (SELECT 1 FROM public.hq_dev_steps s WHERE s.process_id = p_process) THEN RETURN; END IF;
  UPDATE public.hq_dev_processes SET status = NULL, status_note = '', updated_at = now(), version = version + 1
  WHERE id = p_process AND status IN ('works', 'proven') RETURNING * INTO pr;
  IF FOUND THEN
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_process_save', jsonb_build_object('process', pr.id,
      'workspace', pr.workspace, 'status', NULL, 'confirmed', pr.confirmed, 'new', false, 'reason', 'last_step_moved'));
  END IF;
END $$;

CREATE FUNCTION control_private.hq_dev_board(p_actor uuid, p_via text, p_op text, p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  a jsonb := coalesce(p_args, '{}'::jsonb);
  actor text := p_actor::text;
  v_ws text; v_id uuid; v_from uuid; v_to uuid; v_kind text; v_text text; v_count integer := 0;
  pr public.hq_dev_processes; st public.hq_dev_steps; e jsonb; v_result jsonb;
BEGIN
  IF p_actor IS NULL OR NOT control_private.hq_dev_allowed(p_actor) THEN
    RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501', DETAIL = 'hq.dev.use';
  END IF;
  IF p_via NOT IN ('app', 'connector') THEN RAISE EXCEPTION 'invalid_via' USING ERRCODE = '22023'; END IF;
  IF jsonb_typeof(a) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_args' USING ERRCODE = '22023'; END IF;

  CASE p_op
  WHEN 'board.get' THEN
    v_ws := control_private.hq_dev_text(a, 'workspace', 1, 40);
    IF NOT EXISTS (SELECT 1 FROM public.hq_dev_workspaces w WHERE w.key = v_ws) THEN RAISE EXCEPTION 'workspace_not_found' USING ERRCODE = 'P0002'; END IF;
    RETURN jsonb_build_object('workspace', v_ws,
      'processes', (SELECT coalesce(jsonb_agg(control_private.hq_dev_board_process(p) ORDER BY p.sort, p.created_at), '[]'::jsonb)
        FROM public.hq_dev_processes p WHERE p.workspace = v_ws),
      'steps', (SELECT coalesce(jsonb_agg(control_private.hq_dev_board_step(s) ORDER BY s.sort, s.created_at), '[]'::jsonb)
        FROM public.hq_dev_steps s JOIN public.hq_dev_processes p ON p.id = s.process_id WHERE p.workspace = v_ws),
      'edges', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', ed.id, 'from', ed.from_step, 'to', ed.to_step, 'label', ed.label, 'dashed', ed.dashed) ORDER BY ed.id), '[]'::jsonb)
        FROM public.hq_dev_edges ed JOIN public.hq_dev_steps s ON s.id = ed.from_step JOIN public.hq_dev_processes p ON p.id = s.process_id WHERE p.workspace = v_ws),
      'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'from', l.from_process, 'to', l.to_process, 'label', l.label, 'dashed', l.dashed) ORDER BY l.created_at, l.id), '[]'::jsonb)
        FROM public.hq_dev_process_links l WHERE l.workspace = v_ws));

  WHEN 'board.place' THEN
    -- After a drag: [{kind: 'process', id, x, y, w?, h?} | {kind: 'step', id, x, y, processId?}]. A step dropped in
    -- another process's frame moves to that process (same workspace), with its arrows.
    IF jsonb_typeof(a -> 'items') IS DISTINCT FROM 'array' OR jsonb_array_length(a -> 'items') > 500 THEN RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023'; END IF;
    FOR e IN SELECT value FROM jsonb_array_elements(a -> 'items') LOOP
      IF jsonb_typeof(e) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023'; END IF;
      v_kind := control_private.hq_dev_text(e, 'kind', 1, 10);
      v_id := control_private.hq_dev_uuid(e, 'id', true);
      IF control_private.hq_dev_number(e, 'x') IS NULL OR control_private.hq_dev_number(e, 'y') IS NULL THEN RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023'; END IF;
      IF v_kind = 'process' THEN
        UPDATE public.hq_dev_processes SET frame_x = control_private.hq_dev_number(e, 'x'), frame_y = control_private.hq_dev_number(e, 'y'),
          frame_w = coalesce(control_private.hq_dev_board_size(e, 'w', 200), frame_w), frame_h = coalesce(control_private.hq_dev_board_size(e, 'h', 120), frame_h)
        WHERE id = v_id;
      ELSIF v_kind = 'step' THEN
        SELECT * INTO st FROM public.hq_dev_steps WHERE id = v_id FOR UPDATE;
        IF NOT FOUND THEN CONTINUE; END IF;
        v_to := coalesce(control_private.hq_dev_uuid(e, 'processId', false), st.process_id);
        IF v_to <> st.process_id THEN
          IF NOT EXISTS (SELECT 1 FROM public.hq_dev_processes a1 JOIN public.hq_dev_processes b1 ON b1.workspace = a1.workspace
              WHERE a1.id = st.process_id AND b1.id = v_to) THEN
            RAISE EXCEPTION 'invalid_processId' USING ERRCODE = '22023';
          END IF;
          UPDATE public.hq_dev_edges SET process_id = v_to WHERE from_step = v_id;
          PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_step_move', jsonb_build_object('step', v_id, 'from', st.process_id, 'to', v_to));
        END IF;
        UPDATE public.hq_dev_steps SET process_id = v_to, position_x = control_private.hq_dev_number(e, 'x'),
          position_y = control_private.hq_dev_number(e, 'y'), version = version + CASE WHEN v_to <> st.process_id THEN 1 ELSE 0 END,
          updated_at = CASE WHEN v_to <> st.process_id THEN now() ELSE updated_at END
        WHERE id = v_id;
        IF v_to <> st.process_id THEN PERFORM control_private.hq_dev_board_unrate(p_actor, p_via, st.process_id); END IF;
      ELSE RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
      END IF;
      IF FOUND THEN v_count := v_count + 1; END IF;
    END LOOP;
    RETURN jsonb_build_object('placed', v_count);

  WHEN 'board.process_add' THEN
    v_ws := control_private.hq_dev_text(a, 'workspace', 1, 40);
    IF NOT EXISTS (SELECT 1 FROM public.hq_dev_workspaces w WHERE w.key = v_ws) THEN RAISE EXCEPTION 'workspace_not_found' USING ERRCODE = 'P0002'; END IF;
    INSERT INTO public.hq_dev_processes(workspace, title, sort, frame_x, frame_y, frame_w, frame_h, created_by)
    VALUES (v_ws, control_private.hq_dev_text(a, 'title', 2, 200),
      coalesce((SELECT max(p.sort) + 1 FROM public.hq_dev_processes p WHERE p.workspace = v_ws), 0),
      coalesce(control_private.hq_dev_number(a, 'x'), 0), coalesce(control_private.hq_dev_number(a, 'y'), 0),
      coalesce(control_private.hq_dev_board_size(a, 'w', 200), 900), coalesce(control_private.hq_dev_board_size(a, 'h', 120), 400), actor)
    RETURNING * INTO pr;
    -- "+" beside a process: the new one follows it.
    v_from := control_private.hq_dev_uuid(a, 'after', false);
    IF v_from IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM public.hq_dev_processes p WHERE p.id = v_from AND p.workspace = v_ws) THEN RAISE EXCEPTION 'invalid_after' USING ERRCODE = '22023'; END IF;
      INSERT INTO public.hq_dev_process_links(workspace, from_process, to_process, created_by) VALUES (v_ws, v_from, pr.id, actor);
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_process_save', jsonb_build_object('process', pr.id, 'workspace', v_ws, 'new', true));
    RETURN control_private.hq_dev_board_process(pr);

  WHEN 'board.step_add' THEN
    -- {processId, kind?, title, x, y, after?, label?}: a new box, joined from `after` when given (any process of the workspace).
    v_id := control_private.hq_dev_uuid(a, 'processId', true);
    SELECT * INTO pr FROM public.hq_dev_processes WHERE id = v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'process_not_found' USING ERRCODE = 'P0002'; END IF;
    v_kind := coalesce(control_private.hq_dev_text(a, 'kind', 0, 10), 'step');
    IF v_kind NOT IN ('step', 'decide', 'start', 'note') THEN RAISE EXCEPTION 'invalid_kind' USING ERRCODE = '22023'; END IF;
    v_text := coalesce(control_private.hq_dev_text(a, 'note', 0, 20000), '');
    INSERT INTO public.hq_dev_steps(process_id, kind, title, description, sort, position_x, position_y, created_by)
    VALUES (pr.id, v_kind, control_private.hq_dev_text(a, 'title', 2, 200), v_text,
      coalesce((SELECT max(s.sort) + 1 FROM public.hq_dev_steps s WHERE s.process_id = pr.id), 0),
      coalesce(control_private.hq_dev_number(a, 'x'), 40), coalesce(control_private.hq_dev_number(a, 'y'), 80), actor)
    RETURNING * INTO st;
    v_from := control_private.hq_dev_uuid(a, 'after', false);
    IF v_from IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM public.hq_dev_steps s JOIN public.hq_dev_processes p ON p.id = s.process_id
          WHERE s.id = v_from AND p.workspace = pr.workspace) THEN RAISE EXCEPTION 'invalid_after' USING ERRCODE = '22023'; END IF;
      INSERT INTO public.hq_dev_edges(process_id, from_step, to_step, label)
      VALUES ((SELECT s.process_id FROM public.hq_dev_steps s WHERE s.id = v_from), v_from, st.id, coalesce(control_private.hq_dev_text(a, 'label', 0, 200), ''));
    END IF;
    UPDATE public.hq_dev_processes SET updated_at = now() WHERE id = pr.id;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_step_save', jsonb_build_object('step', st.id, 'process', pr.id, 'kind', v_kind, 'new', true));
    RETURN control_private.hq_dev_board_step(st);

  WHEN 'board.text' THEN
    -- {kind: 'process'|'step', id, title?, note?, rules?, boxKind?, version?}: one box's words (and a step's kind).
    -- With version, a save over someone else's change is refused.
    v_kind := control_private.hq_dev_text(a, 'kind', 1, 10);
    v_id := control_private.hq_dev_uuid(a, 'id', true);
    IF v_kind = 'process' THEN
      SELECT * INTO pr FROM public.hq_dev_processes WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'process_not_found' USING ERRCODE = 'P0002'; END IF;
      PERFORM control_private.hq_dev_version_ok(a, pr.version);
      UPDATE public.hq_dev_processes SET
        title = CASE WHEN a ? 'title' THEN control_private.hq_dev_text(a, 'title', 2, 200) ELSE title END,
        description = CASE WHEN a ? 'note' THEN coalesce(control_private.hq_dev_text(a, 'note', 0, 20000), '') ELSE description END,
        rules = CASE WHEN a ? 'rules' THEN coalesce(control_private.hq_dev_text(a, 'rules', 0, 20000), '') ELSE rules END,
        updated_at = now(), version = version + 1
      WHERE id = v_id RETURNING * INTO pr;
      PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_process_save', jsonb_build_object('process', pr.id, 'workspace', pr.workspace, 'new', false));
      RETURN control_private.hq_dev_board_process(pr);
    ELSIF v_kind = 'step' THEN
      SELECT * INTO st FROM public.hq_dev_steps WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'step_not_found' USING ERRCODE = 'P0002'; END IF;
      PERFORM control_private.hq_dev_version_ok(a, st.version);
      v_kind := coalesce(control_private.hq_dev_text(a, 'boxKind', 0, 10), st.kind);
      IF v_kind NOT IN ('step', 'decide', 'start', 'note') THEN RAISE EXCEPTION 'invalid_boxKind' USING ERRCODE = '22023'; END IF;
      v_text := CASE WHEN a ? 'note' THEN coalesce(control_private.hq_dev_text(a, 'note', 0, 20000), '') END;
      UPDATE public.hq_dev_steps SET
        -- A note box shows its note; its title follows the note's start so lists and tickets can name it.
        title = CASE WHEN a ? 'title' THEN control_private.hq_dev_text(a, 'title', 2, 200)
          WHEN st.kind = 'note' AND char_length(v_text) >= 2 THEN left(regexp_replace(v_text, '\s+', ' ', 'g'), 80) ELSE title END,
        description = coalesce(v_text, description),
        rules = CASE WHEN a ? 'rules' THEN coalesce(control_private.hq_dev_text(a, 'rules', 0, 20000), '') ELSE rules END,
        kind = v_kind, updated_at = now(), version = version + 1
      WHERE id = v_id RETURNING * INTO st;
      UPDATE public.hq_dev_processes SET updated_at = now() WHERE id = st.process_id;
      PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_step_save', jsonb_build_object('step', st.id, 'process', st.process_id, 'new', false));
      RETURN control_private.hq_dev_board_step(st);
    ELSE RAISE EXCEPTION 'invalid_kind' USING ERRCODE = '22023';
    END IF;

  WHEN 'board.edge_save' THEN
    -- {from, to, label?, dashed?}: an arrow between two steps of the same workspace, in one process or across two.
    v_from := control_private.hq_dev_uuid(a, 'from', true);
    v_to := control_private.hq_dev_uuid(a, 'to', true);
    IF v_from = v_to THEN RAISE EXCEPTION 'invalid_to' USING ERRCODE = '22023'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.hq_dev_steps s1 JOIN public.hq_dev_processes p1 ON p1.id = s1.process_id
        JOIN public.hq_dev_steps s2 ON s2.id = v_to JOIN public.hq_dev_processes p2 ON p2.id = s2.process_id
        WHERE s1.id = v_from AND p1.workspace = p2.workspace) THEN
      RAISE EXCEPTION 'step_not_found' USING ERRCODE = 'P0002';
    END IF;
    IF a ? 'dashed' AND jsonb_typeof(a -> 'dashed') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'invalid_dashed' USING ERRCODE = '22023'; END IF;
    INSERT INTO public.hq_dev_edges(process_id, from_step, to_step, label, dashed)
    VALUES ((SELECT s.process_id FROM public.hq_dev_steps s WHERE s.id = v_from), v_from, v_to,
      coalesce(control_private.hq_dev_text(a, 'label', 0, 200), ''), coalesce((a ->> 'dashed')::boolean, false))
    ON CONFLICT (from_step, to_step) DO UPDATE SET
      label = CASE WHEN a ? 'label' THEN EXCLUDED.label ELSE public.hq_dev_edges.label END,
      dashed = CASE WHEN a ? 'dashed' THEN EXCLUDED.dashed ELSE public.hq_dev_edges.dashed END
    RETURNING jsonb_build_object('id', id, 'from', from_step, 'to', to_step, 'label', label, 'dashed', dashed) INTO v_result;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_edge_save', jsonb_build_object('from', v_from, 'to', v_to));
    RETURN v_result;

  WHEN 'board.link_save' THEN
    -- {from, to, label?, dashed?}: an arrow between two processes of the same workspace.
    v_from := control_private.hq_dev_uuid(a, 'from', true);
    v_to := control_private.hq_dev_uuid(a, 'to', true);
    IF v_from = v_to THEN RAISE EXCEPTION 'invalid_to' USING ERRCODE = '22023'; END IF;
    SELECT p1.workspace INTO v_ws FROM public.hq_dev_processes p1 JOIN public.hq_dev_processes p2 ON p2.workspace = p1.workspace
    WHERE p1.id = v_from AND p2.id = v_to;
    IF v_ws IS NULL THEN RAISE EXCEPTION 'process_not_found' USING ERRCODE = 'P0002'; END IF;
    IF a ? 'dashed' AND jsonb_typeof(a -> 'dashed') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'invalid_dashed' USING ERRCODE = '22023'; END IF;
    INSERT INTO public.hq_dev_process_links(workspace, from_process, to_process, label, dashed, created_by)
    VALUES (v_ws, v_from, v_to, coalesce(control_private.hq_dev_text(a, 'label', 0, 200), ''), coalesce((a ->> 'dashed')::boolean, false), actor)
    ON CONFLICT (from_process, to_process) DO UPDATE SET
      label = CASE WHEN a ? 'label' THEN EXCLUDED.label ELSE public.hq_dev_process_links.label END,
      dashed = CASE WHEN a ? 'dashed' THEN EXCLUDED.dashed ELSE public.hq_dev_process_links.dashed END
    RETURNING jsonb_build_object('id', id, 'from', from_process, 'to', to_process, 'label', label, 'dashed', dashed) INTO v_result;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_link_save', jsonb_build_object('from', v_from, 'to', v_to));
    RETURN v_result;

  WHEN 'board.link_delete' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', true);
    DELETE FROM public.hq_dev_process_links WHERE id = v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'link_not_found' USING ERRCODE = 'P0002'; END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_link_delete', jsonb_build_object('link', v_id));
    RETURN jsonb_build_object('deleted', v_id);

  ELSE
    RAISE EXCEPTION 'unknown_operation' USING ERRCODE = '22023', DETAIL = p_op;
  END CASE;
END $$;

-- A step's edges follow it when it moves; process.get's arrows stay those that start in the process. The old
-- edge.save keeps its own-process rule for the connector's existing tool.

-- process.save keeps accepting parentId from older callers, but the board has no hierarchy: a parent becomes an arrow
-- from it to the process, and parent_id stays empty (so deleting one process never deletes another).
CREATE FUNCTION control_private.hq_dev_process_save(p_actor uuid, p_via text, p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE a jsonb := coalesce(p_args, '{}'::jsonb); v_parent uuid; v_result jsonb;
BEGIN
  v_parent := control_private.hq_dev_uuid(a, 'parentId', false);
  v_result := control_private.hq_dev_run(p_actor, p_via, 'process.save', a - 'parentId');
  IF v_parent IS NOT NULL THEN
    PERFORM control_private.hq_dev_board(p_actor, p_via, 'board.link_save', jsonb_build_object('from', v_parent, 'to', v_result ->> 'id', 'dashed', true));
  END IF;
  RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION public.hq_dev(p_op text, p_args jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.dev.use');
  IF p_op = 'screens.sync' THEN RAISE EXCEPTION 'unknown_operation' USING ERRCODE = '22023', DETAIL = p_op; END IF;
  PERFORM control_private.hq_dev_args_check(p_op, coalesce(p_args, '{}'::jsonb));
  IF p_op = 'operators.list' THEN RETURN control_private.hq_dev_assignees(); END IF;
  IF p_op LIKE 'board.%' THEN RETURN control_private.hq_dev_board(auth.uid(), 'app', p_op, p_args); END IF;
  IF p_op = 'process.save' THEN RETURN control_private.hq_dev_process_save(auth.uid(), 'app', p_args); END IF;
  RETURN control_private.hq_dev_run(auth.uid(), 'app', p_op, p_args);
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
  PERFORM control_private.hq_dev_args_check(p_op, coalesce(p_args, '{}'::jsonb));
  IF p_op = 'operators.list' THEN RETURN control_private.hq_dev_assignees(); END IF;
  IF p_op LIKE 'board.%' THEN RETURN control_private.hq_dev_board(tok.user_id, 'connector', p_op, p_args); END IF;
  IF p_op = 'process.save' THEN RETURN control_private.hq_dev_process_save(tok.user_id, 'connector', p_args); END IF;
  RETURN control_private.hq_dev_run(tok.user_id, 'connector', p_op, p_args);
END $$;

REVOKE ALL ON FUNCTION control_private.hq_dev_board(uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.hq_dev_board_size(jsonb, text, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.hq_dev_board_unrate(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.hq_dev_process_save(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.hq_dev_board_tickets(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.hq_dev_board_process(public.hq_dev_processes) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.hq_dev_board_step(public.hq_dev_steps) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hq_dev(text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hq_dev_connector(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hq_dev(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hq_dev_connector(text, text, jsonb) TO service_role;

-- HQ development space: where each process is in the work (owner decision 2026-11-28), beside its usability status.
-- The stage follows the method's steps: mapping the business (step 2), mapping the app against the map (step 3),
-- then step 4 in four parts: understanding today's app, designing the target, building the gap, testing; then ready.
-- The status (not rated, not usable, works, proven) stays as it is: it says how well Wassel runs the process, the stage
-- says which step the work on it has reached. Set by people in HQ or by Claude through the connection.

-- Owner wording 2026-11-28: a process is «عملية», not «إجراء».
UPDATE public.fleet_permission_catalog
  SET label_ar = 'استخدام مساحة التطوير (المصادر والعمليات والشاشات وتذاكر التطوير)'
  WHERE key = 'hq.dev.use';

ALTER TABLE public.hq_dev_processes
  ADD COLUMN stage text NOT NULL DEFAULT 'mapping'
    CHECK (stage IN ('mapping', 'app_mapping', 'understanding', 'designing', 'building', 'testing', 'ready')),
  ADD COLUMN stage_at timestamptz;

CREATE OR REPLACE FUNCTION control_private.hq_dev_board_process(p public.hq_dev_processes) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', p.id, 'title', p.title, 'note', p.description, 'rules', p.rules, 'status', p.status,
    'confirmed', p.confirmed, 'confirmedNote', p.confirmed_note, 'confirmedSource', p.confirmed_source, 'x', p.frame_x, 'y', p.frame_y, 'w', p.frame_w, 'h', p.frame_h,
    'stage', p.stage, 'stageAt', p.stage_at, 'version', p.version,
    'sourceIds', (SELECT coalesce(jsonb_agg(l.source_id ORDER BY l.source_id), '[]'::jsonb) FROM public.hq_dev_source_links l
      WHERE l.target_kind = 'process' AND l.target_id = p.id::text),
    'tickets', control_private.hq_dev_board_tickets('process', p.id));
$$;

-- Where the work stands: one process's stage, a workspace's processes as a list, and every workspace in numbers.
CREATE FUNCTION control_private.hq_dev_progress(p_actor uuid, p_via text, p_op text, p_args jsonb) RETURNS jsonb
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
    -- {id, stage, version?}
    v_id := control_private.hq_dev_uuid(a, 'id', true);
    v_stage := control_private.hq_dev_text(a, 'stage', 1, 20);
    IF v_stage NOT IN ('mapping', 'app_mapping', 'understanding', 'designing', 'building', 'testing', 'ready') THEN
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
    -- One row per process of a workspace: its stage, status, confirmation and how far the map and the app have got.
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
            OR (x.target_kind = 'step' AND x.target_id IN (SELECT s.id FROM public.hq_dev_steps s WHERE s.process_id = p.id)))))
        ORDER BY p.sort, p.created_at), '[]'::jsonb)
      FROM public.hq_dev_processes p WHERE p.workspace = v_ws);

  WHEN 'board.overview' THEN
    -- Every workspace: how many processes, and how many at each stage and each status.
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('key', w.key, 'nameEn', w.name_en, 'nameAr', w.name_ar,
        'processes', (SELECT count(*) FROM public.hq_dev_processes p WHERE p.workspace = w.key),
        'confirmed', (SELECT count(*) FROM public.hq_dev_processes p WHERE p.workspace = w.key AND p.confirmed),
        'stages', (SELECT jsonb_object_agg(st, (SELECT count(*) FROM public.hq_dev_processes p WHERE p.workspace = w.key AND p.stage = st))
          FROM unnest(ARRAY['mapping', 'app_mapping', 'understanding', 'designing', 'building', 'testing', 'ready']) st),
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

CREATE OR REPLACE FUNCTION public.hq_dev(p_op text, p_args jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.dev.use');
  IF p_op = 'screens.sync' THEN RAISE EXCEPTION 'unknown_operation' USING ERRCODE = '22023', DETAIL = p_op; END IF;
  PERFORM control_private.hq_dev_args_check(p_op, coalesce(p_args, '{}'::jsonb));
  IF p_op = 'operators.list' THEN RETURN control_private.hq_dev_assignees(); END IF;
  IF p_op IN ('board.stage', 'board.list', 'board.overview') THEN RETURN control_private.hq_dev_progress(auth.uid(), 'app', p_op, p_args); END IF;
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
  IF p_op IN ('board.stage', 'board.list', 'board.overview') THEN RETURN control_private.hq_dev_progress(tok.user_id, 'connector', p_op, p_args); END IF;
  IF p_op LIKE 'board.%' THEN RETURN control_private.hq_dev_board(tok.user_id, 'connector', p_op, p_args); END IF;
  IF p_op = 'process.save' THEN RETURN control_private.hq_dev_process_save(tok.user_id, 'connector', p_args); END IF;
  RETURN control_private.hq_dev_run(tok.user_id, 'connector', p_op, p_args);
END $$;

REVOKE ALL ON FUNCTION control_private.hq_dev_progress(uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hq_dev(text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hq_dev_connector(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hq_dev(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hq_dev_connector(text, text, jsonb) TO service_role;

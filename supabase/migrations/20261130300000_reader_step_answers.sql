-- Project reader: one AI answer per page step, kept on the server for a day (board B10, live test 29 Nov).
-- A refresh in the middle of a reading cut the browser off from the page call in flight; the call still
-- finished and was billed, then the resumed reading asked again and paid a second time. Each AI step now
-- carries a key (project, file, page and step, hashed by the route); the route claims the key before it
-- calls the model, saves the answer under it, and a second request with the same key gets that answer, or
-- waits for the call still running, instead of paying again. Per person and project, like the drafts.
-- Holds only the reader's answers (data for the review table), never units; nothing is sent anywhere.
CREATE TABLE public.app_reader_step_answers (
  project_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  step_key text NOT NULL CHECK (step_key ~ '^[0-9a-f]{64}$'),
  action text NOT NULL CHECK (action IN ('read_page', 'count_rooms', 'map_sheet')),
  status text NOT NULL CHECK (status IN ('running', 'done')),
  result jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  PRIMARY KEY (project_id, user_id, step_key),
  CHECK (result IS NULL OR octet_length(result::text) < 1000000)
);
CREATE INDEX app_reader_step_answers_started ON public.app_reader_step_answers (started_at);
ALTER TABLE public.app_reader_step_answers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_reader_step_answers FROM PUBLIC, anon, authenticated;

/**
 * Before a step's model call. Returns {state: 'done', result} when the answer is kept, {state: 'running'}
 * while another request is still calling the model for the same key (started under p_stale_seconds ago),
 * else claims the key and returns {state: 'claimed'}. Answers older than a day are let go here.
 */
CREATE FUNCTION public.app_reader_step_claim(p_project uuid, p_key text, p_action text, p_stale_seconds integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE v_user uuid := app_private.app_user_id(); v_row public.app_reader_step_answers;
BEGIN
  IF NOT app_private.has('inventory', 'inventory.reader') THEN
    RAISE EXCEPTION 'permission_required: inventory.reader' USING ERRCODE = 'WS403';
  END IF;
  IF v_user IS NULL THEN RAISE EXCEPTION 'not signed in' USING ERRCODE = 'WS401'; END IF;
  DELETE FROM public.app_reader_step_answers WHERE started_at < now() - interval '1 day';
  INSERT INTO public.app_reader_step_answers(project_id, user_id, step_key, action, status)
  VALUES (p_project, v_user, p_key, p_action, 'running')
  ON CONFLICT DO NOTHING;
  IF FOUND THEN RETURN jsonb_build_object('state', 'claimed'); END IF;
  SELECT * INTO v_row FROM public.app_reader_step_answers
   WHERE project_id = p_project AND user_id = v_user AND step_key = p_key FOR UPDATE;
  IF v_row.status = 'done' THEN RETURN jsonb_build_object('state', 'done', 'result', v_row.result); END IF;
  IF v_row.started_at > now() - make_interval(secs => greatest(coalesce(p_stale_seconds, 200), 30)) THEN
    RETURN jsonb_build_object('state', 'running');
  END IF;
  -- The earlier call never finished (its function died): this request takes the step over.
  UPDATE public.app_reader_step_answers SET started_at = now(), action = p_action
   WHERE project_id = p_project AND user_id = v_user AND step_key = p_key;
  RETURN jsonb_build_object('state', 'claimed');
END
$$;

/** After the model call: keeps the answer, or (null) lets the claim go so the step can be asked again. */
CREATE FUNCTION public.app_reader_step_finish(p_project uuid, p_key text, p_result jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE v_user uuid := app_private.app_user_id();
BEGIN
  IF NOT app_private.has('inventory', 'inventory.reader') THEN
    RAISE EXCEPTION 'permission_required: inventory.reader' USING ERRCODE = 'WS403';
  END IF;
  IF p_result IS NULL THEN
    DELETE FROM public.app_reader_step_answers
     WHERE project_id = p_project AND user_id = v_user AND step_key = p_key AND status = 'running';
  ELSE
    UPDATE public.app_reader_step_answers SET status = 'done', result = p_result, finished_at = now()
     WHERE project_id = p_project AND user_id = v_user AND step_key = p_key;
  END IF;
  RETURN FOUND;
END
$$;

REVOKE ALL ON FUNCTION public.app_reader_step_claim(uuid, text, text, integer), public.app_reader_step_finish(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_reader_step_claim(uuid, text, text, integer), public.app_reader_step_finish(uuid, text, jsonb) TO authenticated;

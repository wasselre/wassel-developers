-- HQ goals, after the deployed review (2026-11-29): moving a goal's dates or its responsible person leaves a line in
-- the log (so a late goal cannot be quietly "un-lated"), a goal Claude proposes is a draft until a manager confirms
-- it, and HQ's synthetic reviewer accounts stay out of "This week". Backward compatible: one new column with a
-- default, one trigger, the goal row gains two fields, the two entry points pass through one wrapper.

ALTER TABLE public.hq_dev_goals ADD COLUMN draft boolean NOT NULL DEFAULT false;

-- One goal as a row: what the cards and lists show, with the flags HQ works out itself.
CREATE OR REPLACE FUNCTION control_private.hq_goals_row(g public.hq_dev_goals) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_today date := control_private.hq_today();
  v_last public.hq_dev_goal_updates;
  v_since date;
  v_active boolean := g.status IN ('on_track', 'at_risk', 'stuck');
  v_rank integer;
BEGIN
  SELECT * INTO v_last FROM public.hq_dev_goal_updates u WHERE u.goal_id = g.id AND u.kind = 'update'
  ORDER BY u.created_at DESC LIMIT 1;
  -- Quiet counts from the last update, or from when the work starts (a goal planned for later is not quiet yet).
  v_since := coalesce(v_last.day, greatest(g.start_on, (g.created_at AT TIME ZONE 'Asia/Riyadh')::date));
  -- "Now": the responsible person's top three active goals in the owner's order.
  -- A goal with no one responsible is never "now".
  SELECT r.n INTO v_rank FROM (
    SELECT x.id, row_number() OVER (ORDER BY x.sort, x.created_at) AS n FROM public.hq_dev_goals x
    WHERE x.owner_id = g.owner_id AND x.status IN ('on_track', 'at_risk', 'stuck', 'ready_to_check') AND x.start_on <= v_today) r
  WHERE r.id = g.id;
  RETURN jsonb_build_object(
    'id', g.id, 'title', g.title, 'endGoal', g.end_goal, 'status', g.status, 'workspace', g.workspace,
    'ownerId', g.owner_id, 'ownerEmail', control_private.hq_goals_email(g.owner_id),
    'helpers', (SELECT coalesce(jsonb_agg(jsonb_build_object('userId', p.user_id, 'email', o.email) ORDER BY o.email), '[]'::jsonb)
      FROM public.hq_dev_goal_people p JOIN public.fleet_operators o ON o.user_id = p.user_id WHERE p.goal_id = g.id),
    'startOn', g.start_on, 'targetOn', g.target_on, 'sort', g.sort,
    'daysLeft', CASE WHEN g.target_on IS NULL THEN NULL ELSE g.target_on - v_today END,
    'late', g.target_on IS NOT NULL AND g.target_on < v_today AND g.status NOT IN ('done', 'dropped'),
    'quiet', v_active AND g.start_on <= v_today AND control_private.hq_goals_working_days(v_since, v_today) >= 2,
    'now', v_rank IS NOT NULL AND v_rank <= 3,
    'checks', jsonb_build_object(
      'done', (SELECT count(*) FROM public.hq_dev_goal_checks c WHERE c.goal_id = g.id AND c.done_at IS NOT NULL),
      'total', (SELECT count(*) FROM public.hq_dev_goal_checks c WHERE c.goal_id = g.id)),
    'tickets', jsonb_build_object(
      'done', (SELECT count(*) FROM public.hq_dev_goal_links l JOIN public.hq_dev_tickets t ON t.id = l.ticket_id
        WHERE l.goal_id = g.id AND t.status = 'done'),
      'total', (SELECT count(*) FROM public.hq_dev_goal_links l JOIN public.hq_dev_tickets t ON t.id = l.ticket_id
        WHERE l.goal_id = g.id AND t.status <> 'dropped')),
    'lastUpdate', CASE WHEN v_last.id IS NULL THEN NULL ELSE jsonb_build_object('id', v_last.id, 'day', v_last.day,
      'at', v_last.created_at, 'happened', v_last.happened, 'blocked', v_last.blocked, 'next', v_last.next_step,
      'authorEmail', control_private.hq_goals_email(v_last.author), 'via', v_last.via) END,
    'endGoalChanges', (SELECT count(*) FROM public.hq_dev_goal_end_history h WHERE h.goal_id = g.id),
    'endGoalChanged', (SELECT jsonb_build_object('at', h.changed_at, 'byEmail', control_private.hq_goals_email(h.changed_by))
      FROM public.hq_dev_goal_end_history h WHERE h.goal_id = g.id ORDER BY h.changed_at DESC LIMIT 1),
    'draft', g.draft,
    'targetMoves', (SELECT count(*) FROM public.hq_dev_goal_updates e WHERE e.goal_id = g.id AND e.kind = 'event' AND e.happened LIKE 'target\_moved: %'),
    'doneAt', g.done_at, 'doneNote', g.done_note, 'createdAt', g.created_at, 'updatedAt', g.updated_at, 'version', g.version);
END $$;

-- Who is acting, for the trace trigger: the entry points set it for their own transaction.
CREATE FUNCTION control_private.hq_goals_trace() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_actor uuid := nullif(current_setting('hq.goals.actor', true), '')::uuid;
  v_via text := CASE WHEN current_setting('hq.goals.via', true) = 'connector' THEN 'connector' ELSE 'app' END;
BEGIN
  IF NEW.target_on IS DISTINCT FROM OLD.target_on THEN
    PERFORM control_private.hq_goals_event(NEW.id, v_actor, v_via,
      'target_moved: ' || coalesce(OLD.target_on::text, 'none') || ' ' || coalesce(NEW.target_on::text, 'none'), NULL, NULL);
  END IF;
  IF NEW.start_on IS DISTINCT FROM OLD.start_on THEN
    PERFORM control_private.hq_goals_event(NEW.id, v_actor, v_via,
      'start_moved: ' || OLD.start_on::text || ' ' || NEW.start_on::text, NULL, NULL);
  END IF;
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    PERFORM control_private.hq_goals_event(NEW.id, v_actor, v_via,
      'owner_changed: ' || coalesce(control_private.hq_goals_email(OLD.owner_id), 'none') || ' '
        || coalesce(control_private.hq_goals_email(NEW.owner_id), 'none'), NULL, NULL);
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER hq_dev_goals_trace AFTER UPDATE OF target_on, start_on, owner_id ON public.hq_dev_goals
FOR EACH ROW EXECUTE FUNCTION control_private.hq_goals_trace();

-- The one way in for both entry points: records the actor for the trigger, confirms drafts, marks Claude's proposals
-- as drafts, and keeps the synthetic reviewer accounts out of the week.
CREATE FUNCTION control_private.hq_goals_entry(p_actor uuid, p_via text, p_op text, p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  a jsonb := coalesce(p_args, '{}'::jsonb);
  g public.hq_dev_goals;
  v jsonb;
  v_new boolean := NOT (a ? 'id') OR jsonb_typeof(a -> 'id') = 'null';
BEGIN
  PERFORM set_config('hq.goals.actor', p_actor::text, true);
  PERFORM set_config('hq.goals.via', p_via, true);

  -- A manager confirms a draft as it stands (editing and saving it in HQ confirms it too).
  IF p_op = 'goal.confirm' THEN
    PERFORM control_private.hq_goals_manager(p_actor);
    SELECT * INTO g FROM public.hq_dev_goals WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
    IF g.draft THEN
      UPDATE public.hq_dev_goals SET draft = false, updated_at = now(), version = version + 1 WHERE id = g.id RETURNING * INTO g;
      PERFORM control_private.hq_goals_event(g.id, p_actor, p_via, 'draft_confirmed', NULL, NULL);
      PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_goal_confirm', jsonb_build_object('goal', g.id, 'title', g.title));
    END IF;
    RETURN control_private.hq_goals_row(g);
  END IF;

  v := control_private.hq_goals_run(p_actor, p_via, p_op, a);

  IF p_op = 'goal.save' THEN
    SELECT * INTO g FROM public.hq_dev_goals WHERE id = (v ->> 'id')::uuid;
    IF v_new AND p_via = 'connector' AND a -> 'draft' = 'true'::jsonb THEN
      UPDATE public.hq_dev_goals SET draft = true WHERE id = g.id RETURNING * INTO g;
      v := control_private.hq_goals_row(g);
    ELSIF NOT v_new AND p_via = 'app' AND g.draft THEN
      UPDATE public.hq_dev_goals SET draft = false WHERE id = g.id RETURNING * INTO g;
      PERFORM control_private.hq_goals_event(g.id, p_actor, p_via, 'draft_confirmed', NULL, NULL);
      v := control_private.hq_goals_row(g);
    END IF;
  ELSIF p_op = 'goals.week' THEN
    v := jsonb_set(v, '{people}', (SELECT coalesce(jsonb_agg(p), '[]'::jsonb) FROM jsonb_array_elements(v -> 'people') p
      WHERE coalesce(p ->> 'email', '') NOT LIKE '%@example.invalid'));
  END IF;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.hq_dev_goals(p_op text, p_args jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.dev.use');
  RETURN control_private.hq_goals_entry(auth.uid(), 'app', p_op, p_args);
END $$;

CREATE OR REPLACE FUNCTION public.hq_dev_goals_connector(p_token text, p_op text, p_args jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE tok public.hq_dev_tokens;
BEGIN
  IF p_token IS NULL OR p_token !~ '^hqd_[0-9a-f]{64}$' THEN RAISE EXCEPTION 'invalid_token' USING ERRCODE = '28000'; END IF;
  SELECT * INTO tok FROM public.hq_dev_tokens WHERE token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  IF NOT FOUND OR tok.revoked_at IS NOT NULL OR tok.expires_at <= now() OR NOT control_private.hq_goals_can(tok.user_id, 'hq.dev.use') THEN
    RAISE EXCEPTION 'invalid_token' USING ERRCODE = '28000';
  END IF;
  RETURN control_private.hq_goals_entry(tok.user_id, 'connector', p_op, p_args);
END $$;

REVOKE ALL ON FUNCTION control_private.hq_goals_trace(), control_private.hq_goals_entry(uuid, text, text, jsonb),
  control_private.hq_goals_row(public.hq_dev_goals) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hq_dev_goals(text, jsonb), public.hq_dev_goals_connector(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hq_dev_goals(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hq_dev_goals_connector(text, text, jsonb) TO service_role;

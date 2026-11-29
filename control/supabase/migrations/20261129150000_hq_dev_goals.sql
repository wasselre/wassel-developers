-- Wassel HQ development goals (docs/hq/goals.md; owner decisions 2026-11-29). A goal is one thing the team is building
-- with its full end goal, a short "done when" list, one responsible person, dates and a status. People write a daily
-- update per goal (what happened today, what blocks it, the next step); work under no goal is written too. New asks
-- from WhatsApp and meetings wait in an inbox until the owner decides them.
-- Control chain only. Nothing here touches the development space's own functions: goals have their own dispatcher,
-- control_private.hq_goals_run(actor, via, op, args), reached from HQ through public.hq_dev_goals (hq.dev.use) and
-- from Claude through public.hq_dev_goals_connector (service role, the same personal hqd_ tokens).

SET LOCAL lock_timeout = '5s';

INSERT INTO public.fleet_permission_catalog(key, label_en, label_ar) VALUES
  ('hq.goals.manage', 'Manage development goals (create, end goal, dates, order, confirm done, decide new asks)',
   'إدارة أهداف التطوير (الإنشاء، الهدف النهائي، التواريخ، الترتيب، تأكيد الإنجاز، قرار الطلبات الجديدة)')
ON CONFLICT (key) DO NOTHING;

-- The owner holds the release key; he manages goals with it. Nobody else's access changes.
INSERT INTO public.fleet_operator_permissions(user_id, key)
SELECT p.user_id, 'hq.goals.manage' FROM public.fleet_operator_permissions p
JOIN public.fleet_operators o ON o.user_id = p.user_id AND o.active
WHERE p.key = 'fleet.release'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------
-- Tables

CREATE TABLE public.hq_dev_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 2 AND 200),
  end_goal text NOT NULL CHECK (char_length(end_goal) BETWEEN 10 AND 4000),
  status text NOT NULL DEFAULT 'on_track'
    CHECK (status IN ('on_track', 'at_risk', 'stuck', 'paused', 'ready_to_check', 'done', 'dropped')),
  owner_id uuid REFERENCES public.fleet_operators(user_id) ON DELETE SET NULL,
  workspace text REFERENCES public.hq_dev_workspaces(key) ON DELETE SET NULL,
  start_on date NOT NULL DEFAULT control_private.hq_today(),
  target_on date,
  sort integer NOT NULL DEFAULT 0,
  done_note text NOT NULL DEFAULT '' CHECK (char_length(done_note) <= 2000),
  done_at timestamptz,
  done_by uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CHECK (target_on IS NULL OR target_on >= start_on)
);
CREATE INDEX hq_dev_goals_owner ON public.hq_dev_goals(owner_id);

-- Helpers: the people working on a goal besides the responsible one.
CREATE TABLE public.hq_dev_goal_people (
  goal_id uuid NOT NULL REFERENCES public.hq_dev_goals(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.fleet_operators(user_id) ON DELETE CASCADE,
  PRIMARY KEY (goal_id, user_id)
);
CREATE INDEX hq_dev_goal_people_user ON public.hq_dev_goal_people(user_id);

-- "Done when": the few checks that say the goal is finished.
CREATE TABLE public.hq_dev_goal_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id uuid NOT NULL REFERENCES public.hq_dev_goals(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 2 AND 300),
  sort integer NOT NULL DEFAULT 0,
  done_at timestamptz,
  done_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hq_dev_goal_checks_goal ON public.hq_dev_goal_checks(goal_id, sort);

-- Every change of the end goal keeps the old words, so the goal cannot drift silently.
CREATE TABLE public.hq_dev_goal_end_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  goal_id uuid NOT NULL REFERENCES public.hq_dev_goals(id) ON DELETE CASCADE,
  old_text text NOT NULL,
  new_text text NOT NULL,
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hq_dev_goal_end_history_goal ON public.hq_dev_goal_end_history(goal_id, changed_at DESC);

-- The log. kind 'update' is a person's daily update (goal_id NULL = work outside the goals); kind 'event' is a line HQ
-- writes itself (status changed, end goal changed, a check ticked, an ask added, done confirmed).
CREATE TABLE public.hq_dev_goal_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id uuid REFERENCES public.hq_dev_goals(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'update' CHECK (kind IN ('update', 'event')),
  author uuid,
  via text NOT NULL DEFAULT 'app' CHECK (via IN ('app', 'connector')),
  day date NOT NULL DEFAULT control_private.hq_today(),
  happened text NOT NULL CHECK (char_length(happened) BETWEEN 3 AND 4000),
  blocked text NOT NULL DEFAULT '' CHECK (char_length(blocked) <= 2000),
  next_step text NOT NULL DEFAULT '' CHECK (char_length(next_step) <= 2000),
  status_from text,
  status_to text,
  links text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz,
  CHECK (kind = 'event' OR author IS NOT NULL),
  CHECK (kind = 'event' OR goal_id IS NULL OR char_length(next_step) >= 3),
  CHECK (cardinality(links) <= 5)
);
CREATE INDEX hq_dev_goal_updates_goal ON public.hq_dev_goal_updates(goal_id, created_at DESC);
CREATE INDEX hq_dev_goal_updates_day ON public.hq_dev_goal_updates(day, author);

-- What a goal points at: development tickets, processes on the board, or an address (a GitHub issue, a document).
CREATE TABLE public.hq_dev_goal_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id uuid NOT NULL REFERENCES public.hq_dev_goals(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('ticket', 'process', 'url')),
  ticket_id uuid REFERENCES public.hq_dev_tickets(id) ON DELETE CASCADE,
  process_id uuid REFERENCES public.hq_dev_processes(id) ON DELETE CASCADE,
  url text CHECK (url IS NULL OR (char_length(url) <= 500 AND url ~ '^https://[^\s]+$')),
  label text NOT NULL DEFAULT '' CHECK (char_length(label) <= 200),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'ticket') = (ticket_id IS NOT NULL) AND (kind = 'process') = (process_id IS NOT NULL) AND (kind = 'url') = (url IS NOT NULL))
);
CREATE UNIQUE INDEX hq_dev_goal_links_ticket ON public.hq_dev_goal_links(goal_id, ticket_id) WHERE ticket_id IS NOT NULL;
CREATE UNIQUE INDEX hq_dev_goal_links_process ON public.hq_dev_goal_links(goal_id, process_id) WHERE process_id IS NOT NULL;
CREATE UNIQUE INDEX hq_dev_goal_links_url ON public.hq_dev_goal_links(goal_id, url) WHERE url IS NOT NULL;

-- New asks: one line each, waiting for the owner's decision.
CREATE TABLE public.hq_dev_asks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 300),
  asked_by text NOT NULL DEFAULT '' CHECK (char_length(asked_by) <= 120),
  where_from text NOT NULL DEFAULT 'other' CHECK (where_from IN ('whatsapp', 'meeting', 'call', 'other')),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
  created_by uuid,
  via text NOT NULL DEFAULT 'app' CHECK (via IN ('app', 'connector')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decision text CHECK (decision IS NULL OR decision IN ('new_goal', 'added', 'later', 'no')),
  goal_id uuid REFERENCES public.hq_dev_goals(id) ON DELETE SET NULL,
  decision_note text NOT NULL DEFAULT '' CHECK (char_length(decision_note) <= 2000),
  decided_by uuid,
  decided_at timestamptz
);
CREATE INDEX hq_dev_asks_open ON public.hq_dev_asks(created_at DESC) WHERE decision IS NULL OR decision = 'later';

ALTER TABLE public.hq_dev_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_dev_goal_people ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_dev_goal_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_dev_goal_end_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_dev_goal_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_dev_goal_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_dev_asks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hq_dev_goals, public.hq_dev_goal_people, public.hq_dev_goal_checks, public.hq_dev_goal_end_history,
  public.hq_dev_goal_updates, public.hq_dev_goal_links, public.hq_dev_asks FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.hq_dev_goals, public.hq_dev_goal_people, public.hq_dev_goal_checks, public.hq_dev_goal_end_history,
  public.hq_dev_goal_updates, public.hq_dev_goal_links, public.hq_dev_asks TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Helpers

-- An active operator holding a key (the connector has no auth.uid()).
CREATE FUNCTION control_private.hq_goals_can(p_user uuid, p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.fleet_operators o JOIN public.fleet_operator_permissions p ON p.user_id = o.user_id
    WHERE o.user_id = p_user AND o.active AND p.key = p_key);
$$;

CREATE FUNCTION control_private.hq_goals_manager(p_user uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF NOT control_private.hq_goals_can(p_user, 'hq.goals.manage') THEN
    RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501', DETAIL = 'hq.goals.manage';
  END IF;
END $$;

-- Working days (Sunday to Thursday) strictly between a day and today: two of them without an update is "quiet".
CREATE FUNCTION control_private.hq_goals_working_days(p_from date, p_today date) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT count(*)::integer FROM generate_series(p_from + 1, p_today - 1, interval '1 day') AS d
  WHERE extract(isodow FROM d::date) NOT IN (5, 6);
$$;

CREATE FUNCTION control_private.hq_goals_email(p_user uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT o.email FROM public.fleet_operators o WHERE o.user_id = p_user;
$$;

CREATE FUNCTION control_private.hq_goals_event(p_goal uuid, p_actor uuid, p_via text, p_text text, p_from text, p_to text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  INSERT INTO public.hq_dev_goal_updates(goal_id, kind, author, via, happened, status_from, status_to)
  VALUES (p_goal, 'event', p_actor, p_via, left(p_text, 4000), p_from, p_to);
$$;

-- One goal as a row: what the cards and lists show, with the flags HQ works out itself.
CREATE FUNCTION control_private.hq_goals_row(g public.hq_dev_goals) RETURNS jsonb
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
    'doneAt', g.done_at, 'doneNote', g.done_note, 'createdAt', g.created_at, 'updatedAt', g.updated_at, 'version', g.version);
END $$;

CREATE FUNCTION control_private.hq_goals_update_json(u public.hq_dev_goal_updates, p_actor uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', u.id, 'goalId', u.goal_id,
    'goalTitle', (SELECT g.title FROM public.hq_dev_goals g WHERE g.id = u.goal_id),
    'kind', u.kind, 'authorId', u.author, 'authorEmail', control_private.hq_goals_email(u.author), 'via', u.via, 'day', u.day,
    'happened', u.happened, 'blocked', u.blocked, 'next', u.next_step, 'statusFrom', u.status_from, 'statusTo', u.status_to,
    'links', to_jsonb(u.links), 'at', u.created_at, 'editedAt', u.edited_at,
    'canEdit', u.kind = 'update' AND u.author = p_actor AND u.day = control_private.hq_today());
$$;

CREATE FUNCTION control_private.hq_goals_ask_json(k public.hq_dev_asks) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', k.id, 'title', k.title, 'askedBy', k.asked_by, 'whereFrom', k.where_from, 'note', k.note,
    'createdByEmail', control_private.hq_goals_email(k.created_by), 'via', k.via, 'createdAt', k.created_at,
    'decision', k.decision, 'goalId', k.goal_id, 'goalTitle', (SELECT g.title FROM public.hq_dev_goals g WHERE g.id = k.goal_id),
    'decisionNote', k.decision_note, 'decidedByEmail', control_private.hq_goals_email(k.decided_by), 'decidedAt', k.decided_at);
$$;

-- Addresses on an update or link: https only, at most five.
CREATE FUNCTION control_private.hq_goals_links(a jsonb) RETURNS text[]
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, control_private, pg_temp AS $$
DECLARE v text[];
BEGIN
  v := coalesce(control_private.hq_dev_list(a, 'links', 5, 500), '{}');
  IF EXISTS (SELECT 1 FROM unnest(v) x WHERE x !~ '^https://[^\s]+$') THEN RAISE EXCEPTION 'invalid_links' USING ERRCODE = '22023'; END IF;
  RETURN v;
END $$;

CREATE FUNCTION control_private.hq_goals_date(a jsonb, p_name text) RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF a IS NULL OR NOT a ? p_name OR jsonb_typeof(a -> p_name) = 'null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(a -> p_name) <> 'string' OR (a ->> p_name) !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION 'invalid_%', p_name USING ERRCODE = '22023';
  END IF;
  RETURN (a ->> p_name)::date;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
  RAISE EXCEPTION 'invalid_%', p_name USING ERRCODE = '22023';
END $$;

CREATE FUNCTION control_private.hq_goals_operator(p_user uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF p_user IS NOT NULL AND NOT control_private.hq_goals_can(p_user, 'hq.dev.use') THEN
    RAISE EXCEPTION 'invalid_person' USING ERRCODE = '22023';
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- The dispatcher

CREATE FUNCTION control_private.hq_goals_run(p_actor uuid, p_via text, p_op text, p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  a jsonb := coalesce(p_args, '{}'::jsonb);
  g public.hq_dev_goals;
  u public.hq_dev_goal_updates;
  k public.hq_dev_asks;
  c public.hq_dev_goal_checks;
  v_id uuid;
  v_text text;
  v_old text;
  v_ids uuid[];
  v_person uuid;
  v_since date;
  v_is_new boolean;
  v_manager boolean := control_private.hq_goals_can(p_actor, 'hq.goals.manage');
  v_today date := control_private.hq_today();
  v_n integer;
  e jsonb;
BEGIN
  IF jsonb_typeof(a) <> 'object' THEN RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023'; END IF;
  IF p_via NOT IN ('app', 'connector') THEN RAISE EXCEPTION 'invalid_via' USING ERRCODE = '22023'; END IF;

  CASE p_op

  -- All goals for the page: counts, cards in the owner's order, and who may manage.
  WHEN 'goals.list' THEN
    v_text := coalesce(control_private.hq_dev_text(a, 'status', 0, 20), 'active');
    IF v_text NOT IN ('active', 'all', 'finished') THEN RAISE EXCEPTION 'invalid_status' USING ERRCODE = '22023'; END IF;
    IF a ->> 'person' = 'me' THEN v_person := p_actor; ELSE v_person := control_private.hq_dev_uuid(a, 'person', false); END IF;
    RETURN jsonb_build_object(
      'canManage', v_manager,
      'me', p_actor,
      'today', v_today,
      'goals', (SELECT coalesce(jsonb_agg(control_private.hq_goals_row(x) ORDER BY x.sort, x.created_at), '[]'::jsonb)
        FROM public.hq_dev_goals x
        WHERE (v_text = 'all' OR (v_text = 'active' AND x.status NOT IN ('done', 'dropped')) OR (v_text = 'finished' AND x.status IN ('done', 'dropped')))
          AND (v_person IS NULL OR x.owner_id = v_person OR EXISTS (SELECT 1 FROM public.hq_dev_goal_people p WHERE p.goal_id = x.id AND p.user_id = v_person))),
      'openAsks', (SELECT count(*) FROM public.hq_dev_asks k2 WHERE k2.decision IS NULL),
      'updatedToday', (SELECT coalesce(jsonb_agg(DISTINCT u2.goal_id), '[]'::jsonb) FROM public.hq_dev_goal_updates u2
        WHERE u2.kind = 'update' AND u2.author = p_actor AND u2.day = v_today AND u2.goal_id IS NOT NULL),
      'outsideToday', (SELECT count(*) FROM public.hq_dev_goal_updates u3
        WHERE u3.kind = 'update' AND u3.author = p_actor AND u3.day = v_today AND u3.goal_id IS NULL));

  -- One goal in full.
  WHEN 'goal.get' THEN
    SELECT * INTO g FROM public.hq_dev_goals WHERE id = control_private.hq_dev_uuid(a, 'id', true);
    IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
    RETURN control_private.hq_goals_row(g) || jsonb_build_object(
      'canManage', v_manager,
      'checkList', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c2.id, 'title', c2.title, 'sort', c2.sort, 'done', c2.done_at IS NOT NULL,
          'doneAt', c2.done_at, 'doneByEmail', control_private.hq_goals_email(c2.done_by)) ORDER BY c2.sort, c2.created_at), '[]'::jsonb)
        FROM public.hq_dev_goal_checks c2 WHERE c2.goal_id = g.id),
      'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'label', l.label, 'url', l.url,
          'ticketId', l.ticket_id, 'processId', l.process_id,
          'title', coalesce(t.title, pr.title, nullif(l.label, ''), l.url), 'number', t.number, 'ticketStatus', t.status,
          'workspace', coalesce(t.workspace, pr.workspace)) ORDER BY l.kind, l.created_at), '[]'::jsonb)
        FROM public.hq_dev_goal_links l
        LEFT JOIN public.hq_dev_tickets t ON t.id = l.ticket_id
        LEFT JOIN public.hq_dev_processes pr ON pr.id = l.process_id
        WHERE l.goal_id = g.id),
      'endGoalHistory', (SELECT coalesce(jsonb_agg(jsonb_build_object('oldText', h.old_text, 'newText', h.new_text,
          'byEmail', control_private.hq_goals_email(h.changed_by), 'at', h.changed_at) ORDER BY h.changed_at DESC), '[]'::jsonb)
        FROM public.hq_dev_goal_end_history h WHERE h.goal_id = g.id),
      'log', (SELECT coalesce(jsonb_agg(control_private.hq_goals_update_json(x, p_actor) ORDER BY x.created_at DESC), '[]'::jsonb)
        FROM public.hq_dev_goal_updates x WHERE x.id IN (SELECT u2.id FROM public.hq_dev_goal_updates u2 WHERE u2.goal_id = g.id
          ORDER BY u2.created_at DESC LIMIT 300)),
      'asks', (SELECT coalesce(jsonb_agg(control_private.hq_goals_ask_json(k2) ORDER BY k2.decided_at DESC), '[]'::jsonb)
        FROM public.hq_dev_asks k2 WHERE k2.goal_id = g.id));

  -- Create or change a goal (managers). The end goal's old words are kept.
  WHEN 'goal.save' THEN
    PERFORM control_private.hq_goals_manager(p_actor);
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    IF v_id IS NULL THEN
      v_is_new := true;
      g.title := control_private.hq_dev_text(a, 'title', 2, 200);
      g.end_goal := control_private.hq_dev_text(a, 'endGoal', 10, 4000);
      g.start_on := coalesce(control_private.hq_goals_date(a, 'startOn'), v_today);
      g.sort := coalesce((SELECT max(x.sort) + 1 FROM public.hq_dev_goals x), 0);
    ELSE
      v_is_new := false;
      SELECT * INTO g FROM public.hq_dev_goals WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
      PERFORM control_private.hq_dev_version_ok(a, g.version);
      IF a ? 'title' THEN g.title := control_private.hq_dev_text(a, 'title', 2, 200); END IF;
      IF a ? 'endGoal' THEN
        v_text := control_private.hq_dev_text(a, 'endGoal', 10, 4000);
        IF v_text IS DISTINCT FROM g.end_goal THEN
          INSERT INTO public.hq_dev_goal_end_history(goal_id, old_text, new_text, changed_by) VALUES (g.id, g.end_goal, v_text, p_actor);
          PERFORM control_private.hq_goals_event(g.id, p_actor, p_via, 'end_goal_changed', NULL, NULL);
          g.end_goal := v_text;
        END IF;
      END IF;
      IF a ? 'startOn' THEN g.start_on := coalesce(control_private.hq_goals_date(a, 'startOn'), g.start_on); END IF;
    END IF;
    IF a ? 'targetOn' THEN g.target_on := control_private.hq_goals_date(a, 'targetOn'); END IF;
    IF g.target_on IS NOT NULL AND g.target_on < g.start_on THEN RAISE EXCEPTION 'invalid_targetOn' USING ERRCODE = '22023'; END IF;
    IF a ? 'ownerId' THEN
      g.owner_id := control_private.hq_dev_uuid(a, 'ownerId', false);
      PERFORM control_private.hq_goals_operator(g.owner_id);
    END IF;
    -- One person is responsible for every goal (decision: "Responsible: one person").
    IF g.owner_id IS NULL THEN RAISE EXCEPTION 'invalid_ownerId' USING ERRCODE = '22023'; END IF;
    IF a ? 'workspace' THEN
      g.workspace := control_private.hq_dev_text(a, 'workspace', 0, 40);
      IF g.workspace = '' THEN g.workspace := NULL; END IF;
      IF g.workspace IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.hq_dev_workspaces w WHERE w.key = g.workspace) THEN
        RAISE EXCEPTION 'invalid_workspace' USING ERRCODE = '22023';
      END IF;
    END IF;
    IF v_is_new THEN
      INSERT INTO public.hq_dev_goals(title, end_goal, owner_id, workspace, start_on, target_on, sort, created_by)
      VALUES (g.title, g.end_goal, g.owner_id, g.workspace, g.start_on, g.target_on, g.sort, p_actor) RETURNING * INTO g;
      PERFORM control_private.hq_goals_event(g.id, p_actor, p_via, 'goal_created', NULL, 'on_track');
    ELSE
      UPDATE public.hq_dev_goals SET title = g.title, end_goal = g.end_goal, owner_id = g.owner_id, workspace = g.workspace,
        start_on = g.start_on, target_on = g.target_on, updated_at = now(), version = version + 1
      WHERE id = g.id RETURNING * INTO g;
    END IF;
    IF a ? 'helpers' THEN
      DELETE FROM public.hq_dev_goal_people WHERE goal_id = g.id;
      FOR e IN SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(a -> 'helpers') = 'array' THEN a -> 'helpers' ELSE '[]'::jsonb END) LOOP
        IF jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~* '^[0-9a-f-]{36}$' THEN RAISE EXCEPTION 'invalid_helpers' USING ERRCODE = '22023'; END IF;
        PERFORM control_private.hq_goals_operator((e #>> '{}')::uuid);
        IF (e #>> '{}')::uuid IS DISTINCT FROM g.owner_id THEN
          INSERT INTO public.hq_dev_goal_people(goal_id, user_id) VALUES (g.id, (e #>> '{}')::uuid) ON CONFLICT DO NOTHING;
        END IF;
      END LOOP;
      IF (SELECT count(*) FROM public.hq_dev_goal_people p WHERE p.goal_id = g.id) > 10 THEN RAISE EXCEPTION 'invalid_helpers' USING ERRCODE = '22023'; END IF;
    END IF;
    -- "Done when" on creation: a list of short lines.
    IF v_is_new AND a ? 'checks' THEN
      v_n := 0;
      FOREACH v_text IN ARRAY coalesce(control_private.hq_dev_list(a, 'checks', 12, 300), '{}') LOOP
        IF char_length(v_text) < 2 THEN RAISE EXCEPTION 'invalid_checks' USING ERRCODE = '22023'; END IF;
        INSERT INTO public.hq_dev_goal_checks(goal_id, title, sort) VALUES (g.id, v_text, v_n);
        v_n := v_n + 1;
      END LOOP;
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, CASE WHEN v_is_new THEN 'hq_goal_create' ELSE 'hq_goal_save' END,
      jsonb_build_object('goal', g.id, 'title', g.title));
    RETURN control_private.hq_goals_row(g);

  -- Status. Anyone in the team moves a goal between on track, at risk, stuck, paused and ready to check;
  -- done (with a note), dropped and reopening a finished goal are the managers'.
  WHEN 'goal.status' THEN
    SELECT * INTO g FROM public.hq_dev_goals WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
    PERFORM control_private.hq_dev_version_ok(a, g.version);
    v_text := control_private.hq_dev_text(a, 'status', 1, 20);
    IF v_text NOT IN ('on_track', 'at_risk', 'stuck', 'paused', 'ready_to_check', 'done', 'dropped') THEN
      RAISE EXCEPTION 'invalid_status' USING ERRCODE = '22023';
    END IF;
    IF (v_text IN ('done', 'dropped') OR g.status IN ('done', 'dropped')) AND NOT v_manager THEN
      RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501', DETAIL = 'hq.goals.manage';
    END IF;
    v_old := coalesce(control_private.hq_dev_text(a, 'note', 0, 2000), '');
    IF v_text = 'done' AND char_length(v_old) < 3 THEN RAISE EXCEPTION 'done_needs_note' USING ERRCODE = '22023'; END IF;
    IF v_text = g.status THEN RETURN control_private.hq_goals_row(g); END IF;
    PERFORM control_private.hq_goals_event(g.id, p_actor, p_via, CASE WHEN char_length(v_old) < 3 THEN 'status_changed' ELSE v_old END, g.status, v_text);
    UPDATE public.hq_dev_goals SET status = v_text, updated_at = now(), version = version + 1,
      done_at = CASE WHEN v_text = 'done' THEN now() ELSE NULL END,
      done_by = CASE WHEN v_text = 'done' THEN p_actor ELSE NULL END,
      done_note = CASE WHEN v_text = 'done' THEN v_old ELSE '' END
    WHERE id = g.id RETURNING * INTO g;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_goal_status', jsonb_build_object('goal', g.id, 'status', v_text));
    RETURN control_private.hq_goals_row(g);

  -- The owner's order, top first; goals not named keep their order after them.
  WHEN 'goals.order' THEN
    PERFORM control_private.hq_goals_manager(p_actor);
    IF jsonb_typeof(a -> 'ids') IS DISTINCT FROM 'array' OR jsonb_array_length(a -> 'ids') > 200 THEN RAISE EXCEPTION 'invalid_ids' USING ERRCODE = '22023'; END IF;
    BEGIN
      SELECT array_agg(value::uuid ORDER BY ordinality) INTO v_ids FROM jsonb_array_elements_text(a -> 'ids') WITH ORDINALITY;
    EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'invalid_ids' USING ERRCODE = '22023';
    END;
    v_ids := coalesce(v_ids, '{}');
    IF EXISTS (SELECT 1 FROM unnest(v_ids) x WHERE NOT EXISTS (SELECT 1 FROM public.hq_dev_goals g2 WHERE g2.id = x)) THEN
      RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.hq_dev_goals x SET sort = r.n - 1
    FROM (SELECT id, row_number() OVER (ORDER BY coalesce(array_position(v_ids, id), 100000 + sort), created_at) AS n FROM public.hq_dev_goals) r
    WHERE x.id = r.id AND x.sort <> r.n - 1;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_goals_order', jsonb_build_object('ids', to_jsonb(v_ids)));
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'sort', x.sort) ORDER BY x.sort), '[]'::jsonb) FROM public.hq_dev_goals x);

  WHEN 'goal.delete' THEN
    PERFORM control_private.hq_goals_manager(p_actor);
    DELETE FROM public.hq_dev_goals WHERE id = control_private.hq_dev_uuid(a, 'id', true) RETURNING * INTO g;
    IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_goal_delete', jsonb_build_object('goal', g.id, 'title', g.title));
    RETURN jsonb_build_object('deleted', g.id);

  -- "Done when" checks: managers add, rename and remove them; anyone in the team ticks them.
  WHEN 'check.save' THEN
    PERFORM control_private.hq_goals_manager(p_actor);
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    v_text := control_private.hq_dev_text(a, 'title', 2, 300);
    IF v_id IS NULL THEN
      SELECT * INTO g FROM public.hq_dev_goals WHERE id = control_private.hq_dev_uuid(a, 'goalId', true);
      IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
      IF g.status IN ('done', 'dropped') THEN RAISE EXCEPTION 'goal_finished' USING ERRCODE = '22023'; END IF;
      IF (SELECT count(*) FROM public.hq_dev_goal_checks c2 WHERE c2.goal_id = g.id) >= 12 THEN RAISE EXCEPTION 'too_many_checks' USING ERRCODE = '22023'; END IF;
      INSERT INTO public.hq_dev_goal_checks(goal_id, title, sort)
      VALUES (g.id, v_text, coalesce((SELECT max(c2.sort) + 1 FROM public.hq_dev_goal_checks c2 WHERE c2.goal_id = g.id), 0)) RETURNING * INTO c;
    ELSE
      IF EXISTS (SELECT 1 FROM public.hq_dev_goal_checks c2 JOIN public.hq_dev_goals g2 ON g2.id = c2.goal_id
                 WHERE c2.id = v_id AND g2.status IN ('done', 'dropped')) THEN
        RAISE EXCEPTION 'goal_finished' USING ERRCODE = '22023';
      END IF;
      UPDATE public.hq_dev_goal_checks SET title = v_text WHERE id = v_id RETURNING * INTO c;
      IF NOT FOUND THEN RAISE EXCEPTION 'check_not_found' USING ERRCODE = 'P0002'; END IF;
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_goal_check_save', jsonb_build_object('goal', c.goal_id, 'check', c.id));
    RETURN jsonb_build_object('id', c.id, 'goalId', c.goal_id, 'title', c.title, 'done', c.done_at IS NOT NULL);

  WHEN 'check.tick' THEN
    SELECT * INTO c FROM public.hq_dev_goal_checks WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'check_not_found' USING ERRCODE = 'P0002'; END IF;
    IF EXISTS (SELECT 1 FROM public.hq_dev_goals g2 WHERE g2.id = c.goal_id AND g2.status IN ('done', 'dropped')) THEN
      RAISE EXCEPTION 'goal_finished' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(a -> 'done') <> 'boolean' THEN RAISE EXCEPTION 'invalid_done' USING ERRCODE = '22023'; END IF;
    IF (a ->> 'done')::boolean <> (c.done_at IS NOT NULL) THEN
      UPDATE public.hq_dev_goal_checks SET done_at = CASE WHEN (a ->> 'done')::boolean THEN now() END,
        done_by = CASE WHEN (a ->> 'done')::boolean THEN p_actor END
      WHERE id = c.id RETURNING * INTO c;
      PERFORM control_private.hq_goals_event(c.goal_id, p_actor, p_via,
        CASE WHEN c.done_at IS NOT NULL THEN 'check_done: ' ELSE 'check_undone: ' END || c.title, NULL, NULL);
      PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_goal_check_tick', jsonb_build_object('goal', c.goal_id, 'check', c.id, 'done', c.done_at IS NOT NULL));
    END IF;
    RETURN jsonb_build_object('id', c.id, 'goalId', c.goal_id, 'title', c.title, 'done', c.done_at IS NOT NULL);

  WHEN 'check.delete' THEN
    PERFORM control_private.hq_goals_manager(p_actor);
    IF EXISTS (SELECT 1 FROM public.hq_dev_goal_checks c2 JOIN public.hq_dev_goals g2 ON g2.id = c2.goal_id
               WHERE c2.id = control_private.hq_dev_uuid(a, 'id', true) AND g2.status IN ('done', 'dropped')) THEN
      RAISE EXCEPTION 'goal_finished' USING ERRCODE = '22023';
    END IF;
    DELETE FROM public.hq_dev_goal_checks WHERE id = control_private.hq_dev_uuid(a, 'id', true) RETURNING * INTO c;
    IF NOT FOUND THEN RAISE EXCEPTION 'check_not_found' USING ERRCODE = 'P0002'; END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_goal_check_delete', jsonb_build_object('goal', c.goal_id, 'title', c.title));
    RETURN jsonb_build_object('deleted', c.id);

  -- Links: anyone in the team links a ticket, a process or an https address to a goal.
  WHEN 'goal.link' THEN
    SELECT * INTO g FROM public.hq_dev_goals WHERE id = control_private.hq_dev_uuid(a, 'goalId', true);
    IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
    IF g.status IN ('done', 'dropped') THEN RAISE EXCEPTION 'goal_finished' USING ERRCODE = '22023'; END IF;
    v_text := control_private.hq_dev_text(a, 'kind', 1, 20);
    IF (SELECT count(*) FROM public.hq_dev_goal_links l WHERE l.goal_id = g.id) >= 100 THEN RAISE EXCEPTION 'too_many_links' USING ERRCODE = '22023'; END IF;
    IF v_text = 'ticket' THEN
      v_id := control_private.hq_dev_uuid(a, 'id', false);
      IF v_id IS NULL AND jsonb_typeof(a -> 'number') = 'number' THEN
        SELECT t.id INTO v_id FROM public.hq_dev_tickets t WHERE t.number = (a ->> 'number')::numeric;
      END IF;
      IF v_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.hq_dev_tickets t WHERE t.id = v_id) THEN RAISE EXCEPTION 'ticket_not_found' USING ERRCODE = 'P0002'; END IF;
      INSERT INTO public.hq_dev_goal_links(goal_id, kind, ticket_id, created_by) VALUES (g.id, 'ticket', v_id, p_actor) ON CONFLICT DO NOTHING;
    ELSIF v_text = 'process' THEN
      v_id := control_private.hq_dev_uuid(a, 'id', true);
      IF NOT EXISTS (SELECT 1 FROM public.hq_dev_processes p WHERE p.id = v_id) THEN RAISE EXCEPTION 'process_not_found' USING ERRCODE = 'P0002'; END IF;
      INSERT INTO public.hq_dev_goal_links(goal_id, kind, process_id, created_by) VALUES (g.id, 'process', v_id, p_actor) ON CONFLICT DO NOTHING;
    ELSIF v_text = 'url' THEN
      v_old := control_private.hq_dev_text(a, 'url', 9, 500);
      IF v_old !~ '^https://[^\s]+$' THEN RAISE EXCEPTION 'invalid_url' USING ERRCODE = '22023'; END IF;
      INSERT INTO public.hq_dev_goal_links(goal_id, kind, url, label, created_by)
      VALUES (g.id, 'url', v_old, coalesce(control_private.hq_dev_text(a, 'label', 0, 200), ''), p_actor) ON CONFLICT DO NOTHING;
    ELSE
      RAISE EXCEPTION 'invalid_kind' USING ERRCODE = '22023';
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_goal_link', jsonb_build_object('goal', g.id, 'kind', v_text));
    RETURN control_private.hq_goals_row(g);

  WHEN 'goal.unlink' THEN
    SELECT l.goal_id INTO v_id FROM public.hq_dev_goal_links l WHERE l.id = control_private.hq_dev_uuid(a, 'id', true);
    IF NOT FOUND THEN RAISE EXCEPTION 'link_not_found' USING ERRCODE = 'P0002'; END IF;
    IF EXISTS (SELECT 1 FROM public.hq_dev_goals g2 WHERE g2.id = v_id AND g2.status IN ('done', 'dropped')) THEN
      RAISE EXCEPTION 'goal_finished' USING ERRCODE = '22023';
    END IF;
    DELETE FROM public.hq_dev_goal_links WHERE id = control_private.hq_dev_uuid(a, 'id', true);
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_goal_unlink', jsonb_build_object('goal', v_id));
    RETURN jsonb_build_object('unlinked', true, 'goalId', v_id);

  -- A daily update, on a goal or (goalId absent) outside the goals. A status in the update moves the goal like goal.status.
  WHEN 'update.post' THEN
    v_id := control_private.hq_dev_uuid(a, 'goalId', false);
    IF v_id IS NOT NULL THEN
      SELECT * INTO g FROM public.hq_dev_goals WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
      IF g.status IN ('done', 'dropped') THEN RAISE EXCEPTION 'goal_finished' USING ERRCODE = '22023'; END IF;
    END IF;
    IF (SELECT count(*) FROM public.hq_dev_goal_updates u2 WHERE u2.author = p_actor AND u2.day = v_today AND u2.kind = 'update') >= 50 THEN
      RAISE EXCEPTION 'too_many_updates' USING ERRCODE = '22023';
    END IF;
    v_text := control_private.hq_dev_text(a, 'status', 0, 20);
    IF v_text = '' THEN v_text := NULL; END IF;
    IF v_text IS NOT NULL AND (v_id IS NULL OR v_text NOT IN ('on_track', 'at_risk', 'stuck', 'paused', 'ready_to_check')) THEN
      RAISE EXCEPTION 'invalid_status' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.hq_dev_goal_updates(goal_id, kind, author, via, happened, blocked, next_step, status_from, status_to, links)
    VALUES (v_id, 'update', p_actor, p_via, control_private.hq_dev_text(a, 'happened', 3, 4000),
      coalesce(control_private.hq_dev_text(a, 'blocked', 0, 2000), ''),
      coalesce(control_private.hq_dev_text(a, 'next', CASE WHEN v_id IS NULL THEN 0 ELSE 3 END, 2000), ''),
      CASE WHEN v_text IS DISTINCT FROM g.status AND v_text IS NOT NULL THEN g.status END,
      CASE WHEN v_text IS DISTINCT FROM g.status THEN v_text END,
      control_private.hq_goals_links(a))
    RETURNING * INTO u;
    IF v_text IS NOT NULL AND v_text IS DISTINCT FROM g.status THEN
      UPDATE public.hq_dev_goals SET status = v_text, updated_at = now(), version = version + 1 WHERE id = g.id;
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_goal_update', jsonb_build_object('goal', v_id, 'update', u.id));
    RETURN control_private.hq_goals_update_json(u, p_actor);

  -- Its writer corrects an update the same day; after that the log stays as it was written.
  WHEN 'update.edit' THEN
    SELECT * INTO u FROM public.hq_dev_goal_updates WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
    IF NOT FOUND OR u.kind <> 'update' THEN RAISE EXCEPTION 'update_not_found' USING ERRCODE = 'P0002'; END IF;
    IF u.author IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'not_your_update' USING ERRCODE = '42501'; END IF;
    IF u.day <> v_today THEN RAISE EXCEPTION 'update_closed' USING ERRCODE = '22023'; END IF;
    UPDATE public.hq_dev_goal_updates SET
      happened = CASE WHEN a ? 'happened' THEN control_private.hq_dev_text(a, 'happened', 3, 4000) ELSE happened END,
      blocked = CASE WHEN a ? 'blocked' THEN coalesce(control_private.hq_dev_text(a, 'blocked', 0, 2000), '') ELSE blocked END,
      next_step = CASE WHEN a ? 'next' THEN coalesce(control_private.hq_dev_text(a, 'next', CASE WHEN u.goal_id IS NULL THEN 0 ELSE 3 END, 2000), '') ELSE next_step END,
      links = CASE WHEN a ? 'links' THEN control_private.hq_goals_links(a) ELSE links END,
      edited_at = now()
    WHERE id = u.id RETURNING * INTO u;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_goal_update_edit', jsonb_build_object('goal', u.goal_id, 'update', u.id));
    RETURN control_private.hq_goals_update_json(u, p_actor);

  -- What each person wrote in the last 7 days (or since a day), newest first, with work outside the goals.
  WHEN 'goals.week' THEN
    v_since := coalesce(control_private.hq_goals_date(a, 'since'), v_today - 6);
    IF v_since < v_today - 62 THEN RAISE EXCEPTION 'invalid_since' USING ERRCODE = '22023'; END IF;
    RETURN jsonb_build_object('since', v_since, 'today', v_today,
      -- Everyone on the team, including whoever wrote nothing (that is the drift worth seeing), then anyone else who wrote.
      'workingDays', (SELECT count(*) FROM generate_series(v_since, v_today, interval '1 day') d WHERE extract(isodow FROM d::date) NOT IN (5, 6)),
      'people', (SELECT coalesce(jsonb_agg(p ORDER BY (p ->> 'days')::int = 0, p ->> 'email'), '[]'::jsonb) FROM (
        SELECT jsonb_build_object('userId', w.user_id, 'email', control_private.hq_goals_email(w.user_id),
          'onGoals', (SELECT count(*) FROM public.hq_dev_goal_updates u2 WHERE u2.kind = 'update' AND u2.author = w.user_id AND u2.day >= v_since AND u2.goal_id IS NOT NULL),
          'outside', (SELECT count(*) FROM public.hq_dev_goal_updates u2 WHERE u2.kind = 'update' AND u2.author = w.user_id AND u2.day >= v_since AND u2.goal_id IS NULL),
          'days', (SELECT count(DISTINCT u2.day) FROM public.hq_dev_goal_updates u2 WHERE u2.kind = 'update' AND u2.author = w.user_id AND u2.day >= v_since),
          'goals', (SELECT count(*) FROM public.hq_dev_goals x WHERE x.status IN ('on_track', 'at_risk', 'stuck', 'ready_to_check')
            AND (x.owner_id = w.user_id OR EXISTS (SELECT 1 FROM public.hq_dev_goal_people gp WHERE gp.goal_id = x.id AND gp.user_id = w.user_id))),
          'updates', (SELECT coalesce(jsonb_agg(control_private.hq_goals_update_json(u2, p_actor) ORDER BY u2.day DESC, u2.created_at DESC), '[]'::jsonb)
            FROM public.hq_dev_goal_updates u2 WHERE u2.kind = 'update' AND u2.author = w.user_id AND u2.day >= v_since)) AS p
        FROM (SELECT o.user_id FROM public.fleet_operators o WHERE o.active AND control_private.hq_goals_can(o.user_id, 'hq.dev.use')
                AND o.email NOT LIKE '%@example.invalid'
                AND NOT EXISTS (SELECT 1 FROM auth.users au WHERE au.id = o.user_id AND au.banned_until > now())
              UNION SELECT u3.author FROM public.hq_dev_goal_updates u3 WHERE u3.kind = 'update' AND u3.day >= v_since) w) s));

  -- New asks: anyone in the team adds one; the managers decide.
  WHEN 'asks.list' THEN
    v_text := coalesce(control_private.hq_dev_text(a, 'filter', 0, 20), 'open');
    IF v_text NOT IN ('open', 'decided', 'all') THEN RAISE EXCEPTION 'invalid_filter' USING ERRCODE = '22023'; END IF;
    RETURN (SELECT coalesce(jsonb_agg(control_private.hq_goals_ask_json(k2) ORDER BY (k2.decision IS NULL) DESC, k2.created_at DESC), '[]'::jsonb)
      FROM public.hq_dev_asks k2 WHERE k2.id IN (SELECT x.id FROM public.hq_dev_asks x WHERE v_text = 'all'
        OR (v_text = 'open' AND (x.decision IS NULL OR x.decision = 'later'))
        OR (v_text = 'decided' AND x.decision IS NOT NULL) ORDER BY x.created_at DESC LIMIT 300));

  WHEN 'ask.save' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    v_text := coalesce(control_private.hq_dev_text(a, 'whereFrom', 0, 20), 'other');
    IF v_text NOT IN ('whatsapp', 'meeting', 'call', 'other') THEN RAISE EXCEPTION 'invalid_whereFrom' USING ERRCODE = '22023'; END IF;
    IF v_id IS NULL THEN
      IF (SELECT count(*) FROM public.hq_dev_asks x WHERE x.created_by = p_actor AND x.created_at > now() - interval '1 day') >= 100 THEN
        RAISE EXCEPTION 'too_many_asks' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.hq_dev_asks(title, asked_by, where_from, note, created_by, via)
      VALUES (control_private.hq_dev_text(a, 'title', 3, 300), coalesce(control_private.hq_dev_text(a, 'askedBy', 0, 120), ''), v_text,
        coalesce(control_private.hq_dev_text(a, 'note', 0, 2000), ''), p_actor, p_via) RETURNING * INTO k;
    ELSE
      SELECT * INTO k FROM public.hq_dev_asks WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'ask_not_found' USING ERRCODE = 'P0002'; END IF;
      IF k.created_by IS DISTINCT FROM p_actor AND NOT v_manager THEN RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501', DETAIL = 'hq.goals.manage'; END IF;
      IF k.decision IS NOT NULL AND k.decision <> 'later' THEN RAISE EXCEPTION 'ask_decided' USING ERRCODE = '22023'; END IF;
      UPDATE public.hq_dev_asks SET title = CASE WHEN a ? 'title' THEN control_private.hq_dev_text(a, 'title', 3, 300) ELSE title END,
        asked_by = CASE WHEN a ? 'askedBy' THEN coalesce(control_private.hq_dev_text(a, 'askedBy', 0, 120), '') ELSE asked_by END,
        where_from = CASE WHEN a ? 'whereFrom' THEN v_text ELSE where_from END,
        note = CASE WHEN a ? 'note' THEN coalesce(control_private.hq_dev_text(a, 'note', 0, 2000), '') ELSE note END
      WHERE id = k.id RETURNING * INTO k;
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_ask_save', jsonb_build_object('ask', k.id));
    RETURN control_private.hq_goals_ask_json(k);

  -- The decision: new_goal (endGoal required; becomes a goal), added (goalId; asCheck adds it to "done when"),
  -- later, or no. A "later" ask can be decided again.
  WHEN 'ask.decide' THEN
    PERFORM control_private.hq_goals_manager(p_actor);
    SELECT * INTO k FROM public.hq_dev_asks WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ask_not_found' USING ERRCODE = 'P0002'; END IF;
    -- "Later" and "no" can be decided again; an ask that became or joined a goal stays with it.
    IF k.decision IN ('new_goal', 'added') THEN RAISE EXCEPTION 'ask_decided' USING ERRCODE = '22023'; END IF;
    v_text := control_private.hq_dev_text(a, 'decision', 1, 20);
    v_old := coalesce(control_private.hq_dev_text(a, 'note', 0, 2000), '');
    -- Undo of "later" or "no": the ask waits for a decision again.
    IF v_text = 'reopen' THEN
      IF k.decision IS NULL THEN RETURN control_private.hq_goals_ask_json(k); END IF;
      UPDATE public.hq_dev_asks SET decision = NULL, goal_id = NULL, decision_note = '', decided_by = NULL, decided_at = NULL
      WHERE id = k.id RETURNING * INTO k;
      PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_ask_decide', jsonb_build_object('ask', k.id, 'decision', 'reopen'));
      RETURN control_private.hq_goals_ask_json(k);
    END IF;
    IF v_text = 'new_goal' THEN
      g := NULL;
      PERFORM control_private.hq_goals_operator(control_private.hq_dev_uuid(a, 'ownerId', true));
      IF control_private.hq_goals_date(a, 'targetOn') < v_today THEN RAISE EXCEPTION 'invalid_targetOn' USING ERRCODE = '22023'; END IF;
      INSERT INTO public.hq_dev_goals(title, end_goal, owner_id, target_on, sort, created_by)
      VALUES (CASE WHEN a ? 'title' THEN control_private.hq_dev_text(a, 'title', 2, 200) ELSE left(k.title, 200) END, control_private.hq_dev_text(a, 'endGoal', 10, 4000),
        control_private.hq_dev_uuid(a, 'ownerId', true), control_private.hq_goals_date(a, 'targetOn'),
        coalesce((SELECT max(x.sort) + 1 FROM public.hq_dev_goals x), 0), p_actor) RETURNING * INTO g;
      PERFORM control_private.hq_goals_operator(g.owner_id);
      v_n := 0;
      FOREACH v_old IN ARRAY coalesce(control_private.hq_dev_list(a, 'checks', 12, 300), '{}') LOOP
        IF char_length(v_old) < 2 THEN RAISE EXCEPTION 'invalid_checks' USING ERRCODE = '22023'; END IF;
        INSERT INTO public.hq_dev_goal_checks(goal_id, title, sort) VALUES (g.id, v_old, v_n);
        v_n := v_n + 1;
      END LOOP;
      v_old := coalesce(control_private.hq_dev_text(a, 'note', 0, 2000), '');
      PERFORM control_private.hq_goals_event(g.id, p_actor, p_via, 'from_ask: ' || k.title, NULL, 'on_track');
    ELSIF v_text = 'added' THEN
      SELECT * INTO g FROM public.hq_dev_goals WHERE id = control_private.hq_dev_uuid(a, 'goalId', true);
      IF NOT FOUND THEN RAISE EXCEPTION 'goal_not_found' USING ERRCODE = 'P0002'; END IF;
      IF g.status IN ('done', 'dropped') THEN RAISE EXCEPTION 'goal_finished' USING ERRCODE = '22023'; END IF;
      IF jsonb_typeof(a -> 'asCheck') = 'boolean' AND (a ->> 'asCheck')::boolean THEN
        IF (SELECT count(*) FROM public.hq_dev_goal_checks c2 WHERE c2.goal_id = g.id) >= 12 THEN RAISE EXCEPTION 'too_many_checks' USING ERRCODE = '22023'; END IF;
        INSERT INTO public.hq_dev_goal_checks(goal_id, title, sort)
        VALUES (g.id, k.title, coalesce((SELECT max(c2.sort) + 1 FROM public.hq_dev_goal_checks c2 WHERE c2.goal_id = g.id), 0));
      END IF;
      -- As a development ticket in a workspace (the goal's own unless one is named), linked to the goal.
      IF jsonb_typeof(a -> 'asTicket') = 'boolean' AND (a ->> 'asTicket')::boolean THEN
        v_text := coalesce(nullif(control_private.hq_dev_text(a, 'workspace', 0, 40), ''), g.workspace);
        IF v_text IS NULL THEN RAISE EXCEPTION 'invalid_workspace' USING ERRCODE = '22023'; END IF;
        e := control_private.hq_dev_run(p_actor, p_via, 'ticket.save', jsonb_build_object('workspace', v_text,
          'title', left(CASE WHEN char_length(k.title) < 3 THEN k.title || '...' ELSE k.title END, 200),
          'problem', k.title || CASE WHEN k.note <> '' THEN E'\n\n' || k.note ELSE '' END
            || E'\n\n' || 'من «الطلبات الجديدة» / From New asks' || CASE WHEN k.asked_by <> '' THEN ': ' || k.asked_by ELSE '' END));
        INSERT INTO public.hq_dev_goal_links(goal_id, kind, ticket_id, created_by) VALUES (g.id, 'ticket', (e ->> 'id')::uuid, p_actor) ON CONFLICT DO NOTHING;
        v_text := 'added';
      END IF;
      PERFORM control_private.hq_goals_event(g.id, p_actor, p_via, 'from_ask: ' || k.title, NULL, NULL);
    ELSIF v_text IN ('later', 'no') THEN
      g := NULL;
    ELSE
      RAISE EXCEPTION 'invalid_decision' USING ERRCODE = '22023';
    END IF;
    UPDATE public.hq_dev_asks SET decision = v_text, goal_id = g.id, decision_note = v_old, decided_by = p_actor, decided_at = now()
    WHERE id = k.id RETURNING * INTO k;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_ask_decide', jsonb_build_object('ask', k.id, 'decision', v_text, 'goal', g.id));
    RETURN control_private.hq_goals_ask_json(k);

  WHEN 'ask.delete' THEN
    SELECT * INTO k FROM public.hq_dev_asks WHERE id = control_private.hq_dev_uuid(a, 'id', true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ask_not_found' USING ERRCODE = 'P0002'; END IF;
    IF NOT v_manager AND (k.created_by IS DISTINCT FROM p_actor OR k.decision IS NOT NULL) THEN
      RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501', DETAIL = 'hq.goals.manage';
    END IF;
    DELETE FROM public.hq_dev_asks WHERE id = k.id;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_ask_delete', jsonb_build_object('ask', k.id, 'title', k.title));
    RETURN jsonb_build_object('deleted', k.id);

  -- The team: operators who use the development space (for the responsible person and helpers).
  WHEN 'goals.people' THEN
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('userId', o.user_id, 'email', o.email) ORDER BY o.email), '[]'::jsonb)
      FROM public.fleet_operators o WHERE o.active AND control_private.hq_goals_can(o.user_id, 'hq.dev.use')
        AND o.email NOT LIKE '%@example.invalid'
        AND NOT EXISTS (SELECT 1 FROM auth.users au WHERE au.id = o.user_id AND au.banned_until > now()));

  ELSE
    RAISE EXCEPTION 'unknown_operation' USING ERRCODE = '22023', DETAIL = p_op;
  END CASE;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Entry points

-- HQ screens: the signed-in operator holding hq.dev.use (and the second factor when HQ requires it).
CREATE FUNCTION public.hq_dev_goals(p_op text, p_args jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.dev.use');
  RETURN control_private.hq_goals_run(auth.uid(), 'app', p_op, p_args);
END $$;

-- Claude's connector: the hq-dev Edge Function (service role) with the operator's personal token.
CREATE FUNCTION public.hq_dev_goals_connector(p_token text, p_op text, p_args jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE tok public.hq_dev_tokens;
BEGIN
  IF p_token IS NULL OR p_token !~ '^hqd_[0-9a-f]{64}$' THEN RAISE EXCEPTION 'invalid_token' USING ERRCODE = '28000'; END IF;
  SELECT * INTO tok FROM public.hq_dev_tokens WHERE token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  IF NOT FOUND OR tok.revoked_at IS NOT NULL OR tok.expires_at <= now() OR NOT control_private.hq_goals_can(tok.user_id, 'hq.dev.use') THEN
    RAISE EXCEPTION 'invalid_token' USING ERRCODE = '28000';
  END IF;
  RETURN control_private.hq_goals_run(tok.user_id, 'connector', p_op, p_args);
END $$;

REVOKE ALL ON FUNCTION control_private.hq_goals_can(uuid, text), control_private.hq_goals_manager(uuid),
  control_private.hq_goals_working_days(date, date), control_private.hq_goals_email(uuid),
  control_private.hq_goals_event(uuid, uuid, text, text, text, text), control_private.hq_goals_row(public.hq_dev_goals),
  control_private.hq_goals_update_json(public.hq_dev_goal_updates, uuid), control_private.hq_goals_ask_json(public.hq_dev_asks),
  control_private.hq_goals_links(jsonb), control_private.hq_goals_date(jsonb, text), control_private.hq_goals_operator(uuid),
  control_private.hq_goals_run(uuid, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hq_dev_goals(text, jsonb), public.hq_dev_goals_connector(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hq_dev_goals(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hq_dev_goals_connector(text, text, jsonb) TO service_role;

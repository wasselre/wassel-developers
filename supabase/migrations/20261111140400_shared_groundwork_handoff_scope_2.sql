-- Shared groundwork: who sees and acts on a handoff, fast and by side (review round 9: R11-B-1, R11-B-2, R11-U-4;
-- docs/shared-groundwork.md). The rule of D-6 (owner, 2026-11-10) is unchanged: seeing a handoff follows the scope at
-- which a role holds the type's sending, receiving or evidence key.
--
-- * Speed: the list works out the caller's scope on each type's keys, and their team, once per call, and then tests
--   each row with plain lookups. Before, every row ran the permission functions up to nine times (about 10-20 ms a
--   row), so a list timed out at about 500-1000 handoffs. One handoff's check runs each key's scope once (it ran up
--   to three times).
-- * Acting follows the acting side's own key: taking on, answering and refusing the receiving key; withdrawing the
--   sending key; recording evidence the evidence key. A person who sees a handoff through another key is refused
--   (permission_required), and the screens' can.answer and can.record_evidence follow the same rule.
-- * A key without scopes (app_permission_catalog.scoped = false) counts as 'all' wherever a role holds it, whatever
--   scope its role row stores.
--
-- Adds four functions; replaces seven. No table, data or read rule changes.

SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- The caller's reach on one key: 'none', 'own', 'team' or 'all'; a key without scopes held at all counts as 'all'.
CREATE FUNCTION app_private.handoff_key_scope(p_kind text, p_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN x.s = 'none' THEN 'none'
              WHEN coalesce((SELECT c.scoped FROM public.app_permission_catalog c WHERE c.key = p_key), false) THEN x.s
              ELSE 'all' END
  FROM (SELECT app_private.can(p_kind, p_key) AS s) x $$;

-- Whether one handoff is within a reach already worked out: 'all'; or sent or worked on (any event recorded) by the
-- caller ('own', 'team'); or by someone in p_team, the caller's team in that key's workspace ('team').
CREATE FUNCTION app_private.handoff_reached(h public.app_handoffs, p_scope text, p_me uuid, p_team uuid[])
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(p_scope = 'all' OR (p_scope IN ('own', 'team') AND p_me IS NOT NULL AND (
       h.opened_by = p_me OR (p_scope = 'team' AND h.opened_by = ANY (coalesce(p_team, '{}')))
       OR EXISTS (SELECT 1 FROM public.app_handoff_events e WHERE e.handoff_id = h.id
                   AND (e.actor = p_me OR (p_scope = 'team' AND e.actor = ANY (coalesce(p_team, '{}'))))))), false) $$;

-- The caller's team members in a workspace kind, as an array.
CREATE FUNCTION app_private.handoff_team(p_kind text) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(array_agg(u), '{}') FROM app_private.team_user_ids(app_private.workspace_of_kind(p_kind)) u $$;

-- Whether one side's key ('from' sending, 'to' receiving, 'manual' evidence) reaches this handoff for the caller.
CREATE FUNCTION app_private.handoff_side_reaches(h public.app_handoffs, p_side text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT auth.uid() IS NULL OR app_private.is_system_owner() OR coalesce((
    SELECT app_private.handoff_reached(h, s.scope, app_private.app_user_id(),
             CASE WHEN s.scope = 'team' THEN app_private.handoff_team(k.kind) END)
      FROM public.app_handoff_types t
      CROSS JOIN LATERAL (SELECT CASE p_side WHEN 'to' THEN t.to_kind ELSE t.from_kind END AS kind,
                                 CASE p_side WHEN 'from' THEN t.from_key WHEN 'to' THEN t.to_key WHEN 'manual' THEN t.manual_key END AS key) k
      CROSS JOIN LATERAL (SELECT app_private.handoff_key_scope(k.kind, k.key) AS scope) s
     WHERE t.key = h.type AND k.key IS NOT NULL), false) $$;

-- Seeing a handoff: any of the type's three keys reaches it (D-6). Same answer as before, a third of the work.
CREATE OR REPLACE FUNCTION app_private.handoff_row_visible(h public.app_handoffs) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT auth.uid() IS NULL OR app_private.is_system_owner()
      OR app_private.handoff_side_reaches(h, 'from') OR app_private.handoff_side_reaches(h, 'to')
      OR app_private.handoff_side_reaches(h, 'manual') $$;

-- A handoff for screens, without what the reader may do with it.
CREATE FUNCTION app_private.handoff_json_base(h public.app_handoffs) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', h.id, 'type', h.type, 'label_ar', t.label_ar, 'label_en', t.label_en,
    'from_kind', t.from_kind, 'to_kind', t.to_kind, 'source_table', h.source_table, 'source_id', h.source_id,
    'source_version', h.source_version, 'payload', h.payload, 'status', h.status, 'outcome', h.outcome, 'answer', h.answer,
    'target_table', h.target_table, 'target_id', h.target_id, 'answered_mode', h.answered_mode,
    'evidence', CASE WHEN h.evidence_by IS NULL THEN NULL ELSE jsonb_build_object('by', app_private.person_json(h.evidence_by),
      'date', h.evidence_date, 'note', h.evidence_note, 'file_id', h.evidence_file_id) END,
    'refusal_code', h.refusal_code, 'reason', h.reason,
    'opened_by', app_private.person_json(h.opened_by), 'opened_at', h.opened_at,
    'closed_by', app_private.person_json(h.closed_by), 'closed_at', h.closed_at, 'version', h.version)
  FROM public.app_handoff_types t WHERE t.key = h.type $$;

-- What the reader may do follows the acting side's key (R11-B-2): evidence the evidence key, answering the receiving key.
CREATE OR REPLACE FUNCTION app_private.handoff_json(h public.app_handoffs) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.handoff_json_base(h) || jsonb_build_object('receiver_on', x.live,
    'can', jsonb_build_object(
      'record_evidence', h.status IN ('open', 'accepted') AND NOT x.live AND app_private.handoff_side_reaches(h, 'manual')
        AND h.opened_by IS DISTINCT FROM app_private.app_user_id(),
      'answer', (h.status IN ('open', 'accepted') OR (h.status = 'answered' AND h.answered_mode = 'workspace'))
        AND x.live AND app_private.handoff_side_reaches(h, 'to')
        AND (app_private.is_system_owner() OR h.opened_by IS DISTINCT FROM app_private.app_user_id())))
  FROM (SELECT app_private.handoff_receiver_live(h.type) AS live) x $$;

-- The list: each type's scopes and the caller's teams once per call, then plain lookups per row (R11-B-1).
CREATE OR REPLACE FUNCTION public.app_handoffs_list(p_kind text DEFAULT NULL, p_direction text DEFAULT NULL, p_status text[] DEFAULT NULL,
  p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); is_owner boolean := app_private.is_system_owner();
BEGIN
  IF p_direction IS NOT NULL AND p_direction NOT IN ('in', 'out') THEN RAISE EXCEPTION 'invalid_direction: %', p_direction USING ERRCODE = 'WS422'; END IF;
  RETURN coalesce((
    WITH tr AS (
      SELECT t.key AS type, app_private.handoff_receiver_live(t.key) AS live,
             app_private.handoff_key_scope(t.from_kind, t.from_key) AS s_from,
             app_private.handoff_key_scope(t.to_kind, t.to_key) AS s_to,
             app_private.handoff_key_scope(t.from_kind, t.manual_key) AS s_manual, t.from_kind, t.to_kind
        FROM public.app_handoff_types t
       WHERE p_kind IS NULL OR (coalesce(p_direction, 'in') = 'in' AND t.to_kind = p_kind)
          OR (coalesce(p_direction, 'out') = 'out' AND t.from_kind = p_kind)),
    tk AS (
      SELECT tr.*, CASE WHEN 'team' IN (tr.s_from, tr.s_manual) THEN app_private.handoff_team(tr.from_kind) END AS team_from,
             CASE WHEN tr.s_to = 'team' THEN app_private.handoff_team(tr.to_kind) END AS team_to
        FROM tr WHERE is_owner OR tr.s_from <> 'none' OR tr.s_to <> 'none' OR tr.s_manual <> 'none'),
    picked AS (
      SELECT h, tk.live, is_owner OR app_private.handoff_reached(h, tk.s_to, me, tk.team_to) AS r_to,
             is_owner OR app_private.handoff_reached(h, tk.s_manual, me, tk.team_from) AS r_manual
        FROM public.app_handoffs h JOIN tk ON tk.type = h.type
       WHERE (p_status IS NULL OR h.status = ANY (p_status))
         AND (is_owner OR app_private.handoff_reached(h, tk.s_from, me, tk.team_from)
              OR app_private.handoff_reached(h, tk.s_to, me, tk.team_to)
              OR app_private.handoff_reached(h, tk.s_manual, me, tk.team_from))
       ORDER BY (h).opened_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500))
    SELECT jsonb_agg(app_private.handoff_json_base(p.h) || jsonb_build_object('receiver_on', p.live,
             'can', jsonb_build_object(
               'record_evidence', (p.h).status IN ('open', 'accepted') AND NOT p.live AND p.r_manual
                 AND (p.h).opened_by IS DISTINCT FROM me,
               'answer', ((p.h).status IN ('open', 'accepted') OR ((p.h).status = 'answered' AND (p.h).answered_mode = 'workspace'))
                 AND p.live AND p.r_to AND (is_owner OR (p.h).opened_by IS DISTINCT FROM me)))
           ORDER BY (p.h).opened_at DESC)
      FROM picked p), '[]'::jsonb);
END $$;

-- Taking on, answering and refusing: the receiving key must reach this handoff (R11-B-2).
CREATE OR REPLACE FUNCTION app_private.handoff_receiver_may_act(h public.app_handoffs) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); t public.app_handoff_types;
BEGIN
  SELECT * INTO t FROM public.app_handoff_types WHERE key = h.type;
  IF NOT app_private.handoff_receiver_live(h.type) THEN
    RAISE EXCEPTION 'receiver_off: % is switched off or not set up yet; record dated evidence instead', t.to_kind USING ERRCODE = 'WS409';
  END IF;
  IF NOT app_private.handoff_side(h.type, 'to') THEN RAISE EXCEPTION 'permission_required: %', t.to_key USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.handoff_row_visible(h) THEN RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404'; END IF;
  -- Seen through another key is not enough: picking up a new one takes the receiving key at 'all'.
  IF NOT app_private.handoff_side_reaches(h, 'to') THEN RAISE EXCEPTION 'permission_required: %', t.to_key USING ERRCODE = 'WS403'; END IF;
  IF me IS NOT NULL AND me = h.opened_by AND NOT app_private.is_system_owner() THEN
    RAISE EXCEPTION 'own_handoff: someone other than its sender answers it' USING ERRCODE = 'WS403';
  END IF;
END $$;

-- Withdrawing: the sending key must reach this handoff (R11-B-2).
CREATE OR REPLACE FUNCTION app_private.handoff_withdraw(p_id uuid, p_reason text) RETURNS public.app_handoffs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs := app_private.handoff_lock(p_id); was text := h.status; me uuid := app_private.app_user_id();
  k text := (SELECT from_key FROM public.app_handoff_types WHERE key = h.type);
BEGIN
  IF NOT app_private.handoff_side(h.type, 'from') THEN RAISE EXCEPTION 'permission_required: %', k USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.handoff_row_visible(h) THEN RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404'; END IF;
  IF NOT app_private.handoff_side_reaches(h, 'from') THEN RAISE EXCEPTION 'permission_required: %', k USING ERRCODE = 'WS403'; END IF;
  IF nullif(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'reason_required: Say why it is withdrawn' USING ERRCODE = 'WS422'; END IF;
  IF h.status = 'withdrawn' THEN RETURN h; END IF;
  IF h.status NOT IN ('open', 'accepted') THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_handoffs SET status = 'withdrawn', reason = btrim(p_reason), closed_by = me, closed_at = now(), updated_at = now(),
    version = version + 1 WHERE id = p_id RETURNING * INTO h;
  PERFORM app_private.handoff_event(h, 'withdrawn', was, jsonb_build_object('reason', p_reason));
  RETURN h;
END $$;

-- Recording evidence: the evidence key must reach this handoff (R11-B-2): at 'team' a teammate's, at 'all' any.
CREATE OR REPLACE FUNCTION public.app_handoff_record_evidence(p_id uuid, p_evidence_date date, p_note text, p_file_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); h public.app_handoffs; t public.app_handoff_types; was text; note text := nullif(btrim(p_note), '');
BEGIN
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_id FOR UPDATE;
  IF h.id IS NULL OR NOT app_private.handoff_row_visible(h) THEN RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO t FROM public.app_handoff_types WHERE key = h.type;
  IF NOT app_private.has(t.from_kind, t.manual_key) OR NOT app_private.handoff_side_reaches(h, 'manual') THEN
    RAISE EXCEPTION 'permission_required: %', t.manual_key USING ERRCODE = 'WS403';
  END IF;
  IF h.status = 'answered' AND h.answered_mode = 'manual' AND h.evidence_date = p_evidence_date AND h.evidence_note = note
     AND h.evidence_file_id IS NOT DISTINCT FROM p_file_id AND h.evidence_by = me THEN
    RETURN app_private.handoff_json(h) || jsonb_build_object('repeated', true);
  END IF;
  IF h.status NOT IN ('open', 'accepted') THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  IF app_private.handoff_receiver_live(h.type) THEN RAISE EXCEPTION 'receiver_on: % answers this in the app', t.to_kind USING ERRCODE = 'WS409'; END IF;
  -- A second person attests what happened outside the app (owner, 2026-11-10).
  IF h.opened_by = me THEN
    RAISE EXCEPTION 'evidence_by_sender: someone other than the person who sent it records the evidence' USING ERRCODE = 'WS403';
  END IF;
  -- Up to today, and no more than a year before the handoff (evidence can come before it; a mistyped year cannot).
  IF p_evidence_date IS NULL OR p_evidence_date > app_private.gw_today()
     OR p_evidence_date < ((h.opened_at AT TIME ZONE 'Asia/Riyadh')::date - 366) THEN
    RAISE EXCEPTION 'evidence_date_invalid: a date up to today and within a year before the handoff' USING ERRCODE = 'WS422';
  END IF;
  IF note IS NULL OR char_length(note) < 3 THEN RAISE EXCEPTION 'evidence_note_required: say what was seen' USING ERRCODE = 'WS422'; END IF;
  IF NOT app_private.file_attachable(p_file_id) THEN RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403'; END IF;
  was := h.status;
  UPDATE public.app_handoffs SET status = 'answered', answered_mode = 'manual', outcome = 'manual_evidence', evidence_by = me,
    evidence_date = p_evidence_date, evidence_note = note, evidence_file_id = p_file_id, closed_by = me, closed_at = now(),
    updated_at = now(), version = version + 1 WHERE id = p_id RETURNING * INTO h;
  PERFORM app_private.handoff_event(h, 'evidence_recorded', was, jsonb_build_object('date', p_evidence_date, 'file_id', p_file_id));
  RETURN app_private.handoff_json(h) || jsonb_build_object('repeated', false);
END $$;

REVOKE ALL ON FUNCTION app_private.handoff_key_scope(text, text), app_private.handoff_reached(public.app_handoffs, text, uuid, uuid[]),
  app_private.handoff_team(text), app_private.handoff_side_reaches(public.app_handoffs, text), app_private.handoff_row_visible(public.app_handoffs),
  app_private.handoff_json_base(public.app_handoffs), app_private.handoff_json(public.app_handoffs),
  app_private.handoff_receiver_may_act(public.app_handoffs), app_private.handoff_withdraw(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_handoffs_list(text, text, text[], integer), public.app_handoff_record_evidence(uuid, date, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_handoffs_list(text, text, text[], integer), public.app_handoff_record_evidence(uuid, date, text, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

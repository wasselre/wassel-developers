-- Shared groundwork: handoffs follow each role's scope, bank letters only, Legal's and HR's papers
-- stay theirs (owner decisions of 2026-11-10, D-6 and D-7; review round 8; docs/shared-groundwork.md).
--
-- * D-6: who sees a handoff follows the scope at which a role holds the type's sending, receiving or
--   evidence key. 'all' sees every handoff of the type; 'team' those its team sent or worked on;
--   'own' those the person sent or worked on (worked on = any event they recorded on it). Whoever
--   picks up new incoming handoffs therefore holds the key at 'all'. This applies to the list, the
--   detail, evidence, withdrawing, the receiving side's actions and the files a handoff names.
-- * D-7: a named paper (restricted) used as a bank verification's evidence opens to holders of
--   finance.payees.bank only when it is a bank letter.
-- * Legal's and HR's own papers never travel through another workspace's handoff or a bank
--   verification, whoever names them (review R8-B-2): Legal and HR list them in app_file_kept
--   (app_private.file_keep, from their own attach guards), and the groundwork's file rules skip them.
--
-- Adds one table and three functions; replaces six functions and one read rule.

SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- papers Legal and HR keep
CREATE TABLE public.app_file_kept (
  file_id uuid PRIMARY KEY,
  kept_by text NOT NULL CHECK (kept_by IN ('legal', 'hr')),
  noted_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_file_kept ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_file_kept FROM PUBLIC, anon, authenticated;

CREATE FUNCTION app_private.file_kept_by(p_file uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT k.kept_by FROM public.app_file_kept k WHERE k.file_id = p_file $$;

-- Legal's and HR's own checked functions and attach guards call this for each file they keep.
CREATE FUNCTION app_private.file_keep(p_file uuid, p_kind text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_file IS NULL THEN RETURN; END IF;
  IF p_kind NOT IN ('legal', 'hr') THEN RAISE EXCEPTION 'invalid_kind: only Legal and HR keep files' USING ERRCODE = 'WS422'; END IF;
  INSERT INTO public.app_file_kept(file_id, kept_by) VALUES (p_file, p_kind) ON CONFLICT (file_id) DO NOTHING;
END $$;

-- ---------------------------------------------------------------- who sees a handoff (D-6)
CREATE FUNCTION app_private.handoff_row_visible(h public.app_handoffs) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT auth.uid() IS NULL OR app_private.is_system_owner() OR EXISTS (
    SELECT 1 FROM public.app_handoff_types t
      CROSS JOIN LATERAL (VALUES (t.from_kind, t.from_key), (t.to_kind, t.to_key), (t.from_kind, t.manual_key)) s(kind, key)
     WHERE t.key = h.type
       AND (app_private.can(s.kind, s.key) = 'all'
            OR app_private.sees(s.kind, s.key, h.opened_by)
            OR EXISTS (SELECT 1 FROM public.app_handoff_events e WHERE e.handoff_id = h.id AND e.actor IS NOT NULL
                        AND app_private.sees(s.kind, s.key, e.actor)))) $$;

CREATE OR REPLACE FUNCTION public.app_handoffs_list(p_kind text DEFAULT NULL, p_direction text DEFAULT NULL, p_status text[] DEFAULT NULL,
  p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.gw_signed_in();
  IF p_direction IS NOT NULL AND p_direction NOT IN ('in', 'out') THEN RAISE EXCEPTION 'invalid_direction: %', p_direction USING ERRCODE = 'WS422'; END IF;
  RETURN coalesce((SELECT jsonb_agg(app_private.handoff_json(h) ORDER BY h.opened_at DESC) FROM (
    SELECT h.* FROM public.app_handoffs h JOIN public.app_handoff_types t ON t.key = h.type
     WHERE app_private.handoff_visible(h.type) AND app_private.handoff_row_visible(h)
       AND (p_kind IS NULL OR (coalesce(p_direction, 'in') = 'in' AND t.to_kind = p_kind) OR (coalesce(p_direction, 'out') = 'out' AND t.from_kind = p_kind))
       AND (p_status IS NULL OR h.status = ANY (p_status))
     ORDER BY h.opened_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) h), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.app_handoff_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs;
BEGIN
  PERFORM app_private.gw_signed_in();
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_id;
  -- Whoever may not see it learns nothing, not even that it exists.
  IF h.id IS NULL OR NOT app_private.handoff_row_visible(h) THEN RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404'; END IF;
  RETURN app_private.handoff_json(h) || jsonb_build_object('events', coalesce((SELECT jsonb_agg(jsonb_build_object('at', e.at,
      'action', e.action, 'from', e.from_status, 'to', e.to_status, 'details', e.details, 'by', app_private.person_json(e.actor))
      ORDER BY e.at, e.id) FROM public.app_handoff_events e WHERE e.handoff_id = h.id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION app_private.handoff_receiver_may_act(h public.app_handoffs) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); t public.app_handoff_types;
BEGIN
  SELECT * INTO t FROM public.app_handoff_types WHERE key = h.type;
  IF NOT app_private.handoff_receiver_live(h.type) THEN
    RAISE EXCEPTION 'receiver_off: % is switched off or not set up yet; record dated evidence instead', t.to_kind USING ERRCODE = 'WS409';
  END IF;
  IF NOT app_private.handoff_side(h.type, 'to') THEN RAISE EXCEPTION 'permission_required: %', t.to_key USING ERRCODE = 'WS403'; END IF;
  -- The receiving key's scope must reach this handoff (D-6): picking up a new one takes 'all'.
  IF NOT app_private.handoff_row_visible(h) THEN RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404'; END IF;
  IF me IS NOT NULL AND me = h.opened_by AND NOT app_private.is_system_owner() THEN
    RAISE EXCEPTION 'own_handoff: someone other than its sender answers it' USING ERRCODE = 'WS403';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION app_private.handoff_withdraw(p_id uuid, p_reason text) RETURNS public.app_handoffs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs := app_private.handoff_lock(p_id); was text := h.status; me uuid := app_private.app_user_id();
BEGIN
  IF NOT app_private.handoff_side(h.type, 'from') THEN
    RAISE EXCEPTION 'permission_required: %', (SELECT from_key FROM public.app_handoff_types WHERE key = h.type) USING ERRCODE = 'WS403';
  END IF;
  IF NOT app_private.handoff_row_visible(h) THEN RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404'; END IF;
  IF nullif(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'reason_required: Say why it is withdrawn' USING ERRCODE = 'WS422'; END IF;
  IF h.status = 'withdrawn' THEN RETURN h; END IF;
  IF h.status NOT IN ('open', 'accepted') THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_handoffs SET status = 'withdrawn', reason = btrim(p_reason), closed_by = me, closed_at = now(), updated_at = now(),
    version = version + 1 WHERE id = p_id RETURNING * INTO h;
  PERFORM app_private.handoff_event(h, 'withdrawn', was, jsonb_build_object('reason', p_reason));
  RETURN h;
END $$;

CREATE OR REPLACE FUNCTION public.app_handoff_record_evidence(p_id uuid, p_evidence_date date, p_note text, p_file_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); h public.app_handoffs; t public.app_handoff_types; was text; note text := nullif(btrim(p_note), '');
BEGIN
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_id FOR UPDATE;
  IF h.id IS NULL OR NOT app_private.handoff_row_visible(h) THEN RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO t FROM public.app_handoff_types WHERE key = h.type;
  IF NOT app_private.has(t.from_kind, t.manual_key) THEN RAISE EXCEPTION 'permission_required: %', t.manual_key USING ERRCODE = 'WS403'; END IF;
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

-- ---------------------------------------------------------------- the file rules
CREATE OR REPLACE FUNCTION app_private.file_groundwork_visible(p_file uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.file_kept_by(p_file) IS NULL AND (
    EXISTS (SELECT 1 FROM public.app_handoff_files hf JOIN public.app_handoffs h ON h.id = hf.handoff_id
             WHERE hf.file_id = p_file AND app_private.handoff_files_open(h) AND app_private.handoff_row_visible(h))
    OR (EXISTS (SELECT 1 FROM public.app_party_bank b WHERE b.evidence_file_id = p_file)
        AND app_private.has('finance', 'finance.payees.bank'))) $$;

DROP POLICY app_files_named_groundwork ON public.files;
DROP FUNCTION app_private.file_groundwork_named_visible(uuid);

-- Named papers: never from Legal or HR, never one they keep; bank evidence only as a bank letter (D-7).
CREATE FUNCTION app_private.file_groundwork_named_visible(p_file uuid, p_document_type text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.file_kept_by(p_file) IS NULL AND (
    EXISTS (SELECT 1 FROM public.app_handoff_files hf JOIN public.app_handoffs h ON h.id = hf.handoff_id
              JOIN public.app_handoff_types t ON t.key = h.type
             WHERE hf.file_id = p_file AND t.from_kind NOT IN ('legal', 'hr')
               AND app_private.handoff_files_open(h) AND app_private.handoff_row_visible(h))
    OR (p_document_type = 'bank_letter'
        AND EXISTS (SELECT 1 FROM public.app_party_bank b WHERE b.evidence_file_id = p_file)
        AND app_private.has('finance', 'finance.payees.bank'))) $$;

CREATE POLICY app_files_named_groundwork ON public.files FOR SELECT TO authenticated
  USING (confidentiality = 'restricted' AND storage_bucket IS DISTINCT FROM 'call-recordings'
    AND app_private.file_groundwork_named_visible(id, document_type));

REVOKE ALL ON FUNCTION app_private.file_kept_by(uuid), app_private.file_keep(uuid, text), app_private.handoff_row_visible(public.app_handoffs),
  app_private.handoff_receiver_may_act(public.app_handoffs), app_private.handoff_withdraw(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.file_groundwork_visible(uuid), app_private.file_groundwork_named_visible(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.file_groundwork_visible(uuid), app_private.file_groundwork_named_visible(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.app_handoffs_list(text, text, text[], integer), public.app_handoff_get(uuid),
  public.app_handoff_record_evidence(uuid, date, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_handoffs_list(text, text, text[], integer), public.app_handoff_get(uuid),
  public.app_handoff_record_evidence(uuid, date, text, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

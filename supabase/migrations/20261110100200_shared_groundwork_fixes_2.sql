-- Shared groundwork, fixes from its second independent review (2026-11-09; docs/shared-groundwork.md).
--
-- * A second person means a second person: whoever changed a party's identity (and so sent its
--   bank account back to pending) does not verify that account again either.
-- * Whoever sent a handoff does not take it on either, and a handoff tells screens whether the
--   reader may answer it (can.answer), so the sender never sees an Answer button.
-- * One path while the receiver is off: with the receiving workspace switched off, the
--   workspace does not take on, answer or refuse a handoff; a named person records dated
--   evidence instead (as before).
-- * Evidence dates: still allowed before the handoff (an emailed approval can come first), but
--   not more than a year before it, which catches a mistyped year.
--
-- Replaces six functions; no table, row or permission changes.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.app_party_bank_verify(p_id uuid, p_evidence_file_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); b public.app_party_bank;
BEGIN
  IF NOT app_private.has('finance', 'finance.payees.bank') THEN RAISE EXCEPTION 'permission_required: finance.payees.bank' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO b FROM public.app_party_bank WHERE id = p_id FOR UPDATE;
  IF b.id IS NULL THEN RAISE EXCEPTION 'not_found: bank account' USING ERRCODE = 'WS404'; END IF;
  IF b.status = 'verified' THEN RETURN app_private.party_bank_json(b, true) || jsonb_build_object('repeated', true); END IF;
  IF b.status <> 'pending' THEN RAISE EXCEPTION 'bank_retired: this account was retired' USING ERRCODE = 'WS409'; END IF;
  IF b.entered_by = me THEN RAISE EXCEPTION 'four_eyes_required: someone other than the person who entered it verifies' USING ERRCODE = 'WS403'; END IF;
  -- The person whose change of the party sent this account back to pending is not the second check.
  IF (SELECT l.actor FROM public.app_party_log l WHERE l.entity = 'bank' AND l.entity_id = b.id AND l.action = 'bank_unverified'
       ORDER BY l.at DESC, l.id DESC LIMIT 1) = me THEN
    RAISE EXCEPTION 'four_eyes_required: someone other than the person who changed the party verifies' USING ERRCODE = 'WS403';
  END IF;
  IF NOT app_private.file_attachable(p_evidence_file_id) THEN
    RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
  END IF;
  UPDATE public.app_party_bank SET status = 'verified', verified_by = me, verified_at = now(), evidence_file_id = p_evidence_file_id
   WHERE id = p_id RETURNING * INTO b;
  PERFORM app_private.party_log(b.party_id, 'bank', b.id, 'bank_verified', jsonb_build_object('iban_last4', right(b.iban, 4), 'evidence_file_id', p_evidence_file_id));
  RETURN app_private.party_bank_json(b, true) || jsonb_build_object('repeated', false);
END $$;

-- The receiving side acts in the app only while its workspace is on, and never on what it sent.
CREATE FUNCTION app_private.handoff_receiver_may_act(h public.app_handoffs) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); t public.app_handoff_types;
BEGIN
  SELECT * INTO t FROM public.app_handoff_types WHERE key = h.type;
  IF NOT app_private.handoff_side(h.type, 'to') THEN RAISE EXCEPTION 'permission_required: %', t.to_key USING ERRCODE = 'WS403'; END IF;
  IF me IS NOT NULL AND me = h.opened_by AND NOT app_private.is_system_owner() THEN
    RAISE EXCEPTION 'own_handoff: someone other than its sender answers it' USING ERRCODE = 'WS403';
  END IF;
  IF NOT app_private.workspace_on(t.to_kind) THEN
    RAISE EXCEPTION 'receiver_off: % is switched off; record dated evidence instead', t.to_kind USING ERRCODE = 'WS409';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION app_private.handoff_accept(p_id uuid, p_target_table text DEFAULT NULL, p_target_id uuid DEFAULT NULL) RETURNS public.app_handoffs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs := app_private.handoff_lock(p_id); was text := h.status;
BEGIN
  PERFORM app_private.handoff_receiver_may_act(h);
  IF h.status = 'accepted' AND h.target_id IS NOT DISTINCT FROM coalesce(p_target_id, h.target_id) THEN RETURN h; END IF;
  IF h.status <> 'open' THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_handoffs SET status = 'accepted', target_table = coalesce(p_target_table, target_table), target_id = coalesce(p_target_id, target_id),
    updated_at = now(), version = version + 1 WHERE id = p_id RETURNING * INTO h;
  PERFORM app_private.handoff_event(h, 'accepted', was, jsonb_build_object('target_table', p_target_table, 'target_id', p_target_id));
  RETURN h;
END $$;

CREATE OR REPLACE FUNCTION app_private.handoff_answer(p_id uuid, p_outcome text, p_answer jsonb DEFAULT '{}'::jsonb,
  p_target_table text DEFAULT NULL, p_target_id uuid DEFAULT NULL) RETURNS public.app_handoffs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs := app_private.handoff_lock(p_id); was text := h.status; me uuid := app_private.app_user_id();
  a jsonb := coalesce(p_answer, '{}'::jsonb);
BEGIN
  PERFORM app_private.handoff_receiver_may_act(h);
  IF nullif(btrim(p_outcome), '') IS NULL OR jsonb_typeof(a) <> 'object' THEN RAISE EXCEPTION 'handoff_invalid: an outcome and an object' USING ERRCODE = 'WS422'; END IF;
  IF h.status NOT IN ('open', 'accepted', 'answered') OR (h.status = 'answered' AND h.answered_mode = 'manual') THEN
    RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409';
  END IF;
  IF h.status = 'answered' AND h.outcome = p_outcome AND h.answer = a
     AND h.target_id IS NOT DISTINCT FROM coalesce(p_target_id, h.target_id) THEN RETURN h; END IF;
  UPDATE public.app_handoffs SET status = 'answered', answered_mode = 'workspace', outcome = p_outcome, answer = a,
    target_table = coalesce(p_target_table, target_table), target_id = coalesce(p_target_id, target_id),
    closed_by = coalesce(closed_by, me), closed_at = coalesce(closed_at, now()), updated_at = now(), version = version + 1
   WHERE id = p_id RETURNING * INTO h;
  PERFORM app_private.handoff_event(h, CASE WHEN was = 'answered' THEN 'answer_updated' ELSE 'answered' END, was,
    jsonb_build_object('outcome', p_outcome, 'answer', a));
  RETURN h;
END $$;

CREATE OR REPLACE FUNCTION app_private.handoff_refuse(p_id uuid, p_code text, p_reason text) RETURNS public.app_handoffs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs := app_private.handoff_lock(p_id); was text := h.status; me uuid := app_private.app_user_id();
BEGIN
  PERFORM app_private.handoff_receiver_may_act(h);
  IF p_code IS NULL OR p_code !~ '^[a-z][a-z0-9_]{1,60}$' THEN RAISE EXCEPTION 'handoff_invalid: a refusal code' USING ERRCODE = 'WS422'; END IF;
  IF h.status = 'refused' AND h.refusal_code = p_code THEN RETURN h; END IF;
  IF h.status NOT IN ('open', 'accepted') THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_handoffs SET status = 'refused', refusal_code = p_code, reason = nullif(btrim(p_reason), ''),
    closed_by = me, closed_at = now(), updated_at = now(), version = version + 1 WHERE id = p_id RETURNING * INTO h;
  PERFORM app_private.handoff_event(h, 'refused', was, jsonb_build_object('code', p_code, 'reason', p_reason));
  RETURN h;
END $$;

CREATE OR REPLACE FUNCTION app_private.handoff_json(h public.app_handoffs) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', h.id, 'type', h.type, 'label_ar', t.label_ar, 'label_en', t.label_en,
    'from_kind', t.from_kind, 'to_kind', t.to_kind, 'source_table', h.source_table, 'source_id', h.source_id,
    'source_version', h.source_version, 'payload', h.payload, 'status', h.status, 'outcome', h.outcome, 'answer', h.answer,
    'target_table', h.target_table, 'target_id', h.target_id, 'answered_mode', h.answered_mode,
    'evidence', CASE WHEN h.evidence_by IS NULL THEN NULL ELSE jsonb_build_object('by', app_private.person_json(h.evidence_by),
      'date', h.evidence_date, 'note', h.evidence_note, 'file_id', h.evidence_file_id) END,
    'refusal_code', h.refusal_code, 'reason', h.reason,
    'opened_by', app_private.person_json(h.opened_by), 'opened_at', h.opened_at,
    'closed_by', app_private.person_json(h.closed_by), 'closed_at', h.closed_at, 'version', h.version,
    'receiver_on', app_private.workspace_on(t.to_kind),
    'can', jsonb_build_object(
      'record_evidence', h.status IN ('open', 'accepted') AND NOT app_private.workspace_on(t.to_kind)
        AND app_private.has(t.from_kind, t.manual_key),
      'answer', (h.status IN ('open', 'accepted') OR (h.status = 'answered' AND h.answered_mode = 'workspace'))
        AND app_private.workspace_on(t.to_kind) AND app_private.has(t.to_kind, t.to_key)
        AND (app_private.is_system_owner() OR h.opened_by IS DISTINCT FROM app_private.app_user_id())))
  FROM public.app_handoff_types t WHERE t.key = h.type $$;

CREATE OR REPLACE FUNCTION public.app_handoff_record_evidence(p_id uuid, p_evidence_date date, p_note text, p_file_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); h public.app_handoffs; t public.app_handoff_types; was text; note text := nullif(btrim(p_note), '');
BEGIN
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_id FOR UPDATE;
  IF h.id IS NULL OR NOT app_private.handoff_visible(h.type) THEN RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO t FROM public.app_handoff_types WHERE key = h.type;
  IF NOT app_private.has(t.from_kind, t.manual_key) THEN RAISE EXCEPTION 'permission_required: %', t.manual_key USING ERRCODE = 'WS403'; END IF;
  IF h.status = 'answered' AND h.answered_mode = 'manual' AND h.evidence_date = p_evidence_date AND h.evidence_note = note
     AND h.evidence_file_id IS NOT DISTINCT FROM p_file_id THEN
    RETURN app_private.handoff_json(h) || jsonb_build_object('repeated', true);
  END IF;
  IF h.status NOT IN ('open', 'accepted') THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  IF app_private.workspace_on(t.to_kind) THEN RAISE EXCEPTION 'receiver_on: % answers this in the app', t.to_kind USING ERRCODE = 'WS409'; END IF;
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

REVOKE ALL ON FUNCTION app_private.handoff_receiver_may_act(public.app_handoffs), app_private.handoff_accept(uuid, text, uuid),
  app_private.handoff_answer(uuid, text, jsonb, text, uuid), app_private.handoff_refuse(uuid, text, text),
  app_private.handoff_json(public.app_handoffs) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_party_bank_verify(uuid, uuid), public.app_handoff_record_evidence(uuid, date, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_party_bank_verify(uuid, uuid), public.app_handoff_record_evidence(uuid, date, text, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

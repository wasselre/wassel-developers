-- Shared groundwork, fixes from its final review and the owner's ruling of 2026-11-10
-- (docs/shared-groundwork.md).
--
-- * A second person means a second person, also before the first check: whoever changed a
--   party's name, registration, VAT number or kind while its bank account was still waiting
--   for verification does not verify it either. Every such change is now logged against the
--   account (bank_party_changed), and anyone who changed the party since the account was last
--   verified is refused.
-- * Outside evidence is recorded by someone other than the person who sent the handoff (owner,
--   2026-11-10: "different person"), system owners included, as with bank checks. So that this
--   colleague can find it, holders of a type's evidence key (on the sending side) see that type's
--   handoffs too.
-- * A receiving workspace that is not set up yet (its receiving permission is not in the
--   catalogue, so nobody can hold it) counts as switched off: the handoff goes the evidence
--   path instead of waiting for an answer nobody can give.
--
-- Replaces six functions and adds one; no table, row or permission changes.

SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- Changes of identity are logged against every account the party still uses; verified ones also
-- go back to pending.
CREATE OR REPLACE FUNCTION app_private.party_identity_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE b public.app_party_bank; changed text[]; reset uuid[] := '{}';
BEGIN
  changed := array_remove(ARRAY[
    CASE WHEN NEW.name_ar IS DISTINCT FROM OLD.name_ar THEN 'name_ar' END,
    CASE WHEN NEW.name_en IS DISTINCT FROM OLD.name_en THEN 'name_en' END,
    CASE WHEN NEW.cr_number IS DISTINCT FROM OLD.cr_number THEN 'cr_number' END,
    CASE WHEN NEW.vat_number IS DISTINCT FROM OLD.vat_number THEN 'vat_number' END,
    CASE WHEN NEW.kind IS DISTINCT FROM OLD.kind THEN 'kind' END], NULL);
  IF cardinality(changed) = 0 THEN RETURN NULL; END IF;
  FOR b IN UPDATE public.app_party_bank SET status = 'pending', verified_by = NULL, verified_at = NULL, evidence_file_id = NULL
            WHERE party_id = NEW.id AND status = 'verified' RETURNING * LOOP
    reset := reset || b.id;
    PERFORM app_private.party_log(NEW.id, 'bank', b.id, 'bank_unverified',
      jsonb_build_object('iban_last4', right(b.iban, 4), 'because', to_jsonb(changed)));
  END LOOP;
  FOR b IN SELECT * FROM public.app_party_bank x WHERE x.party_id = NEW.id AND x.status = 'pending' AND NOT (x.id = ANY (reset)) LOOP
    PERFORM app_private.party_log(NEW.id, 'bank', b.id, 'bank_party_changed',
      jsonb_build_object('iban_last4', right(b.iban, 4), 'because', to_jsonb(changed)));
  END LOOP;
  RETURN NULL;
END $$;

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
  -- Nobody who changed the party since the account was last verified (or ever, if it never was)
  -- is the second check.
  IF EXISTS (SELECT 1 FROM public.app_party_log l
              WHERE l.entity = 'bank' AND l.entity_id = b.id AND l.action IN ('bank_unverified', 'bank_party_changed') AND l.actor = me
                AND l.at >= coalesce((SELECT max(v.at) FROM public.app_party_log v
                                       WHERE v.entity = 'bank' AND v.entity_id = b.id AND v.action = 'bank_verified'), '-infinity'::timestamptz)) THEN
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

-- Who sees a handoff: its sending side, its receiving side, and the holders of its evidence key.
CREATE OR REPLACE FUNCTION app_private.handoff_visible(p_type text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.is_system_owner() OR app_private.handoff_side(p_type, 'from') OR app_private.handoff_side(p_type, 'to')
      OR app_private.handoff_side(p_type, 'manual') $$;

-- The receiving side can answer in the app: its workspace is on and set up (its receiving
-- permission exists, so a role can hold it).
CREATE FUNCTION app_private.handoff_receiver_live(p_type text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_handoff_types t WHERE t.key = p_type
    AND app_private.workspace_on(t.to_kind)
    AND EXISTS (SELECT 1 FROM public.app_permission_catalog c WHERE c.key = t.to_key)) $$;

CREATE OR REPLACE FUNCTION app_private.handoff_receiver_may_act(h public.app_handoffs) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); t public.app_handoff_types;
BEGIN
  SELECT * INTO t FROM public.app_handoff_types WHERE key = h.type;
  IF NOT app_private.handoff_receiver_live(h.type) THEN
    RAISE EXCEPTION 'receiver_off: % is switched off or not set up yet; record dated evidence instead', t.to_kind USING ERRCODE = 'WS409';
  END IF;
  IF NOT app_private.handoff_side(h.type, 'to') THEN RAISE EXCEPTION 'permission_required: %', t.to_key USING ERRCODE = 'WS403'; END IF;
  IF me IS NOT NULL AND me = h.opened_by AND NOT app_private.is_system_owner() THEN
    RAISE EXCEPTION 'own_handoff: someone other than its sender answers it' USING ERRCODE = 'WS403';
  END IF;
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
    'receiver_on', app_private.handoff_receiver_live(h.type),
    'can', jsonb_build_object(
      'record_evidence', h.status IN ('open', 'accepted') AND NOT app_private.handoff_receiver_live(h.type)
        AND app_private.has(t.from_kind, t.manual_key)
        AND h.opened_by IS DISTINCT FROM app_private.app_user_id(),
      'answer', (h.status IN ('open', 'accepted') OR (h.status = 'answered' AND h.answered_mode = 'workspace'))
        AND app_private.handoff_receiver_live(h.type) AND app_private.has(t.to_kind, t.to_key)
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

REVOKE ALL ON FUNCTION app_private.party_identity_changed(), app_private.handoff_visible(text), app_private.handoff_receiver_live(text),
  app_private.handoff_receiver_may_act(public.app_handoffs), app_private.handoff_json(public.app_handoffs)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_party_bank_verify(uuid, uuid), public.app_handoff_record_evidence(uuid, date, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_party_bank_verify(uuid, uuid), public.app_handoff_record_evidence(uuid, date, text, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

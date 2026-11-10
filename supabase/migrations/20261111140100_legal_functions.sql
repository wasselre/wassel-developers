-- Legal, the checked functions (docs/legal.md; tables in *_legal_foundations.sql).
--
-- Browsers reach Legal only through these. Each checks its own permission and the row it acts
-- on, refuses with a stable code before the colon (WS403 permission or rule, WS404 not found,
-- WS409 a newer version or a changed pack, WS422 a wrong value), and writes app_legal_log.
--
-- * Requests from anyone (legal.requests.create), triage (legal.triage), and intake of the
--   handoffs that come to Legal (pm_agreement_review, proc_legal, hr_terms_review). Taking one on
--   makes a request and an agreement; clearing the agreement answers the handoff with
--   cleared {clearance_id, version}, cleared_with_conditions {..., conditions} or
--   changes_required {notes}, where version is the sending record's version.
-- * Agreements with numbered versions, redlines and annexes; clause issues; a clearance of one
--   exact pack (version, annexes, party, the sending record's version), which any later change
--   leaves behind; the business and Finance decisions on that version; the signatory's decision
--   on the exact pack (never by whoever cleared it, nor by whoever recorded a decision by hand);
--   the signed copy, verified by a second person and then locked.
-- * Duties with an owner and a Riyadh date, shown on Today only. Restricted matters and their
--   people. Standard purchase terms (four eyes). Legal holds sent to Finance (handoff legal_hold;
--   lifting is a new version with state 'lifted'). Settings, including the workspace switch.
--
-- Handoffs are opened and answered here, inside Legal's own functions, never inside a records
-- save. Additive: only new functions.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- small pieces
CREATE FUNCTION app_private.legal_stale(p_have integer, p_sent integer) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_sent IS NULL OR p_have IS DISTINCT FROM p_sent THEN
    RAISE EXCEPTION 'stale_version: someone changed this a moment ago; open it again' USING ERRCODE = 'WS409';
  END IF;
END $$;

-- An amount in SAR as a two-decimal string; NULL when it is not one.
CREATE FUNCTION app_private.legal_money(p text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v numeric;
BEGIN
  v := nullif(btrim(translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩٫,', '0123456789.')), '')::numeric;
  IF v IS NULL OR v < 0 OR v <> round(v, 2) OR v > 999999999999.99 THEN RETURN NULL; END IF;
  RETURN v;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

-- A version's price: {before_vat, vat_rate, vat, total}, total = before_vat + vat (VAT shown everywhere).
CREATE FUNCTION app_private.legal_amounts(p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE b numeric; r numeric; v numeric; t numeric;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) = 'null' OR p = '{}'::jsonb THEN RETURN NULL; END IF;
  b := app_private.legal_money(p->>'before_vat'); v := app_private.legal_money(p->>'vat'); t := app_private.legal_money(p->>'total');
  r := app_private.legal_money(p->>'vat_rate');
  IF b IS NULL OR v IS NULL OR t IS NULL OR r IS NULL OR r > 100 OR b + v <> t THEN
    RAISE EXCEPTION 'amounts_invalid: before VAT, VAT rate, VAT and total, with the total equal to before VAT plus VAT' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('before_vat', to_char(b, 'FM999999999990.00'), 'vat_rate', to_char(r, 'FM990.00'),
    'vat', to_char(v, 'FM999999999990.00'), 'total', to_char(t, 'FM999999999990.00'));
END $$;

CREATE FUNCTION app_private.legal_file_json(x public.app_legal_files) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', x.id, 'file_id', x.file_id, 'kind', x.kind, 'sha256', x.sha256, 'note', x.note,
    'name', (SELECT f.original_name FROM public.files f WHERE f.id = x.file_id), 'added_by', app_private.person_json(x.added_by),
    'added_at', x.added_at, 'removed_at', x.removed_at) $$;

CREATE FUNCTION app_private.legal_files_of(p_entity text, p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(jsonb_agg(app_private.legal_file_json(x) ORDER BY x.added_at), '[]'::jsonb)
    FROM public.app_legal_files x WHERE x.entity = p_entity AND x.entity_id = p_id AND x.removed_at IS NULL $$;

CREATE FUNCTION app_private.legal_history(p_col text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE j jsonb;
BEGIN
  IF NOT app_private.legal_holds_key('legal.history.view') THEN RETURN NULL; END IF;
  EXECUTE format('SELECT coalesce(jsonb_agg(jsonb_build_object(''at'', l.at, ''by'', app_private.person_json(l.actor), ''entity'', l.entity,
      ''action'', l.action, ''details'', l.details, ''reason'', l.reason) ORDER BY l.at DESC, l.id DESC), ''[]''::jsonb)
    FROM (SELECT * FROM public.app_legal_log WHERE %I = $1 ORDER BY at DESC, id DESC LIMIT 200) l', p_col) INTO j USING p_id;
  RETURN j;
END $$;

-- ---------------------------------------------------------------- agreements: pack and state
CREATE FUNCTION app_private.legal_current_version(p_agreement uuid) RETURNS public.app_legal_versions
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT * FROM public.app_legal_versions v WHERE v.agreement_id = p_agreement ORDER BY v.version_no DESC LIMIT 1 $$;

-- What a clearance and a signature are about: the version's file and fingerprint, its annexes,
-- the other side, and the sending record's version. Any change makes a new pack.
CREATE FUNCTION app_private.legal_pack(p_agreement uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('agreement_id', a.id, 'version_id', v.id, 'version_no', v.version_no, 'file_id', v.file_id, 'sha256', v.sha256,
      'annexes', coalesce((SELECT jsonb_agg(jsonb_build_object('file_id', f.file_id, 'sha256', f.sha256) ORDER BY f.file_id)
                             FROM public.app_legal_files f WHERE f.entity = 'version' AND f.entity_id = v.id AND f.kind = 'annex'
                              AND f.removed_at IS NULL), '[]'::jsonb),
      'party_id', a.party_id, 'counterparty', a.counterparty, 'origin_version', a.origin_version)
    FROM public.app_legal_agreements a
    JOIN LATERAL (SELECT * FROM public.app_legal_versions x WHERE x.agreement_id = a.id ORDER BY x.version_no DESC LIMIT 1) v ON true
   WHERE a.id = p_agreement $$;

CREATE FUNCTION app_private.legal_pack_sha(p_agreement uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN p IS NULL THEN NULL ELSE encode(sha256(convert_to(p::text, 'UTF8')), 'hex') END
    FROM (SELECT app_private.legal_pack(p_agreement) AS p) x $$;

CREATE FUNCTION app_private.legal_current_clearance(p_agreement uuid) RETURNS public.app_legal_clearances
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT * FROM public.app_legal_clearances c WHERE c.agreement_id = p_agreement AND c.superseded_by IS NULL
   ORDER BY c.decided_at DESC LIMIT 1 $$;

-- The latest link of a kind on a version that was not voided.
CREATE FUNCTION app_private.legal_current_link(p_version uuid, p_kind text) RETURNS public.app_legal_decision_links
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT * FROM public.app_legal_decision_links l WHERE l.version_id = p_version AND l.kind = p_kind AND l.voided_at IS NULL
   ORDER BY l.recorded_at DESC LIMIT 1 $$;

-- The signatory's decision on the current pack, if any.
CREATE FUNCTION app_private.legal_current_execution(p_agreement uuid) RETURNS public.app_legal_executions
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT * FROM public.app_legal_executions e WHERE e.agreement_id = p_agreement AND e.voided_at IS NULL
     AND e.pack_sha256 = app_private.legal_pack_sha(p_agreement)
   ORDER BY e.decided_at DESC LIMIT 1 $$;

CREATE FUNCTION app_private.legal_agreement_state(p_agreement uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a public.app_legal_agreements; v public.app_legal_versions; c public.app_legal_clearances; e public.app_legal_executions; sha text;
BEGIN
  SELECT * INTO a FROM public.app_legal_agreements WHERE id = p_agreement;
  IF a.status = 'cancelled' THEN RETURN 'cancelled'; END IF;
  v := app_private.legal_current_version(p_agreement);
  IF v.id IS NULL THEN RETURN 'draft'; END IF;
  sha := app_private.legal_pack_sha(p_agreement);
  c := app_private.legal_current_clearance(p_agreement);
  IF c.id IS NULL OR c.pack_sha256 <> sha THEN RETURN 'in_review'; END IF;
  IF c.decision = 'changes_required' THEN RETURN 'changes_required'; END IF;
  IF NOT a.execution_required THEN RETURN 'cleared'; END IF;
  e := app_private.legal_current_execution(p_agreement);
  IF e.id IS NULL THEN RETURN 'cleared'; END IF;
  IF e.decision = 'refused' THEN RETURN 'refused'; END IF;
  IF EXISTS (SELECT 1 FROM public.app_legal_signed_copies s WHERE s.execution_id = e.id AND s.status = 'verified') THEN RETURN 'signed'; END IF;
  RETURN 'executed';
END $$;

-- After every change: the state again, a new row version.
CREATE FUNCTION app_private.legal_agreement_touch(p_agreement uuid) RETURNS public.app_legal_agreements
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a public.app_legal_agreements;
BEGIN
  UPDATE public.app_legal_agreements SET status = app_private.legal_agreement_state(p_agreement), version = version + 1,
    updated_by = app_private.legal_actor(), updated_at = now()
   WHERE id = p_agreement RETURNING * INTO a;
  RETURN a;
END $$;

-- A change of text, party or annex returns the agreement to review: the signatory's decision on
-- the old pack is voided (a decision whose signed copy was verified stays, as history).
CREATE FUNCTION app_private.legal_void_stale(p_agreement uuid, p_reason text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE n integer; sha text := app_private.legal_pack_sha(p_agreement);
BEGIN
  UPDATE public.app_legal_executions e SET voided_at = now(), void_reason = p_reason
   WHERE e.agreement_id = p_agreement AND e.voided_at IS NULL AND e.pack_sha256 IS DISTINCT FROM sha
     AND NOT EXISTS (SELECT 1 FROM public.app_legal_signed_copies s WHERE s.execution_id = e.id AND s.status = 'verified');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Answer the handoff the agreement came from with its current clearance (and, once verified,
-- its signed copy). Only a clearance of the current pack, made for the version the sender sent.
CREATE FUNCTION app_private.legal_answer_origin(p_agreement uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a public.app_legal_agreements; h public.app_handoffs; c public.app_legal_clearances; e public.app_legal_executions;
  s public.app_legal_signed_copies; ans jsonb;
BEGIN
  SELECT * INTO a FROM public.app_legal_agreements WHERE id = p_agreement;
  IF a.handoff_id IS NULL THEN RETURN; END IF;
  SELECT * INTO h FROM public.app_handoffs WHERE id = a.handoff_id;
  IF h.status NOT IN ('open', 'accepted') AND NOT (h.status = 'answered' AND h.answered_mode = 'workspace') THEN RETURN; END IF;
  c := app_private.legal_current_clearance(p_agreement);
  IF c.id IS NULL OR c.origin_version IS DISTINCT FROM h.source_version OR c.pack_sha256 <> app_private.legal_pack_sha(p_agreement) THEN RETURN; END IF;
  ans := jsonb_build_object('clearance_id', c.id, 'version', h.source_version, 'legal_version_no', c.version_no, 'agreement_id', a.id);
  IF c.decision = 'cleared_with_conditions' THEN ans := ans || jsonb_build_object('conditions', c.conditions); END IF;
  IF c.decision = 'changes_required' THEN ans := ans || jsonb_build_object('notes', c.notes); END IF;
  e := app_private.legal_current_execution(p_agreement);
  IF e.id IS NOT NULL THEN
    SELECT * INTO s FROM public.app_legal_signed_copies x WHERE x.execution_id = e.id AND x.status = 'verified' ORDER BY x.verified_at DESC LIMIT 1;
    IF s.id IS NOT NULL THEN
      ans := ans || jsonb_build_object('signed_copy', jsonb_build_object('id', s.id, 'file_id', s.file_id, 'sha256', s.sha256, 'verified_at', s.verified_at));
    END IF;
  END IF;
  PERFORM app_private.handoff_answer(h.id, c.decision, ans);
  UPDATE public.app_legal_requests SET status = 'answered', version = version + 1, updated_by = app_private.legal_actor(), updated_at = now()
   WHERE handoff_id = h.id AND status IN ('new', 'needs_info', 'in_review');
END $$;

-- ---------------------------------------------------------------- JSON for screens
CREATE FUNCTION app_private.legal_version_json(v public.app_legal_versions) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', v.id, 'version_no', v.version_no, 'file_id', v.file_id,
    'file_name', (SELECT f.original_name FROM public.files f WHERE f.id = v.file_id), 'sha256', v.sha256,
    'base_version_no', v.base_version_no, 'redline_file_id', v.redline_file_id, 'amounts', v.amounts, 'note', v.note,
    'uploaded_by', app_private.person_json(v.uploaded_by), 'uploaded_at', v.uploaded_at,
    'annexes', coalesce((SELECT jsonb_agg(app_private.legal_file_json(x) ORDER BY x.added_at) FROM public.app_legal_files x
                          WHERE x.entity = 'version' AND x.entity_id = v.id AND x.kind = 'annex' AND x.removed_at IS NULL), '[]'::jsonb),
    'issues_open', (SELECT count(*) FROM public.app_legal_issues i WHERE i.version_id = v.id AND i.status = 'open')) $$;

CREATE FUNCTION app_private.legal_clearance_json(c public.app_legal_clearances, p_current_sha text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('id', c.id, 'version_no', c.version_no, 'origin_version', c.origin_version,
    'decision', c.decision, 'conditions', c.conditions, 'notes', c.notes, 'pack_sha256', c.pack_sha256,
    'decided_by', app_private.person_json(c.decided_by), 'decided_at', c.decided_at, 'superseded_at', c.superseded_at,
    'current_pack', c.pack_sha256 = p_current_sha) END $$;

CREATE FUNCTION app_private.legal_link_json(l public.app_legal_decision_links) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN l.id IS NULL THEN NULL ELSE jsonb_build_object('id', l.id, 'version_id', l.version_id,
    'version_no', (SELECT v.version_no FROM public.app_legal_versions v WHERE v.id = l.version_id),
    'kind', l.kind, 'source', l.source,
    'handoff', (SELECT jsonb_build_object('id', h.id, 'type', h.type, 'label_ar', t.label_ar, 'label_en', t.label_en, 'status', h.status,
                  'outcome', h.outcome, 'answered_mode', h.answered_mode, 'source_version', h.source_version)
                  FROM public.app_handoffs h JOIN public.app_handoff_types t ON t.key = h.type WHERE h.id = l.handoff_id),
    'decided_by_name', l.decided_by_name, 'decided_on', l.decided_on, 'note', l.note, 'evidence_file_id', l.evidence_file_id,
    'recorded_by', app_private.person_json(l.recorded_by), 'recorded_at', l.recorded_at,
    'voided_at', l.voided_at, 'void_reason', l.void_reason) END $$;

CREATE FUNCTION app_private.legal_execution_json(e public.app_legal_executions) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN e.id IS NULL THEN NULL ELSE jsonb_build_object('id', e.id,
    'version_no', (SELECT v.version_no FROM public.app_legal_versions v WHERE v.id = e.version_id),
    'clearance_id', e.clearance_id, 'business_link_id', e.business_link_id, 'finance_link_id', e.finance_link_id,
    'pack_sha256', e.pack_sha256, 'decision', e.decision, 'reason', e.reason, 'decided_by', app_private.person_json(e.decided_by),
    'decided_at', e.decided_at, 'voided_at', e.voided_at, 'void_reason', e.void_reason) END $$;

CREATE FUNCTION app_private.legal_signed_copy_json(s public.app_legal_signed_copies) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', s.id, 'execution_id', s.execution_id,
    'version_no', (SELECT v.version_no FROM public.app_legal_versions v WHERE v.id = s.version_id),
    'file_id', s.file_id, 'file_name', (SELECT f.original_name FROM public.files f WHERE f.id = s.file_id), 'sha256', s.sha256,
    'status', s.status, 'note', s.note, 'corrects_id', s.corrects_id, 'correction_reason', s.correction_reason, 'checks', s.checks,
    'check_note', s.check_note, 'uploaded_by', app_private.person_json(s.uploaded_by), 'uploaded_at', s.uploaded_at,
    'verified_by', app_private.person_json(s.verified_by), 'verified_at', s.verified_at,
    'rejected_by', app_private.person_json(s.rejected_by), 'rejected_at', s.rejected_at, 'reject_reason', s.reject_reason,
    'version', s.version) $$;

CREATE FUNCTION app_private.legal_obligation_json(o public.app_legal_obligations) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', o.id, 'title', o.title, 'detail', o.detail, 'owner', app_private.person_json(o.owner_id),
    'mine', o.owner_id = app_private.legal_actor(), 'due_on', o.due_on, 'status', o.status,
    'overdue', o.status = 'open' AND o.due_on < app_private.gw_today(),
    'due_soon', o.status = 'open' AND o.due_on >= app_private.gw_today()
                AND o.due_on <= app_private.gw_today() + coalesce((app_private.legal_settings()->>'obligation_notice_days')::integer, 14),
    'agreement', CASE WHEN o.agreement_id IS NOT NULL AND app_private.legal_agreement_visible(o.agreement_id) THEN
      (SELECT jsonb_build_object('id', a.id, 'number', a.number, 'title', a.title) FROM public.app_legal_agreements a WHERE a.id = o.agreement_id) END,
    'matter', CASE WHEN o.matter_id IS NOT NULL AND app_private.legal_matter_visible(o.matter_id) THEN
      (SELECT jsonb_build_object('id', m.id, 'number', m.number, 'title', m.title) FROM public.app_legal_matters m WHERE m.id = o.matter_id) END,
    'done_note', o.done_note, 'evidence_file_id', o.evidence_file_id, 'closed_by', app_private.person_json(o.closed_by),
    'closed_at', o.closed_at, 'created_by', app_private.person_json(o.created_by), 'version', o.version,
    'can', jsonb_build_object(
      'edit', o.status = 'open' AND app_private.legal_holds_key('legal.obligations.manage'),
      'done', o.status = 'open' AND (o.owner_id = app_private.legal_actor() OR app_private.legal_holds_key('legal.obligations.manage')),
      'waive', o.status = 'open' AND app_private.legal_holds_key('legal.obligations.manage'))) $$;

CREATE FUNCTION app_private.legal_hold_json(x public.app_legal_holds) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', x.id, 'party', app_private.party_label(x.party_id),
    'agreement', CASE WHEN x.agreement_id IS NOT NULL THEN
      (SELECT jsonb_build_object('id', a.id, 'number', a.number, 'title', a.title) FROM public.app_legal_agreements a WHERE a.id = x.agreement_id) END,
    'matter_id', CASE WHEN x.matter_id IS NOT NULL AND app_private.legal_matter_visible(x.matter_id) THEN x.matter_id END,
    'reason', x.reason, 'state', x.state, 'lift_reason', x.lift_reason, 'version', x.version,
    'placed_by', app_private.person_json(x.placed_by), 'placed_at', x.placed_at,
    'lifted_by', app_private.person_json(x.lifted_by), 'lifted_at', x.lifted_at,
    'handoff', (SELECT app_private.handoff_json(h) FROM public.app_handoffs h WHERE h.id = x.handoff_id)) $$;

CREATE FUNCTION app_private.legal_request_json(r public.app_legal_requests, p_detail boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_actor(); staff boolean; j jsonb; c public.app_legal_clearances; open_status boolean;
BEGIN
  j := jsonb_build_object('id', r.id, 'number', r.number, 'kind', r.kind, 'subject', r.subject, 'status', r.status,
    'origin', jsonb_build_object('kind', r.origin_kind, 'table', r.origin_table, 'id', r.origin_id, 'version', r.origin_version, 'handoff_id', r.handoff_id),
    'requester', app_private.person_json(r.requester_id), 'assigned_to', app_private.person_json(r.assigned_to), 'due_on', r.due_on,
    'mine', r.requester_id = me, 'assigned_to_me', r.assigned_to IS NOT DISTINCT FROM me AND me IS NOT NULL,
    'agreement_id', r.agreement_id, 'created_at', r.created_at, 'updated_at', r.updated_at, 'version', r.version);
  IF NOT p_detail THEN RETURN j; END IF;
  staff := app_private.legal_request_staff(r.id);
  open_status := r.status NOT IN ('closed', 'withdrawn');
  -- What Legal released: the summary, and the decision on the agreement it made (its
  -- conditions or the changes asked for). Private notes never leave the staff side.
  IF r.agreement_id IS NOT NULL THEN
    c := app_private.legal_current_clearance(r.agreement_id);
  END IF;
  j := j || jsonb_build_object('question', r.question, 'info_question', r.info_question, 'info_reply', r.info_reply,
    'summary', r.summary, 'summary_released_by', app_private.person_json(r.summary_released_by), 'summary_released_at', r.summary_released_at,
    'close_reason', r.close_reason, 'closed_at', r.closed_at, 'party', app_private.party_label(r.party_id), 'project_id', r.project_id,
    'decision', CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('decision', c.decision, 'conditions', c.conditions, 'notes', c.notes,
      'version_no', c.version_no, 'decided_at', c.decided_at) END,
    'agreement', CASE WHEN r.agreement_id IS NOT NULL AND app_private.legal_agreement_visible(r.agreement_id) THEN
      (SELECT jsonb_build_object('id', a.id, 'number', a.number, 'title', a.title, 'status', a.status) FROM public.app_legal_agreements a WHERE a.id = r.agreement_id) END,
    'handoff', CASE WHEN staff AND r.handoff_id IS NOT NULL THEN (SELECT app_private.handoff_json(h) FROM public.app_handoffs h WHERE h.id = r.handoff_id) END,
    'files', CASE WHEN staff THEN app_private.legal_files_of('request', r.id)
      ELSE coalesce((SELECT jsonb_agg(app_private.legal_file_json(x) ORDER BY x.added_at) FROM public.app_legal_files x
                      WHERE x.entity = 'request' AND x.entity_id = r.id AND x.removed_at IS NULL AND x.added_by = me AND x.kind = 'attachment'), '[]'::jsonb) END,
    'notes', CASE WHEN staff THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'by', app_private.person_json(n.created_by),
      'at', n.created_at) ORDER BY n.created_at) FROM public.app_legal_notes n WHERE n.entity = 'request' AND n.entity_id = r.id), '[]'::jsonb) END,
    'history', CASE WHEN staff THEN app_private.legal_history('request_id', r.id) END,
    'staff', staff,
    'can', jsonb_build_object(
      'assign', open_status AND app_private.legal_holds_key('legal.triage'),
      'ask_info', r.status IN ('new', 'in_review') AND (app_private.legal_holds_key('legal.triage')
        OR (app_private.legal_holds_key('legal.review') AND r.assigned_to = me)),
      'reply', r.status = 'needs_info' AND r.requester_id = me,
      'release', staff AND r.status IN ('new', 'needs_info', 'in_review', 'answered')
        AND ((app_private.legal_holds_key('legal.review') AND r.assigned_to = me) OR app_private.legal_holds_key('legal.clear')),
      'close', open_status AND (app_private.legal_holds_key('legal.triage') OR app_private.legal_holds_key('legal.clear')),
      'withdraw', r.status IN ('new', 'needs_info', 'in_review') AND r.requester_id = me AND r.handoff_id IS NULL,
      'note', staff,
      'attach', open_status AND (staff OR r.requester_id = me),
      'create_agreement', staff AND open_status AND r.agreement_id IS NULL AND app_private.legal_holds_key('legal.review')));
  RETURN j;
END $$;

CREATE FUNCTION app_private.legal_agreement_json(a public.app_legal_agreements) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', a.id, 'number', a.number, 'title', a.title, 'kind', a.kind, 'status', a.status,
    'party', app_private.party_label(a.party_id), 'counterparty', a.counterparty,
    'origin', jsonb_build_object('kind', a.origin_kind, 'table', a.origin_table, 'id', a.origin_id, 'version', a.origin_version, 'handoff_id', a.handoff_id),
    'owner', app_private.person_json(a.owner_id), 'reviewer', app_private.person_json(a.reviewer_id),
    'execution_required', a.execution_required,
    'version_no', (SELECT max(v.version_no) FROM public.app_legal_versions v WHERE v.agreement_id = a.id),
    'on_hold', EXISTS (SELECT 1 FROM public.app_legal_holds x WHERE x.state = 'on' AND (x.agreement_id = a.id OR (a.party_id IS NOT NULL AND x.party_id = a.party_id))),
    'updated_at', a.updated_at, 'version', a.version) $$;

CREATE FUNCTION app_private.legal_agreement_detail(a public.app_legal_agreements) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_actor(); v public.app_legal_versions; c public.app_legal_clearances; e public.app_legal_executions;
  sha text; biz public.app_legal_decision_links; fin public.app_legal_decision_links; private_side boolean; live boolean;
  valid boolean; may_decide boolean;
BEGIN
  v := app_private.legal_current_version(a.id);
  sha := app_private.legal_pack_sha(a.id);
  c := app_private.legal_current_clearance(a.id);
  e := app_private.legal_current_execution(a.id);
  IF v.id IS NOT NULL THEN biz := app_private.legal_current_link(v.id, 'business'); fin := app_private.legal_current_link(v.id, 'finance'); END IF;
  private_side := app_private.legal_staff() OR app_private.legal_holds_key('legal.execution.decide');
  live := a.status <> 'cancelled' AND app_private.workspace_on('legal');
  valid := c.id IS NOT NULL AND c.pack_sha256 = sha AND c.decision IN ('cleared', 'cleared_with_conditions');
  may_decide := live AND a.execution_required AND valid AND biz.id IS NOT NULL AND fin.id IS NOT NULL AND e.id IS NULL
    AND app_private.legal_holds_key('legal.execution.decide');
  RETURN app_private.legal_agreement_json(a) || jsonb_build_object(
    'request', (SELECT jsonb_build_object('id', r.id, 'number', r.number, 'subject', r.subject, 'status', r.status, 'summary', r.summary)
                  FROM public.app_legal_requests r WHERE r.id = a.request_id AND app_private.legal_request_visible(r.id)),
    'handoff', (SELECT app_private.handoff_json(h) FROM public.app_handoffs h WHERE h.id = a.handoff_id),
    'pack', app_private.legal_pack(a.id), 'pack_sha256', sha,
    'versions', coalesce((SELECT jsonb_agg(app_private.legal_version_json(x) ORDER BY x.version_no DESC)
                            FROM public.app_legal_versions x WHERE x.agreement_id = a.id), '[]'::jsonb),
    'issues', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'version_no', v2.version_no, 'clause', i.clause, 'issue', i.issue,
        'severity', i.severity, 'status', i.status, 'resolution', i.resolution, 'raised_by', app_private.person_json(i.raised_by),
        'raised_at', i.raised_at, 'resolved_by', app_private.person_json(i.resolved_by), 'resolved_at', i.resolved_at, 'version', i.version)
        ORDER BY v2.version_no DESC, i.raised_at) FROM public.app_legal_issues i JOIN public.app_legal_versions v2 ON v2.id = i.version_id
       WHERE i.agreement_id = a.id), '[]'::jsonb),
    'clearances', coalesce((SELECT jsonb_agg(app_private.legal_clearance_json(x, sha) ORDER BY x.decided_at DESC)
                              FROM public.app_legal_clearances x WHERE x.agreement_id = a.id), '[]'::jsonb),
    'links', coalesce((SELECT jsonb_agg(app_private.legal_link_json(x) ORDER BY x.recorded_at DESC)
                         FROM public.app_legal_decision_links x WHERE x.agreement_id = a.id), '[]'::jsonb),
    'executions', coalesce((SELECT jsonb_agg(app_private.legal_execution_json(x) ORDER BY x.decided_at DESC)
                              FROM public.app_legal_executions x WHERE x.agreement_id = a.id), '[]'::jsonb),
    'signed_copies', coalesce((SELECT jsonb_agg(app_private.legal_signed_copy_json(x) ORDER BY x.uploaded_at DESC)
                                 FROM public.app_legal_signed_copies x WHERE x.agreement_id = a.id), '[]'::jsonb),
    -- The three badges, each naming its decision and the version it is on.
    'badges', jsonb_build_object(
      'version_no', v.version_no,
      'legal', app_private.legal_clearance_json(c, sha),
      'business', app_private.legal_link_json(biz),
      'finance', app_private.legal_link_json(fin),
      'execution', app_private.legal_execution_json(e)),
    'obligations', coalesce((SELECT jsonb_agg(app_private.legal_obligation_json(o) ORDER BY o.due_on)
                               FROM public.app_legal_obligations o WHERE o.agreement_id = a.id AND app_private.legal_obligation_visible(o.id)), '[]'::jsonb),
    'holds', coalesce((SELECT jsonb_agg(app_private.legal_hold_json(x) ORDER BY x.placed_at DESC) FROM public.app_legal_holds x
                         WHERE x.agreement_id = a.id OR (a.party_id IS NOT NULL AND x.party_id = a.party_id AND x.agreement_id IS NULL)), '[]'::jsonb),
    'files', app_private.legal_files_of('agreement', a.id),
    'notes', CASE WHEN private_side THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'by', app_private.person_json(n.created_by),
      'at', n.created_at) ORDER BY n.created_at) FROM public.app_legal_notes n WHERE n.entity = 'agreement' AND n.entity_id = a.id), '[]'::jsonb) END,
    'history', app_private.legal_history('agreement_id', a.id),
    'can', jsonb_build_object(
      'edit', live AND app_private.legal_holds_key('legal.review'),
      'assign', live AND app_private.legal_holds_key('legal.triage'),
      'add_version', live AND app_private.legal_holds_key('legal.review'),
      'issue', live AND v.id IS NOT NULL AND app_private.legal_holds_key('legal.review'),
      'clear', live AND v.id IS NOT NULL AND app_private.legal_holds_key('legal.clear'),
      'link', live AND v.id IS NOT NULL AND (app_private.legal_holds_key('legal.review') OR app_private.legal_holds_key('legal.clear')),
      'link_business', live AND v.id IS NOT NULL AND (app_private.legal_holds_key('legal.review') OR app_private.legal_holds_key('legal.clear') OR a.owner_id = me),
      'decide', may_decide AND c.decided_by IS DISTINCT FROM me
        AND NOT ((biz.source = 'manual' AND biz.recorded_by = me) OR (fin.source = 'manual' AND fin.recorded_by = me)),
      'decide_blocked', CASE WHEN NOT app_private.legal_holds_key('legal.execution.decide') OR NOT a.execution_required THEN NULL
        WHEN NOT valid THEN 'not_cleared' WHEN biz.id IS NULL OR fin.id IS NULL THEN 'decisions_missing'
        WHEN e.id IS NOT NULL THEN 'already_decided' WHEN c.decided_by = me THEN 'own_clearance'
        WHEN (biz.source = 'manual' AND biz.recorded_by = me) OR (fin.source = 'manual' AND fin.recorded_by = me) THEN 'evidence_by_self' END,
      'add_signed_copy', live AND e.id IS NOT NULL AND e.decision = 'accepted' AND (app_private.legal_holds_key('legal.review')
        OR app_private.legal_holds_key('legal.evidence.verify') OR app_private.legal_holds_key('legal.execution.decide')),
      'verify', live AND app_private.legal_holds_key('legal.evidence.verify'),
      'note', live AND private_side,
      'attach', live AND app_private.legal_holds_key('legal.review'),
      'hold', live AND app_private.legal_holds_key('legal.holds.manage') AND app_private.legal_holds_key('legal.agreements.view'),
      'obligation', live AND app_private.legal_holds_key('legal.obligations.manage'),
      'cancel', live AND app_private.legal_holds_key('legal.clear')));
END $$;

CREATE FUNCTION app_private.legal_matter_json(m public.app_legal_matters, p_detail boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_actor(); lead boolean; j jsonb; live boolean;
BEGIN
  lead := app_private.is_system_owner() OR EXISTS (SELECT 1 FROM public.app_legal_matter_people p
    WHERE p.matter_id = m.id AND p.user_id = me AND p.role = 'lead' AND p.removed_at IS NULL);
  j := jsonb_build_object('id', m.id, 'number', m.number, 'title', m.title, 'kind', m.kind, 'status', m.status,
    'party', app_private.party_label(m.party_id), 'project_id', m.project_id, 'my_role',
    (SELECT p.role FROM public.app_legal_matter_people p WHERE p.matter_id = m.id AND p.user_id = me AND p.removed_at IS NULL),
    'people_count', (SELECT count(*) FROM public.app_legal_matter_people p WHERE p.matter_id = m.id AND p.removed_at IS NULL),
    'updated_at', m.updated_at, 'version', m.version);
  IF NOT p_detail THEN RETURN j; END IF;
  live := m.status = 'open' AND app_private.workspace_on('legal');
  RETURN j || jsonb_build_object('summary', m.summary, 'close_reason', m.close_reason, 'closed_at', m.closed_at,
    'created_by', app_private.person_json(m.created_by), 'created_at', m.created_at,
    'people', coalesce((SELECT jsonb_agg(app_private.person_json(p.user_id) || jsonb_build_object('role', p.role, 'added_at', p.added_at,
        'opens_matters', coalesce(app_private.user_scope(app_private.workspace_of_kind('legal'), p.user_id, 'legal.matters.view'), 'none') <> 'none'
          OR coalesce(app_private.user_scope(app_private.workspace_of_kind('legal'), p.user_id, 'legal.matters.manage'), 'none') <> 'none')
        ORDER BY p.role, p.added_at) FROM public.app_legal_matter_people p WHERE p.matter_id = m.id AND p.removed_at IS NULL), '[]'::jsonb),
    'notes', coalesce((SELECT jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'by', app_private.person_json(n.created_by), 'at', n.created_at)
        ORDER BY n.created_at) FROM public.app_legal_notes n WHERE n.entity = 'matter' AND n.entity_id = m.id), '[]'::jsonb),
    'files', app_private.legal_files_of('matter', m.id),
    'obligations', coalesce((SELECT jsonb_agg(app_private.legal_obligation_json(o) ORDER BY o.due_on)
                               FROM public.app_legal_obligations o WHERE o.matter_id = m.id), '[]'::jsonb),
    'holds', coalesce((SELECT jsonb_agg(app_private.legal_hold_json(x) ORDER BY x.placed_at DESC) FROM public.app_legal_holds x WHERE x.matter_id = m.id), '[]'::jsonb),
    'history', app_private.legal_history('matter_id', m.id),
    -- System owners open every matter (ruling 6); the screen says so.
    'owners_can_open', true,
    'can', jsonb_build_object(
      'edit', live AND lead AND app_private.legal_holds_key('legal.matters.manage'),
      'people', live AND lead AND app_private.legal_holds_key('legal.matters.manage'),
      'note', live, 'attach', live,
      'close', live AND lead AND app_private.legal_holds_key('legal.matters.manage'),
      'hold', live AND app_private.legal_holds_key('legal.holds.manage') AND app_private.legal_holds_key('legal.agreements.view'),
      'obligation', live AND app_private.legal_holds_key('legal.obligations.manage')));
END $$;

CREATE FUNCTION app_private.legal_terms_json(t public.app_legal_standard_terms) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', t.id, 'version_no', t.version_no, 'title', t.title, 'file_id', t.file_id,
    'file_name', (SELECT f.original_name FROM public.files f WHERE f.id = t.file_id), 'sha256', t.sha256, 'note', t.note,
    'status', t.status, 'created_by', app_private.person_json(t.created_by), 'created_at', t.created_at,
    'approved_by', app_private.person_json(t.approved_by), 'approved_at', t.approved_at,
    'retired_by', app_private.person_json(t.retired_by), 'retired_at', t.retired_at, 'retire_reason', t.retire_reason) $$;

-- ---------------------------------------------------------------- Today
CREATE FUNCTION public.app_legal_today() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.today.view'); today date := app_private.gw_today();
  notice integer := coalesce((app_private.legal_settings()->>'obligation_notice_days')::integer, 14);
BEGIN
  RETURN jsonb_build_object('today', today, 'notice_days', notice, 'legal_on', app_private.workspace_on('legal'),
    'system_owner', app_private.is_system_owner(),
    'my_requests', coalesce((SELECT jsonb_agg(app_private.legal_request_json(r) ORDER BY r.updated_at DESC) FROM (
        SELECT * FROM public.app_legal_requests r WHERE r.requester_id = me AND r.status NOT IN ('closed', 'withdrawn')
          AND app_private.legal_request_visible(r.id) ORDER BY r.updated_at DESC LIMIT 20) r), '[]'::jsonb),
    'assigned', coalesce((SELECT jsonb_agg(app_private.legal_request_json(r) ORDER BY r.due_on NULLS LAST, r.created_at) FROM (
        SELECT * FROM public.app_legal_requests r WHERE r.assigned_to = me AND r.status IN ('new', 'needs_info', 'in_review')
          AND app_private.legal_request_visible(r.id) LIMIT 50) r), '[]'::jsonb),
    'reviewing', coalesce((SELECT jsonb_agg(app_private.legal_agreement_json(a) ORDER BY a.updated_at DESC) FROM (
        SELECT * FROM public.app_legal_agreements a WHERE a.reviewer_id = me AND a.status IN ('draft', 'in_review', 'changes_required')
          AND app_private.legal_agreement_visible(a.id) LIMIT 50) a), '[]'::jsonb),
    'to_triage', CASE WHEN app_private.legal_holds_key('legal.triage') THEN jsonb_build_object(
        'requests', (SELECT count(*) FROM public.app_legal_requests r WHERE r.status = 'new' AND r.assigned_to IS NULL),
        'handoffs', (SELECT count(*) FROM public.app_handoffs h JOIN public.app_handoff_types t ON t.key = h.type
                      WHERE t.to_kind = 'legal' AND h.status = 'open' AND app_private.handoff_row_visible(h))) END,
    'to_clear', CASE WHEN app_private.legal_holds_key('legal.clear') THEN coalesce((SELECT jsonb_agg(app_private.legal_agreement_json(a) ORDER BY a.updated_at) FROM (
        SELECT * FROM public.app_legal_agreements a WHERE a.status = 'in_review' AND app_private.legal_agreement_visible(a.id)
          AND EXISTS (SELECT 1 FROM public.app_legal_versions v WHERE v.agreement_id = a.id) LIMIT 50) a), '[]'::jsonb) END,
    'to_sign', CASE WHEN app_private.legal_holds_key('legal.execution.decide') THEN coalesce((SELECT jsonb_agg(app_private.legal_agreement_json(a) ORDER BY a.updated_at) FROM (
        SELECT * FROM public.app_legal_agreements a WHERE a.status = 'cleared' AND a.execution_required AND app_private.legal_agreement_visible(a.id)
          AND (app_private.legal_current_link((app_private.legal_current_version(a.id)).id, 'business')).id IS NOT NULL
          AND (app_private.legal_current_link((app_private.legal_current_version(a.id)).id, 'finance')).id IS NOT NULL LIMIT 50) a), '[]'::jsonb) END,
    'to_verify', CASE WHEN app_private.legal_holds_key('legal.evidence.verify') THEN coalesce((SELECT jsonb_agg(jsonb_build_object(
        'agreement', app_private.legal_agreement_json(a), 'copy', app_private.legal_signed_copy_json(s)) ORDER BY s.uploaded_at)
        FROM public.app_legal_signed_copies s JOIN public.app_legal_agreements a ON a.id = s.agreement_id
       WHERE s.status = 'reconciliation' AND app_private.legal_agreement_visible(a.id)), '[]'::jsonb) END,
    'obligations', coalesce((SELECT jsonb_agg(app_private.legal_obligation_json(o) ORDER BY (o.owner_id = me) DESC, o.due_on) FROM (
        SELECT * FROM public.app_legal_obligations o WHERE o.status = 'open' AND o.due_on <= today + notice
          AND app_private.legal_obligation_visible(o.id) ORDER BY o.due_on LIMIT 50) o), '[]'::jsonb),
    'can', jsonb_build_object('ask', app_private.legal_holds_key('legal.requests.create') AND app_private.workspace_on('legal')));
END $$;

-- ---------------------------------------------------------------- requests
CREATE FUNCTION public.app_legal_requests_list(p_status text[] DEFAULT NULL, p_scope text DEFAULT NULL, p_search text DEFAULT NULL,
  p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require(NULL); q text := app_private.legal_text(p_search, 100);
BEGIN
  IF NOT (app_private.legal_holds_key('legal.requests.view') OR app_private.legal_holds_key('legal.requests.create')) THEN
    RAISE EXCEPTION 'permission_required: legal.requests.view' USING ERRCODE = 'WS403';
  END IF;
  RETURN jsonb_build_object(
    'requests', coalesce((SELECT jsonb_agg(app_private.legal_request_json(r) ORDER BY r.updated_at DESC) FROM (
      SELECT * FROM public.app_legal_requests r
       WHERE app_private.legal_request_visible(r.id)
         AND (p_status IS NULL OR r.status = ANY (p_status))
         AND (p_scope IS NULL OR (p_scope = 'mine' AND r.requester_id = me) OR (p_scope = 'assigned' AND r.assigned_to = me)
              OR (p_scope = 'unassigned' AND r.assigned_to IS NULL AND r.status NOT IN ('closed', 'withdrawn')))
         AND (q IS NULL OR r.number ILIKE '%' || q || '%' OR r.subject ILIKE '%' || q || '%')
       ORDER BY r.updated_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) r), '[]'::jsonb),
    'can', jsonb_build_object('create', app_private.legal_holds_key('legal.requests.create') AND app_private.workspace_on('legal'),
      'triage', app_private.legal_holds_key('legal.triage'), 'staff', app_private.legal_staff()));
END $$;

CREATE FUNCTION public.app_legal_request_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_legal_requests;
BEGIN
  PERFORM app_private.legal_require(NULL);
  SELECT * INTO r FROM public.app_legal_requests WHERE id = p_id;
  IF r.id IS NULL OR NOT app_private.legal_request_visible(r.id) THEN RAISE EXCEPTION 'not_found: request' USING ERRCODE = 'WS404'; END IF;
  RETURN app_private.legal_request_json(r, true);
END $$;

-- Anyone holding legal.requests.create asks Legal. A retry with the same key returns the same request.
CREATE FUNCTION public.app_legal_request_submit(p_fields jsonb, p_request_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.requests.create'); r public.app_legal_requests; f jsonb := coalesce(p_fields, '{}'::jsonb);
  k text := app_private.legal_text(p_request_key, 80); v_kind text := coalesce(nullif(f->>'kind', ''), 'advice');
  v_subject text := app_private.legal_text(f->>'subject', 200); v_question text := app_private.legal_text(f->>'question', 4000);
  v_due date; v_party uuid := app_private.legal_uuid(f->>'party_id'); v_project uuid := app_private.legal_uuid(f->>'project_id');
BEGIN
  PERFORM app_private.legal_require_on();
  IF k IS NULL OR char_length(k) < 8 THEN RAISE EXCEPTION 'request_key_required: a request key of 8 characters or more' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO r FROM public.app_legal_requests WHERE requester_id = me AND request_key = k;
  IF r.id IS NOT NULL THEN RETURN app_private.legal_request_json(r, true) || jsonb_build_object('repeated', true); END IF;
  IF jsonb_typeof(f) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(f) x WHERE x NOT IN ('kind', 'subject', 'question', 'due_on', 'party_id', 'project_id')) THEN
    RAISE EXCEPTION 'unknown_field: kind, subject, question, due_on, party_id, project_id' USING ERRCODE = 'WS422';
  END IF;
  IF v_kind NOT IN ('advice', 'agreement_review', 'dispute', 'other') THEN RAISE EXCEPTION 'invalid_kind: %', v_kind USING ERRCODE = 'WS422'; END IF;
  IF v_subject IS NULL OR char_length(v_subject) < 3 THEN RAISE EXCEPTION 'subject_required: a subject of 3 characters or more' USING ERRCODE = 'WS422'; END IF;
  IF v_question IS NULL OR char_length(v_question) < 3 THEN RAISE EXCEPTION 'question_required: say what Legal should look at' USING ERRCODE = 'WS422'; END IF;
  IF nullif(f->>'due_on', '') IS NOT NULL THEN
    v_due := app_private.legal_date(f->>'due_on');
    IF v_due IS NULL OR v_due < app_private.gw_today() THEN RAISE EXCEPTION 'due_invalid: a date from today on' USING ERRCODE = 'WS422'; END IF;
  END IF;
  IF v_party IS NOT NULL AND NOT app_private.party_exists(v_party) THEN RAISE EXCEPTION 'party_unknown: that party is not on the list' USING ERRCODE = 'WS422'; END IF;
  IF v_project IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records x WHERE x.id = v_project) THEN v_project := NULL; END IF;
  INSERT INTO public.app_legal_requests(number, kind, subject, question, requester_id, request_key, due_on, party_id, project_id, updated_by)
  VALUES ('LR-' || lpad(nextval('public.app_legal_request_seq')::text, 4, '0'), v_kind, v_subject, v_question, me, k, v_due, v_party, v_project, me)
  RETURNING * INTO r;
  PERFORM app_private.legal_log('request', r.id, 'request_submitted', jsonb_build_object('kind', v_kind), NULL, r.id);
  RETURN app_private.legal_request_json(r, true) || jsonb_build_object('repeated', false);
END $$;

-- One door for what happens to a request: assign, ask_info, reply, release, close, withdraw.
CREATE FUNCTION public.app_legal_request_act(p_id uuid, p_version integer, p_action text, p_fields jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require(NULL); r public.app_legal_requests; f jsonb := coalesce(p_fields, '{}'::jsonb); t text;
  who uuid; staff boolean;
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO r FROM public.app_legal_requests WHERE id = p_id FOR UPDATE;
  IF r.id IS NULL OR NOT app_private.legal_request_visible(r.id) THEN RAISE EXCEPTION 'not_found: request' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.legal_stale(r.version, p_version);
  staff := app_private.legal_request_staff(r.id);
  IF r.status IN ('closed', 'withdrawn') THEN RAISE EXCEPTION 'request_closed: this request is closed' USING ERRCODE = 'WS409'; END IF;
  CASE p_action
    WHEN 'assign' THEN
      PERFORM app_private.legal_require('legal.triage');
      who := app_private.legal_uuid(f->>'reviewer_id');
      IF who IS NULL OR coalesce(app_private.user_scope(app_private.workspace_of_kind('legal'), who, 'legal.review'), 'none') = 'none' THEN
        RAISE EXCEPTION 'reviewer_invalid: choose someone who holds the review permission' USING ERRCODE = 'WS422';
      END IF;
      UPDATE public.app_legal_requests SET assigned_to = who, status = CASE WHEN status = 'new' THEN 'in_review' ELSE status END
       WHERE id = r.id RETURNING * INTO r;
      IF r.agreement_id IS NOT NULL THEN
        UPDATE public.app_legal_agreements SET reviewer_id = who WHERE id = r.agreement_id AND reviewer_id IS DISTINCT FROM who;
        PERFORM app_private.legal_agreement_touch(r.agreement_id);
      END IF;
      PERFORM app_private.legal_log('request', r.id, 'request_assigned', jsonb_build_object('reviewer', who), NULL, r.id, r.agreement_id);
    WHEN 'ask_info' THEN
      IF NOT (app_private.legal_holds_key('legal.triage') OR (app_private.legal_holds_key('legal.review') AND r.assigned_to = me)) THEN
        RAISE EXCEPTION 'permission_required: legal.triage' USING ERRCODE = 'WS403';
      END IF;
      IF r.status NOT IN ('new', 'in_review') THEN RAISE EXCEPTION 'request_state: not while it is %', r.status USING ERRCODE = 'WS409'; END IF;
      t := app_private.legal_text(f->>'question', 2000);
      IF t IS NULL OR char_length(t) < 3 THEN RAISE EXCEPTION 'question_required: say what is missing' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_legal_requests SET status = 'needs_info', info_question = t, info_reply = NULL WHERE id = r.id RETURNING * INTO r;
      PERFORM app_private.legal_log('request', r.id, 'info_requested', '{}'::jsonb, NULL, r.id);
    WHEN 'reply' THEN
      IF r.requester_id <> me THEN RAISE EXCEPTION 'permission_required: the requester replies' USING ERRCODE = 'WS403'; END IF;
      IF r.status <> 'needs_info' THEN RAISE EXCEPTION 'request_state: Legal has not asked for anything' USING ERRCODE = 'WS409'; END IF;
      t := app_private.legal_text(f->>'reply', 4000);
      IF t IS NULL OR char_length(t) < 1 THEN RAISE EXCEPTION 'reply_required: write the answer' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_legal_requests SET status = CASE WHEN assigned_to IS NULL THEN 'new' ELSE 'in_review' END, info_reply = t
       WHERE id = r.id RETURNING * INTO r;
      PERFORM app_private.legal_log('request', r.id, 'info_given', '{}'::jsonb, NULL, r.id);
    WHEN 'release' THEN
      IF NOT (staff AND ((app_private.legal_holds_key('legal.review') AND r.assigned_to = me) OR app_private.legal_holds_key('legal.clear'))) THEN
        RAISE EXCEPTION 'permission_required: legal.review' USING ERRCODE = 'WS403';
      END IF;
      t := app_private.legal_text(f->>'summary', 4000);
      IF t IS NULL OR char_length(t) < 3 THEN RAISE EXCEPTION 'summary_required: write what the requester may read' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_legal_requests SET status = 'answered', summary = t, summary_released_by = me, summary_released_at = now()
       WHERE id = r.id RETURNING * INTO r;
      PERFORM app_private.legal_log('request', r.id, 'summary_released', '{}'::jsonb, NULL, r.id);
    WHEN 'close' THEN
      IF NOT (app_private.legal_holds_key('legal.triage') OR app_private.legal_holds_key('legal.clear')) THEN
        RAISE EXCEPTION 'permission_required: legal.triage' USING ERRCODE = 'WS403';
      END IF;
      t := app_private.legal_text(f->>'reason', 500);
      IF t IS NULL OR char_length(t) < 3 THEN RAISE EXCEPTION 'reason_required: say why it is closed' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_legal_requests SET status = 'closed', close_reason = t, closed_by = me, closed_at = now() WHERE id = r.id RETURNING * INTO r;
      PERFORM app_private.legal_log('request', r.id, 'request_closed', '{}'::jsonb, t, r.id);
    WHEN 'withdraw' THEN
      IF r.requester_id <> me THEN RAISE EXCEPTION 'permission_required: the requester withdraws' USING ERRCODE = 'WS403'; END IF;
      IF r.handoff_id IS NOT NULL THEN RAISE EXCEPTION 'request_from_handoff: withdraw it in the workspace that sent it' USING ERRCODE = 'WS409'; END IF;
      IF r.status = 'answered' THEN RAISE EXCEPTION 'request_state: it has been answered' USING ERRCODE = 'WS409'; END IF;
      t := app_private.legal_text(f->>'reason', 500);
      IF t IS NULL OR char_length(t) < 3 THEN RAISE EXCEPTION 'reason_required: say why it is withdrawn' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_legal_requests SET status = 'withdrawn', close_reason = t, closed_by = me, closed_at = now() WHERE id = r.id RETURNING * INTO r;
      PERFORM app_private.legal_log('request', r.id, 'request_withdrawn', '{}'::jsonb, t, r.id);
    ELSE RAISE EXCEPTION 'invalid_action: %', p_action USING ERRCODE = 'WS422';
  END CASE;
  UPDATE public.app_legal_requests SET version = version + 1, updated_by = me, updated_at = now() WHERE id = r.id RETURNING * INTO r;
  RETURN app_private.legal_request_json(r, true);
END $$;

-- ---------------------------------------------------------------- intake of handoffs to Legal
-- Taking on a handoff makes a request (its requester is the sender) and an agreement; a newer
-- version of the same source joins the request already working on it, and the agreement goes
-- back to review. The file the sender put in the handoff is kept as the request's origin file.
CREATE FUNCTION public.app_legal_intake(p_handoff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.triage'); h public.app_handoffs; t public.app_handoff_types; r public.app_legal_requests;
  a public.app_legal_agreements; pl jsonb; v_kind text; v_exec boolean; v_title text; v_party uuid; v_file uuid; joined boolean := false;
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff FOR UPDATE;
  -- D-6: taking on a new handoff needs the receiving key at 'all'.
  IF h.id IS NULL OR NOT app_private.handoff_visible(h.type) OR NOT app_private.handoff_row_visible(h) THEN
    RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404';
  END IF;
  SELECT * INTO t FROM public.app_handoff_types WHERE key = h.type;
  IF t.to_kind <> 'legal' THEN RAISE EXCEPTION 'handoff_not_for_legal: %', h.type USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO r FROM public.app_legal_requests WHERE handoff_id = h.id;
  IF r.id IS NOT NULL THEN RETURN app_private.legal_request_json(r, true) || jsonb_build_object('repeated', true); END IF;
  IF h.status <> 'open' THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  pl := h.payload;
  v_kind := CASE h.type WHEN 'pm_agreement_review' THEN 'management_agreement' WHEN 'hr_terms_review' THEN 'employment_terms'
    WHEN 'proc_legal' THEN CASE WHEN pl ? 'agreement_id' THEN 'supplier_agreement' ELSE 'order_terms' END ELSE 'other' END;
  v_exec := v_kind IN ('management_agreement', 'supplier_agreement', 'other');
  v_title := coalesce(app_private.legal_text(pl->>'title', 200), app_private.legal_text(pl->>'number', 200),
    app_private.legal_text(pl->>'order_number', 200), app_private.legal_text(pl->>'agreement_number', 200),
    upper(left(h.source_id::text, 8)));
  IF char_length(v_title) < 3 THEN v_title := v_title || ' · ' || upper(left(h.source_id::text, 8)); END IF;
  v_party := app_private.legal_uuid(coalesce(pl->>'supplier_party_id', pl->>'party_id'));
  IF v_party IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_parties p WHERE p.id = v_party) THEN v_party := NULL; END IF;

  SELECT * INTO r FROM public.app_legal_requests x
   WHERE x.origin_table = h.source_table AND x.origin_id = h.source_id AND x.status NOT IN ('closed', 'withdrawn')
   ORDER BY x.created_at DESC LIMIT 1 FOR UPDATE;
  IF r.id IS NULL THEN
    INSERT INTO public.app_legal_requests(number, kind, subject, question, origin_kind, origin_table, origin_id, origin_version, handoff_id,
      party_id, requester_id, status, updated_by)
    VALUES ('LR-' || lpad(nextval('public.app_legal_request_seq')::text, 4, '0'), 'agreement_review', v_title,
      coalesce(app_private.legal_text(pl->>'question', 4000), app_private.legal_text(pl->>'note', 4000), t.label_ar || ' / ' || t.label_en),
      t.from_kind, h.source_table, h.source_id, h.source_version, h.id, v_party, coalesce(h.opened_by, me), 'new', me)
    RETURNING * INTO r;
    INSERT INTO public.app_legal_agreements(number, title, kind, party_id, request_id, origin_kind, origin_table, origin_id, origin_version,
      handoff_id, owner_id, execution_required, status, created_by, updated_by)
    VALUES ('LA-' || lpad(nextval('public.app_legal_agreement_seq')::text, 4, '0'), v_title, v_kind, v_party, r.id, t.from_kind,
      h.source_table, h.source_id, h.source_version, h.id, h.opened_by, v_exec, 'draft', me, me)
    RETURNING * INTO a;
    UPDATE public.app_legal_requests SET agreement_id = a.id WHERE id = r.id RETURNING * INTO r;
    PERFORM app_private.legal_log('request', r.id, 'handoff_taken_on', jsonb_build_object('handoff', h.id, 'type', h.type,
      'source_version', h.source_version), NULL, r.id, a.id);
  ELSE
    joined := true;
    UPDATE public.app_legal_requests SET handoff_id = h.id, origin_version = h.source_version,
      status = CASE WHEN assigned_to IS NULL THEN 'new' ELSE 'in_review' END, version = version + 1, updated_by = me, updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
    IF r.agreement_id IS NOT NULL THEN
      UPDATE public.app_legal_agreements SET handoff_id = h.id, origin_version = h.source_version,
        party_id = coalesce(v_party, party_id), status = CASE WHEN status = 'cancelled' THEN 'draft' ELSE status END
       WHERE id = r.agreement_id;
      PERFORM app_private.legal_void_stale(r.agreement_id, 'newer_source_version');
      PERFORM app_private.legal_agreement_touch(r.agreement_id);
    END IF;
    PERFORM app_private.legal_log('request', r.id, 'handoff_newer_version', jsonb_build_object('handoff', h.id, 'type', h.type,
      'source_version', h.source_version), NULL, r.id, r.agreement_id);
  END IF;
  v_file := app_private.legal_uuid(coalesce(pl->>'terms_file_id', pl->>'file_id'));
  IF v_file IS NOT NULL AND EXISTS (SELECT 1 FROM public.files x WHERE x.id = v_file) THEN
    PERFORM set_config('app.legal_origin_file', v_file::text, true);
    PERFORM app_private.legal_attach('request', r.id, v_file, 'origin');
    PERFORM set_config('app.legal_origin_file', '', true);
  END IF;
  PERFORM app_private.handoff_accept(h.id, 'app_legal_requests', r.id);
  RETURN app_private.legal_request_json(r, true) || jsonb_build_object('repeated', false, 'joined', joined);
END $$;

-- A handoff that is not Legal's to answer (a malformed or misdirected one) is refused with a reason.
CREATE FUNCTION public.app_legal_intake_refuse(p_handoff uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.triage'); h public.app_handoffs; why text := app_private.legal_text(p_reason, 500);
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff;
  IF h.id IS NULL OR NOT app_private.handoff_visible(h.type) OR NOT app_private.handoff_row_visible(h)
     OR (SELECT to_kind FROM public.app_handoff_types WHERE key = h.type) <> 'legal' THEN
    RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404';
  END IF;
  IF why IS NULL OR char_length(why) < 3 THEN RAISE EXCEPTION 'reason_required: say why Legal does not take it on' USING ERRCODE = 'WS422'; END IF;
  h := app_private.handoff_refuse(h.id, 'not_for_legal', why);
  PERFORM app_private.legal_log('handoff', h.id, 'handoff_refused', jsonb_build_object('type', h.type), why);
  RETURN app_private.handoff_json(h);
END $$;

-- ---------------------------------------------------------------- agreements
CREATE FUNCTION public.app_legal_agreements_list(p_status text[] DEFAULT NULL, p_search text DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.agreements.view'); q text := app_private.legal_text(p_search, 100);
BEGIN
  RETURN jsonb_build_object(
    'agreements', coalesce((SELECT jsonb_agg(app_private.legal_agreement_json(a) ORDER BY a.updated_at DESC) FROM (
      SELECT * FROM public.app_legal_agreements a
       WHERE app_private.legal_agreement_visible(a.id) AND (p_status IS NULL OR a.status = ANY (p_status))
         AND (q IS NULL OR a.number ILIKE '%' || q || '%' OR a.title ILIKE '%' || q || '%' OR a.counterparty ILIKE '%' || q || '%'
              OR EXISTS (SELECT 1 FROM public.app_parties p WHERE p.id = a.party_id AND (p.name_ar ILIKE '%' || q || '%' OR p.name_en ILIKE '%' || q || '%')))
       ORDER BY a.updated_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) a), '[]'::jsonb),
    'holds', CASE WHEN app_private.legal_holds_key('legal.holds.manage') THEN coalesce((SELECT jsonb_agg(app_private.legal_hold_json(x) ORDER BY x.placed_at DESC)
      FROM public.app_legal_holds x WHERE x.state = 'on' AND (x.matter_id IS NULL OR app_private.legal_matter_visible(x.matter_id))), '[]'::jsonb) END,
    'can', jsonb_build_object('create', app_private.legal_holds_key('legal.review') AND app_private.workspace_on('legal'),
      'hold', app_private.legal_holds_key('legal.holds.manage') AND app_private.workspace_on('legal')));
END $$;

CREATE FUNCTION public.app_legal_agreement_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a public.app_legal_agreements;
BEGIN
  PERFORM app_private.legal_require(NULL);
  SELECT * INTO a FROM public.app_legal_agreements WHERE id = p_id;
  IF a.id IS NULL OR NOT app_private.legal_agreement_visible(a.id) THEN RAISE EXCEPTION 'not_found: agreement' USING ERRCODE = 'WS404'; END IF;
  RETURN app_private.legal_agreement_detail(a);
END $$;

-- Add (p_id NULL, with a request key) or change an agreement. A change of the other side
-- returns it to review. Assigning the reviewer is triage's; cancelling is the clearer's.
CREATE FUNCTION public.app_legal_agreement_save(p_id uuid, p_version integer, p_fields jsonb, p_request_key text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require(NULL); a public.app_legal_agreements; r public.app_legal_requests; f jsonb := coalesce(p_fields, '{}'::jsonb);
  k text := app_private.legal_text(p_request_key, 80); v_party uuid; v_owner uuid; v_reviewer uuid; v_title text; v_kind text;
  party_changed boolean := false; changed text[] := '{}';
BEGIN
  PERFORM app_private.legal_require_on();
  IF jsonb_typeof(f) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(f) x WHERE x NOT IN
      ('title', 'kind', 'party_id', 'counterparty', 'request_id', 'owner_id', 'reviewer_id', 'execution_required', 'cancel_reason')) THEN
    RAISE EXCEPTION 'unknown_field: title, kind, party_id, counterparty, request_id, owner_id, reviewer_id, execution_required, cancel_reason' USING ERRCODE = 'WS422';
  END IF;
  IF f ? 'party_id' THEN
    v_party := app_private.legal_uuid(f->>'party_id');
    IF nullif(f->>'party_id', '') IS NOT NULL AND (v_party IS NULL OR NOT app_private.party_exists(v_party)) THEN
      RAISE EXCEPTION 'party_unknown: that party is not on the list' USING ERRCODE = 'WS422';
    END IF;
  END IF;
  IF f ? 'owner_id' AND nullif(f->>'owner_id', '') IS NOT NULL THEN
    v_owner := app_private.legal_uuid(f->>'owner_id');
    IF v_owner IS NULL OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_owner AND u.is_active) THEN
      RAISE EXCEPTION 'person_unknown: choose an active person' USING ERRCODE = 'WS422';
    END IF;
  END IF;
  IF p_id IS NULL THEN
    PERFORM app_private.legal_require('legal.review');
    IF k IS NULL OR char_length(k) < 8 THEN RAISE EXCEPTION 'request_key_required: a request key of 8 characters or more' USING ERRCODE = 'WS422'; END IF;
    SELECT * INTO a FROM public.app_legal_agreements WHERE created_by = me AND request_key = k;
    IF a.id IS NOT NULL THEN RETURN app_private.legal_agreement_detail(a) || jsonb_build_object('repeated', true); END IF;
    v_title := app_private.legal_text(f->>'title', 200);
    v_kind := coalesce(nullif(f->>'kind', ''), 'other');
    IF v_title IS NULL OR char_length(v_title) < 3 THEN RAISE EXCEPTION 'title_required: a title of 3 characters or more' USING ERRCODE = 'WS422'; END IF;
    IF v_kind NOT IN ('supplier_agreement', 'management_agreement', 'employment_terms', 'order_terms', 'nda', 'service', 'other') THEN
      RAISE EXCEPTION 'invalid_kind: %', v_kind USING ERRCODE = 'WS422';
    END IF;
    IF nullif(f->>'request_id', '') IS NOT NULL THEN
      SELECT * INTO r FROM public.app_legal_requests WHERE id = app_private.legal_uuid(f->>'request_id') FOR UPDATE;
      IF r.id IS NULL OR NOT app_private.legal_request_staff(r.id) THEN RAISE EXCEPTION 'not_found: request' USING ERRCODE = 'WS404'; END IF;
      IF r.agreement_id IS NOT NULL THEN RAISE EXCEPTION 'request_has_agreement: this request already has its agreement' USING ERRCODE = 'WS409'; END IF;
    END IF;
    INSERT INTO public.app_legal_agreements(number, title, kind, party_id, counterparty, request_id, owner_id, reviewer_id, execution_required,
      request_key, created_by, updated_by)
    VALUES ('LA-' || lpad(nextval('public.app_legal_agreement_seq')::text, 4, '0'), v_title, v_kind, v_party,
      app_private.legal_text(f->>'counterparty', 200), r.id, coalesce(v_owner, r.requester_id, me), me,
      coalesce((f->>'execution_required')::boolean, v_kind NOT IN ('order_terms', 'employment_terms')), k, me, me)
    RETURNING * INTO a;
    IF r.id IS NOT NULL THEN
      UPDATE public.app_legal_requests SET agreement_id = a.id, version = version + 1, updated_by = me, updated_at = now() WHERE id = r.id;
    END IF;
    PERFORM app_private.legal_log('agreement', a.id, 'agreement_created', jsonb_build_object('kind', v_kind), NULL, r.id, a.id);
    RETURN app_private.legal_agreement_detail(app_private.legal_agreement_touch(a.id)) || jsonb_build_object('repeated', false);
  END IF;

  SELECT * INTO a FROM public.app_legal_agreements WHERE id = p_id FOR UPDATE;
  IF a.id IS NULL OR NOT app_private.legal_agreement_visible(a.id) THEN RAISE EXCEPTION 'not_found: agreement' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.legal_stale(a.version, p_version);
  IF a.status = 'cancelled' THEN RAISE EXCEPTION 'agreement_cancelled: this agreement was cancelled' USING ERRCODE = 'WS409'; END IF;
  IF f ? 'cancel_reason' THEN
    PERFORM app_private.legal_require('legal.clear');
    IF app_private.legal_text(f->>'cancel_reason', 500) IS NULL OR char_length(btrim(f->>'cancel_reason')) < 3 THEN
      RAISE EXCEPTION 'reason_required: say why it is cancelled' USING ERRCODE = 'WS422';
    END IF;
    UPDATE public.app_legal_agreements SET status = 'cancelled', cancel_reason = app_private.legal_text(f->>'cancel_reason', 500) WHERE id = a.id;
    PERFORM app_private.legal_log('agreement', a.id, 'agreement_cancelled', '{}'::jsonb, f->>'cancel_reason', a.request_id, a.id);
    RETURN app_private.legal_agreement_detail(app_private.legal_agreement_touch(a.id));
  END IF;
  IF f ? 'reviewer_id' THEN
    PERFORM app_private.legal_require('legal.triage');
    v_reviewer := app_private.legal_uuid(f->>'reviewer_id');
    IF v_reviewer IS NULL OR coalesce(app_private.user_scope(app_private.workspace_of_kind('legal'), v_reviewer, 'legal.review'), 'none') = 'none' THEN
      RAISE EXCEPTION 'reviewer_invalid: choose someone who holds the review permission' USING ERRCODE = 'WS422';
    END IF;
    IF v_reviewer IS DISTINCT FROM a.reviewer_id THEN changed := array_append(changed, 'reviewer_id'); END IF;
    UPDATE public.app_legal_agreements SET reviewer_id = v_reviewer WHERE id = a.id;
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(f) x WHERE x NOT IN ('reviewer_id')) THEN
    PERFORM app_private.legal_require('legal.review');
    IF f ? 'title' THEN
      v_title := app_private.legal_text(f->>'title', 200);
      IF v_title IS NULL OR char_length(v_title) < 3 THEN RAISE EXCEPTION 'title_required: a title of 3 characters or more' USING ERRCODE = 'WS422'; END IF;
      IF v_title IS DISTINCT FROM a.title THEN changed := array_append(changed, 'title'); END IF;
      UPDATE public.app_legal_agreements SET title = v_title WHERE id = a.id;
    END IF;
    IF f ? 'kind' THEN
      v_kind := f->>'kind';
      IF v_kind NOT IN ('supplier_agreement', 'management_agreement', 'employment_terms', 'order_terms', 'nda', 'service', 'other') THEN
        RAISE EXCEPTION 'invalid_kind: %', v_kind USING ERRCODE = 'WS422';
      END IF;
      IF v_kind IS DISTINCT FROM a.kind THEN changed := array_append(changed, 'kind'); END IF;
      UPDATE public.app_legal_agreements SET kind = v_kind WHERE id = a.id;
    END IF;
    IF f ? 'party_id' OR f ? 'counterparty' THEN
      IF (f ? 'party_id' AND v_party IS DISTINCT FROM a.party_id)
         OR (f ? 'counterparty' AND app_private.legal_text(f->>'counterparty', 200) IS DISTINCT FROM a.counterparty) THEN
        party_changed := true; changed := array_append(changed, 'party');
      END IF;
      UPDATE public.app_legal_agreements SET party_id = CASE WHEN f ? 'party_id' THEN v_party ELSE party_id END,
        counterparty = CASE WHEN f ? 'counterparty' THEN app_private.legal_text(f->>'counterparty', 200) ELSE counterparty END
       WHERE id = a.id;
    END IF;
    IF f ? 'owner_id' THEN
      IF v_owner IS DISTINCT FROM a.owner_id THEN changed := array_append(changed, 'owner_id'); END IF;
      UPDATE public.app_legal_agreements SET owner_id = v_owner WHERE id = a.id;
    END IF;
    IF f ? 'execution_required' THEN
      IF jsonb_typeof(f->'execution_required') <> 'boolean' THEN RAISE EXCEPTION 'invalid_fields: execution_required is true or false' USING ERRCODE = 'WS422'; END IF;
      IF (f->>'execution_required')::boolean IS DISTINCT FROM a.execution_required THEN changed := array_append(changed, 'execution_required'); END IF;
      UPDATE public.app_legal_agreements SET execution_required = (f->>'execution_required')::boolean WHERE id = a.id;
    END IF;
  END IF;
  IF party_changed THEN PERFORM app_private.legal_void_stale(a.id, 'party_changed'); END IF;
  PERFORM app_private.legal_log('agreement', a.id, 'agreement_changed', jsonb_build_object('changed', to_jsonb(changed)), NULL, a.request_id, a.id);
  RETURN app_private.legal_agreement_detail(app_private.legal_agreement_touch(a.id));
END $$;

-- A new numbered version (and optionally its redline against an earlier one). It voids the
-- clearance and the signatory's decision on the earlier version for signing; their history stays.
CREATE FUNCTION public.app_legal_version_add(p_agreement uuid, p_version integer, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.review'); a public.app_legal_agreements; v public.app_legal_versions;
  last public.app_legal_versions; f jsonb := coalesce(p_fields, '{}'::jsonb); v_file uuid := app_private.legal_uuid(f->>'file_id');
  v_sha text := app_private.legal_sha(f->>'sha256'); v_redline uuid := app_private.legal_uuid(f->>'redline_file_id');
  v_base integer; v_amounts jsonb;
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO a FROM public.app_legal_agreements WHERE id = p_agreement FOR UPDATE;
  IF a.id IS NULL OR NOT app_private.legal_agreement_visible(a.id) THEN RAISE EXCEPTION 'not_found: agreement' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.legal_stale(a.version, p_version);
  IF a.status = 'cancelled' THEN RAISE EXCEPTION 'agreement_cancelled: this agreement was cancelled' USING ERRCODE = 'WS409'; END IF;
  IF v_file IS NULL THEN RAISE EXCEPTION 'file_required: choose the version''s file' USING ERRCODE = 'WS422'; END IF;
  IF v_sha IS NULL THEN RAISE EXCEPTION 'fingerprint_required: the file''s SHA-256 fingerprint' USING ERRCODE = 'WS422'; END IF;
  last := app_private.legal_current_version(a.id);
  IF last.id IS NOT NULL AND last.sha256 = v_sha AND last.file_id = v_file THEN
    RETURN app_private.legal_agreement_detail(a) || jsonb_build_object('repeated', true);
  END IF;
  IF nullif(f->>'base_version_no', '') IS NOT NULL THEN
    v_base := (f->>'base_version_no')::integer;
    IF NOT EXISTS (SELECT 1 FROM public.app_legal_versions x WHERE x.agreement_id = a.id AND x.version_no = v_base) THEN
      RAISE EXCEPTION 'base_version_unknown: the redline must be against an earlier version' USING ERRCODE = 'WS422';
    END IF;
  END IF;
  IF v_redline IS NOT NULL AND v_base IS NULL THEN v_base := last.version_no; END IF;
  v_amounts := app_private.legal_amounts(f->'amounts');
  INSERT INTO public.app_legal_versions(agreement_id, version_no, file_id, sha256, base_version_no, redline_file_id, amounts, note, uploaded_by)
  VALUES (a.id, coalesce(last.version_no, 0) + 1, v_file, v_sha, v_base, v_redline, v_amounts, app_private.legal_text(f->>'note', 1000), me)
  RETURNING * INTO v;
  PERFORM app_private.legal_attach('version', v.id, v_file, 'version', v_sha);
  IF v_redline IS NOT NULL THEN PERFORM app_private.legal_attach('version', v.id, v_redline, 'redline', app_private.legal_sha(f->>'redline_sha256')); END IF;
  PERFORM app_private.legal_void_stale(a.id, 'new_version');
  UPDATE public.app_legal_requests SET status = 'in_review', version = version + 1, updated_by = me, updated_at = now()
   WHERE id = a.request_id AND status = 'new';
  PERFORM app_private.legal_log('agreement', a.id, 'version_added', jsonb_build_object('version_no', v.version_no, 'sha256', v_sha,
    'base_version_no', v_base, 'amounts', v_amounts), NULL, a.request_id, a.id);
  RETURN app_private.legal_agreement_detail(app_private.legal_agreement_touch(a.id)) || jsonb_build_object('repeated', false);
END $$;

-- An annex on the current version, or its removal. Either changes the pack: back to review.
CREATE FUNCTION public.app_legal_annex_set(p_agreement uuid, p_version integer, p_file uuid, p_sha256 text, p_remove boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.review'); a public.app_legal_agreements; v public.app_legal_versions; x public.app_legal_files;
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO a FROM public.app_legal_agreements WHERE id = p_agreement FOR UPDATE;
  IF a.id IS NULL OR NOT app_private.legal_agreement_visible(a.id) THEN RAISE EXCEPTION 'not_found: agreement' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.legal_stale(a.version, p_version);
  IF a.status = 'cancelled' THEN RAISE EXCEPTION 'agreement_cancelled: this agreement was cancelled' USING ERRCODE = 'WS409'; END IF;
  v := app_private.legal_current_version(a.id);
  IF v.id IS NULL THEN RAISE EXCEPTION 'version_required: add the agreement''s first version' USING ERRCODE = 'WS409'; END IF;
  IF coalesce(p_remove, false) THEN
    SELECT * INTO x FROM public.app_legal_files f WHERE f.entity = 'version' AND f.entity_id = v.id AND f.kind = 'annex'
       AND f.file_id = p_file AND f.removed_at IS NULL;
    IF x.id IS NULL THEN RAISE EXCEPTION 'not_found: annex' USING ERRCODE = 'WS404'; END IF;
    UPDATE public.app_legal_files SET removed_by = me, removed_at = now() WHERE id = x.id;
    PERFORM app_private.legal_log('agreement', a.id, 'annex_removed', jsonb_build_object('version_no', v.version_no, 'sha256', x.sha256), NULL, a.request_id, a.id);
  ELSE
    IF app_private.legal_sha(p_sha256) IS NULL THEN RAISE EXCEPTION 'fingerprint_required: the file''s SHA-256 fingerprint' USING ERRCODE = 'WS422'; END IF;
    x := app_private.legal_attach('version', v.id, p_file, 'annex', p_sha256);
    PERFORM app_private.legal_log('agreement', a.id, 'annex_added', jsonb_build_object('version_no', v.version_no, 'sha256', x.sha256), NULL, a.request_id, a.id);
  END IF;
  PERFORM app_private.legal_void_stale(a.id, 'annex_changed');
  RETURN app_private.legal_agreement_detail(app_private.legal_agreement_touch(a.id));
END $$;

-- A clause issue on the current version, or its resolution.
CREATE FUNCTION public.app_legal_issue_save(p_agreement uuid, p_version integer, p_issue uuid, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.review'); a public.app_legal_agreements; v public.app_legal_versions; i public.app_legal_issues;
  f jsonb := coalesce(p_fields, '{}'::jsonb); v_status text; v_sev text;
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO a FROM public.app_legal_agreements WHERE id = p_agreement FOR UPDATE;
  IF a.id IS NULL OR NOT app_private.legal_agreement_visible(a.id) THEN RAISE EXCEPTION 'not_found: agreement' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.legal_stale(a.version, p_version);
  v := app_private.legal_current_version(a.id);
  IF v.id IS NULL THEN RAISE EXCEPTION 'version_required: add the agreement''s first version' USING ERRCODE = 'WS409'; END IF;
  v_sev := coalesce(nullif(f->>'severity', ''), 'medium');
  v_status := coalesce(nullif(f->>'status', ''), 'open');
  IF v_sev NOT IN ('low', 'medium', 'high') THEN RAISE EXCEPTION 'invalid_fields: severity is low, medium or high' USING ERRCODE = 'WS422'; END IF;
  IF v_status NOT IN ('open', 'resolved', 'accepted_risk') THEN RAISE EXCEPTION 'invalid_status: %', v_status USING ERRCODE = 'WS422'; END IF;
  IF v_status <> 'open' AND app_private.legal_text(f->>'resolution', 2000) IS NULL THEN
    RAISE EXCEPTION 'resolution_required: say how it was resolved or why the risk is accepted' USING ERRCODE = 'WS422';
  END IF;
  IF p_issue IS NULL THEN
    IF app_private.legal_text(f->>'clause', 120) IS NULL OR coalesce(char_length(app_private.legal_text(f->>'issue', 2000)), 0) < 3 THEN
      RAISE EXCEPTION 'issue_required: the clause and the issue' USING ERRCODE = 'WS422';
    END IF;
    INSERT INTO public.app_legal_issues(agreement_id, version_id, clause, issue, severity, status, resolution, raised_by, resolved_by, resolved_at)
    VALUES (a.id, v.id, app_private.legal_text(f->>'clause', 120), app_private.legal_text(f->>'issue', 2000), v_sev, v_status,
      app_private.legal_text(f->>'resolution', 2000), me, CASE WHEN v_status <> 'open' THEN me END, CASE WHEN v_status <> 'open' THEN now() END)
    RETURNING * INTO i;
    PERFORM app_private.legal_log('agreement', a.id, 'issue_raised', jsonb_build_object('issue', i.id, 'clause', i.clause, 'severity', v_sev,
      'version_no', v.version_no), NULL, a.request_id, a.id);
  ELSE
    SELECT * INTO i FROM public.app_legal_issues WHERE id = p_issue AND agreement_id = a.id FOR UPDATE;
    IF i.id IS NULL THEN RAISE EXCEPTION 'not_found: issue' USING ERRCODE = 'WS404'; END IF;
    IF i.version_id <> v.id THEN RAISE EXCEPTION 'issue_on_old_version: raise it again on the current version' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_legal_issues SET severity = v_sev, status = v_status,
      clause = coalesce(app_private.legal_text(f->>'clause', 120), clause), issue = coalesce(app_private.legal_text(f->>'issue', 2000), issue),
      resolution = app_private.legal_text(f->>'resolution', 2000),
      resolved_by = CASE WHEN v_status <> 'open' THEN me END, resolved_at = CASE WHEN v_status <> 'open' THEN now() END, version = version + 1
     WHERE id = i.id RETURNING * INTO i;
    PERFORM app_private.legal_log('agreement', a.id, 'issue_changed', jsonb_build_object('issue', i.id, 'status', v_status), NULL, a.request_id, a.id);
  END IF;
  RETURN app_private.legal_agreement_detail(app_private.legal_agreement_touch(a.id));
END $$;

-- Legal's decision on the exact pack the clearer saw (p_pack_sha256). It supersedes the last
-- decision and answers the handoff the agreement came from.
CREATE FUNCTION public.app_legal_clear(p_agreement uuid, p_version integer, p_pack_sha256 text, p_decision text,
  p_conditions text DEFAULT NULL, p_notes text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.clear'); a public.app_legal_agreements; v public.app_legal_versions;
  c public.app_legal_clearances; prev public.app_legal_clearances; sha text; v_cond text := app_private.legal_text(p_conditions, 2000);
  v_notes text := app_private.legal_text(p_notes, 2000);
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO a FROM public.app_legal_agreements WHERE id = p_agreement FOR UPDATE;
  IF a.id IS NULL OR NOT app_private.legal_agreement_visible(a.id) THEN RAISE EXCEPTION 'not_found: agreement' USING ERRCODE = 'WS404'; END IF;
  IF a.status = 'cancelled' THEN RAISE EXCEPTION 'agreement_cancelled: this agreement was cancelled' USING ERRCODE = 'WS409'; END IF;
  v := app_private.legal_current_version(a.id);
  IF v.id IS NULL THEN RAISE EXCEPTION 'version_required: add the agreement''s first version' USING ERRCODE = 'WS409'; END IF;
  sha := app_private.legal_pack_sha(a.id);
  prev := app_private.legal_current_clearance(a.id);
  IF prev.id IS NOT NULL AND prev.pack_sha256 = sha AND prev.decision = p_decision AND prev.conditions IS NOT DISTINCT FROM v_cond
     AND prev.notes IS NOT DISTINCT FROM v_notes AND prev.decided_by = me THEN
    RETURN app_private.legal_agreement_detail(a) || jsonb_build_object('repeated', true);
  END IF;
  PERFORM app_private.legal_stale(a.version, p_version);
  IF app_private.legal_sha(p_pack_sha256) IS DISTINCT FROM sha THEN
    RAISE EXCEPTION 'pack_changed: the version, annexes or other side changed; open it again' USING ERRCODE = 'WS409';
  END IF;
  IF p_decision NOT IN ('cleared', 'cleared_with_conditions', 'changes_required') THEN RAISE EXCEPTION 'invalid_decision: %', p_decision USING ERRCODE = 'WS422'; END IF;
  IF p_decision = 'cleared_with_conditions' AND (v_cond IS NULL OR char_length(v_cond) < 3) THEN
    RAISE EXCEPTION 'conditions_required: write the conditions' USING ERRCODE = 'WS422';
  END IF;
  IF p_decision = 'changes_required' AND (v_notes IS NULL OR char_length(v_notes) < 3) THEN
    RAISE EXCEPTION 'notes_required: say what must change' USING ERRCODE = 'WS422';
  END IF;
  IF p_decision = 'cleared' AND EXISTS (SELECT 1 FROM public.app_legal_issues i WHERE i.version_id = v.id AND i.status = 'open') THEN
    RAISE EXCEPTION 'issues_open: resolve or accept the open clause issues, or clear with conditions' USING ERRCODE = 'WS409';
  END IF;
  INSERT INTO public.app_legal_clearances(agreement_id, version_id, version_no, origin_version, decision, conditions, notes, pack, pack_sha256, decided_by)
  VALUES (a.id, v.id, v.version_no, a.origin_version, p_decision, CASE WHEN p_decision = 'cleared_with_conditions' THEN v_cond END,
    v_notes, app_private.legal_pack(a.id), sha, me)
  RETURNING * INTO c;
  UPDATE public.app_legal_clearances SET superseded_by = c.id, superseded_at = now()
   WHERE agreement_id = a.id AND id <> c.id AND superseded_by IS NULL;
  PERFORM app_private.legal_agreement_touch(a.id);
  PERFORM app_private.legal_answer_origin(a.id);
  PERFORM app_private.legal_log('agreement', a.id, 'clearance_' || p_decision, jsonb_build_object('clearance', c.id, 'version_no', v.version_no,
    'pack_sha256', sha), NULL, a.request_id, a.id);
  SELECT * INTO a FROM public.app_legal_agreements WHERE id = a.id;
  RETURN app_private.legal_agreement_detail(a) || jsonb_build_object('repeated', false);
END $$;

-- The business or Finance decision on the current version: an answered handoff the recorder
-- can see, or a decision recorded by hand (who decided, when, what was seen).
CREATE FUNCTION public.app_legal_decision_link_add(p_agreement uuid, p_version integer, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require(NULL); a public.app_legal_agreements; v public.app_legal_versions; l public.app_legal_decision_links;
  prev public.app_legal_decision_links; f jsonb := coalesce(p_fields, '{}'::jsonb); v_kind text := f->>'kind'; v_source text := f->>'source';
  h public.app_handoffs; t public.app_handoff_types; v_date date; v_note text := app_private.legal_text(f->>'note', 1000);
  v_who text := app_private.legal_text(f->>'decided_by_name', 160); v_file uuid := app_private.legal_uuid(f->>'evidence_file_id');
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO a FROM public.app_legal_agreements WHERE id = p_agreement FOR UPDATE;
  IF a.id IS NULL OR NOT app_private.legal_agreement_visible(a.id) THEN RAISE EXCEPTION 'not_found: agreement' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.legal_stale(a.version, p_version);
  IF a.status = 'cancelled' THEN RAISE EXCEPTION 'agreement_cancelled: this agreement was cancelled' USING ERRCODE = 'WS409'; END IF;
  IF v_kind NOT IN ('business', 'finance') THEN RAISE EXCEPTION 'invalid_kind: business or finance' USING ERRCODE = 'WS422'; END IF;
  IF NOT (app_private.legal_holds_key('legal.review') OR app_private.legal_holds_key('legal.clear') OR (v_kind = 'business' AND a.owner_id = me)) THEN
    RAISE EXCEPTION 'permission_required: legal.review' USING ERRCODE = 'WS403';
  END IF;
  v := app_private.legal_current_version(a.id);
  IF v.id IS NULL THEN RAISE EXCEPTION 'version_required: add the agreement''s first version' USING ERRCODE = 'WS409'; END IF;
  IF v_source = 'handoff' THEN
    SELECT * INTO h FROM public.app_handoffs WHERE id = app_private.legal_uuid(f->>'handoff_id');
    IF h.id IS NULL OR NOT app_private.handoff_visible(h.type) OR NOT app_private.handoff_row_visible(h) THEN
      RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404';
    END IF;
    SELECT * INTO t FROM public.app_handoff_types WHERE key = h.type;
    IF h.status <> 'answered' OR t.to_kind = 'legal' OR h.outcome = 'held' OR (v_kind = 'finance' AND t.to_kind <> 'finance') THEN
      RAISE EXCEPTION 'decision_invalid: choose an answered decision of the other workspace' USING ERRCODE = 'WS422';
    END IF;
    prev := app_private.legal_current_link(v.id, v_kind);
    IF prev.id IS NOT NULL AND prev.source = 'handoff' AND prev.handoff_id = h.id THEN
      RETURN app_private.legal_agreement_detail(a) || jsonb_build_object('repeated', true);
    END IF;
    v_file := NULL;
  ELSIF v_source = 'manual' THEN
    v_date := app_private.legal_date(f->>'decided_on');
    IF v_who IS NULL OR v_date IS NULL OR v_note IS NULL OR char_length(v_note) < 3 THEN
      RAISE EXCEPTION 'decision_details_required: who decided, the date and what was seen' USING ERRCODE = 'WS422';
    END IF;
    IF v_date > app_private.gw_today() OR v_date < app_private.gw_today() - 366 THEN
      RAISE EXCEPTION 'evidence_date_invalid: a date up to today and within the last year' USING ERRCODE = 'WS422';
    END IF;
    prev := app_private.legal_current_link(v.id, v_kind);
  ELSE
    RAISE EXCEPTION 'invalid_fields: source is handoff or manual' USING ERRCODE = 'WS422';
  END IF;
  INSERT INTO public.app_legal_decision_links(agreement_id, version_id, kind, source, handoff_id, decided_by_name, decided_on, note, evidence_file_id, recorded_by)
  VALUES (a.id, v.id, v_kind, v_source, h.id, CASE WHEN v_source = 'manual' THEN v_who END, CASE WHEN v_source = 'manual' THEN v_date END,
    CASE WHEN v_source = 'manual' THEN v_note END, v_file, me)
  RETURNING * INTO l;
  IF v_file IS NOT NULL THEN PERFORM app_private.legal_attach('decision_link', l.id, v_file, 'evidence'); END IF;
  IF prev.id IS NOT NULL THEN
    UPDATE public.app_legal_decision_links SET voided_by = me, voided_at = now(), void_reason = 'replaced' WHERE id = prev.id;
  END IF;
  PERFORM app_private.legal_log('agreement', a.id, 'decision_linked', jsonb_build_object('link', l.id, 'kind', v_kind, 'source', v_source,
    'handoff', h.id, 'version_no', v.version_no), NULL, a.request_id, a.id);
  RETURN app_private.legal_agreement_detail(app_private.legal_agreement_touch(a.id)) || jsonb_build_object('repeated', false);
END $$;

CREATE FUNCTION public.app_legal_decision_link_void(p_link uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require(NULL); l public.app_legal_decision_links; a public.app_legal_agreements; why text := app_private.legal_text(p_reason, 500);
BEGIN
  PERFORM app_private.legal_require_on();
  IF NOT (app_private.legal_holds_key('legal.review') OR app_private.legal_holds_key('legal.clear')) THEN
    RAISE EXCEPTION 'permission_required: legal.review' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO l FROM public.app_legal_decision_links WHERE id = p_link FOR UPDATE;
  IF l.id IS NULL OR NOT app_private.legal_agreement_visible(l.agreement_id) THEN RAISE EXCEPTION 'not_found: decision' USING ERRCODE = 'WS404'; END IF;
  IF l.voided_at IS NOT NULL THEN RETURN app_private.legal_agreement_detail((SELECT x FROM public.app_legal_agreements x WHERE x.id = l.agreement_id)); END IF;
  IF why IS NULL OR char_length(why) < 3 THEN RAISE EXCEPTION 'reason_required: say why it no longer counts' USING ERRCODE = 'WS422'; END IF;
  IF EXISTS (SELECT 1 FROM public.app_legal_executions e WHERE e.voided_at IS NULL AND (e.business_link_id = l.id OR e.finance_link_id = l.id)) THEN
    RAISE EXCEPTION 'link_in_use: the signatory decided on this; add a new version instead' USING ERRCODE = 'WS409';
  END IF;
  UPDATE public.app_legal_decision_links SET voided_by = me, voided_at = now(), void_reason = why WHERE id = l.id;
  PERFORM app_private.legal_log('agreement', l.agreement_id, 'decision_voided', jsonb_build_object('link', l.id, 'kind', l.kind), why, NULL, l.agreement_id);
  a := app_private.legal_agreement_touch(l.agreement_id);
  RETURN app_private.legal_agreement_detail(a);
END $$;

-- The signatory's decision on the exact pack. Signing waits until Legal cleared it and the
-- business and Finance decisions on this version exist. Never by whoever cleared it, nor by
-- whoever recorded one of those decisions by hand.
CREATE FUNCTION public.app_legal_execution_decide(p_agreement uuid, p_version integer, p_pack_sha256 text, p_decision text, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.execution.decide'); a public.app_legal_agreements; v public.app_legal_versions;
  c public.app_legal_clearances; e public.app_legal_executions; biz public.app_legal_decision_links; fin public.app_legal_decision_links;
  sha text; why text := app_private.legal_text(p_reason, 1000);
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO a FROM public.app_legal_agreements WHERE id = p_agreement FOR UPDATE;
  IF a.id IS NULL OR NOT app_private.legal_agreement_visible(a.id) THEN RAISE EXCEPTION 'not_found: agreement' USING ERRCODE = 'WS404'; END IF;
  IF NOT a.execution_required THEN RAISE EXCEPTION 'execution_not_needed: this agreement is cleared, not signed here' USING ERRCODE = 'WS409'; END IF;
  sha := app_private.legal_pack_sha(a.id);
  e := app_private.legal_current_execution(a.id);
  IF e.id IS NOT NULL THEN
    IF e.decided_by = me AND e.decision = p_decision THEN RETURN app_private.legal_agreement_detail(a) || jsonb_build_object('repeated', true); END IF;
    RAISE EXCEPTION 'already_decided: the signatory already decided on this pack' USING ERRCODE = 'WS409';
  END IF;
  PERFORM app_private.legal_stale(a.version, p_version);
  IF app_private.legal_sha(p_pack_sha256) IS DISTINCT FROM sha THEN
    RAISE EXCEPTION 'pack_changed: the version, annexes or other side changed; open it again' USING ERRCODE = 'WS409';
  END IF;
  IF p_decision NOT IN ('accepted', 'refused') THEN RAISE EXCEPTION 'invalid_decision: %', p_decision USING ERRCODE = 'WS422'; END IF;
  IF p_decision = 'refused' AND (why IS NULL OR char_length(why) < 3) THEN RAISE EXCEPTION 'reason_required: say why it is refused' USING ERRCODE = 'WS422'; END IF;
  v := app_private.legal_current_version(a.id);
  c := app_private.legal_current_clearance(a.id);
  IF c.id IS NULL OR c.pack_sha256 <> sha OR c.decision NOT IN ('cleared', 'cleared_with_conditions') THEN
    RAISE EXCEPTION 'not_cleared: Legal has not cleared this exact version' USING ERRCODE = 'WS409';
  END IF;
  biz := app_private.legal_current_link(v.id, 'business');
  fin := app_private.legal_current_link(v.id, 'finance');
  IF biz.id IS NULL OR fin.id IS NULL THEN
    RAISE EXCEPTION 'decisions_missing: % waiting for this version', concat_ws(' and ', CASE WHEN biz.id IS NULL THEN 'business' END,
      CASE WHEN fin.id IS NULL THEN 'finance' END) USING ERRCODE = 'WS409';
  END IF;
  IF c.decided_by = me THEN RAISE EXCEPTION 'own_clearance: you cleared this pack, so another signatory decides' USING ERRCODE = 'WS403'; END IF;
  IF (biz.source = 'manual' AND biz.recorded_by = me) OR (fin.source = 'manual' AND fin.recorded_by = me) THEN
    RAISE EXCEPTION 'evidence_by_self: you recorded one of its decisions by hand, so another signatory decides' USING ERRCODE = 'WS403';
  END IF;
  INSERT INTO public.app_legal_executions(agreement_id, version_id, clearance_id, business_link_id, finance_link_id, pack_sha256, decision, reason, decided_by)
  VALUES (a.id, v.id, c.id, biz.id, fin.id, sha, p_decision, why, me)
  RETURNING * INTO e;
  PERFORM app_private.legal_log('agreement', a.id, 'execution_' || p_decision, jsonb_build_object('execution', e.id, 'version_no', v.version_no,
    'pack_sha256', sha), why, a.request_id, a.id);
  RETURN app_private.legal_agreement_detail(app_private.legal_agreement_touch(a.id)) || jsonb_build_object('repeated', false);
END $$;

-- The signed copy of the accepted pack. It waits in reconciliation until verified. Once one is
-- verified, the only way to change it is a correction: a new copy naming it, with a reason.
CREATE FUNCTION public.app_legal_signed_copy_add(p_agreement uuid, p_version integer, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require(NULL); a public.app_legal_agreements; e public.app_legal_executions; s public.app_legal_signed_copies;
  current_verified public.app_legal_signed_copies; f jsonb := coalesce(p_fields, '{}'::jsonb); v_file uuid := app_private.legal_uuid(f->>'file_id');
  v_sha text := app_private.legal_sha(f->>'sha256'); v_corrects uuid := app_private.legal_uuid(f->>'corrects_id');
  v_reason text := app_private.legal_text(f->>'correction_reason', 500);
BEGIN
  PERFORM app_private.legal_require_on();
  IF NOT (app_private.legal_holds_key('legal.review') OR app_private.legal_holds_key('legal.evidence.verify') OR app_private.legal_holds_key('legal.execution.decide')) THEN
    RAISE EXCEPTION 'permission_required: legal.evidence.verify' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO a FROM public.app_legal_agreements WHERE id = p_agreement FOR UPDATE;
  IF a.id IS NULL OR NOT app_private.legal_agreement_visible(a.id) THEN RAISE EXCEPTION 'not_found: agreement' USING ERRCODE = 'WS404'; END IF;
  e := app_private.legal_current_execution(a.id);
  IF e.id IS NULL OR e.decision <> 'accepted' THEN RAISE EXCEPTION 'not_executed: the signatory has not accepted this exact pack' USING ERRCODE = 'WS409'; END IF;
  IF v_file IS NULL THEN RAISE EXCEPTION 'file_required: choose the signed copy' USING ERRCODE = 'WS422'; END IF;
  IF v_sha IS NULL THEN RAISE EXCEPTION 'fingerprint_required: the file''s SHA-256 fingerprint' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO s FROM public.app_legal_signed_copies x WHERE x.execution_id = e.id AND x.file_id = v_file AND x.sha256 = v_sha;
  IF s.id IS NOT NULL THEN RETURN app_private.legal_agreement_detail(a) || jsonb_build_object('repeated', true); END IF;
  PERFORM app_private.legal_stale(a.version, p_version);
  SELECT * INTO current_verified FROM public.app_legal_signed_copies x WHERE x.execution_id = e.id AND x.status = 'verified'
   ORDER BY x.verified_at DESC LIMIT 1;
  IF current_verified.id IS NOT NULL THEN
    IF v_corrects IS NULL THEN
      RAISE EXCEPTION 'signed_copy_locked: a verified signed copy cannot be replaced; add a correction with a reason' USING ERRCODE = 'WS409';
    END IF;
    IF v_corrects <> current_verified.id THEN RAISE EXCEPTION 'correction_invalid: a correction names the current verified copy' USING ERRCODE = 'WS422'; END IF;
    IF v_reason IS NULL OR char_length(v_reason) < 3 THEN RAISE EXCEPTION 'reason_required: say why the copy is corrected' USING ERRCODE = 'WS422'; END IF;
  ELSIF v_corrects IS NOT NULL THEN
    RAISE EXCEPTION 'correction_invalid: there is no verified copy to correct yet' USING ERRCODE = 'WS422';
  END IF;
  INSERT INTO public.app_legal_signed_copies(agreement_id, execution_id, version_id, file_id, sha256, note, corrects_id, correction_reason, uploaded_by)
  VALUES (a.id, e.id, e.version_id, v_file, v_sha, app_private.legal_text(f->>'note', 1000), v_corrects, CASE WHEN v_corrects IS NOT NULL THEN v_reason END, me)
  RETURNING * INTO s;
  PERFORM app_private.legal_attach('signed_copy', s.id, v_file, 'signed_copy', v_sha);
  PERFORM app_private.legal_log('agreement', a.id, CASE WHEN v_corrects IS NULL THEN 'signed_copy_added' ELSE 'signed_copy_correction_added' END,
    jsonb_build_object('copy', s.id, 'sha256', v_sha, 'corrects', v_corrects), v_reason, a.request_id, a.id);
  RETURN app_private.legal_agreement_detail(app_private.legal_agreement_touch(a.id)) || jsonb_build_object('repeated', false);
END $$;

-- A second person checks a waiting copy: 'verify' (all three checks hold; the copy is locked),
-- 'incomplete' (it keeps waiting, with what is missing), or 'reject' (a wrong copy, with a reason).
CREATE FUNCTION public.app_legal_signed_copy_check(p_id uuid, p_version integer, p_outcome text, p_checks jsonb DEFAULT '{}'::jsonb, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.evidence.verify'); s public.app_legal_signed_copies; a public.app_legal_agreements;
  e public.app_legal_executions; k jsonb := coalesce(p_checks, '{}'::jsonb); v_note text := app_private.legal_text(p_note, 1000); all_ok boolean;
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO s FROM public.app_legal_signed_copies WHERE id = p_id FOR UPDATE;
  IF s.id IS NULL OR NOT app_private.legal_agreement_visible(s.agreement_id) THEN RAISE EXCEPTION 'not_found: signed copy' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO a FROM public.app_legal_agreements WHERE id = s.agreement_id FOR UPDATE;
  IF s.status = 'verified' AND p_outcome = 'verify' THEN RETURN app_private.legal_agreement_detail(a) || jsonb_build_object('repeated', true); END IF;
  IF s.status <> 'reconciliation' THEN RAISE EXCEPTION 'signed_copy_locked: this copy was already % ', s.status USING ERRCODE = 'WS409'; END IF;
  PERFORM app_private.legal_stale(s.version, p_version);
  IF s.uploaded_by = me THEN RAISE EXCEPTION 'four_eyes_required: someone other than the person who uploaded it checks it' USING ERRCODE = 'WS403'; END IF;
  all_ok := coalesce((k->>'complete')::boolean, false) AND coalesce((k->>'signatures')::boolean, false) AND coalesce((k->>'matches_version')::boolean, false);
  CASE p_outcome
    WHEN 'verify' THEN
      IF NOT all_ok THEN
        RAISE EXCEPTION 'signed_copy_incomplete: every page, every signature and the cleared version must be confirmed; mark it incomplete instead' USING ERRCODE = 'WS422';
      END IF;
      e := app_private.legal_current_execution(a.id);
      IF e.id IS NULL OR e.id <> s.execution_id THEN RAISE EXCEPTION 'not_executed: this copy is of a pack that no longer stands' USING ERRCODE = 'WS409'; END IF;
      UPDATE public.app_legal_signed_copies SET status = 'verified', checks = k, check_note = v_note, verified_by = me, verified_at = now(), version = version + 1
       WHERE id = s.id RETURNING * INTO s;
      -- Other copies of the same pack still waiting are settled: this one is the copy.
      UPDATE public.app_legal_signed_copies SET status = 'rejected', rejected_by = me, rejected_at = now(), reject_reason = 'another_copy_verified', version = version + 1
       WHERE execution_id = s.execution_id AND status = 'reconciliation' AND id <> s.id;
      PERFORM app_private.legal_log('agreement', a.id, 'signed_copy_verified', jsonb_build_object('copy', s.id, 'sha256', s.sha256, 'corrects', s.corrects_id), v_note, a.request_id, a.id);
      a := app_private.legal_agreement_touch(a.id);
      PERFORM app_private.legal_answer_origin(a.id);
    WHEN 'incomplete' THEN
      IF v_note IS NULL OR char_length(v_note) < 3 THEN RAISE EXCEPTION 'reason_required: say what is missing' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_legal_signed_copies SET checks = k, check_note = v_note, version = version + 1 WHERE id = s.id RETURNING * INTO s;
      PERFORM app_private.legal_log('agreement', a.id, 'signed_copy_incomplete', jsonb_build_object('copy', s.id, 'checks', k), v_note, a.request_id, a.id);
      a := app_private.legal_agreement_touch(a.id);
    WHEN 'reject' THEN
      IF v_note IS NULL OR char_length(v_note) < 3 THEN RAISE EXCEPTION 'reason_required: say why it is rejected' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_legal_signed_copies SET status = 'rejected', checks = k, rejected_by = me, rejected_at = now(), reject_reason = v_note, version = version + 1
       WHERE id = s.id RETURNING * INTO s;
      PERFORM app_private.legal_log('agreement', a.id, 'signed_copy_rejected', jsonb_build_object('copy', s.id), v_note, a.request_id, a.id);
      a := app_private.legal_agreement_touch(a.id);
    ELSE RAISE EXCEPTION 'invalid_action: %', p_outcome USING ERRCODE = 'WS422';
  END CASE;
  SELECT * INTO a FROM public.app_legal_agreements WHERE id = a.id;
  RETURN app_private.legal_agreement_detail(a);
END $$;

-- ---------------------------------------------------------------- notes and files
CREATE FUNCTION public.app_legal_note_add(p_entity text, p_id uuid, p_body text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require(NULL); n public.app_legal_notes; body text := app_private.legal_text(p_body, 4000);
BEGIN
  PERFORM app_private.legal_require_on();
  CASE p_entity
    WHEN 'request' THEN IF NOT app_private.legal_request_staff(p_id) THEN RAISE EXCEPTION 'not_found: request' USING ERRCODE = 'WS404'; END IF;
    WHEN 'agreement' THEN
      IF NOT app_private.legal_agreement_visible(p_id) THEN RAISE EXCEPTION 'not_found: agreement' USING ERRCODE = 'WS404'; END IF;
      IF NOT (app_private.legal_staff() OR app_private.legal_holds_key('legal.execution.decide')) THEN
        RAISE EXCEPTION 'permission_required: legal.review' USING ERRCODE = 'WS403';
      END IF;
    WHEN 'matter' THEN IF NOT app_private.legal_matter_visible(p_id) THEN RAISE EXCEPTION 'not_found: matter' USING ERRCODE = 'WS404'; END IF;
    ELSE RAISE EXCEPTION 'invalid_fields: request, agreement or matter' USING ERRCODE = 'WS422';
  END CASE;
  IF body IS NULL THEN RAISE EXCEPTION 'note_required: write the note' USING ERRCODE = 'WS422'; END IF;
  INSERT INTO public.app_legal_notes(entity, entity_id, body, created_by) VALUES (p_entity, p_id, body, me) RETURNING * INTO n;
  PERFORM app_private.legal_log(p_entity, p_id, 'note_added', '{}'::jsonb, NULL,
    CASE WHEN p_entity = 'request' THEN p_id END, CASE WHEN p_entity = 'agreement' THEN p_id END, CASE WHEN p_entity = 'matter' THEN p_id END);
  RETURN jsonb_build_object('id', n.id, 'body', n.body, 'by', app_private.person_json(me), 'at', n.created_at);
END $$;

-- A working file on a request (its requester or its staff), an agreement (a reviewer), a
-- matter (its people) or a duty (its owner or a manager of duties).
CREATE FUNCTION public.app_legal_file_attach(p_entity text, p_id uuid, p_file uuid, p_sha256 text DEFAULT NULL, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require(NULL); x public.app_legal_files; r public.app_legal_requests; o public.app_legal_obligations;
BEGIN
  PERFORM app_private.legal_require_on();
  CASE p_entity
    WHEN 'request' THEN
      SELECT * INTO r FROM public.app_legal_requests WHERE id = p_id;
      IF r.id IS NULL OR NOT app_private.legal_request_visible(r.id) THEN RAISE EXCEPTION 'not_found: request' USING ERRCODE = 'WS404'; END IF;
      IF r.status IN ('closed', 'withdrawn') THEN RAISE EXCEPTION 'request_closed: this request is closed' USING ERRCODE = 'WS409'; END IF;
      IF NOT (r.requester_id = me OR app_private.legal_request_staff(r.id)) THEN RAISE EXCEPTION 'permission_required: legal.review' USING ERRCODE = 'WS403'; END IF;
    WHEN 'agreement' THEN
      IF NOT app_private.legal_agreement_visible(p_id) THEN RAISE EXCEPTION 'not_found: agreement' USING ERRCODE = 'WS404'; END IF;
      PERFORM app_private.legal_require('legal.review');
    WHEN 'matter' THEN
      IF NOT app_private.legal_matter_visible(p_id) THEN RAISE EXCEPTION 'not_found: matter' USING ERRCODE = 'WS404'; END IF;
    WHEN 'obligation' THEN
      SELECT * INTO o FROM public.app_legal_obligations WHERE id = p_id;
      IF o.id IS NULL OR NOT app_private.legal_obligation_visible(o.id) THEN RAISE EXCEPTION 'not_found: duty' USING ERRCODE = 'WS404'; END IF;
      IF NOT (o.owner_id = me OR app_private.legal_holds_key('legal.obligations.manage')) THEN
        RAISE EXCEPTION 'permission_required: legal.obligations.manage' USING ERRCODE = 'WS403';
      END IF;
    ELSE RAISE EXCEPTION 'invalid_fields: request, agreement, matter or duty' USING ERRCODE = 'WS422';
  END CASE;
  x := app_private.legal_attach(p_entity, p_id, p_file, CASE WHEN p_entity = 'obligation' THEN 'evidence' ELSE 'attachment' END, p_sha256, p_note);
  PERFORM app_private.legal_log(p_entity, p_id, 'file_attached', jsonb_build_object('file', p_file), NULL,
    CASE WHEN p_entity = 'request' THEN p_id END, CASE WHEN p_entity = 'agreement' THEN p_id END, CASE WHEN p_entity = 'matter' THEN p_id END);
  RETURN app_private.legal_file_json(x);
END $$;

-- Takes a working file off (who added it, or Legal staff). Versions, annexes and signed copies
-- are never removed this way.
CREATE FUNCTION public.app_legal_file_remove(p_legal_file uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require(NULL); x public.app_legal_files;
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO x FROM public.app_legal_files WHERE id = p_legal_file FOR UPDATE;
  IF x.id IS NULL OR NOT app_private.file_legal_visible(x.file_id) THEN RAISE EXCEPTION 'not_found: file' USING ERRCODE = 'WS404'; END IF;
  IF x.kind NOT IN ('attachment', 'evidence') OR x.entity NOT IN ('request', 'agreement', 'matter') THEN
    RAISE EXCEPTION 'legal_record_locked: this file is part of the record' USING ERRCODE = 'WS403';
  END IF;
  IF x.removed_at IS NOT NULL THEN RETURN app_private.legal_file_json(x); END IF;
  IF NOT (x.added_by = me OR app_private.legal_staff()) THEN RAISE EXCEPTION 'permission_required: legal.review' USING ERRCODE = 'WS403'; END IF;
  UPDATE public.app_legal_files SET removed_by = me, removed_at = now() WHERE id = x.id RETURNING * INTO x;
  PERFORM app_private.legal_log(x.entity, x.entity_id, 'file_removed', jsonb_build_object('file', x.file_id), NULL,
    CASE WHEN x.entity = 'request' THEN x.entity_id END, CASE WHEN x.entity = 'agreement' THEN x.entity_id END, CASE WHEN x.entity = 'matter' THEN x.entity_id END);
  RETURN app_private.legal_file_json(x);
END $$;

-- ---------------------------------------------------------------- restricted matters
CREATE FUNCTION public.app_legal_matters_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.legal_require(NULL);
  IF NOT (app_private.legal_holds_key('legal.matters.view') OR app_private.legal_holds_key('legal.matters.manage')) THEN
    RAISE EXCEPTION 'permission_required: legal.matters.view' USING ERRCODE = 'WS403';
  END IF;
  RETURN jsonb_build_object(
    'matters', coalesce((SELECT jsonb_agg(app_private.legal_matter_json(m) ORDER BY m.status, m.updated_at DESC)
                           FROM public.app_legal_matters m WHERE app_private.legal_matter_visible(m.id)), '[]'::jsonb),
    'system_owner', app_private.is_system_owner(),
    'can', jsonb_build_object('create', app_private.legal_holds_key('legal.matters.manage') AND app_private.workspace_on('legal')));
END $$;

CREATE FUNCTION public.app_legal_matter_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE m public.app_legal_matters;
BEGIN
  PERFORM app_private.legal_require(NULL);
  SELECT * INTO m FROM public.app_legal_matters WHERE id = p_id;
  -- Whoever is not named learns nothing, not even that it exists.
  IF m.id IS NULL OR NOT app_private.legal_matter_visible(m.id) THEN RAISE EXCEPTION 'not_found: matter' USING ERRCODE = 'WS404'; END IF;
  RETURN app_private.legal_matter_json(m, true);
END $$;

CREATE FUNCTION public.app_legal_matter_save(p_id uuid, p_version integer, p_fields jsonb, p_request_key text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.matters.manage'); m public.app_legal_matters; f jsonb := coalesce(p_fields, '{}'::jsonb);
  k text := app_private.legal_text(p_request_key, 80); v_title text; v_kind text; v_party uuid; v_project uuid;
BEGIN
  PERFORM app_private.legal_require_on();
  IF jsonb_typeof(f) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(f) x WHERE x NOT IN ('title', 'kind', 'summary', 'party_id', 'project_id', 'close_reason')) THEN
    RAISE EXCEPTION 'unknown_field: title, kind, summary, party_id, project_id, close_reason' USING ERRCODE = 'WS422';
  END IF;
  v_party := app_private.legal_uuid(f->>'party_id');
  IF v_party IS NOT NULL AND NOT app_private.party_exists(v_party) THEN RAISE EXCEPTION 'party_unknown: that party is not on the list' USING ERRCODE = 'WS422'; END IF;
  v_project := app_private.legal_uuid(f->>'project_id');
  IF v_project IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records x WHERE x.id = v_project) THEN v_project := NULL; END IF;
  IF p_id IS NULL THEN
    IF k IS NULL OR char_length(k) < 8 THEN RAISE EXCEPTION 'request_key_required: a request key of 8 characters or more' USING ERRCODE = 'WS422'; END IF;
    SELECT * INTO m FROM public.app_legal_matters WHERE created_by = me AND request_key = k;
    IF m.id IS NOT NULL THEN RETURN app_private.legal_matter_json(m, true) || jsonb_build_object('repeated', true); END IF;
    v_title := app_private.legal_text(f->>'title', 200); v_kind := coalesce(nullif(f->>'kind', ''), 'dispute');
    IF v_title IS NULL OR char_length(v_title) < 3 THEN RAISE EXCEPTION 'title_required: a title of 3 characters or more' USING ERRCODE = 'WS422'; END IF;
    IF v_kind NOT IN ('dispute', 'claim', 'investigation', 'regulatory', 'other') THEN RAISE EXCEPTION 'invalid_kind: %', v_kind USING ERRCODE = 'WS422'; END IF;
    INSERT INTO public.app_legal_matters(number, title, kind, summary, party_id, project_id, request_key, created_by, updated_by)
    VALUES ('LM-' || lpad(nextval('public.app_legal_matter_seq')::text, 4, '0'), v_title, v_kind, app_private.legal_text(f->>'summary', 4000),
      v_party, v_project, k, me, me)
    RETURNING * INTO m;
    -- Its creator is its first lead.
    INSERT INTO public.app_legal_matter_people(matter_id, user_id, role, added_by) VALUES (m.id, me, 'lead', me);
    PERFORM app_private.legal_log('matter', m.id, 'matter_created', jsonb_build_object('kind', v_kind), NULL, NULL, NULL, m.id);
    RETURN app_private.legal_matter_json(m, true) || jsonb_build_object('repeated', false);
  END IF;
  SELECT * INTO m FROM public.app_legal_matters WHERE id = p_id FOR UPDATE;
  IF m.id IS NULL OR NOT app_private.legal_matter_visible(m.id) THEN RAISE EXCEPTION 'not_found: matter' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.legal_stale(m.version, p_version);
  IF m.status = 'closed' THEN RAISE EXCEPTION 'matter_closed: this matter is closed' USING ERRCODE = 'WS409'; END IF;
  IF NOT (app_private.is_system_owner() OR EXISTS (SELECT 1 FROM public.app_legal_matter_people p WHERE p.matter_id = m.id AND p.user_id = me
      AND p.role = 'lead' AND p.removed_at IS NULL)) THEN
    RAISE EXCEPTION 'matter_lead_required: a lead of this matter changes it' USING ERRCODE = 'WS403';
  END IF;
  IF f ? 'close_reason' THEN
    IF app_private.legal_text(f->>'close_reason', 500) IS NULL OR char_length(btrim(f->>'close_reason')) < 3 THEN
      RAISE EXCEPTION 'reason_required: say why it is closed' USING ERRCODE = 'WS422';
    END IF;
    UPDATE public.app_legal_matters SET status = 'closed', close_reason = app_private.legal_text(f->>'close_reason', 500), closed_by = me, closed_at = now(),
      version = version + 1, updated_by = me, updated_at = now() WHERE id = m.id RETURNING * INTO m;
    PERFORM app_private.legal_log('matter', m.id, 'matter_closed', '{}'::jsonb, m.close_reason, NULL, NULL, m.id);
    RETURN app_private.legal_matter_json(m, true);
  END IF;
  v_title := coalesce(app_private.legal_text(f->>'title', 200), m.title);
  v_kind := coalesce(nullif(f->>'kind', ''), m.kind);
  IF char_length(v_title) < 3 THEN RAISE EXCEPTION 'title_required: a title of 3 characters or more' USING ERRCODE = 'WS422'; END IF;
  IF v_kind NOT IN ('dispute', 'claim', 'investigation', 'regulatory', 'other') THEN RAISE EXCEPTION 'invalid_kind: %', v_kind USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_legal_matters SET title = v_title, kind = v_kind,
    summary = CASE WHEN f ? 'summary' THEN app_private.legal_text(f->>'summary', 4000) ELSE summary END,
    party_id = CASE WHEN f ? 'party_id' THEN v_party ELSE party_id END,
    project_id = CASE WHEN f ? 'project_id' THEN v_project ELSE project_id END,
    version = version + 1, updated_by = me, updated_at = now() WHERE id = m.id RETURNING * INTO m;
  PERFORM app_private.legal_log('matter', m.id, 'matter_changed', '{}'::jsonb, NULL, NULL, NULL, m.id);
  RETURN app_private.legal_matter_json(m, true);
END $$;

-- Names someone on a matter (or takes them off). Only its leads choose its people; a matter
-- always keeps one lead.
CREATE FUNCTION public.app_legal_matter_person_set(p_matter uuid, p_version integer, p_user uuid, p_role text, p_remove boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.matters.manage'); m public.app_legal_matters; p public.app_legal_matter_people;
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO m FROM public.app_legal_matters WHERE id = p_matter FOR UPDATE;
  IF m.id IS NULL OR NOT app_private.legal_matter_visible(m.id) THEN RAISE EXCEPTION 'not_found: matter' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.legal_stale(m.version, p_version);
  IF m.status = 'closed' THEN RAISE EXCEPTION 'matter_closed: this matter is closed' USING ERRCODE = 'WS409'; END IF;
  IF NOT (app_private.is_system_owner() OR EXISTS (SELECT 1 FROM public.app_legal_matter_people x WHERE x.matter_id = m.id AND x.user_id = me
      AND x.role = 'lead' AND x.removed_at IS NULL)) THEN
    RAISE EXCEPTION 'matter_lead_required: a lead of this matter chooses its people' USING ERRCODE = 'WS403';
  END IF;
  IF p_user IS NULL OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.is_active) THEN
    RAISE EXCEPTION 'person_unknown: choose an active person' USING ERRCODE = 'WS422';
  END IF;
  SELECT * INTO p FROM public.app_legal_matter_people WHERE matter_id = m.id AND user_id = p_user FOR UPDATE;
  IF coalesce(p_remove, false) THEN
    IF p.matter_id IS NULL OR p.removed_at IS NOT NULL THEN RETURN app_private.legal_matter_json(m, true); END IF;
    IF p.role = 'lead' AND NOT EXISTS (SELECT 1 FROM public.app_legal_matter_people x WHERE x.matter_id = m.id AND x.role = 'lead'
        AND x.removed_at IS NULL AND x.user_id <> p_user) THEN
      RAISE EXCEPTION 'last_lead: name another lead first' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_legal_matter_people SET removed_by = me, removed_at = now() WHERE matter_id = m.id AND user_id = p_user;
    PERFORM app_private.legal_log('matter', m.id, 'person_removed', jsonb_build_object('user', p_user), NULL, NULL, NULL, m.id);
  ELSE
    IF coalesce(p_role, 'member') NOT IN ('lead', 'member') THEN RAISE EXCEPTION 'invalid_fields: role is lead or member' USING ERRCODE = 'WS422'; END IF;
    IF p.role = 'lead' AND coalesce(p_role, 'member') = 'member' AND p.removed_at IS NULL AND NOT EXISTS (SELECT 1 FROM public.app_legal_matter_people x
        WHERE x.matter_id = m.id AND x.role = 'lead' AND x.removed_at IS NULL AND x.user_id <> p_user) THEN
      RAISE EXCEPTION 'last_lead: name another lead first' USING ERRCODE = 'WS409';
    END IF;
    INSERT INTO public.app_legal_matter_people(matter_id, user_id, role, added_by) VALUES (m.id, p_user, coalesce(p_role, 'member'), me)
    ON CONFLICT (matter_id, user_id) DO UPDATE SET role = EXCLUDED.role, added_by = EXCLUDED.added_by, added_at = now(), removed_by = NULL, removed_at = NULL;
    PERFORM app_private.legal_log('matter', m.id, 'person_named', jsonb_build_object('user', p_user, 'role', coalesce(p_role, 'member')), NULL, NULL, NULL, m.id);
  END IF;
  UPDATE public.app_legal_matters SET version = version + 1, updated_by = me, updated_at = now() WHERE id = m.id RETURNING * INTO m;
  RETURN app_private.legal_matter_json(m, true);
END $$;

-- ---------------------------------------------------------------- duties
CREATE FUNCTION public.app_legal_obligations_list(p_status text[] DEFAULT NULL, p_mine boolean DEFAULT false, p_limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require(NULL);
BEGIN
  IF NOT (app_private.legal_holds_key('legal.obligations.view') OR app_private.legal_holds_key('legal.obligations.manage')) THEN
    RAISE EXCEPTION 'permission_required: legal.obligations.view' USING ERRCODE = 'WS403';
  END IF;
  RETURN jsonb_build_object(
    'obligations', coalesce((SELECT jsonb_agg(app_private.legal_obligation_json(o) ORDER BY (o.status = 'open') DESC, o.due_on) FROM (
      SELECT * FROM public.app_legal_obligations o
       WHERE app_private.legal_obligation_visible(o.id) AND (p_status IS NULL OR o.status = ANY (p_status))
         AND (NOT coalesce(p_mine, false) OR o.owner_id = me)
       ORDER BY o.due_on LIMIT least(greatest(coalesce(p_limit, 200), 1), 500)) o), '[]'::jsonb),
    'today', app_private.gw_today(),
    'notice_days', coalesce((app_private.legal_settings()->>'obligation_notice_days')::integer, 14),
    'can', jsonb_build_object('create', app_private.legal_holds_key('legal.obligations.manage') AND app_private.workspace_on('legal')));
END $$;

CREATE FUNCTION public.app_legal_obligation_save(p_id uuid, p_version integer, p_fields jsonb, p_request_key text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.obligations.manage'); o public.app_legal_obligations; f jsonb := coalesce(p_fields, '{}'::jsonb);
  k text := app_private.legal_text(p_request_key, 80); v_title text; v_owner uuid; v_due date; v_agreement uuid; v_matter uuid;
BEGIN
  PERFORM app_private.legal_require_on();
  IF jsonb_typeof(f) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(f) x WHERE x NOT IN ('title', 'detail', 'owner_id', 'due_on', 'agreement_id', 'matter_id')) THEN
    RAISE EXCEPTION 'unknown_field: title, detail, owner_id, due_on, agreement_id, matter_id' USING ERRCODE = 'WS422';
  END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO o FROM public.app_legal_obligations WHERE id = p_id FOR UPDATE;
    IF o.id IS NULL OR NOT app_private.legal_obligation_visible(o.id) THEN RAISE EXCEPTION 'not_found: duty' USING ERRCODE = 'WS404'; END IF;
    PERFORM app_private.legal_stale(o.version, p_version);
    IF o.status <> 'open' THEN RAISE EXCEPTION 'obligation_closed: this duty is closed' USING ERRCODE = 'WS409'; END IF;
  ELSE
    IF k IS NULL OR char_length(k) < 8 THEN RAISE EXCEPTION 'request_key_required: a request key of 8 characters or more' USING ERRCODE = 'WS422'; END IF;
    SELECT * INTO o FROM public.app_legal_obligations WHERE created_by = me AND request_key = k;
    IF o.id IS NOT NULL THEN RETURN app_private.legal_obligation_json(o) || jsonb_build_object('repeated', true); END IF;
  END IF;
  v_title := coalesce(app_private.legal_text(f->>'title', 200), o.title);
  v_owner := coalesce(app_private.legal_uuid(f->>'owner_id'), o.owner_id);
  v_due := CASE WHEN f ? 'due_on' THEN app_private.legal_date(f->>'due_on') ELSE o.due_on END;
  v_agreement := CASE WHEN f ? 'agreement_id' THEN app_private.legal_uuid(f->>'agreement_id') ELSE o.agreement_id END;
  v_matter := CASE WHEN f ? 'matter_id' THEN app_private.legal_uuid(f->>'matter_id') ELSE o.matter_id END;
  IF v_title IS NULL OR char_length(v_title) < 3 THEN RAISE EXCEPTION 'title_required: a title of 3 characters or more' USING ERRCODE = 'WS422'; END IF;
  IF v_owner IS NULL OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_owner AND u.is_active) THEN
    RAISE EXCEPTION 'person_unknown: choose an active person as its owner' USING ERRCODE = 'WS422';
  END IF;
  IF v_due IS NULL THEN RAISE EXCEPTION 'due_invalid: a due date' USING ERRCODE = 'WS422'; END IF;
  IF v_agreement IS NOT NULL AND NOT app_private.legal_agreement_visible(v_agreement) THEN RAISE EXCEPTION 'not_found: agreement' USING ERRCODE = 'WS404'; END IF;
  IF v_matter IS NOT NULL AND NOT app_private.legal_matter_visible(v_matter) THEN RAISE EXCEPTION 'not_found: matter' USING ERRCODE = 'WS404'; END IF;
  -- A matter's duty stays with its named people: its owner is one of them.
  IF v_matter IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_legal_matter_people mp
      WHERE mp.matter_id = v_matter AND mp.user_id = v_owner AND mp.removed_at IS NULL) THEN
    RAISE EXCEPTION 'owner_not_on_matter: choose someone named on the matter' USING ERRCODE = 'WS422';
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.app_legal_obligations(agreement_id, matter_id, title, detail, owner_id, due_on, request_key, created_by, updated_by)
    VALUES (v_agreement, v_matter, v_title, app_private.legal_text(f->>'detail', 2000), v_owner, v_due, k, me, me) RETURNING * INTO o;
    PERFORM app_private.legal_log('obligation', o.id, 'obligation_added', jsonb_build_object('due_on', v_due, 'owner', v_owner), NULL, NULL,
      v_agreement, v_matter);
  ELSE
    UPDATE public.app_legal_obligations SET title = v_title, detail = CASE WHEN f ? 'detail' THEN app_private.legal_text(f->>'detail', 2000) ELSE detail END,
      owner_id = v_owner, due_on = v_due, agreement_id = v_agreement, matter_id = v_matter, version = version + 1, updated_by = me, updated_at = now()
     WHERE id = o.id RETURNING * INTO o;
    PERFORM app_private.legal_log('obligation', o.id, 'obligation_changed', jsonb_build_object('due_on', v_due, 'owner', v_owner), NULL, NULL,
      v_agreement, v_matter);
  END IF;
  RETURN app_private.legal_obligation_json(o) || jsonb_build_object('repeated', false);
END $$;

-- Its owner marks a duty done (with evidence when there is some); only a manager of duties waives one.
CREATE FUNCTION public.app_legal_obligation_close(p_id uuid, p_version integer, p_outcome text, p_note text, p_evidence_file_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require(NULL); o public.app_legal_obligations; note text := app_private.legal_text(p_note, 1000);
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO o FROM public.app_legal_obligations WHERE id = p_id FOR UPDATE;
  IF o.id IS NULL OR NOT app_private.legal_obligation_visible(o.id) THEN RAISE EXCEPTION 'not_found: duty' USING ERRCODE = 'WS404'; END IF;
  IF o.status = p_outcome AND o.closed_by = me THEN RETURN app_private.legal_obligation_json(o) || jsonb_build_object('repeated', true); END IF;
  PERFORM app_private.legal_stale(o.version, p_version);
  IF o.status <> 'open' THEN RAISE EXCEPTION 'obligation_closed: this duty is closed' USING ERRCODE = 'WS409'; END IF;
  IF p_outcome = 'done' THEN
    IF NOT (o.owner_id = me OR app_private.legal_holds_key('legal.obligations.manage')) THEN
      RAISE EXCEPTION 'permission_required: legal.obligations.manage' USING ERRCODE = 'WS403';
    END IF;
  ELSIF p_outcome = 'waived' THEN
    PERFORM app_private.legal_require('legal.obligations.manage');
    IF note IS NULL OR char_length(note) < 3 THEN RAISE EXCEPTION 'reason_required: say why it is waived' USING ERRCODE = 'WS422'; END IF;
  ELSE RAISE EXCEPTION 'invalid_action: %', p_outcome USING ERRCODE = 'WS422';
  END IF;
  IF p_evidence_file_id IS NOT NULL THEN PERFORM app_private.legal_attach('obligation', o.id, p_evidence_file_id, 'evidence'); END IF;
  UPDATE public.app_legal_obligations SET status = p_outcome, done_note = note, evidence_file_id = p_evidence_file_id, closed_by = me, closed_at = now(),
    version = version + 1, updated_by = me, updated_at = now() WHERE id = o.id RETURNING * INTO o;
  PERFORM app_private.legal_log('obligation', o.id, 'obligation_' || p_outcome, jsonb_build_object('evidence', p_evidence_file_id), note, NULL,
    o.agreement_id, o.matter_id);
  RETURN app_private.legal_obligation_json(o) || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- standard purchase terms
CREATE FUNCTION public.app_legal_standard_terms_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require(NULL);
BEGIN
  IF NOT (app_private.legal_holds_key('legal.standard_terms.view') OR app_private.legal_holds_key('legal.standard_terms.approve')) THEN
    RAISE EXCEPTION 'permission_required: legal.standard_terms.view' USING ERRCODE = 'WS403';
  END IF;
  RETURN jsonb_build_object(
    'terms', coalesce((SELECT jsonb_agg(app_private.legal_terms_json(t) ORDER BY t.version_no DESC) FROM public.app_legal_standard_terms t), '[]'::jsonb),
    'current', app_private.legal_standard_terms_current(),
    'can', jsonb_build_object('add', app_private.legal_holds_key('legal.standard_terms.approve') AND app_private.workspace_on('legal'),
      'approve', app_private.legal_holds_key('legal.standard_terms.approve') AND app_private.workspace_on('legal')));
END $$;

CREATE FUNCTION public.app_legal_standard_terms_add(p_fields jsonb, p_request_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.standard_terms.approve'); t public.app_legal_standard_terms; f jsonb := coalesce(p_fields, '{}'::jsonb);
  k text := app_private.legal_text(p_request_key, 80); v_file uuid := app_private.legal_uuid(f->>'file_id'); v_sha text := app_private.legal_sha(f->>'sha256');
  v_title text := app_private.legal_text(f->>'title', 200);
BEGIN
  PERFORM app_private.legal_require_on();
  IF k IS NULL OR char_length(k) < 8 THEN RAISE EXCEPTION 'request_key_required: a request key of 8 characters or more' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO t FROM public.app_legal_standard_terms WHERE created_by = me AND request_key = k;
  IF t.id IS NOT NULL THEN RETURN app_private.legal_terms_json(t) || jsonb_build_object('repeated', true); END IF;
  IF v_title IS NULL OR char_length(v_title) < 3 THEN RAISE EXCEPTION 'title_required: a title of 3 characters or more' USING ERRCODE = 'WS422'; END IF;
  IF v_file IS NULL THEN RAISE EXCEPTION 'file_required: choose the terms file' USING ERRCODE = 'WS422'; END IF;
  IF v_sha IS NULL THEN RAISE EXCEPTION 'fingerprint_required: the file''s SHA-256 fingerprint' USING ERRCODE = 'WS422'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-legal-standard-terms', 0));
  INSERT INTO public.app_legal_standard_terms(version_no, title, file_id, sha256, note, request_key, created_by)
  VALUES (coalesce((SELECT max(x.version_no) FROM public.app_legal_standard_terms x), 0) + 1, v_title, v_file, v_sha,
    app_private.legal_text(f->>'note', 1000), k, me)
  RETURNING * INTO t;
  PERFORM app_private.legal_attach('standard_terms', t.id, v_file, 'terms', v_sha);
  PERFORM app_private.legal_log('standard_terms', t.id, 'standard_terms_added', jsonb_build_object('version_no', t.version_no, 'sha256', v_sha));
  RETURN app_private.legal_terms_json(t) || jsonb_build_object('repeated', false);
END $$;

-- Approve a draft (someone other than whoever added it; it replaces the current version, which
-- retires) or retire the current version (then every order goes to Legal until another is approved).
CREATE FUNCTION public.app_legal_standard_terms_decide(p_id uuid, p_action text, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.standard_terms.approve'); t public.app_legal_standard_terms; why text := app_private.legal_text(p_reason, 500);
BEGIN
  PERFORM app_private.legal_require_on();
  PERFORM pg_advisory_xact_lock(hashtextextended('app-legal-standard-terms', 0));
  SELECT * INTO t FROM public.app_legal_standard_terms WHERE id = p_id FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'not_found: standard terms' USING ERRCODE = 'WS404'; END IF;
  IF p_action = 'approve' THEN
    IF t.status = 'approved' THEN RETURN app_private.legal_terms_json(t) || jsonb_build_object('repeated', true); END IF;
    IF t.status <> 'draft' THEN RAISE EXCEPTION 'legal_record_locked: retired terms are not approved again; add a new version' USING ERRCODE = 'WS409'; END IF;
    IF t.created_by = me AND NOT app_private.is_system_owner() THEN
      RAISE EXCEPTION 'own_draft: someone other than the person who added these terms approves them' USING ERRCODE = 'WS403';
    END IF;
    UPDATE public.app_legal_standard_terms SET status = 'retired', retired_by = me, retired_at = now(), retire_reason = 'replaced_by_v' || t.version_no
     WHERE status = 'approved';
    UPDATE public.app_legal_standard_terms SET status = 'approved', approved_by = me, approved_at = now() WHERE id = t.id RETURNING * INTO t;
    PERFORM app_private.legal_log('standard_terms', t.id, 'standard_terms_approved', jsonb_build_object('version_no', t.version_no, 'sha256', t.sha256));
  ELSIF p_action = 'retire' THEN
    IF t.status = 'retired' THEN RETURN app_private.legal_terms_json(t) || jsonb_build_object('repeated', true); END IF;
    IF t.status <> 'approved' THEN RAISE EXCEPTION 'standard_terms_not_approved: only the current version retires' USING ERRCODE = 'WS409'; END IF;
    IF why IS NULL OR char_length(why) < 3 THEN RAISE EXCEPTION 'reason_required: say why they retire' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_legal_standard_terms SET status = 'retired', retired_by = me, retired_at = now(), retire_reason = why WHERE id = t.id RETURNING * INTO t;
    PERFORM app_private.legal_log('standard_terms', t.id, 'standard_terms_retired', jsonb_build_object('version_no', t.version_no), why);
  ELSE RAISE EXCEPTION 'invalid_action: %', p_action USING ERRCODE = 'WS422';
  END IF;
  RETURN app_private.legal_terms_json(t) || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- legal holds (to Finance)
CREATE FUNCTION public.app_legal_holds_list(p_state text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.legal_require('legal.holds.manage');
  RETURN coalesce((SELECT jsonb_agg(app_private.legal_hold_json(x) ORDER BY x.placed_at DESC) FROM public.app_legal_holds x
    WHERE (p_state IS NULL OR x.state = p_state) AND (x.matter_id IS NULL OR app_private.legal_matter_visible(x.matter_id))), '[]'::jsonb);
END $$;

-- A hold on a supplier (a party of the shared list) or an agreement, sent to Finance, which does
-- not approve payments to it until it is lifted. The reason goes to Finance: facts, not advice.
CREATE FUNCTION public.app_legal_hold_place(p_fields jsonb, p_request_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.holds.manage'); x public.app_legal_holds; h public.app_handoffs; f jsonb := coalesce(p_fields, '{}'::jsonb);
  k text := app_private.legal_text(p_request_key, 80); v_party uuid := app_private.legal_uuid(f->>'party_id');
  v_agreement uuid := app_private.legal_uuid(f->>'agreement_id'); v_matter uuid := app_private.legal_uuid(f->>'matter_id');
  why text := app_private.legal_text(f->>'reason', 500);
BEGIN
  PERFORM app_private.legal_require_on();
  IF k IS NULL OR char_length(k) < 8 THEN RAISE EXCEPTION 'request_key_required: a request key of 8 characters or more' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO x FROM public.app_legal_holds WHERE placed_by = me AND request_key = k;
  IF x.id IS NOT NULL THEN RETURN app_private.legal_hold_json(x) || jsonb_build_object('repeated', true); END IF;
  IF v_party IS NULL AND v_agreement IS NULL THEN RAISE EXCEPTION 'hold_target_required: choose a supplier or an agreement' USING ERRCODE = 'WS422'; END IF;
  IF v_agreement IS NOT NULL AND NOT app_private.legal_agreement_visible(v_agreement) THEN RAISE EXCEPTION 'not_found: agreement' USING ERRCODE = 'WS404'; END IF;
  -- Finance holds payments per supplier: a hold always names one, an agreement's hold its other side.
  v_party := coalesce(v_party, (SELECT a.party_id FROM public.app_legal_agreements a WHERE a.id = v_agreement));
  IF v_party IS NULL THEN
    RAISE EXCEPTION 'hold_party_required: a hold names a supplier on the shared list; give the agreement its other side first' USING ERRCODE = 'WS422';
  END IF;
  IF NOT app_private.party_exists(v_party) THEN RAISE EXCEPTION 'party_unknown: that party is not on the list' USING ERRCODE = 'WS422'; END IF;
  IF v_matter IS NOT NULL AND NOT app_private.legal_matter_visible(v_matter) THEN RAISE EXCEPTION 'not_found: matter' USING ERRCODE = 'WS404'; END IF;
  IF why IS NULL OR char_length(why) < 3 THEN RAISE EXCEPTION 'reason_required: say why, in words Finance may read' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO x FROM public.app_legal_holds y WHERE y.state = 'on' AND y.party_id IS NOT DISTINCT FROM v_party AND y.agreement_id IS NOT DISTINCT FROM v_agreement;
  IF x.id IS NOT NULL THEN RAISE EXCEPTION 'hold_exists: there is already a hold on it' USING ERRCODE = 'WS409'; END IF;
  INSERT INTO public.app_legal_holds(party_id, agreement_id, matter_id, reason, request_key, placed_by)
  VALUES (v_party, v_agreement, v_matter, why, k, me) RETURNING * INTO x;
  h := app_private.handoff_open('legal_hold', 'app_legal_holds', x.id, 1,
    jsonb_strip_nulls(jsonb_build_object('party_id', v_party, 'agreement_id', v_agreement, 'reason', why, 'state', 'on')));
  UPDATE public.app_legal_holds SET handoff_id = h.id WHERE id = x.id RETURNING * INTO x;
  PERFORM app_private.legal_log('hold', x.id, 'hold_placed', jsonb_build_object('party', v_party, 'handoff', h.id), why, NULL, v_agreement, v_matter);
  RETURN app_private.legal_hold_json(x) || jsonb_build_object('repeated', false);
END $$;

-- Lifting is a new version of the hold, sent to Finance with state 'lifted'.
CREATE FUNCTION public.app_legal_hold_lift(p_id uuid, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.holds.manage'); x public.app_legal_holds; h public.app_handoffs; why text := app_private.legal_text(p_reason, 500);
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO x FROM public.app_legal_holds WHERE id = p_id FOR UPDATE;
  IF x.id IS NULL OR (x.matter_id IS NOT NULL AND NOT app_private.legal_matter_visible(x.matter_id)) THEN RAISE EXCEPTION 'not_found: hold' USING ERRCODE = 'WS404'; END IF;
  IF x.state = 'lifted' THEN RETURN app_private.legal_hold_json(x) || jsonb_build_object('repeated', true); END IF;
  PERFORM app_private.legal_stale(x.version, p_version);
  IF why IS NULL OR char_length(why) < 3 THEN RAISE EXCEPTION 'reason_required: say why it is lifted' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_legal_holds SET state = 'lifted', lift_reason = why, lifted_by = me, lifted_at = now(), version = version + 1
   WHERE id = x.id RETURNING * INTO x;
  h := app_private.handoff_open('legal_hold', 'app_legal_holds', x.id, x.version,
    jsonb_strip_nulls(jsonb_build_object('party_id', x.party_id, 'agreement_id', x.agreement_id, 'reason', why, 'state', 'lifted')));
  UPDATE public.app_legal_holds SET handoff_id = h.id WHERE id = x.id RETURNING * INTO x;
  PERFORM app_private.legal_log('hold', x.id, 'hold_lifted', jsonb_build_object('handoff', h.id), why, NULL, x.agreement_id, x.matter_id);
  RETURN app_private.legal_hold_json(x) || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- settings, people, parties
CREATE FUNCTION public.app_legal_settings_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.legal_require('legal.settings');
  RETURN jsonb_build_object('settings', app_private.legal_settings(), 'enabled', app_private.workspace_on('legal'),
    'switch', (SELECT jsonb_build_object('enabled', s.enabled, 'reason', s.reason, 'changed_by', app_private.person_json(s.changed_by), 'changed_at', s.changed_at)
                 FROM public.app_workspace_switches s WHERE s.kind = 'legal'));
END $$;

CREATE FUNCTION public.app_legal_settings_save(p_fields jsonb, p_enabled boolean DEFAULT NULL, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.settings'); f jsonb := coalesce(p_fields, '{}'::jsonb); s jsonb := '{}'::jsonb; n integer;
BEGIN
  IF jsonb_typeof(f) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(f) x WHERE x NOT IN ('obligation_notice_days', 'request_due_days')) THEN
    RAISE EXCEPTION 'unknown_field: obligation_notice_days, request_due_days' USING ERRCODE = 'WS422';
  END IF;
  IF f ? 'obligation_notice_days' THEN
    n := CASE WHEN (f->>'obligation_notice_days') ~ '^\d{1,3}$' THEN (f->>'obligation_notice_days')::integer END;
    IF n IS NULL OR n > 90 THEN RAISE EXCEPTION 'invalid_fields: reminder days are 0 to 90' USING ERRCODE = 'WS422'; END IF;
    s := s || jsonb_build_object('obligation_notice_days', n);
  END IF;
  IF f ? 'request_due_days' THEN
    n := CASE WHEN (f->>'request_due_days') ~ '^\d{1,3}$' THEN (f->>'request_due_days')::integer END;
    IF n IS NULL OR n > 60 THEN RAISE EXCEPTION 'invalid_fields: answer days are 0 to 60' USING ERRCODE = 'WS422'; END IF;
    s := s || jsonb_build_object('request_due_days', n);
  END IF;
  IF s <> '{}'::jsonb THEN
    UPDATE public.app_workspaces SET settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('legal', coalesce(settings->'legal', '{}'::jsonb) || s)
     WHERE id = app_private.workspace_of_kind('legal');
    PERFORM app_private.legal_log('settings', NULL, 'settings_changed', s);
  END IF;
  IF p_enabled IS NOT NULL AND p_enabled IS DISTINCT FROM app_private.workspace_on('legal') THEN
    PERFORM app_private.workspace_enabled_set('legal', p_enabled, p_reason);
    PERFORM app_private.legal_log('settings', NULL, CASE WHEN p_enabled THEN 'workspace_on' ELSE 'workspace_off' END, '{}'::jsonb, p_reason);
  END IF;
  RETURN public.app_legal_settings_get();
END $$;

-- People to choose from: 'reviewer' (holders of the review permission, for triage), or 'anyone'
-- (an active person, for a duty's owner, an agreement's owner or a matter's people).
CREATE FUNCTION public.app_legal_people(p_purpose text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('legal');
BEGIN
  PERFORM app_private.legal_require(NULL);
  IF p_purpose = 'reviewer' THEN
    IF NOT (app_private.legal_holds_key('legal.triage') OR app_private.legal_holds_key('legal.review')) THEN
      RAISE EXCEPTION 'permission_required: legal.triage' USING ERRCODE = 'WS403';
    END IF;
    RETURN coalesce((SELECT jsonb_agg(app_private.person_json(u.id) ORDER BY u.name_ar) FROM public.users u
      WHERE u.is_active AND coalesce(app_private.user_scope(ws, u.id, 'legal.review'), 'none') <> 'none'), '[]'::jsonb);
  ELSIF p_purpose = 'anyone' THEN
    IF NOT (app_private.legal_holds_key('legal.obligations.manage') OR app_private.legal_holds_key('legal.matters.manage')
            OR app_private.legal_holds_key('legal.review')) THEN
      RAISE EXCEPTION 'permission_required: legal.obligations.manage' USING ERRCODE = 'WS403';
    END IF;
    RETURN coalesce((SELECT jsonb_agg(app_private.person_json(u.id) ORDER BY u.name_ar) FROM (
      SELECT * FROM public.users u WHERE u.is_active ORDER BY u.name_ar LIMIT 1000) u), '[]'::jsonb);
  END IF;
  RAISE EXCEPTION 'invalid_fields: reviewer or anyone' USING ERRCODE = 'WS422';
END $$;

-- Names and numbers of parties on the shared list, for choosing the other side of an
-- agreement, a hold or a matter (no bank or trade details).
CREATE FUNCTION public.app_legal_parties(p_search text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE q text := app_private.legal_text(p_search, 100);
BEGIN
  PERFORM app_private.legal_require(NULL);
  IF NOT (app_private.legal_holds_key('legal.review') OR app_private.legal_holds_key('legal.holds.manage') OR app_private.legal_holds_key('legal.matters.manage')) THEN
    RAISE EXCEPTION 'permission_required: legal.review' USING ERRCODE = 'WS403';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name_ar', p.name_ar, 'name_en', p.name_en, 'cr_number', p.cr_number) ORDER BY coalesce(p.name_ar, p.name_en))
    FROM (SELECT * FROM public.app_parties p WHERE p.status = 'active'
            AND (q IS NULL OR p.name_ar ILIKE '%' || q || '%' OR p.name_en ILIKE '%' || q || '%' OR p.cr_number LIKE '%' || q || '%')
          ORDER BY coalesce(p.name_ar, p.name_en) LIMIT 50) p), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------- access
REVOKE ALL ON FUNCTION app_private.legal_stale(integer, integer), app_private.legal_money(text), app_private.legal_amounts(jsonb),
  app_private.legal_file_json(public.app_legal_files), app_private.legal_files_of(text, uuid), app_private.legal_history(text, uuid),
  app_private.legal_current_version(uuid), app_private.legal_pack(uuid), app_private.legal_pack_sha(uuid), app_private.legal_current_clearance(uuid),
  app_private.legal_current_link(uuid, text), app_private.legal_current_execution(uuid), app_private.legal_agreement_state(uuid),
  app_private.legal_agreement_touch(uuid), app_private.legal_void_stale(uuid, text), app_private.legal_answer_origin(uuid),
  app_private.legal_version_json(public.app_legal_versions), app_private.legal_clearance_json(public.app_legal_clearances, text),
  app_private.legal_link_json(public.app_legal_decision_links), app_private.legal_execution_json(public.app_legal_executions),
  app_private.legal_signed_copy_json(public.app_legal_signed_copies), app_private.legal_obligation_json(public.app_legal_obligations),
  app_private.legal_hold_json(public.app_legal_holds), app_private.legal_request_json(public.app_legal_requests, boolean),
  app_private.legal_agreement_json(public.app_legal_agreements), app_private.legal_agreement_detail(public.app_legal_agreements),
  app_private.legal_matter_json(public.app_legal_matters, boolean), app_private.legal_terms_json(public.app_legal_standard_terms)
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.app_legal_today(), public.app_legal_requests_list(text[], text, text, integer), public.app_legal_request_get(uuid),
  public.app_legal_request_submit(jsonb, text), public.app_legal_request_act(uuid, integer, text, jsonb), public.app_legal_intake(uuid),
  public.app_legal_intake_refuse(uuid, text), public.app_legal_agreements_list(text[], text, integer), public.app_legal_agreement_get(uuid),
  public.app_legal_agreement_save(uuid, integer, jsonb, text), public.app_legal_version_add(uuid, integer, jsonb),
  public.app_legal_annex_set(uuid, integer, uuid, text, boolean), public.app_legal_issue_save(uuid, integer, uuid, jsonb),
  public.app_legal_clear(uuid, integer, text, text, text, text), public.app_legal_decision_link_add(uuid, integer, jsonb),
  public.app_legal_decision_link_void(uuid, text), public.app_legal_execution_decide(uuid, integer, text, text, text),
  public.app_legal_signed_copy_add(uuid, integer, jsonb), public.app_legal_signed_copy_check(uuid, integer, text, jsonb, text),
  public.app_legal_note_add(text, uuid, text), public.app_legal_file_attach(text, uuid, uuid, text, text), public.app_legal_file_remove(uuid),
  public.app_legal_matters_list(), public.app_legal_matter_get(uuid), public.app_legal_matter_save(uuid, integer, jsonb, text),
  public.app_legal_matter_person_set(uuid, integer, uuid, text, boolean), public.app_legal_obligations_list(text[], boolean, integer),
  public.app_legal_obligation_save(uuid, integer, jsonb, text), public.app_legal_obligation_close(uuid, integer, text, text, uuid),
  public.app_legal_standard_terms_list(), public.app_legal_standard_terms_add(jsonb, text), public.app_legal_standard_terms_decide(uuid, text, text),
  public.app_legal_holds_list(text), public.app_legal_hold_place(jsonb, text), public.app_legal_hold_lift(uuid, integer, text),
  public.app_legal_settings_get(), public.app_legal_settings_save(jsonb, boolean, text), public.app_legal_people(text), public.app_legal_parties(text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_legal_today(), public.app_legal_requests_list(text[], text, text, integer), public.app_legal_request_get(uuid),
  public.app_legal_request_submit(jsonb, text), public.app_legal_request_act(uuid, integer, text, jsonb), public.app_legal_intake(uuid),
  public.app_legal_intake_refuse(uuid, text), public.app_legal_agreements_list(text[], text, integer), public.app_legal_agreement_get(uuid),
  public.app_legal_agreement_save(uuid, integer, jsonb, text), public.app_legal_version_add(uuid, integer, jsonb),
  public.app_legal_annex_set(uuid, integer, uuid, text, boolean), public.app_legal_issue_save(uuid, integer, uuid, jsonb),
  public.app_legal_clear(uuid, integer, text, text, text, text), public.app_legal_decision_link_add(uuid, integer, jsonb),
  public.app_legal_decision_link_void(uuid, text), public.app_legal_execution_decide(uuid, integer, text, text, text),
  public.app_legal_signed_copy_add(uuid, integer, jsonb), public.app_legal_signed_copy_check(uuid, integer, text, jsonb, text),
  public.app_legal_note_add(text, uuid, text), public.app_legal_file_attach(text, uuid, uuid, text, text), public.app_legal_file_remove(uuid),
  public.app_legal_matters_list(), public.app_legal_matter_get(uuid), public.app_legal_matter_save(uuid, integer, jsonb, text),
  public.app_legal_matter_person_set(uuid, integer, uuid, text, boolean), public.app_legal_obligations_list(text[], boolean, integer),
  public.app_legal_obligation_save(uuid, integer, jsonb, text), public.app_legal_obligation_close(uuid, integer, text, text, uuid),
  public.app_legal_standard_terms_list(), public.app_legal_standard_terms_add(jsonb, text), public.app_legal_standard_terms_decide(uuid, text, text),
  public.app_legal_holds_list(text), public.app_legal_hold_place(jsonb, text), public.app_legal_hold_lift(uuid, integer, text),
  public.app_legal_settings_get(), public.app_legal_settings_save(jsonb, boolean, text), public.app_legal_people(text), public.app_legal_parties(text)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

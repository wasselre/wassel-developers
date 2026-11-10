-- Legal, corrections from the release reviews of 88edd51 (round R12, 2026-11-10; docs/legal.md).
--
-- * R12-B-1: a signed agreement no longer changes. Once a signed copy is verified, a new version,
--   an annex, a change of the other side, cancelling, a new clearance and new business or Finance
--   decisions are refused (agreement_signed); a change is an amendment, a new agreement that names
--   the one it amends (amends_id). A newer version a sender sends about a signed agreement opens an
--   amendment too. The sender's answer keeps the last verified signed copy.
-- * R12-B-2: a business or Finance decision linked from a handoff must be about this agreement (its
--   source record, or its other side) and never Legal's own legal_hold; the signatory is refused
--   when they recorded the outside evidence behind a linked handoff (owner ruling D-2).
-- * R12-B-3: closing a request or cancelling an agreement that came from a handoff refuses that
--   handoff with the reason, so the sender is not left waiting.
-- * R12-B-4: Legal marks named and keeps only files uploaded for it (linked nowhere else); an
--   earlier file attached to Legal keeps its own label and stays its workspace's.
-- * R12-B-5: the answer time setting gives a new request its due date when none is given.
-- * R12-U-1: checking your own signed copy is refused with Legal's own code (copy_by_uploader), and
--   each copy says whether the reader may check it (can_check).
-- * R12-U-2: each hold says whether the reader may lift it (can.lift); standard terms say whether
--   the reader may approve or retire them.
-- * R12-U-5 / B-7, R15-B-2: Today counts only the requests the person can see and the handoffs their
--   receiving key reaches (its reach worked out once per call, then a plain test per row).
-- * R12-U-7: a decision recorded by hand has its own date refusal (decision_date_invalid).
-- * R12-U-10: whoever may ask Legal follows their own requests.
-- * Groundwork 20261111140400: taking on and refusing a handoff need the receiving key's own reach
--   (handoff_side_reaches); Today's count follows it.
--
-- Additive: one new column (app_legal_agreements.amends_id), three new functions; the others are
-- replaced with the same signatures. No data changes.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- amendments
ALTER TABLE public.app_legal_agreements ADD COLUMN amends_id uuid REFERENCES public.app_legal_agreements(id);
CREATE INDEX app_legal_agreements_amends ON public.app_legal_agreements(amends_id) WHERE amends_id IS NOT NULL;

-- Signed: a verified signed copy exists. From then on the agreement does not change.
CREATE FUNCTION app_private.legal_is_signed(p_agreement uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_legal_signed_copies s WHERE s.agreement_id = p_agreement AND s.status = 'verified') $$;

CREATE FUNCTION app_private.legal_refuse_signed(p_agreement uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.legal_is_signed(p_agreement) THEN
    RAISE EXCEPTION 'agreement_signed: a signed agreement does not change; start an amendment' USING ERRCODE = 'WS409';
  END IF;
END $$;

-- ---------------------------------------------------------------- papers uploaded for Legal (R12-B-4)
-- A file the caller uploaded that is linked nowhere else: not on a record, a library folder, a
-- property row, marketing, a handoff or a bank check. Only such a file becomes Legal's (named and
-- kept); an earlier file attached to Legal keeps its own label and stays its workspace's.
CREATE FUNCTION app_private.legal_fresh_upload(p_file uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb; tbl text; hit boolean;
BEGIN
  SELECT to_jsonb(x) INTO f FROM public.files x WHERE x.id = p_file;
  IF f IS NULL OR (f->>'uploaded_by_user_id') IS DISTINCT FROM app_private.app_user_id()::text THEN RETURN false; END IF;
  IF (f->>'record_id') IS NOT NULL OR (f->>'folder_id') IS NOT NULL THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.app_handoff_files h WHERE h.file_id = p_file)
     OR EXISTS (SELECT 1 FROM public.app_party_bank b WHERE b.evidence_file_id = p_file) THEN RETURN false; END IF;
  FOREACH tbl IN ARRAY ARRAY['file_links', 'document_links', 'app_pm_files', 'mos_assets'] LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE file_id = $1)', tbl) INTO hit USING p_file;
      IF hit THEN RETURN false; END IF;
    END IF;
  END LOOP;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION app_private.legal_request_visible(p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_legal_requests; s text; me uuid := app_private.legal_actor();
BEGIN
  IF me IS NULL OR p_id IS NULL THEN RETURN false; END IF;
  SELECT * INTO r FROM public.app_legal_requests WHERE id = p_id;
  IF r.id IS NULL THEN RETURN false; END IF;
  s := app_private.legal_scope('legal.requests.view');
  IF s = 'all' THEN RETURN true; END IF;
  -- Whoever may ask Legal follows their own requests (R12-U-10).
  IF me = r.requester_id AND app_private.legal_holds_key('legal.requests.create') THEN RETURN true; END IF;
  IF s = 'none' THEN RETURN false; END IF;
  IF me = r.requester_id OR me = r.assigned_to THEN RETURN true; END IF;
  RETURN s = 'team' AND (app_private.legal_in_team(r.requester_id) OR app_private.legal_in_team(r.assigned_to));
END $$;
CREATE OR REPLACE FUNCTION app_private.legal_file_attach_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.files f WHERE f.id = NEW.file_id) THEN
    RAISE EXCEPTION 'file_unknown: That file does not exist' USING ERRCODE = 'WS404';
  END IF;
  IF NEW.kind = 'origin' THEN
    IF coalesce(current_setting('app.legal_origin_file', true), '') <> NEW.file_id::text THEN
      RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT app_private.file_attachable(NEW.file_id) THEN
    RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
  END IF;
  -- Only a paper uploaded for Legal becomes Legal's to keep (R12-B-4).
  IF app_private.legal_fresh_upload(NEW.file_id) THEN
    PERFORM app_private.file_keep(NEW.file_id, 'legal');
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION app_private.legal_attach(p_entity text, p_entity_id uuid, p_file uuid, p_kind text,
  p_sha256 text DEFAULT NULL, p_note text DEFAULT NULL) RETURNS public.app_legal_files
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE x public.app_legal_files; me uuid := app_private.legal_actor();
BEGIN
  IF p_file IS NULL THEN RAISE EXCEPTION 'file_required: Choose a file' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO x FROM public.app_legal_files f
   WHERE f.entity = p_entity AND f.entity_id = p_entity_id AND f.file_id = p_file AND f.kind = p_kind AND f.removed_at IS NULL;
  IF x.id IS NOT NULL THEN RETURN x; END IF;
  INSERT INTO public.app_legal_files(entity, entity_id, file_id, kind, sha256, note, added_by)
  VALUES (p_entity, p_entity_id, p_file, p_kind, app_private.legal_sha(p_sha256), app_private.legal_text(p_note, 500), me)
  RETURNING * INTO x;
  IF p_kind <> 'origin' AND me IS NOT NULL AND app_private.legal_fresh_upload(p_file) THEN
    UPDATE public.files SET confidentiality = 'restricted' WHERE id = p_file AND confidentiality IS DISTINCT FROM 'restricted';
  END IF;
  RETURN x;
END $$;
CREATE OR REPLACE FUNCTION app_private.legal_answer_origin(p_agreement uuid) RETURNS void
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
  SELECT * INTO s FROM public.app_legal_signed_copies x WHERE x.agreement_id = p_agreement AND x.status = 'verified'
   ORDER BY x.verified_at DESC LIMIT 1;
  IF s.id IS NOT NULL THEN
    ans := ans || jsonb_build_object('signed_copy', jsonb_build_object('id', s.id, 'file_id', s.file_id, 'sha256', s.sha256, 'verified_at', s.verified_at));
  END IF;
  PERFORM app_private.handoff_answer(h.id, c.decision, ans);
  UPDATE public.app_legal_requests SET status = 'answered', version = version + 1, updated_by = app_private.legal_actor(), updated_at = now()
   WHERE handoff_id = h.id AND status IN ('new', 'needs_info', 'in_review');
END $$;
CREATE OR REPLACE FUNCTION app_private.legal_signed_copy_json(s public.app_legal_signed_copies) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', s.id, 'execution_id', s.execution_id,
    'version_no', (SELECT v.version_no FROM public.app_legal_versions v WHERE v.id = s.version_id),
    'file_id', s.file_id, 'file_name', (SELECT f.original_name FROM public.files f WHERE f.id = s.file_id), 'sha256', s.sha256,
    'status', s.status, 'note', s.note, 'corrects_id', s.corrects_id, 'correction_reason', s.correction_reason, 'checks', s.checks,
    'check_note', s.check_note, 'uploaded_by', app_private.person_json(s.uploaded_by), 'uploaded_at', s.uploaded_at,
    'verified_by', app_private.person_json(s.verified_by), 'verified_at', s.verified_at,
    'rejected_by', app_private.person_json(s.rejected_by), 'rejected_at', s.rejected_at, 'reject_reason', s.reject_reason,
    'version', s.version,
    -- A second person checks a waiting copy (R12-U-1).
    'can_check', s.status = 'reconciliation' AND app_private.workspace_on('legal') AND app_private.legal_holds_key('legal.evidence.verify')
      AND s.uploaded_by IS DISTINCT FROM app_private.legal_actor()) $$;
CREATE OR REPLACE FUNCTION app_private.legal_hold_json(x public.app_legal_holds) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', x.id, 'party', app_private.party_label(x.party_id),
    'agreement', CASE WHEN x.agreement_id IS NOT NULL THEN
      (SELECT jsonb_build_object('id', a.id, 'number', a.number, 'title', a.title) FROM public.app_legal_agreements a WHERE a.id = x.agreement_id) END,
    'matter_id', CASE WHEN x.matter_id IS NOT NULL AND app_private.legal_matter_visible(x.matter_id) THEN x.matter_id END,
    'reason', x.reason, 'state', x.state, 'lift_reason', x.lift_reason, 'version', x.version,
    'placed_by', app_private.person_json(x.placed_by), 'placed_at', x.placed_at,
    'lifted_by', app_private.person_json(x.lifted_by), 'lifted_at', x.lifted_at,
    'handoff', (SELECT app_private.handoff_json(h) FROM public.app_handoffs h WHERE h.id = x.handoff_id),
    'can', jsonb_build_object('lift', x.state = 'on' AND app_private.workspace_on('legal') AND app_private.legal_holds_key('legal.holds.manage'))) $$;
CREATE OR REPLACE FUNCTION app_private.legal_terms_json(t public.app_legal_standard_terms) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', t.id, 'version_no', t.version_no, 'title', t.title, 'file_id', t.file_id,
    'file_name', (SELECT f.original_name FROM public.files f WHERE f.id = t.file_id), 'sha256', t.sha256, 'note', t.note,
    'status', t.status, 'created_by', app_private.person_json(t.created_by), 'created_at', t.created_at,
    'approved_by', app_private.person_json(t.approved_by), 'approved_at', t.approved_at,
    'retired_by', app_private.person_json(t.retired_by), 'retired_at', t.retired_at, 'retire_reason', t.retire_reason,
    'can_approve', t.status = 'draft' AND app_private.workspace_on('legal') AND app_private.legal_holds_key('legal.standard_terms.approve')
      AND (t.created_by IS DISTINCT FROM app_private.legal_actor() OR app_private.is_system_owner()),
    'can_retire', t.status = 'approved' AND app_private.workspace_on('legal') AND app_private.legal_holds_key('legal.standard_terms.approve')) $$;
CREATE OR REPLACE FUNCTION app_private.legal_agreement_json(a public.app_legal_agreements) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', a.id, 'number', a.number, 'title', a.title, 'kind', a.kind, 'status', a.status,
    'party', app_private.party_label(a.party_id), 'counterparty', a.counterparty,
    'origin', jsonb_build_object('kind', a.origin_kind, 'table', a.origin_table, 'id', a.origin_id, 'version', a.origin_version, 'handoff_id', a.handoff_id),
    'owner', app_private.person_json(a.owner_id), 'reviewer', app_private.person_json(a.reviewer_id),
    'execution_required', a.execution_required,
    'version_no', (SELECT max(v.version_no) FROM public.app_legal_versions v WHERE v.agreement_id = a.id),
    'on_hold', EXISTS (SELECT 1 FROM public.app_legal_holds x WHERE x.state = 'on' AND (x.agreement_id = a.id OR (a.party_id IS NOT NULL AND x.party_id = a.party_id))),
    'amends_id', a.amends_id, 'updated_at', a.updated_at, 'version', a.version) $$;
CREATE OR REPLACE FUNCTION app_private.legal_agreement_detail(a public.app_legal_agreements) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_actor(); v public.app_legal_versions; c public.app_legal_clearances; e public.app_legal_executions;
  sha text; biz public.app_legal_decision_links; fin public.app_legal_decision_links; private_side boolean; live boolean;
  valid boolean; may_decide boolean; signed boolean; by_hand boolean;
BEGIN
  v := app_private.legal_current_version(a.id);
  sha := app_private.legal_pack_sha(a.id);
  c := app_private.legal_current_clearance(a.id);
  e := app_private.legal_current_execution(a.id);
  IF v.id IS NOT NULL THEN biz := app_private.legal_current_link(v.id, 'business'); fin := app_private.legal_current_link(v.id, 'finance'); END IF;
  private_side := app_private.legal_staff() OR app_private.legal_holds_key('legal.execution.decide');
  live := a.status <> 'cancelled' AND app_private.workspace_on('legal');
  signed := app_private.legal_is_signed(a.id);
  -- The signatory did not record any of its decisions by hand, nor the outside evidence behind one (D-2).
  by_hand := (biz.source = 'manual' AND biz.recorded_by = me) OR (fin.source = 'manual' AND fin.recorded_by = me)
    OR EXISTS (SELECT 1 FROM public.app_handoffs h WHERE h.id IN (biz.handoff_id, fin.handoff_id) AND h.answered_mode = 'manual' AND h.evidence_by = me);
  valid := c.id IS NOT NULL AND c.pack_sha256 = sha AND c.decision IN ('cleared', 'cleared_with_conditions');
  may_decide := live AND a.execution_required AND valid AND biz.id IS NOT NULL AND fin.id IS NOT NULL AND e.id IS NULL
    AND app_private.legal_holds_key('legal.execution.decide');
  RETURN app_private.legal_agreement_json(a) || jsonb_build_object(
    'request', (SELECT jsonb_build_object('id', r.id, 'number', r.number, 'subject', r.subject, 'status', r.status, 'summary', r.summary)
                  FROM public.app_legal_requests r WHERE r.id = a.request_id AND app_private.legal_request_visible(r.id)),
    'handoff', (SELECT app_private.handoff_json(h) FROM public.app_handoffs h WHERE h.id = a.handoff_id),
    'signed', signed,
    'amends', (SELECT jsonb_build_object('id', o.id, 'number', o.number, 'title', o.title) FROM public.app_legal_agreements o
                WHERE o.id = a.amends_id AND app_private.legal_agreement_visible(o.id)),
    'amendments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'number', x.number, 'title', x.title, 'status', x.status) ORDER BY x.created_at)
                              FROM public.app_legal_agreements x WHERE x.amends_id = a.id AND app_private.legal_agreement_visible(x.id)), '[]'::jsonb),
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
      'edit_pack', live AND NOT signed AND app_private.legal_holds_key('legal.review'),
      'amend', live AND signed AND app_private.legal_holds_key('legal.review'),
      'assign', live AND app_private.legal_holds_key('legal.triage'),
      'add_version', live AND NOT signed AND app_private.legal_holds_key('legal.review'),
      'issue', live AND v.id IS NOT NULL AND app_private.legal_holds_key('legal.review'),
      'clear', live AND NOT signed AND v.id IS NOT NULL AND app_private.legal_holds_key('legal.clear'),
      'link', live AND NOT signed AND v.id IS NOT NULL AND (app_private.legal_holds_key('legal.review') OR app_private.legal_holds_key('legal.clear')),
      'link_business', live AND NOT signed AND v.id IS NOT NULL AND (app_private.legal_holds_key('legal.review') OR app_private.legal_holds_key('legal.clear') OR a.owner_id = me),
      'decide', may_decide AND c.decided_by IS DISTINCT FROM me AND NOT by_hand,
      'decide_blocked', CASE WHEN NOT app_private.legal_holds_key('legal.execution.decide') OR NOT a.execution_required THEN NULL
        WHEN NOT valid THEN 'not_cleared' WHEN biz.id IS NULL OR fin.id IS NULL THEN 'decisions_missing'
        WHEN e.id IS NOT NULL THEN 'already_decided' WHEN c.decided_by = me THEN 'own_clearance'
        WHEN by_hand THEN 'evidence_by_self' END,
      'add_signed_copy', live AND e.id IS NOT NULL AND e.decision = 'accepted' AND (app_private.legal_holds_key('legal.review')
        OR app_private.legal_holds_key('legal.evidence.verify') OR app_private.legal_holds_key('legal.execution.decide')),
      'verify', live AND app_private.legal_holds_key('legal.evidence.verify'),
      'note', live AND private_side,
      'attach', live AND app_private.legal_holds_key('legal.review'),
      'hold', live AND app_private.legal_holds_key('legal.holds.manage') AND app_private.legal_holds_key('legal.agreements.view'),
      'obligation', live AND app_private.legal_holds_key('legal.obligations.manage'),
      'cancel', live AND NOT signed AND app_private.legal_holds_key('legal.clear')));
END $$;
CREATE OR REPLACE FUNCTION public.app_legal_today() RETURNS jsonb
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
        'requests', (SELECT count(*) FROM public.app_legal_requests r WHERE r.assigned_to IS NULL AND r.status NOT IN ('closed', 'withdrawn')
                      AND app_private.legal_request_visible(r.id)),
        'handoffs', (WITH reach AS MATERIALIZED (
                        SELECT x.scope, app_private.app_user_id() AS me, CASE WHEN x.scope = 'team' THEN app_private.handoff_team('legal') END AS team
                          FROM (SELECT app_private.handoff_key_scope('legal', 'legal.agreements.view') AS scope) x)
                      SELECT count(*) FROM public.app_handoffs h JOIN public.app_handoff_types t ON t.key = h.type CROSS JOIN reach r
                       WHERE t.to_kind = 'legal' AND t.to_key = 'legal.agreements.view' AND h.status = 'open'
                         AND app_private.handoff_reached(h, r.scope, r.me, r.team))) END,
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
CREATE OR REPLACE FUNCTION public.app_legal_request_submit(p_fields jsonb, p_request_key text) RETURNS jsonb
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
  -- The usual answer time gives the due date when none is given (R12-B-5).
  IF v_due IS NULL AND coalesce((app_private.legal_settings()->>'request_due_days')::integer, 0) > 0 THEN
    v_due := app_private.gw_today() + (app_private.legal_settings()->>'request_due_days')::integer;
  END IF;
  IF v_party IS NOT NULL AND NOT app_private.party_exists(v_party) THEN RAISE EXCEPTION 'party_unknown: that party is not on the list' USING ERRCODE = 'WS422'; END IF;
  IF v_project IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records x WHERE x.id = v_project) THEN v_project := NULL; END IF;
  INSERT INTO public.app_legal_requests(number, kind, subject, question, requester_id, request_key, due_on, party_id, project_id, updated_by)
  VALUES ('LR-' || lpad(nextval('public.app_legal_request_seq')::text, 4, '0'), v_kind, v_subject, v_question, me, k, v_due, v_party, v_project, me)
  RETURNING * INTO r;
  PERFORM app_private.legal_log('request', r.id, 'request_submitted', jsonb_build_object('kind', v_kind), NULL, r.id);
  RETURN app_private.legal_request_json(r, true) || jsonb_build_object('repeated', false);
END $$;
CREATE OR REPLACE FUNCTION public.app_legal_request_act(p_id uuid, p_version integer, p_action text, p_fields jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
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
      -- The sender is told: the handoff it came from is refused with the reason (R12-B-3).
      IF r.handoff_id IS NOT NULL AND (SELECT h.status FROM public.app_handoffs h WHERE h.id = r.handoff_id) IN ('open', 'accepted') THEN
        PERFORM app_private.handoff_refuse(r.handoff_id, 'closed_by_legal', t);
      END IF;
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
CREATE OR REPLACE FUNCTION public.app_legal_intake(p_handoff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.triage'); h public.app_handoffs; t public.app_handoff_types; r public.app_legal_requests;
  a public.app_legal_agreements; pl jsonb; v_kind text; v_exec boolean; v_title text; v_party uuid; v_file uuid; joined boolean := false;
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff FOR UPDATE;
  -- D-6: taking on a new handoff needs the receiving key at 'all'.
  IF h.id IS NULL OR NOT app_private.handoff_visible(h.type) OR NOT app_private.handoff_side_reaches(h, 'to') THEN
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

  -- A newer version joins the open work on the same source, unless that agreement is signed:
  -- then it opens an amendment (R12-B-1).
  SELECT * INTO r FROM public.app_legal_requests x
   WHERE x.origin_table = h.source_table AND x.origin_id = h.source_id AND x.status NOT IN ('closed', 'withdrawn')
     AND NOT (x.agreement_id IS NOT NULL AND app_private.legal_is_signed(x.agreement_id))
   ORDER BY x.created_at DESC LIMIT 1 FOR UPDATE;
  IF r.id IS NULL THEN
    INSERT INTO public.app_legal_requests(number, kind, subject, question, origin_kind, origin_table, origin_id, origin_version, handoff_id,
      party_id, requester_id, status, due_on, updated_by)
    VALUES ('LR-' || lpad(nextval('public.app_legal_request_seq')::text, 4, '0'), 'agreement_review', v_title,
      coalesce(app_private.legal_text(pl->>'question', 4000), app_private.legal_text(pl->>'note', 4000), t.label_ar || ' / ' || t.label_en),
      t.from_kind, h.source_table, h.source_id, h.source_version, h.id, v_party, coalesce(h.opened_by, me), 'new',
      CASE WHEN coalesce((app_private.legal_settings()->>'request_due_days')::integer, 0) > 0
           THEN app_private.gw_today() + (app_private.legal_settings()->>'request_due_days')::integer END, me)
    RETURNING * INTO r;
    INSERT INTO public.app_legal_agreements(number, title, kind, party_id, request_id, origin_kind, origin_table, origin_id, origin_version,
      handoff_id, owner_id, execution_required, status, amends_id, created_by, updated_by)
    VALUES ('LA-' || lpad(nextval('public.app_legal_agreement_seq')::text, 4, '0'), v_title, v_kind, v_party, r.id, t.from_kind,
      h.source_table, h.source_id, h.source_version, h.id, h.opened_by, v_exec, 'draft',
      (SELECT o.id FROM public.app_legal_agreements o WHERE o.origin_table = h.source_table AND o.origin_id = h.source_id
          AND app_private.legal_is_signed(o.id) ORDER BY o.created_at DESC LIMIT 1), me, me)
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
CREATE OR REPLACE FUNCTION public.app_legal_intake_refuse(p_handoff uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.triage'); h public.app_handoffs; why text := app_private.legal_text(p_reason, 500);
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff;
  IF h.id IS NULL OR NOT app_private.handoff_visible(h.type) OR NOT app_private.handoff_side_reaches(h, 'to')
     OR (SELECT to_kind FROM public.app_handoff_types WHERE key = h.type) <> 'legal' THEN
    RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404';
  END IF;
  IF why IS NULL OR char_length(why) < 3 THEN RAISE EXCEPTION 'reason_required: say why Legal does not take it on' USING ERRCODE = 'WS422'; END IF;
  h := app_private.handoff_refuse(h.id, 'not_for_legal', why);
  PERFORM app_private.legal_log('handoff', h.id, 'handoff_refused', jsonb_build_object('type', h.type), why);
  RETURN app_private.handoff_json(h);
END $$;
CREATE OR REPLACE FUNCTION public.app_legal_agreement_save(p_id uuid, p_version integer, p_fields jsonb, p_request_key text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require(NULL); a public.app_legal_agreements; r public.app_legal_requests; f jsonb := coalesce(p_fields, '{}'::jsonb);
  k text := app_private.legal_text(p_request_key, 80); v_party uuid; v_owner uuid; v_reviewer uuid; v_title text; v_kind text;
  party_changed boolean := false; changed text[] := '{}'; o public.app_legal_agreements;
BEGIN
  PERFORM app_private.legal_require_on();
  IF jsonb_typeof(f) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(f) x WHERE x NOT IN
      ('title', 'kind', 'party_id', 'counterparty', 'request_id', 'owner_id', 'reviewer_id', 'execution_required', 'cancel_reason', 'amends_id')) THEN
    RAISE EXCEPTION 'unknown_field: title, kind, party_id, counterparty, request_id, owner_id, reviewer_id, execution_required, cancel_reason, amends_id' USING ERRCODE = 'WS422';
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
    -- An amendment names the signed agreement it changes and starts from its other side and owner.
    IF nullif(f->>'amends_id', '') IS NOT NULL THEN
      SELECT * INTO o FROM public.app_legal_agreements WHERE id = app_private.legal_uuid(f->>'amends_id');
      IF o.id IS NULL OR NOT app_private.legal_agreement_visible(o.id) THEN RAISE EXCEPTION 'not_found: agreement' USING ERRCODE = 'WS404'; END IF;
      IF NOT app_private.legal_is_signed(o.id) THEN
        RAISE EXCEPTION 'amends_invalid: only a signed agreement is amended; change this one directly' USING ERRCODE = 'WS409';
      END IF;
      IF NOT f ? 'party_id' THEN v_party := o.party_id; END IF;
      IF NOT f ? 'owner_id' THEN v_owner := o.owner_id; END IF;
    END IF;
    v_title := app_private.legal_text(f->>'title', 200);
    v_kind := coalesce(nullif(f->>'kind', ''), o.kind, 'other');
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
      amends_id, request_key, created_by, updated_by)
    VALUES ('LA-' || lpad(nextval('public.app_legal_agreement_seq')::text, 4, '0'), v_title, v_kind, v_party,
      CASE WHEN f ? 'counterparty' THEN app_private.legal_text(f->>'counterparty', 200) ELSE o.counterparty END, r.id,
      coalesce(v_owner, r.requester_id, me), me,
      coalesce((f->>'execution_required')::boolean, o.execution_required, v_kind NOT IN ('order_terms', 'employment_terms')), o.id, k, me, me)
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
  -- A signed agreement keeps its pack and stands (R12-B-1).
  IF f ? 'cancel_reason' OR f ? 'party_id' OR f ? 'counterparty' OR f ? 'execution_required' THEN
    PERFORM app_private.legal_refuse_signed(a.id);
  END IF;
  IF f ? 'cancel_reason' THEN
    PERFORM app_private.legal_require('legal.clear');
    IF app_private.legal_text(f->>'cancel_reason', 500) IS NULL OR char_length(btrim(f->>'cancel_reason')) < 3 THEN
      RAISE EXCEPTION 'reason_required: say why it is cancelled' USING ERRCODE = 'WS422';
    END IF;
    UPDATE public.app_legal_agreements SET status = 'cancelled', cancel_reason = app_private.legal_text(f->>'cancel_reason', 500) WHERE id = a.id;
    -- The sender is told (R12-B-3).
    IF a.handoff_id IS NOT NULL AND (SELECT h.status FROM public.app_handoffs h WHERE h.id = a.handoff_id) IN ('open', 'accepted') THEN
      PERFORM app_private.handoff_refuse(a.handoff_id, 'cancelled_by_legal', app_private.legal_text(f->>'cancel_reason', 500));
    END IF;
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
CREATE OR REPLACE FUNCTION public.app_legal_version_add(p_agreement uuid, p_version integer, p_fields jsonb) RETURNS jsonb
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
  PERFORM app_private.legal_refuse_signed(a.id);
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
CREATE OR REPLACE FUNCTION public.app_legal_annex_set(p_agreement uuid, p_version integer, p_file uuid, p_sha256 text, p_remove boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.review'); a public.app_legal_agreements; v public.app_legal_versions; x public.app_legal_files;
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO a FROM public.app_legal_agreements WHERE id = p_agreement FOR UPDATE;
  IF a.id IS NULL OR NOT app_private.legal_agreement_visible(a.id) THEN RAISE EXCEPTION 'not_found: agreement' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.legal_stale(a.version, p_version);
  IF a.status = 'cancelled' THEN RAISE EXCEPTION 'agreement_cancelled: this agreement was cancelled' USING ERRCODE = 'WS409'; END IF;
  PERFORM app_private.legal_refuse_signed(a.id);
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
CREATE OR REPLACE FUNCTION public.app_legal_clear(p_agreement uuid, p_version integer, p_pack_sha256 text, p_decision text,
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
  PERFORM app_private.legal_refuse_signed(a.id);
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
CREATE OR REPLACE FUNCTION public.app_legal_decision_link_add(p_agreement uuid, p_version integer, p_fields jsonb) RETURNS jsonb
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
  PERFORM app_private.legal_refuse_signed(a.id);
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
    -- An answered decision of another workspace about this agreement: its source record, or its
    -- other side; never Legal's own hold (R12-B-2).
    IF h.status <> 'answered' OR t.to_kind = 'legal' OR t.from_kind = 'legal' OR h.outcome = 'held' OR (v_kind = 'finance' AND t.to_kind <> 'finance')
       OR NOT ((a.origin_id IS NOT NULL AND h.source_id = a.origin_id)
               OR coalesce(a.party_id::text IN (h.payload->>'supplier_party_id', h.payload->>'party_id', h.payload->>'contractor_party_id'), false)) THEN
      RAISE EXCEPTION 'decision_invalid: choose an answered decision of the other workspace about this agreement' USING ERRCODE = 'WS422';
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
      RAISE EXCEPTION 'decision_date_invalid: a date up to today and within the last year' USING ERRCODE = 'WS422';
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
    IF EXISTS (SELECT 1 FROM public.app_legal_executions e WHERE e.voided_at IS NULL AND (e.business_link_id = prev.id OR e.finance_link_id = prev.id)) THEN
      RAISE EXCEPTION 'link_in_use: the signatory decided on this; add a new version instead' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_legal_decision_links SET voided_by = me, voided_at = now(), void_reason = 'replaced' WHERE id = prev.id;
  END IF;
  PERFORM app_private.legal_log('agreement', a.id, 'decision_linked', jsonb_build_object('link', l.id, 'kind', v_kind, 'source', v_source,
    'handoff', h.id, 'version_no', v.version_no), NULL, a.request_id, a.id);
  RETURN app_private.legal_agreement_detail(app_private.legal_agreement_touch(a.id)) || jsonb_build_object('repeated', false);
END $$;
CREATE OR REPLACE FUNCTION public.app_legal_execution_decide(p_agreement uuid, p_version integer, p_pack_sha256 text, p_decision text, p_reason text DEFAULT NULL) RETURNS jsonb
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
  IF (biz.source = 'manual' AND biz.recorded_by = me) OR (fin.source = 'manual' AND fin.recorded_by = me)
     OR EXISTS (SELECT 1 FROM public.app_handoffs h WHERE h.id IN (biz.handoff_id, fin.handoff_id)
                 AND h.answered_mode = 'manual' AND h.evidence_by = me) THEN
    RAISE EXCEPTION 'evidence_by_self: you recorded one of its decisions by hand, so another signatory decides' USING ERRCODE = 'WS403';
  END IF;
  INSERT INTO public.app_legal_executions(agreement_id, version_id, clearance_id, business_link_id, finance_link_id, pack_sha256, decision, reason, decided_by)
  VALUES (a.id, v.id, c.id, biz.id, fin.id, sha, p_decision, why, me)
  RETURNING * INTO e;
  PERFORM app_private.legal_log('agreement', a.id, 'execution_' || p_decision, jsonb_build_object('execution', e.id, 'version_no', v.version_no,
    'pack_sha256', sha), why, a.request_id, a.id);
  RETURN app_private.legal_agreement_detail(app_private.legal_agreement_touch(a.id)) || jsonb_build_object('repeated', false);
END $$;
CREATE OR REPLACE FUNCTION public.app_legal_signed_copy_check(p_id uuid, p_version integer, p_outcome text, p_checks jsonb DEFAULT '{}'::jsonb, p_note text DEFAULT NULL) RETURNS jsonb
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
  IF s.uploaded_by = me THEN RAISE EXCEPTION 'copy_by_uploader: someone other than the person who uploaded it checks it' USING ERRCODE = 'WS403'; END IF;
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

REVOKE ALL ON FUNCTION app_private.legal_is_signed(uuid), app_private.legal_refuse_signed(uuid), app_private.legal_fresh_upload(uuid)
  FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

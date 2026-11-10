-- Legal, corrections from the parent's second recheck of a92b235 (round R18, 2026-11-10; docs/legal.md).
--
-- * R18-B-2: an agreement whose sending workspace already has Legal's answer (a clearance, or the
--   approval recorded while Legal was off) is not cancelled (answered_to_sender): the sender's gate
--   rests on that answer. The sender changes or withdraws its work; a newer version reopens it.
--   can.cancel follows.
-- * R18-B-1: on a signed agreement an open clause issue may only be settled (resolved or accepted
--   risk); reopening one or rewriting its clause or text is refused (agreement_signed).
-- * R18-B-3: app_legal_upload_mark keeps Legal on, the caller not removed from Legal, the caller's own
--   upload and the file conditions; the list of attaching keys is gone (attaching checks its own keys).
--
-- CREATE OR REPLACE of Legal's own functions with the same signatures; nothing else. Replayable on a
-- blank database after 20261111143000.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- Marking an upload: anyone not removed from Legal, with Legal on, for their own fresh file. Marking
-- only narrows the caller's own file; attaching it checks its own permissions (R18-B-3).
CREATE OR REPLACE FUNCTION public.app_legal_upload_mark(p_file uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require(NULL); f public.files;
BEGIN
  PERFORM app_private.legal_require_on();
  IF EXISTS (SELECT 1 FROM public.app_workspace_members m WHERE m.workspace_id = app_private.workspace_of_kind('legal')
               AND m.user_id = me AND m.status = 'removed') THEN
    RAISE EXCEPTION 'permission_required: removed from Legal' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO f FROM public.files x WHERE x.id = p_file;
  IF f.id IS NULL OR f.uploaded_by_user_id IS DISTINCT FROM me THEN
    RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
  END IF;
  IF f.created_at < now() - interval '15 minutes' OR f.record_id IS NOT NULL OR f.folder_id IS NOT NULL
     OR app_private.file_kept_by(p_file) IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.app_handoff_files h WHERE h.file_id = p_file) THEN
    RETURN false;
  END IF;
  INSERT INTO public.app_legal_uploads(file_id, marked_by) VALUES (p_file, me) ON CONFLICT (file_id) DO NOTHING;
  RETURN EXISTS (SELECT 1 FROM public.app_legal_uploads u WHERE u.file_id = p_file AND u.marked_by = me);
END $$;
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
      'amend', live AND signed AND app_private.legal_holds_key('legal.review') AND NOT EXISTS (SELECT 1 FROM public.app_legal_agreements x
        WHERE x.amends_id = a.id AND x.status <> 'cancelled' AND NOT app_private.legal_is_signed(x.id)),
      'assign', live AND app_private.legal_holds_key('legal.triage'),
      'add_version', live AND NOT signed AND app_private.legal_holds_key('legal.review'),
      'issue', live AND v.id IS NOT NULL AND app_private.legal_holds_key('legal.review'),
      'raise_issue', live AND NOT signed AND v.id IS NOT NULL AND app_private.legal_holds_key('legal.review'),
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
      'cancel', live AND NOT signed AND app_private.legal_holds_key('legal.clear')
        AND NOT EXISTS (SELECT 1 FROM public.app_handoffs h WHERE h.id = a.handoff_id AND h.status = 'answered'
        AND h.outcome IS DISTINCT FROM 'changes_required'),
      'cancel_blocked', CASE WHEN live AND NOT signed AND app_private.legal_holds_key('legal.clear') AND EXISTS (SELECT 1 FROM public.app_handoffs h WHERE h.id = a.handoff_id AND h.status = 'answered'
        AND h.outcome IS DISTINCT FROM 'changes_required')
        THEN 'answered_to_sender' END));
END $$;
CREATE OR REPLACE FUNCTION public.app_legal_agreement_save(p_id uuid, p_version integer, p_fields jsonb, p_request_key text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require(NULL); a public.app_legal_agreements; r public.app_legal_requests; f jsonb := coalesce(p_fields, '{}'::jsonb);
  k text := app_private.legal_text(p_request_key, 80); v_party uuid; v_owner uuid; v_reviewer uuid; v_title text; v_kind text;
  party_changed boolean := false; changed text[] := '{}'; o public.app_legal_agreements; v_open boolean;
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
      -- One amendment at a time: finish or cancel the open one first (R16-U-1).
      SELECT EXISTS (SELECT 1 FROM public.app_legal_agreements x WHERE x.amends_id = o.id AND x.status <> 'cancelled'
                      AND NOT app_private.legal_is_signed(x.id)) INTO v_open;
      IF v_open THEN
        RAISE EXCEPTION 'amendment_open: an amendment of this agreement is already open; finish or cancel it first' USING ERRCODE = 'WS409';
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
    -- The sender's gate rests on Legal's answer: it changes or withdraws its work first (R18-B-2).
    IF a.handoff_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_handoffs h WHERE h.id = a.handoff_id AND h.status = 'answered'
        AND h.outcome IS DISTINCT FROM 'changes_required') THEN
      RAISE EXCEPTION 'answered_to_sender: the sending workspace already has Legal''s answer; it changes or withdraws its work first' USING ERRCODE = 'WS409';
    END IF;
    IF app_private.legal_text(f->>'cancel_reason', 500) IS NULL OR char_length(btrim(f->>'cancel_reason')) < 3 THEN
      RAISE EXCEPTION 'reason_required: say why it is cancelled' USING ERRCODE = 'WS422';
    END IF;
    UPDATE public.app_legal_agreements SET status = 'cancelled', cancel_reason = app_private.legal_text(f->>'cancel_reason', 500) WHERE id = a.id;
    -- The sender is told (R12-B-3).
    IF a.handoff_id IS NOT NULL AND (SELECT h.status FROM public.app_handoffs h WHERE h.id = a.handoff_id) IN ('open', 'accepted') THEN
      BEGIN
        PERFORM app_private.handoff_refuse(a.handoff_id, 'cancelled_by_legal', app_private.legal_text(f->>'cancel_reason', 500));
      EXCEPTION WHEN SQLSTATE 'WS403' THEN
        RAISE EXCEPTION 'handoff_colleague: you may not answer the workspace that sent it; a colleague who may answer it does this' USING ERRCODE = 'WS403';
      END;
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
CREATE OR REPLACE FUNCTION public.app_legal_issue_save(p_agreement uuid, p_version integer, p_issue uuid, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.review'); a public.app_legal_agreements; v public.app_legal_versions; i public.app_legal_issues;
  f jsonb := coalesce(p_fields, '{}'::jsonb); v_status text; v_sev text;
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO a FROM public.app_legal_agreements WHERE id = p_agreement FOR UPDATE;
  IF a.id IS NULL OR NOT app_private.legal_agreement_visible(a.id) THEN RAISE EXCEPTION 'not_found: agreement' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.legal_stale(a.version, p_version);
  -- A signed agreement takes no new issue; an amendment carries it (R16-B-5).
  IF p_issue IS NULL THEN PERFORM app_private.legal_refuse_signed(a.id); END IF;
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
    -- On a signed agreement an open issue is only settled (R18-B-1).
    IF app_private.legal_is_signed(a.id) AND (i.status <> 'open' OR v_status = 'open'
        OR coalesce(app_private.legal_text(f->>'clause', 120), i.clause) IS DISTINCT FROM i.clause
        OR coalesce(app_private.legal_text(f->>'issue', 2000), i.issue) IS DISTINCT FROM i.issue) THEN
      PERFORM app_private.legal_refuse_signed(a.id);
    END IF;
    UPDATE public.app_legal_issues SET severity = v_sev, status = v_status,
      clause = coalesce(app_private.legal_text(f->>'clause', 120), clause), issue = coalesce(app_private.legal_text(f->>'issue', 2000), issue),
      resolution = app_private.legal_text(f->>'resolution', 2000),
      resolved_by = CASE WHEN v_status <> 'open' THEN me END, resolved_at = CASE WHEN v_status <> 'open' THEN now() END, version = version + 1
     WHERE id = i.id RETURNING * INTO i;
    PERFORM app_private.legal_log('agreement', a.id, 'issue_changed', jsonb_build_object('issue', i.id, 'status', v_status), NULL, a.request_id, a.id);
  END IF;
  RETURN app_private.legal_agreement_detail(app_private.legal_agreement_touch(a.id));
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

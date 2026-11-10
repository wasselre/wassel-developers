-- Legal, corrections from the parent's recheck of 3ad9a69 (round R16, 2026-11-10; docs/legal.md).
--
-- * R16-U-1: an agreement has at most one amendment open at a time (amendment_open); the screen
--   opens the new amendment and keeps one request key per form.
-- * R16-B-1: Today's count of requests with no reviewer works out the legal.requests.view reach once
--   per call (MATERIALIZED) and compares people in plain SQL: the same rule as legal_request_visible.
-- * R16-B-2: a Finance decision linked from a handoff counts only when Finance approved
--   (legal_finance_approves: the agreed approving outcomes, or approval recorded by hand); an
--   agreement that came from a record takes only decisions about that same record.
-- * R16-B-3: a paper is Legal's only when Legal's upload form marked it at upload
--   (app_legal_upload_mark into app_legal_uploads) and no other workspace keeps it; the fixed list of
--   file links is gone.
-- * R16-U-2: a waiting signed copy of a cancelled agreement is not checked (can_check, and the
--   server refuses agreement_cancelled).
-- * R16-B-4: closing a request or cancelling an agreement whose sender Legal may not answer (the
--   person sent it, or their receiving reach does not cover it) is refused in Legal's words
--   (handoff_colleague) instead of the groundwork's.
-- * R16-B-5: no new clause issue on a signed agreement (agreement_signed; can.raise_issue).
--
-- Additive: one new table (app_legal_uploads, row security on, no grants), two new functions
-- (app_legal_upload_mark, legal_finance_approves); the others are CREATE OR REPLACE of Legal's own
-- functions with the same signatures. Replayable on a blank database after 20261111140500.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- papers uploaded for Legal (R16-B-3)
CREATE TABLE public.app_legal_uploads (
  file_id uuid PRIMARY KEY REFERENCES public.files(id) ON DELETE CASCADE,
  marked_by uuid NOT NULL REFERENCES public.users(id),
  marked_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_legal_uploads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_legal_uploads FROM PUBLIC, anon, authenticated;

-- Legal's upload form calls this right after the bytes land. Only the uploader's own file, uploaded
-- in the last 15 minutes, on no record or library folder, sent through no handoff and kept by no
-- workspace, is marked; anything else stays its workspace's (the answer is false, not a refusal).
-- Who may: exactly who may attach a paper in Legal (app_legal_file_attach, version_add, annex_set,
-- signed_copy_add, decision_link_add, obligation_close, standard_terms_add): a holder of a key that
-- attaches, or the requester of an open request, the owner of an agreement that stands, or the
-- owner of an open duty (an assignee completes their own step).
CREATE FUNCTION public.app_legal_upload_mark(p_file uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require(NULL); f public.files;
BEGIN
  PERFORM app_private.legal_require_on();
  IF NOT (EXISTS (SELECT 1 FROM unnest(ARRAY['legal.requests.create', 'legal.triage', 'legal.review', 'legal.clear', 'legal.evidence.verify',
              'legal.execution.decide', 'legal.obligations.manage', 'legal.matters.view', 'legal.matters.manage', 'legal.standard_terms.approve']) k
                 WHERE app_private.legal_holds_key(k))
          OR EXISTS (SELECT 1 FROM public.app_legal_requests r WHERE r.requester_id = me AND r.status NOT IN ('closed', 'withdrawn', 'answered'))
          OR EXISTS (SELECT 1 FROM public.app_legal_agreements a WHERE a.owner_id = me AND a.status <> 'cancelled')
          OR EXISTS (SELECT 1 FROM public.app_legal_obligations o WHERE o.owner_id = me AND o.status = 'open')) THEN
    RAISE EXCEPTION 'permission_required: legal.requests.create' USING ERRCODE = 'WS403';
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
REVOKE ALL ON FUNCTION public.app_legal_upload_mark(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_legal_upload_mark(uuid) TO authenticated, service_role;

-- Fresh: marked by this person at upload, still on no record or folder, and kept by no other workspace.
CREATE OR REPLACE FUNCTION app_private.legal_fresh_upload(p_file uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_legal_uploads u JOIN public.files f ON f.id = u.file_id
                  WHERE u.file_id = p_file AND u.marked_by = app_private.legal_actor()
                    AND f.record_id IS NULL AND f.folder_id IS NULL)
     AND coalesce(app_private.file_kept_by(p_file), 'legal') = 'legal' $$;

-- ---------------------------------------------------------------- Finance approved it (R16-B-2)
-- The approving outcomes agreed in the groundwork (docs/shared-groundwork.md), or an approval
-- recorded by hand while Finance was not set up (manual evidence records only an approval).
CREATE FUNCTION app_private.legal_finance_approves(h public.app_handoffs) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT h.status = 'answered' AND (h.answered_mode = 'manual'
    OR (h.type = 'proc_funding' AND h.outcome = 'reserved')
    OR (h.type = 'proc_order_issued' AND h.outcome = 'committed')
    OR (h.type = 'pm_repair_cost' AND h.outcome IN ('approved', 'posted', 'paid'))) $$;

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
      AND s.uploaded_by IS DISTINCT FROM app_private.legal_actor()
      AND NOT EXISTS (SELECT 1 FROM public.app_legal_agreements a WHERE a.id = s.agreement_id AND a.status = 'cancelled')) $$;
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
        -- The reach once per call, then plain comparisons: the rule of legal_request_visible (R16-B-1).
        'requests', (WITH rs AS MATERIALIZED (
                        SELECT x.scope, app_private.legal_actor() AS uid, app_private.legal_holds_key('legal.requests.create') AS asks,
                               CASE WHEN x.scope = 'team' THEN ARRAY(SELECT app_private.team_user_ids(app_private.workspace_of_kind('legal'))) END AS team
                          FROM (SELECT app_private.legal_scope('legal.requests.view') AS scope) x)
                      SELECT count(*) FROM public.app_legal_requests r CROSS JOIN rs
                       WHERE r.assigned_to IS NULL AND r.status NOT IN ('closed', 'withdrawn')
                         AND (rs.scope = 'all' OR (rs.asks AND r.requester_id = rs.uid)
                              OR (rs.scope IN ('own', 'team') AND (r.requester_id = rs.uid OR r.assigned_to = rs.uid))
                              OR (rs.scope = 'team' AND (r.requester_id = ANY (rs.team) OR r.assigned_to = ANY (rs.team))))),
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
        BEGIN
          PERFORM app_private.handoff_refuse(r.handoff_id, 'closed_by_legal', t);
        EXCEPTION WHEN SQLSTATE 'WS403' THEN
          RAISE EXCEPTION 'handoff_colleague: you may not answer the workspace that sent it; a colleague who may answer it does this' USING ERRCODE = 'WS403';
        END;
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
    -- An answered decision of another workspace about this agreement, never Legal's own hold
    -- (R12-B-2). Finance's counts only when Finance approved (R16-B-2). An agreement that came from a
    -- record takes decisions about that record; one made in Legal, decisions naming its other side.
    IF h.status <> 'answered' OR t.to_kind = 'legal' OR t.from_kind = 'legal' OR h.outcome = 'held' OR (v_kind = 'finance' AND t.to_kind <> 'finance')
       OR (v_kind = 'finance' AND NOT app_private.legal_finance_approves(h))
       OR NOT (CASE WHEN a.origin_id IS NOT NULL THEN h.source_id = a.origin_id AND h.source_table IS NOT DISTINCT FROM a.origin_table
                    ELSE coalesce(a.party_id::text IN (h.payload->>'supplier_party_id', h.payload->>'party_id', h.payload->>'contractor_party_id'), false) END) THEN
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
CREATE OR REPLACE FUNCTION public.app_legal_signed_copy_check(p_id uuid, p_version integer, p_outcome text, p_checks jsonb DEFAULT '{}'::jsonb, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.evidence.verify'); s public.app_legal_signed_copies; a public.app_legal_agreements;
  e public.app_legal_executions; k jsonb := coalesce(p_checks, '{}'::jsonb); v_note text := app_private.legal_text(p_note, 1000); all_ok boolean;
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO s FROM public.app_legal_signed_copies WHERE id = p_id FOR UPDATE;
  IF s.id IS NULL OR NOT app_private.legal_agreement_visible(s.agreement_id) THEN RAISE EXCEPTION 'not_found: signed copy' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO a FROM public.app_legal_agreements WHERE id = s.agreement_id FOR UPDATE;
  IF a.status = 'cancelled' THEN RAISE EXCEPTION 'agreement_cancelled: this agreement was cancelled' USING ERRCODE = 'WS409'; END IF;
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
    UPDATE public.app_legal_issues SET severity = v_sev, status = v_status,
      clause = coalesce(app_private.legal_text(f->>'clause', 120), clause), issue = coalesce(app_private.legal_text(f->>'issue', 2000), issue),
      resolution = app_private.legal_text(f->>'resolution', 2000),
      resolved_by = CASE WHEN v_status <> 'open' THEN me END, resolved_at = CASE WHEN v_status <> 'open' THEN now() END, version = version + 1
     WHERE id = i.id RETURNING * INTO i;
    PERFORM app_private.legal_log('agreement', a.id, 'issue_changed', jsonb_build_object('issue', i.id, 'status', v_status), NULL, a.request_id, a.id);
  END IF;
  RETURN app_private.legal_agreement_detail(app_private.legal_agreement_touch(a.id));
END $$;

REVOKE ALL ON FUNCTION app_private.legal_finance_approves(public.app_handoffs) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.legal_fresh_upload(uuid) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

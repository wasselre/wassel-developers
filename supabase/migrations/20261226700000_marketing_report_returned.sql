-- Marketing «النتائج»: a report the client sends back for changes is returned to whoever prepared it.
-- The issue is marked returned (apart from a withdrawal someone chose), and the person who prepared it gets the shared
-- «أُعيد إليك للتعديل» notice (app_private.mkt_notify_returned, Plans/Home, 20261226300000) with the client's note.
-- The notice is sent only once that helper exists, so this file may run before or after it.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.app_mkt_report_issues ADD COLUMN IF NOT EXISTS returned boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.app_mkt_report_issues.returned IS
  'Withdrawn because the client asked for changes (not by a person''s own withdrawal). Set only with that withdrawal.';

-- Issues withdrawn before this file stay unmarked: a migration writes no business rows, and «سُحب» stays true of them.

-- The numbers of an issue never change; only its note while it waits, and its status forward. «returned» is set only in
-- the same step that withdraws a waiting issue, and never changes after.
CREATE OR REPLACE FUNCTION app_private.mkt_report_issue_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'report_issue_kept: An issued report is kept; withdraw it instead' USING ERRCODE = 'WS409'; END IF;
  IF NEW.numbers IS DISTINCT FROM OLD.numbers OR NEW.period_from <> OLD.period_from OR NEW.period_to <> OLD.period_to OR NEW.report_id <> OLD.report_id THEN
    RAISE EXCEPTION 'report_issue_frozen: An issue''s numbers do not change; make a new issue' USING ERRCODE = 'WS409';
  END IF;
  IF OLD.status <> 'waiting' AND NEW.note IS DISTINCT FROM OLD.note THEN
    RAISE EXCEPTION 'report_issue_frozen: The note of an issued report does not change' USING ERRCODE = 'WS409';
  END IF;
  IF OLD.status = 'withdrawn' AND NEW.status <> 'withdrawn' THEN
    RAISE EXCEPTION 'report_issue_frozen: A withdrawn report stays withdrawn' USING ERRCODE = 'WS409';
  END IF;
  IF NEW.returned IS DISTINCT FROM OLD.returned AND NOT (OLD.status = 'waiting' AND NEW.status = 'withdrawn' AND NEW.returned) THEN
    RAISE EXCEPTION 'report_issue_frozen: Only a change request returns a waiting report' USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;

-- The last step's approval issues it. A change request returns it: its numbers are frozen, so nobody can approve the
-- unchanged issue; it is withdrawn as returned, and whoever prepared it is told, with the note, to change and issue again.
CREATE OR REPLACE FUNCTION app_private.mkt_report_issue_on_approval() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE i public.app_mkt_report_issues; v_name text;
BEGIN
  IF NEW.subject = 'report' THEN
    SELECT * INTO i FROM public.app_mkt_report_issues WHERE id = NEW.subject_id AND status = 'waiting';
    IF i.id IS NOT NULL THEN
      IF NEW.decision = 'changes' THEN
        UPDATE public.app_mkt_report_issues SET status = 'withdrawn', withdrawn_at = now(), returned = true
         WHERE id = i.id AND status = 'waiting';
        IF to_regprocedure('app_private.mkt_notify_returned(uuid,text,uuid,text,text,text)') IS NOT NULL THEN
          SELECT r.name INTO v_name FROM public.app_mkt_reports r WHERE r.id = i.report_id;
          PERFORM app_private.mkt_notify_returned(i.made_by, 'report', i.id, NEW.note, v_name, NULL);
        END IF;
      ELSIF NEW.decision = 'approved' AND (public.app_mkt_approval_state('report', NEW.subject_id)->>'done')::boolean THEN
        UPDATE public.app_mkt_report_issues SET status = 'issued', issued_by = NEW.decided_by, issued_at = now()
         WHERE id = i.id AND status = 'waiting';
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.mkt_report_issue_on_approval() FROM PUBLIC, anon, authenticated;

-- Readers say which withdrawals were returns.
CREATE OR REPLACE FUNCTION app_private.mkt_report_json(r public.app_mkt_reports) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', r.id, 'name', r.name, 'audience', r.audience, 'scope', r.scope, 'period', r.period, 'model', r.model,
    'basis', r.basis, 'project_id', r.project_id, 'sections', to_jsonb(r.sections), 'intro', r.intro, 'client_id', r.mkt_client_id,
    'identity_id', r.mkt_identity_id, 'updated_at', r.updated_at, 'archived_at', r.archived_at,
    'issues', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'from', i.period_from, 'to', i.period_to, 'status', i.status,
        'returned', i.returned, 'made_at', i.made_at, 'issued_at', i.issued_at) ORDER BY i.made_at DESC) FROM (
          SELECT * FROM public.app_mkt_report_issues x WHERE x.report_id = r.id ORDER BY x.made_at DESC LIMIT 12) i), '[]')) $$;

CREATE OR REPLACE FUNCTION public.app_mkt_report_issue_get(p_issue uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE i public.app_mkt_report_issues; r public.app_mkt_reports;
BEGIN
  PERFORM app_private.mkt_results_reader('performance.reports_view');
  SELECT * INTO i FROM public.app_mkt_report_issues WHERE id = p_issue;
  IF i.id IS NULL THEN RAISE EXCEPTION 'report_not_found: No such report' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO r FROM public.app_mkt_reports WHERE id = i.report_id;
  PERFORM app_private.mkt_require_client(r.mkt_client_id);
  RETURN jsonb_build_object('id', i.id, 'report', app_private.mkt_report_json(r), 'from', i.period_from, 'to', i.period_to,
    'numbers', i.numbers, 'note', i.note, 'status', i.status, 'returned', i.returned, 'made_at', i.made_at, 'issued_at', i.issued_at,
    'withdrawn_at', i.withdrawn_at,
    'made_by', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = i.made_by),
    'approval', CASE WHEN i.status = 'waiting' THEN public.app_mkt_approval_state('report', i.id) END,
    -- The latest request for changes, which starts a new round: the preparer changes the report and issues it again.
    'changes_asked', (SELECT jsonb_build_object('note', a.note, 'at', a.decided_at,
                        'by', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = a.decided_by))
                        FROM public.app_mkt_approvals a WHERE a.subject = 'report' AND a.subject_id = i.id AND a.decision = 'changes'
                       ORDER BY a.decided_at DESC LIMIT 1),
    'can_manage', app_private.is_foundation_administrator() OR app_private.has('marketing', 'performance.reports_manage'));
END $$;

COMMIT;

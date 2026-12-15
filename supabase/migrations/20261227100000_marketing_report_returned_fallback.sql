-- Marketing «النتائج»: a returned report always reaches someone who can change it (coordinator decision, 2026-12-15; owner
-- may reverse). The preparer is told as before; when the preparer is gone (deleted, inactive, no longer allowed to prepare
-- reports or to see the client) or is the one who asked for changes, the people who may prepare that client's reports are
-- told instead, through the same shared notice (app_private.mkt_notify_returned, Plans/Home, 20261226300000).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Whether a given person sees a marketing client: app_private.mkt_visible_clients() for that person instead of the caller.
CREATE OR REPLACE FUNCTION app_private.mkt_user_sees_client(p_user uuid, p_client uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('marketing'); s text;
BEGIN
  IF p_user IS NULL OR p_client IS NULL THEN RETURN false; END IF;
  s := app_private.user_scope(ws, p_user, 'mkt_clients.view');
  IF s = 'all' THEN RETURN true; END IF;
  IF s NOT IN ('own', 'team') THEN RETURN p_client = app_private.mkt_default_client(); END IF;
  IF s = 'own' THEN
    RETURN EXISTS (SELECT 1 FROM public.app_mkt_client_staff st WHERE st.client_id = p_client AND st.user_id = p_user);
  END IF;
  RETURN EXISTS (
    WITH teams AS (
      SELECT m.team_id AS id FROM public.app_workspace_members m
       WHERE m.workspace_id = ws AND m.user_id = p_user AND m.status = 'active' AND m.team_id IS NOT NULL
      UNION SELECT t.id FROM public.app_workspace_teams t WHERE t.workspace_id = ws AND t.leader_user_id = p_user),
    mates AS (
      SELECT m.user_id FROM public.app_workspace_members m WHERE m.workspace_id = ws AND m.status = 'active' AND m.team_id IN (SELECT id FROM teams)
      UNION SELECT p_user)
    SELECT 1 FROM public.app_mkt_client_staff st WHERE st.client_id = p_client AND st.user_id IN (SELECT user_id FROM mates));
END $$;
REVOKE ALL ON FUNCTION app_private.mkt_user_sees_client(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Who is told that a report issue came back: the preparer while they may still prepare it (reports_manage and the client)
-- and did not ask for the changes themselves; otherwise up to 25 active people who may prepare that client's reports,
-- the client's own staff first, never whoever asked; with nobody else, the system owners. Returns the people told.
-- Candidates are the Marketing workspace's active members, or every active person when its default role prepares reports.
CREATE OR REPLACE FUNCTION app_private.mkt_report_returned_notify(p_issue uuid, p_by uuid, p_note text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('marketing'); i public.app_mkt_report_issues; r public.app_mkt_reports;
  told integer := 0; u uuid; v_everyone boolean;
BEGIN
  IF to_regprocedure('app_private.mkt_notify_returned(uuid,text,uuid,text,text,text)') IS NULL THEN RETURN 0; END IF;
  SELECT * INTO i FROM public.app_mkt_report_issues WHERE id = p_issue;
  SELECT * INTO r FROM public.app_mkt_reports WHERE id = i.report_id;
  IF i.id IS NULL OR r.id IS NULL THEN RETURN 0; END IF;
  IF i.made_by IS NOT NULL AND i.made_by IS DISTINCT FROM p_by
     AND app_private.user_scope(ws, i.made_by, 'performance.reports_manage') <> 'none'
     AND app_private.mkt_user_sees_client(i.made_by, r.mkt_client_id) THEN
    IF app_private.mkt_notify_returned(i.made_by, 'report', i.id, p_note, r.name, NULL) THEN RETURN 1; END IF;
  END IF;
  v_everyone := EXISTS (SELECT 1 FROM public.app_workspaces w JOIN public.app_workspace_role_permissions rp ON rp.role_id = w.default_role_id
                         WHERE w.id = ws AND rp.permission_key = 'performance.reports_manage' AND rp.scope <> 'none');
  FOR u IN
    SELECT x.id FROM public.users x
     WHERE x.is_active AND x.id IS DISTINCT FROM p_by
       AND (v_everyone OR EXISTS (SELECT 1 FROM public.app_workspace_members m WHERE m.workspace_id = ws AND m.user_id = x.id AND m.status = 'active'))
       AND NOT EXISTS (SELECT 1 FROM public.app_system_owners o WHERE o.user_id = x.id)
       AND app_private.user_scope(ws, x.id, 'performance.reports_manage') <> 'none'
       AND app_private.mkt_user_sees_client(x.id, r.mkt_client_id)
     ORDER BY NOT EXISTS (SELECT 1 FROM public.app_mkt_client_staff st WHERE st.client_id = r.mkt_client_id AND st.user_id = x.id), x.id
     LIMIT 25
  LOOP
    IF app_private.mkt_notify_returned(u, 'report', i.id, p_note, r.name, NULL) THEN told := told + 1; END IF;
  END LOOP;
  IF told = 0 THEN
    FOR u IN SELECT o.user_id FROM public.app_system_owners o JOIN public.users x ON x.id = o.user_id AND x.is_active
              WHERE o.user_id IS DISTINCT FROM p_by ORDER BY o.user_id LOOP
      IF app_private.mkt_notify_returned(u, 'report', i.id, p_note, r.name, NULL) THEN told := told + 1; END IF;
    END LOOP;
  END IF;
  RETURN told;
END $$;
REVOKE ALL ON FUNCTION app_private.mkt_report_returned_notify(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

-- The last step's approval issues it. A change request returns it: withdrawn as returned, and someone who can change the
-- report is told, with the note, to change it and issue it again.
CREATE OR REPLACE FUNCTION app_private.mkt_report_issue_on_approval() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE i public.app_mkt_report_issues;
BEGIN
  IF NEW.subject = 'report' THEN
    SELECT * INTO i FROM public.app_mkt_report_issues WHERE id = NEW.subject_id AND status = 'waiting';
    IF i.id IS NOT NULL THEN
      IF NEW.decision = 'changes' THEN
        UPDATE public.app_mkt_report_issues SET status = 'withdrawn', withdrawn_at = now(), returned = true
         WHERE id = i.id AND status = 'waiting';
        -- A notice that cannot be written never undoes the client's decision.
        BEGIN
          PERFORM app_private.mkt_report_returned_notify(i.id, NEW.decided_by, NEW.note);
        EXCEPTION WHEN OTHERS THEN
          RAISE WARNING 'mkt_report_returned_notify failed for issue %: %', i.id, SQLERRM;
        END;
      ELSIF NEW.decision = 'approved' AND (public.app_mkt_approval_state('report', NEW.subject_id)->>'done')::boolean THEN
        UPDATE public.app_mkt_report_issues SET status = 'issued', issued_by = NEW.decided_by, issued_at = now()
         WHERE id = i.id AND status = 'waiting';
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.mkt_report_issue_on_approval() FROM PUBLIC, anon, authenticated;

COMMIT;

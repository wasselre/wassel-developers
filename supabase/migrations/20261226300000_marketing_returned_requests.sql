-- Turned-down work goes back to whoever sent it (coordinator decision, agreed with Results and Content; owner may reverse).
--
-- Turning down a content or publishing request on Home's list used to close it as 'rejected' (or 'changes'), and
-- the work sat unapproved with nobody told. Either answer now closes a person's content or publishing request as 'returned', keeping the note,
-- and they get a notice in the Marketing workspace that links to the work, so they can fix it and send it again; sending
-- it again clears the notice. Work the agent sent keeps 'rejected' or 'changes': there is nobody to send it back to. A plan or a spend request turned
-- down is unchanged ('rejected'; a plan goes back to a draft, Campaigns refuses the budget).
--
-- app_private.mkt_notify_returned is shared: any area that sends work back calls it (Results does for a report issue
-- returned with changes on the client's path). An area that wants to act on a returned request defines
-- app_private.mkt_on_request_returned_<subject>(p_request uuid, p_subject_id uuid, p_note text); it runs in the same
-- transaction when it exists.
BEGIN;

ALTER TABLE public.app_mkt_approval_requests DROP CONSTRAINT IF EXISTS app_mkt_approval_requests_status_check;
ALTER TABLE public.app_mkt_approval_requests ADD CONSTRAINT app_mkt_approval_requests_status_check
  CHECK (status IN ('waiting', 'approved', 'changes', 'rejected', 'withdrawn', 'returned'));

-- Tells a person their work came back with a note. p_user is a users row; nothing is sent to nobody, or to the person
-- who returned it themselves. p_link defaults to where that kind of work opens. Returns whether a notice was written.
CREATE FUNCTION app_private.mkt_notify_returned(p_user uuid, p_subject text, p_subject_id uuid, p_note text,
  p_name text DEFAULT NULL, p_link text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE url text; nm text := nullif(btrim(p_name), ''); note text := nullif(btrim(p_note), '');
BEGIN
  IF p_user IS NULL OR p_subject_id IS NULL OR p_user IS NOT DISTINCT FROM app_private.app_user_id() THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user) THEN RETURN false; END IF;
  url := coalesce(nullif(btrim(p_link), ''), CASE p_subject
    WHEN 'plan' THEN '/m/plans/' || p_subject_id
    WHEN 'content' THEN '/m/content/' || p_subject_id
    WHEN 'publishing' THEN (SELECT '/m/content/' || x.content_id FROM public.mos_publications x WHERE x.id = p_subject_id)
    WHEN 'spend' THEN '/m/campaigns/' || p_subject_id
    WHEN 'report' THEN '/m/results/reports/issues/' || p_subject_id
  END);
  -- One row per piece of work: an earlier, still unread return of the same work gives way to this one.
  UPDATE public.notifications SET read_at = now()
   WHERE user_id = p_user AND kind = 'marketing_returned' AND read_at IS NULL
     AND dedupe_key LIKE 'mkt_returned:' || p_subject || ':' || p_subject_id || ':%'
     AND dedupe_key <> 'mkt_returned:' || p_subject || ':' || p_subject_id || ':' || txid_current() || ':' || p_user;
  INSERT INTO public.notifications(user_id, workspace, kind, title_ar, title_en, body_ar, body_en, url, dedupe_key)
  VALUES (p_user, 'marketing', 'marketing_returned',
          -- The title says what happened wherever a notice is read; Home's card shows the work's name alone.
          'أُعيد إليك للتعديل' || coalesce(': ' || left(nm, 160), ''), 'Returned to you for changes' || coalesce(': ' || left(nm, 160), ''),
          left(note, 500), left(note, 500), url,
          'mkt_returned:' || p_subject || ':' || p_subject_id || ':' || txid_current() || ':' || p_user)
  ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION app_private.mkt_notify_returned(uuid, text, uuid, text, text, text) FROM PUBLIC, anon, authenticated;

-- As 20261220400000 defined it (copied, not retyped), with the turned-down path above.
CREATE OR REPLACE FUNCTION public.app_mkt_approval_request_decide(p_id uuid, p_decision text, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require(NULL); r public.app_mkt_approval_requests; st jsonb; final text;
BEGIN
  IF p_decision NOT IN ('approved', 'changes', 'rejected') THEN
    RAISE EXCEPTION 'mkt_approval_decision: Approve, ask for changes or turn it down' USING ERRCODE = 'WS422';
  END IF;
  IF p_decision IN ('changes', 'rejected') AND coalesce(btrim(p_note), '') = '' THEN
    RAISE EXCEPTION 'mkt_approval_note: Say why' USING ERRCODE = 'WS422';
  END IF;
  SELECT * INTO r FROM public.app_mkt_approval_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'mkt_approval_missing: Nothing to approve' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.mkt_require_client(r.mkt_client_id);
  IF r.status <> 'waiting' THEN RAISE EXCEPTION 'mkt_approval_done: Nothing is waiting for approval' USING ERRCODE = 'WS409'; END IF;
  st := app_private.mkt_request_state(r);
  -- A path step names its own approver, who answers it with or without Home's list; without a path, the list's key too.
  IF NOT (st->>'path')::boolean AND NOT app_private.has('marketing', 'approvals.view') AND NOT app_private.is_system_owner() THEN
    RAISE EXCEPTION 'permission_required: approvals.view' USING ERRCODE = 'WS403';
  END IF;
  IF NOT (st->>'can_decide')::boolean THEN
    RAISE EXCEPTION 'mkt_approval_not_yours: This step is someone else''s' USING ERRCODE = 'WS403';
  END IF;
  IF (st->>'path')::boolean AND p_decision <> 'rejected' THEN
    st := public.app_mkt_approval_decide(r.subject, r.subject_id, p_decision, p_note);
    final := CASE WHEN p_decision = 'changes' THEN 'changes' WHEN (st->>'done')::boolean THEN 'approved' END;
  ELSE
    -- Turned-down content, publishing or a report goes back to whoever sent it, to fix and send again.
    final := p_decision;
  END IF;
  -- Turned down or changes asked, content or publishing a person sent goes back to them, to fix and send again. Work the
  -- agent sent has nobody to go back to, so it keeps the plain outcome. A report is returned by Results on the client's
  -- path (its own trigger calls mkt_notify_returned), so a report request here keeps the plain outcome too.
  IF final IN ('changes', 'rejected') AND r.subject IN ('content', 'publishing') AND NOT r.by_agent THEN final := 'returned'; END IF;
  IF final IS NOT NULL THEN
    UPDATE public.app_mkt_approval_requests SET status = final, decided_by = me, decided_at = now(), decision_note = nullif(btrim(p_note), '')
     WHERE id = r.id RETURNING * INTO r;
    IF r.subject = 'plan' AND EXISTS (SELECT 1 FROM public.app_mkt_plans WHERE id = r.subject_id) THEN
      UPDATE public.app_mkt_plans SET status = CASE final WHEN 'approved' THEN 'approved' WHEN 'changes' THEN 'changes' ELSE 'draft' END,
             approved_version = CASE WHEN final = 'approved' THEN version ELSE approved_version END,
             approved_at = CASE WHEN final = 'approved' THEN now() ELSE approved_at END
       WHERE id = r.subject_id;
      PERFORM app_private.mkt_plan_log(r.subject_id, final, final, p_note, final = 'approved');
    END IF;
    IF final = 'returned' THEN
      PERFORM app_private.mkt_notify_returned(r.requested_by, r.subject, r.subject_id, r.decision_note, r.title, r.link);
      -- The area that owns the work takes it back, when it defines its own hook (none does yet).
      IF to_regprocedure(format('app_private.mkt_on_request_returned_%s(uuid,uuid,text)', r.subject)) IS NOT NULL THEN
        EXECUTE format('SELECT app_private.mkt_on_request_returned_%s($1, $2, $3)', r.subject) USING r.id, r.subject_id, r.decision_note;
      END IF;
    END IF;
    PERFORM app_private.mkt_request_decided(r);
  END IF;
  RETURN app_private.mkt_request_json(r);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'mkt_approval_taken: Someone answered this step a moment ago' USING ERRCODE = 'WS409';
END $$;

-- As 20261220400000 defined it, with returned requests among the decided ones.
CREATE OR REPLACE FUNCTION public.app_mkt_approvals_inbox(p_client uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('approvals.view'); seen uuid[] := app_private.mkt_visible_clients(); waiting jsonb;
BEGIN
  IF p_client IS NOT NULL THEN PERFORM app_private.mkt_require_client(p_client); seen := ARRAY[p_client]; END IF;
  waiting := coalesce((SELECT jsonb_agg(app_private.mkt_request_json(r) ORDER BY r.requested_at)
                         FROM public.app_mkt_approval_requests r WHERE r.status = 'waiting' AND r.mkt_client_id = ANY (seen)), '[]'::jsonb);
  RETURN jsonb_build_object(
    'waiting', waiting,
    'decided', coalesce((SELECT jsonb_agg(app_private.mkt_request_json(r) ORDER BY r.decided_at DESC)
                           FROM public.app_mkt_approval_requests r
                          WHERE r.status IN ('approved', 'changes', 'rejected', 'returned') AND r.decided_at > now() - interval '14 days'
                            AND r.mkt_client_id = ANY (seen)), '[]'::jsonb),
    'me', me);
END $$;

-- Sending the work again clears its «أُعيد إليك» row for whoever sends it.
CREATE FUNCTION app_private.mkt_returned_resent() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NEW.requested_by IS NOT NULL THEN
    UPDATE public.notifications SET read_at = now()
     WHERE user_id = NEW.requested_by AND kind = 'marketing_returned' AND read_at IS NULL
       AND dedupe_key LIKE 'mkt_returned:' || NEW.subject || ':' || NEW.subject_id || ':%';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.mkt_returned_resent() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER mkt_returned_resent AFTER INSERT ON public.app_mkt_approval_requests
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_returned_resent();

-- Home's «أُعيد إليك»: the caller's own returned work not yet marked done, newest first. Home's own key opens it; a person
-- only ever sees their own notices.
CREATE FUNCTION public.app_mkt_returned_mine() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('overview.view');
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', n.id,
                                                       'title_ar', coalesce(nullif(regexp_replace(n.title_ar, '^أُعيد إليك للتعديل(: )?', ''), ''), 'عمل أرسلته للاعتماد'),
                                                       'title_en', coalesce(nullif(regexp_replace(n.title_en, '^Returned to you for changes(: )?', ''), ''), 'Work you sent for approval'),
                                                       'note', n.body_ar,
                                                       'url', n.url, 'at', n.created_at) ORDER BY n.created_at DESC)
                     FROM (SELECT * FROM public.notifications n WHERE n.user_id = me AND n.kind = 'marketing_returned' AND n.read_at IS NULL
                            ORDER BY n.created_at DESC LIMIT 20) n), '[]'::jsonb);
END $$;

-- Marks one of the caller's own returned notices done.
CREATE FUNCTION public.app_mkt_returned_done(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('overview.view');
BEGIN
  UPDATE public.notifications SET read_at = now() WHERE id = p_id AND user_id = me AND kind = 'marketing_returned' AND read_at IS NULL;
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.app_mkt_returned_mine(), public.app_mkt_returned_done(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_mkt_returned_mine(), public.app_mkt_returned_done(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

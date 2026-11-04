-- Corrections from the six independent reviews of the marketing workspace (20261104200000,
-- docs/marketing-workspace.md). What changes, and why:
--   * Reads follow the content scope a person holds (own, team or all), as row security does, so the
--     home, the project pages and the badges never list work the person cannot open.
--   * "Still holds" needs a reason and the facts the person saw, and also checks work approved before
--     facts were kept. A confirmation remembers those facts, so a later change is measured from them.
--   * Stale work says where it is already booked: a post handed to a platform, or a running ad.
--   * A post is checked again at every handoff, retries included. Recording what Meta already created
--     is never blocked by a facts change; only starting a new step is.
--   * Moving a planned date moves every open step planned from it, in every revision round, and a
--     date must fall within reason.
--   * Approving facts needs the fingerprint of the facts the person saw.
--   * A rule that is on tells its chosen people in the app; one that is off is a trial and tells nobody.
--     Rules on are checked in their own step after each import of Meta's numbers, five per call,
--     rotating by their latest automatic attempt so repeated skips or failures cannot starve the rest.
--     A person's pause always excludes, and spend with no result yet counts once the spend alone
--     passes the threshold. Only objects with numbers in the window count as checked.
--   * Removing a person keeps the history: the cascade may clear who did it, nothing else.
--   * The home's rule notices are the reader's own; readiness counts current facts, not old approvals.
-- Backward compatible: functions keep their signatures, three columns are added with defaults.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- Exact-text patch of a shared function, as 20261104200000 does (replaced: a session may have run that one too).
CREATE OR REPLACE FUNCTION pg_temp.mw_patch(p_fn regprocedure, p_edits jsonb) RETURNS void LANGUAGE plpgsql AS $patch$
DECLARE def text := pg_get_functiondef(p_fn); e jsonb; n int;
BEGIN
  FOR e IN SELECT * FROM jsonb_array_elements(p_edits) LOOP
    n := (length(def) - length(replace(def, e->>0, ''))) / length(e->>0);
    IF n <> 1 THEN RAISE EXCEPTION 'patch of % expected the text once, found % times: %', p_fn, n, left(e->>0, 90); END IF;
    def := replace(def, e->>0, e->>1);
  END LOOP;
  EXECUTE def;
END $patch$;

-- ---------------------------------------------------------------- history that survives a removed person
-- The history tables refuse every change, except the ON DELETE SET NULL cascade that clears the
-- person columns named by the trigger (removing a team member used to fail on these rows).
CREATE OR REPLACE FUNCTION app_private.mw_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE o jsonb; n jsonb; i int;
BEGIN
  IF TG_OP = 'UPDATE' AND TG_NARGS > 0 THEN
    o := to_jsonb(OLD); n := to_jsonb(NEW);
    FOR i IN 0 .. TG_NARGS - 1 LOOP
      IF (n -> TG_ARGV[i]) IS DISTINCT FROM (o -> TG_ARGV[i]) AND jsonb_typeof(n -> TG_ARGV[i]) IS DISTINCT FROM 'null' THEN
        RAISE EXCEPTION 'marketing_immutable: this history is never changed; add a new entry instead' USING ERRCODE = 'WS403';
      END IF;
      o := o - TG_ARGV[i]; n := n - TG_ARGV[i];
    END LOOP;
    IF o = n THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'marketing_immutable: this history is never changed; add a new entry instead' USING ERRCODE = 'WS403';
END $$;
DROP TRIGGER app_marketing_facts_immutable ON public.app_marketing_facts;
CREATE TRIGGER app_marketing_facts_immutable BEFORE UPDATE OR DELETE ON public.app_marketing_facts
  FOR EACH ROW EXECUTE FUNCTION app_private.mw_immutable('approved_by');
DROP TRIGGER app_marketing_rule_versions_immutable ON public.app_marketing_rule_versions;
CREATE TRIGGER app_marketing_rule_versions_immutable BEFORE UPDATE OR DELETE ON public.app_marketing_rule_versions
  FOR EACH ROW EXECUTE FUNCTION app_private.mw_immutable('saved_by');
DROP TRIGGER app_marketing_rule_runs_immutable ON public.app_marketing_rule_runs;
CREATE TRIGGER app_marketing_rule_runs_immutable BEFORE UPDATE OR DELETE ON public.app_marketing_rule_runs
  FOR EACH ROW EXECUTE FUNCTION app_private.mw_immutable('checked_by');

-- What a check did: how many people it told, and whether it ran after an import or by hand.
ALTER TABLE public.app_marketing_rule_runs ADD COLUMN told integer NOT NULL DEFAULT 0;
ALTER TABLE public.app_marketing_rule_runs ADD COLUMN automatic boolean NOT NULL DEFAULT false;
-- Dispatch rotates by attempts, including a failure before a run exists; cadence still reads completed runs only.
ALTER TABLE public.app_marketing_rules ADD COLUMN last_automatic_attempt_at timestamptz DEFAULT NULL;

UPDATE public.app_permission_catalog
   SET label_en = 'Approve a project''s marketing facts, and see when inventory moves away from them',
       label_ar = 'اعتماد حقائق المشروع للتسويق، ومعرفة متى يبتعد المخزون عنها'
 WHERE key = 'facts.approve';

-- ---------------------------------------------------------------- freshness
-- An open step on the work (a revision under way): it is being changed, not released.
CREATE FUNCTION app_private.mw_open_task(c public.mos_content) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.workflow_role_tasks t WHERE t.status = 'open'
    AND ((t.subject_table = 'mos_content' AND t.subject_id = c.id) OR (t.subject_table = 'mos_content_rows' AND t.subject_id = c.row_id)))
$$;

-- Is approved content still true to its project? current; confirmed (a person said it still holds for
-- these facts, with who, when and why); stale (what changed since it was approved, or since it was
-- last confirmed); unchecked (approved before facts were kept, never checked since); no_project,
-- project_missing or not_approved. "fingerprint" is the live facts', for a confirmation to send back.
CREATE OR REPLACE FUNCTION app_private.mw_freshness(c public.mos_content) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a jsonb := c.data->'app_approval'; stamp jsonb; live jsonb; fp text; ev public.mos_content_events; base jsonb;
BEGIN
  IF a IS NULL THEN RETURN jsonb_build_object('state', 'not_approved'); END IF;
  IF c.project_id IS NULL THEN RETURN jsonb_build_object('state', 'no_project'); END IF;
  live := app_private.mw_facts_live(c.project_id);
  IF live IS NULL THEN RETURN jsonb_build_object('state', 'project_missing'); END IF;
  fp := app_private.mw_fingerprint(live);
  IF jsonb_typeof(a->'facts') = 'object' AND a->'facts'->>'fingerprint' IS NOT NULL THEN stamp := a->'facts'; END IF;
  IF fp = stamp->>'fingerprint' THEN
    RETURN jsonb_build_object('state', 'current', 'approved_version', stamp->'approved_version', 'fingerprint', fp);
  END IF;
  SELECT * INTO ev FROM public.mos_content_events e
   WHERE e.content_id = c.id AND e.kind = 'facts_confirmed' AND e.detail->>'round' IS NOT DISTINCT FROM a->>'round'
   ORDER BY e.at DESC LIMIT 1;
  IF ev.id IS NOT NULL AND ev.detail->>'fingerprint' = fp THEN
    RETURN jsonb_build_object('state', 'confirmed', 'fingerprint', fp, 'confirmed_at', ev.at, 'confirmed_by', ev.actor_user_id, 'note', ev.detail->>'note');
  END IF;
  IF ev.id IS NOT NULL AND jsonb_typeof(ev.detail->'quotable') = 'object' THEN
    RETURN jsonb_build_object('state', 'stale', 'since', 'confirmed', 'fingerprint', fp,
      'changes', app_private.mw_facts_diff(ev.detail->'quotable', live->'quotable'));
  END IF;
  base := stamp->'quotable';
  IF base IS NULL THEN RETURN jsonb_build_object('state', 'unchecked', 'fingerprint', fp); END IF;
  RETURN jsonb_build_object('state', 'stale', 'since', 'approved', 'fingerprint', fp, 'changes', app_private.mw_facts_diff(base, live->'quotable'));
END $$;

-- Where stale work is already booked: a post being handed or handed to a platform, or a running ad.
CREATE FUNCTION app_private.mw_booked(p_content uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'posts', coalesce((SELECT jsonb_agg(jsonb_build_object('execution_id', e.id, 'publication_id', p.id, 'platform', p.platform,
                         'scheduled_at', p.scheduled_at, 'status', e.status) ORDER BY p.scheduled_at)
                         FROM public.app_marketing_execution e JOIN public.mos_publications p ON p.id = e.publication_id
                        WHERE e.content_id = p_content AND e.kind = 'organic' AND e.status IN ('queued', 'processing', 'submitted')
                          AND coalesce(p.status, '') NOT IN ('published', 'cancelled')), '[]'::jsonb),
    'ads', coalesce((SELECT jsonb_agg(DISTINCT jsonb_build_object('meta_id', o.meta_id, 'name', o.name))
                       FROM public.mos_execution_ads x JOIN public.app_meta_objects o ON o.meta_id = x.platform_ad_id AND o.level = 'ad'
                      WHERE x.content_id = p_content AND x.archived_at IS NULL AND coalesce(o.effective_status, o.status) = 'ACTIVE'), '[]'::jsonb))
$$;

-- Freshness as the screens show it: a stale item also says where it is booked.
CREATE FUNCTION app_private.mw_freshness_shown(c public.mos_content) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN f->>'state' IN ('stale', 'project_missing') THEN f || jsonb_build_object('booked', app_private.mw_booked(c.id)) ELSE f END
    FROM (SELECT app_private.mw_freshness(c) AS f) x
$$;

-- ---------------------------------------------------------------- the publishing queue and the ad workflow
DO $guards$
BEGIN
  -- Every handoff to a platform checks the facts again, a retried post included.
  IF to_regprocedure('public.app_instagram_service(text,jsonb)') IS NOT NULL THEN
    PERFORM pg_temp.mw_patch('public.app_instagram_service(text,jsonb)'::regprocedure, jsonb_build_array(jsonb_build_array(
      $o$UPDATE public.app_instagram_jobs SET create_attempted_at=now() WHERE id=(p_payload->>'id')::uuid AND lease_token=(p_payload->>'lease_token')::uuid$o$,
      $n$SELECT mc.* INTO c FROM public.app_instagram_jobs ij JOIN public.mos_content mc ON mc.id=ij.content_id WHERE ij.id=(p_payload->>'id')::uuid;
    IF c.id IS NOT NULL THEN PERFORM app_private.mw_require_current(c); END IF;
    UPDATE public.app_instagram_jobs SET create_attempted_at=now() WHERE id=(p_payload->>'id')::uuid AND lease_token=(p_payload->>'lease_token')::uuid$n$)));
    REVOKE ALL ON FUNCTION public.app_instagram_service(text,jsonb) FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.app_instagram_service(text,jsonb) TO service_role;
  END IF;
  -- A facts change stops the next ad step, never the recording of what Meta already created.
  IF to_regprocedure('public.app_meta_workflow_service(text,jsonb)') IS NOT NULL THEN
    PERFORM pg_temp.mw_patch('public.app_meta_workflow_service(text,jsonb)'::regprocedure, jsonb_build_array(jsonb_build_array(
      $o$ -- No content whose project facts changed since approval goes into an ad.
 FOR item IN SELECT value FROM jsonb_array_elements(p.plan->'content') LOOP
  PERFORM app_private.mw_require_current(mc) FROM public.mos_content mc WHERE mc.id=(item->>'id')::uuid;
 END LOOP;$o$,
      $n$ -- No content whose project facts changed since approval goes into an ad: a new step waits for a person,
 -- while finishing a step records what Meta already created, so nothing made there is lost.
 IF p_action='claim' THEN
  FOR item IN SELECT value FROM jsonb_array_elements(p.plan->'content') LOOP
   PERFORM app_private.mw_require_current(mc) FROM public.mos_content mc WHERE mc.id=(item->>'id')::uuid;
  END LOOP;
 END IF;$n$)));
  END IF;
END $guards$;

-- ---------------------------------------------------------------- notify-only rules
-- Whether Meta's numbers are imported on a timer for this company (the pg_cron job app-meta-insights).
CREATE FUNCTION app_private.mw_imports_scheduled() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE yes boolean := false;
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE $q$SELECT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'app-meta-insights' AND active)$q$ INTO yes;
  END IF;
  RETURN coalesce(yes, false) AND coalesce((SELECT s.enabled FROM app_private.meta_insights_state s WHERE s.singleton), false);
EXCEPTION WHEN insufficient_privilege THEN
  RAISE WARNING 'mw_imports_scheduled: the schedule could not be read (%)', SQLERRM;
  RETURN false;
END $$;

-- Who may be told by a rule: active people who can open the rules (the notice links there).
CREATE FUNCTION app_private.mw_can_be_told(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.is_active)
     AND coalesce(app_private.user_scope(app_private.workspace_of_kind('marketing'), p_user, 'rules.view'), 'none') <> 'none'
$$;

-- One check of one rule: what it read, what it excluded and why, what matched, and whom it told.
-- A rule that is on tells its people in the app (one notice per check, listing what matched); one
-- that is off, or has nobody it may tell, is a trial: it shows what would match and tells nobody.
CREATE OR REPLACE FUNCTION app_private.mw_rule_check(p_rule uuid, p_actor uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_marketing_rules; d jsonb; st app_private.meta_insights_state; tz text; t date; f date; cov jsonb;
  run uuid := gen_random_uuid(); o record; m jsonb; c jsonb; v numeric; spend numeric; lim numeric; cond boolean; any_false boolean; any_unknown boolean;
  outcome text; why text; notify boolean; last_change record; recipients uuid[]; deliver boolean; quiet text; names text[] := '{}';
  n_checked int := 0; n_matched int := 0; n_excluded int := 0; n_held int := 0; n_notices int := 0; today_notices int; told int := 0;
BEGIN
  SELECT * INTO r FROM public.app_marketing_rules WHERE id = p_rule AND archived_at IS NULL FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'rule_not_found' USING ERRCODE = 'WS422'; END IF;
  d := r.definition;
  SELECT * INTO st FROM app_private.meta_insights_state WHERE singleton;
  tz := coalesce(nullif(st.timezone, ''), 'Asia/Riyadh');
  t := (now() AT TIME ZONE tz)::date;
  f := t - ((d->>'window_days')::int - 1);
  cov := app_private.meta_import_coverage(f, t);
  IF cov->>'state' <> 'covered' OR st.last_success_at IS NULL OR st.last_success_at < now() - interval '36 hours' THEN
    INSERT INTO public.app_marketing_rule_runs(id, rule_id, rule_version, status, reason, window_from, window_to, data_as_of, coverage, checked_by, automatic)
    VALUES (run, r.id, r.version, 'skipped',
      CASE WHEN cov->>'state' = 'never_imported' THEN 'data_not_imported' WHEN cov->>'state' <> 'covered' THEN 'data_partial' ELSE 'data_stale' END,
      f, t, st.last_success_at, cov, p_actor, p_actor IS NULL);
    RETURN run;
  END IF;
  SELECT array_agg(x::uuid) INTO recipients FROM jsonb_array_elements_text(coalesce(d->'recipients', '[]'::jsonb)) x WHERE app_private.mw_can_be_told(x::uuid);
  deliver := r.enabled AND coalesce(array_length(recipients, 1), 0) > 0;
  quiet := CASE WHEN NOT r.enabled THEN 'rule_off' WHEN NOT deliver THEN 'no_recipients' END;
  SELECT count(*) INTO today_notices FROM public.app_marketing_rule_results x
   WHERE x.rule_id = r.id AND x.notified AND (x.at AT TIME ZONE tz)::date = t;
  -- Only live objects with numbers in the window are checked; an object with no numbers is not counted.
  FOR o IN
    SELECT ob.meta_id, ob.level, ob.name, ob.status, ob.effective_status
      FROM public.app_meta_objects ob
     WHERE ob.level = d->>'level'
       AND coalesce(ob.status, '') NOT IN ('ARCHIVED', 'DELETED')
       AND (NOT d ? 'meta_ids' OR ob.meta_id IN (SELECT jsonb_array_elements_text(d->'meta_ids')))
       AND EXISTS (SELECT 1 FROM public.app_meta_insights_daily i
                    WHERE i.level = ob.level AND i.meta_id = ob.meta_id AND i.day BETWEEN f AND t)
     ORDER BY ob.meta_id
  LOOP
    n_checked := n_checked + 1;
    SELECT jsonb_build_object('spend', coalesce(sum(i.spend), 0), 'impressions', coalesce(sum(i.impressions), 0),
             'link_clicks', coalesce(sum(i.link_clicks), 0), 'conversations', coalesce(sum(i.conversations), 0))
      INTO m FROM public.app_meta_insights_daily i WHERE i.level = o.level AND i.meta_id = o.meta_id AND i.day BETWEEN f AND t;
    m := m || jsonb_build_object('leads', (
      SELECT count(DISTINCT l.client_id) FROM public.app_ad_leads l LEFT JOIN public.app_meta_objects a ON a.meta_id = l.meta_ad_id AND a.level = 'ad'
       WHERE l.client_id IS NOT NULL AND (l.event_at AT TIME ZONE tz)::date BETWEEN f AND t
         AND CASE o.level WHEN 'ad' THEN l.meta_ad_id = o.meta_id WHEN 'adset' THEN a.adset_meta_id = o.meta_id ELSE a.campaign_meta_id = o.meta_id END));
    m := m || jsonb_build_object(
      'ctr', CASE WHEN (m->>'impressions')::numeric > 0 THEN round((m->>'link_clicks')::numeric * 100 / (m->>'impressions')::numeric, 2) END,
      'cost_per_conversation', CASE WHEN (m->>'conversations')::numeric > 0 THEN round((m->>'spend')::numeric / (m->>'conversations')::numeric, 2) END,
      'cost_per_lead', CASE WHEN (m->>'leads')::numeric > 0 THEN round((m->>'spend')::numeric / (m->>'leads')::numeric, 2) END,
      'status', o.status, 'effective_status', o.effective_status);
    -- A person's pause stands: the latest confirmed change from the app was a pause, and the object is paused.
    SELECT ch.action, ch.requested_by, ch.finished_at INTO last_change FROM public.app_meta_changes ch
     WHERE ch.meta_id = o.meta_id AND ch.status = 'confirmed' AND ch.action IN ('pause', 'resume') ORDER BY ch.created_at DESC LIMIT 1;
    IF last_change.action = 'pause' AND coalesce(o.status, '') = 'PAUSED' THEN
      m := m || jsonb_build_object('paused_by_person', jsonb_build_object('by', last_change.requested_by, 'at', last_change.finished_at));
    END IF;
    outcome := NULL; why := NULL; notify := false; c := '[]'::jsonb;
    spend := (m->>'spend')::numeric;
    IF EXISTS (SELECT 1 FROM public.app_meta_changes ch WHERE ch.meta_id = o.meta_id AND ch.status IN ('attempted', 'uncertain')) THEN
      outcome := 'excluded'; why := 'change_unresolved';
    ELSIF m ? 'paused_by_person' THEN
      outcome := 'excluded'; why := 'paused_by_person';
    ELSIF coalesce(o.status, '') IN ('PAUSED', 'ARCHIVED', 'DELETED') AND NOT coalesce((d->>'include_paused')::boolean, false) THEN
      outcome := 'excluded'; why := 'paused';
    ELSIF d ? 'min_spend' AND spend < (d->>'min_spend')::numeric THEN
      outcome := 'excluded'; why := 'not_enough_data';
    ELSE
      any_false := false; any_unknown := false;
      FOR c IN SELECT value FROM jsonb_array_elements(d->'conditions') LOOP
        v := (m->>(c->>'metric'))::numeric; lim := (c->>'value')::numeric;
        IF v IS NULL AND c->>'metric' IN ('cost_per_conversation', 'cost_per_lead') AND spend > 0 THEN
          -- Spend with no result yet: whatever the next result costs, it costs at least the spend so far.
          cond := CASE c->>'op' WHEN '>' THEN CASE WHEN spend > lim THEN true END WHEN '>=' THEN CASE WHEN spend >= lim THEN true END
                                WHEN '<' THEN CASE WHEN spend >= lim THEN false END ELSE CASE WHEN spend > lim THEN false END END;
          m := m || jsonb_build_object(CASE c->>'metric' WHEN 'cost_per_lead' THEN 'no_leads' ELSE 'no_conversations' END, true);
        ELSIF v IS NULL THEN
          cond := NULL;
        ELSE
          cond := CASE c->>'op' WHEN '>' THEN v > lim WHEN '>=' THEN v >= lim WHEN '<' THEN v < lim ELSE v <= lim END;
        END IF;
        IF cond IS NULL THEN any_unknown := true; ELSIF NOT cond THEN any_false := true; END IF;
      END LOOP;
      c := d->'conditions';
      IF any_false THEN outcome := 'no_match';
      ELSIF any_unknown THEN outcome := 'excluded'; why := 'not_enough_data';
      ELSIF NOT deliver THEN outcome := 'matched'; why := quiet;
      ELSIF EXISTS (SELECT 1 FROM public.app_marketing_rule_results x WHERE x.rule_id = r.id AND x.meta_id = o.meta_id AND x.notified
                     AND x.at > now() - make_interval(hours => (d->>'cooldown_hours')::int)) THEN
        outcome := 'held'; why := 'cooldown';
      ELSIF today_notices >= (d->>'max_notices_per_day')::int THEN
        outcome := 'held'; why := 'daily_limit';
      ELSE
        outcome := 'matched'; notify := true; today_notices := today_notices + 1;
        IF array_length(names, 1) IS NULL OR array_length(names, 1) < 5 THEN names := names || coalesce(o.name, o.meta_id); END IF;
      END IF;
    END IF;
    INSERT INTO public.app_marketing_rule_results(run_id, rule_id, meta_id, level, name, outcome, reason, metrics, conditions, notified)
    VALUES (run, r.id, o.meta_id, o.level, o.name, outcome, why, m, c, notify);
    IF outcome = 'excluded' THEN n_excluded := n_excluded + 1; ELSIF outcome = 'held' THEN n_held := n_held + 1; END IF;
    IF outcome IN ('matched', 'held') THEN n_matched := n_matched + 1; END IF;
    IF notify THEN n_notices := n_notices + 1; END IF;
  END LOOP;
  IF n_notices > 0 THEN
    -- In the app only (no push or WhatsApp unless the company's notification grid turns this event on).
    told := public.notify_emit('marketing', 'marketing_rule_matched', ARRAY[]::text[], recipients,
      'قاعدة «' || r.name || '»: ' || n_notices || ' مطابقة', 'Rule "' || r.name || '": ' || n_notices || ' matched',
      array_to_string(names, '، ') || CASE WHEN n_notices > array_length(names, 1) THEN '، …' ELSE '' END,
      array_to_string(names, ', ') || CASE WHEN n_notices > array_length(names, 1) THEN ', …' ELSE '' END,
      '/m/rules/' || r.id, NULL::text[], 'marketing_rule:' || run::text);
  END IF;
  INSERT INTO public.app_marketing_rule_runs(id, rule_id, rule_version, status, window_from, window_to, data_as_of, coverage,
    checked, matched, excluded, held, notices, checked_by, told, automatic)
  VALUES (run, r.id, r.version, 'completed', f, t, st.last_success_at, cov, n_checked, n_matched, n_excluded, n_held, n_notices, p_actor,
    coalesce(told, 0), p_actor IS NULL);
  RETURN run;
END $$;

-- Rules due after an import run in their own step, so a statement timeout cannot cancel the import.
-- Only automatic completed checks count toward a cadence. Attempts rotate oldest/null first, including
-- skipped checks and failures that left no run, so five old rules cannot starve a sixth indefinitely.
CREATE OR REPLACE FUNCTION public.app_marketing_rules_after_import() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ru record; checked int := 0; failed int := 0; due int := 0; attempted int := 0; fresh timestamptz;
BEGIN
  SELECT s.last_success_at INTO fresh FROM app_private.meta_insights_state s WHERE s.singleton;
  IF fresh IS NULL OR fresh < now() - interval '36 hours' THEN RETURN jsonb_build_object('checked', 0, 'failed', 0, 'due_left', 0); END IF;
  SELECT count(*) INTO due FROM public.app_marketing_rules x
   WHERE x.enabled AND x.archived_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.app_marketing_rule_runs y WHERE y.rule_id = x.id AND y.automatic AND y.status = 'completed'
                       AND y.at > now() - make_interval(mins => CASE WHEN x.definition->>'cadence_minutes' ~ '^[0-9]{1,4}$'
                         THEN (x.definition->>'cadence_minutes')::int ELSE 60 END));
  FOR ru IN
    SELECT x.id FROM public.app_marketing_rules x
     WHERE x.enabled AND x.archived_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.app_marketing_rule_runs y WHERE y.rule_id = x.id AND y.automatic AND y.status = 'completed'
                         AND y.at > now() - make_interval(mins => CASE WHEN x.definition->>'cadence_minutes' ~ '^[0-9]{1,4}$'
                           THEN (x.definition->>'cadence_minutes')::int ELSE 60 END))
     ORDER BY x.last_automatic_attempt_at ASC NULLS FIRST, x.created_at, x.id LIMIT 5
     FOR UPDATE SKIP LOCKED
  LOOP
    -- Commit the attempt with the import even when this rule's private subtransaction rolls back.
    UPDATE public.app_marketing_rules SET last_automatic_attempt_at = now() WHERE id = ru.id;
    attempted := attempted + 1;
    BEGIN
      PERFORM app_private.mw_rule_check(ru.id, NULL);
      checked := checked + 1;
    EXCEPTION WHEN OTHERS THEN
      failed := failed + 1;
      RAISE WARNING 'marketing rule % was not checked after the import: % (%)', ru.id, SQLERRM, SQLSTATE;
    END;
  END LOOP;
  RETURN jsonb_build_object('checked', checked, 'failed', failed, 'due_left', greatest(due - attempted, 0));
END $$;

-- ---------------------------------------------------------------- what the screens read
CREATE OR REPLACE FUNCTION public.app_marketing_view(p_action text, p_payload jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid; pid uuid; live jsonb; out jsonb; projects_model uuid;
BEGIN
  SELECT m.id INTO projects_model FROM public.models m WHERE m.name = 'all_projects';
  IF p_action = 'projects' THEN
    me := app_private.mw_require('facts.view');
    -- Counts are of the work this person may see; "approved" is work still true to its project.
    SELECT coalesce(jsonb_agg(row ORDER BY row->>'name'), '[]'::jsonb) INTO out FROM (
      SELECT jsonb_build_object('id', r.id, 'name', coalesce(r.data->>'project_name', ''), 'live', l.facts, 'fingerprint', app_private.mw_fingerprint(l.facts),
        'approved', (SELECT jsonb_build_object('version', f.version, 'fingerprint', f.fingerprint, 'approved_at', f.approved_at, 'approved_by', f.approved_by)
                       FROM public.app_marketing_facts f WHERE f.project_id = r.id ORDER BY f.version DESC LIMIT 1),
        'content', (SELECT jsonb_build_object('total', count(*),
                      'stale', count(*) FILTER (WHERE NOT z.open AND z.fr->>'state' IN ('stale', 'project_missing')),
                      'approved', count(*) FILTER (WHERE NOT z.open AND z.fr->>'state' IN ('current', 'confirmed', 'unchecked')),
                      'in_progress', count(*) FILTER (WHERE z.open),
                      'drafts', count(*) FILTER (WHERE NOT z.open AND z.fr->>'state' = 'not_approved'))
                      FROM (SELECT app_private.mw_freshness(c) AS fr, app_private.mw_open_task(c) AS open FROM public.mos_content c
                             WHERE c.project_id = r.id AND c.archived_at IS NULL AND app_private.mk_content_visible(c.id)) z),
        'campaigns', (SELECT count(*) FROM public.mos_campaigns mc WHERE mc.project_id = r.id AND mc.archived_at IS NULL)) AS row
        FROM public.records r CROSS JOIN LATERAL (SELECT app_private.mw_facts_live(r.id) AS facts) l
       WHERE r.model_id = projects_model) q;
    RETURN jsonb_build_object('projects', out);
  ELSIF p_action = 'project' THEN
    me := app_private.mw_require('facts.view');
    pid := nullif(p_payload->>'project_id', '')::uuid;
    live := app_private.mw_facts_live(pid);
    IF live IS NULL THEN RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'WS422'; END IF;
    RETURN jsonb_build_object('id', pid, 'live', live, 'fingerprint', app_private.mw_fingerprint(live),
      'versions', (SELECT coalesce(jsonb_agg(jsonb_build_object('version', f.version, 'facts', f.facts, 'fingerprint', f.fingerprint, 'note', f.note,
                     'approved_at', f.approved_at, 'approved_by', f.approved_by) ORDER BY f.version DESC), '[]'::jsonb)
                     FROM public.app_marketing_facts f WHERE f.project_id = pid),
      'changes', (SELECT app_private.mw_facts_diff(f.facts->'quotable', live->'quotable') FROM public.app_marketing_facts f
                   WHERE f.project_id = pid ORDER BY f.version DESC LIMIT 1),
      'content', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'freshness', app_private.mw_freshness_shown(c), 'open', app_private.mw_open_task(c))
                    ORDER BY c.created_at DESC), '[]'::jsonb)
                    FROM public.mos_content c WHERE c.project_id = pid AND c.archived_at IS NULL AND app_private.mk_content_visible(c.id)));
  ELSIF p_action = 'freshness' THEN
    -- Badges on the work lists: whoever sees the work sees whether it still holds.
    IF NOT (app_private.has('marketing', 'overview.view') OR app_private.has('marketing', 'content.view') OR app_private.has('marketing', 'facts.view')) THEN
      PERFORM app_private.mw_require('content.view');
    END IF;
    RETURN (SELECT coalesce(jsonb_object_agg(c.id, app_private.mw_freshness_shown(c)), '{}'::jsonb) FROM public.mos_content c
             WHERE c.archived_at IS NULL AND c.data ? 'app_approval' AND app_private.mk_content_visible(c.id)
               AND (jsonb_typeof(p_payload->'ids') IS DISTINCT FROM 'array' OR c.id::text IN (SELECT jsonb_array_elements_text(p_payload->'ids'))));
  ELSIF p_action = 'attention' THEN
    me := app_private.mw_require('overview.view');
    -- Each list follows the key of the screen it opens and the work the person may see.
    RETURN jsonb_build_object(
      'stale', CASE WHEN app_private.has('marketing', 'content.view') OR app_private.has('marketing', 'facts.view') THEN
                  (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'project_id', c.project_id, 'changes', fr->'changes',
                     'booked', fr->'booked')), '[]'::jsonb)
                     FROM (SELECT c0.*, app_private.mw_freshness_shown(c0) AS fr FROM public.mos_content c0
                            WHERE c0.archived_at IS NULL AND c0.data ? 'app_approval' AND NOT app_private.mw_open_task(c0)
                              AND app_private.mk_content_visible(c0.id)) c
                    WHERE fr->>'state' IN ('stale', 'project_missing')) END,
      'facts_changed', CASE WHEN app_private.has('marketing', 'facts.view') THEN
                  (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.data->>'project_name', 'version', f.version)), '[]'::jsonb)
                     FROM public.records r JOIN LATERAL (SELECT * FROM public.app_marketing_facts f0 WHERE f0.project_id = r.id ORDER BY f0.version DESC LIMIT 1) f ON true
                    WHERE r.model_id = projects_model AND f.fingerprint <> app_private.mw_fingerprint(app_private.mw_facts_live(r.id))) END,
      'meta_changes', CASE WHEN app_private.has('marketing', 'campaigns.view') THEN
                  (SELECT coalesce(jsonb_agg(jsonb_build_object('id', ch.id, 'meta_id', ch.meta_id, 'action', ch.action, 'status', ch.status, 'created_at', ch.created_at,
                     'name', (SELECT o.name FROM public.app_meta_objects o WHERE o.meta_id = ch.meta_id)) ORDER BY ch.created_at), '[]'::jsonb)
                     FROM public.app_meta_changes ch WHERE ch.status IN ('attempted', 'uncertain')) END,
      -- The notices this person was told of, not everyone's.
      'notices', CASE WHEN app_private.has('marketing', 'rules.view') THEN
                  (SELECT coalesce(jsonb_agg(jsonb_build_object('rule_id', x.rule_id, 'rule', ru.name, 'meta_id', x.meta_id, 'name', x.name, 'at', x.at, 'metrics', x.metrics) ORDER BY x.at DESC), '[]'::jsonb)
                     FROM (SELECT * FROM public.app_marketing_rule_results y WHERE y.notified AND y.at > now() - interval '7 days' ORDER BY y.at DESC LIMIT 200) x
                     JOIN public.app_marketing_rules ru ON ru.id = x.rule_id
                    WHERE EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = me
                                  AND n.dedupe_key = 'marketing_rule:' || x.run_id::text || ':' || me::text)) END);
  ELSIF p_action = 'readiness' THEN
    me := app_private.mw_require('overview.view');
    RETURN jsonb_build_object(
      'brand', (SELECT jsonb_build_object('name', coalesce(nullif(b.name_ar, ''), nullif(b.name_en, '')) IS NOT NULL, 'logo', b.logo_file_id IS NOT NULL)
                  FROM public.app_marketing_brand b LIMIT 1),
      -- approved: the latest approval still matches inventory; outdated: inventory moved since; never: no approval.
      'projects', (SELECT jsonb_build_object('total', count(*), 'approved', count(*) FILTER (WHERE z.latest = z.live),
                     'outdated', count(*) FILTER (WHERE z.latest IS NOT NULL AND z.latest <> z.live), 'never', count(*) FILTER (WHERE z.latest IS NULL))
                     FROM (SELECT (SELECT f.fingerprint FROM public.app_marketing_facts f WHERE f.project_id = r.id ORDER BY f.version DESC LIMIT 1) AS latest,
                                  app_private.mw_fingerprint(app_private.mw_facts_live(r.id)) AS live
                             FROM public.records r WHERE r.model_id = projects_model) z),
      'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('platform', a.platform, 'handle', a.handle, 'connected', a.is_connected, 'can_publish', a.can_publish)
                     ORDER BY a.platform), '[]'::jsonb) FROM public.mos_platform_accounts a WHERE a.archived_at IS NULL),
      'meta', (SELECT jsonb_build_object('imported_at', s.last_success_at, 'from', s.backfilled_from, 'enabled', s.enabled, 'currency', s.currency, 'timezone', s.timezone,
                 'objects', (SELECT count(*) FROM public.app_meta_objects))
                 FROM app_private.meta_insights_state s WHERE s.singleton),
      'ad_settings', (SELECT jsonb_build_object('saved_audience', s.saved_audience_id IS NOT NULL, 'destination', s.default_destination, 'currency', s.currency)
                        FROM public.app_marketing_ad_settings s LIMIT 1),
      'writer', (SELECT jsonb_build_object('enabled', w.is_enabled) FROM public.mos_writing_settings w LIMIT 1),
      'rules', (SELECT jsonb_build_object('total', count(*), 'enabled', count(*) FILTER (WHERE ru.enabled),
                  'unheard', count(*) FILTER (WHERE ru.enabled AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(ru.definition->'recipients', '[]'::jsonb)) x
                                                                               WHERE app_private.mw_can_be_told(x::uuid))))
                  FROM public.app_marketing_rules ru WHERE ru.archived_at IS NULL),
      'automatic_rule_checks', app_private.mw_imports_scheduled());
  ELSIF p_action = 'notes' THEN
    me := app_private.mw_require('content.view');
    IF nullif(p_payload->>'from', '') IS NULL OR nullif(p_payload->>'to', '') IS NULL OR (p_payload->>'to')::date < (p_payload->>'from')::date
       OR (p_payload->>'to')::date - (p_payload->>'from')::date > 120 THEN
      RAISE EXCEPTION 'period_invalid: Choose up to four months' USING ERRCODE = 'WS422';
    END IF;
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'day', n.day, 'project_id', n.project_id, 'body', n.body, 'created_by', n.created_by,
        'created_at', n.created_at) ORDER BY n.day, n.created_at), '[]'::jsonb)
      FROM public.app_marketing_notes n WHERE n.archived_at IS NULL AND n.day BETWEEN (p_payload->>'from')::date AND (p_payload->>'to')::date);
  ELSIF p_action IN ('rules', 'rule') THEN
    me := app_private.mw_require('rules.view');
    out := jsonb_build_object(
      -- The people a rule may tell, and whether rules run by themselves after each import.
      'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name_ar', u.name_ar, 'name_en', u.name_en, 'email', u.email)
                   ORDER BY coalesce(nullif(u.name_en, ''), u.email)), '[]'::jsonb)
                   FROM public.users u WHERE u.is_active AND app_private.mw_can_be_told(u.id)),
      'automatic', app_private.mw_imports_scheduled());
    IF p_action = 'rules' THEN
      RETURN out || jsonb_build_object('rules', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', ru.id, 'name', ru.name, 'version', ru.version, 'enabled', ru.enabled,
          'definition', ru.definition, 'updated_at', ru.updated_at,
          'tellable', (SELECT count(*) FROM jsonb_array_elements_text(coalesce(ru.definition->'recipients', '[]'::jsonb)) x
                        WHERE app_private.mw_can_be_told(x::uuid)),
          'last_run', (SELECT to_jsonb(x) FROM public.app_marketing_rule_runs x WHERE x.rule_id = ru.id ORDER BY x.at DESC LIMIT 1)) ORDER BY ru.created_at), '[]'::jsonb)
        FROM public.app_marketing_rules ru WHERE ru.archived_at IS NULL));
    END IF;
    RETURN out || (SELECT jsonb_build_object('rule', to_jsonb(ru) || jsonb_build_object('tellable',
          (SELECT count(*) FROM jsonb_array_elements_text(coalesce(ru.definition->'recipients', '[]'::jsonb)) x
           WHERE app_private.mw_can_be_told(x::uuid))),
        'versions', (SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.version DESC), '[]'::jsonb) FROM public.app_marketing_rule_versions v WHERE v.rule_id = ru.id),
        'runs', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.at DESC), '[]'::jsonb) FROM (SELECT * FROM public.app_marketing_rule_runs y WHERE y.rule_id = ru.id ORDER BY y.at DESC LIMIT 20) x),
        'results', (SELECT coalesce(jsonb_agg(to_jsonb(rr) ORDER BY rr.outcome, rr.meta_id), '[]'::jsonb) FROM public.app_marketing_rule_results rr
                     WHERE rr.run_id = (SELECT y.id FROM public.app_marketing_rule_runs y WHERE y.rule_id = ru.id ORDER BY y.at DESC LIMIT 1)))
      FROM public.app_marketing_rules ru WHERE ru.id = nullif(p_payload->>'id', '')::uuid);
  ELSIF p_action = 'recheckers' THEN
    -- Who can confirm stale work, so a writer knows whom to ask.
    IF NOT (app_private.has('marketing', 'overview.view') OR app_private.has('marketing', 'content.view') OR app_private.has('marketing', 'facts.view')) THEN
      PERFORM app_private.mw_require('content.view');
    END IF;
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name_ar', u.name_ar, 'name_en', u.name_en, 'email', u.email)), '[]'::jsonb)
      FROM (SELECT * FROM public.users u0 WHERE u0.is_active
              AND (u0.id IN (SELECT mm.user_id FROM public.app_workspace_members mm WHERE mm.workspace_id = app_private.workspace_of_kind('marketing') AND mm.status = 'active')
                   OR u0.id IN (SELECT so.user_id FROM public.app_system_owners so))
              AND coalesce(app_private.user_scope(app_private.workspace_of_kind('marketing'), u0.id, 'content.recheck'), 'none') <> 'none'
            ORDER BY coalesce(nullif(u0.name_en, ''), u0.email) LIMIT 8) u);
  END IF;
  RAISE EXCEPTION 'unknown_action: %', p_action USING ERRCODE = 'WS422';
END $$;

-- ---------------------------------------------------------------- what people decide
CREATE OR REPLACE FUNCTION public.app_marketing_act(p_action text, p_payload jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid; pid uuid; live jsonb; fp text; latest public.app_marketing_facts; c public.mos_content; fr jsonb; why text;
  r public.app_marketing_rules; d jsonb; rid uuid; run uuid; target timestamptz; steps jsonb; original_steps jsonb; st jsonb; original_st jsonb; tk record;
  moved int := 0; past int := 0; kept int := 0; last_due timestamptz; original_due timestamptz; new_due timestamptz;
BEGIN
  IF p_action = 'approve_facts' THEN
    me := app_private.mw_require('facts.approve');
    pid := nullif(p_payload->>'project_id', '')::uuid;
    PERFORM pg_advisory_xact_lock(hashtext('app_marketing_facts:' || coalesce(pid::text, '')));
    live := app_private.mw_facts_live(pid);
    IF live IS NULL THEN RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'WS422'; END IF;
    fp := app_private.mw_fingerprint(live);
    -- The person approves the facts they saw: if inventory moved since, they look again.
    IF nullif(p_payload->>'fingerprint', '') IS NULL THEN RAISE EXCEPTION 'fingerprint_required: Send the facts you reviewed' USING ERRCODE = 'WS422'; END IF;
    IF p_payload->>'fingerprint' IS DISTINCT FROM fp THEN
      RAISE EXCEPTION 'source_changed: The project''s facts changed while you were reviewing them' USING ERRCODE = 'WS409';
    END IF;
    SELECT * INTO latest FROM public.app_marketing_facts f WHERE f.project_id = pid ORDER BY f.version DESC LIMIT 1;
    IF latest.fingerprint = fp THEN RETURN jsonb_build_object('version', latest.version, 'unchanged', true); END IF;
    INSERT INTO public.app_marketing_facts(project_id, version, facts, fingerprint, note, approved_by)
    VALUES (pid, coalesce(latest.version, 0) + 1, live, fp, nullif(btrim(coalesce(p_payload->>'note', '')), ''), me)
    RETURNING * INTO latest;
    RETURN jsonb_build_object('version', latest.version, 'unchanged', false);
  ELSIF p_action = 'confirm_content' THEN
    -- "Still holds": for stale work, or work approved before facts were kept. A reason, and the facts the person saw.
    me := app_private.mw_require('content.recheck');
    SELECT * INTO c FROM public.mos_content mc WHERE mc.id = nullif(p_payload->>'content_id', '')::uuid AND mc.archived_at IS NULL FOR UPDATE;
    IF c.id IS NULL OR NOT app_private.mk_content_visible(c.id) THEN RAISE EXCEPTION 'content_not_found' USING ERRCODE = 'WS422'; END IF;
    why := btrim(coalesce(p_payload->>'note', ''));
    IF char_length(why) < 3 OR char_length(why) > 300 THEN RAISE EXCEPTION 'reason_required: Say why it still holds' USING ERRCODE = 'WS422'; END IF;
    fr := app_private.mw_freshness(c);
    IF fr->>'state' NOT IN ('stale', 'unchecked') THEN RETURN fr; END IF;
    live := app_private.mw_facts_live(c.project_id);
    fp := app_private.mw_fingerprint(live);
    IF p_payload->>'fingerprint' IS DISTINCT FROM fp THEN
      RAISE EXCEPTION 'source_changed: The project''s facts changed while you were reviewing them' USING ERRCODE = 'WS409';
    END IF;
    INSERT INTO public.mos_content_events(content_id, kind, actor_user_id, detail)
    VALUES (c.id, 'facts_confirmed', me, jsonb_build_object('fingerprint', fp, 'quotable', live->'quotable', 'from_state', fr->>'state',
      'round', c.data->'app_approval'->'round', 'changes', fr->'changes', 'note', why));
    RETURN app_private.mw_freshness(c);
  ELSIF p_action = 'plan_date' THEN
    me := app_private.mw_require('content.plan');
    SELECT * INTO c FROM public.mos_content mc WHERE mc.id = nullif(p_payload->>'content_id', '')::uuid AND mc.archived_at IS NULL FOR UPDATE;
    IF c.id IS NULL OR NOT app_private.mk_content_visible(c.id) THEN RAISE EXCEPTION 'content_not_found' USING ERRCODE = 'WS422'; END IF;
    IF nullif(p_payload->>'target_publish_at', '') IS NOT NULL THEN
      -- An instant with its zone, never a wall clock (Postgres would read it as UTC), within reason.
      IF p_payload->>'target_publish_at' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(Z|[+-][0-9]{2}:?[0-9]{2})$' THEN
        RAISE EXCEPTION 'date_invalid: The date needs its time zone' USING ERRCODE = 'WS422';
      END IF;
      BEGIN target := (p_payload->>'target_publish_at')::timestamptz;
      EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RAISE EXCEPTION 'date_invalid: Not a date' USING ERRCODE = 'WS422';
      END;
      IF target < now() - interval '1 year' OR target > now() + interval '3 years' THEN
        RAISE EXCEPTION 'date_out_of_range: Choose a date from a year ago to three years ahead' USING ERRCODE = 'WS422';
      END IF;
    END IF;
    original_steps := c.data->'app_steps';
    steps := original_steps;
    -- Only deadlines still stamped from the original plan follow it. Revision-specific dynamic dates,
    -- hand-set dates and unknown stamps stay untouched; work handed to a platform keeps its whole plan.
    IF target IS NOT NULL AND jsonb_typeof(steps) = 'array' AND jsonb_array_length(steps) > 0
       AND NOT EXISTS (SELECT 1 FROM public.app_instagram_jobs j WHERE j.content_id = c.id AND j.status NOT IN ('posted', 'cancelled')) THEN
      last_due := (steps->(jsonb_array_length(steps) - 1)->>'due_at')::timestamptz;
      steps := app_private.mk_plan(original_steps, target);
      FOR tk IN SELECT wt.id, wt.step_key, wt.due_at, wt.plan_due_at FROM public.workflow_role_tasks wt
                 WHERE wt.subject_table = 'mos_content' AND wt.subject_id = c.id AND wt.status = 'open' FOR UPDATE LOOP
        SELECT e.value INTO original_st FROM jsonb_array_elements(original_steps) e WHERE e.value->>'key' = tk.step_key LIMIT 1;
        original_due := (original_st->>'due_at')::timestamptz;
        SELECT e.value INTO st FROM jsonb_array_elements(steps) e WHERE e.value->>'key' = tk.step_key LIMIT 1;
        new_due := (st->>'due_at')::timestamptz;
        -- The recorded stamp proves this task came from the original plan, not a revision's own dynamic date.
        IF new_due IS NULL OR original_due IS NULL OR tk.plan_due_at IS NULL
           OR tk.due_at IS DISTINCT FROM tk.plan_due_at OR tk.plan_due_at IS DISTINCT FROM original_due THEN
          kept := kept + 1; CONTINUE;
        END IF;
        UPDATE public.workflow_role_tasks SET due_at = new_due, plan_due_at = new_due WHERE id = tk.id;
        moved := moved + 1;
        IF new_due < now() THEN past := past + 1; END IF;
      END LOOP;
      UPDATE public.mos_content SET target_publish_at = target, updated_at = now(), data = data || jsonb_build_object('app_steps', steps),
             due_at = CASE WHEN due_at IS NOT DISTINCT FROM last_due THEN target ELSE due_at END
       WHERE id = c.id;
    ELSE
      UPDATE public.mos_content SET target_publish_at = target, updated_at = now() WHERE id = c.id;
    END IF;
    INSERT INTO public.mos_content_events(content_id, kind, actor_user_id, detail)
    VALUES (c.id, 'planned_date', me, jsonb_build_object('before', c.target_publish_at, 'after', target, 'moved_steps', moved, 'kept_steps', kept));
    RETURN jsonb_build_object('id', c.id, 'target_publish_at', target, 'moved_steps', moved, 'past_steps', past, 'kept_steps', kept);
  ELSIF p_action = 'note_add' THEN
    me := app_private.mw_require('content.plan');
    IF nullif(p_payload->>'day', '') IS NULL OR char_length(btrim(coalesce(p_payload->>'body', ''))) NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'note_invalid: A note needs a day and up to 500 characters' USING ERRCODE = 'WS422';
    END IF;
    INSERT INTO public.app_marketing_notes(day, project_id, body, created_by)
    VALUES ((p_payload->>'day')::date, nullif(p_payload->>'project_id', '')::uuid, btrim(p_payload->>'body'), me) RETURNING id INTO rid;
    RETURN jsonb_build_object('id', rid);
  ELSIF p_action = 'note_archive' THEN
    me := app_private.mw_require('content.plan');
    UPDATE public.app_marketing_notes SET archived_at = now() WHERE id = nullif(p_payload->>'id', '')::uuid AND archived_at IS NULL RETURNING id INTO rid;
    IF rid IS NULL THEN RAISE EXCEPTION 'note_not_found' USING ERRCODE = 'WS422'; END IF;
    RETURN jsonb_build_object('id', rid);
  ELSIF p_action = 'note_restore' THEN
    -- Undo of a removal.
    me := app_private.mw_require('content.plan');
    UPDATE public.app_marketing_notes SET archived_at = NULL WHERE id = nullif(p_payload->>'id', '')::uuid AND archived_at IS NOT NULL RETURNING id INTO rid;
    IF rid IS NULL THEN RAISE EXCEPTION 'note_not_found' USING ERRCODE = 'WS422'; END IF;
    RETURN jsonb_build_object('id', rid);
  ELSIF p_action = 'rule_save' THEN
    me := app_private.mw_require('rules.manage');
    d := app_private.mw_rule_valid(p_payload->'definition');
    -- Everyone it tells can open the rule the notice links to.
    IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(d->'recipients') x WHERE NOT app_private.mw_can_be_told(x::uuid)) THEN
      RAISE EXCEPTION 'rule_invalid: recipients' USING ERRCODE = 'WS422';
    END IF;
    IF char_length(btrim(coalesce(p_payload->>'name', ''))) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'rule_invalid: name' USING ERRCODE = 'WS422'; END IF;
    rid := nullif(p_payload->>'id', '')::uuid;
    IF rid IS NULL THEN
      INSERT INTO public.app_marketing_rules(name, definition, created_by, updated_by) VALUES (btrim(p_payload->>'name'), d, me, me) RETURNING * INTO r;
    ELSE
      SELECT * INTO r FROM public.app_marketing_rules WHERE id = rid AND archived_at IS NULL FOR UPDATE;
      IF r.id IS NULL THEN RAISE EXCEPTION 'rule_not_found' USING ERRCODE = 'WS422'; END IF;
      IF (p_payload->>'expected_version')::int IS DISTINCT FROM r.version THEN
        RAISE EXCEPTION 'version_mismatch: Someone changed this rule; reload it' USING ERRCODE = 'WS409';
      END IF;
      IF r.enabled AND jsonb_array_length(d->'recipients') = 0 THEN
        RAISE EXCEPTION 'rule_invalid: recipients_required' USING ERRCODE = 'WS422';
      END IF;
      UPDATE public.app_marketing_rules SET name = btrim(p_payload->>'name'), definition = d, version = version + 1, updated_by = me, updated_at = now()
       WHERE id = rid RETURNING * INTO r;
    END IF;
    INSERT INTO public.app_marketing_rule_versions(rule_id, version, name, enabled, definition, saved_by) VALUES (r.id, r.version, r.name, r.enabled, r.definition, me);
    RETURN jsonb_build_object('id', r.id, 'version', r.version);
  ELSIF p_action IN ('rule_enable', 'rule_disable', 'rule_archive') THEN
    me := app_private.mw_require('rules.manage');
    SELECT * INTO r FROM public.app_marketing_rules WHERE id = nullif(p_payload->>'id', '')::uuid AND archived_at IS NULL FOR UPDATE;
    IF r.id IS NULL THEN RAISE EXCEPTION 'rule_not_found' USING ERRCODE = 'WS422'; END IF;
    IF (p_payload->>'expected_version')::int IS DISTINCT FROM r.version THEN
      RAISE EXCEPTION 'version_mismatch: Someone changed this rule; reload it' USING ERRCODE = 'WS409';
    END IF;
    -- A rule that is on tells someone: it needs at least one person it may tell.
    IF p_action = 'rule_enable' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(r.definition->'recipients', '[]'::jsonb)) x
                                                 WHERE app_private.mw_can_be_told(x::uuid)) THEN
      RAISE EXCEPTION 'rule_invalid: recipients_required' USING ERRCODE = 'WS422';
    END IF;
    UPDATE public.app_marketing_rules SET enabled = (p_action = 'rule_enable'),
      version = version + 1, updated_by = me, updated_at = now(), archived_at = CASE WHEN p_action = 'rule_archive' THEN now() END
     WHERE id = r.id RETURNING * INTO r;
    INSERT INTO public.app_marketing_rule_versions(rule_id, version, name, enabled, definition, saved_by) VALUES (r.id, r.version, r.name, r.enabled, r.definition, me);
    RETURN jsonb_build_object('id', r.id, 'version', r.version, 'enabled', r.enabled);
  ELSIF p_action = 'rule_check' THEN
    me := app_private.mw_require('rules.manage');
    run := app_private.mw_rule_check(nullif(p_payload->>'id', '')::uuid, me);
    RETURN (SELECT to_jsonb(x) FROM public.app_marketing_rule_runs x WHERE x.id = run);
  END IF;
  RAISE EXCEPTION 'unknown_action: %', p_action USING ERRCODE = 'WS422';
END $$;

-- The publishing runner checks this before it reads or uploads media; a missing item is not current.
CREATE FUNCTION public.app_marketing_content_current(p_content uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.mos_content;
BEGIN
  SELECT * INTO c FROM public.mos_content mc WHERE mc.id = p_content;
  IF c.id IS NULL THEN RETURN jsonb_build_object('current', false, 'title', NULL); END IF;
  RETURN jsonb_build_object('current', app_private.mw_freshness(c)->>'state' NOT IN ('stale', 'project_missing'), 'title', c.title);
END $$;

DO $grants$
DECLARE fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['app_private.mw_open_task(public.mos_content)', 'app_private.mw_booked(uuid)', 'app_private.mw_freshness_shown(public.mos_content)',
    'app_private.mw_freshness(public.mos_content)', 'app_private.mw_imports_scheduled()', 'app_private.mw_can_be_told(uuid)',
    'app_private.mw_rule_check(uuid,uuid)', 'app_private.mw_immutable()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
  END LOOP;
  REVOKE ALL ON FUNCTION public.app_marketing_rules_after_import(), public.app_marketing_content_current(uuid) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.app_marketing_rules_after_import(), public.app_marketing_content_current(uuid) TO service_role;
  REVOKE ALL ON FUNCTION public.app_marketing_view(text, jsonb), public.app_marketing_act(text, jsonb) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.app_marketing_view(text, jsonb), public.app_marketing_act(text, jsonb) TO authenticated;
END $grants$;

COMMIT;

-- From lead to keys, part 4 (wave 2's fix, docs/sales/lead-to-keys.md; Nuzul audit R02): collection
-- reminders run only from the database tick app-ops-tick, and the Collections page shows whether
-- the tick and its source data are fresh.
--
-- 1. Opening Collections no longer runs the reminder step. app_collection_reminders_run() now only
--    reports: the screen from before this release still calls it, and it creates nothing. Reminders
--    are created only by app_ops_tick, which runs every minute where its schedule exists. Whether it
--    exists is the owner's decision: this migration adds, changes and removes no schedule.
-- 2. Every run of the reminder step is recorded (app_collection_reminder_runs): when, what it made,
--    and its last failure, which also raises an alert without stopping the tick's other steps.
--    app_collection_reminder_status() reads that, the tick's schedule and last run from pg_cron where
--    it is installed, how many reminders are due and waiting for the step, and when the schedules
--    and payments last changed.
-- 3. One implementation decides which reminders are due (collection_reminders_due): the step makes
--    them, the status counts them.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.app_collection_reminder_runs (
  workspace_id uuid PRIMARY KEY REFERENCES public.app_workspaces(id),
  last_run_at timestamptz NOT NULL,
  last_result jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(last_result) = 'object'),
  runs bigint NOT NULL DEFAULT 0,
  last_created_at timestamptz,
  last_error text CHECK (char_length(last_error) <= 500),
  last_error_at timestamptz);
ALTER TABLE public.app_collection_reminder_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_collection_reminder_runs FROM PUBLIC, anon, authenticated;

-- For each open line, the latest reminder day that has come, when it has not been made yet. A line
-- that starts late gets one reminder, not one per missed day; a moved due date starts again.
CREATE FUNCTION app_private.collection_reminders_due(p_ws uuid, p_now timestamptz)
RETURNS TABLE (line_id uuid, line_reservation uuid, line_client uuid, line_unit uuid, line_owner uuid, line_due date, line_outstanding numeric, line_offset integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE rules jsonb := app_private.collection_rules(p_ws); today date := (p_now AT TIME ZONE app_private.ws_tz(p_ws))::date; offsets integer[];
BEGIN
  SELECT array_agg(x.o) INTO offsets FROM (
    SELECT -(app_private.commerce_num(v)::integer) AS o FROM jsonb_array_elements_text(rules->'reminder_days_before') v
    UNION SELECT app_private.commerce_num(v)::integer FROM jsonb_array_elements_text(rules->'reminder_days_after') v) x;
  IF offsets IS NULL THEN RETURN; END IF;
  RETURN QUERY
  SELECT l.id, l.reservation_id, l.client_id, l.unit_id, l.owner_id, l.due_date, l.outstanding, w.off_
    FROM app_private.instalment_lines(p_ws, today) l,
         LATERAL (SELECT max(o.o) AS off_ FROM unnest(offsets) AS o(o) WHERE l.due_date + o.o <= today) w
   WHERE l.active AND l.status IN ('due', 'partly_paid', 'overdue') AND w.off_ IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.app_instalment_reminders r WHERE r.instalment_id = l.id AND r.due_date = l.due_date AND r.offset_days >= w.off_)
   ORDER BY l.due_date, l.id;
END $$;

-- The tick's step (its name is what app_ops_tick calls). It makes what is due, records the run, and
-- on a failure records it and raises an alert, so the tick's other steps go on.
CREATE OR REPLACE FUNCTION app_private.collection_reminder_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); rules jsonb; l record; typ text := 'instalment_collection_follow_up';
  due timestamptz; task uuid; made integer := 0; failed integer := 0; unit_no text; amt text; result jsonb;
BEGIN
  IF ws IS NULL THEN RETURN jsonb_build_object('enabled', false); END IF;
  BEGIN
    rules := app_private.collection_rules(ws);
    IF NOT (rules->>'reminders_enabled')::boolean THEN
      result := jsonb_build_object('enabled', false, 'created', 0);
    ELSIF NOT EXISTS (SELECT 1 FROM public.app_sales_policy p, jsonb_array_elements(p.catalog->'followup_types') x WHERE p.id AND x->>'type' = typ) THEN
      result := jsonb_build_object('enabled', false, 'reason', 'type_not_in_catalog');
    ELSE
      FOR l IN SELECT * FROM app_private.collection_reminders_due(ws, p_now) LOOP
        BEGIN
          SELECT u.data->>'unit_number' INTO unit_no FROM public.records u WHERE u.id = l.line_unit;
          amt := to_char(l.line_outstanding, 'FM999,999,999,990.00');
          due := app_private.sales_due(ws, '{"delay":{"value":0,"unit":"next_open"}}'::jsonb, p_now, l.line_owner);
          task := app_private.sales_task(l.line_client, typ, due, 'instalment:' || l.line_id::text || ':' || l.line_due::text || ':' || l.line_offset::text,
            jsonb_build_object('reservation_id', l.line_reservation, 'collection_instalment_id', l.line_id, 'collection_due_date', l.line_due,
              'collection_amount', l.line_outstanding, 'next_action_rule', 'collections:reminder:' || l.line_offset::text,
              -- Shown to the person on the task, who may copy it. Nothing sends it.
              'suggested_message_ar', 'السلام عليكم، نذكّركم بالدفعة المستحقة بتاريخ ' || l.line_due::text || ' بمبلغ ' || amt || ' ر.س' || coalesce(' للوحدة ' || unit_no, '') || '.',
              'suggested_message_en', 'Hello, a reminder of the instalment due on ' || l.line_due::text || ' for SAR ' || amt || coalesce(' on unit ' || unit_no, '') || '.'));
          INSERT INTO public.app_instalment_reminders(instalment_id, due_date, offset_days, task_id) VALUES (l.line_id, l.line_due, l.line_offset, task)
          ON CONFLICT DO NOTHING;
          PERFORM app_private.commerce_log('instalment', l.line_id, 'collection_reminder', l.line_reservation,
            jsonb_build_object('offset_days', l.line_offset, 'task_id', task, 'due_date', l.line_due), true);
          made := made + 1;
        EXCEPTION WHEN OTHERS THEN
          failed := failed + 1;
          PERFORM app_private.lz_alert('collection_reminder_failed', 'error', jsonb_build_object('instalment_id', l.line_id, 'error', SQLERRM));
        END;
        EXIT WHEN made >= 500;
      END LOOP;
      result := jsonb_build_object('enabled', true, 'created', made, 'failed', failed);
    END IF;
    INSERT INTO public.app_collection_reminder_runs(workspace_id, last_run_at, last_result, runs, last_created_at)
    VALUES (ws, now(), result, 1, CASE WHEN made > 0 THEN now() END)
    ON CONFLICT (workspace_id) DO UPDATE SET last_run_at = EXCLUDED.last_run_at, last_result = EXCLUDED.last_result,
      runs = public.app_collection_reminder_runs.runs + 1,
      last_created_at = coalesce(EXCLUDED.last_created_at, public.app_collection_reminder_runs.last_created_at);
    RETURN result;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.app_collection_reminder_runs(workspace_id, last_run_at, last_result, runs, last_error, last_error_at)
    VALUES (ws, now(), jsonb_build_object('error', left(SQLERRM, 300)), 1, left(SQLERRM, 500), now())
    ON CONFLICT (workspace_id) DO UPDATE SET last_run_at = EXCLUDED.last_run_at, last_result = EXCLUDED.last_result,
      runs = public.app_collection_reminder_runs.runs + 1, last_error = EXCLUDED.last_error, last_error_at = EXCLUDED.last_error_at;
    PERFORM app_private.lz_alert('collection_reminder_failed', 'error', jsonb_build_object('step', 'tick', 'error', SQLERRM));
    RETURN jsonb_build_object('enabled', true, 'error', left(SQLERRM, 300));
  END;
END $$;

-- What the Collections page shows: is the tick scheduled and running, when did the reminder step
-- last run and what did it do, how many reminders wait for it, and when the data last changed.
CREATE FUNCTION public.app_collection_reminder_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); rules jsonb; runs public.app_collection_reminder_runs; job jsonb; last_job jsonb;
  cron boolean := to_regclass('cron.job') IS NOT NULL; waiting integer := 0; typed boolean;
BEGIN
  IF app_private.sales_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.commerce_require('collections.view');
  rules := app_private.collection_rules(ws);
  SELECT * INTO runs FROM public.app_collection_reminder_runs WHERE workspace_id = ws;
  typed := EXISTS (SELECT 1 FROM public.app_sales_policy p, jsonb_array_elements(p.catalog->'followup_types') x
                    WHERE p.id AND x->>'type' = 'instalment_collection_follow_up');
  IF cron THEN
    BEGIN
      EXECUTE 'SELECT jsonb_build_object(''schedule'', schedule, ''active'', active, ''jobid'', jobid) FROM cron.job WHERE jobname = $1 LIMIT 1'
        INTO job USING 'app-ops-tick';
      IF job IS NOT NULL AND to_regclass('cron.job_run_details') IS NOT NULL THEN
        EXECUTE 'SELECT jsonb_build_object(''started_at'', start_time, ''finished_at'', end_time, ''status'', status, ''message'', left(return_message, 300))
                   FROM cron.job_run_details WHERE jobid = $1 ORDER BY start_time DESC LIMIT 1'
          INTO last_job USING (job->>'jobid')::bigint;
      END IF;
    EXCEPTION WHEN OTHERS THEN job := jsonb_build_object('error', left(SQLERRM, 300));
    END;
  END IF;
  IF (rules->>'reminders_enabled')::boolean AND typed THEN
    SELECT count(*) INTO waiting FROM app_private.collection_reminders_due(ws, now());
  END IF;
  RETURN jsonb_build_object('now', now(), 'reminders_enabled', (rules->>'reminders_enabled')::boolean, 'type_in_catalog', typed,
    'tick', jsonb_build_object('pg_cron_installed', cron,
      'scheduled', job IS NOT NULL AND NOT job ? 'error' AND coalesce((job->>'active')::boolean, false),
      'schedule', job->>'schedule', 'error', job->>'error', 'last_job', last_job),
    'step', jsonb_build_object('last_run_at', runs.last_run_at, 'runs', coalesce(runs.runs, 0), 'last_result', runs.last_result,
      'last_created_at', runs.last_created_at, 'last_error', runs.last_error, 'last_error_at', runs.last_error_at,
      'freshness', CASE WHEN runs.last_run_at IS NULL THEN 'never' WHEN runs.last_run_at > now() - interval '5 minutes' THEN 'fresh' ELSE 'stale' END),
    'waiting', waiting,
    'source', jsonb_build_object(
      'schedules_changed_at', (SELECT max(s.updated_at) FROM public.app_instalment_schedules s WHERE s.workspace_id = ws),
      'payments_changed_at', (SELECT max(greatest(x.recorded_at, coalesce(x.voided_at, x.recorded_at))) FROM public.app_instalment_payments x
        JOIN public.app_instalments i ON i.id = x.instalment_id JOIN public.app_instalment_schedules s ON s.id = i.schedule_id WHERE s.workspace_id = ws)));
END $$;

-- Opening Collections used to run the step. It now reports and changes nothing; only the tick runs it.
CREATE OR REPLACE FUNCTION public.app_collection_reminders_run() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN public.app_collection_reminder_status() || jsonb_build_object('created', 0, 'ran', false);
END $$;

REVOKE ALL ON FUNCTION app_private.collection_reminders_due(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_collection_reminder_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_collection_reminder_status() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- The minute clock: three steps it lost, and an expiry that never makes anybody wait.
--
-- 1. 20261112050100_module_jobs wrote app_ops_tick again from an older body, so three steps stopped on
--    11 November 2026 without an alert, because a step nobody calls cannot fail: handing on first calls at the end of a
--    shift (duty), collection reminders, and the expiry of reservation requests. They are back, with the rule that
--    migration brought: they wait while Sales is off. scripts/test-sales-clock-database.mjs names every step of the
--    clock, so a later rewrite cannot lose one unseen.
-- 2. The clock's first step takes the sales lock ('app-sales-transaction') and keeps it for the whole round. A deal step
--    locks its unit first and takes the sales lock later. An expiry that waits for that unit would leave the two waiting
--    for each other, and the database would end one of them, perhaps the person's. So the expiry does not wait: what
--    somebody is working on is left for the next minute. The same holds for the other two steps and for the hand-over of
--    first calls on a person's own line: a task or client somebody is changing is skipped, quietly, until the next minute,
--    because whoever changes a task directly holds it first and then asks for the sales lock.
-- 3. Reminders start at a fixed moment, the one this migration ran (sales_clock_from): a reminder whose day passed before
--    it makes no task. What piled up while the clock stood still is a list for the manager; the instalment's next
--    reminder comes on its day.
--
-- Writes that one row and nothing else.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The moment, in a row: a date inside a function would make every company's function differ in the fleet comparison.
CREATE TABLE app_private.sales_clock_start (id boolean PRIMARY KEY DEFAULT true CHECK (id), started_at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON app_private.sales_clock_start FROM PUBLIC, anon, authenticated;
INSERT INTO app_private.sales_clock_start DEFAULT VALUES;
CREATE FUNCTION app_private.sales_clock_from() RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, app_private, pg_temp AS $$ SELECT started_at FROM app_private.sales_clock_start $$;
REVOKE ALL ON FUNCTION app_private.sales_clock_from() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION pg_temp.fn_patch(p_sig text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text := pg_get_functiondef(p_sig::regprocedure);
BEGIN
  IF (length(def) - length(replace(def, p_old, ''))) / length(p_old) <> 1 THEN RAISE EXCEPTION '%: text not found once: %', p_sig, left(p_old, 140); END IF;
  EXECUTE replace(def, p_old, p_new);
END $$;
SELECT pg_temp.fn_patch('app_private.collection_reminders_due(uuid,timestamptz)',
  $p$WHERE l.active AND l.status IN ('due', 'partly_paid', 'overdue') AND w.off_ IS NOT NULL$p$,
  $p$WHERE l.active AND l.status IN ('due', 'partly_paid', 'overdue') AND w.off_ IS NOT NULL
     -- The reminder's own day, from the day the clock started again (20261215200000); an earlier one is a manager's decision.
     AND l.due_date + w.off_ >= (app_private.sales_clock_from() AT TIME ZONE app_private.ws_tz(p_ws))::date$p$);

-- As 20261103300000 and 20261213211000, plus: never waits. NOWAIT for the unit and what is due on it; half a second for
-- anything behind them (the project's figures, the client, their tasks), less than the second after which the database
-- looks for two that wait for each other. A step that gives up lets go of all it held.
-- reservation_expire_due reads the rows again once they are locked, so a receipt or a later date that came in meanwhile wins.
CREATE OR REPLACE FUNCTION app_private.reservation_expiry_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp SET lock_timeout = '500ms' AS $$
DECLARE om uuid := (SELECT id FROM public.models WHERE name = 'offer_prices'); rm uuid := (SELECT id FROM public.models WHERE name = 'reservations');
  u uuid; n integer := 0; units integer := 0; busy integer := 0; failed integer := 0;
BEGIN
  FOR u IN SELECT DISTINCT app_private.inventory_id(r.data->'unit_id') FROM public.records r
            WHERE (r.model_id = rm AND r.data->>'reservation_status' = 'draft' AND (r.data->>'expires_at')::timestamptz <= p_now
                   AND app_private.deposit_evidence(r.data) IS NULL)
               OR (r.model_id = om AND r.data->>'offer_status' IN ('sent', 'accepted', 'signed') AND (r.data->>'valid_until')::timestamptz <= p_now)
            ORDER BY 1 LIMIT 200 LOOP
    CONTINUE WHEN u IS NULL;
    BEGIN
      PERFORM 1 FROM public.records x WHERE x.id = u FOR UPDATE NOWAIT;
      PERFORM 1 FROM public.records x WHERE x.model_id IN (om, rm) AND app_private.inventory_id(x.data->'unit_id') = u
        AND (x.data->>'reservation_status' = 'draft' OR x.data->>'offer_status' IN ('sent', 'accepted', 'signed')) ORDER BY x.id FOR UPDATE NOWAIT;
      n := n + app_private.reservation_expire_due(u, p_now, 'tick');
      units := units + 1;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      busy := busy + 1;
    WHEN OTHERS THEN
      failed := failed + 1;
      PERFORM app_private.lz_alert('reservation_expiry_failed', 'error', jsonb_build_object('unit_id', u, 'error', SQLERRM));
    END;
  END LOOP;
  RETURN jsonb_build_object('expired', n, 'units', units, 'busy', busy, 'failed', failed);
END $$;
REVOKE ALL ON FUNCTION app_private.reservation_expiry_tick(timestamptz) FROM PUBLIC, anon, authenticated;

-- A reminder makes a task for the client, so it may meet somebody working on that client or their tasks: half a second, then
-- the next minute, without an alert.
ALTER FUNCTION app_private.collection_reminder_tick(timestamptz) SET lock_timeout = '500ms';
SELECT pg_temp.fn_patch('app_private.collection_reminder_tick(timestamptz)',
  $p$        EXCEPTION WHEN OTHERS THEN
          failed := failed + 1;$p$,
  $p$        EXCEPTION WHEN lock_not_available OR deadlock_detected THEN NULL; -- somebody is working on it: the next minute
        WHEN OTHERS THEN
          failed := failed + 1;$p$);

-- One task handed to the next person, or left alone: somebody is working on it, or it was called or closed meanwhile.
-- The sales lock first, as everybody who changes a task for Sales; the clock already holds it.
CREATE FUNCTION app_private.duty_hand_on(p_task uuid, p_now timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp SET lock_timeout = '500ms' AS $$
DECLARE d jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-transaction', 0));
  SELECT x.data INTO d FROM public.records x WHERE x.id = p_task FOR UPDATE SKIP LOCKED;
  IF d IS NULL OR nullif(d->>'call_started_at', '') IS NOT NULL OR coalesce(d->>'followup_status', 'open') NOT IN ('open', 'in_progress') THEN RETURN NULL; END IF;
  RETURN app_private.duty_assign_task(p_task, 'handover', p_now);
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN RETURN NULL;
END $$;
-- The warning is marked on the task the same way; the notice itself is sent once by its own key, so a skipped mark repeats nothing.
CREATE FUNCTION app_private.duty_mark_warned(p_task uuid, p_user uuid, p_now timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp SET lock_timeout = '500ms' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-transaction', 0));
  UPDATE public.records SET data = data || jsonb_build_object('service_warned_at', p_now, 'service_warned_user', p_user)
   WHERE id = (SELECT x.id FROM public.records x WHERE x.id = p_task FOR UPDATE SKIP LOCKED);
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.duty_hand_on(uuid, timestamptz), app_private.duty_mark_warned(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
SELECT pg_temp.fn_patch('app_private.duty_tick(timestamptz)',
  $p$      rep := app_private.duty_assign_task(t.id, 'handover', p_now);
      handed := handed + 1;$p$,
  $p$      rep := app_private.duty_hand_on(t.id, p_now);
      IF rep IS NOT NULL THEN handed := handed + 1; END IF;$p$);
SELECT pg_temp.fn_patch('app_private.duty_tick(timestamptz)',
  $p$      UPDATE public.records SET data = data || jsonb_build_object('service_warned_at', p_now, 'service_warned_user', rep) WHERE id = t.id;$p$,
  $p$      PERFORM app_private.duty_mark_warned(t.id, rep, p_now);$p$);
SELECT pg_temp.fn_patch('app_private.line_calls_handed_on(timestamptz)',
  $p$taker := app_private.duty_assign_task(t.id, 'handover', p_now);$p$, $p$taker := app_private.duty_hand_on(t.id, p_now);$p$);

-- After the last step; the rest of the clock is kept as it is.
DO $clock$
DECLARE d text := pg_get_functiondef('public.app_ops_tick(timestamptz)'::regprocedure); s record;
  last_step constant text := '  RETURN result;' || chr(10) || 'END ';
BEGIN
  IF (length(d) - length(replace(d, last_step, ''))) / length(last_step) <> 1 THEN RAISE EXCEPTION 'app_ops_tick: its end was not found once'; END IF;
  FOR s IN SELECT * FROM (VALUES (1, 'duty', 'duty_tick'), (2, 'collections', 'collection_reminder_tick'), (3, 'reservations', 'reservation_expiry_tick')) v(n, step, fn) ORDER BY n LOOP
    CONTINUE WHEN position(s.fn IN d) > 0;
    d := replace(d, last_step, format($step$  BEGIN
    result := result || CASE WHEN app_private.module_on('sales') THEN
      jsonb_build_object('%1$s', app_private.%2$s(p_now)) ELSE jsonb_build_object('%1$s_skipped', 'module_off') END;
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('%1$s_error', SQLERRM);
    PERFORM app_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', '%1$s', 'error', SQLERRM));
  END;
$step$, s.step, s.fn) || last_step);
  END LOOP;
  EXECUTE d;
END $clock$;
COMMIT;

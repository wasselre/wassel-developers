-- A reason when a client is retired, and the day they come back (owner, 13 Dec 2026; Sales review, point 6;
-- docs/client-retire.md).
--
-- 1. Whoever retires a client says why, in their own words (retired_note), and may name the day the client returns
--    (retired_return_on, a day after today in the workspace's time). Who did it is kept (retired_by). The database checks
--    both when they are given. It does not demand them: a browser still open on the version before this one sends neither and
--    still retires, and the system's own retiring (caller_...) asks nobody.
-- 2. While the client is retired, only coming back changes these three. Coming back, whichever way (they write, they call,
--    by hand, by the date), takes them off the client. The change history keeps them, and app_client_retirements reads them.
-- 3. The minute clock brings a client back on their day from 9:00 (or later, if it stood still): active again, with one follow-up for
--    their owner, or for a manager when the owner cannot take it; none if one is open already. Nothing is sent to the
--    client. A client somebody is working on is left for the next minute.
--
-- What retiring itself does stays as it is (20261213120000). A client retired before this has no return date, so nothing
-- happens to them. Writes no record.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The clients who return by a date: few, and looked for every minute.
CREATE INDEX IF NOT EXISTS app_records_client_return ON public.records ((data->>'retired_return_on')) WHERE data->>'retired_return_on' IS NOT NULL;

-- ---------------------------------------------------------------- the client's own record
CREATE FUNCTION app_private.client_retire_fields() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE was boolean := coalesce(OLD.data->>'is_retired', '') = 'true'; becomes boolean := coalesce(NEW.data->>'is_retired', '') = 'true';
  mine constant text[] := ARRAY['retired_note', 'retired_return_on', 'retired_by']; note text; back text; before_ jsonb; actor uuid;
BEGIN
  IF jsonb_typeof(NEW.data) IS DISTINCT FROM 'object' OR NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'clients') THEN RETURN NEW; END IF;
  IF NOT becomes THEN NEW.data := NEW.data - mine; RETURN NEW; END IF;
  IF was THEN
    NEW.data := (NEW.data - mine) || coalesce((SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(OLD.data) e WHERE e.key = ANY (mine)), '{}'::jsonb);
    RETURN NEW;
  END IF;
  -- "Undo" after bringing a client back puts that same retirement back, as it was.
  SELECT h.before INTO before_ FROM public.app_record_history h
   WHERE h.record_id = NEW.id AND h.op = 'update' AND h.before->>'is_retired' = 'true' AND nullif(h.before->>'retired_at', '') = NEW.data->>'retired_at'
   ORDER BY h.at DESC, h.id DESC LIMIT 1;
  IF before_ IS NOT NULL THEN
    NEW.data := (NEW.data - mine) || coalesce((SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(before_) e WHERE e.key = ANY (mine)), '{}'::jsonb);
    RETURN NEW;
  END IF;
  note := btrim(coalesce(NEW.data->>'retired_note', '')); back := coalesce(NEW.data->>'retired_return_on', '');
  IF (NEW.data ? 'retired_note' OR back <> '') AND note = '' THEN RAISE EXCEPTION 'Say why this client is retired' USING ERRCODE = '22023'; END IF;
  IF length(note) > 500 THEN RAISE EXCEPTION 'The reason is too long' USING ERRCODE = '22023'; END IF;
  IF back <> '' THEN
    IF back !~ '^\d{4}-\d{2}-\d{2}$' OR public.try_timestamptz(back) IS NULL THEN RAISE EXCEPTION 'Choose a valid day for the return' USING ERRCODE = '22023'; END IF;
    IF back::date <= (now() AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))::date THEN
      RAISE EXCEPTION 'The return day must be after today' USING ERRCODE = '22023'; END IF;
  END IF;
  actor := coalesce(app_private.app_user_id(), app_private.lz_uuid(NEW.data->>'retired_by'));
  NEW.data := (NEW.data - mine) || jsonb_strip_nulls(jsonb_build_object('retired_note', nullif(note, ''), 'retired_return_on', nullif(back, ''), 'retired_by', actor));
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.client_retire_fields() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER ab_app_client_retire_fields BEFORE UPDATE ON public.records FOR EACH ROW
  WHEN (NEW.data->>'is_retired' = 'true' OR OLD.data->>'is_retired' = 'true' OR NEW.data ? 'retired_note' OR NEW.data ? 'retired_return_on')
  EXECUTE FUNCTION app_private.client_retire_fields();

-- ---------------------------------------------------------------- the day comes
-- One client. False: somebody is working on them, or they came back meanwhile.
CREATE FUNCTION app_private.client_return(p_client uuid, p_now timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp SET lock_timeout = '500ms' AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); c jsonb; who uuid; rule text := 'client_return:owner'; due timestamptz; visited boolean; last_ uuid;
BEGIN
  -- The sales lock first, as everybody who changes a client for Sales; the clock already holds it.
  PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-transaction', 0));
  SELECT r.data INTO c FROM public.records r WHERE r.id = p_client FOR UPDATE SKIP LOCKED;
  IF c IS NULL OR c->>'is_retired' IS DISTINCT FROM 'true' OR nullif(c->>'retired_return_on', '') IS NULL
     OR (c->>'retired_return_on')::date > (p_now AT TIME ZONE app_private.ws_tz(ws))::date THEN RETURN false; END IF;

  UPDATE public.records SET data = data || jsonb_build_object('is_retired', false, 'retired_at', NULL, 'retired_reason', NULL,
    'reactivated_at', p_now, 'reactivation_source', 'return_date') WHERE id = p_client;

  -- Retiring cancelled every open follow-up, so one that is open now came since: the client called, and somebody is on it.
  IF EXISTS (SELECT 1 FROM public.records f JOIN public.models m ON m.id = f.model_id AND m.name = 'followups'
              WHERE app_private.sales_id(f.data->'client_id') = p_client::text AND coalesce(nullif(f.data->>'followup_status', ''), 'open') IN ('open', 'in_progress', 'scheduled')
                AND app_private.sales_id(f.data->'followup_type') IS DISTINCT FROM 'quality_review') THEN RETURN true; END IF;

  who := app_private.lz_uuid(app_private.sales_id(c->'client_owner'));
  IF who IS NOT NULL AND NOT app_private.sales_can_take(who) THEN who := app_private.sales_role_pick(ws, 'manager', p_now); rule := 'client_return:manager'; END IF;
  -- The call they were last waiting for: after a visit, or to book one.
  visited := app_private.sales_stage_order(c->>'client_stage') >= app_private.sales_stage_order('زيارة') OR coalesce(c->'sales_milestones', '{}'::jsonb) ? 'زيارة';
  -- They return at 9:00; the call is for when that person works.
  due := coalesce(app_private.sales_next_open(ws, who, NULL, p_now), p_now);
  SELECT f.id INTO last_ FROM public.records f JOIN public.models m ON m.id = f.model_id AND m.name = 'followups'
   WHERE app_private.sales_id(f.data->'client_id') = p_client::text ORDER BY f.created_at DESC, f.id LIMIT 1;
  PERFORM set_config('alk.sales_assign_to', coalesce(who::text, ''), true), set_config('alk.sales_assign_rule', rule, true);
  PERFORM app_private.sales_task_distinct(p_client, CASE WHEN visited THEN 'follow_up_call_after_visit' ELSE 'appointment_booking_call' END, due,
    'client_return:' || p_client || ':' || (c->>'retired_at') || ':' || (c->>'retired_return_on'),
    jsonb_strip_nulls(jsonb_build_object('due_explicit', true, 'next_action_rule', 'client_return', 'previous_followup_id', last_,
      'client_return_note', c->'retired_note', 'client_return_by', c->'retired_by', 'client_return_retired_at', c->'retired_at',
      -- The notice "new client, call within 5 minutes" is for a first call, not for this one.
      'escalation_reason', CASE WHEN last_ IS NULL THEN 'client_return' END)));
  PERFORM set_config('alk.sales_assign_to', '', true), set_config('alk.sales_assign_rule', '', true);
  RETURN true;
END $$;

CREATE FUNCTION app_private.client_return_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp SET lock_timeout = '500ms' AS $$
DECLARE cm uuid := (SELECT id FROM public.models WHERE name = 'clients'); today text := (p_now AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))::date::text;
  c uuid; n integer := 0; busy integer := 0; failed integer := 0; started constant timestamptz := clock_timestamp();
BEGIN
  -- From 9:00 in the workspace's time. The reminder of a visit on this same day waited while they were retired and goes out
  -- with the next round once they are active: at 9:00, not just after midnight.
  IF (p_now AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))::time < '09:00' THEN RETURN jsonb_build_object('returned', 0, 'busy', 0, 'failed', 0); END IF;
  -- The clock keeps the sales lock for its whole round, and every save in Sales waits for it. So this step stops after a
  -- third of a second, and the rest come in the next minutes: many may return on the same day.
  FOR c IN SELECT r.id FROM public.records r WHERE r.data->>'retired_return_on' IS NOT NULL AND r.data->>'retired_return_on' <= today AND r.model_id = cm AND r.data->>'is_retired' = 'true'
            -- Those that failed before are tried again last, so they never use up the time of the others.
            ORDER BY r.id::text IN (SELECT a.detail->>'client_id' FROM public.system_alerts a WHERE a.kind = 'client_return_failed' AND a.resolved_at IS NULL),
              r.data->>'retired_return_on', r.id LIMIT 200 LOOP
    BEGIN
      IF app_private.client_return(c, p_now) THEN n := n + 1; ELSE busy := busy + 1; END IF;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      busy := busy + 1; -- somebody is working on it: the next minute
    WHEN OTHERS THEN
      failed := failed + 1;
      -- Once for each client, not every minute.
      IF NOT EXISTS (SELECT 1 FROM public.system_alerts a WHERE a.kind = 'client_return_failed' AND a.resolved_at IS NULL AND a.detail->>'client_id' = c::text) THEN
        PERFORM app_private.lz_alert('client_return_failed', 'error', jsonb_build_object('client_id', c, 'error', SQLERRM));
      END IF;
    END;
    EXIT WHEN clock_timestamp() - started > interval '300 milliseconds';
  END LOOP;
  RETURN jsonb_build_object('returned', n, 'busy', busy, 'failed', failed);
END $$;
REVOKE ALL ON FUNCTION app_private.client_return(uuid, timestamptz), app_private.client_return_tick(timestamptz) FROM PUBLIC, anon, authenticated;

-- After the clock's last step; the rest of the clock is kept as it is.
CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text := pg_get_functiondef(p_sig::regprocedure);
BEGIN
  IF (length(def) - length(replace(def, p_old, ''))) / length(p_old) <> 1 THEN RAISE EXCEPTION '%: text not found once: %', p_sig, left(p_old, 140); END IF;
  EXECUTE replace(def, p_old, p_new);
END $$;
SELECT pg_temp.fn_patch('public.app_ops_tick(timestamptz)', '  RETURN result;' || chr(10) || 'END ', $p$  BEGIN
    result := result || CASE WHEN app_private.module_on('sales') THEN
      jsonb_build_object('client_returns', app_private.client_return_tick(p_now)) ELSE jsonb_build_object('client_returns_skipped', 'module_off') END;
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('client_returns_error', SQLERRM);
    PERFORM app_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'client_returns', 'error', SQLERRM));
  END;
  RETURN result;
END $p$);

-- ---------------------------------------------------------------- the history
-- A change keeps only the fields that changed, so the value of one that stayed the same comes from the change before it.
CREATE FUNCTION app_private.client_history_value(p_client uuid, p_field text, p_id bigint) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT h.after->>p_field FROM public.app_record_history h WHERE h.record_id = p_client AND h.id <= p_id AND p_field = ANY (h.changed) ORDER BY h.id DESC LIMIT 1 $$;
REVOKE ALL ON FUNCTION app_private.client_history_value(uuid, text, bigint) FROM PUBLIC, anon, authenticated;
-- Every time this client was retired, newest first: why, by whom, the day agreed, and when and how they came back.
CREATE FUNCTION public.app_client_retirements(p_client uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.can_see_client(p_client) THEN RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', h.id, 'at', h.at, 'reason', app_private.client_history_value(p_client, 'retired_reason', h.id), 'note', h.after->>'retired_note',
      'return_on', h.after->>'retired_return_on', 'by', coalesce(h.after->>'retired_by', h.actor_user_id::text), 'back_at', b.at, 'back_by', b.actor_user_id,
      'back_source', CASE WHEN b.id IS NOT NULL AND 'reactivated_at' = ANY (b.changed) THEN app_private.client_history_value(p_client, 'reactivation_source', b.id) END) ORDER BY h.at DESC, h.id DESC)
    FROM public.app_record_history h
    LEFT JOIN LATERAL (SELECT x.* FROM public.app_record_history x WHERE x.record_id = h.record_id AND 'is_retired' = ANY (x.changed) AND x.id > h.id
                        ORDER BY x.id LIMIT 1) b ON true
   WHERE h.record_id = p_client AND h.op = 'update' AND 'is_retired' = ANY (h.changed) AND h.after->>'is_retired' = 'true'), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.app_client_retirements(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_client_retirements(uuid) TO authenticated;
COMMIT;

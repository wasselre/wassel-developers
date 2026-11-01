-- The manager board's alarms: the Command Center's rules, on this product's stages, tasks and
-- reservation model. docs/sales/manager-board.md lists every rule.
--
-- An alarm is never closed by a click. The rule that opened it checks it again at every sweep, and
-- when the problem is gone the alarm closes itself with what fixed it. Exceptions and disputes are
-- hidden until a company switches them on (app_sales_board_state.answers_enabled).
--
-- board_alarm_conditions is the one place rules are defined; thresholds come from
-- app_sales_alarm_rules. Escalation counts covered time from when the alarm opened, so a backlog
-- the sweep has only just found still gets its full time. The supervisor hears through lz_notify,
-- so log_only stays log_only.
--
-- The sweep runs from pg_cron every five minutes (app-sales-board-sweep), as the capture drain
-- does: nothing here depends on the Vercel crons or on app_ops_tick being scheduled.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- Escalations are logged in log_only mode, like every other escalation.
CREATE OR REPLACE FUNCTION app_private.lz_escalation_kinds() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT ARRAY['level_zero_backup_warning','level_zero_due_soon','level_zero_late','level_zero_digest','level_zero_overdue','level_zero_overdue_escalation','sales_board_escalation'] $$;

CREATE FUNCTION app_private.board_rule_minutes(p_threshold integer, p_unit text) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT p_threshold * CASE p_unit WHEN 'days' THEN 1440 WHEN 'hours' THEN 60 ELSE 1 END $$;

-- ---------------------------------------------------------------- the rules
CREATE FUNCTION app_private.board_alarm_conditions(p_ws uuid, p_now timestamptz)
RETURNS TABLE (rule text, dedup_key text, client_id uuid, subject_type text, subject_id text, owner_user_id uuid,
  is_deal boolean, occurred_at timestamptz, detail jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE
  tz text := app_private.ws_tz(p_ws);
  today text := (p_now AT TIME ZONE app_private.ws_tz(p_ws))::date::text;
  fm uuid := (SELECT id FROM public.models WHERE name = 'followups');
  cm uuid := (SELECT id FROM public.models WHERE name = 'clients');
  am uuid := (SELECT id FROM public.models WHERE name = 'appointments');
  rm uuid := (SELECT id FROM public.models WHERE name = 'reservations');
BEGIN
  RETURN QUERY
  WITH rules AS MATERIALIZED (
    SELECT r.rule AS k, r.threshold AS n, make_interval(mins => app_private.board_rule_minutes(r.threshold, r.unit)) AS after
      FROM public.app_sales_alarm_rules r WHERE r.workspace_id = p_ws AND r.enabled),
  tasks AS MATERIALIZED (
    SELECT t.id, t.data, app_private.as_uuid(app_private.sales_id(t.data->'client_id')) AS client_id,
      app_private.sales_id(t.data->'followup_type') AS type,
      app_private.as_uuid(app_private.sales_id(t.data->'sales_rep')) AS rep,
      app_private.ts_or(t.data->>'scheduled_datetime', NULL) AS due,
      coalesce(app_private.ts_or(t.data->>'service_due_at', NULL), app_private.ts_or(t.data->>'scheduled_datetime', NULL)) AS service_due
    FROM public.records t
    WHERE t.model_id = fm AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress')
      AND coalesce(t.data->>'whatsapp_state', '') <> 'message_sent_waiting_response'),
  first_calls AS (
    SELECT x.id FROM tasks x
    WHERE x.type = 'appointment_booking_call' AND x.data->>'sales_event_key' = 'initial:' || x.client_id::text
      AND nullif(x.data->>'missed_call_id', '') IS NULL AND NOT coalesce((x.data->>'initial_contact_satisfied')::boolean, false)),
  deals AS MATERIALIZED (
    SELECT r.id, r.created_at, r.updated_at, r.data,
      app_private.inventory_id(r.data->'client_id') AS client_id,
      app_private.inventory_id(r.data->'sales_rep') AS rep,
      r.data->>'reservation_status' AS st,
      app_private.ts_or(r.data->>'expires_at', NULL) AS expires,
      app_private.ts_or(r.data->>'payment_evidence_at', NULL) AS receipt,
      f.id AS fin_id, f.data->>'financing_status' AS fin_status,
      coalesce(app_private.ts_or(f.data->>'last_step_at', NULL), f.updated_at, app_private.ts_or(r.data->>'confirmed_at', NULL)) AS fin_at,
      tr.data->>'transfer_status' AS transfer_status, tr.data->>'transfer_date' AS transfer_date,
      greatest(r.created_at, (SELECT max(e.created_at) FROM public.app_inventory_events e WHERE e.transaction_id = r.id)) AS moved_at
    FROM public.records r
    LEFT JOIN LATERAL app_private.deal_record('financing', r.id) f ON true
    LEFT JOIN LATERAL app_private.deal_record('ownership_transfer', r.id) tr ON true
    WHERE r.model_id = rm AND (r.data->>'reservation_status' IN ('draft', 'confirmed', 'sold') OR r.data->>'refund_status' IN ('requested', 'approved'))),
  open_deals AS (
    SELECT DISTINCT d.client_id FROM deals d
     WHERE d.client_id IS NOT NULL AND (d.st IN ('draft', 'confirmed') OR (d.st = 'sold' AND nullif(d.data->>'handover_completed_at', '') IS NULL))),
  raw AS (
    -- A customer's message past its deadline, on any sales line.
    SELECT 'customer_waiting'::text AS rule, 'customer_waiting:' || o.id AS dedup_key, o.client_id, 'obligation'::text AS subject_type, o.id::text AS subject_id,
      coalesce(o.assigned_user_id, app_private.lz_uuid(app_private.sales_id(c.data->'client_owner'))) AS owner_user_id, o.due_at AS occurred_at,
      jsonb_build_object('due_at', o.due_at, 'first_arrival_at', o.first_arrival_at, 'phone', o.customer_phone) || coalesce(app_private.chat_target(o.id), '{}'::jsonb) AS detail
    FROM public.app_response_obligations o
    JOIN rules r ON r.k = 'customer_waiting'
    LEFT JOIN public.records c ON c.id = o.client_id
    WHERE o.workspace_id = p_ws AND o.status IN ('open', 'late_open') AND o.due_at IS NOT NULL AND o.due_at + r.after <= p_now
    UNION ALL
    SELECT 'missed_call', 'missed_call:' || t.id, t.client_id, 'task', t.id::text, t.rep, t.service_due,
      jsonb_build_object('due_at', t.service_due, 'task_type', t.type)
    FROM tasks t JOIN rules r ON r.k = 'missed_call'
    WHERE t.type = 'missed_call_callback' AND t.service_due + r.after <= p_now AND nullif(t.data->>'call_started_at', '') IS NULL
    UNION ALL
    SELECT 'new_lead_waiting', 'new_lead_waiting:' || t.id, t.client_id, 'task', t.id::text, t.rep, t.service_due,
      jsonb_build_object('due_at', t.service_due, 'task_type', t.type)
    FROM tasks t JOIN rules r ON r.k = 'new_lead_waiting' JOIN first_calls f ON f.id = t.id
    WHERE t.service_due + r.after <= p_now AND nullif(t.data->>'call_started_at', '') IS NULL
    UNION ALL
    -- Everything else that is late. Quality reviews are about the employee, not the client.
    SELECT 'task_overdue', 'task_overdue:' || t.id, t.client_id, 'task', t.id::text, t.rep, t.due,
      jsonb_build_object('due_at', t.due, 'task_type', t.type)
    FROM tasks t JOIN rules r ON r.k = 'task_overdue'
    WHERE t.due + r.after <= p_now AND t.type NOT IN ('missed_call_callback', 'quality_review') AND t.id NOT IN (SELECT id FROM first_calls)
    UNION ALL
    -- A person moved the same open task later again and again.
    SELECT 'task_postponed', 'task_postponed:' || t.id, t.client_id, 'task', t.id::text, t.rep, m.last_at,
      jsonb_build_object('times', m.n, 'due_at', t.due, 'task_type', t.type)
    FROM tasks t JOIN rules r ON r.k = 'task_postponed'
    JOIN LATERAL (SELECT count(*)::int AS n, max(h.at) AS last_at FROM public.app_record_history h
       WHERE h.record_id = t.id AND h.op = 'update' AND 'scheduled_datetime' = ANY (h.changed) AND h.actor_user_id IS NOT NULL
         AND app_private.ts_or(h.after->>'scheduled_datetime', NULL) > app_private.ts_or(h.before->>'scheduled_datetime', NULL)) m ON m.n >= r.n
    WHERE r.n > 0
    UNION ALL
    -- A visit time passed with no visit and no no-show recorded.
    SELECT 'visit_result_missing', 'visit_result_missing:' || a.id, app_private.as_uuid(app_private.sales_id(a.data->'client_id')), 'appointment', a.id::text,
      coalesce(app_private.as_uuid(app_private.sales_id(a.data->'sales_rep')), app_private.lz_uuid(app_private.sales_id(c.data->'client_owner'))),
      app_private.ts_or(a.data->>'appointment_date', NULL), jsonb_build_object('at', a.data->>'appointment_date')
    FROM public.records a JOIN rules r ON r.k = 'visit_result_missing'
    LEFT JOIN public.records c ON c.id = app_private.as_uuid(app_private.sales_id(a.data->'client_id'))
    WHERE a.model_id = am AND coalesce(a.data->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled')
      AND app_private.ts_or(a.data->>'appointment_date', NULL) + r.after <= p_now
    UNION ALL
    -- The invariant: an active client with no open task and no coming appointment.
    SELECT 'no_next_step', 'no_next_step:' || s.client_id, s.client_id, 'client', s.client_id::text, s.owner_id, s.quiet_since,
      jsonb_build_object('quiet_since', s.quiet_since, 'last_appointment_status', s.last_appointment_status)
    FROM (SELECT * FROM rules WHERE k = 'no_next_step') r, LATERAL app_private.sales_stranded(p_now, r.after) s
    UNION ALL
    -- The reservation model: holds, receipts, the bank, the transfer, the keys, refunds.
    SELECT 'reservation_hold_ending', 'reservation_hold_ending:' || d.id || ':' || coalesce(extract(epoch FROM d.expires)::bigint::text, ''), d.client_id, 'reservation', d.id::text, d.rep, d.expires,
      jsonb_build_object('expires_at', d.expires, 'ended', d.expires <= p_now, 'number', d.data->>'reservation_number')
    FROM deals d JOIN rules r ON r.k = 'reservation_hold_ending'
    WHERE d.expires - r.after <= p_now AND (d.st = 'confirmed' OR (d.st = 'draft' AND d.receipt IS NULL))
    UNION ALL
    SELECT 'reservation_unconfirmed', 'reservation_unconfirmed:' || d.id, d.client_id, 'reservation', d.id::text, d.rep, d.receipt,
      jsonb_build_object('receipt_at', d.receipt, 'number', d.data->>'reservation_number')
    FROM deals d JOIN rules r ON r.k = 'reservation_unconfirmed' WHERE d.st = 'draft' AND d.receipt + r.after <= p_now
    UNION ALL
    SELECT 'financing_decision', 'financing_decision:' || d.fin_id, d.client_id, 'reservation', d.id::text, d.rep, d.fin_at,
      jsonb_build_object('financing_status', d.fin_status, 'number', d.data->>'reservation_number')
    FROM deals d JOIN rules r ON r.k = 'financing_decision'
    WHERE d.st = 'confirmed' AND d.data->>'payment_method' = 'financing' AND d.fin_status IN ('rejected', 'valuation_below_price') AND d.fin_at + r.after <= p_now
    UNION ALL
    SELECT 'financing_stalled', 'financing_stalled:' || d.id, d.client_id, 'reservation', d.id::text, d.rep, d.fin_at,
      jsonb_build_object('last_step_at', d.fin_at, 'financing_status', d.fin_status, 'number', d.data->>'reservation_number')
    FROM deals d JOIN rules r ON r.k = 'financing_stalled'
    WHERE d.st = 'confirmed' AND d.data->>'payment_method' = 'financing' AND coalesce(d.fin_status, '') NOT IN ('completed', 'rejected', 'valuation_below_price') AND d.fin_at + r.after <= p_now
    UNION ALL
    SELECT 'transfer_overdue', 'transfer_overdue:' || d.id, d.client_id, 'reservation', d.id::text, d.rep, app_private.ts_or(d.transfer_date, NULL),
      jsonb_build_object('transfer_date', d.transfer_date, 'number', d.data->>'reservation_number')
    FROM deals d JOIN rules r ON r.k = 'transfer_overdue'
    WHERE d.st = 'confirmed' AND d.transfer_status = 'scheduled' AND nullif(d.transfer_date, '') IS NOT NULL AND d.transfer_date < today
    UNION ALL
    SELECT 'handover_overdue', 'handover_overdue:' || d.id, d.client_id, 'reservation', d.id::text, d.rep, app_private.ts_or(d.data->>'handover_planned_date', NULL),
      jsonb_build_object('planned_date', d.data->>'handover_planned_date', 'number', d.data->>'reservation_number')
    FROM deals d JOIN rules r ON r.k = 'handover_overdue'
    WHERE d.st = 'sold' AND nullif(d.data->>'handover_completed_at', '') IS NULL AND nullif(d.data->>'handover_planned_date', '') IS NOT NULL AND d.data->>'handover_planned_date' < today
    UNION ALL
    SELECT 'handover_unplanned', 'handover_unplanned:' || d.id, d.client_id, 'reservation', d.id::text, d.rep, app_private.ts_or(d.data->>'sold_at', NULL),
      jsonb_build_object('sold_at', d.data->>'sold_at', 'number', d.data->>'reservation_number')
    FROM deals d JOIN rules r ON r.k = 'handover_unplanned'
    WHERE d.st = 'sold' AND nullif(d.data->>'handover_completed_at', '') IS NULL AND nullif(d.data->>'handover_planned_date', '') IS NULL
      AND app_private.ts_or(d.data->>'sold_at', NULL) + r.after <= p_now
    UNION ALL
    SELECT 'refund_pending', 'refund_pending:' || d.id, d.client_id, 'reservation', d.id::text, d.rep, d.updated_at,
      jsonb_build_object('refund_status', d.data->>'refund_status', 'refund_amount', d.data->'refund_amount', 'number', d.data->>'reservation_number')
    FROM deals d JOIN rules r ON r.k = 'refund_pending'
    WHERE d.data->>'refund_status' IN ('requested', 'approved') AND d.updated_at + r.after <= p_now
    UNION ALL
    SELECT 'deal_stalled', 'deal_stalled:' || d.id, d.client_id, 'reservation', d.id::text, d.rep, d.moved_at,
      jsonb_build_object('moved_at', d.moved_at, 'number', d.data->>'reservation_number')
    FROM deals d JOIN rules r ON r.k = 'deal_stalled'
    WHERE d.st IN ('draft', 'confirmed') AND d.moved_at + r.after <= p_now
    UNION ALL
    -- Someone wrote or called and the app could not tell which client it is.
    SELECT 'contact_unlinked', 'contact_unlinked:' || coalesce(x.customer_phone, x.id::text), NULL::uuid, 'contact', x.id::text, NULL::uuid, x.arrived_at,
      jsonb_build_object('phone', x.customer_phone, 'channel', x.channel, 'exception', x.exception)
    FROM (SELECT DISTINCT ON (y.customer_phone) y.* FROM public.app_contacts y JOIN rules r ON r.k = 'contact_unlinked'
           WHERE y.workspace_id = p_ws AND y.direction = 'inbound' AND y.exception IS NOT NULL AND y.client_id IS NULL AND y.arrived_at > p_now - r.after
           ORDER BY y.customer_phone, y.arrived_at DESC) x)
  SELECT w.rule, w.dedup_key, w.client_id, w.subject_type, w.subject_id, w.owner_user_id,
    w.client_id IS NOT NULL AND w.client_id IN (SELECT d.client_id FROM open_deals d),
    w.occurred_at, w.detail
  FROM raw w
  WHERE w.client_id IS NULL OR NOT app_private.dashboard_ignored(w.client_id);
END $$;

-- What fixed a closed alarm, for the history.
CREATE FUNCTION app_private.board_alarm_fix(p_subject_type text, p_subject_id text, p_client uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'task', (SELECT jsonb_build_object('status', coalesce(t.data->>'followup_status', 'open'), 'result', t.data->>'call_result', 'due_at', t.data->>'scheduled_datetime')
               FROM public.records t WHERE p_subject_type = 'task' AND t.id = app_private.as_uuid(p_subject_id)),
    'appointment_status', (SELECT a.data->>'appointment_status' FROM public.records a WHERE p_subject_type = 'appointment' AND a.id = app_private.as_uuid(p_subject_id)),
    'reservation_status', (SELECT r.data->>'reservation_status' FROM public.records r WHERE p_subject_type = 'reservation' AND r.id = app_private.as_uuid(p_subject_id)),
    'obligation_status', (SELECT o.status FROM public.app_response_obligations o WHERE p_subject_type = 'obligation' AND o.id = app_private.as_uuid(p_subject_id)),
    'client_stage', (SELECT c.data->>'client_stage' FROM public.records c WHERE c.id = p_client))) $$;

-- ---------------------------------------------------------------- the sweep
-- One sweep at a time. The open-alarm key is unique, so a repeat never duplicates.
CREATE FUNCTION app_private.board_sweep(p_now timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE
  ws uuid := app_private.workspace_of_kind('sales'); st public.app_sales_board_state;
  v_conditions int := 0; v_opened int := 0; v_refreshed int := 0; v_reopened int := 0; v_closed int := 0; v_escalated int := 0; v_notified int := 0;
  sup record; v_result jsonb; started timestamptz := clock_timestamp();
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('app-sales-board-sweep', 0)) THEN
    RETURN jsonb_build_object('skipped', 'another sweep is running');
  END IF;
  SELECT * INTO st FROM public.app_sales_board_state WHERE workspace_id = ws;
  IF st.workspace_id IS NULL THEN RETURN jsonb_build_object('skipped', 'no sales workspace'); END IF;

  CREATE TEMP TABLE board_found ON COMMIT DROP AS
    SELECT c.*, CASE WHEN c.is_deal AND c.rule IN ('task_overdue', 'task_postponed', 'visit_result_missing', 'no_next_step') THEN 'now' ELSE r.urgency END AS urgency
    FROM app_private.board_alarm_conditions(ws, p_now) c
    JOIN public.app_sales_alarm_rules r ON r.workspace_id = ws AND r.rule = c.rule
    WHERE NOT EXISTS (SELECT 1 FROM public.app_sales_alarm_exclusions x
                       WHERE x.workspace_id = ws AND x.dedup_key = c.dedup_key AND x.until > p_now);
  SELECT count(*)::int INTO v_conditions FROM board_found;

  -- 1. Open what is new; refresh what is still there.
  WITH up AS (
    INSERT INTO public.app_sales_alarms AS a (workspace_id, rule, dedup_key, client_id, subject_type, subject_id, owner_user_id, urgency, is_deal, occurred_at, detail, opened_at, last_seen_at)
    SELECT ws, f.rule, f.dedup_key, f.client_id, f.subject_type, f.subject_id, f.owner_user_id, f.urgency, f.is_deal, f.occurred_at, f.detail, p_now, p_now FROM board_found f
    ON CONFLICT (workspace_id, dedup_key) WHERE status <> 'closed'
    DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at, seen_count = a.seen_count + 1, urgency = EXCLUDED.urgency, is_deal = EXCLUDED.is_deal,
      detail = EXCLUDED.detail, occurred_at = EXCLUDED.occurred_at, owner_user_id = coalesce(EXCLUDED.owner_user_id, a.owner_user_id)
    RETURNING (xmax = 0) AS inserted)
  SELECT count(*) FILTER (WHERE inserted)::int, count(*) FILTER (WHERE NOT inserted)::int INTO v_opened, v_refreshed FROM up;

  -- 2. An exception that ran out while the problem is still there opens again.
  UPDATE public.app_sales_alarms a SET status = 'open', reopened_at = p_now
   WHERE a.workspace_id = ws AND a.status = 'snoozed' AND a.exception_until <= p_now
     AND EXISTS (SELECT 1 FROM board_found f WHERE f.dedup_key = a.dedup_key);
  GET DIAGNOSTICS v_reopened = ROW_COUNT;

  -- 3. The rule no longer sees it: closed, with what fixed it. A rule switched off fixed nothing.
  UPDATE public.app_sales_alarms a
     SET status = 'closed', closed_at = p_now,
         closed_kind = CASE WHEN EXISTS (SELECT 1 FROM public.app_sales_alarm_rules r WHERE r.workspace_id = ws AND r.rule = a.rule AND r.enabled) THEN 'cleared' ELSE 'rule_off' END,
         fix = app_private.board_alarm_fix(a.subject_type, a.subject_id, a.client_id)
   WHERE a.workspace_id = ws AND a.status IN ('open', 'snoozed', 'disputed')
     AND NOT EXISTS (SELECT 1 FROM board_found f WHERE f.dedup_key = a.dedup_key);
  GET DIAGNOSTICS v_closed = ROW_COUNT;

  -- 4. Escalate once. The clock starts when the alarm reached the person, in covered time.
  WITH cand AS (
    SELECT a.id, coalesce(
      -- Covered time is never shorter than plain time, so the plain test spares most of the work.
      CASE WHEN r.escalate_after_minutes IS NOT NULL AND a.opened_at + make_interval(mins => r.escalate_after_minutes) <= p_now THEN
        CASE WHEN coalesce(app_private.ws_add_covered(ws, NULL, a.opened_at, r.escalate_after_minutes), a.opened_at + make_interval(mins => r.escalate_after_minutes)) <= p_now THEN 'time' END END,
      CASE WHEN st.repeat_alarms > 0 AND a.client_id IS NOT NULL
         AND (SELECT count(*) FROM public.app_sales_alarms b WHERE b.workspace_id = ws AND b.client_id = a.client_id
               AND b.opened_at > p_now - make_interval(days => st.repeat_days)) >= st.repeat_alarms THEN 'repeat_client' END) AS reason
    FROM public.app_sales_alarms a
    JOIN public.app_sales_alarm_rules r ON r.workspace_id = ws AND r.rule = a.rule
    WHERE a.workspace_id = ws AND a.status = 'open' AND a.escalated_at IS NULL)
  UPDATE public.app_sales_alarms a SET escalated_at = p_now, escalation_reason = cand.reason
    FROM cand WHERE a.id = cand.id AND cand.reason IS NOT NULL;
  GET DIAGNOSTICS v_escalated = ROW_COUNT;

  -- 5. One message per supervisor per sweep, in covered time only.
  IF app_private.ws_covered(ws, NULL, p_now) THEN
    FOR sup IN
      SELECT s.user_id, count(*)::int AS n, array_agg(s.id) AS ids FROM (
        SELECT a.id, app_private.ws_supervisor(ws, a.owner_user_id) AS user_id FROM public.app_sales_alarms a
         WHERE a.workspace_id = ws AND a.status = 'open' AND a.escalated_at IS NOT NULL AND a.escalation_notified_at IS NULL) s
      WHERE s.user_id IS NOT NULL GROUP BY s.user_id
    LOOP
      PERFORM app_private.lz_notify(sup.user_id, 'sales_board_escalation',
        CASE WHEN sup.n = 1 THEN '1 sales alarm needs you' ELSE sup.n || ' sales alarms need you' END,
        CASE WHEN sup.n = 1 THEN 'تنبيه مبيعات يحتاجك' ELSE sup.n || ' تنبيهات مبيعات تحتاجك' END,
        'Alarms that were not fixed in time. Open the manager board.', 'تنبيهات لم تُعالج في وقتها. افتح لوحة المدير.',
        '/sales-workspace/overview', 'sales_board_escalation:' || sup.user_id || ':' || to_char(p_now AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI'), p_now);
      UPDATE public.app_sales_alarms SET escalation_notified_at = p_now WHERE id = ANY (sup.ids);
      v_notified := v_notified + sup.n;
    END LOOP;
  END IF;

  v_result := jsonb_build_object('conditions', v_conditions, 'opened', v_opened, 'refreshed', v_refreshed, 'reopened', v_reopened,
    'closed', v_closed, 'escalated', v_escalated, 'notified', v_notified,
    'ms', round(extract(epoch FROM clock_timestamp() - started) * 1000));
  UPDATE public.app_sales_board_state SET last_sweep_at = p_now, last_result = v_result WHERE workspace_id = ws;
  DROP TABLE board_found;
  RETURN v_result;
END $$;

-- What pg_cron runs. A failure is raised to the alert list and never stops the schedule.
CREATE FUNCTION app_private.board_sweep_job() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
BEGIN
  RETURN app_private.board_sweep(now());
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'board_sweep failed: % (%)', SQLERRM, SQLSTATE;
  PERFORM app_private.lz_alert('sales_board_sweep_failed', 'error', jsonb_build_object('error', SQLERRM, 'code', SQLSTATE));
  RETURN jsonb_build_object('error', SQLERRM);
END $$;

-- ---------------------------------------------------------------- reading an alarm
CREATE FUNCTION app_private.board_alarm_json(a public.app_sales_alarms) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
  SELECT jsonb_build_object('id', a.id, 'rule', a.rule, 'status', a.status, 'urgency', a.urgency, 'is_deal', a.is_deal,
    'client_id', a.client_id, 'client_name', c.data->>'client_name', 'phone', coalesce(c.data->>'phone_number', a.detail->>'phone'),
    'subject_type', a.subject_type, 'subject_id', a.subject_id, 'owner', app_private.lz_user_name(a.owner_user_id),
    'occurred_at', a.occurred_at, 'opened_at', a.opened_at, 'last_seen_at', a.last_seen_at, 'detail', a.detail,
    'escalated_at', a.escalated_at, 'escalation_reason', a.escalation_reason,
    'exception', CASE WHEN a.exception_reason IS NOT NULL THEN jsonb_build_object('reason', a.exception_reason, 'note', a.exception_note, 'until', a.exception_until,
      'by', app_private.lz_user_name(a.exception_by), 'at', a.exception_at, 'ruling', a.exception_ruling) END,
    'dispute', CASE WHEN a.dispute_reason IS NOT NULL THEN jsonb_build_object('reason', a.dispute_reason, 'by', app_private.lz_user_name(a.dispute_by), 'at', a.dispute_at,
      'ruling', a.ruling, 'ruling_note', a.ruling_note) END,
    'closed_at', a.closed_at, 'closed_kind', a.closed_kind, 'fix', a.fix)
  FROM (SELECT 1) one LEFT JOIN public.records c ON c.id = a.client_id $$;

-- Is this alarm inside a person list (NULL: everyone)? An alarm nobody owns belongs to "all".
CREATE FUNCTION app_private.board_alarm_in(p_owner uuid, p_people uuid[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT p_people IS NULL OR p_owner = ANY (p_people) $$;

-- The alarms zone: everything open now, whatever the period, and what closed in the period.
CREATE FUNCTION public.app_sales_alarm_board(p_from timestamptz, p_to timestamptz, p_person uuid DEFAULT NULL, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); people uuid[] := app_private.board_people('board.alarms.view', p_person);
  st public.app_sales_board_state; off int := greatest(coalesce(p_offset, 0), 0);
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from THEN RAISE EXCEPTION 'Choose a valid date range' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO st FROM public.app_sales_board_state WHERE workspace_id = ws;
  RETURN jsonb_build_object('generated_at', now(), 'scope', app_private.can('sales', 'board.alarms.view'),
    'last_sweep_at', st.last_sweep_at, 'answers_enabled', st.answers_enabled, 'exception_max_days', st.exception_max_days,
    'active', coalesce((SELECT jsonb_agg(app_private.board_alarm_json(a) ORDER BY
        CASE a.urgency WHEN 'now' THEN 0 WHEN 'today' THEN 1 WHEN 'watch' THEN 2 ELSE 3 END, a.is_deal DESC, a.occurred_at ASC NULLS LAST)
      FROM public.app_sales_alarms a WHERE a.workspace_id = ws AND a.status <> 'closed' AND app_private.board_alarm_in(a.owner_user_id, people)), '[]'::jsonb),
    'resolved', coalesce((SELECT jsonb_agg(app_private.board_alarm_json(a) ORDER BY a.closed_at DESC, a.id)
      FROM public.app_sales_alarms a WHERE a.id IN (SELECT x.id FROM public.app_sales_alarms x WHERE x.workspace_id = ws AND x.status = 'closed' AND x.closed_at >= p_from AND x.closed_at < p_to
              AND app_private.board_alarm_in(x.owner_user_id, people) ORDER BY x.closed_at DESC, x.id OFFSET off LIMIT 50)), '[]'::jsonb),
    'resolved_total', (SELECT count(*) FROM public.app_sales_alarms x WHERE x.workspace_id = ws AND x.status = 'closed' AND x.closed_at >= p_from AND x.closed_at < p_to
      AND app_private.board_alarm_in(x.owner_user_id, people)),
    'opened_in_period', (SELECT count(*) FROM public.app_sales_alarms x WHERE x.workspace_id = ws AND x.opened_at >= p_from AND x.opened_at < p_to
      AND app_private.board_alarm_in(x.owner_user_id, people)),
    'offset', off);
END $$;

-- ---------------------------------------------------------------- answers and rulings
CREATE FUNCTION public.app_sales_alarm_action(p_alarm uuid, p_action text, p_payload jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); me uuid := app_private.app_user_id(); a public.app_sales_alarms; st public.app_sales_board_state;
  reason text := nullif(btrim(coalesce(p_payload->>'reason', '')), ''); note text := nullif(left(btrim(coalesce(p_payload->>'note', '')), 1000), '');
  ruling text := p_payload->>'ruling'; until timestamptz;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO st FROM public.app_sales_board_state WHERE workspace_id = ws;
  SELECT * INTO a FROM public.app_sales_alarms WHERE id = p_alarm AND workspace_id = ws FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'Alarm not found' USING ERRCODE = 'WS422'; END IF;

  IF p_action IN ('exception', 'dispute') THEN
    IF NOT st.answers_enabled THEN RAISE EXCEPTION 'Alarm answers are switched off' USING ERRCODE = 'WS403'; END IF;
    IF NOT app_private.sees('sales', 'board.alarms.answer', a.owner_user_id) THEN RAISE EXCEPTION 'Permission required: board.alarms.answer' USING ERRCODE = 'WS403'; END IF;
    IF a.status NOT IN ('open', 'snoozed') THEN RAISE EXCEPTION 'The alarm is % already', a.status USING ERRCODE = 'WS409'; END IF;
  END IF;

  IF p_action = 'exception' THEN
    IF reason IS NULL OR reason NOT IN ('customer_asked_later', 'waiting_internal', 'customer_travelling', 'not_a_customer', 'duplicate', 'other') THEN
      RAISE EXCEPTION 'Choose a reason' USING ERRCODE = 'WS422'; END IF;
    IF reason = 'other' AND length(coalesce(note, '')) < 3 THEN RAISE EXCEPTION 'Say why' USING ERRCODE = 'WS422'; END IF;
    BEGIN until := nullif(p_payload->>'until', '')::timestamptz;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RAISE EXCEPTION 'Choose a valid review date' USING ERRCODE = 'WS422'; END;
    IF until IS NULL OR until <= now() OR until > now() + make_interval(days => st.exception_max_days) THEN
      RAISE EXCEPTION 'The review date must be within the next % days', st.exception_max_days USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_sales_alarms SET status = 'snoozed', exception_reason = reason, exception_note = note, exception_until = until,
      exception_by = me, exception_at = now(), exception_ruling = NULL, exception_ruling_by = NULL, exception_ruling_at = NULL
     WHERE id = p_alarm RETURNING * INTO a;
  ELSIF p_action = 'dispute' THEN
    IF length(coalesce(note, '')) < 3 THEN RAISE EXCEPTION 'Say why it is not a problem' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_sales_alarms SET status = 'disputed', dispute_reason = note, dispute_by = me, dispute_at = now(),
      ruling = NULL, ruling_note = NULL, ruling_by = NULL, ruling_at = NULL WHERE id = p_alarm RETURNING * INTO a;
  ELSIF p_action = 'rule' THEN
    IF NOT app_private.has('sales', 'board.alarms.rule') THEN RAISE EXCEPTION 'Permission required: board.alarms.rule' USING ERRCODE = 'WS403'; END IF;
    IF a.status = 'disputed' THEN
      IF a.dispute_by = me THEN RAISE EXCEPTION 'Someone else rules on your own dispute' USING ERRCODE = 'WS403'; END IF;
      IF ruling = 'accepted' THEN
        UPDATE public.app_sales_alarms SET status = 'closed', closed_at = now(), closed_kind = 'dispute_accepted', ruling = 'accepted', ruling_note = note, ruling_by = me, ruling_at = now()
         WHERE id = p_alarm RETURNING * INTO a;
        INSERT INTO public.app_sales_alarm_exclusions(workspace_id, rule, dedup_key, until, reason, alarm_id, created_by)
        VALUES (ws, a.rule, a.dedup_key, now() + make_interval(days => st.dispute_exclusion_days), a.dispute_reason, a.id, me);
      ELSIF ruling = 'stands' THEN
        UPDATE public.app_sales_alarms SET status = 'open', ruling = 'stands', ruling_note = note, ruling_by = me, ruling_at = now() WHERE id = p_alarm RETURNING * INTO a;
      ELSE RAISE EXCEPTION 'A dispute is accepted or stands' USING ERRCODE = 'WS422';
      END IF;
    ELSIF a.status = 'snoozed' THEN
      IF a.exception_by = me THEN RAISE EXCEPTION 'Someone else rules on your own exception' USING ERRCODE = 'WS403'; END IF;
      IF ruling = 'approved' THEN
        UPDATE public.app_sales_alarms SET exception_ruling = 'approved', exception_ruling_by = me, exception_ruling_at = now(), ruling_note = note WHERE id = p_alarm RETURNING * INTO a;
      ELSIF ruling = 'rejected' THEN
        UPDATE public.app_sales_alarms SET status = 'open', exception_ruling = 'rejected', exception_ruling_by = me, exception_ruling_at = now(), exception_until = NULL, ruling_note = note
         WHERE id = p_alarm RETURNING * INTO a;
      ELSE RAISE EXCEPTION 'An exception is approved or rejected' USING ERRCODE = 'WS422';
      END IF;
    ELSE RAISE EXCEPTION 'Nothing to rule on: the alarm is %', a.status USING ERRCODE = 'WS409';
    END IF;
  ELSE RAISE EXCEPTION 'Unknown action' USING ERRCODE = 'WS422';
  END IF;
  RETURN app_private.board_alarm_json(a);
END $$;

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['app_private.board_rule_minutes(integer,text)', 'app_private.board_alarm_conditions(uuid,timestamptz)',
    'app_private.board_alarm_fix(text,text,uuid)', 'app_private.board_sweep(timestamptz)', 'app_private.board_sweep_job()',
    'app_private.board_alarm_json(public.app_sales_alarms)', 'app_private.board_alarm_in(uuid,uuid[])'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.app_sales_alarm_board(timestamptz,timestamptz,uuid,integer)', 'public.app_sales_alarm_action(uuid,text,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $grants$;

-- ---------------------------------------------------------------- schedule
DO $cron$
BEGIN
  IF to_regnamespace('cron') IS NOT NULL THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'app-sales-board-sweep';
    PERFORM cron.schedule('app-sales-board-sweep', '*/5 * * * *', 'SELECT app_private.board_sweep_job()');
  END IF;
END $cron$;

NOTIFY pgrst, 'reload schema';
COMMIT;

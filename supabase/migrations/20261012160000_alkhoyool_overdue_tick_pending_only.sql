-- Overdue reminders: visit only tasks that still need one.
--
-- sales_overdue_tick ran every minute over every open overdue task (158 on
-- 2026-10-12) and called lz_notify for each one, plus ws_supervisor for each
-- task past the escalation time, relying on the dedupe keys to send nothing
-- twice. The tick holds the sales transaction lock, so its cost grew with the
-- backlog. Up to 20261012150200 it took 25-40 s; even with the cheaper dedupe
-- check it still grew with every task that stayed overdue.
--
-- Now one query keeps only the tasks whose assignee or supervisor reminder is
-- still missing. A reminder counts as sent when its dedupe key is in
-- alk_escalation_log or notifications, the same keys lz_notify writes. The
-- loop, lz_notify and ws_supervisor then run only for those tasks, and the
-- supervisor is resolved once per assignee per tick. Already-reminded tasks
-- cost a few index lookups. Who is reminded, when, the texts, the dedupe keys,
-- the cap, events and the result shape are unchanged.
BEGIN;

CREATE OR REPLACE FUNCTION alkhoyool_private.sales_overdue_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE cfg jsonb := alkhoyool_private.sales_config(); ws uuid := alkhoyool_private.workspace_of_kind('sales'); t record; sup uuid;
  notify interval := make_interval(mins => (cfg->>'overdue_notify_assignee_minutes')::int); escalate interval := make_interval(mins => (cfg->>'overdue_escalate_minutes')::int);
  label text; tz text := alkhoyool_private.ws_tz(ws); assignee int := 0; supervisor int := 0; stamp text; cap int := (cfg->>'overdue_max_per_tick')::int; capped boolean := false;
  fm uuid := (SELECT id FROM public.models WHERE name = 'followups'); supervisors jsonb := '{}'::jsonb;
BEGIN
  IF NOT coalesce((cfg->>'overdue_notify_enabled')::boolean, true) THEN
    RETURN jsonb_build_object('enabled', false, 'overdue', (SELECT count(*) FROM public.records r WHERE r.model_id = fm
      AND coalesce(r.data->>'followup_status','open') IN ('open','in_progress') AND coalesce(r.data->>'whatsapp_state','') <> 'message_sent_waiting_response'
      AND nullif(r.data->>'scheduled_datetime','') IS NOT NULL AND (r.data->>'scheduled_datetime')::timestamptz + notify <= p_now));
  END IF;
  FOR t IN
    WITH overdue AS (
      SELECT r.id, r.data, (r.data->>'scheduled_datetime')::timestamptz AS due,
             alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(r.data->'sales_rep')) AS rep
        FROM public.records r
       WHERE r.model_id = fm
         AND coalesce(r.data->>'followup_status','open') IN ('open','in_progress')
         AND coalesce(r.data->>'whatsapp_state','') <> 'message_sent_waiting_response'
         AND nullif(r.data->>'scheduled_datetime','') IS NOT NULL
         AND (r.data->>'scheduled_datetime')::timestamptz + notify <= p_now
    ), keyed AS (
      SELECT o.*, 'overdue_assignee:' || o.id || ':' || floor(extract(epoch FROM o.due))::bigint AS assignee_key,
             'overdue_supervisor:' || o.id || ':' || floor(extract(epoch FROM o.due))::bigint AS supervisor_key
        FROM overdue o
    ), pending AS (
      SELECT k.*,
             k.rep IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM public.alk_escalation_log l WHERE l.dedupe_key = k.assignee_key)
               AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.dedupe_key = k.assignee_key) AS need_assignee,
             (k.due + escalate <= p_now OR k.rep IS NULL)
               AND NOT EXISTS (SELECT 1 FROM public.alk_escalation_log l WHERE l.dedupe_key = k.supervisor_key)
               AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.dedupe_key = k.supervisor_key) AS need_supervisor
        FROM keyed k
    )
    -- Same order as before; ties broken by id so the cap boundary is stable.
    SELECT * FROM pending WHERE need_assignee OR need_supervisor ORDER BY due, id
  LOOP
    IF assignee + supervisor >= cap THEN capped := true; EXIT; END IF;
    label := coalesce(nullif(t.data->>'client_name',''), nullif(t.data->>'client_phone',''), t.id::text);
    stamp := to_char(t.due AT TIME ZONE tz, 'YYYY-MM-DD HH24:MI');
    IF t.need_assignee AND alkhoyool_private.lz_notify(t.rep, 'level_zero_overdue', 'Overdue task: ' || label, 'مهمة متأخرة: ' || label,
         'It was due ' || stamp || '. The due time is kept.', 'كانت مستحقة ' || stamp || '. لا يتغير الموعد.',
         '/model/followups/' || t.id, t.assignee_key, p_now) THEN
      assignee := assignee + 1;
      INSERT INTO public.alk_next_action_events(at, client_id, task_id, kind, rule, detail)
      VALUES (p_now, nullif(alkhoyool_private.sales_id(t.data->'client_id'),'')::uuid, t.id, 'overdue_assignee', 'config.overdue_notify_assignee_minutes', jsonb_build_object('due_at', t.due, 'user', t.rep));
    END IF;
    IF t.need_supervisor THEN
      -- One lookup per assignee (or unassigned) per tick, however many tasks they have.
      IF NOT supervisors ? coalesce(t.rep::text, '') THEN
        supervisors := supervisors || jsonb_build_object(coalesce(t.rep::text, ''), alkhoyool_private.ws_supervisor(ws, t.rep));
      END IF;
      sup := (supervisors->>coalesce(t.rep::text, ''))::uuid;
      IF sup IS NOT NULL AND alkhoyool_private.lz_notify(sup, 'level_zero_overdue_escalation', 'Overdue task escalated: ' || label, 'تصعيد مهمة متأخرة: ' || label,
           'Due ' || stamp || CASE WHEN t.rep IS NULL THEN ', unassigned.' ELSE '.' END, 'مستحقة ' || stamp || CASE WHEN t.rep IS NULL THEN '، بلا مسؤول.' ELSE '.' END,
           '/model/followups/' || t.id, t.supervisor_key, p_now) THEN
        supervisor := supervisor + 1;
        INSERT INTO public.alk_next_action_events(at, client_id, task_id, kind, rule, detail)
        VALUES (p_now, nullif(alkhoyool_private.sales_id(t.data->'client_id'),'')::uuid, t.id, 'overdue_supervisor', 'config.overdue_escalate_minutes', jsonb_build_object('due_at', t.due, 'user', sup, 'assignee', t.rep));
      END IF;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('assignee_notified', assignee, 'supervisor_notified', supervisor, 'capped', capped);
END $$;

COMMIT;

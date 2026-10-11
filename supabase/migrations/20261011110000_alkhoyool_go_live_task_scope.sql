-- Go-live task scope (owner decision, 2026-10-11): no automatic tasks for old
-- clients' historical work. The ops tick's sweep (WhatsApp waits that ran out,
-- appointments past their time → no-show and a recovery call) only touches
-- follow-ups and appointments created on or after
-- alk_workspaces.settings.task_scope.automatic_since (Sales). Older open
-- appointments and waits stay as they are; work people create after go-live,
-- for any client, is swept normally. The backstop and the quality reviews are
-- switched off in settings (scripts/manychat-signals/configure.sql).
BEGIN;

UPDATE public.alk_workspaces
   SET settings = jsonb_set(settings, '{task_scope}', jsonb_build_object('automatic_since',
         coalesce(nullif(settings->'capture'->>'since',''), now()::text))), updated_at = now()
 WHERE kind = 'sales' AND NOT settings ? 'task_scope';

CREATE OR REPLACE FUNCTION alkhoyool_private.sales_sweep(p_now timestamp with time zone DEFAULT now())
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $function$ DECLARE r record; total int:=0; grace int; since timestamptz; BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 PERFORM set_config('alk.sales_sweeping','true',true);
 grace:=(alkhoyool_private.sales_config()->>'no_show_grace_minutes')::int;
 -- Only work created since go-live (NULL scope = everything, as before).
 since:=(SELECT nullif(w.settings->'task_scope'->>'automatic_since','')::timestamptz FROM public.alk_workspaces w WHERE w.kind='sales' LIMIT 1);
 FOR r IN SELECT t.id FROM records t JOIN models m ON m.id=t.model_id WHERE m.name='followups' AND t.data->>'whatsapp_state'='message_sent_waiting_response'
 AND t.data->>'followup_status'='in_progress' AND (t.data->>'scheduled_datetime')::timestamptz<=p_now
 AND (since IS NULL OR t.created_at>=since) FOR UPDATE OF t LOOP
 UPDATE records SET data=data||jsonb_build_object('call_result','no_response','sales_system_outcome',true,'followup_status','completed','actual_datetime',p_now) WHERE id=r.id; total:=total+1;
 END LOOP;
 FOR r IN SELECT t.id FROM records t JOIN models m ON m.id=t.model_id WHERE m.name='appointments' AND coalesce(t.data->>'appointment_status','scheduled') IN ('scheduled','confirmed','rescheduled')
 AND (t.data->>'appointment_date')::timestamptz+make_interval(mins=>grace)<=p_now
 AND (since IS NULL OR t.created_at>=since) FOR UPDATE OF t LOOP
 UPDATE records SET data=data||jsonb_build_object('appointment_status','no_show','no_show_rule','config.no_show_grace_minutes') WHERE id=r.id; total:=total+1;
 END LOOP;
 PERFORM set_config('alk.sales_sweeping','false',true);
 RETURN total;
END $function$;

COMMIT;

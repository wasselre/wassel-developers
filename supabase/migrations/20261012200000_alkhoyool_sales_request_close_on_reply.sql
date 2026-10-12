-- A «طلب موظف مبيعات» task closes when the request is answered (owner,
-- 2026-10-12); a reply sent before a request never answers it.
--
-- 1. The sales request (alk_sales_requests) already records its first reply —
--    a ManyChat message, a flow sent from Live Chat, a call — but its task
--    stayed open until someone recorded a result by hand: 11 of 12 open
--    request tasks had been answered. Now, when a request is answered by a
--    ManyChat reply or an answered call, its task is completed by the system
--    (call_result callback_reached «تم التواصل مع العميل», at the reply time,
--    credited to the replier). An unanswered call or a call tap still leaves
--    it to the person to record. A task shared by several requests closes
--    when all of them are answered.
-- 2. response_satisfy answered every open obligation whose first message was
--    at or before the reply. When the collector delivered a conversation out
--    of order, a reply sent before the customer asked for a salesperson closed
--    the obligation opened by that request (two customers, 2026-10-11 21:34
--    and 21:35, closed by flows sent at 20:51 and 20:41). The reply now has to
--    be at or after the obligation's clock start.
-- 3. Those obligations are reopened and answered by the first real reply
--    after their clock start, if any (otherwise they wait and the ops tick
--    marks them late as usual); the answered request tasks still open are completed.
BEGIN;

-- ---------------------------------------------------------------- 2. replies answer what came before them
-- As 20261010011140, except the reply must be at or after the clock start.
CREATE OR REPLACE FUNCTION alkhoyool_private.response_satisfy(p_ws uuid, p_phone text, p_company text, p_at timestamp with time zone, p_by uuid, p_label text, p_kind text, p_contact uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE o record; n int := 0; late boolean;
BEGIN
  IF p_phone IS NULL THEN RETURN 0; END IF;
  FOR o IN SELECT * FROM public.alk_response_obligations WHERE workspace_id = p_ws AND customer_phone = p_phone AND status IN ('open','late_open')
    AND first_arrival_at <= p_at AND coalesce(clock_started_at, first_arrival_at) <= p_at
    AND (p_company IS NULL OR company_number = p_company) FOR UPDATE LOOP
    late := o.status = 'late_open' OR (o.due_at IS NOT NULL AND p_at > o.due_at);
    UPDATE public.alk_response_obligations SET status = CASE WHEN late THEN 'late_responded' ELSE 'responded' END,
      late_at = CASE WHEN late THEN coalesce(late_at, due_at) END, responded_at = p_at, responded_by = p_by, responder_label = p_label,
      resolution = p_kind, updated_at = now(),
      events = events || jsonb_build_array(jsonb_build_object('at', p_at, 'event', 'responded', 'rule', p_kind, 'by', p_by, 'contact', p_contact, 'late', late))
    WHERE id = o.id;
    UPDATE public.alk_contacts SET responded_at = p_at, responded_by = p_by, responder_label = p_label WHERE obligation_id = o.id AND direction = 'inbound';
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;

-- ---------------------------------------------------------------- 1. the request's task closes on its answer
-- Answered so that the task is done: a ManyChat reply (typed or a flow from
-- Live Chat) or an answered call.
CREATE FUNCTION alkhoyool_private.sales_request_closes(s public.alk_sales_requests) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT s.first_reply_at IS NOT NULL AND (s.reply_via = 'manychat' OR (s.reply_via = 'call' AND EXISTS (SELECT 1 FROM public.alk_contacts c
    WHERE 'alk_contacts:' || c.id = s.reply_source AND c.outcome = 'outbound_answered')))
$$;

-- Completes an open request task once every request on it is answered.
-- True if it was completed.
CREATE FUNCTION alkhoyool_private.sales_request_task_close(p_task uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE s public.alk_sales_requests; done uuid;
BEGIN
  IF p_task IS NULL OR EXISTS (SELECT 1 FROM public.alk_sales_requests x WHERE x.task_id = p_task AND NOT alkhoyool_private.sales_request_closes(x)) THEN
    RETURN false;
  END IF;
  SELECT * INTO s FROM public.alk_sales_requests x WHERE x.task_id = p_task ORDER BY x.first_reply_at DESC LIMIT 1;
  IF s.id IS NULL THEN RETURN false; END IF;
  UPDATE public.records r SET data = r.data || jsonb_build_object('followup_status', 'completed', 'call_result', 'callback_reached',
      'actual_datetime', s.first_reply_at, 'sales_system_outcome', true, 'closed_by_reply', true, 'reply_via', s.reply_via,
      'reply_by_label', s.replier_label)
      || CASE WHEN s.replied_by IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('completed_by_user', s.replied_by, 'handled_by', s.replied_by) END
   WHERE r.id = p_task AND r.model_id = (SELECT id FROM public.models WHERE name = 'followups')
     AND alkhoyool_private.sales_id(r.data->'followup_type') = 'sales_request'
     AND coalesce(r.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
  RETURNING r.id INTO done;
  RETURN done IS NOT NULL;
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.sales_request_closes(public.alk_sales_requests), alkhoyool_private.sales_request_task_close(uuid)
  FROM PUBLIC, anon, authenticated;

CREATE FUNCTION alkhoyool_private.sales_request_answered_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  BEGIN
    PERFORM alkhoyool_private.sales_request_task_close(NEW.task_id);
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('manychat_signal_failed', 'error', jsonb_build_object('kind', 'request_task_close', 'request', NEW.id,
      'task', NEW.task_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_sales_request_answered AFTER UPDATE OF first_reply_at, task_id ON public.alk_sales_requests
  FOR EACH ROW WHEN (NEW.first_reply_at IS NOT NULL AND NEW.task_id IS NOT NULL
    AND (OLD.first_reply_at IS NULL OR OLD.task_id IS DISTINCT FROM NEW.task_id))
  EXECUTE FUNCTION alkhoyool_private.sales_request_answered_trigger();

-- ---------------------------------------------------------------- 3. repair
DO $repair$
DECLARE o public.alk_response_obligations; opened timestamptz; c public.alk_contacts; reopened int := 0; answered int := 0; closed int := 0; t uuid;
BEGIN
  FOR o IN SELECT * FROM public.alk_response_obligations WHERE status IN ('responded', 'late_responded') AND responded_at < coalesce(clock_started_at, first_arrival_at)
            ORDER BY created_at FOR UPDATE LOOP
    opened := coalesce(o.clock_started_at, o.first_arrival_at);
    UPDATE public.alk_response_obligations SET status = 'open', late_at = NULL, responded_at = NULL, responded_by = NULL, responder_label = NULL,
        resolution = NULL, updated_at = now(),
        events = coalesce((SELECT jsonb_agg(e ORDER BY ord) FROM jsonb_array_elements(o.events) WITH ORDINALITY x(e, ord)
                            WHERE NOT (e->>'event' = 'responded' AND (e->>'at')::timestamptz < opened)), '[]'::jsonb)
                 || jsonb_build_array(jsonb_build_object('at', now(), 'event', 'reopened', 'rule', 'reply_before_clock_start'))
     WHERE id = o.id;
    UPDATE public.alk_contacts SET responded_at = NULL, responded_by = NULL, responder_label = NULL WHERE obligation_id = o.id AND direction = 'inbound';
    reopened := reopened + 1;
    SELECT * INTO c FROM public.alk_contacts x WHERE x.workspace_id = o.workspace_id AND x.customer_phone = o.customer_phone
       AND x.company_number = o.company_number AND x.outcome = 'reply' AND x.arrived_at >= opened ORDER BY x.arrived_at, x.id LIMIT 1;
    IF c.id IS NOT NULL THEN
      PERFORM alkhoyool_private.response_satisfy(o.workspace_id, o.customer_phone, o.company_number, c.arrived_at, c.responded_by, c.responder_label, 'human_reply', c.id);
      answered := answered + 1;
    END IF;  -- otherwise it waits; the ops tick marks it late and notifies as usual
  END LOOP;
  FOR t IN SELECT DISTINCT s.task_id FROM public.alk_sales_requests s WHERE s.task_id IS NOT NULL AND s.first_reply_at IS NOT NULL LOOP
    IF alkhoyool_private.sales_request_task_close(t) THEN closed := closed + 1; END IF;
  END LOOP;
  RAISE NOTICE 'obligations reopened: %, answered again by a later reply: %; answered request tasks completed: %', reopened, answered, closed;
END $repair$;

COMMIT;

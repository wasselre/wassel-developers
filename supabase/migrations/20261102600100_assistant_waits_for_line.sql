-- The assistant waits for a dead line (docs/whatsapp/line-alerts.md).
--
-- wa_agent_block is the one check every send path asks, so a dead line is one more reason there.
-- But each caller treated any reason as final: a queued turn was suppressed, a prepared reply was
-- cancelled, an answered question was dropped, a delivery that lost the line ended failed (which
-- also stops every later delivery in that chat until a person resolves it), and a follow-up round
-- past two days was thrown away. Nothing was wrong with those messages, and all of that is
-- recorded against the customer. So `line_down` means wait, and only that:
--
--   * intake still queues the turn, and claim leaves it queued until the line is back;
--   * commit keeps a plan that was already made, and its reply waits in the outbox;
--   * delivery skips rows on a dead line, so one line's outage does not hold up the others;
--   * a delivery that meets a dead line goes back to pending (app_wa_agent_delivery_release);
--   * a follow-up round waits, and its two days count from when the line came back.
--
-- Every other reason behaves as before. A person's message, a stop or the reply cap still ends
-- the assistant's part during an outage. Backward compatible: the running API gains a reason it
-- never sees, because nothing changes until a line is reported down.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- Last, so a chat the assistant may not write to anyway keeps its own reason.
SELECT pg_temp.fn_patch('app_private.wa_agent_block(text,text,timestamptz,boolean,boolean)',
  $p$ IF NOT app_private.wa_agent_hours_open(p,p_at) THEN RETURN 'hours'; END IF;$p$,
  $p$ IF NOT app_private.wa_agent_hours_open(p,p_at) THEN RETURN 'hours'; END IF;
 IF app_private.whatsapp_line_down(p_session) THEN RETURN 'line_down'; END IF;$p$);

-- True when the assistant may go ahead, or when all that stands in its way is the line.
CREATE FUNCTION app_private.wa_agent_gate_or_line_down(p_session text,p_chat text,p_at timestamptz DEFAULT now(),p_delivery boolean DEFAULT false,p_handoff boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
 SELECT coalesce(app_private.wa_agent_block(p_session,p_chat,p_at,p_delivery,p_handoff),'line_down')='line_down'
$$;

SELECT pg_temp.fn_patch('app_private.wa_agent_enqueue(text,text)',
  $p$ IF why IS NOT NULL THEN RETURN jsonb_build_object('queued',false,'reason','policy_blocked','blocked_by',why); END IF;$p$,
  $p$ IF why IS NOT NULL AND why<>'line_down' THEN RETURN jsonb_build_object('queued',false,'reason','policy_blocked','blocked_by',why); END IF;$p$);

SELECT pg_temp.fn_patch('app_private.wa_agent_claim()',
  $p$WHERE q.status='queued' AND q.run_after<=now() AND NOT EXISTS($p$,
  $p$WHERE q.status='queued' AND q.run_after<=now() AND NOT app_private.whatsapp_line_down(q.session) AND NOT EXISTS($p$,
  $p$IF NOT app_private.wa_agent_gate(j.session,j.chat_wid) THEN UPDATE public.app_wa_agent_jobs SET status='suppressed'$p$,
  $p$IF NOT app_private.wa_agent_gate_or_line_down(j.session,j.chat_wid) THEN UPDATE public.app_wa_agent_jobs SET status='suppressed'$p$);

SELECT pg_temp.fn_patch('app_private.wa_agent_commit(uuid,uuid,jsonb)',
  $p$OR NOT app_private.wa_agent_gate(j.session,j.chat_wid) THEN UPDATE public.app_wa_agent_jobs SET status='suppressed'$p$,
  $p$OR NOT app_private.wa_agent_gate_or_line_down(j.session,j.chat_wid) THEN UPDATE public.app_wa_agent_jobs SET status='suppressed'$p$);

SELECT pg_temp.fn_patch('app_private.wa_agent_delivery_claim()',
  $p$SELECT * INTO o FROM public.app_wa_agent_outbox q WHERE status='pending' AND NOT EXISTS($p$,
  $p$SELECT * INTO o FROM public.app_wa_agent_outbox q WHERE status='pending' AND NOT app_private.whatsapp_line_down(q.session) AND NOT EXISTS($p$,
  $p$OR NOT app_private.wa_agent_gate(o.session,o.chat_wid,now(),true,coalesce((o.payload->>'handoff_ack')::boolean,false)) THEN UPDATE public.app_wa_agent_outbox SET status='cancelled'$p$,
  $p$OR NOT app_private.wa_agent_gate_or_line_down(o.session,o.chat_wid,now(),true,coalesce((o.payload->>'handoff_ack')::boolean,false)) THEN UPDATE public.app_wa_agent_outbox SET status='cancelled'$p$,
  $p$ a:=o.payload;$p$,
  $p$ IF app_private.whatsapp_line_down(o.session) THEN RETURN NULL; END IF;
 a:=o.payload;$p$);

SELECT pg_temp.fn_patch('app_private.wa_agent_review(uuid,text,text)',
  $p$IF c.status='active' AND app_private.wa_agent_gate(r.session,r.chat_wid) THEN$p$,
  $p$IF c.status='active' AND app_private.wa_agent_gate_or_line_down(r.session,r.chat_wid) THEN$p$);

-- Rounds on a dead line are left out of the batch, or they would fill it and hold up the
-- rounds of the lines that work. Their two days count from when the line came back.
SELECT pg_temp.fn_patch('app_private.wa_agent_followup_tick(integer)',
  $p$AND scheduled_for<=now() ORDER BY scheduled_for LIMIT$p$,
  $p$AND scheduled_for<=now() AND NOT app_private.whatsapp_line_down((SELECT x.session FROM public.app_wa_agent_conversations x WHERE x.client_id=app_customer_outbox.client_id ORDER BY x.updated_at DESC LIMIT 1)) ORDER BY scheduled_for LIMIT$p$,
  $p$IF o.scheduled_for<now()-interval '2 days' THEN$p$,
  $p$IF greatest(o.scheduled_for,(SELECT s.recovered_at FROM public.app_whatsapp_line_state s WHERE s.session_name=c.session))<now()-interval '2 days' THEN$p$);

-- A send that met a dead line never left, so it is not a failure and not uncertain: it goes
-- back to waiting, with its turn and its place in the chat. Only an unreceipted send can.
CREATE FUNCTION app_private.wa_agent_delivery_release(p_id uuid,p_token uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE o public.app_wa_agent_outbox;
BEGIN
 SELECT * INTO o FROM public.app_wa_agent_outbox WHERE id=p_id;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('app-wa-agent:'||o.session||':'||o.chat_wid,0));
 UPDATE public.app_wa_agent_outbox SET status='pending',token=NULL,lease_until=NULL WHERE id=p_id AND token=p_token AND status='sending' AND provider_id IS NULL;
 RETURN FOUND;
END $$;
CREATE FUNCTION public.app_wa_agent_delivery_release(p_id uuid,p_token uuid) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,app_private AS $$ SELECT app_private.wa_agent_delivery_release(p_id,p_token) $$;

REVOKE ALL ON FUNCTION app_private.wa_agent_gate_or_line_down(text,text,timestamptz,boolean,boolean),
  app_private.wa_agent_delivery_release(uuid,uuid), public.app_wa_agent_delivery_release(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.wa_agent_delivery_release(uuid,uuid), public.app_wa_agent_delivery_release(uuid,uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

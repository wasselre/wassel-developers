-- WhatsApp report: a flow sent from ManyChat Live Chat is a person's reply
-- (owner, 2026-10-12). The team often answers a sales request by sending a
-- ready-made flow from Live Chat («بيانات المشروع» …): 153 times in the last
-- 30 days. ManyChat records a flow_send_from_lc system event, names the person
-- on the seq_resume event just before it (model.assigned_by), and the flow's
-- messages carry no sender, so the report showed those clients as «بلا رد موظف».
-- Example: إبراهيم الداعج asked for sales at 21:35:31 on 2026-10-11 and
-- عبدالرحمن الأنصاري sent the project flow at 21:37:11.
-- Level Zero already counts these (20261012170000, capture_flow_from_live_chat);
-- this uses the same rule: reply time is the flow event, the person is the
-- seq_resume within 2 minutes before it, else «ManyChat Live Chat».
-- Read-only, fixed account, caller RLS.

CREATE INDEX alkhoyool_manychat_items_lc_flows ON public.alkhoyool_manychat_items(account_id,occurred_at)
  WHERE channel='whatsapp' AND item_kind='system' AND payload->>'sourceEventType'='flow_send_from_lc';

CREATE FUNCTION alkhoyool_private.whatsapp_staff_flows(p_start timestamptz,p_end timestamptz)
RETURNS TABLE(contact_id text,occurred_at timestamptz,author text,body text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$
 SELECT f.contact_id,f.occurred_at,
   coalesce((SELECT nullif(x.payload->'model'->>'assigned_by','') FROM public.alkhoyool_manychat_items x
     WHERE x.account_id=f.account_id AND x.contact_id=f.contact_id AND x.channel=f.channel
       AND x.payload->>'sourceEventType'='seq_resume' AND x.sort_id<f.sort_id AND x.occurred_at>=f.occurred_at-interval '2 minutes'
     ORDER BY x.sort_id DESC LIMIT 1),'ManyChat Live Chat'),
   nullif(f.payload->'model'->>'flow_name','')
 FROM public.alkhoyool_manychat_items f
 WHERE f.account_id='1569714' AND f.channel='whatsapp' AND f.item_kind='system'
   AND f.payload->>'sourceEventType'='flow_send_from_lc' AND f.occurred_at>=p_start AND f.occurred_at<p_end
$function$;
REVOKE ALL ON FUNCTION alkhoyool_private.whatsapp_staff_flows(timestamptz,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.whatsapp_staff_flows(timestamptz,timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION alkhoyool_private.whatsapp_insight_cohort(p_start timestamptz,p_end timestamptz)
RETURNS TABLE(contact_id text,message_id text,occurred_at timestamptz,body text,
 reply_at timestamptz,reply_author text,reply_text text,delay_seconds numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$
 WITH m AS MATERIALIZED (SELECT * FROM alkhoyool_private.whatsapp_insight_messages(p_start,p_end)),
 requests AS MATERIALIZED (SELECT DISTINCT ON(contact_id) contact_id,message_id,occurred_at,body
   FROM m WHERE sales_request ORDER BY contact_id,occurred_at,message_id),
 -- A person's reply: a typed message with a staff identity, or a flow sent from Live Chat.
 humans AS MATERIALIZED (SELECT contact_id,occurred_at,author,body FROM m WHERE direction='out' AND human_sender IS NOT NULL AND source_error IS NULL
   UNION ALL SELECT contact_id,occurred_at,author,body FROM alkhoyool_private.whatsapp_staff_flows(p_start,p_end)),
 reply_times AS (
   SELECT r.contact_id,min(h.occurred_at) at FROM requests r LEFT JOIN humans h
     ON h.contact_id=r.contact_id AND h.occurred_at>r.occurred_at GROUP BY r.contact_id)
 -- Hashable joins avoid rescanning the entire imported message set per client.
 -- Ties prove a team reply time, but do not arbitrarily credit one employee.
 SELECT r.contact_id,r.message_id,r.occurred_at,r.body,t.at,
   string_agg(DISTINCT h.author,', ' ORDER BY h.author),
   string_agg(DISTINCT h.body,E'\n' ORDER BY h.body),extract(epoch FROM t.at-r.occurred_at)
 FROM requests r JOIN reply_times t USING(contact_id)
 LEFT JOIN humans h ON h.contact_id=r.contact_id AND h.occurred_at=t.at
 GROUP BY r.contact_id,r.message_id,r.occurred_at,r.body,t.at
$function$;

CREATE OR REPLACE FUNCTION public.alkhoyool_whatsapp_insights(p_from date,p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' SET work_mem='64MB' SET statement_timeout='30s' AS $function$
DECLARE a timestamptz; b timestamptz; result jsonb;
BEGIN
 IF NOT coalesce(alkhoyool_private.is_foundation_administrator(),false) THEN RAISE EXCEPTION 'REPORT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_from>p_to OR p_to-p_from>3650 THEN RAISE EXCEPTION 'INVALID_RANGE'; END IF;
 a:=p_from::timestamp AT TIME ZONE 'Asia/Riyadh';
 b:=least((p_to+1)::timestamp AT TIME ZONE 'Asia/Riyadh',now(),
   coalesce((SELECT last_successful_at FROM public.alkhoyool_manychat_sync WHERE account_id='1569714'),now()));
 WITH m AS MATERIALIZED (SELECT * FROM alkhoyool_private.whatsapp_insight_messages(a,b)),
 incoming AS (SELECT DISTINCT contact_id FROM m WHERE direction='in'),
 origins AS MATERIALIZED (SELECT * FROM alkhoyool_private.whatsapp_contact_origins(a,b)),
 topics AS (SELECT topic,count(DISTINCT contact_id) clients FROM m
   CROSS JOIN LATERAL unnest(topics) topic WHERE direction='in' GROUP BY topic
   UNION ALL SELECT 'other',count(*) FROM incoming c WHERE NOT EXISTS(
     SELECT 1 FROM m WHERE m.contact_id=c.contact_id AND (cardinality(m.topics)>0 OR cardinality(m.projects)>0))),
 projects AS (SELECT project,count(DISTINCT contact_id) clients FROM m
   CROSS JOIN LATERAL unnest(projects) project WHERE direction='in' GROUP BY project),
 request_starts AS (SELECT contact_id,min(occurred_at) at FROM m WHERE sales_request GROUP BY contact_id),
 -- A person's reply: a typed message with a staff identity, or a flow sent from Live Chat.
 replies AS (SELECT contact_id,occurred_at FROM m WHERE direction='out' AND human_sender IS NOT NULL AND source_error IS NULL
   UNION ALL SELECT contact_id,occurred_at FROM alkhoyool_private.whatsapp_staff_flows(a,b)),
 requests AS MATERIALIZED (
   SELECT r.contact_id,min(h.occurred_at) reply_at,extract(epoch FROM min(h.occurred_at)-r.at) delay_seconds
   FROM request_starts r LEFT JOIN replies h ON h.contact_id=r.contact_id AND h.occurred_at>r.at
   GROUP BY r.contact_id,r.at)
 SELECT jsonb_build_object('from',p_from,'to',p_to,'generated_at',now(),
   'history',(SELECT jsonb_build_object('first_at',min(occurred_at),'last_at',max(occurred_at),
     'last_import_at',(SELECT last_successful_at FROM public.alkhoyool_manychat_sync WHERE account_id='1569714'),
     'complete',coalesce((SELECT retained_history_complete AND source_inventory_terminal FROM public.alkhoyool_manychat_sync WHERE account_id='1569714'),false),'cutoff',b)
     FROM public.alkhoyool_manychat_items WHERE account_id='1569714' AND channel='whatsapp' AND item_kind='message'),
   'clients',(SELECT jsonb_build_object('total',count(*),'new',count(*) FILTER(WHERE first_in_at>=a),
     'returning',count(*) FILTER(WHERE first_in_at<a),
     'broadcast',count(*) FILTER(WHERE outreach_at IS NOT NULL),
     'organic',count(*) FILTER(WHERE outreach_at IS NULL),
     'organic_new',count(*) FILTER(WHERE outreach_at IS NULL AND first_in_at>=a),
     'organic_returning',count(*) FILTER(WHERE outreach_at IS NULL AND first_in_at<a)) FROM origins),
   'topics',coalesce((SELECT jsonb_agg(t ORDER BY clients DESC,topic) FROM topics t WHERE clients>0),'[]'::jsonb),
   'projects',coalesce((SELECT jsonb_agg(p ORDER BY clients DESC,project) FROM projects p),'[]'::jsonb),
   'requests',(SELECT jsonb_build_object('clients',count(*),'answered',count(reply_at),
     'waiting',count(*) FILTER(WHERE reply_at IS NULL),'average_seconds',avg(delay_seconds),
     'median_seconds',percentile_cont(0.5) WITHIN GROUP(ORDER BY delay_seconds)) FROM requests)) INTO result;
 RETURN result;
END
$function$;

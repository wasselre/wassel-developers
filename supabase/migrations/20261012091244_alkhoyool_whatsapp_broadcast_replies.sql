-- WhatsApp report: separate replies to our broadcasts from clients who contacted
-- us on their own (owner, 2026-10-12). A broadcast drove 78 of 82 contacts on
-- 2026-10-11, which read as 82 people reaching out and 24 of them "first-time".
--
-- Broadcast reply: the client's first incoming message in the period came within
-- 7 days after a WhatsApp template we sent them, with nothing from them in
-- between. Templates are the only business-initiated WhatsApp messages
-- (broadcasts and template outreach), so a reply to one is a reply to us.
-- Read-only, fixed account, caller RLS; totals and other metrics are unchanged.

CREATE INDEX alkhoyool_manychat_items_outreach ON public.alkhoyool_manychat_items(account_id,contact_id,occurred_at)
  WHERE channel='whatsapp' AND item_kind='message' AND direction='out' AND payload->>'kind'='template';

CREATE FUNCTION alkhoyool_private.whatsapp_contact_origins(p_start timestamptz,p_end timestamptz)
RETURNS TABLE(contact_id text,first_in_at timestamptz,period_first_in timestamptz,outreach_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$
 WITH p AS (SELECT i.contact_id,min(i.occurred_at) at FROM public.alkhoyool_manychat_items i
   WHERE i.account_id='1569714' AND i.channel='whatsapp' AND i.item_kind='message' AND i.direction='in'
     AND i.occurred_at>=p_start AND i.occurred_at<p_end GROUP BY i.contact_id)
 SELECT p.contact_id,
   (SELECT min(f.occurred_at) FROM public.alkhoyool_manychat_items f
     WHERE f.account_id='1569714' AND f.contact_id=p.contact_id AND f.channel='whatsapp' AND f.item_kind='message' AND f.direction='in'),
   p.at,
   (SELECT max(o.occurred_at) FROM public.alkhoyool_manychat_items o
     WHERE o.account_id='1569714' AND o.contact_id=p.contact_id AND o.channel='whatsapp' AND o.item_kind='message'
       AND o.direction='out' AND o.payload->>'kind'='template'
       AND o.occurred_at<p.at AND o.occurred_at>=p.at-interval '7 days'
       AND NOT EXISTS (SELECT 1 FROM public.alkhoyool_manychat_items x
         WHERE x.account_id='1569714' AND x.contact_id=p.contact_id AND x.channel='whatsapp' AND x.item_kind='message'
           AND x.direction='in' AND x.occurred_at>o.occurred_at AND x.occurred_at<p.at))
 FROM p
$function$;
REVOKE ALL ON FUNCTION alkhoyool_private.whatsapp_contact_origins(timestamptz,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.whatsapp_contact_origins(timestamptz,timestamptz) TO authenticated;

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
 requests AS MATERIALIZED (
   SELECT r.contact_id,min(h.occurred_at) reply_at,extract(epoch FROM min(h.occurred_at)-r.at) delay_seconds
   FROM request_starts r LEFT JOIN m h ON h.contact_id=r.contact_id AND h.direction='out'
     AND h.human_sender IS NOT NULL AND h.source_error IS NULL AND h.occurred_at>r.at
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

CREATE OR REPLACE FUNCTION public.alkhoyool_whatsapp_insight_evidence(p_from date,p_to date,p_filter jsonb DEFAULT '{}',p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' SET work_mem='64MB' SET statement_timeout='30s' AS $function$
DECLARE a timestamptz; b timestamptz; result jsonb;
BEGIN
 IF NOT coalesce(alkhoyool_private.is_foundation_administrator(),false) THEN RAISE EXCEPTION 'REPORT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_from>p_to OR p_to-p_from>3650 OR p_offset IS NULL OR p_offset<0 OR p_offset>1000000
   OR p_filter IS NULL OR jsonb_typeof(p_filter)<>'object' THEN RAISE EXCEPTION 'INVALID_RANGE'; END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_filter))<>1
   OR (NOT p_filter ?| ARRAY['clients','topic','project','cohort'])
   OR (p_filter?'clients' AND coalesce(p_filter->>'clients','') NOT IN('all','new','returning','broadcast','organic','organic_new','organic_returning'))
   OR (p_filter?'cohort' AND coalesce(p_filter->>'cohort','') NOT IN('replied','waiting'))
   OR (p_filter?'topic' AND coalesce(p_filter->>'topic','') NOT IN('projects','availability','price','finance','visit','maintenance','sales','other'))
   OR (p_filter?'project' AND (length(coalesce(p_filter->>'project','')) NOT BETWEEN 1 AND 100))
 THEN RAISE EXCEPTION 'INVALID_FILTER'; END IF;
 a:=p_from::timestamp AT TIME ZONE 'Asia/Riyadh';
 b:=least((p_to+1)::timestamp AT TIME ZONE 'Asia/Riyadh',now(),
   coalesce((SELECT last_successful_at FROM public.alkhoyool_manychat_sync WHERE account_id='1569714'),now()));
 IF p_filter?'cohort' THEN
   WITH matches AS MATERIALIZED (SELECT r.contact_id,r.message_id source_message_id,r.occurred_at,r.body text,
     r.occurred_at first_inbound_at,r.reply_at,r.reply_author,r.reply_text,r.delay_seconds,
     c.display_name,coalesce(c.phone,c.whatsapp_id) phone,'in'::text direction,'text'::text kind,
     NULL::text author,NULL::text source_error
     FROM alkhoyool_private.whatsapp_insight_cohort(a,b) r
     LEFT JOIN public.alkhoyool_manychat_contacts c ON c.account_id='1569714' AND c.contact_id=r.contact_id
     WHERE (p_filter->>'cohort'='replied' AND reply_at IS NOT NULL) OR (p_filter->>'cohort'='waiting' AND reply_at IS NULL)),
   page AS (SELECT * FROM matches ORDER BY occurred_at DESC,contact_id LIMIT 50 OFFSET p_offset)
   SELECT jsonb_build_object('total',(SELECT count(*) FROM matches),'rows',coalesce((SELECT jsonb_agg(p ORDER BY occurred_at DESC,contact_id) FROM page p),'[]'::jsonb)) INTO result;
 ELSE
   WITH m AS MATERIALIZED (SELECT * FROM alkhoyool_private.whatsapp_insight_messages(a,b)),
   -- Same classification as the report counts, so each number opens exactly its clients.
   origins AS MATERIALIZED (SELECT * FROM alkhoyool_private.whatsapp_contact_origins(a,b)),
   matches AS (SELECT m.* FROM m WHERE direction='in'
     AND (NOT p_filter?'topic' OR CASE WHEN p_filter->>'topic'='other' THEN NOT EXISTS (
       SELECT 1 FROM m all_m WHERE all_m.contact_id=m.contact_id AND (cardinality(all_m.topics)>0 OR cardinality(all_m.projects)>0))
       ELSE (p_filter->>'topic')=ANY(m.topics) END)
     AND (NOT p_filter?'project' OR (p_filter->>'project')=ANY(m.projects))
     AND (NOT p_filter?'clients' OR p_filter->>'clients'='all' OR EXISTS (SELECT 1 FROM origins o
       WHERE o.contact_id=m.contact_id AND CASE p_filter->>'clients'
         WHEN 'new' THEN o.first_in_at>=a
         WHEN 'returning' THEN o.first_in_at<a
         WHEN 'broadcast' THEN o.outreach_at IS NOT NULL
         WHEN 'organic' THEN o.outreach_at IS NULL
         WHEN 'organic_new' THEN o.outreach_at IS NULL AND o.first_in_at>=a
         WHEN 'organic_returning' THEN o.outreach_at IS NULL AND o.first_in_at<a END))),
   representatives AS (SELECT DISTINCT ON(contact_id) * FROM matches ORDER BY contact_id,occurred_at,message_id),
   page AS (SELECT r.contact_id,r.message_id source_message_id,r.occurred_at,r.direction,r.kind,r.author,r.body text,r.source_error,
     c.display_name,coalesce(c.phone,c.whatsapp_id) phone FROM representatives r
     LEFT JOIN public.alkhoyool_manychat_contacts c ON c.account_id='1569714' AND c.contact_id=r.contact_id
     ORDER BY r.occurred_at DESC,r.contact_id LIMIT 50 OFFSET p_offset)
   SELECT jsonb_build_object('total',(SELECT count(*) FROM representatives),'rows',coalesce((SELECT jsonb_agg(p ORDER BY occurred_at DESC,contact_id) FROM page p),'[]'::jsonb)) INTO result;
 END IF;
 RETURN result;
END
$function$;

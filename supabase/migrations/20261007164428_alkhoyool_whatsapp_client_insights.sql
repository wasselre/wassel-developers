-- Customer-oriented reporting only. Read-only, fixed account, caller RLS.
-- Classification v1: observed menu text plus conservative text patterns.
CREATE FUNCTION alkhoyool_private.whatsapp_insight_messages(p_start timestamptz,p_end timestamptz)
RETURNS TABLE(contact_id text,message_id text,occurred_at timestamptz,direction text,kind text,
 human_sender text,author text,source_error text,body text,sales_request boolean,topics text[],projects text[])
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$
 WITH normalized AS (
   SELECT m.*,translate(regexp_replace(lower(coalesce(m.body,'')),'[ـًٌٍَُِّْٰ]','','g'),
     'أإآى٠١٢٣٤٥٦٧٨٩','اااي0123456789') n
   FROM alkhoyool_private.whatsapp_report_messages(p_start,p_end) m
 ), classified AS (
   SELECT n.*, direction='in' AND n !~ '^(العودة|عودة)' AND n !~ '(لا اريد|لا ارغب|لا احتاج|ما ابي|ما ابغي|ما ابغى|do not|don.t|no thanks)'
     AND (n IN ('التحدث مع المبيعات','تحدث مع المبيعات')
       OR n ~ '(ارغب|اريد|ابي|ابغي|ابغى|احتاج|ممكن|لو سمحت|بانتظار|انتظر|اتحدث|اكلم|اتواصل|التحدث|تحدث|تواصل|الاتصال|اتصال|رقم).{0,55}(المبيعات|موظف|مندوب|بشري)'
       OR n ~ '(المبيعات|موظف|مندوب).{0,35}(يتواصل|يكلمني|يتصل|تواصل معي)'
       OR n ~ '(speak|talk|connect|contact|call|want|need).{0,40}(sales|human|agent|representative)') requested
   FROM normalized n
 )
 SELECT contact_id,message_id,occurred_at,direction,kind,human_sender,author,source_error,body,requested,
   CASE WHEN direction='in' AND n !~ '^(العودة|عودة)' THEN array_remove(ARRAY[
     CASE WHEN n ~ '(مشروع|مشاريع|تفاصيل|فلل|شقق|سكينة|ابتاون|سما الخيول|الخيول[[:space:]]+[0-9]+|projects?|details|villas?|apartments?|uptown)' THEN 'projects' END,
     CASE WHEN n ~ '(متاح|متوفر|available|availability)' THEN 'availability' END,
     CASE WHEN n ~ '(سعر|اسعار|تكلف|prices?|cost)' THEN 'price' END,
     CASE WHEN n ~ '(تمويل|اقساط|قسط|دفعة|بنك|mortgage|financ|installment)' THEN 'finance' END,
     CASE WHEN n ~ '(زيار|معاين|visit|viewing)' THEN 'visit' END,
     CASE WHEN n ~ '(صيان|اصلاح|maintenance|repair)' THEN 'maintenance' END,
     CASE WHEN requested THEN 'sales' END
   ],NULL) ELSE ARRAY[]::text[] END,
   CASE WHEN direction='in' THEN
   ARRAY(SELECT DISTINCT 'الخيول '||matched[1] FROM regexp_matches(n,'الخيول[[:space:]]+([0-9]+)','g') matched)
   || array_remove(ARRAY[
     CASE WHEN n ~ 'سكينة' THEN 'سكينة' END,
     CASE WHEN n ~ 'ابتاون[[:space:]]+لايت|uptown[[:space:]]+light' THEN 'أبتاون لايت' END,
     CASE WHEN n ~ 'سما[[:space:]]+الخيول' THEN 'سما الخيول' END,
     CASE WHEN n ~ 'فيلا[[:space:]]*9|villa[[:space:]]*9' THEN 'فيلا 9' END
   ],NULL) ELSE ARRAY[]::text[] END
 FROM classified
$function$;
REVOKE ALL ON FUNCTION alkhoyool_private.whatsapp_insight_messages(timestamptz,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.whatsapp_insight_messages(timestamptz,timestamptz) TO authenticated;

CREATE FUNCTION alkhoyool_private.whatsapp_insight_cohort(p_start timestamptz,p_end timestamptz)
RETURNS TABLE(contact_id text,message_id text,occurred_at timestamptz,body text,
 reply_at timestamptz,reply_author text,reply_text text,delay_seconds numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$
 WITH m AS MATERIALIZED (SELECT * FROM alkhoyool_private.whatsapp_insight_messages(p_start,p_end)),
 requests AS MATERIALIZED (SELECT DISTINCT ON(contact_id) contact_id,message_id,occurred_at,body
   FROM m WHERE sales_request ORDER BY contact_id,occurred_at,message_id),
 humans AS MATERIALIZED (SELECT * FROM m WHERE direction='out' AND human_sender IS NOT NULL AND source_error IS NULL),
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
REVOKE ALL ON FUNCTION alkhoyool_private.whatsapp_insight_cohort(timestamptz,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.whatsapp_insight_cohort(timestamptz,timestamptz) TO authenticated;

CREATE FUNCTION public.alkhoyool_whatsapp_insights(p_from date,p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $function$
DECLARE a timestamptz; b timestamptz; result jsonb;
BEGIN
 IF NOT coalesce(alkhoyool_private.is_foundation_administrator(),false) THEN RAISE EXCEPTION 'REPORT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_from>p_to OR p_to-p_from>3650 THEN RAISE EXCEPTION 'INVALID_RANGE'; END IF;
 a:=p_from::timestamp AT TIME ZONE 'Asia/Riyadh';
 b:=least((p_to+1)::timestamp AT TIME ZONE 'Asia/Riyadh',now(),
   coalesce((SELECT last_successful_at FROM public.alkhoyool_manychat_sync WHERE account_id='1569714'),now()));
 WITH m AS MATERIALIZED (SELECT * FROM alkhoyool_private.whatsapp_insight_messages(a,b)),
 incoming AS (SELECT DISTINCT contact_id FROM m WHERE direction='in'),
 first_seen AS (SELECT i.contact_id,min(i.occurred_at) at FROM public.alkhoyool_manychat_items i
   JOIN incoming c USING(contact_id) WHERE account_id='1569714' AND channel='whatsapp'
     AND item_kind='message' AND direction='in' GROUP BY i.contact_id),
 topics AS (SELECT topic,count(DISTINCT contact_id) clients FROM m
   CROSS JOIN LATERAL unnest(topics) topic WHERE direction='in' GROUP BY topic
   UNION ALL SELECT 'other',count(*) FROM incoming c WHERE NOT EXISTS(
     SELECT 1 FROM m WHERE m.contact_id=c.contact_id AND (cardinality(m.topics)>0 OR cardinality(m.projects)>0))),
 projects AS (SELECT project,count(DISTINCT contact_id) clients FROM m
   CROSS JOIN LATERAL unnest(projects) project WHERE direction='in' GROUP BY project),
 requests AS MATERIALIZED (SELECT * FROM alkhoyool_private.whatsapp_insight_cohort(a,b))
 SELECT jsonb_build_object('from',p_from,'to',p_to,'generated_at',now(),
   'history',(SELECT jsonb_build_object('first_at',min(occurred_at),'last_at',max(occurred_at),
     'last_import_at',(SELECT last_successful_at FROM public.alkhoyool_manychat_sync WHERE account_id='1569714'),
     'complete',coalesce((SELECT retained_history_complete AND source_inventory_terminal FROM public.alkhoyool_manychat_sync WHERE account_id='1569714'),false),'cutoff',b)
     FROM public.alkhoyool_manychat_items WHERE account_id='1569714' AND channel='whatsapp' AND item_kind='message'),
   'clients',(SELECT jsonb_build_object('total',count(*),'new',count(*) FILTER(WHERE at>=a),
     'returning',count(*) FILTER(WHERE at<a)) FROM first_seen),
   'topics',coalesce((SELECT jsonb_agg(t ORDER BY clients DESC,topic) FROM topics t WHERE clients>0),'[]'::jsonb),
   'projects',coalesce((SELECT jsonb_agg(p ORDER BY clients DESC,project) FROM projects p),'[]'::jsonb),
   'requests',(SELECT jsonb_build_object('clients',count(*),'answered',count(reply_at),
     'waiting',count(*) FILTER(WHERE reply_at IS NULL),'average_seconds',avg(delay_seconds),
     'median_seconds',percentile_cont(0.5) WITHIN GROUP(ORDER BY delay_seconds)) FROM requests)) INTO result;
 RETURN result;
END
$function$;
REVOKE ALL ON FUNCTION public.alkhoyool_whatsapp_insights(date,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.alkhoyool_whatsapp_insights(date,date) TO authenticated;

CREATE FUNCTION public.alkhoyool_whatsapp_insight_evidence(p_from date,p_to date,p_filter jsonb DEFAULT '{}',p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $function$
DECLARE a timestamptz; b timestamptz; result jsonb;
BEGIN
 IF NOT coalesce(alkhoyool_private.is_foundation_administrator(),false) THEN RAISE EXCEPTION 'REPORT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_from>p_to OR p_to-p_from>3650 OR p_offset IS NULL OR p_offset<0 OR p_offset>1000000
   OR p_filter IS NULL OR jsonb_typeof(p_filter)<>'object' THEN RAISE EXCEPTION 'INVALID_RANGE'; END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_filter))<>1
   OR (NOT p_filter ?| ARRAY['clients','topic','project','cohort'])
   OR (p_filter?'clients' AND coalesce(p_filter->>'clients','') NOT IN('all','new','returning'))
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
   matches AS (SELECT m.* FROM m WHERE direction='in'
     AND (NOT p_filter?'topic' OR CASE WHEN p_filter->>'topic'='other' THEN NOT EXISTS (
       SELECT 1 FROM m all_m WHERE all_m.contact_id=m.contact_id AND (cardinality(all_m.topics)>0 OR cardinality(all_m.projects)>0))
       ELSE (p_filter->>'topic')=ANY(m.topics) END)
     AND (NOT p_filter?'project' OR (p_filter->>'project')=ANY(m.projects))
     AND (NOT p_filter?'clients' OR p_filter->>'clients'='all'
       OR (p_filter->>'clients'='new' AND NOT EXISTS (SELECT 1 FROM public.alkhoyool_manychat_items i
         WHERE i.account_id='1569714' AND i.contact_id=m.contact_id AND i.channel='whatsapp'
           AND i.item_kind='message' AND i.direction='in' AND i.occurred_at<a))
       OR (p_filter->>'clients'='returning' AND EXISTS (SELECT 1 FROM public.alkhoyool_manychat_items i
         WHERE i.account_id='1569714' AND i.contact_id=m.contact_id AND i.channel='whatsapp'
           AND i.item_kind='message' AND i.direction='in' AND i.occurred_at<a)))),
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
REVOKE ALL ON FUNCTION public.alkhoyool_whatsapp_insight_evidence(date,date,jsonb,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.alkhoyool_whatsapp_insight_evidence(date,date,jsonb,integer) TO authenticated;

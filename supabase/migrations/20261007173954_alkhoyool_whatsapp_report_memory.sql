-- Forward correction: discard native JSON before sorting message parts.
-- Bound per-operation memory for administrator reports, without changing
-- global database settings, caller permissions or retained source records.
CREATE OR REPLACE FUNCTION alkhoyool_private.whatsapp_report_messages(p_start timestamptz,p_end timestamptz)
RETURNS TABLE(contact_id text,message_id text,occurred_at timestamptz,direction text,
 kind text,human_sender text,author text,bot boolean,source_error text,body text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' SET work_mem='64MB' AS $function$
 SELECT p.contact_id,p.message_id,min(p.occurred_at),min(p.direction),min(p.kind),
   max(p.human_sender),max(p.author),bool_or(p.bot),max(p.source_error),
   string_agg(p.body,E'\n' ORDER BY p.part_index,p.source_key)
 FROM (
   SELECT i.contact_id,coalesce(nullif(i.source_message_id,''),i.source_key) message_id,
     i.occurred_at,i.direction,coalesce(nullif(i.payload->>'kind',''),'unknown') kind,
     CASE WHEN i.direction='out' AND i.payload->>'bot'='false'
       THEN nullif(i.payload->'senderSource'->>'user_id','') END human_sender,
     nullif(i.payload->>'authorLabel','') author,i.payload->>'bot'='true' bot,
     nullif(i.payload->'model'->>'error_code','') source_error,
     i.text_content body,i.part_index,i.source_key
   FROM public.alkhoyool_manychat_items i
   WHERE i.account_id='1569714' AND i.channel='whatsapp' AND i.item_kind='message'
     AND i.occurred_at>=p_start AND i.occurred_at<p_end
   -- Prevent flattening from carrying large source payloads into the sort.
   OFFSET 0
 ) p GROUP BY p.contact_id,p.message_id
$function$;
ALTER FUNCTION public.alkhoyool_whatsapp_report(date,date) SET work_mem='64MB';
ALTER FUNCTION public.alkhoyool_whatsapp_evidence(date,date,jsonb,integer) SET work_mem='64MB';
ALTER FUNCTION public.alkhoyool_whatsapp_insights(date,date) SET work_mem='64MB';
ALTER FUNCTION public.alkhoyool_whatsapp_insight_evidence(date,date,jsonb,integer) SET work_mem='64MB';

-- Customer-oriented reporting only. Read-only, fixed account, caller RLS.
-- Classification v1: observed menu text plus conservative text patterns.
CREATE OR REPLACE FUNCTION alkhoyool_private.whatsapp_insight_messages(p_start timestamptz,p_end timestamptz)
RETURNS TABLE(contact_id text,message_id text,occurred_at timestamptz,direction text,kind text,
 human_sender text,author text,source_error text,body text,sales_request boolean,topics text[],projects text[])
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$
 WITH normalized AS MATERIALIZED (
   SELECT m.*,translate(regexp_replace(lower(coalesce(m.body,'')),'[ـًٌٍَُِّْٰ]','','g'),
     'أإآى٠١٢٣٤٥٦٧٨٩','اااي0123456789') n
   FROM alkhoyool_private.whatsapp_report_messages(p_start,p_end) m
 ), classified AS MATERIALIZED (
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

ALTER FUNCTION alkhoyool_private.whatsapp_insight_messages(timestamptz,timestamptz) ROWS 200000;
ALTER FUNCTION alkhoyool_private.whatsapp_report_messages(timestamptz,timestamptz) ROWS 200000;
CREATE INDEX alkhoyool_manychat_items_first_incoming ON public.alkhoyool_manychat_items(account_id,contact_id,occurred_at) WHERE channel='whatsapp' AND item_kind='message' AND direction='in';

-- Reuse classified messages for reply timing instead of a second full scan.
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
 first_seen AS (SELECT i.contact_id,min(i.occurred_at) at FROM public.alkhoyool_manychat_items i
   JOIN incoming c USING(contact_id) WHERE account_id='1569714' AND channel='whatsapp'
     AND item_kind='message' AND direction='in' GROUP BY i.contact_id),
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

ALTER FUNCTION public.alkhoyool_whatsapp_insight_evidence(date,date,jsonb,integer) SET statement_timeout='30s';

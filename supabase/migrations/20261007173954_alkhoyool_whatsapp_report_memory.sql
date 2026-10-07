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

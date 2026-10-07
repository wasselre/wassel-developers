-- Read-only reporting on the independently imported ManyChat account.
-- Caller privileges and the existing mirror RLS remain authoritative.
-- No operational writes, providers, workers, triggers or schedules.
CREATE INDEX alkhoyool_manychat_items_report_time ON public.alkhoyool_manychat_items(account_id,occurred_at) WHERE channel='whatsapp' AND item_kind='message';

CREATE FUNCTION alkhoyool_private.whatsapp_report_messages(p_start timestamptz,p_end timestamptz)
RETURNS TABLE(contact_id text, message_id text, occurred_at timestamptz, direction text,
  kind text, human_sender text, author text, bot boolean, source_error text, body text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $function$
  SELECT i.contact_id, coalesce(nullif(i.source_message_id,''),i.source_key), min(i.occurred_at), min(i.direction),
    min(coalesce(nullif(i.payload->>'kind',''),'unknown')),
    max(CASE WHEN i.direction='out' AND i.payload->>'bot'='false'
      THEN nullif(i.payload->'senderSource'->>'user_id','') END),
    max(nullif(i.payload->>'authorLabel','')), bool_or(i.payload->>'bot'='true'),
    max(nullif(i.payload->'model'->>'error_code','')), string_agg(i.text_content,E'\n' ORDER BY i.part_index,i.source_key)
  FROM public.alkhoyool_manychat_items i
  WHERE i.account_id='1569714' AND i.channel='whatsapp' AND i.item_kind='message' AND i.occurred_at >= p_start AND i.occurred_at < p_end
  GROUP BY i.contact_id, coalesce(nullif(i.source_message_id,''),i.source_key)
$function$;
REVOKE ALL ON FUNCTION alkhoyool_private.whatsapp_report_messages(timestamptz,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.whatsapp_report_messages(timestamptz,timestamptz) TO authenticated;

CREATE FUNCTION alkhoyool_private.whatsapp_report_cohorts(p_start timestamptz,p_end timestamptz)
RETURNS TABLE(contact_id text, first_inbound_at timestamptz, reply_at timestamptz, delay_seconds numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $function$
  -- One cohort per contact: first incoming message IN the selected period,
  -- then its first explicitly identified team message before period end.
  -- Exclude every source error code conservatively; no delivery inference.
  WITH m AS MATERIALIZED (SELECT * FROM alkhoyool_private.whatsapp_report_messages(p_start,p_end)),
  incoming AS (SELECT contact_id,min(occurred_at) at FROM m WHERE direction='in' AND occurred_at>=p_start GROUP BY contact_id)
  SELECT i.contact_id,i.at,min(m.occurred_at),extract(epoch FROM min(m.occurred_at)-i.at)
  FROM incoming i LEFT JOIN m ON m.contact_id=i.contact_id AND m.direction='out'
    AND m.human_sender IS NOT NULL AND m.source_error IS NULL AND m.occurred_at>i.at
  GROUP BY i.contact_id,i.at
$function$;
REVOKE ALL ON FUNCTION alkhoyool_private.whatsapp_report_cohorts(timestamptz,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.whatsapp_report_cohorts(timestamptz,timestamptz) TO authenticated;

CREATE FUNCTION public.alkhoyool_whatsapp_report(p_from date,p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $function$
DECLARE result jsonb; a timestamptz; b timestamptz;
BEGIN
  IF NOT coalesce(alkhoyool_private.is_foundation_administrator(),false) THEN RAISE EXCEPTION 'REPORT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from>p_to OR p_to-p_from>3650 THEN RAISE EXCEPTION 'INVALID_RANGE'; END IF;
  a:=p_from::timestamp AT TIME ZONE 'Asia/Riyadh'; b:=(p_to+1)::timestamp AT TIME ZONE 'Asia/Riyadh';
  WITH m AS MATERIALIZED (SELECT * FROM alkhoyool_private.whatsapp_report_messages(a,b) WHERE occurred_at>=a),
  cohorts AS MATERIALIZED (SELECT * FROM alkhoyool_private.whatsapp_report_cohorts(a,b)),
  days AS (SELECT (occurred_at AT TIME ZONE 'Asia/Riyadh')::date AS "day",
    count(*) FILTER(WHERE direction='in') received,count(*) FILTER(WHERE direction='out') sent FROM m GROUP BY 1),
  hours AS (SELECT extract(hour FROM occurred_at AT TIME ZONE 'Asia/Riyadh')::int AS "hour",
    count(*) FILTER(WHERE direction='in') received,count(*) FILTER(WHERE direction='out') sent FROM m GROUP BY 1),
  kinds AS (SELECT kind,count(*) FILTER(WHERE direction='in') received,count(*) FILTER(WHERE direction='out') sent FROM m GROUP BY 1),
  senders AS (SELECT human_sender id,coalesce(max(author),human_sender) name,count(*) messages,count(distinct contact_id) contacts
    FROM m WHERE direction='out' AND human_sender IS NOT NULL GROUP BY 1)
  SELECT jsonb_build_object('from',p_from,'to',p_to,'generated_at',now(),
    'history',(SELECT jsonb_build_object('first_at',min(occurred_at),'last_at',max(occurred_at),
      'last_import_at',(SELECT last_successful_at FROM public.alkhoyool_manychat_sync WHERE account_id='1569714'),
      'complete',coalesce((SELECT retained_history_complete AND source_inventory_terminal FROM public.alkhoyool_manychat_sync WHERE account_id='1569714'),false),
      'contacts',(SELECT count(*) FROM public.alkhoyool_manychat_contacts WHERE account_id='1569714'))
      FROM public.alkhoyool_manychat_items WHERE account_id='1569714' AND channel='whatsapp' AND item_kind='message'),
    'totals',(SELECT jsonb_build_object('received',count(*) FILTER(WHERE direction='in'),'sent',count(*) FILTER(WHERE direction='out'),
      'active_contacts',count(distinct contact_id),'receiving_contacts',count(distinct contact_id) FILTER(WHERE direction='in'),
      'sending_contacts',count(distinct contact_id) FILTER(WHERE direction='out'),
      'human_sent',count(*) FILTER(WHERE direction='out' AND human_sender IS NOT NULL),
      'bot_sent',count(*) FILTER(WHERE direction='out' AND human_sender IS NULL AND bot),
      'unattributed_sent',count(*) FILTER(WHERE direction='out' AND human_sender IS NULL AND NOT coalesce(bot,false)),
      'source_errors',count(*) FILTER(WHERE source_error IS NOT NULL)) FROM m),
    'replies',(SELECT jsonb_build_object('inbound_contacts',count(*),'replied_contacts',count(reply_at),
      'waiting_contacts',count(*) FILTER(WHERE reply_at IS NULL),'mean_seconds',avg(delay_seconds),
      'median_seconds',percentile_cont(0.5) WITHIN GROUP(ORDER BY delay_seconds)) FROM cohorts),
    'daily',coalesce((SELECT jsonb_agg(d ORDER BY "day") FROM days d),'[]'::jsonb),
    'hourly',coalesce((SELECT jsonb_agg(h ORDER BY "hour") FROM hours h),'[]'::jsonb),
    'kinds',coalesce((SELECT jsonb_agg(k ORDER BY received+sent DESC,kind) FROM kinds k),'[]'::jsonb),
    'senders',coalesce((SELECT jsonb_agg(s ORDER BY messages DESC,id) FROM senders s),'[]'::jsonb)) INTO result;
  RETURN result;
END
$function$;
REVOKE ALL ON FUNCTION public.alkhoyool_whatsapp_report(date,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.alkhoyool_whatsapp_report(date,date) TO authenticated;

CREATE FUNCTION public.alkhoyool_whatsapp_evidence(p_from date,p_to date,p_filter jsonb DEFAULT '{}',p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $function$
DECLARE result jsonb; a timestamptz; b timestamptz; cohort text;
BEGIN
  IF NOT coalesce(alkhoyool_private.is_foundation_administrator(),false) THEN RAISE EXCEPTION 'REPORT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from>p_to OR p_to-p_from>3650 OR p_offset<0 OR p_offset>1000000
    OR p_filter IS NULL OR jsonb_typeof(p_filter)<>'object' THEN RAISE EXCEPTION 'INVALID_RANGE'; END IF;
  a:=p_from::timestamp AT TIME ZONE 'Asia/Riyadh'; b:=(p_to+1)::timestamp AT TIME ZONE 'Asia/Riyadh'; cohort:=p_filter->>'cohort';
  IF cohort IS NOT NULL AND cohort NOT IN ('replied','waiting') THEN RAISE EXCEPTION 'INVALID_FILTER'; END IF;
  IF cohort IS NOT NULL THEN
    WITH matches AS MATERIALIZED (SELECT r.*,c.display_name,coalesce(c.phone,c.whatsapp_id) phone,
      ''::text source_message_id,r.first_inbound_at occurred_at,'in'::text direction,'cohort'::text kind,
      NULL::text author,''::text text,NULL::text source_error
      FROM alkhoyool_private.whatsapp_report_cohorts(a,b) r
      JOIN public.alkhoyool_manychat_contacts c ON c.account_id='1569714' AND c.contact_id=r.contact_id
      WHERE (cohort='replied' AND reply_at IS NOT NULL) OR (cohort='waiting' AND reply_at IS NULL)),
    page AS (SELECT * FROM matches ORDER BY first_inbound_at DESC,contact_id LIMIT 50 OFFSET p_offset)
    SELECT jsonb_build_object('total',(SELECT count(*) FROM matches),'rows',coalesce((SELECT jsonb_agg(p) FROM page p),'[]'::jsonb)) INTO result;
  ELSE
    WITH matches AS MATERIALIZED (SELECT m.contact_id,c.display_name,coalesce(c.phone,c.whatsapp_id) phone,m.message_id source_message_id,
      m.occurred_at,m.direction,m.kind,m.author,m.body text,m.source_error
      FROM alkhoyool_private.whatsapp_report_messages(a,b) m
      JOIN public.alkhoyool_manychat_contacts c ON c.account_id='1569714' AND c.contact_id=m.contact_id
      WHERE m.occurred_at>=a
        AND (NOT p_filter?'direction' OR m.direction=p_filter->>'direction')
        AND (NOT p_filter?'kind' OR m.kind=p_filter->>'kind')
        AND (NOT p_filter?'day' OR (m.occurred_at AT TIME ZONE 'Asia/Riyadh')::date::text=p_filter->>'day')
        AND (NOT p_filter?'hour' OR extract(hour FROM m.occurred_at AT TIME ZONE 'Asia/Riyadh')::text=p_filter->>'hour')
        AND (NOT p_filter?'sender' OR CASE p_filter->>'sender'
          WHEN '__human' THEN m.human_sender IS NOT NULL WHEN '__bot' THEN m.human_sender IS NULL AND coalesce(m.bot,false)
          WHEN '__unknown' THEN m.human_sender IS NULL AND NOT coalesce(m.bot,false)
          WHEN '__error' THEN m.source_error IS NOT NULL ELSE m.human_sender=p_filter->>'sender' END)),
    contact_rows AS (SELECT DISTINCT ON(contact_id) * FROM matches ORDER BY contact_id,occurred_at DESC,source_message_id),
    selected AS (SELECT * FROM matches WHERE coalesce(p_filter->>'contacts','false')<>'true'
      UNION ALL SELECT * FROM contact_rows WHERE p_filter->>'contacts'='true'),
    page AS (SELECT * FROM selected ORDER BY occurred_at DESC,contact_id,source_message_id LIMIT 50 OFFSET p_offset)
    SELECT jsonb_build_object('total',(SELECT count(*) FROM selected),'rows',coalesce((SELECT jsonb_agg(p) FROM page p),'[]'::jsonb)) INTO result;
  END IF;
  RETURN result;
END
$function$;
REVOKE ALL ON FUNCTION public.alkhoyool_whatsapp_evidence(date,date,jsonb,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.alkhoyool_whatsapp_evidence(date,date,jsonb,integer) TO authenticated;

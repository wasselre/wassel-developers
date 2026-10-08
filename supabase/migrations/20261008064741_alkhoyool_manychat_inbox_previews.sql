-- Latest actual message previews; same reviewed administrator boundary and filters.
-- Uses the existing account/contact/history index. No data or grants change.
CREATE OR REPLACE FUNCTION alkhoyool_private.manychat_inbox_list(p_offset integer DEFAULT 0,p_search text DEFAULT '',p_state text DEFAULT 'all',p_kind text DEFAULT 'all') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT alkhoyool_private.is_foundation_administrator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
  IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 OR p_search IS NULL OR length(p_search)>100 OR p_state IS NULL OR p_state NOT IN ('all','open','closed') OR p_kind IS NULL OR p_kind NOT IN ('all','clients','other') THEN RAISE EXCEPTION 'invalid_inbox_filter'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY page.last_message_at DESC NULLS LAST,page.contact_id),'[]'::jsonb) INTO result FROM (
    SELECT c.*,l.client_id,coalesce(r.data->>'client_name',r.data->>'name') client_name, message.occurred_at last_message_at,
      CASE WHEN message.source_key IS NULL THEN NULL ELSE jsonb_build_object('text',message.text_content,'at',message.occurred_at,'direction',message.direction,'kind',message.payload->>'kind') END last_message,
      CASE WHEN s.state='closed' AND coalesce(latest.sort_id,0)<=s.closed_inbound_sort THEN 'closed' ELSE 'open' END inbox_state
    FROM public.alkhoyool_manychat_contacts c
    LEFT JOIN public.alkhoyool_manychat_inbox s ON s.account_id=c.account_id AND s.contact_id=c.contact_id
    LEFT JOIN public.alkhoyool_manychat_client_links l ON l.account_id=c.account_id AND l.contact_id=c.contact_id
    LEFT JOIN public.records r ON r.id=l.client_id
    LEFT JOIN LATERAL (SELECT sort_id FROM public.alkhoyool_manychat_items i WHERE i.account_id=c.account_id AND i.contact_id=c.contact_id AND i.item_kind='message' AND i.direction='in' ORDER BY sort_id DESC LIMIT 1) latest ON true
    LEFT JOIN LATERAL (SELECT source_key,text_content,occurred_at,direction,payload FROM public.alkhoyool_manychat_items i WHERE i.account_id=c.account_id AND i.contact_id=c.contact_id AND i.item_kind='message' ORDER BY sort_id DESC,part_index DESC,source_key DESC LIMIT 1) message ON true
    WHERE c.account_id='1569714'
      AND (p_search='' OR strpos(lower(coalesce(c.display_name,'')||' '||coalesce(c.phone,'')||' '||coalesce(c.whatsapp_id,'')||' '||coalesce(r.data->>'client_name',r.data->>'name','')||' '||coalesce(message.text_content,'')),lower(btrim(p_search)))>0)
      AND (p_kind='all' OR (p_kind='clients' AND l.client_id IS NOT NULL) OR (p_kind='other' AND l.client_id IS NULL))
      AND (p_state='all' OR p_state=CASE WHEN s.state='closed' AND coalesce(latest.sort_id,0)<=s.closed_inbound_sort THEN 'closed' ELSE 'open' END)
    ORDER BY message.occurred_at DESC NULLS LAST,c.contact_id OFFSET p_offset LIMIT 60
  ) page;
  RETURN result;
END $$;


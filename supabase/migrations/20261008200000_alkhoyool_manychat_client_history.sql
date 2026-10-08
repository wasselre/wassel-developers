-- Read-only ManyChat history for one CRM client, for anyone allowed to see that
-- client's conversations (the same rule as in-app chats: conversations.view).
-- Table policies stay administrator-only; access is checked once per call.
-- No sends, inbox state changes, link changes or source payload edits.
CREATE FUNCTION alkhoyool_private.manychat_client_history_access(p_client uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT auth.uid() IS NOT NULL AND p_client IS NOT NULL AND (
    alkhoyool_private.is_foundation_administrator()
    OR (alkhoyool_private.sales_member() AND alkhoyool_private.sales_client_scope(p_client, 'conversations.view')))
$$;

CREATE FUNCTION alkhoyool_private.manychat_client_contacts(p_client uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT alkhoyool_private.manychat_client_history_access(p_client) THEN RAISE EXCEPTION 'not_authorized'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('account_id',c.account_id,'contact_id',c.contact_id,'display_name',c.display_name,
      'phone',c.phone,'whatsapp_id',c.whatsapp_id,'last_activity_at',c.last_activity_at,'history_complete',c.history_complete)
      ORDER BY c.last_activity_at DESC NULLS LAST, c.contact_id)
    FROM public.alkhoyool_manychat_client_links l
    JOIN public.alkhoyool_manychat_contacts c ON c.account_id=l.account_id AND c.contact_id=l.contact_id
    WHERE l.account_id='1569714' AND l.client_id=p_client), '[]'::jsonb);
END $$;

-- Pages of 61 newest-first items (60 shown, one to detect more), keyed by the
-- mirror's (sort_id, part_index, source_key) cursor.
CREATE FUNCTION alkhoyool_private.manychat_client_items(p_client uuid, p_contact text, p_sort bigint DEFAULT NULL, p_part integer DEFAULT NULL, p_key text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT alkhoyool_private.manychat_client_history_access(p_client) THEN RAISE EXCEPTION 'not_authorized'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.alkhoyool_manychat_client_links
                 WHERE account_id='1569714' AND contact_id=p_contact AND client_id=p_client) THEN RAISE EXCEPTION 'contact_unavailable'; END IF;
  IF num_nonnulls(p_sort, p_part, p_key) NOT IN (0, 3) THEN RAISE EXCEPTION 'invalid_cursor'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.sort_id DESC, x.part_index DESC, x.source_key DESC) FROM (
      SELECT i.contact_id, i.channel, i.source_key, i.item_kind, i.direction, i.sort_id, i.part_index, i.occurred_at, i.text_content, i.payload
      FROM public.alkhoyool_manychat_items i
      WHERE i.account_id='1569714' AND i.contact_id=p_contact
        AND (p_sort IS NULL OR (i.sort_id, i.part_index, i.source_key) < (p_sort, p_part, p_key))
      ORDER BY i.sort_id DESC, i.part_index DESC, i.source_key DESC LIMIT 61) x), '[]'::jsonb);
END $$;

CREATE FUNCTION public.alkhoyool_manychat_client_contacts(p_client uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT alkhoyool_private.manychat_client_contacts(p_client) $$;
CREATE FUNCTION public.alkhoyool_manychat_client_items(p_client uuid, p_contact text, p_sort bigint DEFAULT NULL, p_part integer DEFAULT NULL, p_key text DEFAULT NULL) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT alkhoyool_private.manychat_client_items(p_client, p_contact, p_sort, p_part, p_key) $$;

REVOKE ALL ON FUNCTION alkhoyool_private.manychat_client_history_access(uuid), alkhoyool_private.manychat_client_contacts(uuid),
  alkhoyool_private.manychat_client_items(uuid,text,bigint,integer,text), public.alkhoyool_manychat_client_contacts(uuid),
  public.alkhoyool_manychat_client_items(uuid,text,bigint,integer,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION alkhoyool_private.manychat_client_history_access(uuid), alkhoyool_private.manychat_client_contacts(uuid),
  alkhoyool_private.manychat_client_items(uuid,text,bigint,integer,text), public.alkhoyool_manychat_client_contacts(uuid),
  public.alkhoyool_manychat_client_items(uuid,text,bigint,integer,text) TO authenticated;

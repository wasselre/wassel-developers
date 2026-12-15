-- The conversation view for someone who opens client chats without reading the client (coordinator, 16 Dec 2026).
--
-- The WhatsApp workspace's inbox key (20261225300000) opens a client's chat by itself, but not the client record, so
-- the conversation showed the chat's own name and offered to add the customer as a new client or contact. The view
-- now asks app_whatsapp_chat_client(id) about the chat's linked client: its name, and nothing else. It answers only
-- for a live client a chat links to, within the person's inbox or Sales chat scope (as app_whatsapp_chat_clients,
-- 20261228100000), and returns no row otherwise. It grants no client access: the client's page, details, follow-ups
-- and edits still follow Sales `clients.*`.

CREATE OR REPLACE FUNCTION public.app_whatsapp_chat_client(p_client text)
RETURNS TABLE (client_id text, client_name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
#variable_conflict use_column
DECLARE wanted text := lower(p_client);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501'; END IF;
  IF wanted IS NULL OR wanted !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN; END IF;
  -- Only a client a chat links to.
  IF NOT EXISTS (
    SELECT 1 FROM public.records ch JOIN public.models m ON m.id = ch.model_id AND m.name = 'chats'
     WHERE app_private.sales_id(ch.data->'client_link') = wanted
  ) THEN RETURN; END IF;
  -- Within the person's inbox or Sales chat scope.
  IF NOT (app_private.wa_inbox_all() OR app_private.sales_scope_all('conversations.view')
          OR wanted IN (SELECT app_private.wa_inbox_client_ids())
          OR wanted IN (SELECT app_private.sales_scope_client_ids('conversations.view'))) THEN RETURN; END IF;
  RETURN QUERY
    SELECT c.id::text, nullif(btrim(coalesce(c.data->>'client_name', c.data->>'name', '')), '')
      FROM public.records c JOIN public.models m ON m.id = c.model_id AND m.name = 'clients'
     WHERE c.id = wanted::uuid;
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_chat_client(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_chat_client(text) TO authenticated, service_role;

-- WhatsApp inbox leftovers (coordinator, 16 Dec 2026).
--
-- 1. A person who opens client chats without reading every client (the WhatsApp workspace's inbox key, 20261225300000)
--    never loads those clients or their follow-ups, so the list could not say which linked client still exists or is
--    waiting on the customer. app_whatsapp_chat_clients answers exactly that for the chats the person already sees:
--    for each asked client id, whether it is a live client and whether its WhatsApp follow-up waits on the customer.
--    It returns no client data and grants nothing: it answers only for clients a chat links to, within the person's
--    inbox or Sales chat scope. A request over 1000 ids is refused, never cut: the list sends batches, and an id the
--    server did not consider must never read as a deleted client (review M1/BW-1).
-- 2. The line owner picker read the whole Sales workspace configuration (app_access_workspace, workspace settings
--    access), so a holder of Sales `lines.assign` without settings access got 403 and saw "No owner" on every line.
--    app_whatsapp_line_owner_choices returns only the people app_whatsapp_line_owner_save accepts (active members of
--    the Sales workspace whose user is active), behind the same `lines.assign` key.

CREATE OR REPLACE FUNCTION public.app_whatsapp_chat_clients(p_ids text[])
RETURNS TABLE (client_id text, waiting boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
#variable_conflict use_column
DECLARE inbox_all boolean := app_private.wa_inbox_all(); sales_all boolean := app_private.sales_scope_all('conversations.view');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501'; END IF;
  IF cardinality(p_ids) > 1000 THEN RAISE EXCEPTION 'At most 1000 clients per request' USING ERRCODE = '22023'; END IF;
  RETURN QUERY
  WITH asked AS (
    SELECT DISTINCT lower(x) AS id FROM unnest(coalesce(p_ids, '{}'::text[])) x
     WHERE x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ), linked AS (
    -- Only clients a chat links to: never a question about any client id (review BW-3).
    SELECT DISTINCT app_private.sales_id(ch.data->'client_link') AS id
      FROM public.records ch JOIN public.models m ON m.id = ch.model_id AND m.name = 'chats'
     WHERE app_private.sales_id(ch.data->'client_link') IN (SELECT id FROM asked)
  ), allowed AS (
    SELECT l.id FROM linked l
     WHERE inbox_all OR sales_all
        OR l.id IN (SELECT app_private.wa_inbox_client_ids())
        OR l.id IN (SELECT app_private.sales_scope_client_ids('conversations.view'))
  ), live AS (
    SELECT c.id::text AS id FROM public.records c JOIN public.models m ON m.id = c.model_id AND m.name = 'clients'
     WHERE c.id = ANY (ARRAY(SELECT id::uuid FROM allowed))
  ), waiting AS (
    -- As the chat list reads it: an open follow-up whose WhatsApp state waits on the customer.
    SELECT DISTINCT app_private.sales_id(f.data->'client_id') AS id
      FROM public.records f JOIN public.models m ON m.id = f.model_id AND m.name = 'followups'
     WHERE f.data->>'whatsapp_state' = 'message_sent_waiting_response'
       AND coalesce(nullif(f.data->>'followup_status', ''), 'open') NOT IN ('completed', 'cancelled', 'skipped')
       AND app_private.sales_id(f.data->'client_id') IN (SELECT id FROM live)
  )
  SELECT l.id, EXISTS (SELECT 1 FROM waiting w WHERE w.id = l.id) FROM live l;
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_chat_clients(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_chat_clients(text[]) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.app_whatsapp_line_owner_choices()
RETURNS TABLE (user_id uuid, name_en text, name_ar text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
#variable_conflict use_column
DECLARE ws uuid := app_private.workspace_of_kind('sales');
BEGIN
  IF NOT app_private.has('sales', 'lines.assign') THEN RAISE EXCEPTION 'Sales manager required' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
    SELECT u.id, u.name_en::text, u.name_ar::text
      FROM public.app_workspace_members m JOIN public.users u ON u.id = m.user_id AND u.is_active
     WHERE m.workspace_id = ws AND m.status = 'active'
     ORDER BY coalesce(u.name_en, u.name_ar);
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_line_owner_choices() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_owner_choices() TO authenticated, service_role;

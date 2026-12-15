-- «تحويل لفريق التأجير»: a person in Sales sends a renting enquiry to Property Management by hand
-- (shared unit, spec section 5; docs/shared-unit.md, Inquiries).
--
-- The WhatsApp assistant already routes "buy or rent" by itself (app_inquiry_route_agent). This is the
-- same routing for staff, from a chat or from a client's record:
--   * its own Sales key, `clients.route_rent`, in the Property Management module, so only a company that
--     has Property Management offers it; seeded to the Sales roles that answer chats or edit clients;
--   * from a chat: the chat must be one the person can open; its phone and its linked client go along;
--   * from a client: the client must be one the person sees (clients.view, own / team / all);
--   * the routing itself is app_private.inquiry_route: the same person record, one open enquiry per
--     person in «التأجير والعقود», reused when it is still open.
-- Backward compatible: one new key, one new function; nothing existing changes.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- permission
DO $perm$
BEGIN
  INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
    ('clients.route_rent', 'sales', false, false, 'Send a renting enquiry to the leasing team', 'تحويل استفسار الإيجار إلى فريق التأجير', 202)
  ON CONFLICT (key) DO NOTHING;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = 'public.app_permission_catalog'::regclass AND attname = 'module' AND attnum > 0 AND NOT attisdropped) THEN
    EXECUTE $m$UPDATE public.app_permission_catalog SET module = 'property' WHERE key = 'clients.route_rent' AND module IS NULL$m$;
  END IF;
  -- New: to the roles that talk to the people who ask (they answer chats or edit clients).
  INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
  SELECT DISTINCT p.role_id, 'clients.route_rent', 'all'
    FROM public.app_workspace_role_permissions p
    JOIN public.app_workspace_roles r ON r.id = p.role_id
    JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'sales'
   WHERE p.permission_key IN ('conversations.send', 'clients.edit')
  ON CONFLICT DO NOTHING;
END $perm$;

-- ---------------------------------------------------------------- the action
-- p_from 'chat' (a chat record's id) or 'client' (a client record's id). p_name: the person's name when the
-- chat has no client (a renter usually has none); p_note: what they asked for.
CREATE FUNCTION public.app_inquiry_route_to_leasing(p_from text, p_ref uuid, p_name text DEFAULT NULL, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); r public.records; client uuid; phone_ text; wid text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT (app_private.is_foundation_administrator() OR app_private.has('sales', 'clients.route_rent')) THEN
    RAISE EXCEPTION 'permission_required: clients.route_rent' USING ERRCODE = 'WS403';
  END IF;
  IF NOT app_private.module_on('property') OR app_private.pm_ws() IS NULL THEN
    RAISE EXCEPTION 'no_property_workspace: Renting needs the Property Management workspace' USING ERRCODE = 'WS409';
  END IF;

  IF p_from = 'chat' THEN
    SELECT rec.* INTO r FROM public.records rec JOIN public.models m ON m.id = rec.model_id AND m.name = 'chats' WHERE rec.id = p_ref;
    IF r.id IS NULL OR NOT app_private.record_allowed('view', 'chats', r.id, r.data, r.created_by_user_id) THEN
      RAISE EXCEPTION 'chat_not_found: This conversation is not available to you' USING ERRCODE = 'WS404';
    END IF;
    wid := r.data->>'wid';
    phone_ := coalesce(nullif(r.data->>'phone', ''), substring(wid FROM '^(\d{6,15})@(?:c\.us|s\.whatsapp\.net)$'));
    client := app_private.lz_uuid(r.data->>'client_link');
    -- A linked client the person does not see stays out; the phone still finds the same person.
    IF client IS NOT NULL AND NOT coalesce(app_private.sales_client_scope(client, 'clients.view'), false) THEN client := NULL; END IF;
    IF phone_ IS NULL AND client IS NULL THEN
      RAISE EXCEPTION 'no_phone: This conversation has no number to reach the person on' USING ERRCODE = 'WS422';
    END IF;
    RETURN app_private.inquiry_route('rent',
      jsonb_build_object('client_id', client, 'phone', phone_, 'name', coalesce(nullif(btrim(p_name), ''), nullif(r.data->>'name', ''))),
      NULL, 'whatsapp', p_note, me);
  ELSIF p_from = 'client' THEN
    IF NOT app_private.unit_model_is(p_ref, 'clients') OR NOT coalesce(app_private.sales_client_scope(p_ref, 'clients.view'), false) THEN
      RAISE EXCEPTION 'client_out_of_scope: This client is not one of yours' USING ERRCODE = 'WS403';
    END IF;
    RETURN app_private.inquiry_route('rent', jsonb_build_object('client_id', p_ref, 'name', nullif(btrim(p_name), '')), NULL, 'sales', p_note, me);
  END IF;
  RAISE EXCEPTION 'from_invalid: Say chat or client' USING ERRCODE = 'WS422';
END $$;
REVOKE ALL ON FUNCTION public.app_inquiry_route_to_leasing(text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_inquiry_route_to_leasing(text, uuid, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- «تحويل لفريق التأجير» on the Sales side (docs/shared-unit.md, Inquiries).
--
-- Each time a person sends a client to the leasing team, the client's activity in Sales says so: «حُوّل لفريق التأجير»,
-- who did it, when and their note. A chat whose client the sender cannot see records nothing on that client.
-- Read through app_client_leasing_handoffs, by whoever can see the client, as the retirements are.
-- New rows only; no company data.

BEGIN;

CREATE TABLE IF NOT EXISTS public.app_client_leasing_handoffs (
  id bigserial PRIMARY KEY,
  client_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  enquiry_id uuid,
  by_user_id uuid,
  at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL CHECK (source IN ('chat', 'client')),
  note text CHECK (note IS NULL OR length(note) <= 2000),
  reused boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS app_client_leasing_handoffs_client ON public.app_client_leasing_handoffs(client_id, at DESC);
ALTER TABLE public.app_client_leasing_handoffs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_client_leasing_handoffs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.app_client_leasing_handoffs_id_seq FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.app_inquiry_route_to_leasing(p_from text, p_ref uuid, p_name text DEFAULT NULL, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); r public.records; client uuid; phone_ text; wid text; routed jsonb; kept_note text := app_private.pm_text(p_note, 2000);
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
    -- No number to call: neither the chat's nor its client's (review BW R2-2).
    IF phone_ IS NULL AND (client IS NULL OR app_private.pm_phone_of((SELECT coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone', c.data->>'mobile') FROM public.records c WHERE c.id = client)) IS NULL) THEN
      RAISE EXCEPTION 'no_phone: This conversation has no number to reach the person on' USING ERRCODE = 'WS422';
    END IF;
    routed := app_private.inquiry_route('rent',
      jsonb_build_object('client_id', client, 'phone', phone_, 'name', coalesce(nullif(btrim(p_name), ''), nullif(r.data->>'name', ''))),
      NULL, 'whatsapp', p_note, me);
    IF client IS NOT NULL THEN
      INSERT INTO public.app_client_leasing_handoffs(client_id, enquiry_id, by_user_id, source, note, reused)
      VALUES (client, app_private.lz_uuid(routed->>'enquiry_id'), me, 'chat', kept_note, coalesce((routed->>'reused')::boolean, false));
    END IF;
  ELSIF p_from = 'client' THEN
    IF NOT app_private.unit_model_is(p_ref, 'clients') OR NOT coalesce(app_private.sales_client_scope(p_ref, 'clients.view'), false) THEN
      RAISE EXCEPTION 'client_out_of_scope: This client is not one of yours' USING ERRCODE = 'WS403';
    END IF;
    -- The leasing team calls the person: a client with no phone is said so before anything is opened.
    IF app_private.pm_phone_of((SELECT coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone', c.data->>'mobile') FROM public.records c WHERE c.id = p_ref)) IS NULL THEN
      RAISE EXCEPTION 'no_phone: This client has no phone number' USING ERRCODE = 'WS422';
    END IF;
    routed := app_private.inquiry_route('rent', jsonb_build_object('client_id', p_ref, 'name', nullif(btrim(p_name), '')), NULL, 'sales', p_note, me);
    INSERT INTO public.app_client_leasing_handoffs(client_id, enquiry_id, by_user_id, source, note, reused)
    VALUES (p_ref, app_private.lz_uuid(routed->>'enquiry_id'), me, 'client', kept_note, coalesce((routed->>'reused')::boolean, false));
  ELSE
    RAISE EXCEPTION 'from_invalid: Say chat or client' USING ERRCODE = 'WS422';
  END IF;
  -- Only what the screen needs: never the id of a client or person the caller may not see (review BW m4).
  RETURN jsonb_build_object('route', routed->'route', 'enquiry_id', routed->'enquiry_id', 'reused', routed->'reused');
END $$;
REVOKE ALL ON FUNCTION public.app_inquiry_route_to_leasing(text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_inquiry_route_to_leasing(text, uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.app_client_leasing_handoffs(p_client uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.can_see_client(p_client) THEN RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', h.id, 'at', h.at, 'by', h.by_user_id, 'source', h.source, 'note', h.note, 'reused', h.reused)
                                    ORDER BY h.at DESC, h.id DESC)
                     FROM public.app_client_leasing_handoffs h WHERE h.client_id = p_client), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.app_client_leasing_handoffs(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_client_leasing_handoffs(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

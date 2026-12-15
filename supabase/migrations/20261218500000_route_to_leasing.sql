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
-- Backward compatible: one new key, one new function, and the routing's two changes below.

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

-- ---------------------------------------------------------------- the routing (review BW M1, m1)
-- The routing of 20261218300000, two changes, for the assistant and for staff alike:
--   * a new renting enquiry is due now (next_step_at), as every other way an enquiry starts, so it shows in
--     Property Management's «استفسارات حان موعدها» at once instead of sinking unseen;
--   * a person asking again while their enquiry is open: the new note is added to it, it is due again, the
--     log says so, and the answer says `reused`.
-- Who works an enquiry nobody owns yet stays as Property Management's roles say (a role with leasing scope
-- "all" sees and assigns it).
CREATE OR REPLACE FUNCTION app_private.inquiry_route(p_intent text, p_person jsonb, p_unit uuid, p_source text, p_note text, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE client uuid := app_private.lz_uuid(p_person->>'client_id'); phone_ text := app_private.pm_phone_of(p_person->>'phone');
  nm text := app_private.pm_text(p_person->>'name', 160); ws uuid := app_private.pm_ws(); x public.app_pm_parties; pmu uuid; enq public.app_pm_enquiries;
  person uuid; reused boolean := false; src text := CASE WHEN p_source IN ('website', 'whatsapp', 'phone', 'walk_in', 'referral', 'sales', 'other') THEN p_source ELSE 'other' END;
BEGIN
  IF p_intent NOT IN ('buy', 'rent') THEN RAISE EXCEPTION 'intent_invalid: Say buy or rent' USING ERRCODE = 'WS422'; END IF;
  IF p_unit IS NOT NULL AND NOT app_private.unit_model_is(p_unit, 'units') THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
  IF client IS NOT NULL AND NOT app_private.unit_model_is(client, 'clients') THEN client := NULL; END IF;
  IF client IS NULL AND phone_ IS NOT NULL THEN
    SELECT c.id INTO client FROM public.records c JOIN public.models m ON m.id = c.model_id AND m.name = 'clients'
     WHERE app_private.pm_phone_of(coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone')) = phone_ ORDER BY c.created_at LIMIT 1;
  END IF;
  nm := coalesce(nm, app_private.unit_client_name(client));
  -- A known client brings their own phone, so the PM person who has it is found too.
  IF phone_ IS NULL AND client IS NOT NULL THEN
    phone_ := app_private.pm_phone_of((SELECT coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone', c.data->>'mobile') FROM public.records c WHERE c.id = client));
  END IF;
  IF client IS NOT NULL THEN person := app_private.person_of('client', client, nm, phone_); END IF;

  IF p_intent = 'buy' THEN
    IF p_unit IS NOT NULL THEN
      INSERT INTO public.app_unit_events(unit_id, kind, actor_id, details) VALUES (p_unit, 'inquiry_routed', p_actor,
        jsonb_build_object('intent', 'buy', 'route', 'sales', 'client_id', client, 'source', src));
    END IF;
    RETURN jsonb_build_object('route', 'sales', 'client_id', client, 'person_id', person);
  END IF;

  IF ws IS NULL THEN RAISE EXCEPTION 'no_property_workspace: Renting needs the Property Management workspace' USING ERRCODE = 'WS409'; END IF;
  IF nm IS NULL AND client IS NULL THEN RAISE EXCEPTION 'name_required: Write the person''s name' USING ERRCODE = 'WS422'; END IF;
  IF client IS NOT NULL THEN
    SELECT * INTO x FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.client_id = client AND z.status = 'active' ORDER BY z.created_at, z.id LIMIT 1;
  END IF;
  IF x.id IS NULL AND phone_ IS NOT NULL THEN
    SELECT * INTO x FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.status = 'active' AND z.phone = phone_
       AND (z.client_id IS NULL OR z.client_id = client) LIMIT 1;
  END IF;
  IF x.id IS NULL THEN
    INSERT INTO public.app_pm_parties(workspace_id, kind, name_ar, name_en, phone, client_id, created_by, updated_by)
    VALUES (ws, 'person', CASE WHEN coalesce(nm, '') ~ '[؀-ۿ]' THEN nm END, CASE WHEN coalesce(nm, 'Enquirer') !~ '[؀-ۿ]' THEN coalesce(nm, 'Enquirer') END,
      CASE WHEN phone_ IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.status = 'active' AND z.phone = phone_) THEN phone_ END,
      client, p_actor, p_actor)
    RETURNING * INTO x;
  ELSIF x.client_id IS NULL AND client IS NOT NULL THEN
    UPDATE public.app_pm_parties SET client_id = client, version = version + 1, updated_at = now() WHERE id = x.id RETURNING * INTO x;
  END IF;
  person := coalesce(person, app_private.person_of('pm_party', x.id, nm, phone_));
  person := app_private.person_link(person, 'pm_party', x.id);
  pmu := CASE WHEN p_unit IS NOT NULL THEN (app_private.unit_pm(p_unit)).id END;
  SELECT * INTO enq FROM public.app_pm_enquiries e WHERE e.workspace_id = ws AND e.party_id = x.id AND e.status IN ('new', 'contacted', 'viewing')
     AND e.pm_unit_id IS NOT DISTINCT FROM pmu ORDER BY e.created_at DESC LIMIT 1;
  IF enq.id IS NULL THEN
    -- Due now, as every other way an enquiry starts: it shows in «استفسارات حان موعدها» at once.
    INSERT INTO public.app_pm_enquiries(workspace_id, pm_unit_id, party_id, client_id, name, phone, source, notes, next_step_at, created_by, updated_by)
    VALUES (ws, pmu, x.id, client, coalesce(nm, app_private.pm_party_name(x), 'Enquirer'), phone_, src, app_private.pm_text(p_note, 2000), now(), p_actor, p_actor)
    RETURNING * INTO enq;
    PERFORM app_private.pm_log('enquiry', enq.id, 'enquiry_routed', pmu, jsonb_build_object('intent', 'rent', 'source', src, 'client_id', client), NULL,
      CASE WHEN p_actor IS NULL THEN 'system' ELSE 'app' END);
  ELSE
    -- Asked again while the enquiry is open: what they said now is added to it, and it is due again.
    reused := true;
    UPDATE public.app_pm_enquiries SET
        notes = CASE WHEN app_private.pm_text(p_note, 2000) IS NULL THEN notes
                     -- The newest words are kept when the notes are full (review BW R2-1).
                     ELSE right(coalesce(notes || E'\n\n', '') || app_private.pm_text(p_note, 2000), 2000) END,
        next_step_at = least(coalesce(next_step_at, now()), now()),
        version = version + 1, updated_at = now(), updated_by = coalesce(p_actor, updated_by)
     WHERE id = enq.id RETURNING * INTO enq;
    PERFORM app_private.pm_log('enquiry', enq.id, 'enquiry_routed_again', pmu, jsonb_build_object('intent', 'rent', 'source', src, 'note_added', app_private.pm_text(p_note, 2000) IS NOT NULL), NULL,
      CASE WHEN p_actor IS NULL THEN 'system' ELSE 'app' END);
  END IF;
  IF p_unit IS NOT NULL THEN
    INSERT INTO public.app_unit_events(unit_id, pm_unit_id, kind, actor_id, details) VALUES (p_unit, pmu, 'inquiry_routed', p_actor,
      jsonb_build_object('intent', 'rent', 'route', 'property', 'enquiry_id', enq.id, 'client_id', client, 'source', src));
  END IF;
  RETURN jsonb_build_object('route', 'property', 'enquiry_id', enq.id, 'reused', reused, 'party_id', x.id, 'client_id', client, 'person_id', person);
END $$;

-- ---------------------------------------------------------------- the action
-- p_from 'chat' (a chat record's id) or 'client' (a client record's id). p_name: the person's name when the
-- chat has no client (a renter usually has none); p_note: what they asked for.
CREATE FUNCTION public.app_inquiry_route_to_leasing(p_from text, p_ref uuid, p_name text DEFAULT NULL, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); r public.records; client uuid; phone_ text; wid text; routed jsonb;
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
  ELSIF p_from = 'client' THEN
    IF NOT app_private.unit_model_is(p_ref, 'clients') OR NOT coalesce(app_private.sales_client_scope(p_ref, 'clients.view'), false) THEN
      RAISE EXCEPTION 'client_out_of_scope: This client is not one of yours' USING ERRCODE = 'WS403';
    END IF;
    -- The leasing team calls the person: a client with no phone is said so before anything is opened.
    IF app_private.pm_phone_of((SELECT coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone', c.data->>'mobile') FROM public.records c WHERE c.id = p_ref)) IS NULL THEN
      RAISE EXCEPTION 'no_phone: This client has no phone number' USING ERRCODE = 'WS422';
    END IF;
    routed := app_private.inquiry_route('rent', jsonb_build_object('client_id', p_ref, 'name', nullif(btrim(p_name), '')), NULL, 'sales', p_note, me);
  ELSE
    RAISE EXCEPTION 'from_invalid: Say chat or client' USING ERRCODE = 'WS422';
  END IF;
  -- Only what the screen needs: never the id of a client or person the caller may not see (review BW m4).
  RETURN jsonb_build_object('route', routed->'route', 'enquiry_id', routed->'enquiry_id', 'reused', routed->'reused');
END $$;
REVOKE ALL ON FUNCTION public.app_inquiry_route_to_leasing(text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_inquiry_route_to_leasing(text, uuid, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

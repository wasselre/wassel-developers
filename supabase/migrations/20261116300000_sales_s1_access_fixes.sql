-- Sales V1 S1, access and saving (owner-reviewed findings on the test company, 2026-11-16).
--
-- 1. Functions the database runs as the signed-in person without them calling the function themselves
--    (an index expression, a row security policy, a view's query) were left without EXECUTE for
--    authenticated by the foundation and security-boundary migrations. Every save of a record then failed
--    with "permission denied for function ksa_phone_canon" (index app_records_model_phone_canon), a
--    confirmed reservation on app_private.inventory_id (index app_one_confirmed_reservation), and the
--    reporting views on try_numeric / try_timestamptz / try_boolean / tracked_interest_score. Each function
--    granted here is pure (immutable or stable, no table read, no side effect), or, for
--    mos_client_acquisition, checks the caller may see the client itself. The functions that stay revoked
--    are listed with their reasons in scripts/sales-s1-access-database.test.mjs, which fails on any other.
-- 2. Chat read state and status are saved through three SECURITY DEFINER functions instead of a whole-row
--    upsert that only administrators could make: app_chat_mark_read (works out the unread change on the
--    locked row, so a webhook's increment is never written over), app_chat_set_status and
--    app_chat_link_client. Each checks that the caller sees the conversation through the chats record
--    type's own grant (app_private.record_allowed, as row security does); status needs the new
--    conversations.close permission, labels conversations.tag. Ordinary UPDATEs, so version and
--    updated_at move and the device record cache picks the change up.
-- 3. activity_log: a signed-in person may write their own entries (the insert policy had been moved to
--    service_role, so everyday roles could write none), and an entry without an actor gets the signed-in
--    person as its actor.
-- Backward compatible: new functions, one new permission seeded to the roles that reply on WhatsApp, one
-- new policy and trigger; grants only widen EXECUTE. No company data.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- 1. EXECUTE for functions run as the person
DO $grants$
DECLARE f text; p regprocedure;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.ksa_phone_canon(text)',
    'public.tracked_interest_score(integer,integer,integer,numeric,numeric,integer,boolean,integer,numeric,integer,numeric)',
    'public.mos_client_acquisition(uuid)',
    'public.try_numeric(text)',
    'public.try_timestamptz(text)',
    'public.try_boolean(text)',
    'public.mkt_norm_phrase(text)',
    'public.mkt_repost_key(text)',
    'public.mos_perf_today()',
    'app_private.inventory_id(jsonb)'
  ] LOOP
    p := to_regprocedure(f);
    IF p IS NOT NULL THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', p); END IF;
  END LOOP;
END $grants$;

-- ---------------------------------------------------------------- 2. permission: end or reopen a conversation
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('conversations.close', 'sales', false, false, 'End or reopen a WhatsApp conversation', 'إنهاء محادثة واتساب أو إعادة فتحها', 47)
ON CONFLICT (key) DO NOTHING;
-- The roles that reply on WhatsApp could already end a conversation in the app: nobody loses or gains access.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT p.role_id, 'conversations.close', 'all'
  FROM public.app_workspace_role_permissions p WHERE p.permission_key = 'conversations.send'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- 2. chat writes
-- The conversation, locked, when the caller may see it; otherwise one refusal for "missing" and "not yours".
CREATE OR REPLACE FUNCTION app_private.chat_for_write(p_chat_id uuid) RETURNS public.records
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r public.records;
BEGIN
  IF NOT app_private.is_authorized_actor() THEN
    RAISE EXCEPTION 'Sign in again to continue' USING ERRCODE = '42501';
  END IF;
  SELECT rec.* INTO r FROM public.records rec JOIN public.models m ON m.id = rec.model_id AND m.name = 'chats'
   WHERE rec.id = p_chat_id FOR UPDATE OF rec;
  IF NOT FOUND OR NOT app_private.record_allowed('view', 'chats', r.id, r.data, r.created_by_user_id) THEN
    RAISE EXCEPTION 'This conversation is not available to you' USING ERRCODE = '42501';
  END IF;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION app_private.chat_for_write(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.chat_unread(v jsonb) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN jsonb_typeof(v) = 'number' THEN greatest(0, floor((v #>> '{}')::numeric))::integer ELSE 0 END
$$;
REVOKE ALL ON FUNCTION app_private.chat_unread(jsonb) FROM PUBLIC, anon, authenticated;

-- Marks a conversation read: all of it, or only the given numbers' share of it (the Chats number switcher).
-- The new counts are worked out from the locked row, so an increment the webhook committed first is cleared
-- with it and one committed after lands on top. Returns the saved row's id, data, version and updated_at;
-- nothing changes when there was nothing unread.
CREATE OR REPLACE FUNCTION public.app_chat_mark_read(p_chat_id uuid, p_devices text[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r public.records := app_private.chat_for_write(p_chat_id);
  meta jsonb := CASE WHEN jsonb_typeof(r.data->'line_meta') = 'object' THEN r.data->'line_meta' END;
  unread integer := app_private.chat_unread(r.data->'unread_count');
  next_meta jsonb; remaining integer := 0; cleared boolean := false; k text; v jsonb; patch jsonb;
BEGIN
  IF coalesce(cardinality(p_devices), 0) > 0 AND meta IS NOT NULL THEN
    next_meta := '{}'::jsonb;
    FOR k, v IN SELECT e.key, e.value FROM jsonb_each(meta) e LOOP
      IF k = ANY (p_devices) THEN
        cleared := cleared OR app_private.chat_unread(v->'unread_count') > 0;
        next_meta := next_meta || jsonb_build_object(k, CASE WHEN jsonb_typeof(v) = 'object' THEN v ELSE '{}'::jsonb END
          || '{"unread_count":0}'::jsonb);
      ELSE
        remaining := remaining + app_private.chat_unread(v->'unread_count');
        next_meta := next_meta || jsonb_build_object(k, v);
      END IF;
    END LOOP;
    IF NOT cleared AND unread = remaining THEN
      RETURN jsonb_build_object('id', r.id, 'data', r.data, 'version', r.version, 'updated_at', r.updated_at, 'changed', false);
    END IF;
  ELSE
    IF unread = 0 THEN
      RETURN jsonb_build_object('id', r.id, 'data', r.data, 'version', r.version, 'updated_at', r.updated_at, 'changed', false);
    END IF;
    IF meta IS NOT NULL THEN
      next_meta := '{}'::jsonb;
      FOR k, v IN SELECT e.key, e.value FROM jsonb_each(meta) e LOOP
        next_meta := next_meta || jsonb_build_object(k, CASE WHEN jsonb_typeof(v) = 'object' THEN v ELSE '{}'::jsonb END
          || '{"unread_count":0}'::jsonb);
      END LOOP;
    END IF;
  END IF;
  patch := jsonb_build_object('unread_count', remaining, 'last_read_at', to_jsonb(now()))
    || CASE WHEN next_meta IS NOT NULL THEN jsonb_build_object('line_meta', next_meta) ELSE '{}'::jsonb END;
  UPDATE public.records SET data = data || patch WHERE id = r.id
    RETURNING * INTO r;
  RETURN jsonb_build_object('id', r.id, 'data', r.data, 'version', r.version, 'updated_at', r.updated_at, 'changed', true);
END $$;

-- Ends, reopens or archives a conversation (conversations.close), and/or sets its labels (conversations.tag).
CREATE OR REPLACE FUNCTION public.app_chat_set_status(p_chat_id uuid, p_status text DEFAULT NULL, p_labels text[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r public.records; patch jsonb := '{}'::jsonb;
BEGIN
  IF p_status IS NULL AND p_labels IS NULL THEN
    RAISE EXCEPTION 'Nothing to change' USING ERRCODE = '22023';
  END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('active', 'resolved', 'archived') THEN
    RAISE EXCEPTION 'Unknown conversation status' USING ERRCODE = '22023';
  END IF;
  r := app_private.chat_for_write(p_chat_id);
  IF p_status IS NOT NULL THEN
    IF NOT app_private.has('sales', 'conversations.close') THEN
      RAISE EXCEPTION 'Ending or reopening conversations needs the «conversations.close» permission' USING ERRCODE = '42501';
    END IF;
    patch := patch || jsonb_build_object('status', p_status);
  END IF;
  IF p_labels IS NOT NULL THEN
    IF NOT app_private.has('sales', 'conversations.tag') THEN
      RAISE EXCEPTION 'Labelling conversations needs the «conversations.tag» permission' USING ERRCODE = '42501';
    END IF;
    patch := patch || jsonb_build_object('labels', to_jsonb(p_labels));
  END IF;
  IF (p_status IS NULL OR r.data->>'status' IS NOT DISTINCT FROM p_status)
     AND (p_labels IS NULL OR r.data->'labels' IS NOT DISTINCT FROM to_jsonb(p_labels)) THEN
    RETURN jsonb_build_object('id', r.id, 'data', r.data, 'version', r.version, 'updated_at', r.updated_at, 'changed', false);
  END IF;
  UPDATE public.records SET data = data || patch WHERE id = r.id RETURNING * INTO r;
  RETURN jsonb_build_object('id', r.id, 'data', r.data, 'version', r.version, 'updated_at', r.updated_at, 'changed', true);
END $$;

-- Attaches an unlinked conversation (or one whose client was deleted) to the client with the same phone,
-- when a client is saved. Nothing the caller chooses decides the link beyond picking which client: the
-- server checks both are visible to them and that the phones match (same KSA number, or one number ends
-- with the other, at least 6 digits, as the browser matcher does). Returns true when it linked.
CREATE OR REPLACE FUNCTION public.app_chat_link_client(p_chat_id uuid, p_client_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r public.records; c public.records; v_schema jsonb; chat_phone text; ok boolean := false; slug text; cp text;
BEGIN
  r := app_private.chat_for_write(p_chat_id);
  IF nullif(r.data->>'client_link', '') IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.records x JOIN public.models m ON m.id = x.model_id AND m.name = 'clients'
        WHERE x.id::text = r.data->>'client_link') THEN
    RETURN false;
  END IF;
  SELECT rec.* INTO c FROM public.records rec JOIN public.models m ON m.id = rec.model_id AND m.name = 'clients'
   WHERE rec.id = p_client_id;
  IF NOT FOUND OR NOT app_private.record_allowed('view', 'clients', c.id, c.data, c.created_by_user_id) THEN
    RAISE EXCEPTION 'This client is not available to you' USING ERRCODE = '42501';
  END IF;
  SELECT m.schema INTO v_schema FROM public.models m WHERE m.id = c.model_id;
  chat_phone := regexp_replace(coalesce(r.data->>'phone', ''), '\D', '', 'g');
  IF length(chat_phone) >= 6 THEN
    FOR slug IN SELECT f->>'name' FROM jsonb_array_elements(coalesce(v_schema->'sections', '[]'::jsonb)) s,
                     jsonb_array_elements(coalesce(s->'fields', '[]'::jsonb)) f WHERE f->>'type' = 'phone' LOOP
      cp := regexp_replace(coalesce(c.data->>slug, ''), '\D', '', 'g');
      IF length(cp) >= 6 AND (public.ksa_phone_canon(cp) = public.ksa_phone_canon(chat_phone)
          OR right(cp, length(chat_phone)) = chat_phone OR right(chat_phone, length(cp)) = cp) THEN
        ok := true; EXIT;
      END IF;
    END LOOP;
  END IF;
  IF NOT ok THEN
    RAISE EXCEPTION 'The conversation''s number does not match this client' USING ERRCODE = '22023';
  END IF;
  UPDATE public.records SET data = data || jsonb_build_object('client_link', c.id::text) WHERE id = r.id;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.app_chat_mark_read(uuid, text[]), public.app_chat_set_status(uuid, text, text[]),
  public.app_chat_link_client(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_chat_mark_read(uuid, text[]), public.app_chat_set_status(uuid, text, text[]),
  public.app_chat_link_client(uuid, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------- 3. activity_log: one's own entries
CREATE OR REPLACE FUNCTION app_private.activity_log_actor() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.actor_user_id IS NULL AND auth.uid() IS NOT NULL THEN
    NEW.actor_user_id := app_private.app_user_id();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.activity_log_actor() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a0_activity_log_actor ON public.activity_log;
CREATE TRIGGER a0_activity_log_actor BEFORE INSERT ON public.activity_log
  FOR EACH ROW EXECUTE FUNCTION app_private.activity_log_actor();

DROP POLICY IF EXISTS app_activity_log_own_insert ON public.activity_log;
CREATE POLICY app_activity_log_own_insert ON public.activity_log FOR INSERT TO authenticated
  WITH CHECK (actor_user_id IS NOT NULL AND actor_user_id = (SELECT app_private.app_user_id()));

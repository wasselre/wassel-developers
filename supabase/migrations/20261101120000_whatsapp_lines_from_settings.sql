-- A company's WhatsApp lines are opened, paired and activated from Settings → WhatsApp
-- by holders of the Technical workspace's connections.manage permission (docs/whatsapp/sales-lines.md).
-- The repository no longer lists any line: each company's approved lines are the rows of
-- its own app_whatsapp_connections, so a new line needs no deployment. Until now such a
-- row could only be finished by hand, in SQL.
-- Everyone who could read or edit line drafts before (Sales settings managers) still can.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- who manages lines
CREATE FUNCTION app_private.whatsapp_lines_access() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$ SELECT app_private.sales_manager() OR app_private.has('technical', 'connections.manage') $$;
REVOKE ALL ON FUNCTION app_private.whatsapp_lines_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.whatsapp_lines_access() TO authenticated;

DROP POLICY app_whatsapp_manager_read ON public.app_whatsapp_connections;
CREATE POLICY app_whatsapp_manager_read ON public.app_whatsapp_connections FOR SELECT TO authenticated
  USING ((SELECT app_private.whatsapp_lines_access()));

CREATE OR REPLACE FUNCTION app_private.whatsapp_setup() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
BEGIN
  IF NOT app_private.whatsapp_lines_access() THEN RAISE EXCEPTION 'Connection management permission required' USING ERRCODE='42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.purpose,c.session_name) FROM public.app_whatsapp_connections c),'[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION app_private.whatsapp_save_draft(p_draft jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
DECLARE v_session text; v_phone text; v_version integer; v_saved public.app_whatsapp_connections;
BEGIN
  IF NOT app_private.whatsapp_lines_access() THEN RAISE EXCEPTION 'Connection management permission required' USING ERRCODE='42501'; END IF;
  IF p_draft IS NULL OR jsonb_typeof(p_draft) <> 'object' THEN RAISE EXCEPTION 'A connection draft is required'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_draft) k WHERE k NOT IN ('session_name','expected_phone','purpose','label_ar','label_en','version'))
    THEN RAISE EXCEPTION 'Only draft settings may be saved'; END IF;
  v_session := p_draft->>'session_name';
  IF v_session IS NULL OR v_session !~ '^app_[a-z0-9_]{1,48}$' THEN RAISE EXCEPTION 'Invalid session name'; END IF;
  v_phone := nullif(regexp_replace(translate(trim(coalesce(p_draft->>'expected_phone','')),'٠١٢٣٤٥٦٧٨٩','0123456789'),'[[:space:]()-]','','g'),'');
  IF v_phone ~ '^05[0-9]{8}$' THEN v_phone := '+966'||substring(v_phone FROM 2);
  ELSIF v_phone ~ '^9665[0-9]{8}$' THEN v_phone := '+'||v_phone; END IF;
  IF v_phone IS NOT NULL AND v_phone !~ '^\+[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'Invalid phone number'; END IF;
  IF p_draft->>'purpose' IS NULL OR p_draft->>'purpose' NOT IN ('sales','operations') THEN RAISE EXCEPTION 'Invalid line purpose'; END IF;
  v_version := coalesce((p_draft->>'version')::integer,0);
  -- One lock covers both first insert and concurrent edits; stale saves never overwrite the winner.
  PERFORM pg_advisory_xact_lock(hashtextextended('app-whatsapp-draft:'||v_session,0));
  SELECT * INTO v_saved FROM public.app_whatsapp_connections WHERE session_name=v_session FOR UPDATE;
  IF FOUND THEN
    IF v_saved.pairing_enabled THEN RAISE EXCEPTION 'Pause and review an active connection before changing its identity'; END IF;
    IF v_saved.version <> v_version THEN RAISE EXCEPTION 'version_mismatch'; END IF;
    UPDATE public.app_whatsapp_connections SET expected_phone=v_phone,purpose=p_draft->>'purpose',
      label_ar=coalesce(p_draft->>'label_ar',''),label_en=coalesce(p_draft->>'label_en',''),version=version+1,updated_at=now()
      WHERE session_name=v_session RETURNING * INTO v_saved;
  ELSE
    IF v_version <> 0 THEN RAISE EXCEPTION 'version_mismatch'; END IF;
    INSERT INTO public.app_whatsapp_connections(session_name,expected_phone,purpose,label_ar,label_en)
      VALUES(v_session,v_phone,p_draft->>'purpose',coalesce(p_draft->>'label_ar',''),coalesce(p_draft->>'label_en','')) RETURNING * INTO v_saved;
  END IF;
  RETURN to_jsonb(v_saved);
END $$;

-- ---------------------------------------------------------------- opening a line
-- Opening a saved line approves it for the gateway. Pausing it closes it again and
-- takes it out of messaging, so it can be edited or pointed at another phone.
CREATE FUNCTION public.app_whatsapp_pairing_set(p_session text, p_enabled boolean, p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.app_whatsapp_connections;
BEGIN
  IF NOT app_private.has('technical', 'connections.manage') THEN RAISE EXCEPTION 'Connection management permission required' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-whatsapp-draft:'||p_session,0));
  SELECT * INTO c FROM public.app_whatsapp_connections WHERE session_name = p_session FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown WhatsApp line'; END IF;
  IF c.version <> p_version THEN RAISE EXCEPTION 'version_mismatch'; END IF;
  IF p_enabled AND c.expected_phone IS NULL THEN RAISE EXCEPTION 'Record the company phone number before pairing'; END IF;
  UPDATE public.app_whatsapp_connections
     SET pairing_enabled = p_enabled,
         inbound_enabled = p_enabled AND inbound_enabled,
         paired_phone = CASE WHEN p_enabled THEN paired_phone END,
         version = version + 1, updated_at = now()
   WHERE session_name = p_session RETURNING * INTO c;
  IF NOT p_enabled THEN
    UPDATE public.whatsapp_numbers SET is_active = false, updated_at = now() WHERE device_id = p_session;
  END IF;
  RETURN to_jsonb(c);
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_pairing_set(text, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_pairing_set(text, boolean, integer) TO authenticated;

-- ---------------------------------------------------------------- activating a line
-- Service role only: /api/whatsapp/session calls this once the gateway reports the line
-- WORKING on its registered phone, and the caller's permission was checked there. The
-- line then takes part in messaging. The company's first sales line becomes its default.
CREATE FUNCTION public.app_whatsapp_line_activate(p_session text, p_phone text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.app_whatsapp_connections;
BEGIN
  SELECT * INTO c FROM public.app_whatsapp_connections WHERE session_name = p_session FOR UPDATE;
  IF NOT FOUND OR NOT c.pairing_enabled THEN RAISE EXCEPTION 'This line is not open for pairing'; END IF;
  IF c.expected_phone IS DISTINCT FROM p_phone THEN RAISE EXCEPTION 'The linked phone is not the registered phone'; END IF;
  UPDATE public.app_whatsapp_connections
     SET paired_phone = p_phone, inbound_enabled = true, version = version + 1, updated_at = now()
   WHERE session_name = p_session RETURNING * INTO c;
  INSERT INTO public.whatsapp_numbers(device_id, phone, friendly_name_ar, friendly_name_en, is_default, is_active, provider, session_name, is_operations)
  VALUES (p_session, p_phone, nullif(c.label_ar, ''), nullif(c.label_en, ''),
          c.purpose = 'sales' AND NOT EXISTS (SELECT 1 FROM public.whatsapp_numbers n WHERE n.is_default AND n.is_active),
          true, 'waha', p_session, c.purpose = 'operations')
  ON CONFLICT (device_id) DO UPDATE
    SET phone = EXCLUDED.phone, is_active = true, provider = 'waha', session_name = EXCLUDED.session_name,
        is_operations = EXCLUDED.is_operations, updated_at = now();
  RETURN to_jsonb(c);
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_line_activate(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_activate(text, text) TO service_role;

COMMIT;

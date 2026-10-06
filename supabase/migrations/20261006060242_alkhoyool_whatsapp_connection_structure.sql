BEGIN;
-- Draft registry only. Does not seed a number, activate a session, change chat history or start a worker.
CREATE TABLE public.alk_whatsapp_connections (
  session_name text PRIMARY KEY CHECK (session_name ~ '^alkhoyool_[a-z0-9_]{1,48}$'),
  expected_phone text CHECK (expected_phone ~ '^\+[1-9][0-9]{7,14}$'),
  purpose text NOT NULL CHECK (purpose IN ('sales','operations')),
  label_ar text NOT NULL DEFAULT '' CHECK (length(label_ar) <= 120),
  label_en text NOT NULL DEFAULT '' CHECK (length(label_en) <= 120),
  pairing_enabled boolean NOT NULL DEFAULT false,
  paired_phone text CHECK (paired_phone ~ '^\+[1-9][0-9]{7,14}$'),
  inbound_enabled boolean NOT NULL DEFAULT false,
  CONSTRAINT alk_whatsapp_verified_inbound CHECK (NOT inbound_enabled OR (pairing_enabled AND expected_phone IS NOT NULL AND paired_phone IS NOT NULL AND expected_phone = paired_phone)),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.alk_whatsapp_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_whatsapp_connections FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.alk_whatsapp_connections TO authenticated;
GRANT ALL ON public.alk_whatsapp_connections TO service_role;
CREATE POLICY alk_whatsapp_manager_read ON public.alk_whatsapp_connections FOR SELECT TO authenticated
  USING ((SELECT alkhoyool_private.sales_manager()));

CREATE FUNCTION alkhoyool_private.whatsapp_setup() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private AS $$
BEGIN
  IF NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Sales manager required' USING ERRCODE='42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.purpose,c.session_name) FROM public.alk_whatsapp_connections c),'[]'::jsonb);
END $$;

CREATE FUNCTION alkhoyool_private.whatsapp_save_draft(p_draft jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private AS $$
DECLARE v_session text; v_phone text; v_version integer; v_saved public.alk_whatsapp_connections;
BEGIN
  IF NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Sales manager required' USING ERRCODE='42501'; END IF;
  IF p_draft IS NULL OR jsonb_typeof(p_draft) <> 'object' THEN RAISE EXCEPTION 'A connection draft is required'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_draft) k WHERE k NOT IN ('session_name','expected_phone','purpose','label_ar','label_en','version'))
    THEN RAISE EXCEPTION 'Only draft settings may be saved'; END IF;
  v_session := p_draft->>'session_name';
  IF v_session IS NULL OR v_session !~ '^alkhoyool_[a-z0-9_]{1,48}$' THEN RAISE EXCEPTION 'Invalid Alkhoyool session'; END IF;
  v_phone := nullif(regexp_replace(translate(trim(coalesce(p_draft->>'expected_phone','')),'٠١٢٣٤٥٦٧٨٩','0123456789'),'[[:space:]()-]','','g'),'');
  IF v_phone ~ '^05[0-9]{8}$' THEN v_phone := '+966'||substring(v_phone FROM 2);
  ELSIF v_phone ~ '^9665[0-9]{8}$' THEN v_phone := '+'||v_phone; END IF;
  IF v_phone IS NOT NULL AND v_phone !~ '^\+[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'Invalid phone number'; END IF;
  IF p_draft->>'purpose' IS NULL OR p_draft->>'purpose' NOT IN ('sales','operations') THEN RAISE EXCEPTION 'Invalid line purpose'; END IF;
  v_version := coalesce((p_draft->>'version')::integer,0);
  -- One lock covers both first insert and concurrent edits; stale saves never overwrite the winner.
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-whatsapp-draft:'||v_session,0));
  SELECT * INTO v_saved FROM public.alk_whatsapp_connections WHERE session_name=v_session FOR UPDATE;
  IF FOUND THEN
    IF v_saved.pairing_enabled THEN RAISE EXCEPTION 'Pause and review an active connection before changing its identity'; END IF;
    IF v_saved.version <> v_version THEN RAISE EXCEPTION 'version_mismatch'; END IF;
    UPDATE public.alk_whatsapp_connections SET expected_phone=v_phone,purpose=p_draft->>'purpose',
      label_ar=coalesce(p_draft->>'label_ar',''),label_en=coalesce(p_draft->>'label_en',''),version=version+1,updated_at=now()
      WHERE session_name=v_session RETURNING * INTO v_saved;
  ELSE
    IF v_version <> 0 THEN RAISE EXCEPTION 'version_mismatch'; END IF;
    INSERT INTO public.alk_whatsapp_connections(session_name,expected_phone,purpose,label_ar,label_en)
      VALUES(v_session,v_phone,p_draft->>'purpose',coalesce(p_draft->>'label_ar',''),coalesce(p_draft->>'label_en','')) RETURNING * INTO v_saved;
  END IF;
  RETURN to_jsonb(v_saved);
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.whatsapp_setup(),alkhoyool_private.whatsapp_save_draft(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.whatsapp_setup(),alkhoyool_private.whatsapp_save_draft(jsonb) TO authenticated;
CREATE FUNCTION public.alk_whatsapp_setup() RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,public,alkhoyool_private AS $$ SELECT alkhoyool_private.whatsapp_setup() $$;
CREATE FUNCTION public.alk_whatsapp_save_draft(p_draft jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,public,alkhoyool_private AS $$ SELECT alkhoyool_private.whatsapp_save_draft(p_draft) $$;
REVOKE ALL ON FUNCTION public.alk_whatsapp_setup(),public.alk_whatsapp_save_draft(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.alk_whatsapp_setup(),public.alk_whatsapp_save_draft(jsonb) TO authenticated;
COMMIT;

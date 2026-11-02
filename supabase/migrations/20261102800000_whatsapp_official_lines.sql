-- Official WhatsApp lines, on Meta's Cloud API, in the same registry as the gateway's lines
-- (docs/whatsapp/official-platform.md). A company adds one in Settings → WhatsApp with the
-- Technical connections.manage permission, opens it like any line (app_whatsapp_pairing_set),
-- and Meta's own answer about the number activates it. From then on its messages land in the
-- same inbox, and its state in the same line health, as a gateway line's.
-- Additive: gateway lines are unchanged. Nothing here opens a line, stores a token or turns on
-- a capability; the switches in src/lib/isolation/whatsappCloud.ts stay off until reviewed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- which kind of line a row is
ALTER TABLE public.app_whatsapp_connections ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'waha';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_whatsapp_connections_provider') THEN
    ALTER TABLE public.app_whatsapp_connections ADD CONSTRAINT app_whatsapp_connections_provider CHECK (provider IN ('waha', 'meta_cloud'));
  END IF;
END $$;

ALTER TABLE public.whatsapp_numbers DROP CONSTRAINT IF EXISTS whatsapp_numbers_provider_check;
ALTER TABLE public.whatsapp_numbers ADD CONSTRAINT whatsapp_numbers_provider_check
  CHECK (provider = ANY (ARRAY['haberchat'::text, 'waha'::text, 'meta_cloud'::text]));

-- ---------------------------------------------------------------- the Meta number behind a line
CREATE TABLE IF NOT EXISTS public.app_whatsapp_cloud_lines (
  session_name text PRIMARY KEY REFERENCES public.app_whatsapp_connections(session_name) ON DELETE CASCADE,
  phone_number_id text NOT NULL UNIQUE CHECK (phone_number_id ~ '^[0-9]{5,30}$'),
  waba_id text NOT NULL CHECK (waba_id ~ '^[0-9]{5,30}$'),
  -- What Meta last said about the number; empty until the first check.
  verified_name text CHECK (length(verified_name) <= 200),
  name_status text CHECK (length(name_status) <= 60),
  quality_rating text CHECK (length(quality_rating) <= 40),
  messaging_limit text CHECK (length(messaging_limit) <= 60),
  checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_whatsapp_cloud_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_cloud_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_whatsapp_cloud_lines TO authenticated;
GRANT ALL ON public.app_whatsapp_cloud_lines TO service_role;
DROP POLICY IF EXISTS app_whatsapp_cloud_lines_read ON public.app_whatsapp_cloud_lines;
CREATE POLICY app_whatsapp_cloud_lines_read ON public.app_whatsapp_cloud_lines FOR SELECT TO authenticated
  USING ((SELECT app_private.whatsapp_lines_access()));

-- ---------------------------------------------------------------- adding or editing an official line
-- The same draft rules as a gateway line (app_private.whatsapp_save_draft), plus Meta's two ids.
-- A gateway line never becomes an official one here: that would move a number off its gateway.
CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_line_save(p_draft jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_session text; v_phone text; v_version integer; v_number text; v_account text;
  c public.app_whatsapp_connections; l public.app_whatsapp_cloud_lines;
BEGIN
  IF NOT app_private.has('technical', 'connections.manage') THEN RAISE EXCEPTION 'Connection management permission required' USING ERRCODE = '42501'; END IF;
  IF p_draft IS NULL OR jsonb_typeof(p_draft) <> 'object' THEN RAISE EXCEPTION 'An official line draft is required'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_draft) k WHERE k NOT IN ('session_name','expected_phone','purpose','label_ar','label_en','phone_number_id','waba_id','version'))
    THEN RAISE EXCEPTION 'Only official line settings may be saved'; END IF;
  v_session := p_draft->>'session_name';
  IF v_session IS NULL OR v_session !~ '^app_[a-z0-9_]{1,48}$' THEN RAISE EXCEPTION 'Invalid session name'; END IF;
  v_phone := nullif(regexp_replace(translate(btrim(coalesce(p_draft->>'expected_phone', '')), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[[:space:]()-]', '', 'g'), '');
  IF v_phone ~ '^05[0-9]{8}$' THEN v_phone := '+966' || substring(v_phone FROM 2);
  ELSIF v_phone ~ '^[1-9][0-9]{7,14}$' THEN v_phone := '+' || v_phone; END IF;
  IF v_phone IS NULL OR v_phone !~ '^\+[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'Invalid phone number'; END IF;
  IF p_draft->>'purpose' IS NULL OR p_draft->>'purpose' NOT IN ('sales', 'operations') THEN RAISE EXCEPTION 'Invalid line purpose'; END IF;
  v_number := btrim(coalesce(p_draft->>'phone_number_id', ''));
  v_account := btrim(coalesce(p_draft->>'waba_id', ''));
  IF v_number !~ '^[0-9]{5,30}$' THEN RAISE EXCEPTION 'Invalid Meta phone number id'; END IF;
  IF v_account !~ '^[0-9]{5,30}$' THEN RAISE EXCEPTION 'Invalid Meta WhatsApp account id'; END IF;
  v_version := coalesce((p_draft->>'version')::integer, 0);

  -- The draft lock of a gateway line, so the two kinds of save never interleave on one name.
  PERFORM pg_advisory_xact_lock(hashtextextended('app-whatsapp-draft:' || v_session, 0));
  IF EXISTS (SELECT 1 FROM public.app_whatsapp_cloud_lines x WHERE x.phone_number_id = v_number AND x.session_name <> v_session)
    THEN RAISE EXCEPTION 'This Meta number is already another line'; END IF;
  SELECT * INTO c FROM public.app_whatsapp_connections WHERE session_name = v_session FOR UPDATE;
  IF FOUND THEN
    IF c.provider <> 'meta_cloud' THEN RAISE EXCEPTION 'This name belongs to a gateway line'; END IF;
    IF c.pairing_enabled THEN RAISE EXCEPTION 'Pause and review an active connection before changing its identity'; END IF;
    IF c.version <> v_version THEN RAISE EXCEPTION 'version_mismatch'; END IF;
    UPDATE public.app_whatsapp_connections
       SET expected_phone = v_phone, purpose = p_draft->>'purpose', label_ar = coalesce(p_draft->>'label_ar', ''), label_en = coalesce(p_draft->>'label_en', ''),
           paired_phone = NULL, version = version + 1, updated_at = now()
     WHERE session_name = v_session RETURNING * INTO c;
  ELSE
    IF v_version <> 0 THEN RAISE EXCEPTION 'version_mismatch'; END IF;
    INSERT INTO public.app_whatsapp_connections(session_name, expected_phone, purpose, label_ar, label_en, provider)
    VALUES (v_session, v_phone, p_draft->>'purpose', coalesce(p_draft->>'label_ar', ''), coalesce(p_draft->>'label_en', ''), 'meta_cloud')
    RETURNING * INTO c;
  END IF;
  INSERT INTO public.app_whatsapp_cloud_lines AS x(session_name, phone_number_id, waba_id)
  VALUES (v_session, v_number, v_account)
  ON CONFLICT (session_name) DO UPDATE
    SET phone_number_id = excluded.phone_number_id, waba_id = excluded.waba_id,
        -- A different number keeps nothing Meta said about the old one.
        verified_name = CASE WHEN x.phone_number_id = excluded.phone_number_id THEN x.verified_name END,
        name_status = CASE WHEN x.phone_number_id = excluded.phone_number_id THEN x.name_status END,
        quality_rating = CASE WHEN x.phone_number_id = excluded.phone_number_id THEN x.quality_rating END,
        messaging_limit = CASE WHEN x.phone_number_id = excluded.phone_number_id THEN x.messaging_limit END,
        checked_at = CASE WHEN x.phone_number_id = excluded.phone_number_id THEN x.checked_at END,
        updated_at = now()
  RETURNING * INTO l;
  RETURN to_jsonb(c) || jsonb_build_object('cloud', to_jsonb(l));
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_cloud_line_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_cloud_line_save(jsonb) TO authenticated;

-- ---------------------------------------------------------------- activating an official line
-- Service role only: /api/whatsapp/cloud-line calls it after Meta answered for this number with
-- this company's own token, and the caller's permission was checked there. Like a gateway line,
-- it activates only an opened line whose number is the registered one.
CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_line_activate(p_session text, p_phone text, p_phone_number_id text, p_facts jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.app_whatsapp_connections; l public.app_whatsapp_cloud_lines;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('app-whatsapp-draft:' || coalesce(p_session, ''), 0));
  SELECT * INTO c FROM public.app_whatsapp_connections WHERE session_name = p_session FOR UPDATE;
  IF NOT FOUND OR c.provider <> 'meta_cloud' THEN RAISE EXCEPTION 'Unknown official WhatsApp line'; END IF;
  IF NOT c.pairing_enabled THEN RAISE EXCEPTION 'This line is not open'; END IF;
  SELECT * INTO l FROM public.app_whatsapp_cloud_lines WHERE session_name = p_session FOR UPDATE;
  IF NOT FOUND OR l.phone_number_id IS DISTINCT FROM p_phone_number_id THEN RAISE EXCEPTION 'Meta answered for a different number'; END IF;
  IF c.expected_phone IS DISTINCT FROM p_phone THEN RAISE EXCEPTION 'The Meta number is not the registered phone'; END IF;
  UPDATE public.app_whatsapp_cloud_lines
     SET verified_name = left(p_facts->>'verified_name', 200), name_status = left(p_facts->>'name_status', 60),
         quality_rating = left(p_facts->>'quality_rating', 40), messaging_limit = left(p_facts->>'messaging_limit', 60),
         checked_at = now(), updated_at = now()
   WHERE session_name = p_session RETURNING * INTO l;
  UPDATE public.app_whatsapp_connections
     SET paired_phone = p_phone, inbound_enabled = true, version = version + 1, updated_at = now()
   WHERE session_name = p_session RETURNING * INTO c;
  INSERT INTO public.whatsapp_numbers(device_id, phone, friendly_name_ar, friendly_name_en, is_default, is_active, provider, session_name, is_operations)
  VALUES (p_session, p_phone, nullif(c.label_ar, ''), nullif(c.label_en, ''),
          c.purpose = 'sales' AND NOT EXISTS (SELECT 1 FROM public.whatsapp_numbers n WHERE n.is_default AND n.is_active),
          true, 'meta_cloud', p_session, c.purpose = 'operations')
  ON CONFLICT (device_id) DO UPDATE
    SET phone = EXCLUDED.phone, is_active = true, provider = 'meta_cloud', session_name = EXCLUDED.session_name,
        is_operations = EXCLUDED.is_operations, updated_at = now();
  -- Meta answering for the number is the line's proof of life, as a gateway's WORKING is.
  PERFORM public.app_whatsapp_line_observe(p_session, 'WORKING', 'meta', now());
  RETURN to_jsonb(c) || jsonb_build_object('cloud', to_jsonb(l));
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_cloud_line_activate(text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_cloud_line_activate(text, text, text, jsonb) TO service_role;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_whatsapp_connections' AND column_name = 'provider')
    THEN RAISE EXCEPTION 'provider column missing'; END IF;
  IF to_regclass('public.app_whatsapp_cloud_lines') IS NULL THEN RAISE EXCEPTION 'app_whatsapp_cloud_lines missing'; END IF;
END $$;

COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE SCHEMA IF NOT EXISTS control_private;

CREATE TABLE public.wa_phones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  duoplus_id text NOT NULL UNIQUE,
  android_version text,
  state text NOT NULL DEFAULT 'stock' CHECK (state IN ('stock', 'reserved', 'in_use', 'wiping', 'retired')),
  proxy_login text,
  proxy_subuser_id integer,
  proxy_password_secret_name text,
  company text REFERENCES public.fleet_companies(slug) ON DELETE RESTRICT,
  line_order_id uuid,
  power_mode text NOT NULL DEFAULT 'always_on' CHECK (power_mode IN ('always_on', 'sleep')),
  power_status text NOT NULL DEFAULT 'unknown' CHECK (power_status IN ('unknown', 'on', 'off')),
  renew_on date,
  banned_at timestamptz,
  phone_seen_at timestamptz,
  last_power_on_at timestamptz,
  last_power_off_at timestamptz,
  next_power_on_at timestamptz,
  restricted_at timestamptz,
  relink_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX wa_phones_one_phone_per_open_order
  ON public.wa_phones(line_order_id)
  WHERE line_order_id IS NOT NULL AND state IN ('reserved', 'in_use', 'wiping');
CREATE INDEX wa_phones_available ON public.wa_phones(id) WHERE state = 'stock';
CREATE INDEX wa_phones_renewal ON public.wa_phones(renew_on) WHERE state = 'in_use';

CREATE TABLE public.wa_provider_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  provider text NOT NULL CHECK (provider IN ('duoplus', 'dataimpulse')),
  action text NOT NULL,
  request_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  result jsonb,
  actor text NOT NULL
);

CREATE TABLE public.wa_usage_daily (
  phone uuid NOT NULL REFERENCES public.wa_phones(id) ON DELETE RESTRICT,
  company text NOT NULL REFERENCES public.fleet_companies(slug) ON DELETE RESTRICT,
  day date NOT NULL,
  proxy_bytes numeric CHECK (proxy_bytes IS NULL OR proxy_bytes >= 0),
  proxy_raw numeric NOT NULL CHECK (proxy_raw >= 0),
  proxy_unit text NOT NULL DEFAULT 'unknown' CHECK (proxy_unit IN ('unknown', 'bytes', 'gb')),
  request_count numeric CHECK (request_count IS NULL OR request_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (phone, day),
  CHECK (proxy_unit <> 'bytes' OR proxy_bytes = proxy_raw),
  CHECK (proxy_unit <> 'unknown' OR proxy_bytes IS NULL)
);

CREATE FUNCTION control_private.wa_phone_move(p_id uuid, p_from text, p_to text)
RETURNS public.wa_phones
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_phone public.wa_phones;
BEGIN
  SELECT * INTO v_phone FROM public.wa_phones WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Phone not found' USING ERRCODE = 'WS404'; END IF;
  IF v_phone.state <> p_from THEN
    RAISE EXCEPTION 'Phone state is %, not %', v_phone.state, p_from USING ERRCODE = 'WS409';
  END IF;
  IF NOT (p_from = 'stock' AND p_to = 'reserved'
       OR p_from = 'reserved' AND p_to IN ('in_use', 'stock', 'wiping')
       OR p_from = 'in_use' AND p_to = 'wiping'
       OR p_from = 'wiping' AND p_to IN ('stock', 'retired')) THEN
    RAISE EXCEPTION 'Invalid phone transition: % to %', p_from, p_to USING ERRCODE = 'WS409';
  END IF;
  UPDATE public.wa_phones
     SET state = p_to,
         company = CASE WHEN p_to IN ('stock', 'retired') THEN NULL ELSE company END,
         line_order_id = CASE WHEN p_to IN ('stock', 'retired') THEN NULL ELSE line_order_id END,
         power_mode = CASE WHEN p_to = 'stock' THEN 'always_on' ELSE power_mode END,
         next_power_on_at = CASE WHEN p_to IN ('stock', 'retired') THEN NULL ELSE next_power_on_at END,
         updated_at = now()
   WHERE id = p_id
  RETURNING * INTO v_phone;
  RETURN v_phone;
END $$;

ALTER TABLE public.wa_phones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wa_provider_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wa_usage_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wa_phones, public.wa_provider_audit, public.wa_usage_daily FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.wa_phones, public.wa_provider_audit, public.wa_usage_daily TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.wa_provider_audit_id_seq TO service_role;
REVOKE ALL ON FUNCTION control_private.wa_phone_move(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION control_private.wa_phone_move(uuid, text, text) TO service_role;

COMMIT;

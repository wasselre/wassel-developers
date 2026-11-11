BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE SCHEMA IF NOT EXISTS control_private;

CREATE TABLE public.wa_gateways (
  id text PRIMARY KEY CHECK (id ~ '^gw-[0-9]{2}$'),
  gcp_project text NOT NULL,
  region text NOT NULL CHECK (region IN ('me-central1', 'me-central2')),
  machine_type text NOT NULL CHECK (machine_type IN ('e2-small', 'e2-medium')),
  origin text NOT NULL CHECK (origin ~ '^https://[^/@]+$' AND position('@' in origin) = 0),
  status text NOT NULL DEFAULT 'provisioning' CHECK (status IN ('provisioning', 'active', 'draining', 'retired')),
  capacity integer NOT NULL CHECK (capacity > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.wa_gateway_tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gateway_id text NOT NULL REFERENCES public.wa_gateways(id) ON DELETE RESTRICT,
  company text NOT NULL REFERENCES public.fleet_companies(slug) ON DELETE RESTRICT,
  tenant text NOT NULL CHECK (tenant ~ '^[a-z][a-z0-9]{1,15}$'),
  key_secret_name text NOT NULL CHECK (char_length(key_secret_name) > 0),
  dedicated boolean NOT NULL DEFAULT true,
  legacy boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX wa_gateway_tenants_active_company_gateway
  ON public.wa_gateway_tenants(gateway_id, company) WHERE removed_at IS NULL;
CREATE UNIQUE INDEX wa_gateway_tenants_active_tenant
  ON public.wa_gateway_tenants(tenant) WHERE removed_at IS NULL;
CREATE INDEX wa_gateway_tenants_active_gateway
  ON public.wa_gateway_tenants(gateway_id) WHERE removed_at IS NULL;

ALTER TABLE public.wa_gateways ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wa_gateway_tenants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wa_gateways, public.wa_gateway_tenants FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.wa_gateways, public.wa_gateway_tenants TO service_role;

COMMIT;

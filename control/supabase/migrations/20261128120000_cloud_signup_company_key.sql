-- The official WhatsApp sign-up exchange (Edge Function `cloud-signup`) reads one company's
-- line-service signing key from Vault. Supabase's API serves only the `public` schema, so the
-- function's call to `control_private.secret_get` through it was refused (PostgREST 406, seen on
-- wd-control on 2026-11-28): every signed request answered 503 and the company's readiness check
-- showed the exchange service as not working.
--
-- This wrapper is the one door the service uses. It returns `line_service/<slug>` entries only,
-- so it cannot read monitor tokens, cron secrets or provider credentials. It runs with the
-- caller's rights (SECURITY INVOKER): only service_role may execute it, and only service_role may
-- use `control_private`. Forward only; `control_private.secret_get` is unchanged.

CREATE FUNCTION public.cloud_signup_company_key(p_name text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT control_private.secret_get(p_name)
  WHERE p_name ~ '^line_service/[a-z0-9]+(-[a-z0-9]+)*$'
$$;

REVOKE ALL ON FUNCTION public.cloud_signup_company_key(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cloud_signup_company_key(text) TO service_role;

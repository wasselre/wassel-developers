-- Fleet-only company values in Supabase Vault. These functions are callable only by
-- service_role; anonymous and authenticated callers receive neither secrets nor secret names.

CREATE FUNCTION control_private.secret_get(p_name text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  RETURN (
    SELECT s.decrypted_secret
    FROM vault.decrypted_secrets s
    WHERE s.name = p_name
    LIMIT 1
  );
END;
$$;

CREATE FUNCTION control_private.secret_set(p_name text, p_value text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  secret_id uuid;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(7312, pg_catalog.hashtext(p_name));
  SELECT s.id INTO secret_id FROM vault.decrypted_secrets s WHERE s.name = p_name;
  IF secret_id IS NULL THEN
    PERFORM vault.create_secret(p_value, p_name, '');
  ELSE
    PERFORM vault.update_secret(secret_id, p_value);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION control_private.secret_get(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.secret_set(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION control_private.secret_get(text) TO service_role;
GRANT EXECUTE ON FUNCTION control_private.secret_set(text, text) TO service_role;

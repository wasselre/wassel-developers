-- HQ development space, fixes found by the deployed review of 2026-11-27 (forward only; 20261127120000 stays as applied).
--
-- REL-L1: a stale save raised SQLSTATE 40001 (serialization_failure). PostgREST treats class 40 as a retryable
--   transaction error, so HQ waited for a gateway timeout and the connector said "failed". It is now a plain
--   raised error (P0001) with the same message, version_conflict.
-- BW-L2: ticket assignees left out accounts that cannot sign in (the screen-capture account, closed reviewer accounts).
-- REL-L2: list arguments were checked with `jsonb_typeof(..) <> 'array'`, which is NULL, so skipped, when the key is
--   missing. screens.sync with no items then retired every screen. Both entry points now check the argument shapes of
--   the operations that take lists or numbers before dispatching, so a missing or wrong-shaped argument is refused.

CREATE OR REPLACE FUNCTION control_private.hq_dev_version_ok(a jsonb, p_current integer) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF a ? 'version' AND jsonb_typeof(a -> 'version') <> 'null' THEN
    IF jsonb_typeof(a -> 'version') <> 'number' OR (a ->> 'version')::numeric <> p_current THEN
      RAISE EXCEPTION 'version_conflict' USING ERRCODE = 'P0001';
    END IF;
  END IF;
END $$;

-- Shapes every operation's required lists and numbers must have; NULL-safe (a missing key is refused, not skipped).
CREATE FUNCTION control_private.hq_dev_args_check(p_op text, a jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF a IS NULL OR jsonb_typeof(a) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_args' USING ERRCODE = '22023'; END IF;
  IF p_op = 'screens.sync' AND (jsonb_typeof(a -> 'items') IS DISTINCT FROM 'array'
      OR coalesce(jsonb_array_length(a -> 'items'), 0) NOT BETWEEN 1 AND 2000) THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;
  IF p_op = 'steps.place' AND (jsonb_typeof(a -> 'items') IS DISTINCT FROM 'array'
      OR coalesce(jsonb_array_length(a -> 'items'), 0) > 500) THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;
  IF p_op = 'files.register' AND jsonb_typeof(a -> 'size') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'invalid_size' USING ERRCODE = '22023';
  END IF;
END $$;

-- Who a ticket can be assigned to: operators who may use the development space and can sign in.
CREATE FUNCTION control_private.hq_dev_assignees() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.user_id, 'email', o.email) ORDER BY o.email), '[]'::jsonb)
    FROM public.fleet_operators o
    JOIN auth.users u ON u.id = o.user_id
    WHERE control_private.hq_dev_allowed(o.user_id) AND (u.banned_until IS NULL OR u.banned_until <= now()));
END $$;

CREATE OR REPLACE FUNCTION public.hq_dev(p_op text, p_args jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.dev.use');
  IF p_op = 'screens.sync' THEN RAISE EXCEPTION 'unknown_operation' USING ERRCODE = '22023', DETAIL = p_op; END IF;
  PERFORM control_private.hq_dev_args_check(p_op, coalesce(p_args, '{}'::jsonb));
  IF p_op = 'operators.list' THEN RETURN control_private.hq_dev_assignees(); END IF;
  RETURN control_private.hq_dev_run(auth.uid(), 'app', p_op, p_args);
END $$;

CREATE OR REPLACE FUNCTION public.hq_dev_connector(p_token text, p_op text, p_args jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE tok public.hq_dev_tokens;
BEGIN
  IF p_token IS NULL OR p_token !~ '^hqd_[0-9a-f]{64}$' THEN RAISE EXCEPTION 'invalid_token' USING ERRCODE = '28000'; END IF;
  SELECT * INTO tok FROM public.hq_dev_tokens WHERE token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  IF NOT FOUND OR tok.revoked_at IS NOT NULL OR tok.expires_at <= now() OR NOT control_private.hq_dev_allowed(tok.user_id) THEN
    RAISE EXCEPTION 'invalid_token' USING ERRCODE = '28000';
  END IF;
  -- At most one write a minute for the last-used time.
  IF tok.last_used_at IS NULL OR tok.last_used_at < now() - interval '1 minute' THEN
    UPDATE public.hq_dev_tokens SET last_used_at = now() WHERE id = tok.id;
  END IF;
  IF p_op = 'whoami' THEN
    RETURN jsonb_build_object('operator', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id = tok.user_id),
      'userId', tok.user_id, 'token', tok.label, 'expiresAt', tok.expires_at);
  END IF;
  PERFORM control_private.hq_dev_args_check(p_op, coalesce(p_args, '{}'::jsonb));
  IF p_op = 'operators.list' THEN RETURN control_private.hq_dev_assignees(); END IF;
  RETURN control_private.hq_dev_run(tok.user_id, 'connector', p_op, p_args);
END $$;

REVOKE ALL ON FUNCTION control_private.hq_dev_args_check(text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.hq_dev_assignees() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hq_dev(text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hq_dev_connector(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hq_dev(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hq_dev_connector(text, text, jsonb) TO service_role;

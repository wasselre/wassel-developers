-- Onboarding runs, Wassel's invoice issuer and first-run setup progress. These tables
-- belong only to the separate control project, never to a company's migration chain.
-- T3.1 (Console) adds the staff functions that check fleet.owner_link.send and
-- fleet.secrets.rotate; until then those permission keys gate nothing.

CREATE TABLE public.fleet_onboarding_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  edition text NOT NULL CHECK (edition IN ('developers', 'marketers')),
  requested_by text NOT NULL,
  approved_by text NOT NULL,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'needs-attention', 'failed')),
  current_step text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  error text,
  github_run_id text CHECK (github_run_id ~ '^[0-9]+$')
);

CREATE TABLE public.fleet_onboarding_steps (
  run_id uuid NOT NULL REFERENCES public.fleet_onboarding_runs(id) ON DELETE CASCADE,
  step_key text NOT NULL CHECK (length(step_key) > 0),
  status text NOT NULL CHECK (status IN ('started', 'done', 'skipped', 'needs-attention', 'failed')),
  detail text,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, step_key)
);

CREATE TABLE public.fleet_issuer (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  details jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL
);

CREATE TABLE public.fleet_setup_progress (
  slug text NOT NULL REFERENCES public.fleet_companies(slug) ON DELETE CASCADE,
  item_key text NOT NULL CHECK (length(item_key) > 0),
  state text NOT NULL CHECK (state IN ('open', 'done', 'skipped')),
  required boolean NOT NULL DEFAULT true,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (slug, item_key)
);

INSERT INTO public.fleet_permission_catalog(key, label_en, label_ar) VALUES
  ('fleet.onboard', 'Onboard companies', 'إنشاء شركات جديدة'),
  ('fleet.owner_link.send', 'Send owner links', 'إرسال روابط المالك'),
  ('fleet.secrets.rotate', 'Rotate company secrets', 'تدوير أسرار الشركات'),
  ('fleet.issuer.manage', 'Manage invoice issuer', 'إدارة بيانات جهة إصدار الفواتير')
ON CONFLICT (key) DO NOTHING;

CREATE FUNCTION control_private.onboarding_safe(value text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF value IS NULL THEN RETURN NULL; END IF;
  value := regexp_replace(value, '\mpostgres(ql)?://[^[:space:]/@]+:[^[:space:]/@]+@', 'postgresql://[redacted]@', 'gi');
  value := regexp_replace(value, 'Bearer[[:space:]]+[^[:space:]]+', 'Bearer [redacted]', 'gi');
  value := regexp_replace(value, 'Basic[[:space:]]+[^[:space:]]+', 'Basic [redacted]', 'gi');
  value := regexp_replace(value, '\m(sb_secret_|sb_publishable_|sbp_|sk-)[A-Za-z0-9_-]+\M', '[redacted]', 'g');
  value := regexp_replace(value, '\mre_[A-Za-z0-9_-]+\M', '[redacted]', 'g');
  value := regexp_replace(value, '\meyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\M', '[redacted]', 'g');
  value := regexp_replace(value,
    '("(?:token|password|secret|api[_-]?key)"[[:space:]]*:[[:space:]]*)("(\\.|[^"\\])*"|[^,[:space:]}]+)',
    '\1"[redacted]"', 'gi');
  value := regexp_replace(value,
    '(token|password|secret|api[_-]?key)([[:space:]]*[:=][[:space:]]*)[^[:space:]]+',
    '\1\2[redacted]', 'gi');
  RETURN left(value, 500);
END;
$$;

CREATE FUNCTION control_private.onboarding_run_start(
  p_slug text, p_edition text, p_github_run_id text, p_requested_by text, p_approved_by text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.fleet_onboarding_runs(slug, edition, requested_by, approved_by, github_run_id)
  VALUES (p_slug, p_edition, p_requested_by, p_approved_by, p_github_run_id)
  RETURNING id INTO v_id;
  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  VALUES (p_requested_by, 'onboarding_run_start', p_slug,
    jsonb_build_object('runId', v_id, 'edition', p_edition, 'approvedBy', p_approved_by));
  RETURN v_id;
END;
$$;

CREATE FUNCTION public.control_onboarding_run_start(p_slug text, p_edition text, p_github_run_id text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF NOT control_private.can('fleet.onboard') THEN
    RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501';
  END IF;
  RETURN control_private.onboarding_run_start(
    p_slug, p_edition, p_github_run_id, auth.uid()::text, auth.uid()::text
  );
END;
$$;

CREATE FUNCTION control_private.onboarding_step_record(p_run_id uuid, p_step_key text, p_status text, p_detail text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_status text;
BEGIN
  SELECT r.status INTO v_status FROM public.fleet_onboarding_runs r WHERE r.id = p_run_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'onboarding_run_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_status = 'done' THEN
    RAISE EXCEPTION 'onboarding_run_done' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.fleet_onboarding_steps(run_id, step_key, status, detail)
  VALUES (p_run_id, p_step_key, p_status, control_private.onboarding_safe(p_detail))
  ON CONFLICT (run_id, step_key) DO UPDATE SET
    status = excluded.status, detail = excluded.detail, at = now();
  UPDATE public.fleet_onboarding_runs
  SET current_step = p_step_key, status = 'running', finished_at = NULL, error = NULL
  WHERE id = p_run_id;
  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  SELECT 'service_role', 'onboarding_step_record', r.slug,
    jsonb_build_object('runId', p_run_id, 'stepKey', p_step_key, 'status', p_status)
  FROM public.fleet_onboarding_runs r WHERE r.id = p_run_id;
END;
$$;

CREATE FUNCTION control_private.onboarding_run_finish(p_run_id uuid, p_status text, p_error text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF p_status NOT IN ('done', 'needs-attention', 'failed') THEN
    RAISE EXCEPTION 'invalid_onboarding_finish_status' USING ERRCODE = '22023';
  END IF;
  UPDATE public.fleet_onboarding_runs
  SET status = p_status, finished_at = now(), error = control_private.onboarding_safe(p_error)
  WHERE id = p_run_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'onboarding_run_not_found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  SELECT 'service_role', 'onboarding_run_finish', r.slug,
    jsonb_build_object('runId', p_run_id, 'status', p_status)
  FROM public.fleet_onboarding_runs r WHERE r.id = p_run_id;
END;
$$;

CREATE FUNCTION control_private.onboarding_runs(p_limit integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT coalesce(jsonb_agg(run ORDER BY started_at DESC, run_id), '[]'::jsonb)
  FROM (
    SELECT
      r.id AS run_id,
      jsonb_build_object(
        'runId', r.id,
        'slug', r.slug,
        'edition', r.edition,
        'requestedBy', r.requested_by,
        'approvedBy', r.approved_by,
        'status', r.status,
        'currentStep', r.current_step,
        'startedAt', r.started_at,
        'finishedAt', r.finished_at,
        'error', r.error,
        'githubRunId', r.github_run_id,
        'steps', coalesce((
          SELECT jsonb_object_agg(s.step_key, jsonb_build_object('status', s.status, 'detail', s.detail, 'at', s.at) ORDER BY s.step_key)
          FROM public.fleet_onboarding_steps s WHERE s.run_id = r.id
        ), '{}'::jsonb)
      ) AS run,
      r.started_at
    FROM public.fleet_onboarding_runs r
    ORDER BY r.started_at DESC, r.id
    LIMIT greatest(1, least(coalesce(p_limit, 50), 1000))
  ) recent;
$$;

CREATE FUNCTION public.control_onboarding_runs(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF NOT control_private.can('fleet.view') THEN
    RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501';
  END IF;
  RETURN control_private.onboarding_runs(p_limit);
END;
$$;

CREATE FUNCTION public.control_issuer_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF NOT control_private.can('fleet.view') THEN
    RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT i.details FROM public.fleet_issuer i WHERE i.id);
END;
$$;

CREATE FUNCTION public.control_issuer_set(p_details jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF NOT control_private.can('fleet.issuer.manage') THEN
    RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501';
  END IF;
  IF p_details IS NULL OR jsonb_typeof(p_details) <> 'object' THEN
    RAISE EXCEPTION 'issuer_details_must_be_an_object' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.fleet_issuer(id, details, updated_by)
  VALUES (true, p_details, auth.uid()::text)
  ON CONFLICT (id) DO UPDATE SET details = excluded.details, updated_at = now(), updated_by = excluded.updated_by;
  INSERT INTO public.fleet_audit(actor, action, detail)
  VALUES (auth.uid()::text, 'issuer_set', '{}'::jsonb);
END;
$$;

CREATE FUNCTION control_private.setup_progress_write(p_slug text, p_items jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_count integer;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'setup_items_must_be_an_array' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_items) AS item(state text)
    WHERE item.state IS NULL
  ) THEN
    RAISE EXCEPTION 'setup_item_state_required' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_items) AS item(key text, item_key text, state text, required boolean, at timestamptz)
    WHERE nullif(btrim(coalesce(item.item_key, item.key, '')), '') IS NULL
      OR item.state NOT IN ('open', 'done', 'skipped')
      OR (item.key IS NOT NULL AND item.item_key IS NOT NULL AND item.key <> item.item_key)
  ) THEN
    RAISE EXCEPTION 'invalid_setup_item' USING ERRCODE = '22023';
  END IF;
  IF (
    SELECT count(DISTINCT coalesce(item.item_key, item.key)) <> count(*)
    FROM jsonb_to_recordset(p_items) AS item(key text, item_key text)
  ) THEN
    RAISE EXCEPTION 'duplicate_setup_item' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.fleet_setup_progress p WHERE p.slug = p_slug;
  INSERT INTO public.fleet_setup_progress(slug, item_key, state, required, at)
  SELECT p_slug, coalesce(item.item_key, item.key), item.state, coalesce(item.required, true), coalesce(item.at, now())
  FROM jsonb_to_recordset(p_items) AS item(key text, item_key text, state text, required boolean, at timestamptz);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  VALUES ('service_role', 'setup_progress_write', p_slug, jsonb_build_object('items', v_count));
END;
$$;

CREATE FUNCTION public.control_setup_progress(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF NOT control_private.can('fleet.view') THEN
    RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(progress ORDER BY progress->>'slug'), '[]'::jsonb)
    FROM (
      SELECT jsonb_build_object(
        'slug', c.slug,
        'requiredDone', count(p.item_key) FILTER (WHERE p.required AND p.state = 'done')::integer,
        'requiredTotal', count(p.item_key) FILTER (WHERE p.required)::integer,
        'stuck', coalesce(bool_or(p.required AND p.state = 'open'), false) AND c.created_at <= now() - interval '3 days',
        'at', max(p.at)
      ) AS progress
      FROM public.fleet_companies c
      LEFT JOIN public.fleet_setup_progress p ON p.slug = c.slug
      WHERE c.status <> 'removed'
      GROUP BY c.slug, c.created_at
      ORDER BY c.slug
      LIMIT greatest(1, least(coalesce(p_limit, 100), 1000))
    ) companies
  );
END;
$$;

ALTER TABLE public.fleet_onboarding_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fleet_onboarding_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fleet_issuer ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fleet_setup_progress ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.fleet_onboarding_runs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.fleet_onboarding_steps FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.fleet_issuer FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.fleet_setup_progress FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION control_private.onboarding_safe(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.onboarding_run_start(text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.onboarding_step_record(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.onboarding_run_finish(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.onboarding_runs(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.setup_progress_write(text, jsonb) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION control_private.onboarding_safe(text) TO service_role;
GRANT EXECUTE ON FUNCTION control_private.onboarding_run_start(text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION control_private.onboarding_step_record(uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION control_private.onboarding_run_finish(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION control_private.onboarding_runs(integer) TO service_role;
GRANT EXECUTE ON FUNCTION control_private.setup_progress_write(text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.control_onboarding_run_start(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.control_onboarding_runs(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.control_issuer_get() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.control_issuer_set(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.control_setup_progress(integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.control_onboarding_run_start(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.control_onboarding_runs(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.control_issuer_get() TO authenticated;
GRANT EXECUTE ON FUNCTION public.control_issuer_set(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.control_setup_progress(integer) TO authenticated;

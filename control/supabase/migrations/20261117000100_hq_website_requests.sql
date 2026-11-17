-- Wassel HQ website meeting requests. The website server submits through a hashed secret; only HQ operators
-- with their own permissions can read or handle the visitor's details. Audits contain request numbers and states,
-- never visitor contact details or message text. This file belongs only to the control chain.

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION control_private.hq_array_unique(p_values text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM unnest(p_values) AS item(value) GROUP BY item.value HAVING count(*) > 1
  );
$$;

CREATE TABLE public.hq_website_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  received_at timestamptz NOT NULL DEFAULT now(),
  lang text NOT NULL CHECK (lang IN ('ar', 'en')),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  company text NOT NULL CHECK (char_length(btrim(company)) BETWEEN 2 AND 160),
  role text CHECK (role IS NULL OR (char_length(role) <= 120 AND char_length(btrim(role)) > 0)),
  email text NOT NULL CHECK (char_length(email) <= 200 AND email = lower(email) AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text CHECK (phone IS NULL OR (char_length(phone) <= 40 AND phone ~ '^[0-9+() -]+$')),
  projects text NOT NULL CHECK (projects IN ('planning', '1-2', '3-5', '6-10', '10+')),
  contact_via text[] NOT NULL DEFAULT '{}'::text[]
    CHECK (array_position(contact_via, NULL) IS NULL AND contact_via <@ ARRAY['email', 'whatsapp', 'call']::text[]),
  departments text[] NOT NULL DEFAULT '{}'::text[]
    CHECK (cardinality(departments) <= 10 AND array_position(departments, NULL) IS NULL
      AND departments <@ ARRAY['sales', 'marketing', 'projects', 'property', 'finance', 'procurement', 'legal', 'hr', 'brokers', 'portals']::text[]),
  message text CHECK (message IS NULL OR (char_length(message) <= 2000 AND char_length(btrim(message)) > 0)),
  client_hash text CHECK (client_hash IS NULL OR client_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'meeting_set', 'closed', 'spam')),
  note text CHECK (note IS NULL OR char_length(note) <= 2000),
  handled_by uuid REFERENCES public.fleet_operators(user_id),
  handled_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (control_private.hq_array_unique(contact_via)),
  CHECK (control_private.hq_array_unique(departments))
);
CREATE INDEX hq_website_requests_status_received ON public.hq_website_requests(status, received_at DESC);
CREATE INDEX hq_website_requests_client_received ON public.hq_website_requests(client_hash, received_at);

ALTER TABLE public.hq_website_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hq_website_requests FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.hq_website_requests TO service_role;
REVOKE ALL ON SEQUENCE public.hq_website_requests_number_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON SEQUENCE public.hq_website_requests_number_seq TO service_role;
REVOKE ALL ON FUNCTION control_private.hq_array_unique(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION control_private.hq_array_unique(text[]) TO service_role;

INSERT INTO public.fleet_permission_catalog(key, label_en, label_ar) VALUES
  ('hq.requests.view', 'See website requests', 'عرض طلبات الموقع'),
  ('hq.requests.manage', 'Handle website requests', 'متابعة طلبات الموقع')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.fleet_operator_permissions(user_id, key)
SELECT p.user_id, permission.key
FROM public.fleet_operator_permissions p
JOIN public.fleet_operators o ON o.user_id = p.user_id AND o.active
CROSS JOIN (VALUES ('hq.requests.view'), ('hq.requests.manage')) AS permission(key)
WHERE p.key = 'hq.tickets.manage'
ON CONFLICT DO NOTHING;

CREATE FUNCTION public.hq_website_request_submit(p_secret text, p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_secret_hash text;
  v_lang text;
  v_name text;
  v_company text;
  v_role text;
  v_email text;
  v_phone text;
  v_projects text;
  v_contact_via text[];
  v_departments text[];
  v_message text;
  v_client_hash text;
  v_json jsonb;
  v_existing public.hq_website_requests;
  v_request public.hq_website_requests;
  v_count integer;
BEGIN
  SELECT nullif(btrim(s.value), '') INTO v_secret_hash
  FROM public.control_settings s WHERE s.key = 'website_intake_secret_sha256';
  IF v_secret_hash IS NULL THEN
    RAISE EXCEPTION 'intake_closed' USING ERRCODE = '42501';
  END IF;
  IF p_secret IS NULL OR encode(sha256(convert_to(p_secret, 'UTF8')), 'hex') IS DISTINCT FROM v_secret_hash THEN
    RAISE EXCEPTION 'intake_refused' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_request) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'request';
  END IF;

  IF jsonb_typeof(p_request -> 'lang') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'lang';
  END IF;
  v_lang := btrim(p_request ->> 'lang');
  IF v_lang NOT IN ('ar', 'en') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'lang';
  END IF;

  IF jsonb_typeof(p_request -> 'name') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'name';
  END IF;
  v_name := btrim(p_request ->> 'name');
  IF char_length(v_name) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'name';
  END IF;

  IF jsonb_typeof(p_request -> 'company') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'company';
  END IF;
  v_company := btrim(p_request ->> 'company');
  IF char_length(v_company) NOT BETWEEN 2 AND 160 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'company';
  END IF;

  IF coalesce(jsonb_typeof(p_request -> 'role'), 'null') NOT IN ('string', 'null') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'role';
  END IF;
  v_role := nullif(btrim(coalesce(p_request ->> 'role', '')), '');
  IF char_length(v_role) > 120 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'role';
  END IF;

  IF jsonb_typeof(p_request -> 'email') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'email';
  END IF;
  v_email := lower(btrim(p_request ->> 'email'));
  IF char_length(v_email) > 200 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'email';
  END IF;

  IF coalesce(jsonb_typeof(p_request -> 'phone'), 'null') NOT IN ('string', 'null') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'phone';
  END IF;
  v_phone := nullif(btrim(coalesce(p_request ->> 'phone', '')), '');
  IF v_phone IS NOT NULL AND (char_length(v_phone) > 40 OR v_phone !~ '^[0-9+() -]+$') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'phone';
  END IF;

  IF jsonb_typeof(p_request -> 'projects') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'projects';
  END IF;
  v_projects := btrim(p_request ->> 'projects');
  IF v_projects NOT IN ('planning', '1-2', '3-5', '6-10', '10+') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'projects';
  END IF;

  v_json := coalesce(p_request -> 'contact_via', '[]'::jsonb);
  IF jsonb_typeof(v_json) = 'null' THEN v_json := '[]'::jsonb; END IF;
  IF jsonb_typeof(v_json) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'contact_via';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_json) AS entry(value)
    WHERE jsonb_typeof(entry.value) IS DISTINCT FROM 'string'
      OR entry.value #>> '{}' NOT IN ('email', 'whatsapp', 'call')
  ) THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'contact_via';
  END IF;
  SELECT coalesce(array_agg(clean.value ORDER BY clean.ord), '{}'::text[]) INTO v_contact_via
  FROM (
    SELECT DISTINCT ON (entry.value #>> '{}') entry.value #>> '{}' AS value, entry.ord
    FROM jsonb_array_elements(v_json) WITH ORDINALITY AS entry(value, ord)
    ORDER BY entry.value #>> '{}', entry.ord
  ) clean;

  v_json := coalesce(p_request -> 'departments', '[]'::jsonb);
  IF jsonb_typeof(v_json) = 'null' THEN v_json := '[]'::jsonb; END IF;
  IF jsonb_typeof(v_json) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'departments';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_json) AS entry(value)
    WHERE jsonb_typeof(entry.value) IS DISTINCT FROM 'string'
      OR entry.value #>> '{}' NOT IN ('sales', 'marketing', 'projects', 'property', 'finance', 'procurement', 'legal', 'hr', 'brokers', 'portals')
  ) THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'departments';
  END IF;
  SELECT coalesce(array_agg(clean.value ORDER BY clean.ord), '{}'::text[]) INTO v_departments
  FROM (
    SELECT DISTINCT ON (entry.value #>> '{}') entry.value #>> '{}' AS value, entry.ord
    FROM jsonb_array_elements(v_json) WITH ORDINALITY AS entry(value, ord)
    ORDER BY entry.value #>> '{}', entry.ord
  ) clean;
  IF cardinality(v_departments) > 10 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'departments';
  END IF;

  IF coalesce(jsonb_typeof(p_request -> 'message'), 'null') NOT IN ('string', 'null') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'message';
  END IF;
  v_message := nullif(btrim(coalesce(p_request ->> 'message', '')), '');
  IF char_length(v_message) > 2000 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'message';
  END IF;

  IF coalesce(jsonb_typeof(p_request -> 'client_hash'), 'null') NOT IN ('string', 'null') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'client_hash';
  END IF;
  v_client_hash := lower(nullif(btrim(coalesce(p_request ->> 'client_hash', '')), ''));
  IF v_client_hash IS NOT NULL AND v_client_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'client_hash';
  END IF;

  -- One short transaction lock makes repeats and both rate-limit checks safe under simultaneous website submissions.
  PERFORM pg_advisory_xact_lock(hashtext('public.hq_website_request_submit'));
  SELECT * INTO v_existing FROM public.hq_website_requests r
  WHERE r.name = v_name AND r.company = v_company AND r.role IS NOT DISTINCT FROM v_role
    AND r.email = v_email AND r.phone IS NOT DISTINCT FROM v_phone AND r.projects = v_projects
    AND r.contact_via = v_contact_via AND r.departments = v_departments AND r.message IS NOT DISTINCT FROM v_message
    AND r.received_at >= now() - interval '10 minutes'
  ORDER BY r.received_at DESC, r.number DESC LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'number', v_existing.number);
  END IF;

  IF v_client_hash IS NOT NULL THEN
    SELECT count(*) INTO v_count FROM public.hq_website_requests r
    WHERE r.client_hash = v_client_hash AND r.received_at >= now() - interval '10 minutes';
    IF v_count >= 3 THEN RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'P0001'; END IF;
    SELECT count(*) INTO v_count FROM public.hq_website_requests r
    WHERE r.client_hash = v_client_hash AND r.received_at >= now() - interval '24 hours';
    IF v_count >= 10 THEN RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'P0001'; END IF;
  END IF;
  SELECT count(*) INTO v_count FROM public.hq_website_requests r
  WHERE r.received_at >= now() - interval '24 hours';
  IF v_count >= 300 THEN RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'P0001'; END IF;

  INSERT INTO public.hq_website_requests(
    lang, name, company, role, email, phone, projects, contact_via, departments, message, client_hash
  ) VALUES (
    v_lang, v_name, v_company, v_role, v_email, v_phone, v_projects, v_contact_via, v_departments, v_message, v_client_hash
  ) RETURNING * INTO v_request;
  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  VALUES ('website', 'website_request_received', NULL,
    jsonb_build_object('number', v_request.number, 'lang', v_request.lang));
  RETURN jsonb_build_object('ok', true, 'number', v_request.number);
END $$;

CREATE FUNCTION public.hq_website_requests(p_status text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.requests.view');
  IF p_status IS NOT NULL AND p_status NOT IN ('all', 'new', 'contacted', 'meeting_set', 'closed', 'spam') THEN
    RAISE EXCEPTION 'invalid_status' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object(
    'counts', (
      SELECT jsonb_build_object(
        'new', count(*) FILTER (WHERE status = 'new'),
        'contacted', count(*) FILTER (WHERE status = 'contacted'),
        'meeting_set', count(*) FILTER (WHERE status = 'meeting_set'),
        'closed', count(*) FILTER (WHERE status = 'closed'),
        'spam', count(*) FILTER (WHERE status = 'spam')
      ) FROM public.hq_website_requests
    ),
    'items', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'number', r.number, 'receivedAt', r.received_at, 'lang', r.lang,
        'name', r.name, 'company', r.company, 'role', r.role, 'email', r.email, 'phone', r.phone,
        'projects', r.projects, 'contactVia', r.contact_via, 'departments', r.departments,
        'message', r.message, 'status', r.status, 'note', r.note,
        'handledBy', r.handled_by, 'handledAt', r.handled_at, 'updatedAt', r.updated_at,
        'handledByEmail', o.email
      ) ORDER BY r.received_at DESC, r.number DESC), '[]'::jsonb)
      FROM (
        SELECT * FROM public.hq_website_requests x
        WHERE (p_status IS NULL AND x.status <> 'spam') OR p_status = 'all' OR x.status = p_status
        ORDER BY x.received_at DESC, x.number DESC LIMIT 500
      ) r
      LEFT JOIN public.fleet_operators o ON o.user_id = r.handled_by
    )
  );
END $$;

CREATE FUNCTION public.hq_website_request_update(p_id uuid, p_status text, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_before public.hq_website_requests; v_after text;
BEGIN
  PERFORM control_private.hq_guard('hq.requests.manage');
  IF p_status IS NOT NULL AND p_status NOT IN ('new', 'contacted', 'meeting_set', 'closed', 'spam') THEN
    RAISE EXCEPTION 'invalid_status' USING ERRCODE = '22023';
  END IF;
  IF p_note IS NOT NULL AND char_length(btrim(p_note)) > 2000 THEN
    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_before FROM public.hq_website_requests r WHERE r.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'request_not_found' USING ERRCODE = 'P0002'; END IF;
  v_after := coalesce(p_status, v_before.status);
  UPDATE public.hq_website_requests r SET
    status = v_after,
    note = CASE WHEN p_note IS NULL THEN r.note ELSE nullif(btrim(p_note), '') END,
    handled_by = auth.uid(), handled_at = now(), updated_at = now()
  WHERE r.id = p_id;
  PERFORM control_private.hq_audit('website_request_updated', NULL,
    jsonb_build_object('number', v_before.number, 'before', v_before.status, 'after', v_after));
  RETURN jsonb_build_object('ok', true, 'id', p_id, 'number', v_before.number, 'status', v_after);
END $$;

CREATE FUNCTION public.hq_website_request_delete(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_before public.hq_website_requests;
BEGIN
  PERFORM control_private.hq_guard('hq.requests.manage');
  IF coalesce(p_reason, '') NOT IN ('data_deletion', 'spam', 'test', 'duplicate') THEN
    RAISE EXCEPTION 'invalid_reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_before FROM public.hq_website_requests r WHERE r.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'request_not_found' USING ERRCODE = 'P0002'; END IF;
  DELETE FROM public.hq_website_requests r WHERE r.id = p_id;
  PERFORM control_private.hq_audit('website_request_deleted', NULL,
    jsonb_build_object('number', v_before.number, 'reason', p_reason));
  RETURN jsonb_build_object('ok', true, 'id', p_id, 'number', v_before.number, 'deleted', true);
END $$;

CREATE FUNCTION control_private.hq_website_requests_purge() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_count integer;
BEGIN
  WITH deleted AS (
    DELETE FROM public.hq_website_requests r
    WHERE (r.status = 'spam' AND r.received_at < now() - interval '30 days')
      OR (r.status = 'closed' AND r.updated_at < now() - interval '12 months')
    RETURNING r.id
  )
  SELECT count(*) INTO v_count FROM deleted;
  IF v_count > 0 THEN
    INSERT INTO public.fleet_audit(actor, action, slug, detail)
    VALUES ('system', 'website_requests_purged', NULL, jsonb_build_object('count', v_count));
  END IF;
  RETURN v_count;
END $$;

REVOKE ALL ON FUNCTION public.hq_website_request_submit(text, jsonb) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.hq_website_request_submit(text, jsonb) TO anon, service_role;

REVOKE ALL ON FUNCTION public.hq_website_requests(text), public.hq_website_request_update(uuid, text, text),
  public.hq_website_request_delete(uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.hq_website_requests(text), public.hq_website_request_update(uuid, text, text),
  public.hq_website_request_delete(uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION control_private.hq_website_requests_purge() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION control_private.hq_website_requests_purge() TO service_role;

DO $$
DECLARE v_job_id bigint;
BEGIN
  IF to_regnamespace('cron') IS NULL THEN
    RETURN;
  END IF;
  FOR v_job_id IN SELECT j.jobid FROM cron.job j WHERE j.jobname = 'hq-website-requests-purge' LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;
  PERFORM cron.schedule('hq-website-requests-purge', '30 21 * * *', 'SELECT control_private.hq_website_requests_purge();');
END $$;

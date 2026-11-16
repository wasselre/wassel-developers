-- Wassel-line limits managed in Wassel HQ (Sales V1 S3): one global setting for every client and number, an
-- override per client and an override per number. The effective value of each limit is the number's, else the
-- client's, else the global one. The line service pushes each client's effective limits to that client's own
-- app through the existing signed line-service callback; wd-control never holds a client's service key.
--
-- It also records, on each line-service order, what the phone automation did (wrong codes and PINs so far, and
-- the step and screen where it handed the order to a Wassel person) and who ordered it, and lets HQ list those
-- orders, take one, mark it done, or retry it automatically from the stopped step.
--
-- This file belongs only to the control chain. It needs 20261112000000_control_core.sql (fleet_companies,
-- fleet_permission_catalog, fleet_audit, control_private.can), 20261112000300 (control_settings) and the
-- WhatsApp files 000500-000530. It does not need HQ's own files: its guard is written out here.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

INSERT INTO public.fleet_permission_catalog(key, label_en, label_ar) VALUES
  ('whatsapp.caps.view', 'See Wassel-line limits', 'عرض حدود خطوط وصل'),
  ('whatsapp.caps.manage', 'Change Wassel-line limits', 'تعديل حدود خطوط وصل')
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.wa_line_service_orders
  ADD COLUMN IF NOT EXISTS automation jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(automation) = 'object'),
  -- The company's name for the person who ordered the line (from its signed create request), for the operator's call.
  ADD COLUMN IF NOT EXISTS requester_name text CHECK (requester_name IS NULL OR char_length(requester_name) <= 120);

CREATE TABLE public.wa_caps_global (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  new_contact_daily_cap integer NOT NULL DEFAULT 20 CHECK (new_contact_daily_cap BETWEEN 0 AND 1000),
  gentle_period_days integer NOT NULL DEFAULT 14 CHECK (gentle_period_days BETWEEN 0 AND 90),
  gentle_new_contact_daily_cap integer NOT NULL DEFAULT 5 CHECK (gentle_new_contact_daily_cap BETWEEN 0 AND 1000),
  project_sends_per_hour integer NOT NULL DEFAULT 30 CHECK (project_sends_per_hour BETWEEN 0 AND 500),
  included_proxy_gb numeric(7,2) NOT NULL DEFAULT 5 CHECK (included_proxy_gb BETWEEN 0 AND 10000),
  grace_days integer NOT NULL DEFAULT 7 CHECK (grace_days BETWEEN 0 AND 60),
  reason text,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- The owner-approved defaults the company chain already carries (20261112700000_whatsapp_line_orders.sql).
INSERT INTO public.wa_caps_global(id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE TABLE public.wa_caps_company (
  company text PRIMARY KEY REFERENCES public.fleet_companies(slug) ON DELETE CASCADE,
  new_contact_daily_cap integer CHECK (new_contact_daily_cap BETWEEN 0 AND 1000),
  gentle_period_days integer CHECK (gentle_period_days BETWEEN 0 AND 90),
  gentle_new_contact_daily_cap integer CHECK (gentle_new_contact_daily_cap BETWEEN 0 AND 1000),
  project_sends_per_hour integer CHECK (project_sends_per_hour BETWEEN 0 AND 500),
  included_proxy_gb numeric(7,2) CHECK (included_proxy_gb BETWEEN 0 AND 10000),
  grace_days integer CHECK (grace_days BETWEEN 0 AND 60),
  reason text,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.wa_caps_number (
  company text NOT NULL REFERENCES public.fleet_companies(slug) ON DELETE CASCADE,
  phone_e164 text NOT NULL CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  new_contact_daily_cap integer CHECK (new_contact_daily_cap BETWEEN 0 AND 1000),
  gentle_period_days integer CHECK (gentle_period_days BETWEEN 0 AND 90),
  gentle_new_contact_daily_cap integer CHECK (gentle_new_contact_daily_cap BETWEEN 0 AND 1000),
  project_sends_per_hour integer CHECK (project_sends_per_hour BETWEEN 0 AND 500),
  included_proxy_gb numeric(7,2) CHECK (included_proxy_gb BETWEEN 0 AND 10000),
  grace_days integer CHECK (grace_days BETWEEN 0 AND 60),
  reason text,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company, phone_e164)
);

-- One row per client: the newest limits version to send, and the newest one its app acknowledged.
CREATE SEQUENCE public.wa_caps_version_seq;
CREATE TABLE public.wa_caps_outbox (
  company text PRIMARY KEY REFERENCES public.fleet_companies(slug) ON DELETE CASCADE,
  version bigint NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT now(),
  delivered_version bigint,
  delivered_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  attempted_at timestamptz,
  last_error text
);

ALTER TABLE public.wa_caps_global ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wa_caps_company ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wa_caps_number ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wa_caps_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wa_caps_global, public.wa_caps_company, public.wa_caps_number, public.wa_caps_outbox
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.wa_caps_version_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.wa_caps_global, public.wa_caps_company, public.wa_caps_number, public.wa_caps_outbox TO service_role;
GRANT USAGE ON SEQUENCE public.wa_caps_version_seq TO service_role;

CREATE FUNCTION control_private.wa_caps_names() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY['new_contact_daily_cap', 'gentle_period_days', 'gentle_new_contact_daily_cap',
               'project_sends_per_hour', 'included_proxy_gb', 'grace_days'];
$$;

-- The same rule as HQ's own guard: an active operator holding the key, and the second sign-in factor unless
-- the owner switched that requirement off (control_settings.hq_require_aal2, on by default).
CREATE FUNCTION control_private.wa_caps_guard(p_key text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF control_private.can(p_key) IS NOT TRUE THEN
    RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501', DETAIL = p_key;
  END IF;
  IF coalesce((SELECT s.value FROM public.control_settings s WHERE s.key = 'hq_require_aal2'), 'on') = 'on'
     AND coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' THEN
    RAISE EXCEPTION 'second_factor_required' USING ERRCODE = '42501', DETAIL = p_key;
  END IF;
END $$;

-- Each limit's effective value and where it came from ('number', 'client' or 'global'). A gentle cap above the
-- daily cap is held at the daily cap and marked `clamped`.
CREATE FUNCTION control_private.wa_caps_effective(p_company text, p_phone text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_global jsonb; v_client jsonb; v_number jsonb; v_out jsonb := '{}'::jsonb; v_name text; v_daily numeric; v_gentle numeric;
BEGIN
  SELECT to_jsonb(g) INTO v_global FROM public.wa_caps_global g WHERE g.id;
  SELECT to_jsonb(c) INTO v_client FROM public.wa_caps_company c WHERE c.company = p_company;
  IF p_phone IS NOT NULL THEN
    SELECT to_jsonb(n) INTO v_number FROM public.wa_caps_number n WHERE n.company = p_company AND n.phone_e164 = p_phone;
  END IF;
  FOREACH v_name IN ARRAY control_private.wa_caps_names() LOOP
    v_out := v_out || jsonb_build_object(v_name, CASE
      WHEN v_number IS NOT NULL AND v_number ->> v_name IS NOT NULL THEN jsonb_build_object('value', v_number -> v_name, 'source', 'number')
      WHEN v_client IS NOT NULL AND v_client ->> v_name IS NOT NULL THEN jsonb_build_object('value', v_client -> v_name, 'source', 'client')
      ELSE jsonb_build_object('value', v_global -> v_name, 'source', 'global') END);
  END LOOP;
  v_daily := (v_out #>> '{new_contact_daily_cap,value}')::numeric;
  v_gentle := (v_out #>> '{gentle_new_contact_daily_cap,value}')::numeric;
  IF v_gentle > v_daily THEN
    v_out := jsonb_set(v_out, '{gentle_new_contact_daily_cap}',
      (v_out -> 'gentle_new_contact_daily_cap') || jsonb_build_object('value', to_jsonb(v_daily::integer), 'clamped', true));
  END IF;
  RETURN v_out;
END $$;

-- What the line service sends to one client's app: the client's own limits and every number's.
CREATE FUNCTION control_private.wa_caps_for_company(p_company text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'company', p_company,
    'version', coalesce((SELECT o.version FROM public.wa_caps_outbox o WHERE o.company = p_company), 0),
    'client', control_private.wa_caps_effective(p_company, NULL),
    'numbers', coalesce((SELECT jsonb_agg(jsonb_build_object('phone_e164', p.phone, 'caps', control_private.wa_caps_effective(p_company, p.phone)) ORDER BY p.phone)
      FROM (SELECT n.phone_e164 AS phone FROM public.wa_caps_number n WHERE n.company = p_company
            UNION
            SELECT o.phone_e164 FROM public.wa_line_service_orders o
             WHERE o.company = p_company AND o.kind = 'wassel' AND o.state NOT IN ('cancelled', 'number_banned')) p), '[]'::jsonb));
$$;

-- Queue a new version for one client, or for every client when p_company is NULL.
CREATE FUNCTION control_private.wa_caps_queue(p_company text DEFAULT NULL) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_version bigint := nextval('public.wa_caps_version_seq');
BEGIN
  INSERT INTO public.wa_caps_outbox(company, version, queued_at)
  SELECT c.slug, v_version, now() FROM public.fleet_companies c
   WHERE (p_company IS NULL AND c.status IN ('active', 'suspended')) OR c.slug = p_company
  ON CONFLICT (company) DO UPDATE SET version = excluded.version, queued_at = now(), attempts = 0, attempted_at = NULL, last_error = NULL;
  RETURN v_version;
END $$;

-- Service only: clients whose newest version is not acknowledged yet, with back-off after failures.
CREATE FUNCTION control_private.wa_caps_outbox_due(p_limit integer DEFAULT 20) RETURNS SETOF public.wa_caps_outbox
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT * FROM public.wa_caps_outbox o
   WHERE (o.delivered_version IS NULL OR o.delivered_version < o.version)
     AND (o.attempted_at IS NULL OR o.attempted_at < now() - make_interval(mins => least(60, power(2, least(o.attempts, 6))::int)))
   ORDER BY o.queued_at, o.company
   LIMIT greatest(1, least(coalesce(p_limit, 20), 200));
$$;

CREATE FUNCTION control_private.wa_caps_outbox_attempt(p_company text, p_version bigint, p_delivered boolean, p_error text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.wa_caps_outbox
     SET attempts = CASE WHEN p_delivered THEN 0 ELSE attempts + 1 END,
         attempted_at = now(),
         delivered_version = CASE WHEN p_delivered THEN greatest(coalesce(delivered_version, 0), p_version) ELSE delivered_version END,
         delivered_at = CASE WHEN p_delivered THEN now() ELSE delivered_at END,
         last_error = CASE WHEN p_delivered THEN NULL ELSE left(coalesce(nullif(p_error, ''), 'delivery_failed'), 300) END
   WHERE company = p_company;
  RETURN FOUND;
END $$;

-- HQ: the global limits, every client's overrides and effective limits, and every number's.
CREATE FUNCTION public.hq_wa_caps() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.wa_caps_guard('whatsapp.caps.view');
  RETURN jsonb_build_object(
    'names', to_jsonb(control_private.wa_caps_names()),
    'global', (SELECT jsonb_build_object('values', to_jsonb(g) - 'id' - 'reason' - 'updated_by' - 'updated_at',
        'reason', g.reason, 'updatedAt', g.updated_at,
        'updatedBy', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id::text = g.updated_by))
      FROM public.wa_caps_global g WHERE g.id),
    'clients', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'slug', c.slug, 'nameAr', c.name_ar, 'nameEn', c.name_en,
        'overrides', coalesce((SELECT jsonb_strip_nulls(to_jsonb(x) - 'company' - 'reason' - 'updated_by' - 'updated_at')
          FROM public.wa_caps_company x WHERE x.company = c.slug), '{}'::jsonb),
        'reason', (SELECT x.reason FROM public.wa_caps_company x WHERE x.company = c.slug),
        'effective', control_private.wa_caps_effective(c.slug, NULL),
        'version', o.version, 'deliveredVersion', o.delivered_version, 'deliveredAt', o.delivered_at, 'lastError', o.last_error)
        ORDER BY coalesce(c.name_ar, c.slug))
      FROM public.fleet_companies c LEFT JOIN public.wa_caps_outbox o ON o.company = c.slug
      WHERE c.status IN ('active', 'suspended')), '[]'::jsonb),
    'numbers', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'slug', p.company, 'phone', p.phone,
        'overrides', coalesce((SELECT jsonb_strip_nulls(to_jsonb(n) - 'company' - 'phone_e164' - 'reason' - 'updated_by' - 'updated_at')
          FROM public.wa_caps_number n WHERE n.company = p.company AND n.phone_e164 = p.phone), '{}'::jsonb),
        'reason', (SELECT n.reason FROM public.wa_caps_number n WHERE n.company = p.company AND n.phone_e164 = p.phone),
        'orderState', (SELECT o.state FROM public.wa_line_service_orders o WHERE o.company = p.company AND o.phone_e164 = p.phone ORDER BY o.created_at DESC LIMIT 1),
        'effective', control_private.wa_caps_effective(p.company, p.phone))
        ORDER BY p.company, p.phone)
      FROM (SELECT n.company, n.phone_e164 AS phone FROM public.wa_caps_number n
            UNION
            SELECT o.company, o.phone_e164 FROM public.wa_line_service_orders o
             WHERE o.kind = 'wassel' AND o.state NOT IN ('cancelled', 'number_banned')) p
      JOIN public.fleet_companies c ON c.slug = p.company AND c.status IN ('active', 'suspended')), '[]'::jsonb)
  );
END $$;

-- HQ: change limits at one level. p_values maps a limit to a number; at the client and number levels NULL
-- clears that override (it inherits again). Never applied backwards; each change is audited and queued.
CREATE FUNCTION public.hq_wa_caps_set(p_scope text, p_slug text, p_phone text, p_values jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_name text; v_value jsonb; v_number numeric; v_max numeric; v_before jsonb; v_after jsonb; v_effective jsonb;
  v_version bigint; v_actor text := coalesce(auth.uid()::text, 'service_role');
BEGIN
  PERFORM control_private.wa_caps_guard('whatsapp.caps.manage');
  IF p_scope NOT IN ('global', 'client', 'number') THEN RAISE EXCEPTION 'invalid_scope' USING ERRCODE = '22023'; END IF;
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023'; END IF;
  IF p_values IS NULL OR jsonb_typeof(p_values) <> 'object' OR p_values = '{}'::jsonb THEN RAISE EXCEPTION 'values_required' USING ERRCODE = '22023'; END IF;
  FOR v_name, v_value IN SELECT key, value FROM jsonb_each(p_values) LOOP
    IF NOT v_name = ANY(control_private.wa_caps_names()) THEN RAISE EXCEPTION 'unknown_limit' USING ERRCODE = '22023'; END IF;
    IF jsonb_typeof(v_value) = 'null' THEN
      IF p_scope = 'global' THEN RAISE EXCEPTION 'global_value_required' USING ERRCODE = '22023'; END IF;
      CONTINUE;
    END IF;
    IF jsonb_typeof(v_value) <> 'number' THEN RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023'; END IF;
    v_number := (v_value #>> '{}')::numeric;
    v_max := CASE v_name WHEN 'gentle_period_days' THEN 90 WHEN 'project_sends_per_hour' THEN 500
      WHEN 'included_proxy_gb' THEN 10000 WHEN 'grace_days' THEN 60 ELSE 1000 END;
    IF v_number < 0 OR v_number > v_max
       OR (v_name = 'included_proxy_gb' AND v_number <> round(v_number, 2))
       OR (v_name <> 'included_proxy_gb' AND v_number <> trunc(v_number)) THEN
      RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023', DETAIL = v_name;
    END IF;
  END LOOP;

  IF p_scope = 'global' THEN
    v_before := (SELECT to_jsonb(g) - 'id' - 'reason' - 'updated_by' - 'updated_at' FROM public.wa_caps_global g WHERE g.id FOR UPDATE);
    UPDATE public.wa_caps_global SET
      new_contact_daily_cap = CASE WHEN p_values ? 'new_contact_daily_cap' THEN (p_values ->> 'new_contact_daily_cap')::integer ELSE new_contact_daily_cap END,
      gentle_period_days = CASE WHEN p_values ? 'gentle_period_days' THEN (p_values ->> 'gentle_period_days')::integer ELSE gentle_period_days END,
      gentle_new_contact_daily_cap = CASE WHEN p_values ? 'gentle_new_contact_daily_cap' THEN (p_values ->> 'gentle_new_contact_daily_cap')::integer ELSE gentle_new_contact_daily_cap END,
      project_sends_per_hour = CASE WHEN p_values ? 'project_sends_per_hour' THEN (p_values ->> 'project_sends_per_hour')::integer ELSE project_sends_per_hour END,
      included_proxy_gb = CASE WHEN p_values ? 'included_proxy_gb' THEN (p_values ->> 'included_proxy_gb')::numeric ELSE included_proxy_gb END,
      grace_days = CASE WHEN p_values ? 'grace_days' THEN (p_values ->> 'grace_days')::integer ELSE grace_days END,
      reason = btrim(p_reason), updated_by = v_actor, updated_at = now()
    WHERE id;
    v_after := (SELECT to_jsonb(g) - 'id' - 'reason' - 'updated_by' - 'updated_at' FROM public.wa_caps_global g WHERE g.id);
    v_effective := control_private.wa_caps_effective(NULL, NULL);
  ELSE
    PERFORM 1 FROM public.fleet_companies WHERE slug = p_slug AND status IN ('active', 'suspended');
    IF NOT FOUND THEN RAISE EXCEPTION 'client_not_found' USING ERRCODE = 'P0002'; END IF;
    IF p_scope = 'client' THEN
      v_before := coalesce((SELECT jsonb_strip_nulls(to_jsonb(c) - 'company' - 'reason' - 'updated_by' - 'updated_at') FROM public.wa_caps_company c WHERE c.company = p_slug FOR UPDATE), '{}'::jsonb);
      INSERT INTO public.wa_caps_company(company) VALUES (p_slug) ON CONFLICT (company) DO NOTHING;
      UPDATE public.wa_caps_company SET
        new_contact_daily_cap = CASE WHEN p_values ? 'new_contact_daily_cap' THEN (p_values ->> 'new_contact_daily_cap')::integer ELSE new_contact_daily_cap END,
        gentle_period_days = CASE WHEN p_values ? 'gentle_period_days' THEN (p_values ->> 'gentle_period_days')::integer ELSE gentle_period_days END,
        gentle_new_contact_daily_cap = CASE WHEN p_values ? 'gentle_new_contact_daily_cap' THEN (p_values ->> 'gentle_new_contact_daily_cap')::integer ELSE gentle_new_contact_daily_cap END,
        project_sends_per_hour = CASE WHEN p_values ? 'project_sends_per_hour' THEN (p_values ->> 'project_sends_per_hour')::integer ELSE project_sends_per_hour END,
        included_proxy_gb = CASE WHEN p_values ? 'included_proxy_gb' THEN (p_values ->> 'included_proxy_gb')::numeric ELSE included_proxy_gb END,
        grace_days = CASE WHEN p_values ? 'grace_days' THEN (p_values ->> 'grace_days')::integer ELSE grace_days END,
        reason = btrim(p_reason), updated_by = v_actor, updated_at = now()
      WHERE company = p_slug;
      v_after := coalesce((SELECT jsonb_strip_nulls(to_jsonb(c) - 'company' - 'reason' - 'updated_by' - 'updated_at') FROM public.wa_caps_company c WHERE c.company = p_slug), '{}'::jsonb);
      IF v_after = '{}'::jsonb THEN DELETE FROM public.wa_caps_company WHERE company = p_slug; END IF;
      v_effective := control_private.wa_caps_effective(p_slug, NULL);
    ELSE
      IF coalesce(p_phone, '') !~ '^\+[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'invalid_phone' USING ERRCODE = '22023'; END IF;
      v_before := coalesce((SELECT jsonb_strip_nulls(to_jsonb(n) - 'company' - 'phone_e164' - 'reason' - 'updated_by' - 'updated_at') FROM public.wa_caps_number n WHERE n.company = p_slug AND n.phone_e164 = p_phone FOR UPDATE), '{}'::jsonb);
      INSERT INTO public.wa_caps_number(company, phone_e164) VALUES (p_slug, p_phone) ON CONFLICT (company, phone_e164) DO NOTHING;
      UPDATE public.wa_caps_number SET
        new_contact_daily_cap = CASE WHEN p_values ? 'new_contact_daily_cap' THEN (p_values ->> 'new_contact_daily_cap')::integer ELSE new_contact_daily_cap END,
        gentle_period_days = CASE WHEN p_values ? 'gentle_period_days' THEN (p_values ->> 'gentle_period_days')::integer ELSE gentle_period_days END,
        gentle_new_contact_daily_cap = CASE WHEN p_values ? 'gentle_new_contact_daily_cap' THEN (p_values ->> 'gentle_new_contact_daily_cap')::integer ELSE gentle_new_contact_daily_cap END,
        project_sends_per_hour = CASE WHEN p_values ? 'project_sends_per_hour' THEN (p_values ->> 'project_sends_per_hour')::integer ELSE project_sends_per_hour END,
        included_proxy_gb = CASE WHEN p_values ? 'included_proxy_gb' THEN (p_values ->> 'included_proxy_gb')::numeric ELSE included_proxy_gb END,
        grace_days = CASE WHEN p_values ? 'grace_days' THEN (p_values ->> 'grace_days')::integer ELSE grace_days END,
        reason = btrim(p_reason), updated_by = v_actor, updated_at = now()
      WHERE company = p_slug AND phone_e164 = p_phone;
      v_after := coalesce((SELECT jsonb_strip_nulls(to_jsonb(n) - 'company' - 'phone_e164' - 'reason' - 'updated_by' - 'updated_at') FROM public.wa_caps_number n WHERE n.company = p_slug AND n.phone_e164 = p_phone), '{}'::jsonb);
      IF v_after = '{}'::jsonb THEN DELETE FROM public.wa_caps_number WHERE company = p_slug AND phone_e164 = p_phone; END IF;
      v_effective := control_private.wa_caps_effective(p_slug, p_phone);
    END IF;
  END IF;

  -- The level being saved must not leave the gentle cap above the daily cap.
  IF (v_effective #>> '{gentle_new_contact_daily_cap,clamped}') = 'true' THEN
    RAISE EXCEPTION 'gentle_above_daily' USING ERRCODE = '22023';
  END IF;

  v_version := control_private.wa_caps_queue(CASE WHEN p_scope = 'global' THEN NULL ELSE p_slug END);
  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  VALUES (v_actor, 'wa_caps_set', CASE WHEN p_scope = 'global' THEN NULL ELSE p_slug END,
    jsonb_build_object('scope', p_scope, 'phone', CASE WHEN p_scope = 'number' THEN p_phone END,
      'before', v_before, 'after', v_after, 'reason', btrim(p_reason), 'version', v_version));
  RETURN jsonb_build_object('ok', true, 'scope', p_scope, 'effective', v_effective, 'version', v_version);
END $$;

-- HQ: Wassel-line orders a person must finish, oldest first, with the step and screen where the automation
-- stopped, who ordered it, who has taken it, and its checklist. An order a person marked done leaves the list.
CREATE FUNCTION public.hq_wa_lines_needing_help() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.wa_caps_guard('whatsapp.ops.view');
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', o.id, 'slug', o.company, 'nameAr', c.name_ar, 'nameEn', c.name_en, 'phone', o.phone_e164,
      'requesterName', o.requester_name, 'state', o.state, 'queue', o.queue, 'reason', o.failure_reason,
      'helpStep', o.automation #>> '{help,step}', 'helpReason', o.automation #>> '{help,reason}',
      'helpScreen', o.automation #>> '{help,screen}', 'helpAt', o.automation #>> '{help,at}',
      'unknownOutcome', coalesce((o.automation #>> '{help,unknown_outcome}')::boolean, false),
      'assignedTo', o.assigned_to,
      'assignedEmail', (SELECT f.email FROM public.fleet_operators f WHERE f.user_id::text = o.assigned_to),
      'retryRequested', o.automation ? 'retry',
      'checklist', o.checklist, 'createdAt', o.created_at, 'updatedAt', o.updated_at)
      ORDER BY coalesce((o.automation #>> '{help,at}')::timestamptz, o.updated_at), o.id)
    FROM public.wa_line_service_orders o JOIN public.fleet_companies c ON c.slug = o.company
    WHERE (o.state = 'needs_help' OR (o.queue = 'assisted' AND o.state NOT IN ('live', 'cancelled', 'number_banned')))
      AND NOT (o.automation ? 'done_at')), '[]'::jsonb);
END $$;

-- HQ: take an order (the operator who will call the client), mark it done, or retry it automatically.
CREATE FUNCTION public.hq_wa_line_take(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_order public.wa_line_service_orders;
BEGIN
  PERFORM control_private.wa_caps_guard('whatsapp.ops.lines');
  UPDATE public.wa_line_service_orders SET assigned_to = auth.uid()::text, updated_at = now()
   WHERE id = p_id AND state NOT IN ('live', 'cancelled', 'number_banned') RETURNING * INTO v_order;
  IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  VALUES (coalesce(auth.uid()::text, 'service_role'), 'wa_line_take', v_order.company, jsonb_build_object('order', p_id, 'phone', v_order.phone_e164));
  RETURN jsonb_build_object('ok', true, 'assignedTo', v_order.assigned_to);
END $$;

CREATE FUNCTION public.hq_wa_line_done(p_id uuid, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_order public.wa_line_service_orders;
BEGIN
  PERFORM control_private.wa_caps_guard('whatsapp.ops.lines');
  IF char_length(btrim(coalesce(p_note, ''))) < 3 THEN RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023'; END IF;
  -- Done only once the order has moved on from needs_help (the person has worked the checklist).
  IF EXISTS (SELECT 1 FROM public.wa_line_service_orders WHERE id = p_id AND state = 'needs_help') THEN
    RAISE EXCEPTION 'still_needs_help' USING ERRCODE = '22023';
  END IF;
  UPDATE public.wa_line_service_orders
     SET automation = automation || jsonb_build_object('done_at', now(), 'done_by', coalesce(auth.uid()::text, 'service_role'), 'done_note', btrim(p_note)),
         updated_at = now()
   WHERE id = p_id RETURNING * INTO v_order;
  IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  VALUES (coalesce(auth.uid()::text, 'service_role'), 'wa_line_done', v_order.company, jsonb_build_object('order', p_id, 'note', btrim(p_note), 'state', v_order.state));
  RETURN jsonb_build_object('ok', true);
END $$;

-- The line service resumes the order from its stopped step on its next pass (control_private.wa_line_retry_take).
CREATE FUNCTION public.hq_wa_line_retry(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_order public.wa_line_service_orders;
BEGIN
  PERFORM control_private.wa_caps_guard('whatsapp.ops.lines');
  SELECT * INTO v_order FROM public.wa_line_service_orders WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_order.state IN ('live', 'cancelled', 'number_banned') THEN RAISE EXCEPTION 'order_closed' USING ERRCODE = '22023'; END IF;
  IF NOT (v_order.automation ? 'help') THEN RAISE EXCEPTION 'nothing_to_retry' USING ERRCODE = '22023'; END IF;
  UPDATE public.wa_line_service_orders
     SET automation = (automation - 'wrong_codes' - 'wrong_pins') || jsonb_build_object('retry', jsonb_build_object(
           'step', automation #>> '{help,step}', 'reason', automation #>> '{help,reason}', 'at', now(),
           'by', coalesce(auth.uid()::text, 'service_role'))),
         updated_at = now()
   WHERE id = p_id;
  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  VALUES (coalesce(auth.uid()::text, 'service_role'), 'wa_line_retry', v_order.company,
    jsonb_build_object('order', p_id, 'step', v_order.automation #>> '{help,step}'));
  RETURN jsonb_build_object('ok', true, 'step', v_order.automation #>> '{help,step}');
END $$;

-- Service only: take up to p_limit retry requests once each, back on the automation queue, help cleared.
CREATE FUNCTION control_private.wa_line_retry_take(p_limit integer DEFAULT 5) RETURNS SETOF public.wa_line_service_orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN QUERY
  UPDATE public.wa_line_service_orders o
     SET queue = 'automation', automation = (o.automation - 'help') || jsonb_build_object('retry', o.automation -> 'retry', 'retried_at', now()),
         updated_at = now()
   WHERE o.id IN (SELECT r.id FROM public.wa_line_service_orders r
                   WHERE r.automation ? 'retry' AND NOT (r.automation ? 'retried_at') AND r.state NOT IN ('live', 'cancelled', 'number_banned')
                   ORDER BY r.updated_at LIMIT greatest(1, least(coalesce(p_limit, 5), 50)) FOR UPDATE SKIP LOCKED)
  RETURNING o.*;
END $$;

REVOKE ALL ON FUNCTION control_private.wa_caps_names(), control_private.wa_caps_guard(text),
  control_private.wa_caps_effective(text, text), control_private.wa_caps_for_company(text),
  control_private.wa_caps_queue(text), control_private.wa_caps_outbox_due(integer),
  control_private.wa_caps_outbox_attempt(text, bigint, boolean, text), control_private.wa_line_retry_take(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION control_private.wa_caps_effective(text, text), control_private.wa_caps_for_company(text),
  control_private.wa_caps_queue(text), control_private.wa_caps_outbox_due(integer),
  control_private.wa_caps_outbox_attempt(text, bigint, boolean, text), control_private.wa_line_retry_take(integer) TO service_role;
REVOKE ALL ON FUNCTION public.hq_wa_caps(), public.hq_wa_caps_set(text, text, text, jsonb, text),
  public.hq_wa_lines_needing_help(), public.hq_wa_line_take(uuid), public.hq_wa_line_done(uuid, text),
  public.hq_wa_line_retry(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hq_wa_caps(), public.hq_wa_caps_set(text, text, text, jsonb, text),
  public.hq_wa_lines_needing_help(), public.hq_wa_line_take(uuid), public.hq_wa_line_done(uuid, text),
  public.hq_wa_line_retry(uuid) TO authenticated;

COMMIT;

-- Control project's core registry and operating records. This file belongs only to the
-- control chain, never to a company's migration chain. The control project stores no client
-- business rows and no client service key. Each company is read only through its own monitor
-- address with a read-only token; readings stored here contain counts and states only.

CREATE SCHEMA control_private;

CREATE TABLE public.fleet_companies (
  slug text PRIMARY KEY CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  ref text UNIQUE NOT NULL,
  region text NOT NULL DEFAULT 'ap-south-1',
  origin text NOT NULL,
  version_origin text,
  hosting text,
  name_en text,
  name_ar text,
  edition text NOT NULL DEFAULT 'developers',
  ring text NOT NULL DEFAULT 'rest' CHECK (ring IN ('test', 'early', 'rest')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'offboarding', 'removed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.fleet_operators (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id),
  email text,
  active boolean NOT NULL DEFAULT true,
  added_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.fleet_permission_catalog (
  key text PRIMARY KEY,
  label_en text,
  label_ar text NOT NULL
);

INSERT INTO public.fleet_permission_catalog(key, label_en, label_ar) VALUES
  ('fleet.view', 'See the fleet', 'عرض أسطول الشركات'),
  ('fleet.release', 'Run releases', 'تشغيل الإصدارات'),
  ('fleet.offboard', 'Offboard a company', 'إنهاء اشتراك شركة'),
  ('fleet.costs.view', 'See fleet costs', 'عرض تكاليف الأسطول'),
  ('fleet.inventory.manage', 'Manage the account inventory', 'إدارة جرد الحسابات')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE public.fleet_operator_permissions (
  user_id uuid NOT NULL REFERENCES public.fleet_operators(user_id) ON DELETE CASCADE,
  key text NOT NULL REFERENCES public.fleet_permission_catalog(key) ON DELETE CASCADE,
  PRIMARY KEY (user_id, key)
);

CREATE TABLE public.fleet_audit (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor text,
  action text NOT NULL,
  slug text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE public.fleet_releases (
  id text PRIMARY KEY,
  sha text,
  stage text NOT NULL CHECK (stage IN ('preflight', 'test', 'paused', 'others', 'waves', 'released', 'stopped')),
  started_at timestamptz,
  released_at timestamptz,
  record jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.fleet_release_companies (
  release_id text NOT NULL REFERENCES public.fleet_releases(id) ON DELETE CASCADE,
  slug text NOT NULL REFERENCES public.fleet_companies(slug),
  result text,
  wave integer,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (release_id, slug)
);

CREATE TABLE public.fleet_health_readings (
  id bigserial PRIMARY KEY,
  slug text NOT NULL REFERENCES public.fleet_companies(slug),
  at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL CHECK (source IN ('monitor', 'supabase_status', 'smoke')),
  ok boolean,
  reading jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX fleet_health_readings_company_at ON public.fleet_health_readings(slug, at DESC);

CREATE TABLE public.fleet_alerts (
  id bigserial PRIMARY KEY,
  slug text,
  rule text NOT NULL,
  level text NOT NULL CHECK (level IN ('urgent', 'today', 'weekly')),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'closed')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz,
  closed_at timestamptz,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX fleet_alerts_one_open ON public.fleet_alerts(coalesce(slug, '*'), rule) WHERE state = 'open';

CREATE TABLE public.fleet_costs (
  id bigserial PRIMARY KEY,
  month date NOT NULL CHECK (month = date_trunc('month', month)::date),
  slug text,
  provider text NOT NULL,
  item text NOT NULL,
  amount_usd numeric(12,4),
  source text,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX fleet_costs_one_item ON public.fleet_costs(month, coalesce(slug, '*'), provider, item);

CREATE TABLE public.fleet_backups (
  id bigserial PRIMARY KEY,
  slug text NOT NULL REFERENCES public.fleet_companies(slug),
  kind text NOT NULL CHECK (kind IN ('nightly', 'restore_test')),
  started_at timestamptz NOT NULL,
  finished_at timestamptz,
  ok boolean,
  size_bytes bigint,
  checksum text,
  location text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE public.fleet_offboardings (
  slug text PRIMARY KEY REFERENCES public.fleet_companies(slug),
  started_at timestamptz NOT NULL DEFAULT now(),
  end_date date,
  step text,
  steps jsonb NOT NULL DEFAULT '{}'::jsonb,
  approved_list_hash text,
  approved_by text,
  finished_at timestamptz
);

CREATE TABLE public.fleet_inventory (
  id bigserial PRIMARY KEY,
  taken_at timestamptz NOT NULL DEFAULT now(),
  provider text NOT NULL,
  kind text NOT NULL,
  name text NOT NULL,
  state text,
  last_activity timestamptz,
  monthly_usd numeric,
  registry_slug text,
  decision text NOT NULL DEFAULT 'undecided' CHECK (decision IN ('undecided', 'keep', 'delete')),
  decided_by text
);

CREATE FUNCTION control_private.is_operator() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.fleet_operators o
    WHERE o.user_id = auth.uid() AND o.active
  );
$$;

CREATE FUNCTION control_private.can(key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT control_private.is_operator() AND EXISTS (
    SELECT 1 FROM public.fleet_operator_permissions p
    WHERE p.user_id = auth.uid() AND p.key = $1
  );
$$;

CREATE FUNCTION public.fleet_overview() RETURNS TABLE (
  slug text,
  name_en text,
  name_ar text,
  status text,
  ring text,
  edition text,
  latest_health_ok boolean,
  latest_health_at timestamptz,
  open_alert_count integer,
  worst_alert_level text,
  last_release_id text,
  last_release_result text,
  last_nightly_backup_ok boolean,
  last_nightly_backup_at timestamptz,
  month_cost_usd numeric
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_costs boolean;
BEGIN
  IF NOT control_private.can('fleet.view') THEN
    RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501';
  END IF;
  v_costs := control_private.can('fleet.costs.view');
  RETURN QUERY
    SELECT
      c.slug, c.name_en, c.name_ar, c.status, c.ring, c.edition,
      h.ok, h.at,
      coalesce(a.open_count, 0)::integer,
      a.worst_level,
      r.release_id, r.result,
      b.ok, coalesce(b.finished_at, b.started_at),
      CASE WHEN v_costs THEN coalesce(costs.total, 0::numeric) ELSE NULL::numeric END
    FROM public.fleet_companies c
    LEFT JOIN LATERAL (
      SELECT h1.ok, h1.at FROM public.fleet_health_readings h1
      WHERE h1.slug = c.slug ORDER BY h1.at DESC, h1.id DESC LIMIT 1
    ) h ON true
    LEFT JOIN LATERAL (
      SELECT
        count(*)::integer AS open_count,
        (array_agg(a1.level ORDER BY CASE a1.level WHEN 'urgent' THEN 1 WHEN 'today' THEN 2 ELSE 3 END, a1.opened_at, a1.id))[1] AS worst_level
      FROM public.fleet_alerts a1
      WHERE a1.state = 'open' AND (a1.slug = c.slug OR a1.slug IS NULL)
    ) a ON true
    LEFT JOIN LATERAL (
      SELECT rc.release_id, rc.result FROM public.fleet_release_companies rc
      WHERE rc.slug = c.slug ORDER BY rc.release_id DESC LIMIT 1
    ) r ON true
    LEFT JOIN LATERAL (
      SELECT b1.ok, b1.finished_at, b1.started_at FROM public.fleet_backups b1
      WHERE b1.slug = c.slug AND b1.kind = 'nightly'
      ORDER BY b1.started_at DESC, b1.id DESC LIMIT 1
    ) b ON true
    LEFT JOIN LATERAL (
      SELECT sum(cost1.amount_usd) AS total FROM public.fleet_costs cost1
      WHERE cost1.slug = c.slug AND cost1.month = date_trunc('month', current_date)::date
    ) costs ON true
    WHERE c.status <> 'removed'
    ORDER BY c.slug;
END;
$$;

CREATE FUNCTION public.fleet_open_alerts() RETURNS SETOF public.fleet_alerts
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF NOT control_private.can('fleet.view') THEN
    RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT a.* FROM public.fleet_alerts a
    WHERE a.state = 'open'
    ORDER BY CASE a.level WHEN 'urgent' THEN 1 WHEN 'today' THEN 2 ELSE 3 END, a.opened_at, a.id;
END;
$$;

CREATE FUNCTION control_private.release_save(p_record jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  company_key text;
  company_record jsonb;
BEGIN
  INSERT INTO public.fleet_releases(id, sha, stage, started_at, released_at, record, updated_at)
  VALUES (
    p_record->>'id', p_record->>'sha', p_record->>'stage',
    nullif(p_record->>'startedAt', '')::timestamptz,
    nullif(p_record->>'releasedAt', '')::timestamptz,
    p_record, now()
  )
  ON CONFLICT (id) DO UPDATE SET
    sha = excluded.sha, stage = excluded.stage, started_at = excluded.started_at,
    released_at = excluded.released_at, record = excluded.record, updated_at = now();

  FOR company_key, company_record IN
    SELECT e.key, e.value FROM jsonb_each(coalesce(p_record->'companies', '{}'::jsonb)) e
  LOOP
    INSERT INTO public.fleet_release_companies(release_id, slug, result, wave, detail, at)
    VALUES (
      p_record->>'id', company_key, company_record->>'result',
      nullif(company_record->>'wave', '')::integer, company_record,
      coalesce(
        nullif(company_record->>'at', '')::timestamptz,
        nullif(company_record->'readBack'->>'at', '')::timestamptz,
        now()
      )
    )
    ON CONFLICT (release_id, slug) DO UPDATE SET
      result = excluded.result, wave = excluded.wave, detail = excluded.detail, at = excluded.at;
  END LOOP;
END;
$$;

CREATE FUNCTION control_private.release_latest() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT r.record FROM public.fleet_releases r ORDER BY r.id DESC LIMIT 1;
$$;

CREATE FUNCTION control_private.health_record(p_slug text, p_source text, p_ok boolean, p_reading jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  INSERT INTO public.fleet_health_readings(slug, source, ok, reading)
  VALUES (p_slug, p_source, p_ok, coalesce(p_reading, '{}'::jsonb));
$$;

CREATE FUNCTION control_private.alert_raise(p_slug text, p_rule text, p_level text, p_detail jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  should_send boolean;
BEGIN
  INSERT INTO public.fleet_alerts(slug, rule, level, opened_at, last_sent_at, detail)
  VALUES (p_slug, p_rule, p_level, statement_timestamp(), statement_timestamp(), coalesce(p_detail, '{}'::jsonb))
  ON CONFLICT (coalesce(slug, '*'), rule) WHERE state = 'open'
  DO UPDATE SET
    level = excluded.level,
    detail = excluded.detail,
    last_sent_at = CASE
      WHEN fleet_alerts.last_sent_at IS NULL
        OR fleet_alerts.last_sent_at < statement_timestamp() - interval '4 hours'
      THEN statement_timestamp()
      ELSE fleet_alerts.last_sent_at
    END
  RETURNING last_sent_at = statement_timestamp() INTO should_send;
  RETURN should_send;
END;
$$;

CREATE FUNCTION control_private.alert_resolve(p_slug text, p_rule text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  UPDATE public.fleet_alerts a
  SET state = 'closed', closed_at = now()
  WHERE a.slug IS NOT DISTINCT FROM p_slug AND a.rule = p_rule AND a.state = 'open';
$$;

CREATE FUNCTION control_private.registry() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('companies', coalesce(jsonb_object_agg(
    c.slug,
    jsonb_build_object(
      'slug', c.slug,
      'ref', c.ref,
      'region', c.region,
      'origin', c.origin,
      'versionOrigin', c.version_origin,
      'hosting', c.hosting,
      'nameEn', c.name_en,
      'nameAr', c.name_ar,
      'edition', c.edition,
      'ring', c.ring,
      'status', c.status,
      'createdAt', to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )
  ), '{}'::jsonb))
  FROM public.fleet_companies c
  WHERE c.status <> 'removed';
$$;

CREATE FUNCTION control_private.company_upsert(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  INSERT INTO public.fleet_companies(
    slug, ref, region, origin, version_origin, hosting, name_en, name_ar,
    edition, ring, status, created_at, removed_at, updated_at
  ) VALUES (
    p->>'slug', p->>'ref', coalesce(p->>'region', 'ap-south-1'), p->>'origin',
    p->>'versionOrigin', p->>'hosting', p->>'nameEn', p->>'nameAr',
    coalesce(p->>'edition', 'developers'), coalesce(p->>'ring', 'rest'),
    coalesce(p->>'status', 'active'),
    coalesce(nullif(p->>'createdAt', '')::timestamptz, now()),
    CASE WHEN coalesce(p->>'status', 'active') = 'removed' THEN now() ELSE NULL END,
    now()
  )
  ON CONFLICT (slug) DO UPDATE SET
    ref = excluded.ref, region = excluded.region, origin = excluded.origin,
    version_origin = excluded.version_origin, hosting = excluded.hosting,
    name_en = excluded.name_en, name_ar = excluded.name_ar,
    edition = excluded.edition, ring = excluded.ring, status = excluded.status,
    created_at = excluded.created_at,
    removed_at = CASE
      WHEN excluded.status = 'removed' THEN coalesce(fleet_companies.removed_at, now())
      ELSE NULL
    END,
    updated_at = now();

  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  VALUES (coalesce(auth.uid()::text, 'service_role'), 'company_upsert', p->>'slug', jsonb_build_object('slug', p->>'slug'));
END;
$$;

CREATE FUNCTION control_private.company_set_status(p_slug text, p_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  previous_status text;
BEGIN
  UPDATE public.fleet_companies c
  SET
    status = p_status,
    removed_at = CASE WHEN p_status = 'removed' THEN coalesce(c.removed_at, now()) ELSE NULL END,
    updated_at = now()
  WHERE c.slug = p_slug
  RETURNING c.status INTO previous_status;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'company_not_found';
  END IF;

  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  VALUES (
    coalesce(auth.uid()::text, 'service_role'), 'company_set_status', p_slug,
    jsonb_build_object('status', p_status)
  );
END;
$$;

ALTER TABLE public.fleet_companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fleet_operators ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fleet_permission_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fleet_operator_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fleet_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fleet_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fleet_release_companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fleet_health_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fleet_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fleet_costs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fleet_backups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fleet_offboardings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fleet_inventory ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON SCHEMA control_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA control_private TO service_role;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA control_private FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA control_private TO service_role;
REVOKE ALL ON FUNCTION public.fleet_overview() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fleet_open_alerts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fleet_overview() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fleet_open_alerts() TO authenticated;

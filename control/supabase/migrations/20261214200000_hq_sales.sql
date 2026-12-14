-- Wassel HQ sales: the companies Wassel sells to, their people, every contact with them, the stage they are in, and
-- the brokers who referred them with each broker's commission. It is Wassel's own relationship data, never a client's
-- business rows. Audits carry numbers, stages and states only, never names, phone numbers or notes.
-- This file belongs only to the control chain.

SET LOCAL lock_timeout = '5s';

CREATE TABLE public.hq_sales_brokers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 160),
  kind text NOT NULL DEFAULT 'person' CHECK (kind IN ('person', 'company')),
  phone text CHECK (phone IS NULL OR (char_length(phone) <= 40 AND phone ~ '^[0-9+() -]+$')),
  email text CHECK (email IS NULL OR (char_length(email) <= 200 AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  commission_kind text NOT NULL DEFAULT 'percent' CHECK (commission_kind IN ('percent', 'fixed')),
  commission_percent numeric(5,2) CHECK (commission_percent IS NULL OR commission_percent BETWEEN 0 AND 100),
  commission_sar numeric(12,2) CHECK (commission_sar IS NULL OR commission_sar >= 0),
  note text CHECK (note IS NULL OR char_length(note) <= 2000),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.hq_sales_prospects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  ref text UNIQUE CHECK (ref IS NULL OR ref ~ '^[A-Z]-[0-9]{4,6}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 200),
  city text CHECK (city IS NULL OR char_length(city) <= 80),
  cities text CHECK (cities IS NULL OR char_length(cities) <= 300),
  checked text NOT NULL DEFAULT 'unverified'
    CHECK (checked IN ('confirmed', 'confirmed_web', 'wafi', 'maybe_not_residential', 'unverified')),
  data_source text CHECK (data_source IS NULL OR char_length(data_source) <= 200),
  wafi_licences text CHECK (wafi_licences IS NULL OR char_length(wafi_licences) <= 200),
  cr_number text CHECK (cr_number IS NULL OR char_length(cr_number) <= 40),
  projects integer CHECK (projects IS NULL OR projects >= 0),
  units text CHECK (units IS NULL OR char_length(units) <= 80),
  project_types text CHECK (project_types IS NULL OR char_length(project_types) <= 200),
  size_class text CHECK (size_class IS NULL OR char_length(size_class) <= 40),
  website text CHECK (website IS NULL OR char_length(website) <= 300),
  phone text CHECK (phone IS NULL OR char_length(phone) <= 80),
  email text CHECK (email IS NULL OR char_length(email) <= 200),
  social text CHECK (social IS NULL OR char_length(social) <= 600),
  about text CHECK (about IS NULL OR char_length(about) <= 1000),
  owner_id uuid REFERENCES public.fleet_operators(user_id),
  stage text NOT NULL DEFAULT 'lead' CHECK (stage IN ('lead', 'contacted', 'meeting', 'demo', 'trial', 'won', 'lost')),
  lead_source text CHECK (lead_source IS NULL OR lead_source IN
    ('referral', 'personal', 'event', 'linkedin', 'cold_call', 'whatsapp', 'website', 'other')),
  next_step text CHECK (next_step IS NULL OR char_length(next_step) <= 300),
  next_step_on date,
  lost_reason text CHECK (lost_reason IS NULL OR lost_reason IN
    ('price', 'other_system', 'timing', 'no_need', 'no_reply', 'not_developer', 'other')),
  notes text CHECK (notes IS NULL OR char_length(notes) <= 4000),
  website_request_id uuid REFERENCES public.hq_website_requests(id) ON DELETE SET NULL,
  client_slug text REFERENCES public.fleet_companies(slug),
  stage_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (stage = 'lost' OR lost_reason IS NULL)
);
CREATE INDEX hq_sales_prospects_stage ON public.hq_sales_prospects(stage, next_step_on);
CREATE INDEX hq_sales_prospects_owner ON public.hq_sales_prospects(owner_id);

CREATE TABLE public.hq_sales_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prospect_id uuid NOT NULL REFERENCES public.hq_sales_prospects(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  role text CHECK (role IS NULL OR char_length(role) <= 120),
  phone text CHECK (phone IS NULL OR (char_length(phone) <= 40 AND phone ~ '^[0-9+() -]+$')),
  email text CHECK (email IS NULL OR (char_length(email) <= 200 AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  main boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hq_sales_contacts_prospect ON public.hq_sales_contacts(prospect_id);
CREATE UNIQUE INDEX hq_sales_contacts_one_main ON public.hq_sales_contacts(prospect_id) WHERE main;

CREATE TABLE public.hq_sales_activities (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  prospect_id uuid NOT NULL REFERENCES public.hq_sales_prospects(id) ON DELETE CASCADE,
  happened_at timestamptz NOT NULL,
  kind text NOT NULL CHECK (kind IN ('call', 'whatsapp', 'email', 'meeting', 'demo', 'visit', 'other')),
  with_whom text CHECK (with_whom IS NULL OR char_length(with_whom) <= 120),
  outcome text NOT NULL CHECK (char_length(btrim(outcome)) BETWEEN 1 AND 2000),
  by_user uuid REFERENCES public.fleet_operators(user_id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hq_sales_activities_prospect ON public.hq_sales_activities(prospect_id, happened_at DESC);
CREATE INDEX hq_sales_activities_week ON public.hq_sales_activities(happened_at, kind);

CREATE TABLE public.hq_sales_stage_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  prospect_id uuid NOT NULL REFERENCES public.hq_sales_prospects(id) ON DELETE CASCADE,
  from_stage text,
  to_stage text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  by_user uuid REFERENCES public.fleet_operators(user_id)
);
CREATE INDEX hq_sales_stage_history_prospect ON public.hq_sales_stage_history(prospect_id, at);

CREATE TABLE public.hq_sales_referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prospect_id uuid NOT NULL REFERENCES public.hq_sales_prospects(id) ON DELETE CASCADE,
  broker_id uuid NOT NULL REFERENCES public.hq_sales_brokers(id),
  referred_on date NOT NULL,
  commission_kind text NOT NULL CHECK (commission_kind IN ('percent', 'fixed')),
  commission_percent numeric(5,2) CHECK (commission_percent IS NULL OR commission_percent BETWEEN 0 AND 100),
  commission_sar numeric(12,2) CHECK (commission_sar IS NULL OR commission_sar >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'due', 'paid', 'cancelled')),
  paid_on date,
  paid_sar numeric(12,2) CHECK (paid_sar IS NULL OR paid_sar >= 0),
  paid_by uuid REFERENCES public.fleet_operators(user_id),
  note text CHECK (note IS NULL OR char_length(note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (prospect_id, broker_id),
  -- A paid referral carries its day and amount; any other carries neither.
  CHECK ((status = 'paid' AND paid_on IS NOT NULL AND paid_sar IS NOT NULL)
    OR (status <> 'paid' AND paid_on IS NULL AND paid_sar IS NULL))
);
CREATE INDEX hq_sales_referrals_broker ON public.hq_sales_referrals(broker_id);

ALTER TABLE public.hq_sales_brokers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_sales_prospects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_sales_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_sales_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_sales_stage_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_sales_referrals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hq_sales_brokers, public.hq_sales_prospects, public.hq_sales_contacts, public.hq_sales_activities,
  public.hq_sales_stage_history, public.hq_sales_referrals FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.hq_sales_brokers, public.hq_sales_prospects, public.hq_sales_contacts, public.hq_sales_activities,
  public.hq_sales_stage_history, public.hq_sales_referrals TO service_role;
REVOKE ALL ON SEQUENCE public.hq_sales_brokers_number_seq, public.hq_sales_prospects_number_seq,
  public.hq_sales_activities_id_seq, public.hq_sales_stage_history_id_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON SEQUENCE public.hq_sales_brokers_number_seq, public.hq_sales_prospects_number_seq,
  public.hq_sales_activities_id_seq, public.hq_sales_stage_history_id_seq TO service_role;

INSERT INTO public.fleet_permission_catalog(key, label_en, label_ar) VALUES
  ('hq.sales.view', 'See sales companies', 'عرض شركات المبيعات'),
  ('hq.sales.manage', 'Work on sales companies', 'متابعة شركات المبيعات'),
  ('hq.sales.brokers.view', 'See brokers and their commission', 'عرض الوسطاء وعمولاتهم'),
  ('hq.sales.brokers.manage', 'Manage brokers and their commission', 'إدارة الوسطاء وعمولاتهم')
ON CONFLICT (key) DO NOTHING;

-- Today the people who manage HQ's users get the whole section; the owner hands it to others on the Users page.
INSERT INTO public.fleet_operator_permissions(user_id, key)
SELECT p.user_id, permission.key
FROM public.fleet_operator_permissions p
JOIN public.fleet_operators o ON o.user_id = p.user_id AND o.active
CROSS JOIN (VALUES ('hq.sales.view'), ('hq.sales.manage'), ('hq.sales.brokers.view'), ('hq.sales.brokers.manage'))
  AS permission(key)
WHERE p.key = 'hq.users.manage'
ON CONFLICT DO NOTHING;

-- One reader for every optional text value: absent keeps, null or blank clears, anything else is refused by name.
CREATE FUNCTION control_private.hq_sales_text(p jsonb, p_key text, p_max integer) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v text;
BEGIN
  IF coalesce(jsonb_typeof(p -> p_key), 'null') = 'null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(p -> p_key) <> 'string' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = p_key;
  END IF;
  v := nullif(btrim(p ->> p_key), '');
  IF char_length(v) > p_max THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = p_key;
  END IF;
  RETURN v;
END $$;

CREATE FUNCTION control_private.hq_sales_in(p_value text, p_allowed text[], p_key text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_value IS NOT NULL AND NOT (p_value = ANY (p_allowed)) THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = p_key;
  END IF;
  RETURN p_value;
END $$;

CREATE FUNCTION control_private.hq_sales_date(p jsonb, p_key text) RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v text;
BEGIN
  v := control_private.hq_sales_text(p, p_key, 10);
  IF v IS NULL THEN RETURN NULL; END IF;
  IF v !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = p_key;
  END IF;
  RETURN v::date;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
  RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = p_key;
END $$;

CREATE FUNCTION control_private.hq_sales_amount(p jsonb, p_key text, p_max numeric) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF coalesce(jsonb_typeof(p -> p_key), 'null') = 'null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(p -> p_key) <> 'number' OR (p ->> p_key)::numeric < 0 OR (p ->> p_key)::numeric > p_max THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = p_key;
  END IF;
  RETURN round((p ->> p_key)::numeric, 2);
END $$;

CREATE FUNCTION control_private.hq_sales_phone(p jsonb, p_key text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v text := control_private.hq_sales_text(p, p_key, 40);
BEGIN
  IF v IS NOT NULL AND v !~ '^[0-9+() -]+$' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = p_key;
  END IF;
  RETURN v;
END $$;

CREATE FUNCTION control_private.hq_sales_email(p jsonb, p_key text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v text := lower(control_private.hq_sales_text(p, p_key, 200));
BEGIN
  IF v IS NOT NULL AND v !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = p_key;
  END IF;
  RETURN v;
END $$;

-- The list: every company with what a salesperson sorts and filters by. Broker names only with brokers.view.
CREATE FUNCTION public.hq_sales_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_brokers boolean;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.view');
  v_brokers := control_private.can('hq.sales.brokers.view');
  RETURN jsonb_build_object(
    'today', control_private.hq_today(),
    'brokersVisible', v_brokers,
    'owners', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.user_id, 'name', o.full_name, 'email', o.email)
        ORDER BY coalesce(o.full_name, o.email)), '[]'::jsonb)
      FROM public.fleet_operators o
      WHERE o.active AND EXISTS (
        SELECT 1 FROM public.fleet_operator_permissions k WHERE k.user_id = o.user_id AND k.key = 'hq.sales.manage')
    ),
    'items', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'number', p.number, 'name', p.name, 'city', p.city, 'checked', p.checked, 'stage', p.stage,
        'ownerId', p.owner_id, 'source', p.lead_source, 'nextStep', p.next_step, 'nextStepOn', p.next_step_on,
        'lastContactAt', a.last_at, 'contacts', coalesce(a.n, 0), 'units', p.units, 'projects', p.projects,
        'stageChangedAt', p.stage_changed_at, 'updatedAt', p.updated_at,
        'brokers', CASE WHEN v_brokers THEN (
          SELECT coalesce(jsonb_agg(b.name ORDER BY r.referred_on), '[]'::jsonb)
          FROM public.hq_sales_referrals r JOIN public.hq_sales_brokers b ON b.id = r.broker_id
          WHERE r.prospect_id = p.id) END
      ) ORDER BY p.number), '[]'::jsonb)
      FROM public.hq_sales_prospects p
      LEFT JOIN LATERAL (
        SELECT max(x.happened_at) AS last_at, count(*) AS n FROM public.hq_sales_activities x WHERE x.prospect_id = p.id
      ) a ON true
    ),
    'meetingsThisWeek', (
      SELECT count(*) FROM public.hq_sales_activities x
      WHERE x.kind IN ('meeting', 'demo')
        AND (x.happened_at AT TIME ZONE 'Asia/Riyadh')::date
          >= control_private.hq_today() - extract(dow FROM control_private.hq_today())::integer
    )
  );
END $$;

CREATE FUNCTION control_private.hq_sales_referral_json(r public.hq_sales_referrals) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', r.id, 'prospectId', r.prospect_id, 'brokerId', r.broker_id, 'brokerName', b.name, 'referredOn', r.referred_on,
    'commissionKind', r.commission_kind, 'commissionPercent', r.commission_percent, 'commissionSar', r.commission_sar,
    'status', r.status, 'paidOn', r.paid_on, 'paidSar', r.paid_sar, 'note', r.note)
  FROM public.hq_sales_brokers b WHERE b.id = r.broker_id;
$$;

-- One company with its people, contacts log, stage history and (with brokers.view) its referrals.
CREATE FUNCTION public.hq_sales_prospect(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE p public.hq_sales_prospects; v_brokers boolean;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.view');
  v_brokers := control_private.can('hq.sales.brokers.view');
  SELECT * INTO p FROM public.hq_sales_prospects x WHERE x.id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'prospect_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object(
    'prospect', jsonb_build_object(
      'id', p.id, 'number', p.number, 'ref', p.ref, 'name', p.name, 'city', p.city, 'cities', p.cities,
      'checked', p.checked, 'dataSource', p.data_source, 'wafiLicences', p.wafi_licences, 'crNumber', p.cr_number,
      'projects', p.projects, 'units', p.units, 'projectTypes', p.project_types, 'sizeClass', p.size_class,
      'website', p.website, 'phone', p.phone, 'email', p.email, 'social', p.social, 'about', p.about,
      'ownerId', p.owner_id, 'stage', p.stage, 'source', p.lead_source, 'nextStep', p.next_step,
      'nextStepOn', p.next_step_on, 'lostReason', p.lost_reason, 'notes', p.notes, 'clientSlug', p.client_slug,
      'websiteRequestId', p.website_request_id, 'stageChangedAt', p.stage_changed_at, 'createdAt', p.created_at,
      'updatedAt', p.updated_at),
    'contacts', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'role', c.role, 'phone', c.phone,
        'email', c.email, 'main', c.main) ORDER BY c.main DESC, c.created_at), '[]'::jsonb)
      FROM public.hq_sales_contacts c WHERE c.prospect_id = p.id),
    'activities', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'at', a.happened_at, 'kind', a.kind,
        'withWhom', a.with_whom, 'outcome', a.outcome, 'byName', CASE WHEN o.user_id IS NULL THEN NULL ELSE coalesce(o.full_name, '') END)
        ORDER BY a.happened_at DESC, a.id DESC), '[]'::jsonb)
      FROM public.hq_sales_activities a LEFT JOIN public.fleet_operators o ON o.user_id = a.by_user
      WHERE a.prospect_id = p.id),
    'history', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('from', h.from_stage, 'to', h.to_stage, 'at', h.at,
        'byName', CASE WHEN o.user_id IS NULL THEN NULL ELSE coalesce(o.full_name, '') END) ORDER BY h.at DESC, h.id DESC), '[]'::jsonb)
      FROM public.hq_sales_stage_history h LEFT JOIN public.fleet_operators o ON o.user_id = h.by_user
      WHERE h.prospect_id = p.id),
    'brokersVisible', v_brokers,
    'referrals', CASE WHEN v_brokers THEN (
      SELECT coalesce(jsonb_agg(control_private.hq_sales_referral_json(r) ORDER BY r.referred_on), '[]'::jsonb)
      FROM public.hq_sales_referrals r WHERE r.prospect_id = p.id) ELSE NULL END
  );
END $$;

-- Moves a company to a stage, records the move, and makes waiting commissions due once the company signs.
CREATE FUNCTION control_private.hq_sales_set_stage(p_id uuid, p_from text, p_to text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF p_from IS NOT DISTINCT FROM p_to THEN RETURN; END IF;
  UPDATE public.hq_sales_prospects SET stage_changed_at = now() WHERE id = p_id;
  INSERT INTO public.hq_sales_stage_history(prospect_id, from_stage, to_stage, by_user)
  VALUES (p_id, p_from, p_to, auth.uid());
  IF p_to = 'won' THEN
    UPDATE public.hq_sales_referrals SET status = 'due', updated_at = now() WHERE prospect_id = p_id AND status = 'pending';
  ELSIF p_from = 'won' THEN
    UPDATE public.hq_sales_referrals SET status = 'pending', updated_at = now() WHERE prospect_id = p_id AND status = 'due';
  END IF;
END $$;

-- Adds (p_id NULL) or changes a company. Only the keys present in p_fields change.
CREATE FUNCTION public.hq_sales_prospect_save(p_id uuid, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_before public.hq_sales_prospects;
  v_after public.hq_sales_prospects;
  v_owner uuid;
  v_name text;
  v_stage text;
  v_lost text;
  v_projects integer;
  v_request_text text;
  v_request uuid;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.manage');
  IF jsonb_typeof(p_fields) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'fields';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_fields) k WHERE k NOT IN (
    'name', 'city', 'checked', 'website', 'phone', 'email', 'social', 'about', 'crNumber', 'projects', 'units',
    'projectTypes', 'ownerId', 'stage', 'source', 'nextStep', 'nextStepOn', 'lostReason', 'notes', 'websiteRequestId')) THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'fields';
  END IF;

  IF p_fields ? 'ownerId' AND jsonb_typeof(p_fields -> 'ownerId') = 'string' THEN
    BEGIN
      v_owner := (p_fields ->> 'ownerId')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'ownerId';
    END;
    IF NOT EXISTS (SELECT 1 FROM public.fleet_operators o WHERE o.user_id = v_owner AND o.active) THEN
      RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'ownerId';
    END IF;
  ELSIF p_fields ? 'ownerId' AND jsonb_typeof(p_fields -> 'ownerId') <> 'null' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'ownerId';
  END IF;
  IF p_fields ? 'projects' AND coalesce(jsonb_typeof(p_fields -> 'projects'), 'null') NOT IN ('number', 'null') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'projects';
  END IF;
  v_projects := CASE WHEN jsonb_typeof(p_fields -> 'projects') = 'number' THEN (p_fields ->> 'projects')::numeric::integer END;
  IF v_projects < 0 THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'projects'; END IF;
  -- A website request is linked only by the id of one that exists.
  v_request_text := control_private.hq_sales_text(p_fields, 'websiteRequestId', 36);
  IF v_request_text IS NOT NULL THEN
    IF v_request_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR NOT EXISTS (SELECT 1 FROM public.hq_website_requests w WHERE w.id = v_request_text::uuid) THEN
      RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'websiteRequestId';
    END IF;
    v_request := v_request_text::uuid;
  END IF;

  IF p_id IS NULL THEN
    v_name := control_private.hq_sales_text(p_fields, 'name', 200);
    IF v_name IS NULL OR char_length(v_name) < 2 THEN
      RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'name';
    END IF;
    INSERT INTO public.hq_sales_prospects(name, checked, owner_id, stage, data_source)
    VALUES (v_name, 'unverified', coalesce(v_owner, auth.uid()), 'lead', 'HQ')
    RETURNING * INTO v_before;
    INSERT INTO public.hq_sales_stage_history(prospect_id, from_stage, to_stage, by_user)
    VALUES (v_before.id, NULL, 'lead', auth.uid());
  ELSE
    SELECT * INTO v_before FROM public.hq_sales_prospects x WHERE x.id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'prospect_not_found' USING ERRCODE = 'P0002'; END IF;
  END IF;

  v_stage := CASE WHEN p_fields ? 'stage' THEN control_private.hq_sales_in(
    control_private.hq_sales_text(p_fields, 'stage', 20),
    ARRAY['lead', 'contacted', 'meeting', 'demo', 'trial', 'won', 'lost'], 'stage') ELSE v_before.stage END;
  IF v_stage IS NULL THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'stage'; END IF;
  v_lost := CASE WHEN p_fields ? 'lostReason' THEN control_private.hq_sales_in(
    control_private.hq_sales_text(p_fields, 'lostReason', 20),
    ARRAY['price', 'other_system', 'timing', 'no_need', 'no_reply', 'not_developer', 'other'], 'lostReason')
    ELSE v_before.lost_reason END;
  IF v_stage = 'lost' AND v_lost IS NULL THEN
    RAISE EXCEPTION 'lost_reason_required' USING ERRCODE = '22023', DETAIL = 'lostReason';
  END IF;
  IF v_stage <> 'lost' THEN v_lost := NULL; END IF;

  UPDATE public.hq_sales_prospects x SET
    name = CASE WHEN p_fields ? 'name' THEN coalesce(control_private.hq_sales_text(p_fields, 'name', 200), x.name) ELSE x.name END,
    city = CASE WHEN p_fields ? 'city' THEN control_private.hq_sales_text(p_fields, 'city', 80) ELSE x.city END,
    checked = CASE WHEN p_fields ? 'checked' THEN coalesce(control_private.hq_sales_in(control_private.hq_sales_text(p_fields, 'checked', 30),
      ARRAY['confirmed', 'confirmed_web', 'wafi', 'maybe_not_residential', 'unverified'], 'checked'), 'unverified') ELSE x.checked END,
    website = CASE WHEN p_fields ? 'website' THEN control_private.hq_sales_text(p_fields, 'website', 300) ELSE x.website END,
    phone = CASE WHEN p_fields ? 'phone' THEN control_private.hq_sales_phone(p_fields, 'phone') ELSE x.phone END,
    email = CASE WHEN p_fields ? 'email' THEN control_private.hq_sales_email(p_fields, 'email') ELSE x.email END,
    social = CASE WHEN p_fields ? 'social' THEN control_private.hq_sales_text(p_fields, 'social', 600) ELSE x.social END,
    about = CASE WHEN p_fields ? 'about' THEN control_private.hq_sales_text(p_fields, 'about', 1000) ELSE x.about END,
    cr_number = CASE WHEN p_fields ? 'crNumber' THEN control_private.hq_sales_text(p_fields, 'crNumber', 40) ELSE x.cr_number END,
    projects = CASE WHEN p_fields ? 'projects' THEN v_projects ELSE x.projects END,
    units = CASE WHEN p_fields ? 'units' THEN control_private.hq_sales_text(p_fields, 'units', 80) ELSE x.units END,
    project_types = CASE WHEN p_fields ? 'projectTypes' THEN control_private.hq_sales_text(p_fields, 'projectTypes', 200) ELSE x.project_types END,
    owner_id = CASE WHEN p_fields ? 'ownerId' THEN v_owner ELSE x.owner_id END,
    stage = v_stage,
    lost_reason = v_lost,
    lead_source = CASE WHEN p_fields ? 'source' THEN control_private.hq_sales_in(control_private.hq_sales_text(p_fields, 'source', 20),
      ARRAY['referral', 'personal', 'event', 'linkedin', 'cold_call', 'whatsapp', 'website', 'other'], 'source') ELSE x.lead_source END,
    next_step = CASE WHEN p_fields ? 'nextStep' THEN control_private.hq_sales_text(p_fields, 'nextStep', 300) ELSE x.next_step END,
    next_step_on = CASE WHEN p_fields ? 'nextStepOn' THEN control_private.hq_sales_date(p_fields, 'nextStepOn') ELSE x.next_step_on END,
    notes = CASE WHEN p_fields ? 'notes' THEN control_private.hq_sales_text(p_fields, 'notes', 4000) ELSE x.notes END,
    website_request_id = CASE WHEN p_fields ? 'websiteRequestId' THEN v_request ELSE x.website_request_id END,
    updated_at = now()
  WHERE x.id = v_before.id
  RETURNING * INTO v_after;

  PERFORM control_private.hq_sales_set_stage(v_after.id, CASE WHEN p_id IS NULL THEN 'lead' ELSE v_before.stage END, v_after.stage);
  PERFORM control_private.hq_audit(CASE WHEN p_id IS NULL THEN 'sales_prospect_added' ELSE 'sales_prospect_saved' END, NULL,
    jsonb_build_object('number', v_after.number, 'before', CASE WHEN p_id IS NULL THEN NULL ELSE v_before.stage END,
      'after', v_after.stage));
  RETURN jsonb_build_object('ok', true, 'id', v_after.id, 'number', v_after.number, 'stage', v_after.stage);
END $$;

-- Logs one contact. The company's next step may change in the same call (nextStep / nextStepOn present).
CREATE FUNCTION public.hq_sales_activity_add(p_prospect uuid, p_activity jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_number bigint;
  v_at timestamptz;
  v_kind text;
  v_outcome text;
  v_id bigint;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.manage');
  IF jsonb_typeof(p_activity) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'activity';
  END IF;
  SELECT number INTO v_number FROM public.hq_sales_prospects WHERE id = p_prospect FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'prospect_not_found' USING ERRCODE = 'P0002'; END IF;
  v_kind := control_private.hq_sales_in(control_private.hq_sales_text(p_activity, 'kind', 20),
    ARRAY['call', 'whatsapp', 'email', 'meeting', 'demo', 'visit', 'other'], 'kind');
  IF v_kind IS NULL THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'kind'; END IF;
  v_outcome := control_private.hq_sales_text(p_activity, 'outcome', 2000);
  IF v_outcome IS NULL THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'outcome'; END IF;
  BEGIN
    v_at := coalesce(nullif(p_activity ->> 'at', '')::timestamptz, now());
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'at';
  END;
  IF v_at > now() + interval '5 minutes' OR v_at < now() - interval '2 years' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'at';
  END IF;
  INSERT INTO public.hq_sales_activities(prospect_id, happened_at, kind, with_whom, outcome, by_user)
  VALUES (p_prospect, v_at, v_kind, control_private.hq_sales_text(p_activity, 'withWhom', 120), v_outcome, auth.uid())
  RETURNING id INTO v_id;
  UPDATE public.hq_sales_prospects x SET
    next_step = CASE WHEN p_activity ? 'nextStep' THEN control_private.hq_sales_text(p_activity, 'nextStep', 300) ELSE x.next_step END,
    next_step_on = CASE WHEN p_activity ? 'nextStepOn' THEN control_private.hq_sales_date(p_activity, 'nextStepOn') ELSE x.next_step_on END,
    updated_at = now()
  WHERE x.id = p_prospect;
  PERFORM control_private.hq_audit('sales_activity_added', NULL, jsonb_build_object('number', v_number, 'kind', v_kind));
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $$;

-- Adds (p_id NULL) or changes one person at a company.
CREATE FUNCTION public.hq_sales_contact_save(p_prospect uuid, p_id uuid, p_contact jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_name text; v_main boolean; v_id uuid; v_number bigint;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.manage');
  IF jsonb_typeof(p_contact) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'contact';
  END IF;
  SELECT number INTO v_number FROM public.hq_sales_prospects WHERE id = p_prospect FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'prospect_not_found' USING ERRCODE = 'P0002'; END IF;
  v_name := control_private.hq_sales_text(p_contact, 'name', 120);
  IF v_name IS NULL OR char_length(v_name) < 2 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'name';
  END IF;
  IF coalesce(jsonb_typeof(p_contact -> 'main'), 'null') NOT IN ('boolean', 'null') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'main';
  END IF;
  v_main := coalesce((p_contact ->> 'main')::boolean, false);
  IF v_main THEN
    UPDATE public.hq_sales_contacts SET main = false WHERE prospect_id = p_prospect AND main AND id IS DISTINCT FROM p_id;
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.hq_sales_contacts(prospect_id, name, role, phone, email, main)
    VALUES (p_prospect, v_name, control_private.hq_sales_text(p_contact, 'role', 120),
      control_private.hq_sales_phone(p_contact, 'phone'), control_private.hq_sales_email(p_contact, 'email'), v_main)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.hq_sales_contacts SET name = v_name, role = control_private.hq_sales_text(p_contact, 'role', 120),
      phone = control_private.hq_sales_phone(p_contact, 'phone'), email = control_private.hq_sales_email(p_contact, 'email'),
      main = v_main
    WHERE id = p_id AND prospect_id = p_prospect
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'contact_not_found' USING ERRCODE = 'P0002'; END IF;
  END IF;
  PERFORM control_private.hq_audit('sales_contact_saved', NULL, jsonb_build_object('number', v_number));
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $$;

CREATE FUNCTION public.hq_sales_contact_delete(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_number bigint;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.manage');
  SELECT p.number INTO v_number FROM public.hq_sales_contacts c JOIN public.hq_sales_prospects p ON p.id = c.prospect_id
  WHERE c.id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'contact_not_found' USING ERRCODE = 'P0002'; END IF;
  DELETE FROM public.hq_sales_contacts WHERE id = p_id;
  PERFORM control_private.hq_audit('sales_contact_deleted', NULL, jsonb_build_object('number', v_number));
  RETURN jsonb_build_object('ok', true, 'id', p_id, 'deleted', true);
END $$;

-- Brokers with how many companies they brought, how many signed, and their commission due and paid.
CREATE FUNCTION public.hq_sales_brokers() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.sales.brokers.view');
  RETURN jsonb_build_object('items', (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id, 'number', b.number, 'name', b.name, 'kind', b.kind, 'phone', b.phone, 'email', b.email,
      'commissionKind', b.commission_kind, 'commissionPercent', b.commission_percent, 'commissionSar', b.commission_sar,
      'note', b.note, 'active', b.active,
      'referred', (SELECT count(*) FROM public.hq_sales_referrals r WHERE r.broker_id = b.id),
      'won', (SELECT count(*) FROM public.hq_sales_referrals r JOIN public.hq_sales_prospects p ON p.id = r.prospect_id
        WHERE r.broker_id = b.id AND p.stage = 'won'),
      'due', (SELECT count(*) FROM public.hq_sales_referrals r WHERE r.broker_id = b.id AND r.status = 'due'),
      'paid', (SELECT count(*) FROM public.hq_sales_referrals r WHERE r.broker_id = b.id AND r.status = 'paid'),
      -- Due money is known only for fixed terms; a percentage waits for the first-year subscription, so it is counted.
      'dueFixedSar', (SELECT coalesce(sum(r.commission_sar), 0) FROM public.hq_sales_referrals r
        WHERE r.broker_id = b.id AND r.status = 'due' AND r.commission_kind = 'fixed'),
      'duePercent', (SELECT count(*) FROM public.hq_sales_referrals r
        WHERE r.broker_id = b.id AND r.status = 'due' AND r.commission_kind = 'percent'),
      'paidSar', (SELECT coalesce(sum(r.paid_sar), 0) FROM public.hq_sales_referrals r WHERE r.broker_id = b.id AND r.status = 'paid'),
      'referrals', (SELECT coalesce(jsonb_agg(control_private.hq_sales_referral_json(r)
          || jsonb_build_object('prospectName', p.name, 'prospectStage', p.stage) ORDER BY r.referred_on DESC), '[]'::jsonb)
        FROM public.hq_sales_referrals r JOIN public.hq_sales_prospects p ON p.id = r.prospect_id WHERE r.broker_id = b.id)
    ) ORDER BY b.active DESC, b.name), '[]'::jsonb)
    FROM public.hq_sales_brokers b
  ));
END $$;

CREATE FUNCTION public.hq_sales_broker_save(p_id uuid, p_broker jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_name text; v_kind text; v_ckind text; v_id uuid; v_number bigint; v_active boolean;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.brokers.manage');
  IF jsonb_typeof(p_broker) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'broker';
  END IF;
  v_name := control_private.hq_sales_text(p_broker, 'name', 160);
  IF v_name IS NULL OR char_length(v_name) < 2 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'name';
  END IF;
  v_kind := coalesce(control_private.hq_sales_in(control_private.hq_sales_text(p_broker, 'kind', 10),
    ARRAY['person', 'company'], 'kind'), 'person');
  v_ckind := coalesce(control_private.hq_sales_in(control_private.hq_sales_text(p_broker, 'commissionKind', 10),
    ARRAY['percent', 'fixed'], 'commissionKind'), 'percent');
  IF coalesce(jsonb_typeof(p_broker -> 'active'), 'null') NOT IN ('boolean', 'null') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'active';
  END IF;
  v_active := coalesce((p_broker ->> 'active')::boolean, true);
  IF p_id IS NULL THEN
    INSERT INTO public.hq_sales_brokers(name, kind, phone, email, commission_kind, commission_percent, commission_sar, note, active)
    VALUES (v_name, v_kind, control_private.hq_sales_phone(p_broker, 'phone'), control_private.hq_sales_email(p_broker, 'email'),
      v_ckind, control_private.hq_sales_amount(p_broker, 'commissionPercent', 100),
      control_private.hq_sales_amount(p_broker, 'commissionSar', 10000000), control_private.hq_sales_text(p_broker, 'note', 2000),
      v_active)
    RETURNING id, number INTO v_id, v_number;
  ELSE
    UPDATE public.hq_sales_brokers SET name = v_name, kind = v_kind, phone = control_private.hq_sales_phone(p_broker, 'phone'),
      email = control_private.hq_sales_email(p_broker, 'email'), commission_kind = v_ckind,
      commission_percent = control_private.hq_sales_amount(p_broker, 'commissionPercent', 100),
      commission_sar = control_private.hq_sales_amount(p_broker, 'commissionSar', 10000000),
      note = control_private.hq_sales_text(p_broker, 'note', 2000), active = v_active, updated_at = now()
    WHERE id = p_id
    RETURNING id, number INTO v_id, v_number;
    IF v_id IS NULL THEN RAISE EXCEPTION 'broker_not_found' USING ERRCODE = 'P0002'; END IF;
  END IF;
  PERFORM control_private.hq_audit('sales_broker_saved', NULL, jsonb_build_object('broker', v_number));
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'number', v_number);
END $$;

-- Records that a broker brought a company, with this company's commission (the broker's terms unless given).
-- What a referral that is neither cancelled nor paid owes: due once the company signed, else waiting for it.
CREATE FUNCTION control_private.hq_sales_referral_status(p_stage text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_stage = 'won' THEN 'due' ELSE 'pending' END;
$$;

-- Adds or replaces a company's referral by one broker. Every field is replaced: a key left out takes its default
-- (the day to today, the terms to the broker's). Status: absent keeps a cancelled one cancelled and otherwise follows
-- the company's stage; 'active' reopens a cancelled one; 'cancelled'; or 'paid' with its day and amount. 'pending'
-- and 'due' are never set by hand. A paid referral is final: only hq_sales_referral_unpay changes it.
CREATE FUNCTION public.hq_sales_referral_save(p_prospect uuid, p_broker uuid, p_referral jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  b public.hq_sales_brokers;
  p public.hq_sales_prospects;
  v_old public.hq_sales_referrals;
  v_asked text;
  v_status text;
  v_paid date;
  v_paid_sar numeric;
  v_kind text;
  v_row public.hq_sales_referrals;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.brokers.manage');
  IF jsonb_typeof(p_referral) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'referral';
  END IF;
  SELECT * INTO p FROM public.hq_sales_prospects WHERE id = p_prospect FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'prospect_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO b FROM public.hq_sales_brokers WHERE id = p_broker;
  IF NOT FOUND THEN RAISE EXCEPTION 'broker_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_old FROM public.hq_sales_referrals WHERE prospect_id = p_prospect AND broker_id = p_broker FOR UPDATE;
  IF FOUND AND v_old.status = 'paid' THEN
    RAISE EXCEPTION 'referral_paid' USING ERRCODE = 'P0001', DETAIL = 'status';
  END IF;
  v_kind := coalesce(control_private.hq_sales_in(control_private.hq_sales_text(p_referral, 'commissionKind', 10),
    ARRAY['percent', 'fixed'], 'commissionKind'), b.commission_kind);
  v_asked := control_private.hq_sales_in(control_private.hq_sales_text(p_referral, 'status', 10),
    ARRAY['active', 'cancelled', 'paid'], 'status');
  v_status := CASE
    WHEN v_asked IN ('cancelled', 'paid') THEN v_asked
    WHEN v_asked IS NULL AND v_old.status = 'cancelled' THEN 'cancelled'
    ELSE control_private.hq_sales_referral_status(p.stage) END;
  v_paid := control_private.hq_sales_date(p_referral, 'paidOn');
  v_paid_sar := control_private.hq_sales_amount(p_referral, 'paidSar', 10000000);
  IF v_status = 'paid' AND v_paid IS NULL THEN
    RAISE EXCEPTION 'paid_on_required' USING ERRCODE = '22023', DETAIL = 'paidOn';
  END IF;
  IF v_status = 'paid' AND v_paid_sar IS NULL THEN
    RAISE EXCEPTION 'paid_sar_required' USING ERRCODE = '22023', DETAIL = 'paidSar';
  END IF;
  IF v_status <> 'paid' THEN v_paid := NULL; v_paid_sar := NULL; END IF;

  INSERT INTO public.hq_sales_referrals AS r(prospect_id, broker_id, referred_on, commission_kind, commission_percent,
    commission_sar, status, paid_on, paid_sar, paid_by, note)
  VALUES (p_prospect, p_broker, coalesce(control_private.hq_sales_date(p_referral, 'referredOn'), control_private.hq_today()),
    v_kind,
    CASE WHEN p_referral ? 'commissionPercent' THEN control_private.hq_sales_amount(p_referral, 'commissionPercent', 100) ELSE b.commission_percent END,
    CASE WHEN p_referral ? 'commissionSar' THEN control_private.hq_sales_amount(p_referral, 'commissionSar', 10000000) ELSE b.commission_sar END,
    v_status, v_paid, v_paid_sar, CASE WHEN v_status = 'paid' THEN auth.uid() END, control_private.hq_sales_text(p_referral, 'note', 1000))
  ON CONFLICT (prospect_id, broker_id) DO UPDATE SET
    referred_on = EXCLUDED.referred_on, commission_kind = EXCLUDED.commission_kind,
    commission_percent = EXCLUDED.commission_percent, commission_sar = EXCLUDED.commission_sar,
    status = EXCLUDED.status, paid_on = EXCLUDED.paid_on, paid_sar = EXCLUDED.paid_sar, paid_by = EXCLUDED.paid_by,
    note = EXCLUDED.note, updated_at = now()
  RETURNING * INTO v_row;
  IF p.lead_source IS NULL THEN
    UPDATE public.hq_sales_prospects SET lead_source = 'referral', updated_at = now() WHERE id = p_prospect;
  END IF;
  PERFORM control_private.hq_audit('sales_referral_saved', NULL, jsonb_build_object(
    'number', p.number, 'broker', b.number, 'before', v_old.status, 'status', v_row.status,
    'commissionKind', v_row.commission_kind, 'commissionPercent', v_row.commission_percent,
    'commissionSar', v_row.commission_sar, 'paidSar', v_row.paid_sar, 'paidOn', v_row.paid_on));
  RETURN jsonb_build_object('ok', true, 'id', v_row.id, 'status', v_row.status);
END $$;

-- Takes a payment back: right after recording it ('undo') or when it was recorded by mistake ('mistake'). The
-- referral returns to what its company's stage makes it, without its day and amount.
CREATE FUNCTION public.hq_sales_referral_unpay(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_row public.hq_sales_referrals; v_after public.hq_sales_referrals; v_number bigint; v_stage text; v_broker bigint;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.brokers.manage');
  IF p_reason IS NULL OR p_reason NOT IN ('undo', 'mistake') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'reason';
  END IF;
  SELECT * INTO v_row FROM public.hq_sales_referrals WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'referral_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_row.status <> 'paid' THEN RAISE EXCEPTION 'referral_not_paid' USING ERRCODE = 'P0001', DETAIL = 'status'; END IF;
  SELECT number, stage INTO v_number, v_stage FROM public.hq_sales_prospects WHERE id = v_row.prospect_id;
  SELECT number INTO v_broker FROM public.hq_sales_brokers WHERE id = v_row.broker_id;
  UPDATE public.hq_sales_referrals SET status = control_private.hq_sales_referral_status(v_stage), paid_on = NULL,
    paid_sar = NULL, paid_by = NULL, updated_at = now()
  WHERE id = p_id RETURNING * INTO v_after;
  PERFORM control_private.hq_audit('sales_referral_unpaid', NULL, jsonb_build_object(
    'number', v_number, 'broker', v_broker, 'reason', p_reason, 'before', 'paid', 'paidSar', v_row.paid_sar));
  RETURN jsonb_build_object('ok', true, 'id', p_id, 'status', v_after.status);
END $$;

CREATE FUNCTION public.hq_sales_referral_delete(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_row public.hq_sales_referrals; v_number bigint;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.brokers.manage');
  SELECT * INTO v_row FROM public.hq_sales_referrals WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'referral_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_row.status = 'paid' THEN RAISE EXCEPTION 'referral_paid' USING ERRCODE = 'P0001', DETAIL = 'status'; END IF;
  SELECT number INTO v_number FROM public.hq_sales_prospects WHERE id = v_row.prospect_id;
  DELETE FROM public.hq_sales_referrals WHERE id = p_id;
  PERFORM control_private.hq_audit('sales_referral_deleted', NULL, jsonb_build_object('number', v_number));
  RETURN jsonb_build_object('ok', true, 'id', p_id, 'deleted', true);
END $$;

-- Loads companies gathered outside HQ (the developer research spreadsheet). Service role only; matched by ref, so a
-- second run updates the research columns and never touches stage, owner, next step or notes.
CREATE FUNCTION control_private.hq_sales_import(p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_row jsonb; v_added integer := 0; v_updated integer := 0; v_id uuid; v_inserted boolean; v_skipped jsonb := '[]'::jsonb;
  v_ref text; v_have text;
BEGIN
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'rows';
  END IF;
  FOR v_row IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    -- A ref already given to a company of another name is a renumbered file, not an update: skip it and say which.
    v_ref := control_private.hq_sales_text(v_row, 'ref', 10);
    SELECT x.name INTO v_have FROM public.hq_sales_prospects x WHERE x.ref = v_ref;
    IF FOUND AND lower(regexp_replace(btrim(v_have), '\s+', ' ', 'g'))
        IS DISTINCT FROM lower(regexp_replace(btrim(coalesce(v_row ->> 'name', '')), '\s+', ' ', 'g')) THEN
      v_skipped := v_skipped || to_jsonb(v_ref);
      CONTINUE;
    END IF;
    INSERT INTO public.hq_sales_prospects AS x(ref, name, city, cities, checked, data_source, wafi_licences, cr_number,
      projects, units, project_types, size_class, website, phone, email, social, about)
    VALUES (v_ref, control_private.hq_sales_text(v_row, 'name', 200),
      control_private.hq_sales_text(v_row, 'city', 80), control_private.hq_sales_text(v_row, 'cities', 300),
      coalesce(control_private.hq_sales_in(control_private.hq_sales_text(v_row, 'checked', 30),
        ARRAY['confirmed', 'confirmed_web', 'wafi', 'maybe_not_residential', 'unverified'], 'checked'), 'unverified'),
      control_private.hq_sales_text(v_row, 'dataSource', 200), control_private.hq_sales_text(v_row, 'wafiLicences', 200),
      control_private.hq_sales_text(v_row, 'crNumber', 40),
      CASE WHEN jsonb_typeof(v_row -> 'projects') = 'number' THEN (v_row ->> 'projects')::numeric::integer END,
      control_private.hq_sales_text(v_row, 'units', 80), control_private.hq_sales_text(v_row, 'projectTypes', 200),
      control_private.hq_sales_text(v_row, 'sizeClass', 40), control_private.hq_sales_text(v_row, 'website', 300),
      control_private.hq_sales_text(v_row, 'phone', 80), control_private.hq_sales_text(v_row, 'email', 200),
      control_private.hq_sales_text(v_row, 'social', 600), control_private.hq_sales_text(v_row, 'about', 1000))
    ON CONFLICT (ref) DO UPDATE SET
      -- Research only HQ cannot edit is replaced; what HQ can edit is filled in only where HQ has nothing.
      cities = EXCLUDED.cities, data_source = EXCLUDED.data_source, wafi_licences = EXCLUDED.wafi_licences,
      size_class = EXCLUDED.size_class, social = EXCLUDED.social, about = EXCLUDED.about,
      name = coalesce(x.name, EXCLUDED.name), city = coalesce(x.city, EXCLUDED.city),
      checked = coalesce(x.checked, EXCLUDED.checked), website = coalesce(x.website, EXCLUDED.website),
      phone = coalesce(x.phone, EXCLUDED.phone), email = coalesce(x.email, EXCLUDED.email),
      cr_number = coalesce(x.cr_number, EXCLUDED.cr_number), projects = coalesce(x.projects, EXCLUDED.projects),
      units = coalesce(x.units, EXCLUDED.units), project_types = coalesce(x.project_types, EXCLUDED.project_types),
      updated_at = now()
    RETURNING x.id, (xmax = 0) INTO v_id, v_inserted;
    IF v_inserted THEN
      v_added := v_added + 1;
      INSERT INTO public.hq_sales_stage_history(prospect_id, from_stage, to_stage) VALUES (v_id, NULL, 'lead');
    ELSE
      v_updated := v_updated + 1;
    END IF;
  END LOOP;
  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  VALUES ('service_role', 'sales_prospects_imported', NULL,
    jsonb_build_object('added', v_added, 'updated', v_updated, 'skipped', jsonb_array_length(v_skipped)));
  RETURN jsonb_build_object('ok', true, 'added', v_added, 'updated', v_updated, 'skipped', v_skipped);
END $$;

REVOKE ALL ON FUNCTION control_private.hq_sales_text(jsonb, text, integer), control_private.hq_sales_in(text, text[], text),
  control_private.hq_sales_date(jsonb, text), control_private.hq_sales_amount(jsonb, text, numeric),
  control_private.hq_sales_phone(jsonb, text), control_private.hq_sales_email(jsonb, text),
  control_private.hq_sales_referral_json(public.hq_sales_referrals), control_private.hq_sales_set_stage(uuid, text, text),
  control_private.hq_sales_import(jsonb), control_private.hq_sales_referral_status(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION control_private.hq_sales_import(jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.hq_sales_list(), public.hq_sales_prospect(uuid), public.hq_sales_prospect_save(uuid, jsonb),
  public.hq_sales_activity_add(uuid, jsonb), public.hq_sales_contact_save(uuid, uuid, jsonb),
  public.hq_sales_contact_delete(uuid), public.hq_sales_brokers(), public.hq_sales_broker_save(uuid, jsonb),
  public.hq_sales_referral_save(uuid, uuid, jsonb), public.hq_sales_referral_delete(uuid),
  public.hq_sales_referral_unpay(uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.hq_sales_list(), public.hq_sales_prospect(uuid), public.hq_sales_prospect_save(uuid, jsonb),
  public.hq_sales_activity_add(uuid, jsonb), public.hq_sales_contact_save(uuid, uuid, jsonb),
  public.hq_sales_contact_delete(uuid), public.hq_sales_brokers(), public.hq_sales_broker_save(uuid, jsonb),
  public.hq_sales_referral_save(uuid, uuid, jsonb), public.hq_sales_referral_delete(uuid),
  public.hq_sales_referral_unpay(uuid, text) TO authenticated;

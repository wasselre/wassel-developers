-- The broker portal's access (owner, 2026-11-02; build plan wave 5; docs/sales/broker-portal.md).
--
-- An outside broker opens /brokers/<token> with no account. What they see is decided here:
--   - a MANDATE per broker and project says the broker may market that project, from a start
--     day to an end day, and whether prices are shown and until when. A broker sees only the
--     projects with a live mandate; nothing else exists for them.
--   - inventory: the project's units that are open for sale and not held by management, and
--     only the fields listed in app_private.bp_unit; prices only while the mandate shares them.
--   - files: only files a person APPROVED for brokers on that project, and only while they stay
--     active, unarchived, unrestricted and sendable.
--   - access ends at once: a revoked link, a suspended broker or an ended mandate answers the
--     next request with "not available". Files are handed out through the endpoint one open at
--     a time (api/broker-portal.ts), so a revoked link opens nothing more.
-- Portal links are stored as SHA-256 hashes; the link itself is shown once, when issued.
-- What a broker does is recorded in app_broker_portal_events. That is evidence only: a view,
-- a click, a copied message or a registration request never creates a registration or a
-- commission (a person decides, 20261103400200_broker_review.sql).
--
-- Additive. Tables are written only through the checked functions below.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('brokers.portal.view', 'sales', false, false, 'See brokers'' portal links, projects and what they opened', 'عرض روابط بوابة الوسطاء ومشاريعهم وما فتحوه', 59),
  ('brokers.portal.manage', 'sales', false, false, 'Give a broker a portal link and withdraw it', 'منح الوسيط رابط البوابة وسحبه', 60),
  ('brokers.mandates.manage', 'sales', false, false, 'Choose the projects each broker may market, and whether prices show', 'تحديد المشاريع التي يسوّقها كل وسيط وإظهار الأسعار', 61),
  ('brokers.files.manage', 'sales', false, false, 'Approve the files brokers may see', 'اعتماد الملفات التي يراها الوسطاء', 62)
ON CONFLICT (key) DO NOTHING;

-- New: for the roles that already manage brokers (the Sales Manager by default). Roles change it in settings.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, k.key, 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'sales'
 CROSS JOIN (VALUES ('brokers.portal.view'), ('brokers.portal.manage'), ('brokers.mandates.manage'), ('brokers.files.manage')) k(key)
 WHERE rp.permission_key = 'brokers.manage'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE TABLE public.app_broker_mandates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  broker_id uuid NOT NULL REFERENCES public.app_brokers(id),
  project_id uuid NOT NULL REFERENCES public.records(id),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  show_prices boolean NOT NULL DEFAULT false,
  -- Prices stop showing after this day; NULL = for the whole mandate.
  prices_valid_until date,
  note text CHECK (char_length(note) <= 500),
  -- 'replaced' when the terms were changed: the new terms are a new row.
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'replaced', 'revoked')),
  granted_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  ended_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ended_at timestamptz,
  end_reason text CHECK (char_length(end_reason) <= 500),
  CHECK (ends_on >= starts_on),
  CHECK (prices_valid_until IS NULL OR show_prices));
CREATE UNIQUE INDEX app_broker_mandates_one_active ON public.app_broker_mandates(broker_id, project_id) WHERE status = 'active';
CREATE INDEX app_broker_mandates_broker ON public.app_broker_mandates(broker_id, granted_at DESC);

CREATE TABLE public.app_broker_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  project_id uuid NOT NULL REFERENCES public.records(id),
  file_id uuid NOT NULL REFERENCES public.files(id),
  section text NOT NULL CHECK (section IN ('photos', 'videos', 'documents', 'plans', 'library')),
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  removed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  removed_at timestamptz,
  remove_reason text CHECK (char_length(remove_reason) <= 500));
CREATE UNIQUE INDEX app_broker_files_one_live ON public.app_broker_files(project_id, file_id) WHERE removed_at IS NULL;
CREATE INDEX app_broker_files_file ON public.app_broker_files(file_id) WHERE removed_at IS NULL;

CREATE TABLE public.app_broker_portal_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  broker_id uuid NOT NULL REFERENCES public.app_brokers(id),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  -- The link's last four characters, to tell links apart.
  token_hint text NOT NULL CHECK (token_hint ~ '^[0-9a-f]{4}$'),
  label text CHECK (char_length(label) <= 80),
  expires_at timestamptz NOT NULL,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  revoked_at timestamptz,
  revoke_reason text CHECK (char_length(revoke_reason) <= 500),
  last_opened_at timestamptz,
  open_count integer NOT NULL DEFAULT 0);
CREATE INDEX app_broker_portal_links_broker ON public.app_broker_portal_links(broker_id, created_at DESC);

-- A client a broker asks to register from the portal. Only a person turns it into a
-- registration (app_broker_review_action); until then it entitles the broker to nothing.
CREATE TABLE public.app_broker_registration_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  broker_id uuid NOT NULL REFERENCES public.app_brokers(id),
  link_id uuid REFERENCES public.app_broker_portal_links(id),
  project_id uuid NOT NULL REFERENCES public.records(id),
  client_name text NOT NULL CHECK (char_length(client_name) BETWEEN 2 AND 120),
  client_phone text NOT NULL CHECK (client_phone ~ '^[0-9]{8,16}$'),
  note text CHECK (char_length(note) <= 500),
  -- 'portal': the broker sent it; 'staff': a person filed it for review (a conflict).
  origin text NOT NULL DEFAULT 'portal' CHECK (origin IN ('portal', 'staff')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- What the reviewer saw when deciding, kept as it was.
  review jsonb,
  reviewed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  decision_reason text CHECK (char_length(decision_reason) <= 500),
  client_id uuid REFERENCES public.records(id),
  registration_id uuid REFERENCES public.app_broker_registrations(id));
CREATE UNIQUE INDEX app_broker_registration_requests_one_pending ON public.app_broker_registration_requests(broker_id, client_phone, project_id) WHERE status = 'pending';
CREATE INDEX app_broker_registration_requests_status ON public.app_broker_registration_requests(workspace_id, status, created_at DESC);

-- What brokers did on the portal. Evidence only; nothing reads it to grant anything.
CREATE TABLE public.app_broker_portal_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  link_id uuid REFERENCES public.app_broker_portal_links(id),
  broker_id uuid REFERENCES public.app_brokers(id),
  event text NOT NULL CHECK (event IN ('opened', 'project_viewed', 'library_viewed', 'file_downloaded', 'message_made', 'unit_link_made',
    'send_refused', 'registration_requested', 'refused')),
  project_id uuid,
  unit_id uuid,
  file_id uuid,
  details jsonb NOT NULL DEFAULT '{}');
CREATE INDEX app_broker_portal_events_broker ON public.app_broker_portal_events(broker_id, at DESC);
CREATE INDEX app_broker_portal_events_link ON public.app_broker_portal_events(link_id, event, at DESC);
CREATE TRIGGER app_broker_portal_events_immutable BEFORE UPDATE OR DELETE ON public.app_broker_portal_events
  FOR EACH ROW EXECUTE FUNCTION app_private.commerce_log_immutable();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['app_broker_mandates', 'app_broker_files', 'app_broker_portal_links', 'app_broker_registration_requests', 'app_broker_portal_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
  END LOOP;
  REVOKE ALL ON SEQUENCE public.app_broker_portal_events_id_seq FROM PUBLIC, anon, authenticated;
END $$;

-- ---------------------------------------------------------------- what a broker may see
-- Completes the stand-in in 20261103400000_tracked_links.sql: the broker's live mandate for
-- the project as {mandate_id, starts_on, ends_on, prices, prices_valid_until}, or NULL.
CREATE OR REPLACE FUNCTION app_private.broker_project_terms(p_broker uuid, p_project uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('mandate_id', m.id, 'starts_on', m.starts_on, 'ends_on', m.ends_on,
      'prices', m.show_prices AND (m.prices_valid_until IS NULL OR m.prices_valid_until >= app_private.commerce_today()),
      'prices_valid_until', m.prices_valid_until)
    FROM public.app_broker_mandates m JOIN public.app_brokers b ON b.id = m.broker_id
   WHERE m.broker_id = p_broker AND m.project_id = p_project AND m.status = 'active' AND b.status = 'active'
     AND m.starts_on <= app_private.commerce_today() AND m.ends_on >= app_private.commerce_today()
   ORDER BY m.granted_at DESC LIMIT 1 $$;

-- Completes the stand-in in 20261103400000_tracked_links.sql: a live approval of this file for brokers on this project.
CREATE OR REPLACE FUNCTION app_private.broker_file_ok(p_project uuid, p_file uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_broker_files a WHERE a.project_id = p_project AND a.file_id = p_file AND a.removed_at IS NULL) $$;

-- The link for a token hash when it still opens: not revoked, not expired, its broker active,
-- and at least one live mandate.
CREATE FUNCTION app_private.broker_link_live(p_hash text) RETURNS public.app_broker_portal_links
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_broker_portal_links;
BEGIN
  IF coalesce(p_hash, '') !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  SELECT * INTO l FROM public.app_broker_portal_links WHERE token_hash = p_hash;
  IF l.id IS NULL OR l.revoked_at IS NOT NULL OR l.expires_at <= now() THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_broker_mandates m WHERE m.broker_id = l.broker_id AND m.status = 'active'
      AND app_private.broker_project_terms(l.broker_id, m.project_id) IS NOT NULL) THEN RETURN NULL; END IF;
  RETURN l;
END $$;

-- The approved files of a project that may still leave: approved, not removed, and still sendable.
CREATE FUNCTION app_private.bp_files(p_project uuid) RETURNS TABLE(id uuid, section text, kind text, mime_type text, name text, size_bytes bigint,
  width integer, height integer, duration_seconds numeric, bucket text, path text, created_at timestamptz, approved_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT f.id, a.section, f.kind, f.mime_type, coalesce(nullif(f.title, ''), f.original_name), f.size_bytes, f.width_px, f.height_px, f.duration_seconds,
    f.storage_bucket, f.storage_path, f.created_at, a.approved_at
    FROM public.app_broker_files a JOIN public.files f ON f.id = a.file_id
   WHERE a.project_id = p_project AND a.removed_at IS NULL AND app_private.share_file_ok(f) $$;

-- A project card, in the shape the portal page reads (src/pages/BrokerPortal/lib/api.ts). Counts,
-- ranges and the average price per metre come from the offered units only; prices only while
-- the terms share them. Reserved and sold units are never shown, so their counts are not sent.
CREATE FUNCTION app_private.bp_card(p_project uuid, p_terms jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE d jsonb; prices boolean := coalesce((p_terms->>'prices')::boolean, false); place jsonb; u record; cover jsonb;
BEGIN
  SELECT r.data INTO d FROM public.records r WHERE r.id = p_project;
  IF d IS NULL THEN RETURN NULL; END IF;
  place := app_private.project_place(d);
  SELECT count(*) AS n,
         min(app_private.record_num(x.data->'total_price')) AS pmin, max(app_private.record_num(x.data->'total_price')) AS pmax,
         min(coalesce(app_private.record_num(x.data->'unit_area'), app_private.record_num(x.data->'total_area'))) AS amin,
         max(coalesce(app_private.record_num(x.data->'unit_area'), app_private.record_num(x.data->'total_area'))) AS amax,
         min(app_private.record_num(x.data->'bedrooms')) AS bmin, max(app_private.record_num(x.data->'bedrooms')) AS bmax,
         sum(app_private.record_num(x.data->'total_price')) FILTER (WHERE app_private.record_num(x.data->'unit_area') > 0 AND app_private.record_num(x.data->'total_price') > 0) AS psum,
         sum(app_private.record_num(x.data->'unit_area')) FILTER (WHERE app_private.record_num(x.data->'unit_area') > 0 AND app_private.record_num(x.data->'total_price') > 0) AS asum
    INTO u
    FROM public.records x JOIN public.models m ON m.id = x.model_id AND m.name = 'units'
   WHERE x.data->>'project_id' = p_project::text AND app_private.unit_offered(x.data);
  SELECT jsonb_build_object('id', f.id, 'bucket', f.bucket, 'path', f.path) INTO cover
    FROM app_private.bp_files(p_project) f WHERE f.section = 'photos' AND f.kind = 'image'
   ORDER BY (f.id::text = d->>'main_image') DESC, f.approved_at, f.id LIMIT 1;
  RETURN jsonb_build_object(
    'id', p_project,
    'name', coalesce(d->>'project_name', ''),
    'status', CASE WHEN coalesce(d->>'project_status', '') IN ('', 'unknown') THEN NULL ELSE app_private.option_label('all_projects', 'project_status', d->>'project_status') END,
    'construction_status', app_private.option_label('all_projects', 'construction_status', d->>'construction_status'),
    'unit_types', coalesce((SELECT jsonb_agg(app_private.option_label('all_projects', 'unit_types', t))
       FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(d->'unit_types') = 'array' THEN d->'unit_types' ELSE '[]' END) t), '[]'),
    'location', jsonb_build_object('district', place->'district', 'city', place->'city',
       'lat', app_private.record_num(d->'latitude'), 'lng', app_private.record_num(d->'longitude'), 'map_url', app_private.project_maps_url(d)),
    'unit_count', u.n, 'available_units', u.n, 'reserved_units', 0, 'sold_units', 0,
    'available_price_range', CASE WHEN prices AND u.pmin IS NOT NULL THEN jsonb_build_object('min', u.pmin, 'max', u.pmax) END,
    'available_area_range', CASE WHEN u.amin IS NOT NULL THEN jsonb_build_object('min', u.amin, 'max', u.amax) END,
    'bedroom_range', CASE WHEN u.bmin IS NOT NULL THEN jsonb_build_object('min', u.bmin, 'max', u.bmax) END,
    'avg_price_per_m2', CASE WHEN prices AND u.asum > 0 THEN round(u.psum / u.asum) END,
    'handover_date', left(nullif(d->>'handover_date', ''), 10),
    'down_payment_percent', CASE WHEN prices THEN app_private.record_num(d->'down_payment_percent') END,
    'prices_valid_until', CASE WHEN prices THEN p_terms->'prices_valid_until' END,
    'mandate_ends_on', p_terms->'ends_on',
    'cover', cover);
END $$;

-- An offered unit for a broker: the listed fields only.
CREATE FUNCTION app_private.bp_unit(p_unit public.records, p_prices boolean, p_plan uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', p_unit.id,
    'code', nullif(p_unit.data->>'unit_code', ''),
    'number', nullif(p_unit.data->>'unit_number', ''),
    'building', nullif(p_unit.data->>'building_number', ''),
    'model', nullif(p_unit.data->>'unit_model', ''),
    'type', app_private.option_label('units', 'unit_type', p_unit.data->>'unit_type'),
    'floor', app_private.option_label('units', 'floor', p_unit.data->>'floor'),
    'bedrooms', app_private.record_num(p_unit.data->'bedrooms'),
    'bathrooms', app_private.record_num(p_unit.data->'bathrooms'),
    'area', coalesce(app_private.record_num(p_unit.data->'unit_area'), app_private.record_num(p_unit.data->'total_area')),
    'price', CASE WHEN p_prices THEN app_private.record_num(p_unit.data->'total_price') END,
    'status', 'available',
    'status_label', app_private.option_label('units', 'unit_status', 'available'),
    'components', coalesce((SELECT jsonb_agg(app_private.option_label('units', 'unit_components', c))
       FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_unit.data->'unit_components') = 'array' THEN p_unit.data->'unit_components' ELSE '[]' END) c), '[]'),
    'payment_plans', CASE WHEN p_prices THEN coalesce((SELECT jsonb_agg(jsonb_build_object('plan', nullif(x->>'plan', ''),
        'down', app_private.record_num(x->'down'), 'before_handover', app_private.record_num(x->'before_handover'),
        'on_handover', app_private.record_num(x->'on_handover'), 'after_handover', app_private.record_num(x->'after_handover'),
        'schedule', nullif(x->>'schedule', '')))
       FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_unit.data->'payment_plans') = 'array' THEN p_unit.data->'payment_plans' ELSE '[]' END) x), '[]') ELSE '[]' END,
    'plan_file_id', p_plan) $$;

-- A record of what the broker did; repeats of an open or a project view within 30 minutes are not.
CREATE FUNCTION app_private.bp_event(p_link public.app_broker_portal_links, p_event text, p_project uuid DEFAULT NULL, p_unit uuid DEFAULT NULL,
  p_file uuid DEFAULT NULL, p_details jsonb DEFAULT '{}') RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF p_event IN ('opened', 'project_viewed', 'library_viewed', 'refused') AND EXISTS (SELECT 1 FROM public.app_broker_portal_events e
      WHERE e.link_id = p_link.id AND e.event = p_event AND e.project_id IS NOT DISTINCT FROM p_project AND e.at > now() - interval '30 minutes') THEN
    RETURN;
  END IF;
  INSERT INTO public.app_broker_portal_events(link_id, broker_id, event, project_id, unit_id, file_id, details)
  VALUES (p_link.id, p_link.broker_id, p_event, p_project, p_unit, p_file, coalesce(p_details, '{}'));
END $$;

-- ---------------------------------------------------------------- the portal's one door (service role)
-- Every action carries token_hash (the SHA-256 of the link's token). Anything that does not open
-- answers {state:'gone'}, the same for an unknown, revoked or expired link, a suspended broker,
-- an ended mandate or a project, unit or file outside the mandates.
--   overview                         → {broker, link, projects}
--   project {project_id}             → {project, units, files, hosted_videos}
--   library                          → {projects, files}   (no addresses: files open one at a time)
--   allowed {file_ids}               → {file_ids}          (those of them the broker may open)
--   file {file_id, variant}          → {bucket, path, name, kind}
--   unit_link {project_id, unit_id, token} → {token}       (a customer page for one unit, sent_via broker)
--   message {project_id, token}      → {project, sections, token}   (the broker's own message, its tracked links)
--   register {project_id, client_name, client_phone, note} → {ok, status:'pending'}
--   event {event: 'send_refused', project_id}
CREATE FUNCTION public.app_broker_portal_public(p_action text, p jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p_ jsonb := coalesce(p, '{}'::jsonb); l public.app_broker_portal_links; known public.app_broker_portal_links; b public.app_brokers;
  project uuid; unit_ uuid; terms jsonb; cards jsonb; d jsonb; prices boolean; units jsonb; files jsonb; fid uuid; f record; out jsonb;
  unit_row public.records; recent int; sections text[]; phone text; name_ text; req public.app_broker_registration_requests; um uuid;
BEGIN
  l := app_private.broker_link_live(p_->>'token_hash');
  IF l.id IS NULL THEN
    -- A known link that no longer opens leaves a trace (a revoked broker trying again).
    SELECT * INTO known FROM public.app_broker_portal_links WHERE token_hash = p_->>'token_hash';
    IF known.id IS NOT NULL THEN PERFORM app_private.bp_event(known, 'refused', NULL, NULL, NULL, jsonb_build_object('action', left(p_action, 40))); END IF;
    RETURN jsonb_build_object('state', 'gone');
  END IF;
  SELECT * INTO b FROM public.app_brokers WHERE id = l.broker_id;
  um := (SELECT id FROM public.models WHERE name = 'units');

  IF p_action = 'overview' THEN
    UPDATE public.app_broker_portal_links SET last_opened_at = now(), open_count = open_count + 1 WHERE id = l.id;
    PERFORM app_private.bp_event(l, 'opened');
    SELECT coalesce(jsonb_agg(c ORDER BY (c->>'available_units')::int DESC, c->>'name', c->>'id'), '[]') INTO cards FROM (
      SELECT app_private.bp_card(m.project_id, app_private.broker_project_terms(l.broker_id, m.project_id)) AS c
        FROM public.app_broker_mandates m
       WHERE m.broker_id = l.broker_id AND m.status = 'active' AND app_private.broker_project_terms(l.broker_id, m.project_id) IS NOT NULL) z
     WHERE c IS NOT NULL;
    RETURN jsonb_build_object('broker', jsonb_build_object('name', b.name, 'company', b.company),
      'link', jsonb_build_object('expires_at', l.expires_at, 'label', l.label), 'projects', cards);
  END IF;

  IF p_action = 'library' THEN
    PERFORM app_private.bp_event(l, 'library_viewed');
    WITH live AS (
      SELECT m.project_id FROM public.app_broker_mandates m
       WHERE m.broker_id = l.broker_id AND m.status = 'active' AND app_private.broker_project_terms(l.broker_id, m.project_id) IS NOT NULL),
    approved AS (SELECT live.project_id, q.* FROM live CROSS JOIN LATERAL app_private.bp_files(live.project_id) q),
    one AS (
      SELECT a.id, min(a.section) AS section, min(a.kind) AS kind, min(a.mime_type) AS mime_type, min(a.name) AS name, min(a.size_bytes) AS size_bytes,
             min(a.width) AS width, min(a.height) AS height, min(a.duration_seconds) AS duration_seconds, min(a.created_at) AS created_at,
             jsonb_agg(DISTINCT a.project_id) AS project_ids
        FROM approved a GROUP BY a.id)
    SELECT (SELECT coalesce(jsonb_agg(jsonb_build_object('id', live.project_id, 'name', coalesce(r.data->>'project_name', '')) ORDER BY r.data->>'project_name', live.project_id), '[]')
              FROM live JOIN public.records r ON r.id = live.project_id),
           (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'section', o.section, 'kind', o.kind, 'mime_type', o.mime_type, 'name', o.name,
               'size_bytes', o.size_bytes, 'width', o.width, 'height', o.height, 'duration_seconds', o.duration_seconds, 'project_ids', o.project_ids,
               'unit_count', 0, 'transcript', NULL, 'caption', NULL, 'audio', NULL, 'created_at', o.created_at) ORDER BY o.created_at DESC, o.id), '[]')
              FROM one o)
      INTO cards, files;
    RETURN jsonb_build_object('projects', cards, 'files', files, 'hosted_videos', '[]'::jsonb);
  END IF;

  IF p_action = 'allowed' THEN
    -- Which of these files the broker may open (the library asks for the page it shows).
    SELECT coalesce(jsonb_agg(DISTINCT q.id), '[]') INTO files
      FROM public.app_broker_mandates m CROSS JOIN LATERAL app_private.bp_files(m.project_id) q
     WHERE m.broker_id = l.broker_id AND m.status = 'active' AND app_private.broker_project_terms(l.broker_id, m.project_id) IS NOT NULL
       AND q.id::text IN (SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_->'file_ids') = 'array' THEN p_->'file_ids' ELSE '[]' END));
    RETURN jsonb_build_object('file_ids', files);
  END IF;

  IF p_action = 'file' THEN
    fid := app_private.lz_uuid(p_->>'file_id');
    SELECT q.*, m.project_id INTO f FROM public.app_broker_mandates m CROSS JOIN LATERAL app_private.bp_files(m.project_id) q
     WHERE m.broker_id = l.broker_id AND m.status = 'active' AND app_private.broker_project_terms(l.broker_id, m.project_id) IS NOT NULL AND q.id = fid
     LIMIT 1;
    IF f.id IS NULL THEN RETURN jsonb_build_object('state', 'gone'); END IF;
    IF p_->>'variant' = 'download' THEN PERFORM app_private.bp_event(l, 'file_downloaded', f.project_id, NULL, f.id); END IF;
    RETURN jsonb_build_object('bucket', f.bucket, 'path', f.path, 'name', f.name, 'kind', f.kind, 'mime_type', f.mime_type);
  END IF;

  IF p_action = 'event' THEN
    IF p_->>'event' IS DISTINCT FROM 'send_refused' THEN RETURN jsonb_build_object('recorded', false); END IF;
    project := app_private.lz_uuid(p_->>'project_id');
    PERFORM app_private.bp_event(l, 'send_refused', CASE WHEN app_private.broker_project_terms(l.broker_id, project) IS NOT NULL THEN project END);
    RETURN jsonb_build_object('recorded', true);
  END IF;

  -- Every other action is about one project the broker may market.
  project := app_private.lz_uuid(p_->>'project_id');
  terms := app_private.broker_project_terms(l.broker_id, project);
  IF project IS NULL OR terms IS NULL THEN RETURN jsonb_build_object('state', 'gone'); END IF;
  prices := coalesce((terms->>'prices')::boolean, false);
  SELECT r.data INTO d FROM public.records r WHERE r.id = project;

  IF p_action = 'project' THEN
    PERFORM app_private.bp_event(l, 'project_viewed', project);
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'section', q.section, 'kind', q.kind, 'mime_type', q.mime_type, 'name', q.name,
        'size_bytes', q.size_bytes, 'width', q.width, 'height', q.height, 'duration_seconds', q.duration_seconds, 'created_at', q.created_at,
        'transcript', NULL, 'caption', NULL, 'audio', NULL,
        'unit_ids', coalesce((SELECT jsonb_agg(DISTINCT x.record_id) FROM public.file_links x JOIN public.records ur ON ur.id = x.record_id AND ur.model_id = um
           WHERE x.file_id = q.id AND ur.data->>'project_id' = project::text AND app_private.unit_offered(ur.data)), '[]'))
        ORDER BY q.approved_at, q.id), '[]') INTO files
      FROM app_private.bp_files(project) q;
    SELECT coalesce(jsonb_agg(app_private.bp_unit(x, prices,
        coalesce((SELECT q.id FROM app_private.bp_files(project) q WHERE q.section = 'plans' AND q.id::text = x.data->>'unit_plan'),
                 (SELECT q.id FROM app_private.bp_files(project) q JOIN public.file_links fl ON fl.file_id = q.id AND fl.record_id = x.id
                   WHERE q.section = 'plans' ORDER BY q.approved_at, q.id LIMIT 1)))
        ORDER BY app_private.record_num(x.data->'total_price') NULLS LAST, x.id), '[]') INTO units
      FROM public.records x WHERE x.model_id = um AND x.data->>'project_id' = project::text AND app_private.unit_offered(x.data);
    out := app_private.bp_card(project, terms) || jsonb_build_object(
      'description', nullif(d->>'marketing_document', ''),
      'features', coalesce((SELECT jsonb_agg(x->>'feature') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d->'features') = 'array' THEN d->'features' ELSE '[]' END) x
         WHERE nullif(x->>'feature', '') IS NOT NULL), '[]'),
      'services', coalesce((SELECT jsonb_agg(jsonb_build_object('service', x->>'service', 'notes', nullif(x->>'notes', '')))
         FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d->'services') = 'array' THEN d->'services' ELSE '[]' END) x WHERE nullif(x->>'service', '') IS NOT NULL), '[]'),
      'guarantees', coalesce((SELECT jsonb_agg(jsonb_build_object('item', x->>'col_1', 'period', nullif(x->>'col_3', '')))
         FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d->'guarantees') = 'array' THEN d->'guarantees' ELSE '[]' END) x WHERE nullif(x->>'col_1', '') IS NOT NULL), '[]'),
      'landmarks', coalesce((SELECT jsonb_agg(jsonb_build_object('name', x->>'landmark', 'duration', nullif(x->>'duration', ''), 'distance', nullif(x->>'distance', '')))
         FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d->'nearby_landmarks') = 'array' THEN d->'nearby_landmarks' ELSE '[]' END) x WHERE nullif(x->>'landmark', '') IS NOT NULL), '[]'),
      'payment_plans', CASE WHEN prices THEN coalesce((SELECT jsonb_agg(jsonb_build_object('plan', nullif(x->>'plan', ''), 'down', app_private.record_num(x->'down'),
           'during_construction', app_private.record_num(x->'during_construction'), 'on_handover', app_private.record_num(x->'on_handover'),
           'post_handover', app_private.record_num(x->'post_handover'), 'schedule', nullif(x->>'schedule', '')))
         FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d->'payment_plan_schedule') = 'array' THEN d->'payment_plan_schedule' ELSE '[]' END) x), '[]') ELSE '[]' END,
      'payment_plan_summary', CASE WHEN prices THEN nullif(d->>'payment_plan_summary', '') END,
      'links', jsonb_build_object('developer_brochure', NULL, 'brochure', NULL, 'page', NULL));
    RETURN jsonb_build_object('project', out, 'units', units, 'files', files, 'hosted_videos', '[]'::jsonb);
  END IF;

  IF p_action IN ('unit_link', 'message') THEN
    IF coalesce(p_->>'token', '') !~ '^[A-Za-z0-9]{8,32}$' THEN RAISE EXCEPTION 'bad_token: The link could not be made' USING ERRCODE = 'WS422'; END IF;
    -- Links a broker makes for their own messages have no chat behind them: at most 60 an hour per
    -- portal link and 300 an hour in all.
    SELECT count(*) INTO recent FROM public.tracked_links t WHERE t.broker_id = l.broker_id AND t.created_at > now() - interval '1 hour';
    IF recent >= 60 OR (SELECT count(*) FROM public.tracked_links t WHERE t.sent_via = 'broker' AND t.created_at > now() - interval '1 hour') >= 300 THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'rate');
    END IF;
    IF p_action = 'unit_link' THEN
      unit_ := app_private.lz_uuid(p_->>'unit_id');
      SELECT * INTO unit_row FROM public.records WHERE id = unit_ AND model_id = um;
      IF unit_row.id IS NULL OR unit_row.data->>'project_id' IS DISTINCT FROM project::text OR NOT app_private.unit_offered(unit_row.data) THEN
        RETURN jsonb_build_object('state', 'gone');
      END IF;
      INSERT INTO public.tracked_links(token, project_id, unit_id, focus, sent_via, sections, broker_id, expires_at)
      VALUES (p_->>'token', project, unit_, 'unit', 'broker', '{}', l.broker_id, now() + interval '365 days');
      PERFORM app_private.bp_event(l, 'unit_link_made', project, unit_);
      RETURN jsonb_build_object('ok', true, 'token', p_->>'token');
    END IF;
    sections := app_private.tl_sections(project, l.broker_id);
    INSERT INTO public.tracked_links(token, project_id, focus, sent_via, sections, broker_id, expires_at)
    VALUES (p_->>'token', project, 'project', 'broker', sections, l.broker_id, now() + interval '365 days');
    PERFORM app_private.bp_event(l, 'message_made', project);
    RETURN jsonb_build_object('ok', true, 'token', p_->>'token', 'sections', to_jsonb(sections), 'project', app_private.bp_card(project, terms) - 'cover');
  END IF;

  IF p_action = 'register' THEN
    name_ := btrim(coalesce(p_->>'client_name', ''));
    phone := public.ksa_phone_canon(translate(coalesce(p_->>'client_phone', ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'));
    IF char_length(name_) NOT BETWEEN 2 AND 120 THEN RAISE EXCEPTION 'client_name: Write the client''s name' USING ERRCODE = 'WS422'; END IF;
    IF phone IS NULL OR phone !~ '^[0-9]{8,16}$' THEN RAISE EXCEPTION 'client_phone: Write a valid phone number' USING ERRCODE = 'WS422'; END IF;
    IF (SELECT count(*) FROM public.app_broker_registration_requests x WHERE x.broker_id = l.broker_id AND x.created_at > now() - interval '1 day') >= 30 THEN
      RAISE EXCEPTION 'rate: Too many requests today; try again tomorrow' USING ERRCODE = 'WS429';
    END IF;
    -- The broker learns nothing about the client or other brokers: every request answers the same.
    INSERT INTO public.app_broker_registration_requests(workspace_id, broker_id, link_id, project_id, client_name, client_phone, note, origin)
    VALUES (l.workspace_id, l.broker_id, l.id, project, name_, phone, nullif(left(btrim(coalesce(p_->>'note', '')), 500), ''), 'portal')
    ON CONFLICT (broker_id, client_phone, project_id) WHERE status = 'pending' DO NOTHING
    RETURNING * INTO req;
    IF req.id IS NOT NULL THEN PERFORM app_private.bp_event(l, 'registration_requested', project, NULL, NULL, jsonb_build_object('request_id', req.id)); END IF;
    RETURN jsonb_build_object('ok', true, 'status', 'pending');
  END IF;

  RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
END $$;

-- ---------------------------------------------------------------- staff reads
-- Without a broker: every broker with their portal access in short. With one: their links (never
-- the token), mandates, the latest 200 things they did and their pending requests.
CREATE FUNCTION public.app_broker_portal_admin(p_broker uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); pm uuid := (SELECT id FROM public.models WHERE name = 'all_projects');
  can_links boolean; can_mandates boolean; can_files boolean;
BEGIN
  PERFORM app_private.commerce_require('brokers.portal.view');
  can_links := app_private.is_foundation_administrator() OR app_private.has('sales', 'brokers.portal.manage');
  can_mandates := app_private.is_foundation_administrator() OR app_private.has('sales', 'brokers.mandates.manage');
  can_files := app_private.is_foundation_administrator() OR app_private.has('sales', 'brokers.files.manage');
  IF p_broker IS NULL THEN
    RETURN jsonb_build_object('can', jsonb_build_object('links', can_links, 'mandates', can_mandates, 'files', can_files),
      'brokers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'company', b.company, 'status', b.status,
          'live_links', (SELECT count(*) FROM public.app_broker_portal_links x WHERE x.broker_id = b.id AND x.revoked_at IS NULL AND x.expires_at > now()),
          'live_mandates', (SELECT count(*) FROM public.app_broker_mandates m WHERE m.broker_id = b.id AND m.status = 'active'
             AND app_private.broker_project_terms(b.id, m.project_id) IS NOT NULL),
          'last_opened_at', (SELECT max(x.last_opened_at) FROM public.app_broker_portal_links x WHERE x.broker_id = b.id),
          'pending_requests', (SELECT count(*) FROM public.app_broker_registration_requests q WHERE q.broker_id = b.id AND q.status = 'pending'))
        ORDER BY b.name, b.id) FROM public.app_brokers b WHERE b.workspace_id = ws), '[]'),
      'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.data->>'project_name') ORDER BY r.data->>'project_name', r.id)
        FROM public.records r WHERE r.model_id = pm), '[]'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_brokers WHERE id = p_broker AND workspace_id = ws) THEN
    RAISE EXCEPTION 'broker_not_found: This broker no longer exists' USING ERRCODE = 'WS404';
  END IF;
  RETURN jsonb_build_object('can', jsonb_build_object('links', can_links, 'mandates', can_mandates, 'files', can_files),
    'links', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'hint', x.token_hint, 'label', x.label, 'created_at', x.created_at, 'expires_at', x.expires_at,
        'revoked_at', x.revoked_at, 'revoke_reason', x.revoke_reason, 'last_opened_at', x.last_opened_at, 'open_count', x.open_count,
        'state', CASE WHEN x.revoked_at IS NOT NULL THEN 'revoked' WHEN x.expires_at <= now() THEN 'expired' ELSE 'live' END,
        'created_by', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = x.created_by))
      ORDER BY x.created_at DESC, x.id) FROM public.app_broker_portal_links x WHERE x.broker_id = p_broker), '[]'),
    'mandates', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'project', jsonb_build_object('id', m.project_id, 'name', r.data->>'project_name'),
        'starts_on', m.starts_on, 'ends_on', m.ends_on, 'show_prices', m.show_prices, 'prices_valid_until', m.prices_valid_until, 'note', m.note,
        'status', m.status, 'live', app_private.broker_project_terms(p_broker, m.project_id)->>'mandate_id' = m.id::text,
        'granted_at', m.granted_at, 'granted_by', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = m.granted_by),
        'ended_at', m.ended_at, 'end_reason', m.end_reason)
      ORDER BY (m.status = 'active') DESC, m.granted_at DESC, m.id) FROM public.app_broker_mandates m LEFT JOIN public.records r ON r.id = m.project_id
      WHERE m.broker_id = p_broker), '[]'),
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object('at', e.at, 'event', e.event, 'project', r.data->>'project_name',
        'unit', u.data->>'unit_number', 'file', coalesce(nullif(f.title, ''), f.original_name), 'link_hint', x.token_hint)
      ORDER BY e.at DESC, e.id DESC) FROM (SELECT * FROM public.app_broker_portal_events WHERE broker_id = p_broker ORDER BY at DESC, id DESC LIMIT 200) e
      LEFT JOIN public.records r ON r.id = e.project_id LEFT JOIN public.records u ON u.id = e.unit_id
      LEFT JOIN public.files f ON f.id = e.file_id LEFT JOIN public.app_broker_portal_links x ON x.id = e.link_id), '[]'));
END $$;

-- A project's files as candidates for brokers: every file linked to the project or its units,
-- whether it may leave at all, and whether it is approved.
CREATE FUNCTION public.app_broker_files_list(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE um uuid := (SELECT id FROM public.models WHERE name = 'units');
BEGIN
  PERFORM app_private.commerce_require('brokers.files.manage');
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'name', coalesce(nullif(f.title, ''), f.original_name), 'kind', f.kind, 'mime_type', f.mime_type,
      'size_bytes', f.size_bytes, 'primary_category', f.primary_category, 'document_type', f.document_type, 'confidentiality', f.confidentiality,
      'usage_rights', f.usage_rights, 'shareable', app_private.share_file_ok(f), 'linked_to', z.linked_to,
      'approval', (SELECT jsonb_build_object('id', a.id, 'section', a.section, 'approved_at', a.approved_at,
          'approved_by', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = a.approved_by))
        FROM public.app_broker_files a WHERE a.project_id = p_project AND a.file_id = f.id AND a.removed_at IS NULL))
    ORDER BY f.kind, coalesce(nullif(f.title, ''), f.original_name), f.id)
    FROM (SELECT l.file_id, CASE WHEN bool_or(l.record_id = p_project) THEN 'project' ELSE 'unit' END AS linked_to
            FROM public.file_links l LEFT JOIN public.records u ON u.id = l.record_id AND u.model_id = um
           WHERE l.record_id = p_project OR u.data->>'project_id' = p_project::text
           GROUP BY l.file_id) z JOIN public.files f ON f.id = z.file_id), '[]');
END $$;

-- ---------------------------------------------------------------- staff writes
CREATE FUNCTION public.app_broker_portal_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); p jsonb := coalesce(p_payload, '{}'::jsonb); actor uuid := app_private.sales_actor();
  b public.app_brokers; m public.app_broker_mandates; prev public.app_broker_mandates; lnk public.app_broker_portal_links; a public.app_broker_files;
  project uuid; fid uuid; f public.files; s date; e date; until date; reason text; days int; tok text; um uuid := (SELECT id FROM public.models WHERE name = 'units');
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;

  IF p_action = 'mandate_save' THEN
    PERFORM app_private.commerce_require('brokers.mandates.manage');
    SELECT * INTO b FROM public.app_brokers WHERE id = app_private.lz_uuid(p->>'broker_id') AND workspace_id = ws;
    IF b.id IS NULL THEN RAISE EXCEPTION 'broker_not_found: This broker no longer exists' USING ERRCODE = 'WS404'; END IF;
    IF b.status <> 'active' THEN RAISE EXCEPTION 'broker_not_active: This broker is not active' USING ERRCODE = 'WS409'; END IF;
    project := app_private.lz_uuid(p->>'project_id');
    IF project IS NULL OR NOT EXISTS (SELECT 1 FROM public.records x JOIN public.models mm ON mm.id = x.model_id WHERE x.id = project AND mm.name = 'all_projects') THEN
      RAISE EXCEPTION 'project_not_found: Choose a project' USING ERRCODE = 'WS404';
    END IF;
    s := coalesce(app_private.commerce_date(p->>'starts_on'), app_private.commerce_today());
    e := app_private.commerce_date(p->>'ends_on');
    IF e IS NULL OR e < s OR e > s + 730 THEN RAISE EXCEPTION 'mandate_dates: Choose an end day within two years of the start' USING ERRCODE = 'WS422'; END IF;
    IF e < app_private.commerce_today() THEN RAISE EXCEPTION 'mandate_dates: The end day has passed' USING ERRCODE = 'WS422'; END IF;
    until := app_private.commerce_date(p->>'prices_valid_until');
    IF jsonb_typeof(p->'show_prices') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'mandate_prices: Choose whether prices show' USING ERRCODE = 'WS422'; END IF;
    IF NOT (p->>'show_prices')::boolean THEN until := NULL; END IF;
    IF until IS NOT NULL AND (until < s OR until > e) THEN RAISE EXCEPTION 'mandate_prices: Prices must stop showing within the mandate' USING ERRCODE = 'WS422'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('app-broker-mandate:' || b.id::text || ':' || project::text, 0));
    UPDATE public.app_broker_mandates SET status = 'replaced', ended_at = now(), ended_by = actor, end_reason = 'terms_changed'
     WHERE broker_id = b.id AND project_id = project AND status = 'active' RETURNING * INTO prev;
    INSERT INTO public.app_broker_mandates(workspace_id, broker_id, project_id, starts_on, ends_on, show_prices, prices_valid_until, note, granted_by)
    VALUES (ws, b.id, project, s, e, (p->>'show_prices')::boolean, until, nullif(left(btrim(coalesce(p->>'note', '')), 500), ''), actor) RETURNING * INTO m;
    INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
    VALUES (actor, ws, 'broker_mandate_saved', to_jsonb(m) || jsonb_build_object('replaced', prev.id));
    RETURN jsonb_build_object('ok', true, 'id', m.id, 'replaced', prev.id);

  ELSIF p_action = 'mandate_revoke' THEN
    PERFORM app_private.commerce_require('brokers.mandates.manage');
    SELECT * INTO m FROM public.app_broker_mandates WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws FOR UPDATE;
    IF m.id IS NULL THEN RAISE EXCEPTION 'mandate_not_found: This mandate no longer exists' USING ERRCODE = 'WS404'; END IF;
    IF m.status <> 'active' THEN RAISE EXCEPTION 'mandate_ended: This mandate has already ended' USING ERRCODE = 'WS409'; END IF;
    reason := nullif(left(btrim(coalesce(p->>'reason', '')), 500), '');
    IF reason IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_broker_mandates SET status = 'revoked', ended_at = now(), ended_by = actor, end_reason = reason WHERE id = m.id;
    INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
    VALUES (actor, ws, 'broker_mandate_revoked', jsonb_build_object('id', m.id, 'broker_id', m.broker_id, 'project_id', m.project_id, 'reason', reason));
    RETURN jsonb_build_object('ok', true);

  ELSIF p_action = 'link_issue' THEN
    PERFORM app_private.commerce_require('brokers.portal.manage');
    SELECT * INTO b FROM public.app_brokers WHERE id = app_private.lz_uuid(p->>'broker_id') AND workspace_id = ws;
    IF b.id IS NULL THEN RAISE EXCEPTION 'broker_not_found: This broker no longer exists' USING ERRCODE = 'WS404'; END IF;
    IF b.status <> 'active' THEN RAISE EXCEPTION 'broker_not_active: This broker is not active' USING ERRCODE = 'WS409'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.app_broker_mandates mm WHERE mm.broker_id = b.id AND mm.status = 'active'
        AND app_private.broker_project_terms(b.id, mm.project_id) IS NOT NULL) THEN
      RAISE EXCEPTION 'no_mandate: Give the broker a project first' USING ERRCODE = 'WS409';
    END IF;
    days := coalesce(app_private.commerce_num(p->>'valid_days'), 90)::int;
    IF days NOT BETWEEN 1 AND 365 THEN RAISE EXCEPTION 'link_days: A link lasts 1 to 365 days' USING ERRCODE = 'WS422'; END IF;
    -- 48 hex characters from two random UUIDs; only its hash is kept.
    tok := substr(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 1, 48);
    INSERT INTO public.app_broker_portal_links(workspace_id, broker_id, token_hash, token_hint, label, expires_at, created_by)
    VALUES (ws, b.id, encode(sha256(convert_to(tok, 'UTF8')), 'hex'), right(tok, 4), nullif(left(btrim(coalesce(p->>'label', '')), 80), ''), now() + make_interval(days => days), actor)
    RETURNING * INTO lnk;
    INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
    VALUES (actor, ws, 'broker_link_issued', jsonb_build_object('id', lnk.id, 'broker_id', b.id, 'expires_at', lnk.expires_at, 'hint', lnk.token_hint));
    RETURN jsonb_build_object('ok', true, 'id', lnk.id, 'token', tok, 'expires_at', lnk.expires_at);

  ELSIF p_action = 'link_revoke' THEN
    PERFORM app_private.commerce_require('brokers.portal.manage');
    SELECT * INTO lnk FROM public.app_broker_portal_links WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws FOR UPDATE;
    IF lnk.id IS NULL THEN RAISE EXCEPTION 'link_not_found: This link no longer exists' USING ERRCODE = 'WS404'; END IF;
    IF lnk.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'link_revoked: This link was already withdrawn' USING ERRCODE = 'WS409'; END IF;
    reason := nullif(left(btrim(coalesce(p->>'reason', '')), 500), '');
    IF reason IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_broker_portal_links SET revoked_at = now(), revoked_by = actor, revoke_reason = reason WHERE id = lnk.id;
    INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
    VALUES (actor, ws, 'broker_link_revoked', jsonb_build_object('id', lnk.id, 'broker_id', lnk.broker_id, 'reason', reason));
    RETURN jsonb_build_object('ok', true);

  ELSIF p_action = 'file_approve' THEN
    PERFORM app_private.commerce_require('brokers.files.manage');
    project := app_private.lz_uuid(p->>'project_id');
    fid := app_private.lz_uuid(p->>'file_id');
    IF coalesce(p->>'section', '') NOT IN ('photos', 'videos', 'documents', 'plans', 'library') THEN
      RAISE EXCEPTION 'file_section: Choose where the file shows' USING ERRCODE = 'WS422';
    END IF;
    -- Only a file of this project (or one of its units) can be approved for it.
    IF project IS NULL OR fid IS NULL OR NOT EXISTS (SELECT 1 FROM public.file_links l LEFT JOIN public.records u ON u.id = l.record_id AND u.model_id = um
        WHERE l.file_id = fid AND (l.record_id = project OR u.data->>'project_id' = project::text)) THEN
      RAISE EXCEPTION 'file_not_in_project: This file is not one of the project''s files' USING ERRCODE = 'WS404';
    END IF;
    SELECT * INTO f FROM public.files WHERE id = fid;
    IF NOT app_private.share_file_ok(f) THEN
      RAISE EXCEPTION 'file_not_shareable: This file is archived, restricted or marked not for sending' USING ERRCODE = 'WS409';
    END IF;
    INSERT INTO public.app_broker_files(workspace_id, project_id, file_id, section, approved_by)
    VALUES (ws, project, fid, p->>'section', actor)
    ON CONFLICT (project_id, file_id) WHERE removed_at IS NULL DO NOTHING RETURNING * INTO a;
    IF a.id IS NULL THEN RAISE EXCEPTION 'file_approved: This file is already approved' USING ERRCODE = 'WS409'; END IF;
    INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
    VALUES (actor, ws, 'broker_file_approved', jsonb_build_object('id', a.id, 'project_id', project, 'file_id', fid, 'section', a.section));
    RETURN jsonb_build_object('ok', true, 'id', a.id);

  ELSIF p_action = 'file_remove' THEN
    PERFORM app_private.commerce_require('brokers.files.manage');
    SELECT * INTO a FROM public.app_broker_files WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws FOR UPDATE;
    IF a.id IS NULL OR a.removed_at IS NOT NULL THEN RAISE EXCEPTION 'file_not_found: This approval no longer exists' USING ERRCODE = 'WS404'; END IF;
    UPDATE public.app_broker_files SET removed_at = now(), removed_by = actor, remove_reason = nullif(left(btrim(coalesce(p->>'reason', '')), 500), '') WHERE id = a.id;
    INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
    VALUES (actor, ws, 'broker_file_removed', jsonb_build_object('id', a.id, 'project_id', a.project_id, 'file_id', a.file_id));
    RETURN jsonb_build_object('ok', true);
  END IF;
  RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
END $$;

REVOKE ALL ON FUNCTION app_private.broker_project_terms(uuid, uuid), app_private.broker_link_live(text), app_private.bp_files(uuid),
  app_private.bp_card(uuid, jsonb), app_private.bp_unit(public.records, boolean, uuid),
  app_private.bp_event(public.app_broker_portal_links, text, uuid, uuid, uuid, jsonb), public.app_broker_portal_public(text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_broker_portal_public(text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.app_broker_portal_admin(uuid), public.app_broker_files_list(uuid), public.app_broker_portal_action(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_broker_portal_admin(uuid), public.app_broker_files_list(uuid), public.app_broker_portal_action(text, jsonb) TO authenticated;

COMMIT;

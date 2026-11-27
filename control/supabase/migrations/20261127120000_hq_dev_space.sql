-- Wassel HQ development space (docs/hq/dev-space.md): per workspace, the sources Muhammad gathers, the business
-- processes and their steps, the app's screens with a current picture, and the tickets that change the app.
-- Control chain only. No client business rows: everything here is Wassel's own product work.
--
-- One dispatcher, control_private.hq_dev_run(actor, via, op, args), does every read and write. HQ screens reach it
-- through public.hq_dev (operator + hq.dev.use + second factor, like every hq_* function); Claude's connector
-- reaches it through public.hq_dev_connector (service role only, called by the hq-dev Edge Function with a
-- personal token an operator made in HQ). Both paths therefore check and validate the same way.

SET LOCAL lock_timeout = '5s';

INSERT INTO public.fleet_permission_catalog(key, label_en, label_ar) VALUES
  ('hq.dev.use', 'Use the development space (sources, processes, screens and development tickets)',
   'استخدام مساحة التطوير (المصادر والإجراءات والشاشات وتذاكر التطوير)')
ON CONFLICT (key) DO NOTHING;

-- The release changes no one's access except the owner's: whoever already answers support tickets gets it.
INSERT INTO public.fleet_operator_permissions(user_id, key)
SELECT p.user_id, 'hq.dev.use' FROM public.fleet_operator_permissions p
JOIN public.fleet_operators o ON o.user_id = p.user_id AND o.active
WHERE p.key = 'hq.tickets.manage'
ON CONFLICT DO NOTHING;

CREATE TABLE public.hq_dev_workspaces (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{0,39}$'),
  name_en text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 80),
  name_ar text NOT NULL CHECK (char_length(btrim(name_ar)) BETWEEN 1 AND 80),
  sort integer NOT NULL DEFAULT 100
);

-- The app's workspace kinds (supabase/migrations app_workspace_kinds), Property Management first; 'general' holds
-- the screens every workspace shares (page grants of kind 'any').
INSERT INTO public.hq_dev_workspaces(key, name_en, name_ar, sort) VALUES
  ('property', 'Property management', 'إدارة الأملاك', 10),
  ('sales', 'Sales', 'المبيعات', 20),
  ('marketing', 'Marketing', 'التسويق', 30),
  ('inventory', 'Projects & Inventory', 'المشاريع والمخزون', 40),
  ('brokers', 'Brokers', 'الوسطاء', 50),
  ('finance', 'Finance', 'المالية', 60),
  ('procurement', 'Procurement', 'المشتريات', 70),
  ('legal', 'Legal', 'الشؤون القانونية', 80),
  ('hr', 'Human resources', 'الموارد البشرية', 90),
  ('website', 'Website', 'الموقع الإلكتروني', 100),
  ('technical', 'Technical', 'التقنية', 110),
  ('general', 'Shared screens', 'الشاشات المشتركة', 900);

CREATE TABLE public.hq_dev_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('competitor', 'person', 'interview', 'report', 'file', 'link')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 200),
  summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 50000),
  url text CHECK (url IS NULL OR (char_length(url) <= 2000 AND url ~ '^https?://')),
  -- competitor: {sites:[{url,label}]}; person: {role, organisation, contact, kind: operator|expert};
  -- interview: {held_on, participants, person_source}; report: {author}. Validated by hq_dev_source_save.
  details jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(details) = 'object'),
  -- People and interviews: whether the person agreed to be recorded and quoted, how and when.
  consent_status text CHECK (consent_status IS NULL OR consent_status IN ('given', 'refused', 'not_asked')),
  consent_how text CHECK (consent_how IS NULL OR consent_how IN ('verbal', 'written', 'recorded')),
  consent_on date,
  consent_note text NOT NULL DEFAULT '' CHECK (char_length(consent_note) <= 2000),
  transcript text NOT NULL DEFAULT '' CHECK (char_length(transcript) <= 500000),
  transcript_status text NOT NULL DEFAULT 'none' CHECK (transcript_status IN ('none', 'pending', 'done', 'failed')),
  transcript_file uuid,
  transcript_job text CHECK (transcript_job IS NULL OR char_length(transcript_job) <= 200),
  transcript_error text CHECK (transcript_error IS NULL OR char_length(transcript_error) <= 2000),
  transcript_at timestamptz,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CHECK (kind IN ('person', 'interview') OR (consent_status IS NULL AND consent_how IS NULL AND consent_on IS NULL))
);
CREATE INDEX hq_dev_sources_kind ON public.hq_dev_sources(kind, updated_at DESC);

CREATE TABLE public.hq_dev_processes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace text NOT NULL REFERENCES public.hq_dev_workspaces(key),
  parent_id uuid REFERENCES public.hq_dev_processes(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 200),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 20000),
  -- NULL until someone rates it; then the plan's three statuses.
  status text CHECK (status IS NULL OR status IN ('not_usable', 'works', 'proven')),
  status_note text NOT NULL DEFAULT '' CHECK (char_length(status_note) <= 2000),
  confirmed boolean NOT NULL DEFAULT false,
  confirmed_note text NOT NULL DEFAULT '' CHECK (char_length(confirmed_note) <= 2000),
  confirmed_source uuid REFERENCES public.hq_dev_sources(id) ON DELETE SET NULL,
  confirmed_by text,
  confirmed_at timestamptz,
  sort integer NOT NULL DEFAULT 0,
  position_x double precision,
  position_y double precision,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX hq_dev_processes_workspace ON public.hq_dev_processes(workspace, parent_id, sort);

CREATE TABLE public.hq_dev_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  process_id uuid NOT NULL REFERENCES public.hq_dev_processes(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 200),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 20000),
  roles text[] NOT NULL DEFAULT '{}' CHECK (cardinality(roles) <= 20),
  rules text NOT NULL DEFAULT '' CHECK (char_length(rules) <= 20000),
  -- The real exceptions met in the field, one per entry; they become the process's test cases.
  exceptions text[] NOT NULL DEFAULT '{}' CHECK (cardinality(exceptions) <= 50),
  sort integer NOT NULL DEFAULT 0,
  position_x double precision,
  position_y double precision,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
CREATE INDEX hq_dev_steps_process ON public.hq_dev_steps(process_id, sort);

CREATE TABLE public.hq_dev_edges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  process_id uuid NOT NULL REFERENCES public.hq_dev_processes(id) ON DELETE CASCADE,
  from_step uuid NOT NULL REFERENCES public.hq_dev_steps(id) ON DELETE CASCADE,
  to_step uuid NOT NULL REFERENCES public.hq_dev_steps(id) ON DELETE CASCADE,
  label text NOT NULL DEFAULT '' CHECK (char_length(label) <= 200),
  UNIQUE (from_step, to_step),
  CHECK (from_step <> to_step)
);

-- A screen is a page or tab key of src/lib/access/pages.ts (kind page/tab, kept in step by the capture script),
-- or a named view inside one (a pop-up, drawer or dialog) that people add by hand.
CREATE TABLE public.hq_dev_screens (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{0,79}(/[a-z0-9][a-z0-9-]{0,79})?$'),
  page_key text NOT NULL CHECK (page_key ~ '^[a-z][a-z0-9_]{0,79}$'),
  kind text NOT NULL CHECK (kind IN ('page', 'tab', 'view')),
  workspace text NOT NULL REFERENCES public.hq_dev_workspaces(key),
  route text CHECK (route IS NULL OR (char_length(route) <= 300 AND route ~ '^/')),
  label_en text NOT NULL CHECK (char_length(btrim(label_en)) BETWEEN 1 AND 200),
  label_ar text NOT NULL CHECK (char_length(btrim(label_ar)) BETWEEN 1 AND 200),
  view_kind text CHECK (view_kind IS NULL OR view_kind IN ('popup', 'drawer', 'dialog', 'other')),
  from_catalogue boolean NOT NULL DEFAULT false,
  -- In the catalogue no longer (the page or tab was removed from the app); its links are kept.
  retired boolean NOT NULL DEFAULT false,
  picture_file uuid,
  picture_at timestamptz,
  picture_origin text CHECK (picture_origin IS NULL OR picture_origin IN ('capture', 'upload')),
  picture_release text CHECK (picture_release IS NULL OR char_length(picture_release) <= 100),
  -- What was decided about a screen no step uses: keep it (and why) or remove it. NULL until someone decides.
  decision text CHECK (decision IS NULL OR decision IN ('keep', 'remove')),
  decision_note text NOT NULL DEFAULT '' CHECK (char_length(decision_note) <= 2000),
  synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'view') = (key LIKE '%/%')),
  CHECK (kind = 'view' OR view_kind IS NULL),
  CHECK (split_part(key, '/', 1) = page_key)
);
CREATE INDEX hq_dev_screens_workspace ON public.hq_dev_screens(workspace, page_key);

CREATE TABLE public.hq_dev_step_screens (
  step_id uuid NOT NULL REFERENCES public.hq_dev_steps(id) ON DELETE CASCADE,
  screen_key text NOT NULL REFERENCES public.hq_dev_screens(key) ON DELETE CASCADE,
  PRIMARY KEY (step_id, screen_key)
);
CREATE INDEX hq_dev_step_screens_screen ON public.hq_dev_step_screens(screen_key);

CREATE TABLE public.hq_dev_source_links (
  source_id uuid NOT NULL REFERENCES public.hq_dev_sources(id) ON DELETE CASCADE,
  target_kind text NOT NULL CHECK (target_kind IN ('workspace', 'process', 'step')),
  target_id text NOT NULL,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
  PRIMARY KEY (source_id, target_kind, target_id)
);
CREATE INDEX hq_dev_source_links_target ON public.hq_dev_source_links(target_kind, target_id);

CREATE TABLE public.hq_dev_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  workspace text NOT NULL REFERENCES public.hq_dev_workspaces(key),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 200),
  problem text NOT NULL CHECK (char_length(btrim(problem)) BETWEEN 1 AND 20000),
  check_text text NOT NULL DEFAULT '' CHECK (char_length(check_text) <= 20000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'building', 'checking', 'done', 'dropped')),
  assignee uuid REFERENCES public.fleet_operators(user_id) ON DELETE SET NULL,
  rank double precision NOT NULL,
  mockup_file uuid,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  version integer NOT NULL DEFAULT 1
);
CREATE INDEX hq_dev_tickets_order ON public.hq_dev_tickets(workspace, rank);

-- What a ticket concerns: any selection on the board, from one step to several processes.
CREATE TABLE public.hq_dev_ticket_targets (
  ticket_id uuid NOT NULL REFERENCES public.hq_dev_tickets(id) ON DELETE CASCADE,
  target_kind text NOT NULL CHECK (target_kind IN ('process', 'step')),
  target_id uuid NOT NULL,
  PRIMARY KEY (ticket_id, target_kind, target_id)
);
CREATE INDEX hq_dev_ticket_targets_target ON public.hq_dev_ticket_targets(target_kind, target_id);

-- A ticket can also concern screens (for example removing one no step uses).
CREATE TABLE public.hq_dev_ticket_screens (
  ticket_id uuid NOT NULL REFERENCES public.hq_dev_tickets(id) ON DELETE CASCADE,
  screen_key text NOT NULL REFERENCES public.hq_dev_screens(key) ON DELETE CASCADE,
  PRIMARY KEY (ticket_id, screen_key)
);

CREATE TABLE public.hq_dev_ticket_comments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ticket_id uuid NOT NULL REFERENCES public.hq_dev_tickets(id) ON DELETE CASCADE,
  author text NOT NULL,
  via text NOT NULL DEFAULT 'app' CHECK (via IN ('app', 'connector')),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 20000),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hq_dev_ticket_comments_ticket ON public.hq_dev_ticket_comments(ticket_id, at);

-- Files in the private 'hq-dev' bucket: source attachments and recordings, ticket mockups, videos and voice notes,
-- and screen pictures. A row exists only for an object that was really stored.
CREATE TABLE public.hq_dev_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_kind text NOT NULL CHECK (owner_kind IN ('source', 'ticket', 'screen')),
  owner_id text NOT NULL CHECK (char_length(owner_id) BETWEEN 1 AND 200),
  role text NOT NULL CHECK (role IN ('attachment', 'screenshot', 'recording', 'mockup', 'video', 'voice', 'picture')),
  path text NOT NULL UNIQUE CHECK (path ~ '^(up|api|capture)/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  mime text NOT NULL CHECK (char_length(mime) BETWEEN 3 AND 120),
  size bigint NOT NULL CHECK (size BETWEEN 1 AND 52428800),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hq_dev_files_owner ON public.hq_dev_files(owner_kind, owner_id, created_at);

-- Upload slots: HQ reserves a path before the browser stores a file there, so storage knows whose upload it is.
-- The slot goes when the file is registered.
CREATE TABLE public.hq_dev_upload_slots (
  path text PRIMARY KEY CHECK (path ~ '^up/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$'),
  user_id uuid NOT NULL REFERENCES public.fleet_operators(user_id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Personal connector tokens: the hash only. The token itself is shown once, when it is made.
CREATE TABLE public.hq_dev_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.fleet_operators(user_id) ON DELETE CASCADE,
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 2 AND 80),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  hint text NOT NULL CHECK (char_length(hint) = 4),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX hq_dev_tokens_user ON public.hq_dev_tokens(user_id, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hq_dev_workspaces', 'hq_dev_sources', 'hq_dev_processes', 'hq_dev_steps', 'hq_dev_edges',
    'hq_dev_screens', 'hq_dev_step_screens', 'hq_dev_source_links', 'hq_dev_tickets', 'hq_dev_ticket_targets', 'hq_dev_ticket_screens',
    'hq_dev_ticket_comments', 'hq_dev_files', 'hq_dev_upload_slots', 'hq_dev_tokens'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;
REVOKE ALL ON SEQUENCE public.hq_dev_tickets_number_seq, public.hq_dev_ticket_comments_id_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON SEQUENCE public.hq_dev_tickets_number_seq, public.hq_dev_ticket_comments_id_seq TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Helpers

-- An active operator holding hq.dev.use. Used for the connector, where there is no auth.uid().
CREATE FUNCTION control_private.hq_dev_allowed(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.fleet_operators o JOIN public.fleet_operator_permissions p ON p.user_id = o.user_id
    WHERE o.user_id = p_user AND o.active AND p.key = 'hq.dev.use');
$$;

CREATE FUNCTION control_private.hq_dev_audit(p_actor uuid, p_via text, p_action text, p_detail jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  VALUES (p_actor::text, p_action, NULL, coalesce(p_detail, '{}'::jsonb) || jsonb_build_object('via', p_via));
$$;

-- A text argument: trimmed, NULL when absent; raises invalid_<name> when it is not a string or out of bounds.
CREATE FUNCTION control_private.hq_dev_text(a jsonb, p_name text, p_min integer, p_max integer) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v text;
BEGIN
  IF a IS NULL OR NOT a ? p_name OR jsonb_typeof(a -> p_name) = 'null' THEN
    IF p_min > 0 THEN RAISE EXCEPTION 'invalid_%', p_name USING ERRCODE = '22023'; END IF;
    RETURN NULL;
  END IF;
  IF jsonb_typeof(a -> p_name) <> 'string' THEN RAISE EXCEPTION 'invalid_%', p_name USING ERRCODE = '22023'; END IF;
  v := btrim(a ->> p_name);
  IF char_length(v) < p_min OR char_length(v) > p_max THEN RAISE EXCEPTION 'invalid_%', p_name USING ERRCODE = '22023'; END IF;
  RETURN v;
END $$;

CREATE FUNCTION control_private.hq_dev_uuid(a jsonb, p_name text, p_required boolean) RETURNS uuid
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v text;
BEGIN
  v := CASE WHEN a IS NOT NULL AND jsonb_typeof(a -> p_name) = 'string' THEN a ->> p_name END;
  IF v IS NULL OR v = '' THEN
    IF p_required THEN RAISE EXCEPTION 'invalid_%', p_name USING ERRCODE = '22023'; END IF;
    RETURN NULL;
  END IF;
  IF v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'invalid_%', p_name USING ERRCODE = '22023';
  END IF;
  RETURN v::uuid;
END $$;

-- A list of short strings (roles, exceptions); every entry trimmed and non-empty.
CREATE FUNCTION control_private.hq_dev_list(a jsonb, p_name text, p_max_items integer, p_max_len integer) RETURNS text[]
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v text[] := '{}'; e jsonb;
BEGIN
  IF a IS NULL OR NOT a ? p_name OR jsonb_typeof(a -> p_name) = 'null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(a -> p_name) <> 'array' OR jsonb_array_length(a -> p_name) > p_max_items THEN
    RAISE EXCEPTION 'invalid_%', p_name USING ERRCODE = '22023';
  END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(a -> p_name) LOOP
    IF jsonb_typeof(e) <> 'string' OR char_length(btrim(e #>> '{}')) NOT BETWEEN 1 AND p_max_len THEN
      RAISE EXCEPTION 'invalid_%', p_name USING ERRCODE = '22023';
    END IF;
    v := v || btrim(e #>> '{}');
  END LOOP;
  RETURN v;
END $$;

CREATE FUNCTION control_private.hq_dev_number(a jsonb, p_name text) RETURNS double precision
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF a IS NULL OR NOT a ? p_name OR jsonb_typeof(a -> p_name) = 'null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(a -> p_name) <> 'number' OR abs((a ->> p_name)::double precision) > 1e7 THEN
    RAISE EXCEPTION 'invalid_%', p_name USING ERRCODE = '22023';
  END IF;
  RETURN (a ->> p_name)::double precision;
END $$;

-- The version check for optimistic saves: absent means "do not check".
CREATE FUNCTION control_private.hq_dev_version_ok(a jsonb, p_current integer) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF a ? 'version' AND jsonb_typeof(a -> 'version') <> 'null' THEN
    IF jsonb_typeof(a -> 'version') <> 'number' OR (a ->> 'version')::numeric <> p_current THEN
      RAISE EXCEPTION 'version_conflict' USING ERRCODE = '40001';
    END IF;
  END IF;
END $$;

CREATE FUNCTION control_private.hq_dev_file_json(f public.hq_dev_files) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN f.id IS NULL THEN NULL ELSE jsonb_build_object('id', f.id, 'ownerKind', f.owner_kind, 'ownerId', f.owner_id,
    'role', f.role, 'path', f.path, 'name', f.name, 'mime', f.mime, 'size', f.size, 'createdAt', f.created_at,
    'createdBy', f.created_by, 'createdByEmail', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id::text = f.created_by)) END;
$$;

CREATE FUNCTION control_private.hq_dev_screen_json(s public.hq_dev_screens) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('key', s.key, 'pageKey', s.page_key, 'kind', s.kind, 'workspace', s.workspace, 'route', s.route,
    'labelEn', s.label_en, 'labelAr', s.label_ar, 'viewKind', s.view_kind, 'fromCatalogue', s.from_catalogue,
    'retired', s.retired, 'pictureAt', s.picture_at, 'pictureOrigin', s.picture_origin, 'pictureRelease', s.picture_release,
    'picture', (SELECT control_private.hq_dev_file_json(f) FROM public.hq_dev_files f WHERE f.id = s.picture_file),
    'steps', (SELECT count(*) FROM public.hq_dev_step_screens x WHERE x.screen_key = s.key),
    'decision', s.decision, 'decisionNote', s.decision_note,
    'openTickets', (SELECT count(*) FROM public.hq_dev_ticket_screens x JOIN public.hq_dev_tickets t ON t.id = x.ticket_id
      WHERE x.screen_key = s.key AND t.status NOT IN ('done', 'dropped')));
$$;

CREATE FUNCTION control_private.hq_dev_source_json(s public.hq_dev_sources, p_full boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', s.id, 'kind', s.kind, 'title', s.title, 'url', s.url, 'details', s.details,
    'consent', CASE WHEN s.kind IN ('person', 'interview') THEN jsonb_build_object('status', s.consent_status,
      'how', s.consent_how, 'on', s.consent_on, 'note', s.consent_note) END,
    'transcriptStatus', s.transcript_status, 'transcriptAt', s.transcript_at, 'transcriptError', s.transcript_error,
    'createdBy', s.created_by, 'createdByEmail', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id::text = s.created_by),
    'createdAt', s.created_at, 'updatedAt', s.updated_at, 'version', s.version,
    'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', l.target_kind, 'id', l.target_id, 'note', l.note,
        'label', CASE l.target_kind
          WHEN 'workspace' THEN (SELECT w.name_en FROM public.hq_dev_workspaces w WHERE w.key = l.target_id)
          WHEN 'process' THEN (SELECT p.title FROM public.hq_dev_processes p WHERE p.id::text = l.target_id)
          ELSE (SELECT st.title FROM public.hq_dev_steps st WHERE st.id::text = l.target_id) END,
        'labelAr', CASE WHEN l.target_kind = 'workspace' THEN (SELECT w.name_ar FROM public.hq_dev_workspaces w WHERE w.key = l.target_id) END,
        'processId', CASE l.target_kind WHEN 'process' THEN l.target_id
          WHEN 'step' THEN (SELECT st.process_id::text FROM public.hq_dev_steps st WHERE st.id::text = l.target_id) END,
        'workspace', CASE l.target_kind WHEN 'workspace' THEN l.target_id
          WHEN 'process' THEN (SELECT p.workspace FROM public.hq_dev_processes p WHERE p.id::text = l.target_id)
          ELSE (SELECT p.workspace FROM public.hq_dev_steps st JOIN public.hq_dev_processes p ON p.id = st.process_id WHERE st.id::text = l.target_id) END)
        ORDER BY l.target_kind, l.target_id), '[]'::jsonb) FROM public.hq_dev_source_links l WHERE l.source_id = s.id))
  || CASE WHEN p_full THEN jsonb_build_object('summary', s.summary, 'transcript', s.transcript,
      'transcriptFile', s.transcript_file, 'transcriptJob', s.transcript_job,
      'files', (SELECT coalesce(jsonb_agg(control_private.hq_dev_file_json(f) ORDER BY f.created_at), '[]'::jsonb)
        FROM public.hq_dev_files f WHERE f.owner_kind = 'source' AND f.owner_id = s.id::text))
    ELSE jsonb_build_object('summaryStart', left(s.summary, 240),
      'files', (SELECT count(*) FROM public.hq_dev_files f WHERE f.owner_kind = 'source' AND f.owner_id = s.id::text)) END;
$$;

CREATE FUNCTION control_private.hq_dev_process_json(p public.hq_dev_processes) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', p.id, 'workspace', p.workspace, 'parentId', p.parent_id, 'title', p.title,
    'description', p.description, 'status', p.status, 'statusNote', p.status_note, 'confirmed', p.confirmed,
    'confirmedNote', p.confirmed_note, 'confirmedSource', p.confirmed_source,
    'confirmedSourceTitle', (SELECT s.title FROM public.hq_dev_sources s WHERE s.id = p.confirmed_source),
    'confirmedBy', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id::text = p.confirmed_by),
    'confirmedAt', p.confirmed_at, 'sort', p.sort, 'x', p.position_x, 'y', p.position_y, 'updatedAt', p.updated_at,
    'version', p.version,
    'steps', (SELECT count(*) FROM public.hq_dev_steps st WHERE st.process_id = p.id),
    'sources', (SELECT count(*) FROM public.hq_dev_source_links l WHERE l.target_kind = 'process' AND l.target_id = p.id::text),
    'openTickets', (SELECT count(DISTINCT t.id) FROM public.hq_dev_tickets t JOIN public.hq_dev_ticket_targets x ON x.ticket_id = t.id
      WHERE t.status NOT IN ('done', 'dropped') AND ((x.target_kind = 'process' AND x.target_id = p.id)
        OR (x.target_kind = 'step' AND x.target_id IN (SELECT st.id FROM public.hq_dev_steps st WHERE st.process_id = p.id)))),
    'screens', (SELECT count(DISTINCT ss.screen_key) FROM public.hq_dev_step_screens ss JOIN public.hq_dev_steps st ON st.id = ss.step_id
      WHERE st.process_id = p.id));
$$;

CREATE FUNCTION control_private.hq_dev_ticket_json(t public.hq_dev_tickets, p_full boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object('id', t.id, 'number', t.number, 'workspace', t.workspace, 'title', t.title, 'status', t.status,
    'assignee', t.assignee, 'assigneeEmail', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id = t.assignee),
    'rank', t.rank, 'createdBy', t.created_by,
    'createdByEmail', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id::text = t.created_by),
    'createdAt', t.created_at, 'updatedAt', t.updated_at, 'closedAt', t.closed_at, 'version', t.version,
    'hasMockup', t.mockup_file IS NOT NULL,
    'comments', (SELECT count(*) FROM public.hq_dev_ticket_comments c WHERE c.ticket_id = t.id),
    'targets', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', x.target_kind, 'id', x.target_id,
        'title', CASE x.target_kind WHEN 'process' THEN (SELECT p.title FROM public.hq_dev_processes p WHERE p.id = x.target_id)
          ELSE (SELECT st.title FROM public.hq_dev_steps st WHERE st.id = x.target_id) END,
        'processId', CASE x.target_kind WHEN 'process' THEN x.target_id
          ELSE (SELECT st.process_id FROM public.hq_dev_steps st WHERE st.id = x.target_id) END,
        'processTitle', CASE WHEN x.target_kind = 'step' THEN (SELECT p.title FROM public.hq_dev_steps st JOIN public.hq_dev_processes p ON p.id = st.process_id WHERE st.id = x.target_id) END)
        ORDER BY x.target_kind, x.target_id), '[]'::jsonb) FROM public.hq_dev_ticket_targets x WHERE x.ticket_id = t.id),
    'screens', (SELECT coalesce(jsonb_agg(jsonb_build_object('key', s.key, 'labelEn', s.label_en, 'labelAr', s.label_ar, 'workspace', s.workspace)
        ORDER BY s.key), '[]'::jsonb) FROM public.hq_dev_ticket_screens x JOIN public.hq_dev_screens s ON s.key = x.screen_key WHERE x.ticket_id = t.id))
  || CASE WHEN p_full THEN jsonb_build_object('problem', t.problem, 'checkText', t.check_text,
      -- What the builder needs on the ticket itself: each step's roles, rules, real exceptions and screens.
      'stepDetails', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'title', st.title, 'processId', st.process_id,
          'processTitle', (SELECT p.title FROM public.hq_dev_processes p WHERE p.id = st.process_id),
          'description', st.description, 'roles', to_jsonb(st.roles), 'rules', st.rules, 'exceptions', to_jsonb(st.exceptions),
          'screens', (SELECT coalesce(jsonb_agg(control_private.hq_dev_screen_json(scr) ORDER BY scr.key), '[]'::jsonb)
            FROM public.hq_dev_step_screens y JOIN public.hq_dev_screens scr ON scr.key = y.screen_key WHERE y.step_id = st.id))
          ORDER BY st.process_id, st.sort, st.created_at), '[]'::jsonb)
        FROM public.hq_dev_steps st WHERE st.id IN (SELECT x.target_id FROM public.hq_dev_ticket_targets x WHERE x.ticket_id = t.id AND x.target_kind = 'step')
          OR st.process_id IN (SELECT x.target_id FROM public.hq_dev_ticket_targets x WHERE x.ticket_id = t.id AND x.target_kind = 'process')),
      'screenDetails', (SELECT coalesce(jsonb_agg(control_private.hq_dev_screen_json(s) ORDER BY s.key), '[]'::jsonb)
        FROM public.hq_dev_ticket_screens x JOIN public.hq_dev_screens s ON s.key = x.screen_key WHERE x.ticket_id = t.id),
      'mockup', (SELECT control_private.hq_dev_file_json(f) FROM public.hq_dev_files f WHERE f.id = t.mockup_file),
      'files', (SELECT coalesce(jsonb_agg(control_private.hq_dev_file_json(f) ORDER BY f.created_at), '[]'::jsonb)
        FROM public.hq_dev_files f WHERE f.owner_kind = 'ticket' AND f.owner_id = t.id::text),
      'commentList', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'at', c.at, 'author', c.author, 'via', c.via,
          'authorEmail', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id::text = c.author), 'body', c.body)
          ORDER BY c.at, c.id), '[]'::jsonb) FROM public.hq_dev_ticket_comments c WHERE c.ticket_id = t.id))
    ELSE jsonb_build_object('problemStart', left(t.problem, 240)) END;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- The dispatcher. p_actor is the operator (auth.uid() in HQ, the token's owner for the connector); p_via is 'app'
-- or 'connector'. Callers check the actor first; this function trusts them and validates every argument.

CREATE FUNCTION control_private.hq_dev_run(p_actor uuid, p_via text, p_op text, p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  a jsonb := coalesce(p_args, '{}'::jsonb);
  actor text := p_actor::text;
  v_id uuid; v_text text; v_ws text; v_kind text; v_count integer; v_list text[];
  src public.hq_dev_sources; pr public.hq_dev_processes; st public.hq_dev_steps; tk public.hq_dev_tickets;
  sc public.hq_dev_screens; fl public.hq_dev_files; e jsonb; v_result jsonb;
BEGIN
  IF p_actor IS NULL OR NOT control_private.hq_dev_allowed(p_actor) THEN
    RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501', DETAIL = 'hq.dev.use';
  END IF;
  IF p_via NOT IN ('app', 'connector') THEN RAISE EXCEPTION 'invalid_via' USING ERRCODE = '22023'; END IF;
  IF jsonb_typeof(a) <> 'object' THEN RAISE EXCEPTION 'invalid_args' USING ERRCODE = '22023'; END IF;

  CASE p_op
  -- -- Workspaces and the overview -----------------------------------------------------------------------------
  WHEN 'workspaces.list' THEN
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('key', w.key, 'nameEn', w.name_en, 'nameAr', w.name_ar,
        'processes', (SELECT count(*) FROM public.hq_dev_processes p WHERE p.workspace = w.key),
        'confirmed', (SELECT count(*) FROM public.hq_dev_processes p WHERE p.workspace = w.key AND p.confirmed),
        'status', jsonb_build_object(
          'unrated', (SELECT count(*) FROM public.hq_dev_processes p WHERE p.workspace = w.key AND p.status IS NULL),
          'not_usable', (SELECT count(*) FROM public.hq_dev_processes p WHERE p.workspace = w.key AND p.status = 'not_usable'),
          'works', (SELECT count(*) FROM public.hq_dev_processes p WHERE p.workspace = w.key AND p.status = 'works'),
          'proven', (SELECT count(*) FROM public.hq_dev_processes p WHERE p.workspace = w.key AND p.status = 'proven')),
        'sources', (SELECT count(DISTINCT l.source_id) FROM public.hq_dev_source_links l WHERE
          (l.target_kind = 'workspace' AND l.target_id = w.key)
          OR (l.target_kind = 'process' AND l.target_id IN (SELECT p.id::text FROM public.hq_dev_processes p WHERE p.workspace = w.key))
          OR (l.target_kind = 'step' AND l.target_id IN (SELECT st2.id::text FROM public.hq_dev_steps st2
            JOIN public.hq_dev_processes p ON p.id = st2.process_id WHERE p.workspace = w.key))),
        'screens', (SELECT count(*) FROM public.hq_dev_screens s WHERE s.workspace = w.key AND NOT s.retired),
        'unlinkedScreens', (SELECT count(*) FROM public.hq_dev_screens s WHERE s.workspace = w.key AND NOT s.retired
          AND s.decision IS DISTINCT FROM 'keep' AND NOT EXISTS (SELECT 1 FROM public.hq_dev_step_screens x WHERE x.screen_key = s.key)),
        'openTickets', (SELECT count(*) FROM public.hq_dev_tickets t WHERE t.workspace = w.key AND t.status NOT IN ('done', 'dropped')))
      ORDER BY w.sort, w.key), '[]'::jsonb) FROM public.hq_dev_workspaces w);

  WHEN 'operators.list' THEN
    -- Who a ticket can be assigned to: operators who may use the development space.
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.user_id, 'email', o.email) ORDER BY o.email), '[]'::jsonb)
      FROM public.fleet_operators o WHERE control_private.hq_dev_allowed(o.user_id));

  -- -- Processes and steps ---------------------------------------------------------------------------------------
  WHEN 'processes.list' THEN
    v_ws := control_private.hq_dev_text(a, 'workspace', 1, 40);
    IF NOT EXISTS (SELECT 1 FROM public.hq_dev_workspaces w WHERE w.key = v_ws) THEN RAISE EXCEPTION 'workspace_not_found' USING ERRCODE = 'P0002'; END IF;
    RETURN (SELECT coalesce(jsonb_agg(control_private.hq_dev_process_json(p) ORDER BY p.sort, p.created_at), '[]'::jsonb)
      FROM public.hq_dev_processes p WHERE p.workspace = v_ws);

  WHEN 'process.get' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', true);
    SELECT * INTO pr FROM public.hq_dev_processes WHERE id = v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'process_not_found' USING ERRCODE = 'P0002'; END IF;
    RETURN control_private.hq_dev_process_json(pr) || jsonb_build_object(
      'children', (SELECT coalesce(jsonb_agg(control_private.hq_dev_process_json(c) ORDER BY c.sort, c.created_at), '[]'::jsonb)
        FROM public.hq_dev_processes c WHERE c.parent_id = pr.id),
      'parentTitle', (SELECT p2.title FROM public.hq_dev_processes p2 WHERE p2.id = pr.parent_id),
      'stepList', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'description', s.description,
          'roles', to_jsonb(s.roles), 'rules', s.rules, 'exceptions', to_jsonb(s.exceptions), 'sort', s.sort,
          'x', s.position_x, 'y', s.position_y, 'version', s.version,
          'screens', (SELECT coalesce(jsonb_agg(control_private.hq_dev_screen_json(scr) ORDER BY scr.key), '[]'::jsonb)
            FROM public.hq_dev_step_screens x JOIN public.hq_dev_screens scr ON scr.key = x.screen_key WHERE x.step_id = s.id),
          'sources', (SELECT count(*) FROM public.hq_dev_source_links l WHERE l.target_kind = 'step' AND l.target_id = s.id::text),
          'openTickets', (SELECT count(*) FROM public.hq_dev_ticket_targets x JOIN public.hq_dev_tickets t ON t.id = x.ticket_id
            WHERE x.target_kind = 'step' AND x.target_id = s.id AND t.status NOT IN ('done', 'dropped')))
          ORDER BY s.sort, s.created_at), '[]'::jsonb) FROM public.hq_dev_steps s WHERE s.process_id = pr.id),
      'edges', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', ed.id, 'from', ed.from_step, 'to', ed.to_step, 'label', ed.label)), '[]'::jsonb)
        FROM public.hq_dev_edges ed WHERE ed.process_id = pr.id),
      'sourceList', (SELECT coalesce(jsonb_agg(control_private.hq_dev_source_json(s2, false) ORDER BY s2.title), '[]'::jsonb)
        FROM public.hq_dev_sources s2 WHERE EXISTS (SELECT 1 FROM public.hq_dev_source_links l WHERE l.source_id = s2.id
          AND ((l.target_kind = 'process' AND l.target_id = pr.id::text)
            OR (l.target_kind = 'step' AND l.target_id IN (SELECT s3.id::text FROM public.hq_dev_steps s3 WHERE s3.process_id = pr.id))))),
      'ticketList', (SELECT coalesce(jsonb_agg(control_private.hq_dev_ticket_json(t, false) ORDER BY t.rank), '[]'::jsonb)
        FROM public.hq_dev_tickets t WHERE EXISTS (SELECT 1 FROM public.hq_dev_ticket_targets x WHERE x.ticket_id = t.id
          AND ((x.target_kind = 'process' AND x.target_id = pr.id)
            OR (x.target_kind = 'step' AND x.target_id IN (SELECT s3.id FROM public.hq_dev_steps s3 WHERE s3.process_id = pr.id))))));

  WHEN 'process.save' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    IF v_id IS NOT NULL THEN
      SELECT * INTO pr FROM public.hq_dev_processes WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'process_not_found' USING ERRCODE = 'P0002'; END IF;
      PERFORM control_private.hq_dev_version_ok(a, pr.version);
    ELSE
      pr.workspace := control_private.hq_dev_text(a, 'workspace', 1, 40);
      IF NOT EXISTS (SELECT 1 FROM public.hq_dev_workspaces w WHERE w.key = pr.workspace) THEN RAISE EXCEPTION 'workspace_not_found' USING ERRCODE = 'P0002'; END IF;
      pr.title := control_private.hq_dev_text(a, 'title', 2, 200);
      pr.description := ''; pr.status_note := ''; pr.confirmed := false; pr.confirmed_note := '';
      pr.sort := coalesce((SELECT max(p.sort) + 1 FROM public.hq_dev_processes p WHERE p.workspace = pr.workspace), 0);
    END IF;
    IF a ? 'title' THEN pr.title := control_private.hq_dev_text(a, 'title', 2, 200); END IF;
    IF a ? 'description' THEN pr.description := coalesce(control_private.hq_dev_text(a, 'description', 0, 20000), ''); END IF;
    IF a ? 'parentId' THEN
      pr.parent_id := control_private.hq_dev_uuid(a, 'parentId', false);
      IF pr.parent_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM public.hq_dev_processes p WHERE p.id = pr.parent_id AND p.workspace = pr.workspace) THEN
          RAISE EXCEPTION 'invalid_parentId' USING ERRCODE = '22023';
        END IF;
        -- No loops: the new parent must not sit under this process.
        IF v_id IS NOT NULL AND EXISTS (WITH RECURSIVE up(id, parent_id) AS (
            SELECT p.id, p.parent_id FROM public.hq_dev_processes p WHERE p.id = pr.parent_id
            UNION SELECT p.id, p.parent_id FROM public.hq_dev_processes p JOIN up ON p.id = up.parent_id)
          SELECT 1 FROM up WHERE up.id = v_id) THEN
          RAISE EXCEPTION 'invalid_parentId' USING ERRCODE = '22023';
        END IF;
      END IF;
    END IF;
    IF a ? 'status' THEN
      v_text := control_private.hq_dev_text(a, 'status', 0, 20);
      IF v_text IS NOT NULL AND v_text NOT IN ('not_usable', 'works', 'proven') THEN RAISE EXCEPTION 'invalid_status' USING ERRCODE = '22023'; END IF;
      pr.status := v_text;
    END IF;
    IF a ? 'statusNote' THEN pr.status_note := coalesce(control_private.hq_dev_text(a, 'statusNote', 0, 2000), ''); END IF;
    IF a ? 'confirmed' THEN
      IF jsonb_typeof(a -> 'confirmed') <> 'boolean' THEN RAISE EXCEPTION 'invalid_confirmed' USING ERRCODE = '22023'; END IF;
      IF (a ->> 'confirmed')::boolean AND NOT coalesce(pr.confirmed, false) THEN
        pr.confirmed_by := actor; pr.confirmed_at := now();
      ELSIF NOT (a ->> 'confirmed')::boolean THEN
        pr.confirmed_by := NULL; pr.confirmed_at := NULL;
      END IF;
      pr.confirmed := (a ->> 'confirmed')::boolean;
    END IF;
    IF a ? 'confirmedNote' THEN pr.confirmed_note := coalesce(control_private.hq_dev_text(a, 'confirmedNote', 0, 2000), ''); END IF;
    IF a ? 'confirmedSource' THEN
      pr.confirmed_source := control_private.hq_dev_uuid(a, 'confirmedSource', false);
      IF pr.confirmed_source IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.hq_dev_sources s
          WHERE s.id = pr.confirmed_source AND s.kind IN ('person', 'interview')) THEN
        RAISE EXCEPTION 'invalid_confirmedSource' USING ERRCODE = '22023';
      END IF;
    END IF;
    -- Works needs steps; Proven also needs a real operator's confirmation (a process is trusted only once confirmed).
    IF pr.status IN ('works', 'proven') AND (v_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.hq_dev_steps s WHERE s.process_id = v_id)) THEN
      RAISE EXCEPTION 'status_needs_steps' USING ERRCODE = '22023';
    END IF;
    IF pr.status = 'proven' AND NOT coalesce(pr.confirmed, false) THEN
      RAISE EXCEPTION 'proven_needs_confirmation' USING ERRCODE = '22023';
    END IF;
    IF pr.confirmed AND pr.confirmed_source IS NULL AND btrim(pr.confirmed_note) = '' THEN
      -- "Confirmed by a real operator" says who: a person or interview source, or a note.
      RAISE EXCEPTION 'confirmation_needs_who' USING ERRCODE = '22023';
    END IF;
    IF NOT pr.confirmed THEN pr.confirmed_source := NULL; pr.confirmed_note := ''; END IF;
    IF a ? 'sort' THEN pr.sort := coalesce(control_private.hq_dev_number(a, 'sort'), pr.sort)::integer; END IF;
    IF a ? 'x' THEN pr.position_x := control_private.hq_dev_number(a, 'x'); END IF;
    IF a ? 'y' THEN pr.position_y := control_private.hq_dev_number(a, 'y'); END IF;
    IF v_id IS NULL THEN
      INSERT INTO public.hq_dev_processes(workspace, parent_id, title, description, status, status_note, confirmed,
        confirmed_note, confirmed_source, confirmed_by, confirmed_at, sort, position_x, position_y, created_by)
      VALUES (pr.workspace, pr.parent_id, pr.title, pr.description, pr.status, pr.status_note, pr.confirmed,
        pr.confirmed_note, pr.confirmed_source, pr.confirmed_by, pr.confirmed_at, pr.sort, pr.position_x, pr.position_y, actor)
      RETURNING * INTO pr;
    ELSE
      UPDATE public.hq_dev_processes SET parent_id = pr.parent_id, title = pr.title, description = pr.description,
        status = pr.status, status_note = pr.status_note, confirmed = pr.confirmed, confirmed_note = pr.confirmed_note,
        confirmed_source = pr.confirmed_source, confirmed_by = pr.confirmed_by, confirmed_at = pr.confirmed_at,
        sort = pr.sort, position_x = pr.position_x, position_y = pr.position_y, updated_at = now(), version = version + 1
      WHERE id = v_id RETURNING * INTO pr;
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_process_save', jsonb_build_object('process', pr.id,
      'workspace', pr.workspace, 'status', pr.status, 'confirmed', pr.confirmed, 'new', v_id IS NULL));
    RETURN control_private.hq_dev_process_json(pr);

  WHEN 'process.delete' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', true);
    DELETE FROM public.hq_dev_processes WHERE id = v_id RETURNING * INTO pr;
    IF NOT FOUND THEN RAISE EXCEPTION 'process_not_found' USING ERRCODE = 'P0002'; END IF;
    -- Links that pointed at it or its steps go with it; tickets stay, without that target.
    DELETE FROM public.hq_dev_source_links l WHERE (l.target_kind = 'process' AND NOT EXISTS (SELECT 1 FROM public.hq_dev_processes p WHERE p.id::text = l.target_id))
      OR (l.target_kind = 'step' AND NOT EXISTS (SELECT 1 FROM public.hq_dev_steps s WHERE s.id::text = l.target_id));
    DELETE FROM public.hq_dev_ticket_targets x WHERE (x.target_kind = 'process' AND NOT EXISTS (SELECT 1 FROM public.hq_dev_processes p WHERE p.id = x.target_id))
      OR (x.target_kind = 'step' AND NOT EXISTS (SELECT 1 FROM public.hq_dev_steps s WHERE s.id = x.target_id));
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_process_delete', jsonb_build_object('process', v_id, 'title', pr.title, 'workspace', pr.workspace));
    RETURN jsonb_build_object('deleted', v_id);

  WHEN 'step.save' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    IF v_id IS NOT NULL THEN
      SELECT * INTO st FROM public.hq_dev_steps WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'step_not_found' USING ERRCODE = 'P0002'; END IF;
      PERFORM control_private.hq_dev_version_ok(a, st.version);
    ELSE
      st.process_id := control_private.hq_dev_uuid(a, 'processId', true);
      IF NOT EXISTS (SELECT 1 FROM public.hq_dev_processes p WHERE p.id = st.process_id) THEN RAISE EXCEPTION 'process_not_found' USING ERRCODE = 'P0002'; END IF;
      st.title := control_private.hq_dev_text(a, 'title', 2, 200);
      st.description := ''; st.rules := ''; st.roles := '{}'; st.exceptions := '{}';
      st.sort := coalesce((SELECT max(s.sort) + 1 FROM public.hq_dev_steps s WHERE s.process_id = st.process_id), 0);
    END IF;
    IF a ? 'title' THEN st.title := control_private.hq_dev_text(a, 'title', 2, 200); END IF;
    IF a ? 'description' THEN st.description := coalesce(control_private.hq_dev_text(a, 'description', 0, 20000), ''); END IF;
    IF a ? 'rules' THEN st.rules := coalesce(control_private.hq_dev_text(a, 'rules', 0, 20000), ''); END IF;
    IF a ? 'roles' THEN st.roles := coalesce(control_private.hq_dev_list(a, 'roles', 20, 120), '{}'); END IF;
    IF a ? 'exceptions' THEN st.exceptions := coalesce(control_private.hq_dev_list(a, 'exceptions', 50, 2000), '{}'); END IF;
    IF a ? 'sort' THEN st.sort := coalesce(control_private.hq_dev_number(a, 'sort'), st.sort)::integer; END IF;
    IF a ? 'x' THEN st.position_x := control_private.hq_dev_number(a, 'x'); END IF;
    IF a ? 'y' THEN st.position_y := control_private.hq_dev_number(a, 'y'); END IF;
    IF v_id IS NULL THEN
      INSERT INTO public.hq_dev_steps(process_id, title, description, roles, rules, exceptions, sort, position_x, position_y, created_by)
      VALUES (st.process_id, st.title, st.description, st.roles, st.rules, st.exceptions, st.sort, st.position_x, st.position_y, actor)
      RETURNING * INTO st;
      -- "Add a step after X": the new step follows it on the board.
      IF control_private.hq_dev_uuid(a, 'after', false) IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM public.hq_dev_steps s WHERE s.id = (a ->> 'after')::uuid AND s.process_id = st.process_id) THEN
          RAISE EXCEPTION 'invalid_after' USING ERRCODE = '22023';
        END IF;
        -- Inserted into a straight line (X had one arrow out, to Y): X → new → Y, not a fork.
        IF (SELECT count(*) FROM public.hq_dev_edges ed WHERE ed.from_step = (a ->> 'after')::uuid) = 1 THEN
          UPDATE public.hq_dev_edges SET from_step = st.id WHERE from_step = (a ->> 'after')::uuid;
        END IF;
        INSERT INTO public.hq_dev_edges(process_id, from_step, to_step) VALUES (st.process_id, (a ->> 'after')::uuid, st.id);
      END IF;
    ELSE
      UPDATE public.hq_dev_steps SET title = st.title, description = st.description, roles = st.roles, rules = st.rules,
        exceptions = st.exceptions, sort = st.sort, position_x = st.position_x, position_y = st.position_y,
        updated_at = now(), version = version + 1
      WHERE id = v_id RETURNING * INTO st;
    END IF;
    UPDATE public.hq_dev_processes SET updated_at = now() WHERE id = st.process_id;
    -- Moving boxes on the board is not worth an audit row; every other change is.
    IF v_id IS NULL OR EXISTS (SELECT 1 FROM jsonb_object_keys(a) k WHERE k NOT IN ('id', 'x', 'y', 'version')) THEN
      PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_step_save', jsonb_build_object('step', st.id, 'process', st.process_id, 'new', v_id IS NULL));
    END IF;
    RETURN jsonb_build_object('id', st.id, 'processId', st.process_id, 'title', st.title, 'description', st.description,
      'roles', to_jsonb(st.roles), 'rules', st.rules, 'exceptions', to_jsonb(st.exceptions), 'sort', st.sort,
      'x', st.position_x, 'y', st.position_y, 'version', st.version);

  WHEN 'step.delete' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', true);
    DELETE FROM public.hq_dev_steps WHERE id = v_id RETURNING * INTO st;
    IF NOT FOUND THEN RAISE EXCEPTION 'step_not_found' USING ERRCODE = 'P0002'; END IF;
    DELETE FROM public.hq_dev_source_links WHERE target_kind = 'step' AND target_id = v_id::text;
    DELETE FROM public.hq_dev_ticket_targets WHERE target_kind = 'step' AND target_id = v_id;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_step_delete', jsonb_build_object('step', v_id, 'process', st.process_id, 'title', st.title));
    -- A process with no steps left can no longer be Works or Proven: it goes back to not rated, in the change log.
    IF NOT EXISTS (SELECT 1 FROM public.hq_dev_steps s WHERE s.process_id = st.process_id) THEN
      UPDATE public.hq_dev_processes SET status = NULL, status_note = '', updated_at = now(), version = version + 1
      WHERE id = st.process_id AND status IN ('works', 'proven') RETURNING * INTO pr;
      IF FOUND THEN
        PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_process_save', jsonb_build_object('process', pr.id,
          'workspace', pr.workspace, 'status', NULL, 'confirmed', pr.confirmed, 'new', false, 'reason', 'last_step_deleted'));
      END IF;
    END IF;
    RETURN jsonb_build_object('deleted', v_id);

  WHEN 'steps.place' THEN
    -- Box positions after a drag: [{id, x, y}], all in one process.
    IF jsonb_typeof(a -> 'items') <> 'array' OR jsonb_array_length(a -> 'items') > 500 THEN RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023'; END IF;
    v_count := 0;
    FOR e IN SELECT value FROM jsonb_array_elements(a -> 'items') LOOP
      IF jsonb_typeof(e) <> 'object' THEN RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023'; END IF;
      v_kind := coalesce(e ->> 'kind', 'step');
      IF v_kind = 'step' THEN
        UPDATE public.hq_dev_steps SET position_x = control_private.hq_dev_number(e, 'x'), position_y = control_private.hq_dev_number(e, 'y')
        WHERE id = control_private.hq_dev_uuid(e, 'id', true);
      ELSIF v_kind = 'process' THEN
        UPDATE public.hq_dev_processes SET position_x = control_private.hq_dev_number(e, 'x'), position_y = control_private.hq_dev_number(e, 'y')
        WHERE id = control_private.hq_dev_uuid(e, 'id', true);
      ELSE RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
      END IF;
      IF FOUND THEN v_count := v_count + 1; END IF;
    END LOOP;
    RETURN jsonb_build_object('placed', v_count);

  WHEN 'edge.save' THEN
    st.id := control_private.hq_dev_uuid(a, 'from', true);
    v_id := control_private.hq_dev_uuid(a, 'to', true);
    SELECT s.process_id INTO pr.id FROM public.hq_dev_steps s WHERE s.id = st.id;
    IF pr.id IS NULL OR NOT EXISTS (SELECT 1 FROM public.hq_dev_steps s WHERE s.id = v_id AND s.process_id = pr.id) THEN
      RAISE EXCEPTION 'step_not_found' USING ERRCODE = 'P0002';
    END IF;
    IF st.id = v_id THEN RAISE EXCEPTION 'invalid_to' USING ERRCODE = '22023'; END IF;
    INSERT INTO public.hq_dev_edges(process_id, from_step, to_step, label)
    VALUES (pr.id, st.id, v_id, coalesce(control_private.hq_dev_text(a, 'label', 0, 200), ''))
    ON CONFLICT (from_step, to_step) DO UPDATE SET label = EXCLUDED.label
    RETURNING jsonb_build_object('id', id, 'from', from_step, 'to', to_step, 'label', label) INTO v_result;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_edge_save', jsonb_build_object('process', pr.id, 'from', st.id, 'to', v_id));
    RETURN v_result;

  WHEN 'edge.delete' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    IF v_id IS NOT NULL THEN
      DELETE FROM public.hq_dev_edges WHERE id = v_id;
    ELSE
      DELETE FROM public.hq_dev_edges WHERE from_step = control_private.hq_dev_uuid(a, 'from', true)
        AND to_step = control_private.hq_dev_uuid(a, 'to', true);
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'edge_not_found' USING ERRCODE = 'P0002'; END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_edge_delete', jsonb_build_object('edge', v_id, 'from', a ->> 'from', 'to', a ->> 'to'));
    RETURN jsonb_build_object('deleted', true);

  WHEN 'step.screens' THEN
    -- Link or unlink screens: {stepId, add: [keys], remove: [keys]}.
    v_id := control_private.hq_dev_uuid(a, 'stepId', true);
    IF NOT EXISTS (SELECT 1 FROM public.hq_dev_steps s WHERE s.id = v_id) THEN RAISE EXCEPTION 'step_not_found' USING ERRCODE = 'P0002'; END IF;
    v_list := coalesce(control_private.hq_dev_list(a, 'add', 100, 200), '{}');
    IF EXISTS (SELECT 1 FROM unnest(v_list) k WHERE NOT EXISTS (SELECT 1 FROM public.hq_dev_screens s WHERE s.key = k)) THEN
      RAISE EXCEPTION 'screen_not_found' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO public.hq_dev_step_screens(step_id, screen_key) SELECT v_id, k FROM unnest(v_list) k ON CONFLICT DO NOTHING;
    DELETE FROM public.hq_dev_step_screens WHERE step_id = v_id AND screen_key = ANY (coalesce(control_private.hq_dev_list(a, 'remove', 100, 200), '{}'));
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_step_screens', jsonb_build_object('step', v_id, 'add', a -> 'add', 'remove', a -> 'remove'));
    RETURN (SELECT coalesce(jsonb_agg(control_private.hq_dev_screen_json(scr) ORDER BY scr.key), '[]'::jsonb)
      FROM public.hq_dev_step_screens x JOIN public.hq_dev_screens scr ON scr.key = x.screen_key WHERE x.step_id = v_id);

  -- -- Sources ---------------------------------------------------------------------------------------------------
  WHEN 'sources.list' THEN
    v_kind := control_private.hq_dev_text(a, 'kind', 0, 20);
    v_ws := control_private.hq_dev_text(a, 'workspace', 0, 40);
    v_text := replace(replace(replace(control_private.hq_dev_text(a, 'search', 0, 200), '\', '\\'), '%', '\%'), '_', '\_');
    RETURN (SELECT coalesce(jsonb_agg(control_private.hq_dev_source_json(s, false) ORDER BY s.updated_at DESC), '[]'::jsonb)
      FROM public.hq_dev_sources s
      WHERE (v_kind IS NULL OR s.kind = v_kind)
        AND (v_text IS NULL OR s.title ILIKE '%' || v_text || '%' OR s.summary ILIKE '%' || v_text || '%' OR coalesce(s.url, '') ILIKE '%' || v_text || '%')
        AND (v_ws IS NULL OR EXISTS (SELECT 1 FROM public.hq_dev_source_links l WHERE l.source_id = s.id AND (
          (l.target_kind = 'workspace' AND l.target_id = v_ws)
          OR (l.target_kind = 'process' AND l.target_id IN (SELECT p.id::text FROM public.hq_dev_processes p WHERE p.workspace = v_ws))
          OR (l.target_kind = 'step' AND l.target_id IN (SELECT s2.id::text FROM public.hq_dev_steps s2
            JOIN public.hq_dev_processes p ON p.id = s2.process_id WHERE p.workspace = v_ws))))));

  WHEN 'source.get' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', true);
    SELECT * INTO src FROM public.hq_dev_sources WHERE id = v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'source_not_found' USING ERRCODE = 'P0002'; END IF;
    RETURN control_private.hq_dev_source_json(src, true);

  WHEN 'source.save' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    IF v_id IS NOT NULL THEN
      SELECT * INTO src FROM public.hq_dev_sources WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'source_not_found' USING ERRCODE = 'P0002'; END IF;
      PERFORM control_private.hq_dev_version_ok(a, src.version);
      IF a ? 'kind' AND a ->> 'kind' IS DISTINCT FROM src.kind THEN RAISE EXCEPTION 'invalid_kind' USING ERRCODE = '22023'; END IF;
    ELSE
      src.kind := control_private.hq_dev_text(a, 'kind', 1, 20);
      IF src.kind NOT IN ('competitor', 'person', 'interview', 'report', 'file', 'link') THEN RAISE EXCEPTION 'invalid_kind' USING ERRCODE = '22023'; END IF;
      src.title := control_private.hq_dev_text(a, 'title', 2, 200);
      src.summary := ''; src.details := '{}'; src.consent_note := ''; src.transcript := ''; src.transcript_status := 'none';
    END IF;
    IF a ? 'title' THEN src.title := control_private.hq_dev_text(a, 'title', 2, 200); END IF;
    IF a ? 'summary' THEN src.summary := coalesce(control_private.hq_dev_text(a, 'summary', 0, 50000), ''); END IF;
    IF a ? 'url' THEN
      src.url := control_private.hq_dev_text(a, 'url', 0, 2000);
      IF src.url = '' THEN src.url := NULL; END IF;
      IF src.url IS NOT NULL AND src.url !~ '^https?://[^\s]+$' THEN RAISE EXCEPTION 'invalid_url' USING ERRCODE = '22023'; END IF;
    END IF;
    IF src.kind = 'link' AND src.url IS NULL THEN RAISE EXCEPTION 'invalid_url' USING ERRCODE = '22023'; END IF;
    IF a ? 'details' THEN
      e := a -> 'details';
      IF jsonb_typeof(e) <> 'object' OR length(e::text) > 20000 THEN RAISE EXCEPTION 'invalid_details' USING ERRCODE = '22023'; END IF;
      -- Only the fields each kind has; every value a string, or for a competitor's sites [{url, label}].
      IF EXISTS (SELECT 1 FROM jsonb_object_keys(e) k WHERE k NOT IN (CASE src.kind
          WHEN 'competitor' THEN 'sites' WHEN 'person' THEN 'role' WHEN 'interview' THEN 'held_on' WHEN 'report' THEN 'author' ELSE '-' END,
          CASE src.kind WHEN 'person' THEN 'organisation' WHEN 'interview' THEN 'participants' WHEN 'competitor' THEN 'country' ELSE '-' END,
          CASE src.kind WHEN 'person' THEN 'contact' WHEN 'interview' THEN 'person_source' ELSE '-' END,
          CASE src.kind WHEN 'person' THEN 'person_kind' WHEN 'interview' THEN 'medium' ELSE '-' END)) THEN
        RAISE EXCEPTION 'invalid_details' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_each(e) d WHERE d.key <> 'sites' AND (jsonb_typeof(d.value) <> 'string' OR char_length(d.value #>> '{}') > 1000)) THEN
        RAISE EXCEPTION 'invalid_details' USING ERRCODE = '22023';
      END IF;
      IF e ? 'sites' AND (jsonb_typeof(e -> 'sites') <> 'array' OR jsonb_array_length(e -> 'sites') > 30 OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(e -> 'sites') x WHERE jsonb_typeof(x) <> 'object' OR jsonb_typeof(x -> 'url') <> 'string'
            OR x ->> 'url' !~ '^https?://[^\s]+$' OR char_length(x ->> 'url') > 2000
            OR (x ? 'label' AND (jsonb_typeof(x -> 'label') <> 'string' OR char_length(x ->> 'label') > 200))
            OR EXISTS (SELECT 1 FROM jsonb_object_keys(x) k WHERE k NOT IN ('url', 'label')))) THEN
        RAISE EXCEPTION 'invalid_details' USING ERRCODE = '22023';
      END IF;
      IF e ? 'held_on' AND (e ->> 'held_on') !~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'invalid_details' USING ERRCODE = '22023'; END IF;
      IF e ? 'person_kind' AND (e ->> 'person_kind') NOT IN ('operator', 'expert', 'other') THEN RAISE EXCEPTION 'invalid_details' USING ERRCODE = '22023'; END IF;
      IF e ? 'medium' AND (e ->> 'medium') NOT IN ('in_person', 'call', 'video', 'other') THEN RAISE EXCEPTION 'invalid_details' USING ERRCODE = '22023'; END IF;
      IF e ? 'person_source' AND NOT EXISTS (SELECT 1 FROM public.hq_dev_sources s WHERE s.id::text = e ->> 'person_source' AND s.kind = 'person') THEN
        RAISE EXCEPTION 'invalid_details' USING ERRCODE = '22023';
      END IF;
      src.details := e;
    END IF;
    IF a ? 'consent' THEN
      e := a -> 'consent';
      IF src.kind NOT IN ('person', 'interview') OR jsonb_typeof(e) <> 'object' THEN RAISE EXCEPTION 'invalid_consent' USING ERRCODE = '22023'; END IF;
      src.consent_status := control_private.hq_dev_text(e, 'status', 0, 20);
      src.consent_how := control_private.hq_dev_text(e, 'how', 0, 20);
      IF src.consent_status IS NOT NULL AND src.consent_status NOT IN ('given', 'refused', 'not_asked') THEN RAISE EXCEPTION 'invalid_consent' USING ERRCODE = '22023'; END IF;
      IF src.consent_how IS NOT NULL AND src.consent_how NOT IN ('verbal', 'written', 'recorded') THEN RAISE EXCEPTION 'invalid_consent' USING ERRCODE = '22023'; END IF;
      v_text := control_private.hq_dev_text(e, 'on', 0, 10);
      IF v_text IS NOT NULL AND v_text !~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'invalid_consent' USING ERRCODE = '22023'; END IF;
      src.consent_on := v_text::date;
      src.consent_note := coalesce(control_private.hq_dev_text(e, 'note', 0, 2000), '');
      -- Agreement is recorded with how it was given.
      IF src.consent_status = 'given' AND src.consent_how IS NULL THEN RAISE EXCEPTION 'consent_needs_how' USING ERRCODE = '22023'; END IF;
      IF src.consent_status IS DISTINCT FROM 'given' THEN src.consent_how := NULL; END IF;
    END IF;
    -- A recording already kept needs agreement that stays given.
    IF v_id IS NOT NULL AND src.consent_status IS DISTINCT FROM 'given' AND EXISTS (SELECT 1 FROM public.hq_dev_files f
        WHERE f.owner_kind = 'source' AND f.owner_id = v_id::text AND f.role = 'recording') THEN
      RAISE EXCEPTION 'consent_recording_kept' USING ERRCODE = '22023';
    END IF;
    IF v_id IS NULL THEN
      INSERT INTO public.hq_dev_sources(kind, title, summary, url, details, consent_status, consent_how, consent_on, consent_note, created_by)
      VALUES (src.kind, src.title, src.summary, src.url, src.details, src.consent_status, src.consent_how, src.consent_on, src.consent_note, actor)
      RETURNING * INTO src;
      -- Link on creation when asked: {links: [{kind, id}]}.
      IF jsonb_typeof(a -> 'links') = 'array' THEN
        FOR e IN SELECT value FROM jsonb_array_elements(a -> 'links') LOOP
          PERFORM control_private.hq_dev_run(p_actor, p_via, 'source.link', jsonb_build_object('sourceId', src.id, 'kind', e -> 'kind', 'id', e -> 'id', 'note', e -> 'note'));
        END LOOP;
      END IF;
    ELSE
      UPDATE public.hq_dev_sources SET title = src.title, summary = src.summary, url = src.url, details = src.details,
        consent_status = src.consent_status, consent_how = src.consent_how, consent_on = src.consent_on,
        consent_note = src.consent_note, updated_at = now(), version = version + 1
      WHERE id = v_id RETURNING * INTO src;
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_source_save', jsonb_build_object('source', src.id, 'kind', src.kind,
      'consent', src.consent_status, 'new', v_id IS NULL));
    RETURN control_private.hq_dev_source_json(src, true);

  WHEN 'source.delete' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', true);
    SELECT * INTO src FROM public.hq_dev_sources WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'source_not_found' USING ERRCODE = 'P0002'; END IF;
    -- The caller removes the stored objects; the paths come back for that.
    v_result := (SELECT coalesce(jsonb_agg(f.path), '[]'::jsonb) FROM public.hq_dev_files f WHERE f.owner_kind = 'source' AND f.owner_id = v_id::text);
    -- A process it confirmed stays confirmed and keeps who confirmed it, in words; interviews stop pointing at it.
    UPDATE public.hq_dev_processes SET confirmed_note = CASE WHEN btrim(confirmed_note) = '' THEN left(src.title, 2000) ELSE confirmed_note END,
      confirmed_source = NULL WHERE confirmed_source = v_id;
    UPDATE public.hq_dev_sources SET details = details - 'person_source' WHERE details ->> 'person_source' = v_id::text;
    DELETE FROM public.hq_dev_files WHERE owner_kind = 'source' AND owner_id = v_id::text;
    DELETE FROM public.hq_dev_sources WHERE id = v_id;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_source_delete', jsonb_build_object('source', v_id, 'kind', src.kind, 'title', src.title));
    RETURN jsonb_build_object('deleted', v_id, 'paths', v_result);

  WHEN 'source.link', 'source.unlink' THEN
    v_id := control_private.hq_dev_uuid(a, 'sourceId', true);
    v_kind := control_private.hq_dev_text(a, 'kind', 1, 20);
    v_text := control_private.hq_dev_text(a, 'id', 1, 80);
    IF NOT EXISTS (SELECT 1 FROM public.hq_dev_sources s WHERE s.id = v_id) THEN RAISE EXCEPTION 'source_not_found' USING ERRCODE = 'P0002'; END IF;
    IF v_kind NOT IN ('workspace', 'process', 'step') THEN RAISE EXCEPTION 'invalid_kind' USING ERRCODE = '22023'; END IF;
    IF p_op = 'source.link' THEN
      IF NOT (CASE v_kind
          WHEN 'workspace' THEN EXISTS (SELECT 1 FROM public.hq_dev_workspaces w WHERE w.key = v_text)
          WHEN 'process' THEN EXISTS (SELECT 1 FROM public.hq_dev_processes p WHERE p.id::text = lower(v_text))
          ELSE EXISTS (SELECT 1 FROM public.hq_dev_steps s WHERE s.id::text = lower(v_text)) END) THEN
        RAISE EXCEPTION 'target_not_found' USING ERRCODE = 'P0002';
      END IF;
      IF v_kind <> 'workspace' THEN v_text := lower(v_text); END IF;
      INSERT INTO public.hq_dev_source_links(source_id, target_kind, target_id, note)
      VALUES (v_id, v_kind, v_text, coalesce(control_private.hq_dev_text(a, 'note', 0, 2000), ''))
      ON CONFLICT (source_id, target_kind, target_id) DO UPDATE SET note = EXCLUDED.note;
    ELSE
      DELETE FROM public.hq_dev_source_links WHERE source_id = v_id AND target_kind = v_kind
        AND target_id = CASE WHEN v_kind = 'workspace' THEN v_text ELSE lower(v_text) END;
      IF NOT FOUND THEN RAISE EXCEPTION 'link_not_found' USING ERRCODE = 'P0002'; END IF;
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_' || replace(p_op, '.', '_'), jsonb_build_object('source', v_id, 'kind', v_kind, 'id', v_text));
    RETURN jsonb_build_object('ok', true);

  WHEN 'transcript.save' THEN
    -- A transcript typed or pasted by a person, or written by Claude through the connector.
    v_id := control_private.hq_dev_uuid(a, 'sourceId', true);
    UPDATE public.hq_dev_sources SET transcript = coalesce(control_private.hq_dev_text(a, 'text', 0, 500000), ''),
      transcript_status = CASE WHEN coalesce(control_private.hq_dev_text(a, 'text', 0, 500000), '') = '' THEN 'none' ELSE 'done' END,
      transcript_error = NULL, transcript_job = NULL, transcript_at = now(), updated_at = now(), version = version + 1
    WHERE id = v_id AND kind = 'interview' RETURNING * INTO src;
    IF NOT FOUND THEN RAISE EXCEPTION 'source_not_found' USING ERRCODE = 'P0002'; END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_transcript_save', jsonb_build_object('source', v_id, 'chars', char_length(src.transcript)));
    RETURN control_private.hq_dev_source_json(src, true);

  WHEN 'transcript.begin' THEN
    -- The Edge Function asks before it sends a recording to the transcriber; it gets the stored path back.
    v_id := control_private.hq_dev_uuid(a, 'sourceId', true);
    SELECT * INTO src FROM public.hq_dev_sources WHERE id = v_id AND kind = 'interview' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'source_not_found' USING ERRCODE = 'P0002'; END IF;
    IF src.consent_status IS DISTINCT FROM 'given' THEN RAISE EXCEPTION 'recording_needs_consent' USING ERRCODE = '22023'; END IF;
    IF src.transcript_status = 'pending' AND src.transcript_at > now() - interval '30 minutes' THEN RAISE EXCEPTION 'transcript_pending' USING ERRCODE = '55000'; END IF;
    SELECT * INTO fl FROM public.hq_dev_files f WHERE f.id = control_private.hq_dev_uuid(a, 'fileId', true)
      AND f.owner_kind = 'source' AND f.owner_id = v_id::text AND f.role = 'recording'
      AND (f.mime LIKE 'audio/%' OR f.mime LIKE 'video/%');
    IF NOT FOUND THEN RAISE EXCEPTION 'file_not_found' USING ERRCODE = 'P0002'; END IF;
    UPDATE public.hq_dev_sources SET transcript_status = 'pending', transcript_file = fl.id, transcript_job = NULL,
      transcript_error = NULL, transcript_at = now() WHERE id = v_id;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_transcript_begin', jsonb_build_object('source', v_id, 'file', fl.id));
    RETURN jsonb_build_object('path', fl.path, 'mime', fl.mime, 'size', fl.size);

  -- -- Screens ---------------------------------------------------------------------------------------------------
  WHEN 'screens.list' THEN
    v_ws := control_private.hq_dev_text(a, 'workspace', 0, 40);
    RETURN (SELECT coalesce(jsonb_agg(control_private.hq_dev_screen_json(s) || jsonb_build_object(
        'stepList', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', st2.id, 'title', st2.title, 'processId', p.id, 'processTitle', p.title)
          ORDER BY p.title, st2.title), '[]'::jsonb) FROM public.hq_dev_step_screens x JOIN public.hq_dev_steps st2 ON st2.id = x.step_id
          JOIN public.hq_dev_processes p ON p.id = st2.process_id WHERE x.screen_key = s.key))
        ORDER BY s.workspace, s.page_key, s.kind <> 'page', s.key), '[]'::jsonb)
      FROM public.hq_dev_screens s
      WHERE (v_ws IS NULL OR s.workspace = v_ws)
        AND (coalesce((a ->> 'unlinkedOnly')::boolean, false) = false
          OR (NOT s.retired AND s.decision IS DISTINCT FROM 'keep' AND NOT EXISTS (SELECT 1 FROM public.hq_dev_step_screens x WHERE x.screen_key = s.key)))
        AND (coalesce((a ->> 'includeRetired')::boolean, false) OR NOT s.retired));

  WHEN 'screen.view_save' THEN
    -- A pop-up, drawer or dialog inside a page or tab: {pageKey, name (slug), labelEn, labelAr, viewKind}.
    v_text := control_private.hq_dev_text(a, 'pageKey', 1, 80);
    SELECT * INTO sc FROM public.hq_dev_screens s WHERE s.key = v_text AND s.kind IN ('page', 'tab');
    IF NOT FOUND THEN RAISE EXCEPTION 'screen_not_found' USING ERRCODE = 'P0002'; END IF;
    v_kind := lower(control_private.hq_dev_text(a, 'name', 1, 80));
    IF v_kind !~ '^[a-z0-9][a-z0-9-]{0,79}$' THEN RAISE EXCEPTION 'invalid_name' USING ERRCODE = '22023'; END IF;
    v_text := control_private.hq_dev_text(a, 'viewKind', 0, 20);
    IF coalesce(v_text, 'popup') NOT IN ('popup', 'drawer', 'dialog', 'other') THEN RAISE EXCEPTION 'invalid_viewKind' USING ERRCODE = '22023'; END IF;
    INSERT INTO public.hq_dev_screens(key, page_key, kind, workspace, route, label_en, label_ar, view_kind)
    VALUES (sc.key || '/' || v_kind, sc.key, 'view', sc.workspace, sc.route, control_private.hq_dev_text(a, 'labelEn', 1, 200),
      control_private.hq_dev_text(a, 'labelAr', 1, 200), coalesce(v_text, 'popup'))
    ON CONFLICT (key) DO UPDATE SET label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar, view_kind = EXCLUDED.view_kind, updated_at = now()
    RETURNING * INTO sc;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_view_save', jsonb_build_object('screen', sc.key));
    RETURN control_private.hq_dev_screen_json(sc);

  WHEN 'screen.view_delete' THEN
    v_text := control_private.hq_dev_text(a, 'key', 1, 200);
    DELETE FROM public.hq_dev_screens WHERE key = v_text AND kind = 'view' RETURNING * INTO sc;
    IF NOT FOUND THEN RAISE EXCEPTION 'screen_not_found' USING ERRCODE = 'P0002'; END IF;
    v_result := (SELECT coalesce(jsonb_agg(f.path), '[]'::jsonb) FROM public.hq_dev_files f WHERE f.owner_kind = 'screen' AND f.owner_id = v_text);
    DELETE FROM public.hq_dev_files WHERE owner_kind = 'screen' AND owner_id = v_text;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_view_delete', jsonb_build_object('screen', v_text));
    RETURN jsonb_build_object('deleted', v_text, 'paths', v_result);

  WHEN 'screen.route' THEN
    -- The address the capture script opens, for a page or tab the catalogue has no address for.
    v_text := control_private.hq_dev_text(a, 'key', 1, 200);
    IF coalesce(control_private.hq_dev_text(a, 'route', 0, 300), '') !~ '^(/[^\s]*)?$' THEN RAISE EXCEPTION 'invalid_route' USING ERRCODE = '22023'; END IF;
    UPDATE public.hq_dev_screens SET route = nullif(control_private.hq_dev_text(a, 'route', 0, 300), ''), updated_at = now()
    WHERE key = v_text RETURNING * INTO sc;
    IF NOT FOUND THEN RAISE EXCEPTION 'screen_not_found' USING ERRCODE = 'P0002'; END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_screen_route', jsonb_build_object('screen', v_text, 'route', sc.route));
    RETURN control_private.hq_dev_screen_json(sc);

  WHEN 'screen.decide' THEN
    -- Keep (with why) or remove a screen; null clears the decision.
    v_text := control_private.hq_dev_text(a, 'key', 1, 200);
    v_kind := control_private.hq_dev_text(a, 'decision', 0, 10);
    IF v_kind IS NOT NULL AND v_kind NOT IN ('keep', 'remove') THEN RAISE EXCEPTION 'invalid_decision' USING ERRCODE = '22023'; END IF;
    UPDATE public.hq_dev_screens SET decision = v_kind, decision_note = coalesce(control_private.hq_dev_text(a, 'note', 0, 2000), ''), updated_at = now()
    WHERE key = v_text RETURNING * INTO sc;
    IF NOT FOUND THEN RAISE EXCEPTION 'screen_not_found' USING ERRCODE = 'P0002'; END IF;
    IF sc.decision = 'keep' AND btrim(sc.decision_note) = '' THEN RAISE EXCEPTION 'keep_needs_reason' USING ERRCODE = '22023'; END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_screen_decide', jsonb_build_object('screen', sc.key, 'decision', sc.decision));
    RETURN control_private.hq_dev_screen_json(sc);

  WHEN 'workspace.week' THEN
    -- What moved in a workspace in the last 7 days (or since a given day), for the Thursday demo.
    v_ws := control_private.hq_dev_text(a, 'workspace', 1, 40);
    IF NOT EXISTS (SELECT 1 FROM public.hq_dev_workspaces w WHERE w.key = v_ws) THEN RAISE EXCEPTION 'workspace_not_found' USING ERRCODE = 'P0002'; END IF;
    RETURN jsonb_build_object(
      'since', now() - interval '7 days',
      'ticketsDone', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'number', t.number, 'title', t.title, 'status', t.status,
          'closedAt', t.closed_at, 'checkText', t.check_text) ORDER BY t.closed_at DESC), '[]'::jsonb)
        FROM public.hq_dev_tickets t WHERE t.workspace = v_ws AND t.status = 'done' AND t.closed_at > now() - interval '7 days'),
      'ticketCounts', jsonb_build_object(
        'open', (SELECT count(*) FROM public.hq_dev_tickets t WHERE t.workspace = v_ws AND t.status = 'open'),
        'building', (SELECT count(*) FROM public.hq_dev_tickets t WHERE t.workspace = v_ws AND t.status = 'building'),
        'checking', (SELECT count(*) FROM public.hq_dev_tickets t WHERE t.workspace = v_ws AND t.status = 'checking')),
      'processChanges', (SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'at' DESC), '[]'::jsonb) FROM (
        SELECT DISTINCT ON (au.detail ->> 'process') jsonb_build_object('id', au.detail ->> 'process', 'at', au.at,
          'title', p.title, 'status', p.status, 'confirmed', p.confirmed, 'new', coalesce((au.detail ->> 'new')::boolean, false)) AS x
        FROM public.fleet_audit au JOIN public.hq_dev_processes p ON p.id::text = au.detail ->> 'process'
        WHERE au.action = 'hq_dev_process_save' AND au.at > now() - interval '7 days' AND p.workspace = v_ws
        ORDER BY au.detail ->> 'process', au.at DESC) changes),
      'newSources', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s2.id, 'title', s2.title, 'kind', s2.kind, 'createdAt', s2.created_at)
          ORDER BY s2.created_at DESC), '[]'::jsonb)
        FROM public.hq_dev_sources s2 WHERE s2.created_at > now() - interval '7 days' AND EXISTS (SELECT 1 FROM public.hq_dev_source_links l
          WHERE l.source_id = s2.id AND ((l.target_kind = 'workspace' AND l.target_id = v_ws)
            OR (l.target_kind = 'process' AND l.target_id IN (SELECT p2.id::text FROM public.hq_dev_processes p2 WHERE p2.workspace = v_ws))
            OR (l.target_kind = 'step' AND l.target_id IN (SELECT s3.id::text FROM public.hq_dev_steps s3 JOIN public.hq_dev_processes p3 ON p3.id = s3.process_id WHERE p3.workspace = v_ws))))));

  WHEN 'screens.sync' THEN
    -- The capture script's catalogue: every page and tab of pages.ts, [{key, kind, workspace, route, labelEn, labelAr}].
    -- Absent ones are marked retired, never deleted, so their links and pictures stay.
    IF jsonb_typeof(a -> 'items') <> 'array' OR jsonb_array_length(a -> 'items') NOT BETWEEN 1 AND 2000 THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END IF;
    v_count := 0;
    FOR e IN SELECT value FROM jsonb_array_elements(a -> 'items') LOOP
      v_text := control_private.hq_dev_text(e, 'key', 1, 80);
      v_kind := control_private.hq_dev_text(e, 'kind', 1, 10);
      v_ws := coalesce(control_private.hq_dev_text(e, 'workspace', 0, 40), 'general');
      IF v_kind NOT IN ('page', 'tab') OR v_text !~ '^[a-z][a-z0-9_]{0,79}$' THEN RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.hq_dev_workspaces w WHERE w.key = v_ws) THEN v_ws := 'general'; END IF;
      INSERT INTO public.hq_dev_screens(key, page_key, kind, workspace, route, label_en, label_ar, from_catalogue, retired, synced_at)
      VALUES (v_text, v_text, v_kind, v_ws, nullif(control_private.hq_dev_text(e, 'route', 0, 300), ''),
        coalesce(control_private.hq_dev_text(e, 'labelEn', 0, 200), v_text), coalesce(control_private.hq_dev_text(e, 'labelAr', 0, 200), v_text),
        true, false, now())
      ON CONFLICT (key) DO UPDATE SET kind = EXCLUDED.kind, workspace = EXCLUDED.workspace,
        -- An address set by hand in HQ wins over an empty one from the catalogue.
        route = coalesce(EXCLUDED.route, public.hq_dev_screens.route),
        label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar, from_catalogue = true, retired = false, synced_at = now(), updated_at = now();
      v_count := v_count + 1;
    END LOOP;
    UPDATE public.hq_dev_screens s SET retired = true, updated_at = now()
    WHERE s.from_catalogue AND NOT s.retired AND s.kind IN ('page', 'tab')
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(a -> 'items') x WHERE x ->> 'key' = s.key);
    GET DIAGNOSTICS v_kind = ROW_COUNT;
    -- Views follow their page.
    UPDATE public.hq_dev_screens v SET retired = p.retired, workspace = p.workspace
    FROM public.hq_dev_screens p WHERE v.kind = 'view' AND p.key = v.page_key AND (v.retired <> p.retired OR v.workspace <> p.workspace);
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_screens_sync', jsonb_build_object('items', v_count, 'retired', v_kind::integer,
      'release', control_private.hq_dev_text(a, 'release', 0, 100)));
    RETURN jsonb_build_object('synced', v_count, 'retired', v_kind::integer);

  WHEN 'screen.picture' THEN
    -- The current picture of a screen: a stored file of role 'picture' owned by that screen.
    v_text := control_private.hq_dev_text(a, 'key', 1, 200);
    SELECT * INTO fl FROM public.hq_dev_files f WHERE f.id = control_private.hq_dev_uuid(a, 'fileId', true)
      AND f.owner_kind = 'screen' AND f.owner_id = v_text AND f.role = 'picture';
    IF NOT FOUND THEN RAISE EXCEPTION 'file_not_found' USING ERRCODE = 'P0002'; END IF;
    v_kind := CASE WHEN fl.path LIKE 'capture/%' THEN 'capture' ELSE 'upload' END;
    UPDATE public.hq_dev_screens SET picture_file = fl.id, picture_at = now(), picture_origin = v_kind,
      picture_release = control_private.hq_dev_text(a, 'release', 0, 100), updated_at = now()
    WHERE key = v_text RETURNING * INTO sc;
    IF NOT FOUND THEN RAISE EXCEPTION 'screen_not_found' USING ERRCODE = 'P0002'; END IF;
    -- Older pictures of this screen are no longer shown; their paths come back so the caller removes them.
    v_result := (SELECT coalesce(jsonb_agg(f.path), '[]'::jsonb) FROM public.hq_dev_files f
      WHERE f.owner_kind = 'screen' AND f.owner_id = v_text AND f.role = 'picture' AND f.id <> fl.id);
    DELETE FROM public.hq_dev_files f WHERE f.owner_kind = 'screen' AND f.owner_id = v_text AND f.role = 'picture' AND f.id <> fl.id;
    IF v_kind = 'upload' THEN
      PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_screen_picture', jsonb_build_object('screen', v_text, 'file', fl.id));
    END IF;
    RETURN control_private.hq_dev_screen_json(sc) || jsonb_build_object('replaced', v_result);

  -- -- Tickets ---------------------------------------------------------------------------------------------------
  WHEN 'tickets.list' THEN
    v_ws := control_private.hq_dev_text(a, 'workspace', 0, 40);
    v_text := control_private.hq_dev_text(a, 'status', 0, 20);
    -- assignee 'me': the caller's own; whose 'to_check': being checked, opened by the caller (they check and close it).
    v_id := CASE WHEN a ->> 'assignee' = 'me' THEN p_actor ELSE control_private.hq_dev_uuid(a, 'assignee', false) END;
    v_kind := control_private.hq_dev_text(a, 'whose', 0, 20);
    RETURN (SELECT coalesce(jsonb_agg(control_private.hq_dev_ticket_json(t, false) ORDER BY t.workspace, t.rank), '[]'::jsonb)
      FROM public.hq_dev_tickets t
      WHERE (v_ws IS NULL OR t.workspace = v_ws) AND (v_id IS NULL OR t.assignee = v_id)
        AND (v_kind IS DISTINCT FROM 'to_check' OR (t.status = 'checking' AND t.created_by = actor))
        AND CASE coalesce(v_text, 'active') WHEN 'active' THEN t.status NOT IN ('done', 'dropped') WHEN 'all' THEN true ELSE t.status = v_text END);

  WHEN 'ticket.get' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    IF v_id IS NULL AND jsonb_typeof(a -> 'number') = 'number' THEN
      SELECT * INTO tk FROM public.hq_dev_tickets WHERE number = (a ->> 'number')::bigint;
    ELSE
      SELECT * INTO tk FROM public.hq_dev_tickets WHERE id = control_private.hq_dev_uuid(a, 'id', true);
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'ticket_not_found' USING ERRCODE = 'P0002'; END IF;
    RETURN control_private.hq_dev_ticket_json(tk, true);

  WHEN 'ticket.save' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', false);
    IF v_id IS NOT NULL THEN
      SELECT * INTO tk FROM public.hq_dev_tickets WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'ticket_not_found' USING ERRCODE = 'P0002'; END IF;
      PERFORM control_private.hq_dev_version_ok(a, tk.version);
    ELSE
      tk.workspace := control_private.hq_dev_text(a, 'workspace', 1, 40);
      IF NOT EXISTS (SELECT 1 FROM public.hq_dev_workspaces w WHERE w.key = tk.workspace) THEN RAISE EXCEPTION 'workspace_not_found' USING ERRCODE = 'P0002'; END IF;
      tk.title := control_private.hq_dev_text(a, 'title', 3, 200);
      tk.problem := control_private.hq_dev_text(a, 'problem', 1, 20000);
      tk.check_text := ''; tk.status := 'open';
      -- A new ticket goes to the bottom of its workspace's order.
      tk.rank := coalesce((SELECT max(t.rank) FROM public.hq_dev_tickets t WHERE t.workspace = tk.workspace), 0) + 1;
    END IF;
    IF a ? 'title' THEN tk.title := control_private.hq_dev_text(a, 'title', 3, 200); END IF;
    IF a ? 'problem' THEN tk.problem := control_private.hq_dev_text(a, 'problem', 1, 20000); END IF;
    IF a ? 'checkText' THEN tk.check_text := coalesce(control_private.hq_dev_text(a, 'checkText', 0, 20000), ''); END IF;
    IF a ? 'status' THEN
      v_text := control_private.hq_dev_text(a, 'status', 1, 20);
      IF v_text NOT IN ('open', 'building', 'checking', 'done', 'dropped') THEN RAISE EXCEPTION 'invalid_status' USING ERRCODE = '22023'; END IF;
      tk.closed_at := CASE WHEN v_text IN ('done', 'dropped') THEN coalesce(tk.closed_at, now()) END;
      tk.status := v_text;
    END IF;
    IF a ? 'assignee' THEN
      tk.assignee := control_private.hq_dev_uuid(a, 'assignee', false);
      IF tk.assignee IS NOT NULL AND NOT control_private.hq_dev_allowed(tk.assignee) THEN RAISE EXCEPTION 'invalid_assignee' USING ERRCODE = '22023'; END IF;
    END IF;
    IF a ? 'mockupFile' THEN
      tk.mockup_file := control_private.hq_dev_uuid(a, 'mockupFile', false);
      IF tk.mockup_file IS NOT NULL AND (v_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.hq_dev_files f WHERE f.id = tk.mockup_file
          AND f.owner_kind = 'ticket' AND f.owner_id = v_id::text AND f.role = 'mockup')) THEN
        RAISE EXCEPTION 'file_not_found' USING ERRCODE = 'P0002';
      END IF;
    END IF;
    IF v_id IS NULL THEN
      INSERT INTO public.hq_dev_tickets(workspace, title, problem, check_text, status, assignee, rank, created_by, closed_at)
      VALUES (tk.workspace, tk.title, tk.problem, tk.check_text, tk.status, tk.assignee, tk.rank, actor, tk.closed_at)
      RETURNING * INTO tk;
    ELSE
      UPDATE public.hq_dev_tickets SET title = tk.title, problem = tk.problem, check_text = tk.check_text, status = tk.status,
        assignee = tk.assignee, mockup_file = tk.mockup_file, closed_at = tk.closed_at, updated_at = now(), version = version + 1
      WHERE id = v_id RETURNING * INTO tk;
    END IF;
    -- The selection it concerns: {targets: [{kind: process|step, id}]} replaces the list when given.
    IF a ? 'targets' THEN
      IF jsonb_typeof(a -> 'targets') <> 'array' OR jsonb_array_length(a -> 'targets') > 200 THEN RAISE EXCEPTION 'invalid_targets' USING ERRCODE = '22023'; END IF;
      DELETE FROM public.hq_dev_ticket_targets WHERE ticket_id = tk.id;
      DELETE FROM public.hq_dev_ticket_screens WHERE ticket_id = tk.id;
      FOR e IN SELECT value FROM jsonb_array_elements(a -> 'targets') LOOP
        v_kind := control_private.hq_dev_text(e, 'kind', 1, 10);
        IF v_kind = 'screen' THEN
          v_text := control_private.hq_dev_text(e, 'id', 1, 200);
          IF NOT EXISTS (SELECT 1 FROM public.hq_dev_screens sc2 WHERE sc2.key = v_text) THEN RAISE EXCEPTION 'invalid_targets' USING ERRCODE = '22023'; END IF;
          INSERT INTO public.hq_dev_ticket_screens(ticket_id, screen_key) VALUES (tk.id, v_text) ON CONFLICT DO NOTHING;
          CONTINUE;
        END IF;
        v_id := control_private.hq_dev_uuid(e, 'id', true);
        IF NOT (CASE v_kind
            WHEN 'process' THEN EXISTS (SELECT 1 FROM public.hq_dev_processes p WHERE p.id = v_id AND p.workspace = tk.workspace)
            WHEN 'step' THEN EXISTS (SELECT 1 FROM public.hq_dev_steps s JOIN public.hq_dev_processes p ON p.id = s.process_id
              WHERE s.id = v_id AND p.workspace = tk.workspace)
            ELSE false END) THEN
          RAISE EXCEPTION 'invalid_targets' USING ERRCODE = '22023';
        END IF;
        INSERT INTO public.hq_dev_ticket_targets(ticket_id, target_kind, target_id) VALUES (tk.id, v_kind, v_id) ON CONFLICT DO NOTHING;
      END LOOP;
    END IF;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_ticket_save', jsonb_build_object('ticket', tk.id, 'number', tk.number,
      'status', tk.status, 'assignee', tk.assignee, 'new', NOT (a ? 'id' AND jsonb_typeof(a -> 'id') = 'string')));
    RETURN control_private.hq_dev_ticket_json(tk, true);

  WHEN 'ticket.comment' THEN
    v_id := control_private.hq_dev_uuid(a, 'ticketId', true);
    IF NOT EXISTS (SELECT 1 FROM public.hq_dev_tickets t WHERE t.id = v_id) THEN RAISE EXCEPTION 'ticket_not_found' USING ERRCODE = 'P0002'; END IF;
    INSERT INTO public.hq_dev_ticket_comments(ticket_id, author, via, body) VALUES (v_id, actor, p_via, control_private.hq_dev_text(a, 'body', 1, 20000));
    UPDATE public.hq_dev_tickets SET updated_at = now() WHERE id = v_id;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_ticket_comment', jsonb_build_object('ticket', v_id));
    SELECT * INTO tk FROM public.hq_dev_tickets WHERE id = v_id;
    RETURN control_private.hq_dev_ticket_json(tk, true);

  WHEN 'tickets.reorder' THEN
    -- The order of a workspace's tickets: {workspace, ids: [...]} from the top. Tickets not named keep their place after them.
    v_ws := control_private.hq_dev_text(a, 'workspace', 1, 40);
    v_list := control_private.hq_dev_list(a, 'ids', 1000, 40);
    IF v_list IS NULL OR cardinality(v_list) = 0 THEN RAISE EXCEPTION 'invalid_ids' USING ERRCODE = '22023'; END IF;
    IF EXISTS (SELECT 1 FROM unnest(v_list) k WHERE k !~* '^[0-9a-f-]{36}$' OR NOT EXISTS (SELECT 1 FROM public.hq_dev_tickets t WHERE t.id::text = lower(k) AND t.workspace = v_ws))
       OR (SELECT count(DISTINCT lower(k)) FROM unnest(v_list) k) <> cardinality(v_list) THEN
      RAISE EXCEPTION 'invalid_ids' USING ERRCODE = '22023';
    END IF;
    PERFORM 1 FROM public.hq_dev_tickets WHERE workspace = v_ws FOR UPDATE;
    WITH named AS (SELECT lower(k)::uuid AS id, n FROM unnest(v_list) WITH ORDINALITY AS u(k, n)),
      others AS (SELECT t.id, cardinality(v_list) + row_number() OVER (ORDER BY t.rank) AS n FROM public.hq_dev_tickets t
        WHERE t.workspace = v_ws AND t.id NOT IN (SELECT id FROM named)),
      everything AS (SELECT id, n FROM named UNION ALL SELECT id, n FROM others)
    UPDATE public.hq_dev_tickets t SET rank = everything.n FROM everything WHERE t.id = everything.id;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_tickets_reorder', jsonb_build_object('workspace', v_ws, 'top', v_list[1]));
    RETURN control_private.hq_dev_run(p_actor, p_via, 'tickets.list', jsonb_build_object('workspace', v_ws, 'status', 'all'));

  WHEN 'ticket.delete' THEN
    v_id := control_private.hq_dev_uuid(a, 'id', true);
    SELECT * INTO tk FROM public.hq_dev_tickets WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ticket_not_found' USING ERRCODE = 'P0002'; END IF;
    v_result := (SELECT coalesce(jsonb_agg(f.path), '[]'::jsonb) FROM public.hq_dev_files f WHERE f.owner_kind = 'ticket' AND f.owner_id = v_id::text);
    DELETE FROM public.hq_dev_files WHERE owner_kind = 'ticket' AND owner_id = v_id::text;
    DELETE FROM public.hq_dev_tickets WHERE id = v_id;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_ticket_delete', jsonb_build_object('ticket', v_id, 'number', tk.number, 'title', tk.title));
    RETURN jsonb_build_object('deleted', v_id, 'paths', v_result);

  -- -- Files -----------------------------------------------------------------------------------------------------
  WHEN 'files.register' THEN
    -- After the object is stored: {ownerKind, ownerId, role, path, name, mime, size}.
    fl.owner_kind := control_private.hq_dev_text(a, 'ownerKind', 1, 10);
    fl.owner_id := lower(control_private.hq_dev_text(a, 'ownerId', 1, 200));
    fl.role := control_private.hq_dev_text(a, 'role', 1, 20);
    fl.path := control_private.hq_dev_text(a, 'path', 1, 300);
    fl.name := control_private.hq_dev_text(a, 'name', 1, 200);
    fl.mime := lower(control_private.hq_dev_text(a, 'mime', 3, 120));
    IF jsonb_typeof(a -> 'size') <> 'number' THEN RAISE EXCEPTION 'invalid_size' USING ERRCODE = '22023'; END IF;
    fl.size := (a ->> 'size')::bigint;
    IF NOT (CASE fl.owner_kind
        WHEN 'source' THEN fl.role IN ('attachment', 'screenshot', 'recording')
          AND EXISTS (SELECT 1 FROM public.hq_dev_sources s WHERE s.id::text = fl.owner_id)
        WHEN 'ticket' THEN fl.role IN ('attachment', 'screenshot', 'mockup', 'video', 'voice')
          AND EXISTS (SELECT 1 FROM public.hq_dev_tickets t WHERE t.id::text = fl.owner_id)
        WHEN 'screen' THEN fl.role = 'picture' AND EXISTS (SELECT 1 FROM public.hq_dev_screens s WHERE s.key = fl.owner_id)
        ELSE false END) THEN
      RAISE EXCEPTION 'invalid_owner' USING ERRCODE = '22023';
    END IF;
    -- What each role may hold.
    IF NOT (CASE fl.role
        WHEN 'mockup' THEN fl.mime = 'text/html'
        WHEN 'picture' THEN fl.mime IN ('image/png', 'image/jpeg', 'image/webp')
        WHEN 'screenshot' THEN fl.mime IN ('image/png', 'image/jpeg', 'image/webp')
        WHEN 'recording' THEN fl.mime LIKE 'audio/%' OR fl.mime LIKE 'video/%'
        WHEN 'voice' THEN fl.mime LIKE 'audio/%'
        WHEN 'video' THEN fl.mime LIKE 'video/%'
        ELSE true END) THEN
      RAISE EXCEPTION 'invalid_mime' USING ERRCODE = '22023';
    END IF;
    -- Sound or film of a person is kept only as an interview recording, so the agreement rule always applies.
    IF fl.owner_kind = 'source' AND (fl.mime LIKE 'audio/%' OR fl.mime LIKE 'video/%') AND fl.role <> 'recording' THEN
      RAISE EXCEPTION 'invalid_mime' USING ERRCODE = '22023';
    END IF;
    IF fl.role = 'recording' AND NOT EXISTS (SELECT 1 FROM public.hq_dev_sources s WHERE s.id::text = fl.owner_id
        AND s.kind = 'interview' AND s.consent_status = 'given') THEN
      RAISE EXCEPTION 'recording_needs_consent' USING ERRCODE = '22023';
    END IF;
    IF p_via <> 'connector' AND NOT EXISTS (SELECT 1 FROM public.hq_dev_upload_slots u WHERE u.path = fl.path AND u.user_id = p_actor) THEN
      RAISE EXCEPTION 'invalid_path' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'hq-dev' AND o.name = fl.path) THEN
      RAISE EXCEPTION 'file_not_stored' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO public.hq_dev_files(owner_kind, owner_id, role, path, name, mime, size, created_by)
    VALUES (fl.owner_kind, fl.owner_id, fl.role, fl.path, fl.name, fl.mime, fl.size, actor) RETURNING * INTO fl;
    DELETE FROM public.hq_dev_upload_slots WHERE path = fl.path;
    IF fl.role <> 'picture' THEN
      PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_file_add', jsonb_build_object('file', fl.id, 'owner', fl.owner_kind || ':' || fl.owner_id, 'role', fl.role));
    END IF;
    RETURN control_private.hq_dev_file_json(fl);

  WHEN 'files.reserve' THEN
    -- A path for one upload from HQ: up/<uuid>/<a safe form of the name>.
    IF p_via <> 'app' THEN RAISE EXCEPTION 'unknown_operation' USING ERRCODE = '22023', DETAIL = p_op; END IF;
    v_text := control_private.hq_dev_text(a, 'name', 1, 200);
    v_text := 'up/' || gen_random_uuid() || '/' || coalesce(nullif(left(btrim(regexp_replace(v_text, '[^A-Za-z0-9._-]+', '-', 'g'), '-.'), 120), ''), 'file');
    DELETE FROM public.hq_dev_upload_slots WHERE created_at < now() - interval '1 day';
    INSERT INTO public.hq_dev_upload_slots(path, user_id) VALUES (v_text, p_actor);
    RETURN jsonb_build_object('path', v_text);

  WHEN 'files.discard' THEN
    -- An object stored for a registration that was then refused: its path comes back for removal when no file uses it.
    v_text := control_private.hq_dev_text(a, 'path', 1, 300);
    -- Only one's own reserved upload from HQ, or a connector upload from the connector; never a file in use.
    IF v_text !~ '^(up|api)/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$' OR EXISTS (SELECT 1 FROM public.hq_dev_files f WHERE f.path = v_text)
       OR (v_text LIKE 'up/%' AND NOT EXISTS (SELECT 1 FROM public.hq_dev_upload_slots u WHERE u.path = v_text AND u.user_id = p_actor))
       OR (v_text LIKE 'api/%' AND p_via <> 'connector') THEN
      RAISE EXCEPTION 'invalid_path' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('paths', jsonb_build_array(v_text));

  WHEN 'file.get' THEN
    SELECT * INTO fl FROM public.hq_dev_files WHERE id = control_private.hq_dev_uuid(a, 'id', true);
    IF NOT FOUND THEN RAISE EXCEPTION 'file_not_found' USING ERRCODE = 'P0002'; END IF;
    RETURN control_private.hq_dev_file_json(fl);

  WHEN 'file.delete' THEN
    DELETE FROM public.hq_dev_files WHERE id = control_private.hq_dev_uuid(a, 'id', true) RETURNING * INTO fl;
    IF NOT FOUND THEN RAISE EXCEPTION 'file_not_found' USING ERRCODE = 'P0002'; END IF;
    UPDATE public.hq_dev_tickets SET mockup_file = NULL WHERE mockup_file = fl.id;
    UPDATE public.hq_dev_screens SET picture_file = NULL, picture_at = NULL, picture_origin = NULL, picture_release = NULL WHERE picture_file = fl.id;
    PERFORM control_private.hq_dev_audit(p_actor, p_via, 'hq_dev_file_delete', jsonb_build_object('file', fl.id, 'owner', fl.owner_kind || ':' || fl.owner_id, 'name', fl.name));
    RETURN jsonb_build_object('deleted', fl.id, 'path', fl.path);

  ELSE
    RAISE EXCEPTION 'unknown_operation' USING ERRCODE = '22023', DETAIL = p_op;
  END CASE;
END $$;

-- The transcriber's answer, saved by the Edge Function (service role) for the job transcript.begin opened.
CREATE FUNCTION public.hq_dev_transcript_result(p_source uuid, p_job text, p_text text, p_error text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_text IS NULL AND p_error IS NULL THEN
    -- The job was accepted by the transcriber: remember its id.
    UPDATE public.hq_dev_sources SET transcript_job = left(p_job, 200) WHERE id = p_source AND transcript_status = 'pending';
  ELSIF p_error IS NOT NULL THEN
    UPDATE public.hq_dev_sources SET transcript_status = 'failed', transcript_error = left(p_error, 2000), transcript_at = now()
    WHERE id = p_source AND transcript_status = 'pending';
  ELSE
    UPDATE public.hq_dev_sources SET transcript_status = 'done', transcript = left(p_text, 500000), transcript_error = NULL,
      transcript_at = now(), updated_at = now(), version = version + 1
    WHERE id = p_source AND transcript_status = 'pending' AND (transcript_job IS NULL OR transcript_job = p_job);
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Entry points

-- HQ screens: the operator signed in, holding hq.dev.use, with the second factor when HQ requires it.
CREATE FUNCTION public.hq_dev(p_op text, p_args jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.dev.use');
  IF p_op = 'screens.sync' THEN RAISE EXCEPTION 'unknown_operation' USING ERRCODE = '22023', DETAIL = p_op; END IF;
  RETURN control_private.hq_dev_run(auth.uid(), 'app', p_op, p_args);
END $$;

-- Claude's connector: called only by the hq-dev Edge Function (service role) with the token it was given.
CREATE FUNCTION public.hq_dev_connector(p_token text, p_op text, p_args jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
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
  RETURN control_private.hq_dev_run(tok.user_id, 'connector', p_op, p_args);
END $$;

-- Personal tokens, made and revoked only in HQ (second factor), each operator their own.
CREATE FUNCTION public.hq_dev_tokens_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.dev.use');
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'label', t.label, 'hint', t.hint, 'createdAt', t.created_at,
      'expiresAt', t.expires_at, 'lastUsedAt', t.last_used_at, 'revokedAt', t.revoked_at) ORDER BY t.created_at DESC), '[]'::jsonb)
    FROM public.hq_dev_tokens t WHERE t.user_id = auth.uid());
END $$;

CREATE FUNCTION public.hq_dev_token_create(p_label text, p_days integer DEFAULT 90) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_token text; tok public.hq_dev_tokens;
BEGIN
  PERFORM control_private.hq_guard('hq.dev.use');
  IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 2 AND 80 THEN RAISE EXCEPTION 'invalid_label' USING ERRCODE = '22023'; END IF;
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 365 THEN RAISE EXCEPTION 'invalid_days' USING ERRCODE = '22023'; END IF;
  IF (SELECT count(*) FROM public.hq_dev_tokens t WHERE t.user_id = auth.uid() AND t.revoked_at IS NULL AND t.expires_at > now()) >= 10 THEN
    RAISE EXCEPTION 'too_many_tokens' USING ERRCODE = '22023';
  END IF;
  v_token := 'hqd_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO public.hq_dev_tokens(user_id, label, token_hash, hint, expires_at)
  VALUES (auth.uid(), btrim(p_label), encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), right(v_token, 4), now() + make_interval(days => p_days))
  RETURNING * INTO tok;
  PERFORM control_private.hq_dev_audit(auth.uid(), 'app', 'hq_dev_token_create', jsonb_build_object('token', tok.id, 'label', tok.label, 'expiresAt', tok.expires_at));
  RETURN jsonb_build_object('id', tok.id, 'label', tok.label, 'token', v_token, 'expiresAt', tok.expires_at);
END $$;

CREATE FUNCTION public.hq_dev_token_revoke(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.dev.use');
  UPDATE public.hq_dev_tokens SET revoked_at = now() WHERE id = p_id AND user_id = auth.uid() AND revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'token_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM control_private.hq_dev_audit(auth.uid(), 'app', 'hq_dev_token_revoke', jsonb_build_object('token', p_id));
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Storage: the private 'hq-dev' bucket. HQ uploads under up/<uuid>/, reads any object with a file row, and removes
-- only objects no row points at (after file.delete). The Edge Function uses the service role for api/ and capture/.

CREATE FUNCTION control_private.hq_dev_storage_ok(p_name text, p_action text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF NOT control_private.can('hq.dev.use') THEN RETURN false; END IF;
  IF coalesce((SELECT s.value FROM public.control_settings s WHERE s.key = 'hq_require_aal2'), 'on') = 'on'
     AND coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' THEN RETURN false; END IF;
  -- Reading: a stored file, or one's own upload that is not registered yet (the upload itself reads its row back).
  IF p_action = 'read' THEN RETURN EXISTS (SELECT 1 FROM public.hq_dev_files f WHERE f.path = p_name)
    OR EXISTS (SELECT 1 FROM public.hq_dev_upload_slots u WHERE u.path = p_name AND u.user_id = auth.uid()); END IF;
  -- Uploading: only to a slot this operator reserved (files.reserve) in the last hour.
  IF p_action = 'insert' THEN RETURN EXISTS (SELECT 1 FROM public.hq_dev_upload_slots u WHERE u.path = p_name
    AND u.user_id = auth.uid() AND u.created_at > now() - interval '1 hour'); END IF;
  -- Removing from the browser: only one's own upload that no file uses (a refused registration). Every other removal
  -- happens in the hq-dev function after the database released the file.
  IF p_action = 'delete' THEN RETURN EXISTS (SELECT 1 FROM public.hq_dev_upload_slots u WHERE u.path = p_name AND u.user_id = auth.uid())
    AND NOT EXISTS (SELECT 1 FROM public.hq_dev_files f WHERE f.path = p_name); END IF;
  RETURN false;
END $$;

INSERT INTO storage.buckets(id, name, public, file_size_limit, allowed_mime_types) VALUES ('hq-dev', 'hq-dev', false, 52428800, ARRAY[
  'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf', 'text/html', 'text/plain', 'text/markdown', 'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/webm', 'audio/aac',
  'video/mp4', 'video/webm', 'video/quicktime'])
ON CONFLICT (id) DO NOTHING;

CREATE POLICY hq_dev_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'hq-dev' AND control_private.hq_dev_storage_ok(name, 'read'));
CREATE POLICY hq_dev_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'hq-dev' AND control_private.hq_dev_storage_ok(name, 'insert'));
CREATE POLICY hq_dev_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'hq-dev' AND control_private.hq_dev_storage_ok(name, 'delete'));

-- ---------------------------------------------------------------------------------------------------------------
-- Grants

REVOKE ALL ON FUNCTION control_private.hq_dev_allowed(uuid), control_private.hq_dev_audit(uuid, text, text, jsonb),
  control_private.hq_dev_text(jsonb, text, integer, integer), control_private.hq_dev_uuid(jsonb, text, boolean),
  control_private.hq_dev_list(jsonb, text, integer, integer), control_private.hq_dev_number(jsonb, text),
  control_private.hq_dev_version_ok(jsonb, integer), control_private.hq_dev_file_json(public.hq_dev_files),
  control_private.hq_dev_screen_json(public.hq_dev_screens), control_private.hq_dev_source_json(public.hq_dev_sources, boolean),
  control_private.hq_dev_process_json(public.hq_dev_processes), control_private.hq_dev_ticket_json(public.hq_dev_tickets, boolean),
  control_private.hq_dev_run(uuid, text, text, jsonb), public.hq_dev_transcript_result(uuid, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hq_dev_transcript_result(uuid, text, text, text) TO service_role;
-- The storage policies run as the signed-in operator.
REVOKE ALL ON FUNCTION control_private.hq_dev_storage_ok(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION control_private.hq_dev_storage_ok(text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.hq_dev(text, jsonb), public.hq_dev_tokens_list(), public.hq_dev_token_create(text, integer),
  public.hq_dev_token_revoke(uuid), public.hq_dev_connector(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hq_dev(text, jsonb), public.hq_dev_tokens_list(), public.hq_dev_token_create(text, integer),
  public.hq_dev_token_revoke(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hq_dev_connector(text, text, jsonb) TO service_role;

-- Marketing clients and identities (owner, 15 Dec 2026: research/marketing-product/APPROVED-STRUCTURE.md,
-- "Agencies"; docs/marketing/clients.md).
--
-- A company that markets for others (an agency) keeps each client apart: its identities, accounts, projects,
-- plans, campaigns, posts, materials, styles and results. A developer with no agency clients sees nothing new:
-- the company itself is the default client, with one identity drawn from its own brand and company profile,
-- and every existing Marketing row belongs to them.
--
--   app_mkt_clients            the clients; exactly one default row (the company itself, no name stored)
--   app_mkt_identities         one or more identities per client; the default client's main identity is the brand
--   app_mkt_client_staff       who is assigned to which client
--   app_mkt_projects           a project's client and whether it publishes as the developer, the agency or both
--   app_mkt_approval_paths     per client and per kind of work: who approves, in order
--   app_mkt_approvals          the decisions taken on that path
--
-- Ownership: the root Marketing tables gain mkt_client_id and mkt_identity_id. Their defaults are the fixed ids of
-- the default client and its main identity, so adding the columns fills every existing row with no UPDATE and old
-- code that does not know about clients keeps writing to the company itself. A composite foreign key keeps an
-- identity on its own client's rows. Child rows (versions, publications, ad sets, insights, results) belong to
-- their parent's client.
--
-- Separation, at three layers:
--   row security    a restrictive policy on every root table: a person reads and writes only clients they see;
--   write guard     a trigger refuses a signed-in caller's write to a client they do not see, also inside
--                   SECURITY DEFINER functions (which skip row security), and moving a row to another client
--                   outside app_mkt_owner_move;
--   link checks     a row may point only at rows of its own client: content at its campaign, plan and project, a
--                   design at its writing card and style, an ad account at its connection, and so on. A publication
--                   goes out only on an account of its content's client, or on the agency's own account when the
--                   project publishes as the agency.
--
-- Access (AGENTS.md "Access comes from workspace roles"): Marketing mkt_clients.view is scoped. own = clients the
-- person is assigned to, team = clients anyone in their team is assigned to, all = every client. It is seeded
-- with scope all to every Marketing role except the default role, which reaches every active person: so nobody's
-- access changes, and an outside agency given the External agency role is not widened by the default role. A
-- person without the key sees the default client only, which is everything there was before this file.
-- Sales already owns the key clients.view, hence the mkt_clients prefix.

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort, module) VALUES
  ('mkt_clients.view', 'marketing', true, false,
   'See marketing clients: those assigned to you, your team''s, or all of them',
   'عرض عملاء التسويق: المسندون إليك، أو إلى فريقك، أو كل العملاء', 5, 'marketing'),
  ('mkt_clients.manage', 'marketing', false, false,
   'Add clients and their identities, and move accounts and styles between them',
   'إضافة العملاء وهوياتهم، ونقل الحسابات والأساليب بينهم', 6, 'marketing'),
  ('mkt_clients.staff', 'marketing', false, false,
   'Assign staff to clients', 'إسناد الموظفين إلى العملاء', 7, 'marketing'),
  ('mkt_clients.publishing', 'marketing', false, false,
   'Choose each project''s client and the identity it publishes under',
   'تحديد عميل كل مشروع والهوية التي يُنشر بها', 8, 'marketing'),
  ('mkt_clients.approvals', 'marketing', false, false,
   'Set who approves each client''s work', 'تحديد من يعتمد أعمال كل عميل', 9, 'marketing'),
  ('mkt_clients.client_answer', 'marketing', false, false,
   'Record a client''s own approval for the clients assigned to you',
   'تسجيل اعتماد العميل نفسه للعملاء المسندين إليك', 10, 'marketing')
ON CONFLICT (key) DO NOTHING;

-- Every non-default Marketing role sees every client: today's access, unchanged.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, 'mkt_clients.view', 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
 WHERE r.id IS DISTINCT FROM w.default_role_id
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- The new actions go to the roles that already did the nearest work: brand editors manage clients, their
-- identities and the publishing identity; whoever assigns tasks assigns staff; whoever may override an approval
-- sets the approval path.
WITH follows(held, added) AS (VALUES
  ('studio.brand', 'mkt_clients.manage'),
  ('studio.brand', 'mkt_clients.publishing'),
  ('content.assign', 'mkt_clients.staff'),
  ('content.override', 'mkt_clients.approvals'),
  ('content.override', 'mkt_clients.client_answer'))
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT r.id, f.added, 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
  JOIN public.app_workspace_role_permissions p ON p.role_id = r.id
  JOIN follows f ON f.held = p.permission_key
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- The External agency role: an outside agency working inside this company's account. It sees only the clients
-- it is assigned to and its own content; it prepares and drafts but cannot approve, publish, schedule, connect
-- accounts, spend or change roles. Nobody holds it until the owner gives it to someone.
INSERT INTO public.app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
SELECT w.id, 'external_agency', 'External agency', 'وكالة خارجية',
       'An outside agency: works on its assigned clients, prepares content and drafts, approves and publishes nothing', 90
  FROM public.app_workspaces w WHERE w.kind = 'marketing'
ON CONFLICT (workspace_id, key) DO NOTHING;
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, g.key, g.scope
  FROM (VALUES ('mkt_clients.view', 'own'), ('content.view', 'own'), ('content.plan', 'all'),
               ('studio.view', 'all'), ('studio.make', 'all'), ('designer.view', 'all'), ('designer.make', 'all'),
               ('campaigns.view', 'all'), ('performance.view', 'all'), ('facts.view', 'all')) g(key, scope)
  JOIN public.app_permission_catalog c ON c.key = g.key
  JOIN public.app_workspace_roles r ON r.key = 'external_agency'
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- the default client and its identity
CREATE FUNCTION app_private.mkt_default_client() RETURNS uuid
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$ SELECT 'a1000000-0000-4000-8000-000000000001'::uuid $$;
CREATE FUNCTION app_private.mkt_default_identity() RETURNS uuid
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$ SELECT 'a1000000-0000-4000-8000-000000000002'::uuid $$;

-- ---------------------------------------------------------------- tables
CREATE TABLE public.app_mkt_clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  is_default boolean NOT NULL DEFAULT false,
  name_ar text,
  name_en text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  -- Where this client's sales figures come from: Wassel's own Sales, or entered by hand (shown as entered).
  sales_source text NOT NULL DEFAULT 'wassel' CHECK (sales_source IN ('wassel', 'entered')),
  note text,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- The default client is the company itself: its name is the company profile's, never stored here.
  CONSTRAINT app_mkt_clients_default_shape CHECK (
    is_default = (id = 'a1000000-0000-4000-8000-000000000001'::uuid)
    AND (NOT is_default OR (name_ar IS NULL AND name_en IS NULL AND status = 'active'))
    AND (is_default OR coalesce(btrim(name_ar), '') <> '' OR coalesce(btrim(name_en), '') <> ''))
);
CREATE UNIQUE INDEX app_mkt_clients_one_default ON public.app_mkt_clients(is_default) WHERE is_default;

-- Clients besides the company itself open per company. Until the older Marketing readers (app_marketing, the
-- Studio and Paid ads lists, and the child tables read through them) filter by client, a second client's rows
-- would show to anyone those readers serve; so no company may add one until its row here says so. No row means
-- closed. Only the service role (fleet operations) writes it.
CREATE TABLE public.app_mkt_client_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  agency_clients_open boolean NOT NULL DEFAULT false,
  note text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.app_mkt_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.app_mkt_clients(id) ON DELETE RESTRICT,
  -- company: the client's own identity; project: an identity made for one project.
  kind text NOT NULL DEFAULT 'company' CHECK (kind IN ('company', 'project')),
  is_main boolean NOT NULL DEFAULT false,
  -- The default client's main identity is the company's brand (app_marketing_brand, then the company profile).
  uses_company_brand boolean NOT NULL DEFAULT false,
  name_ar text,
  name_en text,
  logo_file_id uuid REFERENCES public.files(id) ON DELETE SET NULL,
  colors jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(colors) = 'object'),
  website text,
  note text,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT app_mkt_identities_with_client UNIQUE (id, client_id),
  CONSTRAINT app_mkt_identities_brand_shape CHECK (
    uses_company_brand = (id = 'a1000000-0000-4000-8000-000000000002'::uuid)
    AND (NOT uses_company_brand OR (client_id = 'a1000000-0000-4000-8000-000000000001'::uuid AND is_main
                                    AND archived_at IS NULL AND name_ar IS NULL AND name_en IS NULL))
    AND (uses_company_brand OR coalesce(btrim(name_ar), '') <> '' OR coalesce(btrim(name_en), '') <> '')),
  CONSTRAINT app_mkt_identities_main_live CHECK (NOT is_main OR archived_at IS NULL)
);
CREATE UNIQUE INDEX app_mkt_identities_one_main ON public.app_mkt_identities(client_id) WHERE is_main;
CREATE INDEX app_mkt_identities_client ON public.app_mkt_identities(client_id);

-- The company itself and its brand: fixed ids, no names, no company data.
INSERT INTO public.app_mkt_clients(id, is_default) VALUES ('a1000000-0000-4000-8000-000000000001', true)
ON CONFLICT DO NOTHING;
INSERT INTO public.app_mkt_identities(id, client_id, kind, is_main, uses_company_brand)
VALUES ('a1000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'company', true, true)
ON CONFLICT DO NOTHING;

CREATE TABLE public.app_mkt_client_staff (
  client_id uuid NOT NULL REFERENCES public.app_mkt_clients(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- A free label, such as «مسؤول الحساب» or «التصميم». It grants nothing: permissions come from roles.
  duty text,
  assigned_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, user_id)
);
CREATE INDEX app_mkt_client_staff_user ON public.app_mkt_client_staff(user_id);

CREATE TABLE public.app_mkt_projects (
  project_id uuid PRIMARY KEY REFERENCES public.records(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.app_mkt_clients(id) ON DELETE RESTRICT,
  publish_as text NOT NULL DEFAULT 'developer' CHECK (publish_as IN ('developer', 'agency', 'both')),
  developer_identity_id uuid NOT NULL,
  -- One of the agency's own identities (the default client's), when the project publishes as the agency.
  agency_identity_id uuid,
  agency_client_id uuid GENERATED ALWAYS AS (CASE WHEN agency_identity_id IS NULL THEN NULL
                                                  ELSE 'a1000000-0000-4000-8000-000000000001'::uuid END) STORED,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (developer_identity_id, client_id) REFERENCES public.app_mkt_identities(id, client_id),
  FOREIGN KEY (agency_identity_id, agency_client_id) REFERENCES public.app_mkt_identities(id, client_id),
  CONSTRAINT app_mkt_projects_agency_named CHECK (publish_as = 'developer' OR agency_identity_id IS NOT NULL)
);
CREATE INDEX app_mkt_projects_client ON public.app_mkt_projects(client_id);

CREATE TABLE public.app_mkt_approval_paths (
  client_id uuid NOT NULL REFERENCES public.app_mkt_clients(id) ON DELETE CASCADE,
  subject text NOT NULL CHECK (subject IN ('plan', 'content', 'publishing', 'spend', 'report')),
  -- Ordered steps: {"who":"role","role_id":…} | {"who":"person","user_id":…} | {"who":"client","label":…}.
  -- A client step is the client's own answer, recorded by someone assigned to the client who holds
  -- mkt_clients.client_answer (the External agency role never does).
  steps jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(steps) = 'array' AND jsonb_array_length(steps) <= 8),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, subject)
);

CREATE TABLE public.app_mkt_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.app_mkt_clients(id) ON DELETE CASCADE,
  subject text NOT NULL CHECK (subject IN ('plan', 'content', 'publishing', 'spend', 'report')),
  subject_id uuid NOT NULL,
  round integer NOT NULL CHECK (round >= 1),
  step_no integer NOT NULL CHECK (step_no >= 1),
  step jsonb NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approved', 'changes')),
  note text,
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz NOT NULL DEFAULT now()
);
-- One answer per step of a round; a path changed mid-round asks its new step again, so the step is part of the key.
CREATE UNIQUE INDEX app_mkt_approvals_one_answer ON public.app_mkt_approvals(subject, subject_id, round, step_no, md5(step::text));
CREATE INDEX app_mkt_approvals_subject ON public.app_mkt_approvals(subject, subject_id);
CREATE INDEX app_mkt_approvals_client ON public.app_mkt_approvals(client_id);

-- ---------------------------------------------------------------- who sees which client
-- Every client id the caller may see. Without a signed-in person (service role, workers, the scheduler) every
-- client. The array is built once per statement where row security wraps it in a sub-select.
CREATE FUNCTION app_private.mkt_visible_clients() RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE s text; me uuid; ws uuid;
BEGIN
  IF auth.uid() IS NULL THEN RETURN ARRAY(SELECT c.id FROM public.app_mkt_clients c); END IF;
  s := app_private.can('marketing', 'mkt_clients.view');
  IF s = 'all' THEN RETURN ARRAY(SELECT c.id FROM public.app_mkt_clients c); END IF;
  IF s NOT IN ('own', 'team') THEN RETURN ARRAY[app_private.mkt_default_client()]; END IF;
  me := app_private.app_user_id();
  IF s = 'own' THEN
    RETURN ARRAY(SELECT st.client_id FROM public.app_mkt_client_staff st WHERE st.user_id = me);
  END IF;
  ws := app_private.workspace_of_kind('marketing');
  RETURN ARRAY(SELECT DISTINCT st.client_id FROM public.app_mkt_client_staff st
                WHERE st.user_id IN (SELECT app_private.team_user_ids(ws)));
END $$;

CREATE FUNCTION app_private.mkt_client_visible(p_client uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT p_client IS NOT NULL AND p_client = ANY (app_private.mkt_visible_clients())
$$;

-- A project's client: its app_mkt_projects row, or the company itself.
CREATE FUNCTION app_private.mkt_project_client(p_project uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce((SELECT p.client_id FROM public.app_mkt_projects p WHERE p.project_id = p_project), app_private.mkt_default_client())
$$;

CREATE FUNCTION app_private.mkt_main_identity(p_client uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT i.id FROM public.app_mkt_identities i WHERE i.client_id = p_client AND i.is_main
$$;

-- ---------------------------------------------------------------- ownership on the root tables
-- Fills a row's identity, refuses a move to another client outside app_mkt_owner_move, and refuses a signed-in
-- caller's write to a client they do not see (also inside SECURITY DEFINER functions, where row security is off).
CREATE FUNCTION app_private.mkt_owner_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE seen uuid[]; pj text; p public.app_mkt_projects;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- New work for a project follows the project: its client, and the developer identity chosen for it.
    pj := to_jsonb(NEW)->>'project_id';
    IF pj ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      SELECT * INTO p FROM public.app_mkt_projects WHERE project_id = pj::uuid;
      IF FOUND THEN
        IF NEW.mkt_client_id = app_private.mkt_default_client() THEN NEW.mkt_client_id := p.client_id; END IF;
        IF NEW.mkt_identity_id = app_private.mkt_default_identity() AND NEW.mkt_client_id = p.client_id THEN
          NEW.mkt_identity_id := p.developer_identity_id;
        END IF;
      END IF;
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    -- A row given a client but not an identity takes the client's main identity.
    IF NEW.mkt_identity_id = app_private.mkt_default_identity() AND NEW.mkt_client_id <> app_private.mkt_default_client() THEN
      NEW.mkt_identity_id := app_private.mkt_main_identity(NEW.mkt_client_id);
      IF NEW.mkt_identity_id IS NULL THEN
        RAISE EXCEPTION 'mkt_client_no_identity: This client has no main identity yet' USING ERRCODE = 'WS409';
      END IF;
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.mkt_client_id IS DISTINCT FROM OLD.mkt_client_id
       AND auth.uid() IS NOT NULL AND coalesce(current_setting('app.mkt_owner_move', true), '') <> 'on' THEN
      RAISE EXCEPTION 'mkt_client_fixed: A record keeps its client; move it from the client file' USING ERRCODE = 'WS409';
    END IF;
  END IF;
  IF auth.uid() IS NOT NULL THEN
    seen := app_private.mkt_visible_clients();
    IF (TG_OP <> 'INSERT' AND NOT (OLD.mkt_client_id = ANY (seen)))
       OR (TG_OP <> 'DELETE' AND NOT (NEW.mkt_client_id = ANY (seen))) THEN
      RAISE EXCEPTION 'mkt_client_denied: You are not assigned to this client' USING ERRCODE = 'WS403';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

-- A row may point only at rows of its own client. Arguments are column=target pairs; the column may be a path into a
-- JSON column (brief.writing_profile_id). The target project reads app_mkt_projects, projects reads a JSON array of
-- projects, any other target is a root table's id.
CREATE FUNCTION app_private.mkt_links_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pair text; col text; target text; row_json jsonb := to_jsonb(NEW); old_json jsonb; v text; other uuid; pid text; path text[];
BEGIN
  old_json := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END;
  FOREACH pair IN ARRAY TG_ARGV LOOP
    col := split_part(pair, '=', 1);
    target := split_part(pair, '=', 2);
    path := string_to_array(col, '.');
    -- Only what changed is checked again, unless the row itself changed client.
    CONTINUE WHEN TG_OP = 'UPDATE' AND row_json #> path IS NOT DISTINCT FROM old_json #> path
                  AND NEW.mkt_client_id IS NOT DISTINCT FROM OLD.mkt_client_id;
    IF target = 'projects' THEN
      CONTINUE WHEN jsonb_typeof(row_json #> path) IS DISTINCT FROM 'array';
      FOR pid IN SELECT jsonb_array_elements_text(row_json #> path) LOOP
        CONTINUE WHEN pid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        IF app_private.mkt_project_client(pid::uuid) <> NEW.mkt_client_id THEN
          RAISE EXCEPTION 'mkt_client_mixed: % belongs to another client', col USING ERRCODE = 'WS409';
        END IF;
      END LOOP;
      CONTINUE;
    END IF;
    v := row_json #>> path;
    CONTINUE WHEN v IS NULL OR v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    IF target = 'project' THEN
      other := app_private.mkt_project_client(v::uuid);
    ELSE
      EXECUTE format('SELECT mkt_client_id FROM public.%I WHERE id = $1', target) INTO other USING v::uuid;
    END IF;
    IF other IS NOT NULL AND other <> NEW.mkt_client_id THEN
      RAISE EXCEPTION 'mkt_client_mixed: % belongs to another client', col USING ERRCODE = 'WS409';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

DO $$
DECLARE
  t record;
  owners text[] := ARRAY[
    -- accounts
    'app_social_connections', 'app_ad_platform_accounts', 'mos_platform_accounts',
    -- plans, campaigns and their rules
    'app_content_batches', 'mos_campaigns', 'app_marketing_rules',
    -- posts
    'mos_content',
    -- materials
    'mos_assets', 'mos_writing_cards', 'mos_designs', 'mos_brochures',
    -- styles
    'mos_writing_profiles', 'mos_design_profiles', 'mos_brochure_profiles'];
  links jsonb := jsonb_build_object(
    'app_ad_platform_accounts', ARRAY['connection_id=app_social_connections'],
    'app_content_batches', ARRAY['campaign_id=mos_campaigns', 'project_id=project'],
    'mos_campaigns', ARRAY['project_id=project', 'project_ids=projects'],
    'mos_content', ARRAY['campaign_id=mos_campaigns', 'batch_id=app_content_batches', 'project_id=project',
                         'project_ids=projects', 'approval_asset_id=mos_assets'],
    'mos_assets', ARRAY['project_id=project', 'parent_asset_id=mos_assets'],
    'mos_writing_cards', ARRAY['project_id=project', 'content_id=mos_content', 'brief.writing_profile_id=mos_writing_profiles'],
    'mos_designs', ARRAY['card_id=mos_writing_cards', 'profile_id=mos_design_profiles', 'project_id=project', 'content_id=mos_content'],
    'mos_brochures', ARRAY['profile_id=mos_brochure_profiles', 'project_id=project'],
    'mos_writing_profiles', ARRAY['sample_project_id=project'],
    'mos_design_profiles', ARRAY['sample_project_id=project'],
    'mos_brochure_profiles', ARRAY['sample_project_id=project']);
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY owners LOOP
    EXECUTE format('ALTER TABLE public.%I
        ADD COLUMN mkt_client_id uuid NOT NULL DEFAULT %L REFERENCES public.app_mkt_clients(id) ON DELETE RESTRICT,
        ADD COLUMN mkt_identity_id uuid NOT NULL DEFAULT %L',
      tbl, app_private.mkt_default_client(), app_private.mkt_default_identity());
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (mkt_identity_id, mkt_client_id)
        REFERENCES public.app_mkt_identities(id, client_id)', tbl, tbl || '_mkt_identity');
    EXECUTE format('CREATE INDEX %I ON public.%I(mkt_client_id)', tbl || '_mkt_client', tbl);
    EXECUTE format('CREATE TRIGGER aa_mkt_owner BEFORE INSERT OR UPDATE OR DELETE ON public.%I
        FOR EACH ROW EXECUTE FUNCTION app_private.mkt_owner_row()', tbl);
    EXECUTE format('CREATE POLICY app_mkt_client_boundary ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
        USING (mkt_client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]))
        WITH CHECK (mkt_client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]))', tbl);
    IF links ? tbl THEN
      EXECUTE format('CREATE TRIGGER ab_mkt_links BEFORE INSERT OR UPDATE ON public.%I
          FOR EACH ROW EXECUTE FUNCTION app_private.mkt_links_check(%s)', tbl,
        (SELECT string_agg(quote_literal(x), ', ') FROM jsonb_array_elements_text(links->tbl) x));
    END IF;
  END LOOP;
END $$;

-- Each client's own default styles. A client's work is written, designed and laid out only in that client's styles:
-- the card's chosen writing style is checked by its link check above, and the company-wide default in the writer's
-- settings stays the company's own. mkt_client_style gives the default to use for a client.
ALTER TABLE public.app_mkt_clients
  ADD COLUMN writing_profile_id uuid REFERENCES public.mos_writing_profiles(id) ON DELETE SET NULL,
  ADD COLUMN design_profile_id uuid REFERENCES public.mos_design_profiles(id) ON DELETE SET NULL,
  ADD COLUMN brochure_profile_id uuid REFERENCES public.mos_brochure_profiles(id) ON DELETE SET NULL;

CREATE FUNCTION app_private.mkt_client_styles_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF (NEW.writing_profile_id IS NOT NULL AND (SELECT mkt_client_id FROM public.mos_writing_profiles WHERE id = NEW.writing_profile_id) <> NEW.id)
     OR (NEW.design_profile_id IS NOT NULL AND (SELECT mkt_client_id FROM public.mos_design_profiles WHERE id = NEW.design_profile_id) <> NEW.id)
     OR (NEW.brochure_profile_id IS NOT NULL AND (SELECT mkt_client_id FROM public.mos_brochure_profiles WHERE id = NEW.brochure_profile_id) <> NEW.id) THEN
    RAISE EXCEPTION 'mkt_client_mixed: A client''s default style must be its own' USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ab_mkt_client_styles BEFORE INSERT OR UPDATE ON public.app_mkt_clients
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_client_styles_check();

-- The writer's company-wide default style is the company's own.
CREATE FUNCTION app_private.mkt_writing_settings_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NEW.default_profile_id IS NOT NULL
     AND (SELECT mkt_client_id FROM public.mos_writing_profiles WHERE id = NEW.default_profile_id) <> app_private.mkt_default_client() THEN
    RAISE EXCEPTION 'mkt_client_mixed: The company''s default style must be the company''s own' USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ab_mkt_writing_settings BEFORE INSERT OR UPDATE OF default_profile_id ON public.mos_writing_settings
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_writing_settings_check();

-- The default style of a kind (writing, design, brochure) for a client; for the company itself its own default
-- first, then the writer's settings. NULL: the client has none, and work waits for a style to be chosen.
CREATE FUNCTION app_private.mkt_client_style(p_client uuid, p_kind text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE p_kind
    WHEN 'writing' THEN coalesce(c.writing_profile_id,
      CASE WHEN c.is_default THEN (SELECT s.default_profile_id FROM public.mos_writing_settings s LIMIT 1) END)
    WHEN 'design' THEN c.design_profile_id
    WHEN 'brochure' THEN c.brochure_profile_id END
  FROM public.app_mkt_clients c WHERE c.id = p_client
$$;

-- A publication carries no client of its own: it is its content's. The identities it may go out under follow the
-- content's project: publish as the developer, its developer identity; as the agency, the agency identity chosen for
-- it; both, either. Content with no project choice goes out under its own identity. A publication with no content is
-- the company's own.
CREATE FUNCTION app_private.mkt_publication_identities(p_content uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c record; p public.app_mkt_projects;
BEGIN
  IF p_content IS NULL THEN RETURN ARRAY[app_private.mkt_default_identity()]; END IF;
  SELECT mkt_client_id, mkt_identity_id, project_id INTO c FROM public.mos_content WHERE id = p_content;
  IF c.mkt_identity_id IS NULL THEN RETURN ARRAY[]::uuid[]; END IF;
  SELECT * INTO p FROM public.app_mkt_projects WHERE project_id = c.project_id;
  IF NOT FOUND THEN RETURN ARRAY[c.mkt_identity_id]; END IF;
  RETURN array_remove(ARRAY[CASE WHEN p.publish_as IN ('developer', 'both') THEN p.developer_identity_id END,
                            CASE WHEN p.publish_as IN ('agency', 'both') THEN p.agency_identity_id END], NULL);
END $$;

-- The older default (the first connected account on the platform, of any client) now picks only among the
-- accounts the publication may use.
CREATE OR REPLACE FUNCTION public.mos_publication_default_account() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions, pg_temp AS $$
BEGIN
  IF NEW.account_id IS NOT NULL OR NEW.platform IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT a.id INTO NEW.account_id
    FROM public.mos_platform_accounts a
   WHERE a.platform = NEW.platform
     AND a.archived_at IS NULL
     AND a.is_connected IS TRUE
     AND a.can_publish IS TRUE
     AND a.mkt_identity_id = ANY (app_private.mkt_publication_identities(NEW.content_id))
   ORDER BY a.sort_order NULLS LAST, a.created_at
   LIMIT 1;
  RETURN NEW;
END $$;

CREATE FUNCTION app_private.mkt_publication_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cid uuid; aid uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.content_id IS NOT DISTINCT FROM OLD.content_id AND NEW.campaign_id IS NOT DISTINCT FROM OLD.campaign_id
     AND NEW.account_id IS NOT DISTINCT FROM OLD.account_id AND NEW.batch_id IS NOT DISTINCT FROM OLD.batch_id THEN
    RETURN NEW;
  END IF;
  cid := CASE WHEN NEW.content_id IS NULL THEN app_private.mkt_default_client()
              ELSE (SELECT mkt_client_id FROM public.mos_content WHERE id = NEW.content_id) END;
  IF cid IS NULL THEN RETURN NEW; END IF;
  IF NEW.campaign_id IS NOT NULL
     AND (SELECT mkt_client_id FROM public.mos_campaigns WHERE id = NEW.campaign_id) <> cid THEN
    RAISE EXCEPTION 'mkt_client_mixed: campaign_id belongs to another client' USING ERRCODE = 'WS409';
  END IF;
  IF NEW.batch_id IS NOT NULL
     AND (SELECT mkt_client_id FROM public.app_content_batches WHERE id = NEW.batch_id) <> cid THEN
    RAISE EXCEPTION 'mkt_client_mixed: batch_id belongs to another client' USING ERRCODE = 'WS409';
  END IF;
  IF NEW.account_id IS NOT NULL THEN
    SELECT mkt_identity_id INTO aid FROM public.mos_platform_accounts WHERE id = NEW.account_id;
    IF aid IS NOT NULL AND NOT (aid = ANY (app_private.mkt_publication_identities(NEW.content_id))) THEN
      RAISE EXCEPTION 'mkt_account_mixed: This account is not one the post may go out on' USING ERRCODE = 'WS409';
    END IF;
  END IF;
  RETURN NEW;
END $$;
-- Named to run after mos_tg_publication_default_account (before-row triggers run in name order), so a filled-in
-- account is checked too.
CREATE TRIGGER zz_mkt_publication_links BEFORE INSERT OR UPDATE ON public.mos_publications
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_publication_check();

-- A project keeps its client while it has marketing work there; identities keep theirs.
CREATE FUNCTION app_private.mkt_project_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE was uuid; t text; busy boolean;
BEGIN
  was := CASE WHEN TG_OP = 'INSERT' THEN app_private.mkt_default_client() ELSE OLD.client_id END;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.client_id IS DISTINCT FROM was THEN
    FOREACH t IN ARRAY ARRAY['mos_content', 'mos_campaigns', 'app_content_batches', 'mos_assets', 'mos_writing_cards', 'mos_designs', 'mos_brochures'] LOOP
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid = to_regclass('public.' || t)) THEN
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE project_id = $1 AND mkt_client_id = $2)', t)
          INTO STRICT busy USING NEW.project_id, was;
        -- A campaign may name several projects.
        IF NOT busy AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = t AND column_name = 'project_ids') THEN
          EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE to_jsonb(project_ids) ? $1::text AND mkt_client_id = $2)', t)
            INTO STRICT busy USING NEW.project_id, was;
        END IF;
        IF busy THEN
          RAISE EXCEPTION 'mkt_project_has_work: This project already has marketing work for its current client' USING ERRCODE = 'WS409';
        END IF;
      END IF;
    END LOOP;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER aa_mkt_project BEFORE INSERT OR UPDATE ON public.app_mkt_projects
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_project_row();

CREATE FUNCTION app_private.mkt_identity_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.client_id <> OLD.client_id THEN
    RAISE EXCEPTION 'mkt_identity_fixed: An identity keeps its client' USING ERRCODE = 'WS409';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER aa_mkt_identity BEFORE INSERT OR UPDATE ON public.app_mkt_identities
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_identity_row();

-- ---------------------------------------------------------------- row security on the new tables
ALTER TABLE public.app_mkt_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_client_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_approval_paths ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_client_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_mkt_client_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_mkt_client_settings TO service_role;
REVOKE ALL ON public.app_mkt_clients, public.app_mkt_identities, public.app_mkt_client_staff, public.app_mkt_projects,
  public.app_mkt_approval_paths, public.app_mkt_approvals FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_mkt_clients, public.app_mkt_identities, public.app_mkt_client_staff, public.app_mkt_projects,
  public.app_mkt_approval_paths, public.app_mkt_approvals TO service_role;
-- Reading is row by row; every write goes through the checked functions below.
GRANT SELECT ON public.app_mkt_clients, public.app_mkt_identities, public.app_mkt_client_staff, public.app_mkt_projects,
  public.app_mkt_approval_paths, public.app_mkt_approvals TO authenticated;
CREATE POLICY app_mkt_read ON public.app_mkt_clients FOR SELECT TO authenticated
  USING (id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]));
CREATE POLICY app_mkt_read ON public.app_mkt_identities FOR SELECT TO authenticated
  USING (client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]));
CREATE POLICY app_mkt_read ON public.app_mkt_client_staff FOR SELECT TO authenticated
  USING (client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]));
CREATE POLICY app_mkt_read ON public.app_mkt_projects FOR SELECT TO authenticated
  USING (client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]));
CREATE POLICY app_mkt_read ON public.app_mkt_approval_paths FOR SELECT TO authenticated
  USING (client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]));
CREATE POLICY app_mkt_read ON public.app_mkt_approvals FOR SELECT TO authenticated
  USING (client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]));

-- ---------------------------------------------------------------- shared helpers for the functions
CREATE FUNCTION app_private.mkt_require(p_key text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF p_key IS NOT NULL AND NOT app_private.has('marketing', p_key) THEN
    RAISE EXCEPTION 'access_denied: % is needed', p_key USING ERRCODE = 'WS403';
  END IF;
  RETURN me;
END $$;

-- Reading clients needs a place in Marketing: the clients key, or a key of the work the clients' answers appear on.
CREATE FUNCTION app_private.mkt_require_marketing() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require(NULL); k text;
BEGIN
  FOREACH k IN ARRAY ARRAY['mkt_clients.view', 'overview.view', 'content.view', 'campaigns.view', 'studio.view', 'performance.view'] LOOP
    IF app_private.has('marketing', k) THEN RETURN me; END IF;
  END LOOP;
  RAISE EXCEPTION 'access_denied: Marketing access is needed' USING ERRCODE = 'WS403';
END $$;

CREATE FUNCTION app_private.mkt_agency_clients_open() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT s.agency_clients_open FROM public.app_mkt_client_settings s WHERE s.singleton), false)
$$;

CREATE FUNCTION app_private.mkt_require_client(p_client uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_mkt_clients WHERE id = p_client) THEN
    RAISE EXCEPTION 'mkt_client_missing: No such client' USING ERRCODE = 'WS404';
  END IF;
  IF NOT app_private.mkt_client_visible(p_client) THEN
    RAISE EXCEPTION 'mkt_client_denied: You are not assigned to this client' USING ERRCODE = 'WS403';
  END IF;
END $$;

CREATE FUNCTION app_private.mkt_audit(p_action text, p_payload jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (app_private.app_user_id(), app_private.workspace_of_kind('marketing'), p_action, p_payload)
$$;

-- The name a client or identity shows: its own, or for the company itself its brand, then its company profile.
CREATE FUNCTION app_private.mkt_identity_json(i public.app_mkt_identities) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', i.id, 'client_id', i.client_id, 'kind', i.kind, 'is_main', i.is_main,
    'uses_company_brand', i.uses_company_brand,
    'name_ar', CASE WHEN i.uses_company_brand THEN coalesce(nullif(b.name_ar, ''), cp.display_name_ar) ELSE i.name_ar END,
    'name_en', CASE WHEN i.uses_company_brand THEN coalesce(nullif(b.name_en, ''), cp.display_name_en) ELSE i.name_en END,
    'logo_file_id', CASE WHEN i.uses_company_brand THEN b.logo_file_id ELSE i.logo_file_id END,
    'colors', CASE WHEN i.uses_company_brand THEN coalesce(b.colors, '{}'::jsonb) ELSE i.colors END,
    'website', CASE WHEN i.uses_company_brand THEN coalesce(nullif(b.website, ''), cp.website) ELSE i.website END,
    'note', i.note, 'archived_at', i.archived_at)
  FROM (SELECT 1) one
  LEFT JOIN LATERAL (SELECT * FROM public.app_marketing_brand LIMIT 1) b ON i.uses_company_brand
  LEFT JOIN LATERAL (SELECT * FROM public.app_company_profile LIMIT 1) cp ON i.uses_company_brand
$$;

CREATE FUNCTION app_private.mkt_client_json(c public.app_mkt_clients) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH main AS (SELECT app_private.mkt_identity_json(i) AS m FROM public.app_mkt_identities i WHERE i.client_id = c.id AND i.is_main)
  SELECT jsonb_build_object('id', c.id, 'is_default', c.is_default,
    'name_ar', CASE WHEN c.is_default THEN (SELECT m->>'name_ar' FROM main) ELSE c.name_ar END,
    'name_en', CASE WHEN c.is_default THEN (SELECT m->>'name_en' FROM main) ELSE c.name_en END,
    'status', c.status, 'sales_source', c.sales_source, 'note', c.note, 'created_at', c.created_at,
    'writing_profile_id', c.writing_profile_id, 'design_profile_id', c.design_profile_id, 'brochure_profile_id', c.brochure_profile_id,
    'identities', coalesce((SELECT jsonb_agg(app_private.mkt_identity_json(i) ORDER BY i.is_main DESC, i.created_at)
                              FROM public.app_mkt_identities i WHERE i.client_id = c.id AND i.archived_at IS NULL), '[]'::jsonb))
$$;

-- ---------------------------------------------------------------- reading
-- What the client picker and every section need: the clients the caller sees, whether the company has any client
-- besides itself (no picker otherwise) and what the caller may change.
CREATE FUNCTION public.app_mkt_clients_me() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE seen uuid[];
BEGIN
  PERFORM app_private.mkt_require_marketing();
  seen := app_private.mkt_visible_clients();
  RETURN jsonb_build_object(
    'default_client_id', app_private.mkt_default_client(),
    -- The picker shows only to someone who sees more than one client in use.
    'has_agency_clients', (SELECT count(*) FROM public.app_mkt_clients c WHERE c.id = ANY (seen) AND c.status <> 'archived') > 1,
    'agency_clients_open', app_private.mkt_agency_clients_open(),
    'scope', app_private.can('marketing', 'mkt_clients.view'),
    'can', jsonb_build_object('manage', app_private.has('marketing', 'mkt_clients.manage'),
                              'staff', app_private.has('marketing', 'mkt_clients.staff'),
                              'publishing', app_private.has('marketing', 'mkt_clients.publishing'),
                              'approvals', app_private.has('marketing', 'mkt_clients.approvals'),
                              'client_answer', app_private.has('marketing', 'mkt_clients.client_answer')),
    'clients', coalesce((SELECT jsonb_agg(app_private.mkt_client_json(c) ORDER BY c.is_default DESC, c.status = 'archived',
                                          coalesce(c.name_ar, c.name_en))
                           FROM public.app_mkt_clients c WHERE c.id = ANY (seen)), '[]'::jsonb));
END $$;

-- One client's file: identities, accounts, projects with their publishing identity, staff, approval paths and
-- how much work it holds.
CREATE FUNCTION public.app_mkt_client_file(p_client uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.app_mkt_clients; projects_model uuid;
BEGIN
  PERFORM app_private.mkt_require('mkt_clients.view');
  PERFORM app_private.mkt_require_client(p_client);
  SELECT * INTO c FROM public.app_mkt_clients WHERE id = p_client;
  SELECT m.id INTO projects_model FROM public.models m WHERE m.name = 'all_projects';
  RETURN app_private.mkt_client_json(c) || jsonb_build_object(
    'archived_identities', coalesce((SELECT jsonb_agg(app_private.mkt_identity_json(i) ORDER BY i.archived_at DESC)
        FROM public.app_mkt_identities i WHERE i.client_id = p_client AND i.archived_at IS NOT NULL), '[]'::jsonb),
    'accounts', coalesce((SELECT jsonb_agg(a ORDER BY a->>'platform', a->>'name') FROM (
        SELECT jsonb_build_object('kind', 'social_connection', 'id', s.id, 'platform', s.platform, 'account_kind', s.account_kind,
                 'name', s.display_name, 'health', s.health, 'identity_id', s.mkt_identity_id) a
          FROM public.app_social_connections s WHERE s.mkt_client_id = p_client AND s.revoked_at IS NULL
        UNION ALL
        SELECT jsonb_build_object('kind', 'ad_account', 'id', x.id, 'platform', x.platform, 'account_kind', 'ad_account',
                 'name', x.name, 'health', x.status, 'identity_id', x.mkt_identity_id)
          FROM public.app_ad_platform_accounts x WHERE x.mkt_client_id = p_client
        UNION ALL
        SELECT jsonb_build_object('kind', 'platform_account', 'id', pa.id, 'platform', pa.platform, 'account_kind', 'publishing',
                 'name', coalesce(pa.label_ar, pa.label_en, pa.handle), 'health', CASE WHEN pa.is_connected THEN 'ok' ELSE 'disconnected' END,
                 'identity_id', pa.mkt_identity_id)
          FROM public.mos_platform_accounts pa WHERE pa.mkt_client_id = p_client AND pa.archived_at IS NULL) q), '[]'::jsonb),
    'styles', jsonb_build_object(
        'writing', (SELECT count(*) FROM public.mos_writing_profiles w WHERE w.mkt_client_id = p_client),
        'design', (SELECT count(*) FROM public.mos_design_profiles d WHERE d.mkt_client_id = p_client),
        'brochure', (SELECT count(*) FROM public.mos_brochure_profiles b WHERE b.mkt_client_id = p_client)),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('project_id', r.id, 'name', coalesce(r.data->>'project_name', ''),
                 'publish_as', coalesce(p.publish_as, 'developer'),
                 'developer_identity_id', coalesce(p.developer_identity_id, app_private.mkt_default_identity()),
                 'agency_identity_id', p.agency_identity_id, 'chosen', p.project_id IS NOT NULL,
                 'posts', (SELECT count(*) FROM public.mos_content mc WHERE mc.project_id = r.id AND mc.mkt_client_id = p_client AND mc.archived_at IS NULL),
                 'campaigns', (SELECT count(*) FROM public.mos_campaigns mg WHERE mg.project_id = r.id AND mg.mkt_client_id = p_client AND mg.archived_at IS NULL))
               ORDER BY coalesce(r.data->>'project_name', ''))
          FROM public.records r LEFT JOIN public.app_mkt_projects p ON p.project_id = r.id
         WHERE r.model_id = projects_model AND coalesce(p.client_id, app_private.mkt_default_client()) = p_client), '[]'::jsonb),
    'staff', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', st.user_id, 'name_ar', u.name_ar, 'name_en', u.name_en,
                 'duty', st.duty, 'assigned_at', st.assigned_at) ORDER BY st.assigned_at)
          FROM public.app_mkt_client_staff st JOIN public.users u ON u.id = st.user_id WHERE st.client_id = p_client), '[]'::jsonb),
    'approval_paths', coalesce((SELECT jsonb_object_agg(ap.subject, ap.steps) FROM public.app_mkt_approval_paths ap
         WHERE ap.client_id = p_client), '{}'::jsonb),
    'work', jsonb_build_object(
        'plans', (SELECT count(*) FROM public.app_content_batches b WHERE b.mkt_client_id = p_client AND b.undone_at IS NULL),
        'campaigns', (SELECT count(*) FROM public.mos_campaigns g WHERE g.mkt_client_id = p_client AND g.archived_at IS NULL),
        'posts', (SELECT count(*) FROM public.mos_content t WHERE t.mkt_client_id = p_client AND t.archived_at IS NULL)));
END $$;

-- People who may be assigned: every active person (permissions still come from their roles).
CREATE FUNCTION public.app_mkt_staff_candidates() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.mkt_require('mkt_clients.staff');
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', u.id, 'name_ar', u.name_ar, 'name_en', u.name_en)
                                    ORDER BY coalesce(u.name_ar, u.name_en))
                     FROM public.users u WHERE u.is_active), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------- changing clients and identities
-- One step: a new client is created with its main identity, named as the client.
CREATE FUNCTION public.app_mkt_client_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('mkt_clients.manage'); c public.app_mkt_clients; cid uuid;
  v_ar text := nullif(btrim(p->>'name_ar'), ''); v_en text := nullif(btrim(p->>'name_en'), '');
BEGIN
  cid := nullif(p->>'id', '')::uuid;
  IF cid IS NULL THEN
    IF NOT app_private.mkt_agency_clients_open() THEN
      RAISE EXCEPTION 'mkt_clients_closed: Clients besides the company itself are not open for this company yet' USING ERRCODE = 'WS409';
    END IF;
    IF v_ar IS NULL AND v_en IS NULL THEN
      RAISE EXCEPTION 'mkt_client_name: A client needs a name' USING ERRCODE = 'WS422';
    END IF;
    INSERT INTO public.app_mkt_clients(name_ar, name_en, sales_source, note, created_by)
    VALUES (v_ar, v_en, coalesce(p->>'sales_source', 'wassel'), nullif(btrim(p->>'note'), ''), me)
    RETURNING * INTO c;
    INSERT INTO public.app_mkt_identities(client_id, kind, is_main, name_ar, name_en, created_by)
    VALUES (c.id, 'company', true, v_ar, v_en, me);
    -- Whoever adds a client works on it, so a person who sees only their own clients sees it at once.
    INSERT INTO public.app_mkt_client_staff(client_id, user_id, assigned_by) VALUES (c.id, me, me) ON CONFLICT DO NOTHING;
    PERFORM app_private.mkt_audit('mkt_client_add', jsonb_build_object('client_id', c.id));
  ELSE
    PERFORM app_private.mkt_require_client(cid);
    SELECT * INTO c FROM public.app_mkt_clients WHERE id = cid FOR UPDATE;
    IF c.is_default THEN
      -- The company itself: its name is its company profile; only the note and where sales come from change.
      IF coalesce(p->>'status', 'active') <> 'active' OR p ? 'name_ar' OR p ? 'name_en' THEN
        RAISE EXCEPTION 'mkt_client_default: The company itself keeps its name and stays active' USING ERRCODE = 'WS409';
      END IF;
      UPDATE public.app_mkt_clients SET note = CASE WHEN p ? 'note' THEN nullif(btrim(p->>'note'), '') ELSE note END,
             sales_source = coalesce(p->>'sales_source', sales_source),
             writing_profile_id = CASE WHEN p ? 'writing_profile_id' THEN nullif(p->>'writing_profile_id', '')::uuid ELSE writing_profile_id END,
             design_profile_id = CASE WHEN p ? 'design_profile_id' THEN nullif(p->>'design_profile_id', '')::uuid ELSE design_profile_id END,
             brochure_profile_id = CASE WHEN p ? 'brochure_profile_id' THEN nullif(p->>'brochure_profile_id', '')::uuid ELSE brochure_profile_id END,
             updated_at = now()
       WHERE id = cid RETURNING * INTO c;
    ELSE
      UPDATE public.app_mkt_clients
         SET name_ar = CASE WHEN p ? 'name_ar' THEN v_ar ELSE app_mkt_clients.name_ar END,
             name_en = CASE WHEN p ? 'name_en' THEN v_en ELSE app_mkt_clients.name_en END,
             status = coalesce(p->>'status', status),
             sales_source = coalesce(p->>'sales_source', sales_source),
             note = CASE WHEN p ? 'note' THEN nullif(btrim(p->>'note'), '') ELSE note END,
             writing_profile_id = CASE WHEN p ? 'writing_profile_id' THEN nullif(p->>'writing_profile_id', '')::uuid ELSE writing_profile_id END,
             design_profile_id = CASE WHEN p ? 'design_profile_id' THEN nullif(p->>'design_profile_id', '')::uuid ELSE design_profile_id END,
             brochure_profile_id = CASE WHEN p ? 'brochure_profile_id' THEN nullif(p->>'brochure_profile_id', '')::uuid ELSE brochure_profile_id END,
             updated_at = now()
       WHERE id = cid RETURNING * INTO c;
    END IF;
    PERFORM app_private.mkt_audit('mkt_client_save', jsonb_build_object('client_id', c.id, 'status', c.status));
  END IF;
  RETURN app_private.mkt_client_json(c);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'mkt_client_invalid: A client needs a name and a known status' USING ERRCODE = 'WS422';
END $$;

CREATE FUNCTION public.app_mkt_identity_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('mkt_clients.manage'); i public.app_mkt_identities; iid uuid; cid uuid;
BEGIN
  iid := nullif(p->>'id', '')::uuid;
  IF iid IS NULL THEN
    cid := (p->>'client_id')::uuid;
    PERFORM app_private.mkt_require_client(cid);
    INSERT INTO public.app_mkt_identities(client_id, kind, name_ar, name_en, logo_file_id, colors, website, note, created_by)
    VALUES (cid, coalesce(p->>'kind', 'company'), nullif(btrim(p->>'name_ar'), ''), nullif(btrim(p->>'name_en'), ''),
            nullif(p->>'logo_file_id', '')::uuid, coalesce(p->'colors', '{}'::jsonb), nullif(btrim(p->>'website'), ''),
            nullif(btrim(p->>'note'), ''), me)
    RETURNING * INTO i;
  ELSE
    SELECT * INTO i FROM public.app_mkt_identities WHERE id = iid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'mkt_identity_missing: No such identity' USING ERRCODE = 'WS404'; END IF;
    PERFORM app_private.mkt_require_client(i.client_id);
    IF i.uses_company_brand THEN
      RAISE EXCEPTION 'mkt_identity_brand: The company''s identity is edited in Brand' USING ERRCODE = 'WS409';
    END IF;
    IF coalesce((p->>'archived')::boolean, false) AND i.is_main THEN
      RAISE EXCEPTION 'mkt_identity_main: Make another identity the main one first' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_mkt_identities SET
      kind = coalesce(p->>'kind', kind),
      name_ar = CASE WHEN p ? 'name_ar' THEN nullif(btrim(p->>'name_ar'), '') ELSE name_ar END,
      name_en = CASE WHEN p ? 'name_en' THEN nullif(btrim(p->>'name_en'), '') ELSE name_en END,
      logo_file_id = CASE WHEN p ? 'logo_file_id' THEN nullif(p->>'logo_file_id', '')::uuid ELSE logo_file_id END,
      colors = coalesce(p->'colors', colors),
      website = CASE WHEN p ? 'website' THEN nullif(btrim(p->>'website'), '') ELSE website END,
      note = CASE WHEN p ? 'note' THEN nullif(btrim(p->>'note'), '') ELSE note END,
      archived_at = CASE WHEN p ? 'archived' THEN CASE WHEN (p->>'archived')::boolean THEN coalesce(archived_at, now()) END ELSE archived_at END
    WHERE id = iid RETURNING * INTO i;
  END IF;
  IF coalesce((p->>'is_main')::boolean, false) AND NOT i.is_main THEN
    IF i.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'mkt_identity_main: An archived identity cannot be the main one' USING ERRCODE = 'WS409';
    END IF;
    IF i.client_id = app_private.mkt_default_client() THEN
      RAISE EXCEPTION 'mkt_identity_brand: The company''s main identity is its brand' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_mkt_identities SET is_main = false WHERE client_id = i.client_id AND is_main;
    UPDATE public.app_mkt_identities SET is_main = true WHERE id = i.id RETURNING * INTO i;
  END IF;
  PERFORM app_private.mkt_audit('mkt_identity_save', jsonb_build_object('identity_id', i.id, 'client_id', i.client_id));
  RETURN app_private.mkt_identity_json(i);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'mkt_identity_name: An identity needs a name' USING ERRCODE = 'WS422';
END $$;

-- Assign (or with "remove": true, unassign) a person. The caller must see the client themselves.
CREATE FUNCTION public.app_mkt_client_staff_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('mkt_clients.staff'); cid uuid := (p->>'client_id')::uuid; uid uuid := (p->>'user_id')::uuid;
BEGIN
  PERFORM app_private.mkt_require_client(cid);
  IF coalesce((p->>'remove')::boolean, false) THEN
    DELETE FROM public.app_mkt_client_staff WHERE client_id = cid AND user_id = uid;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = uid AND u.is_active) THEN
      RAISE EXCEPTION 'mkt_staff_person: Choose an active person' USING ERRCODE = 'WS422';
    END IF;
    INSERT INTO public.app_mkt_client_staff(client_id, user_id, duty, assigned_by)
    VALUES (cid, uid, nullif(btrim(p->>'duty'), ''), me)
    ON CONFLICT (client_id, user_id) DO UPDATE SET duty = excluded.duty;
  END IF;
  PERFORM app_private.mkt_audit('mkt_client_staff', jsonb_build_object('client_id', cid, 'user_id', uid,
    'removed', coalesce((p->>'remove')::boolean, false)));
  RETURN jsonb_build_object('client_id', cid, 'user_id', uid);
END $$;

-- A project's client and publishing identity. Changing the client also needs mkt_clients.manage, and is refused
-- while the project has marketing work for its current client.
CREATE FUNCTION public.app_mkt_project_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('mkt_clients.publishing'); pid uuid := (p->>'project_id')::uuid;
  was uuid; cid uuid; publish text := coalesce(p->>'publish_as', 'developer'); dev uuid; agency uuid; out public.app_mkt_projects;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects' WHERE r.id = pid) THEN
    RAISE EXCEPTION 'mkt_project_missing: No such project' USING ERRCODE = 'WS404';
  END IF;
  was := app_private.mkt_project_client(pid);
  cid := coalesce(nullif(p->>'client_id', '')::uuid, was);
  PERFORM app_private.mkt_require_client(was);
  IF cid <> was THEN
    PERFORM app_private.mkt_require('mkt_clients.manage');
    PERFORM app_private.mkt_require_client(cid);
  END IF;
  dev := coalesce(nullif(p->>'developer_identity_id', '')::uuid, app_private.mkt_main_identity(cid));
  agency := CASE WHEN publish = 'developer' THEN NULL
                 ELSE coalesce(nullif(p->>'agency_identity_id', '')::uuid, app_private.mkt_default_identity()) END;
  IF EXISTS (SELECT 1 FROM public.app_mkt_identities i WHERE i.id IN (dev, agency) AND i.archived_at IS NOT NULL) THEN
    RAISE EXCEPTION 'mkt_identity_archived: Choose an identity that is in use' USING ERRCODE = 'WS409';
  END IF;
  INSERT INTO public.app_mkt_projects(project_id, client_id, publish_as, developer_identity_id, agency_identity_id, updated_by)
  VALUES (pid, cid, publish, dev, agency, me)
  ON CONFLICT (project_id) DO UPDATE SET client_id = excluded.client_id, publish_as = excluded.publish_as,
    developer_identity_id = excluded.developer_identity_id, agency_identity_id = excluded.agency_identity_id,
    updated_by = excluded.updated_by
  RETURNING * INTO out;
  PERFORM app_private.mkt_audit('mkt_project_save', jsonb_build_object('project_id', pid, 'client_id', cid, 'publish_as', publish));
  RETURN to_jsonb(out);
EXCEPTION
  WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'mkt_identity_other_client: The developer identity must be the client''s and the agency identity the company''s own' USING ERRCODE = 'WS409';
  WHEN check_violation THEN
    RAISE EXCEPTION 'mkt_project_publish: Choose how the project publishes' USING ERRCODE = 'WS422';
END $$;

-- Whether this company has advertised on a platform (Meta counts its Facebook and Instagram placements).
CREATE FUNCTION app_private.mkt_platform_advertised(p_platform text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE names text[] := CASE WHEN p_platform IN ('meta', 'facebook', 'instagram') THEN ARRAY['meta', 'facebook', 'instagram'] ELSE ARRAY[p_platform] END;
  found boolean := false;
BEGIN
  IF p_platform IS NULL THEN RETURN false; END IF;
  IF to_regclass('public.app_ad_platform_objects') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.app_ad_platform_objects WHERE platform = ANY ($1))' INTO found USING names;
  END IF;
  IF NOT found AND to_regclass('public.app_ad_holds') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.app_ad_holds WHERE platform = ANY ($1))' INTO found USING names;
  END IF;
  RETURN found;
END $$;

-- Moves an account or a style to another client (and identity). Refused while records of the old client use it.
CREATE FUNCTION public.app_mkt_owner_move(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('mkt_clients.manage'); v_kind text := p->>'kind'; rid uuid := (p->>'id')::uuid;
  cid uuid := (p->>'client_id')::uuid; iid uuid; tbl text; was uuid; used boolean := false;
BEGIN
  tbl := CASE v_kind WHEN 'social_connection' THEN 'app_social_connections' WHEN 'ad_account' THEN 'app_ad_platform_accounts'
                   WHEN 'platform_account' THEN 'mos_platform_accounts' WHEN 'writing_profile' THEN 'mos_writing_profiles'
                   WHEN 'design_profile' THEN 'mos_design_profiles' WHEN 'brochure_profile' THEN 'mos_brochure_profiles' END;
  IF tbl IS NULL THEN RAISE EXCEPTION 'mkt_move_kind: This cannot be moved' USING ERRCODE = 'WS422'; END IF;
  EXECUTE format('SELECT mkt_client_id FROM public.%I WHERE id = $1', tbl) INTO was USING rid;
  IF was IS NULL THEN RAISE EXCEPTION 'mkt_move_missing: Not found' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.mkt_require_client(was);
  PERFORM app_private.mkt_require_client(cid);
  iid := coalesce(nullif(p->>'identity_id', '')::uuid, app_private.mkt_main_identity(cid));
  IF cid <> was THEN
    used := CASE v_kind
      WHEN 'platform_account' THEN EXISTS (SELECT 1 FROM public.mos_publications x WHERE x.account_id = rid)
      WHEN 'design_profile' THEN EXISTS (SELECT 1 FROM public.mos_designs x WHERE x.profile_id = rid)
      WHEN 'brochure_profile' THEN EXISTS (SELECT 1 FROM public.mos_brochures x WHERE x.profile_id = rid)
      -- An ad account stays with its connection; a connection or ad account the client already advertised through
      -- on that platform stays where it is (ad objects and holds record the platform, not the account).
      WHEN 'ad_account' THEN EXISTS (SELECT 1 FROM public.app_social_connections s JOIN public.app_ad_platform_accounts a
                                       ON a.connection_id = s.id WHERE a.id = rid AND s.mkt_client_id <> cid)
                          OR app_private.mkt_platform_advertised((SELECT platform FROM public.app_ad_platform_accounts WHERE id = rid))
      WHEN 'social_connection' THEN app_private.mkt_platform_advertised((SELECT platform FROM public.app_social_connections WHERE id = rid))
                          AND (EXISTS (SELECT 1 FROM public.app_ad_platform_accounts a WHERE a.connection_id = rid)
                               OR (SELECT account_kind FROM public.app_social_connections WHERE id = rid) IN ('ad_account', 'business', 'customer', 'login'))
      WHEN 'writing_profile' THEN EXISTS (SELECT 1 FROM public.mos_writing_cards x WHERE x.brief->>'writing_profile_id' = rid::text)
                          OR EXISTS (SELECT 1 FROM public.mos_writing_settings x WHERE x.default_profile_id = rid)
                          OR EXISTS (SELECT 1 FROM public.app_mkt_clients x WHERE x.writing_profile_id = rid)
      ELSE false END;
    IF v_kind = 'design_profile' AND EXISTS (SELECT 1 FROM public.app_mkt_clients x WHERE x.design_profile_id = rid)
       OR v_kind = 'brochure_profile' AND EXISTS (SELECT 1 FROM public.app_mkt_clients x WHERE x.brochure_profile_id = rid) THEN
      used := true;
    END IF;
    IF used THEN
      RAISE EXCEPTION 'mkt_move_in_use: It is already used for this client''s work' USING ERRCODE = 'WS409';
    END IF;
  END IF;
  PERFORM set_config('app.mkt_owner_move', 'on', true);
  EXECUTE format('UPDATE public.%I SET mkt_client_id = $1, mkt_identity_id = $2 WHERE id = $3', tbl) USING cid, iid, rid;
  -- A connection's ad accounts go with it.
  IF v_kind = 'social_connection' THEN
    UPDATE public.app_ad_platform_accounts SET mkt_client_id = cid, mkt_identity_id = iid WHERE connection_id = rid;
  END IF;
  PERFORM set_config('app.mkt_owner_move', '', true);
  PERFORM app_private.mkt_audit('mkt_owner_move', jsonb_build_object('kind', v_kind, 'id', rid, 'from', was, 'to', cid, 'identity_id', iid));
  RETURN jsonb_build_object('kind', v_kind, 'id', rid, 'client_id', cid, 'identity_id', iid);
EXCEPTION WHEN foreign_key_violation THEN
  RAISE EXCEPTION 'mkt_identity_other_client: Choose one of this client''s identities' USING ERRCODE = 'WS409';
END $$;

-- ---------------------------------------------------------------- approvals per client
CREATE FUNCTION public.app_mkt_approval_path_save(p_client uuid, p_subject text, p_steps jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('mkt_clients.approvals'); s jsonb; clean jsonb := '[]'::jsonb;
  ws uuid := app_private.workspace_of_kind('marketing'); is_default boolean := p_client = app_private.mkt_default_client();
BEGIN
  PERFORM app_private.mkt_require_client(p_client);
  -- Reports have no approvals yet; their area adds the subject with its table.
  IF p_subject NOT IN ('plan', 'content', 'publishing', 'spend') THEN
    RAISE EXCEPTION 'mkt_approval_subject: Unknown kind of work' USING ERRCODE = 'WS422';
  END IF;
  IF jsonb_typeof(p_steps) IS DISTINCT FROM 'array' OR jsonb_array_length(p_steps) > 8 THEN
    RAISE EXCEPTION 'mkt_approval_steps: Up to eight steps' USING ERRCODE = 'WS422';
  END IF;
  FOR s IN SELECT jsonb_array_elements(p_steps) LOOP
    -- A role step needs a role that may approve Marketing work: one holding an approving key (never a role that only
    -- prepares work, such as the External agency role).
    IF s->>'who' = 'role' AND NOT EXISTS (SELECT 1 FROM public.app_workspace_role_permissions rp WHERE rp.role_id = (s->>'role_id')::uuid
         AND rp.permission_key IN ('content.override', 'studio.approve', 'designer.approve', 'campaigns.activate', 'publishing.publish')) THEN
      RAISE EXCEPTION 'mkt_approval_steps: This role approves no Marketing work' USING ERRCODE = 'WS422';
    END IF;
    -- Every step must be answerable: its approver sees the client (and for the client's own answer, someone assigned
    -- to the client may record it). Otherwise the work would wait on someone who can never answer.
    IF NOT is_default AND (
         (s->>'who' = 'person' AND NOT (app_private.user_scope(ws, (s->>'user_id')::uuid, 'mkt_clients.view') = 'all'
            OR EXISTS (SELECT 1 FROM public.app_mkt_client_staff st WHERE st.client_id = p_client AND st.user_id = (s->>'user_id')::uuid)))
      OR (s->>'who' = 'role' AND NOT (
            EXISTS (SELECT 1 FROM public.app_workspace_role_permissions rp WHERE rp.role_id = (s->>'role_id')::uuid
                      AND rp.permission_key = 'mkt_clients.view' AND rp.scope = 'all')
            OR EXISTS (SELECT 1 FROM public.app_mkt_client_staff st JOIN public.users u ON u.id = st.user_id AND u.is_active
                        WHERE st.client_id = p_client AND (s->>'role_id')::uuid IN (SELECT app_private.user_role_ids(ws, st.user_id)))))) THEN
      RAISE EXCEPTION 'mkt_approval_unreachable: This approver cannot see this client; assign them to it first' USING ERRCODE = 'WS422';
    END IF;
    IF s->>'who' = 'client' AND NOT EXISTS (SELECT 1 FROM public.app_mkt_client_staff st JOIN public.users u ON u.id = st.user_id AND u.is_active
                                             WHERE st.client_id = p_client AND app_private.user_scope(ws, st.user_id, 'mkt_clients.client_answer') <> 'none') THEN
      RAISE EXCEPTION 'mkt_approval_unreachable: Nobody assigned to this client may record its answer' USING ERRCODE = 'WS422';
    END IF;
    IF s->>'who' = 'role' AND EXISTS (SELECT 1 FROM public.app_workspace_roles r WHERE r.id = (s->>'role_id')::uuid
                                         AND r.workspace_id = app_private.workspace_of_kind('marketing')) THEN
      clean := clean || jsonb_build_array(jsonb_build_object('who', 'role', 'role_id', s->>'role_id'));
    ELSIF s->>'who' = 'person' AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (s->>'user_id')::uuid AND u.is_active) THEN
      clean := clean || jsonb_build_array(jsonb_build_object('who', 'person', 'user_id', s->>'user_id'));
    ELSIF s->>'who' = 'client' THEN
      clean := clean || jsonb_build_array(jsonb_build_object('who', 'client', 'label', nullif(btrim(s->>'label'), '')));
    ELSE
      RAISE EXCEPTION 'mkt_approval_steps: Each step is a Marketing role, an active person or the client' USING ERRCODE = 'WS422';
    END IF;
  END LOOP;
  IF jsonb_array_length(clean) = 0 THEN
    DELETE FROM public.app_mkt_approval_paths WHERE client_id = p_client AND subject = p_subject;
  ELSE
    INSERT INTO public.app_mkt_approval_paths(client_id, subject, steps, updated_by) VALUES (p_client, p_subject, clean, me)
    ON CONFLICT (client_id, subject) DO UPDATE SET steps = excluded.steps, updated_by = excluded.updated_by, updated_at = now();
  END IF;
  PERFORM app_private.mkt_audit('mkt_approval_path', jsonb_build_object('client_id', p_client, 'subject', p_subject, 'steps', clean));
  RETURN clean;
END $$;

-- The client a piece of work belongs to. Area builds that add new kinds of work extend this function.
CREATE FUNCTION app_private.mkt_subject_client(p_subject text, p_id uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN CASE p_subject
    WHEN 'plan' THEN (SELECT mkt_client_id FROM public.app_content_batches WHERE id = p_id)
    WHEN 'content' THEN (SELECT mkt_client_id FROM public.mos_content WHERE id = p_id)
    WHEN 'publishing' THEN (SELECT c.mkt_client_id FROM public.mos_publications x JOIN public.mos_content c ON c.id = x.content_id WHERE x.id = p_id)
    WHEN 'spend' THEN (SELECT mkt_client_id FROM public.mos_campaigns WHERE id = p_id)
    ELSE NULL END;
END $$;

-- Where a piece of work stands on its client's path. No path: nothing is asked beyond the workspace's own
-- workflow (done true). A request for changes starts a new round from the first step.
CREATE FUNCTION public.app_mkt_approval_state(p_subject text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cid uuid; steps jsonb; rnd int; out jsonb := '[]'::jsonb; s jsonb; n int := 0; d record; next_no int;
BEGIN
  PERFORM app_private.mkt_require_marketing();
  cid := app_private.mkt_subject_client(p_subject, p_id);
  IF cid IS NULL THEN RAISE EXCEPTION 'mkt_approval_missing: Nothing to approve' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.mkt_require_client(cid);
  steps := coalesce((SELECT ap.steps FROM public.app_mkt_approval_paths ap WHERE ap.client_id = cid AND ap.subject = p_subject), '[]'::jsonb);
  rnd := 1 + (SELECT count(*) FROM public.app_mkt_approvals a WHERE a.subject = p_subject AND a.subject_id = p_id AND a.decision = 'changes');
  FOR s IN SELECT jsonb_array_elements(steps) LOOP
    n := n + 1;
    SELECT a.decision, a.decided_by, a.decided_at, a.note INTO d FROM public.app_mkt_approvals a
     WHERE a.subject = p_subject AND a.subject_id = p_id AND a.round = rnd AND a.step_no = n
       -- An answer counts only for the step it was given to: a path changed mid-round asks the new step again.
       AND a.step = s;
    IF d.decision IS NULL AND next_no IS NULL THEN next_no := n; END IF;
    out := out || jsonb_build_array(s || jsonb_build_object('step_no', n, 'decision', d.decision, 'decided_by', d.decided_by,
                                                            'decided_at', d.decided_at, 'note', d.note));
    d := NULL;
  END LOOP;
  RETURN jsonb_build_object('client_id', cid, 'subject', p_subject, 'subject_id', p_id, 'round', rnd, 'steps', out,
    'next_step', next_no, 'done', next_no IS NULL,
    'can_decide', next_no IS NOT NULL AND app_private.mkt_may_decide(cid, out->(next_no - 1)));
END $$;

-- Who may answer a step: the named person, a holder of the named Marketing role, or for the client's own answer
-- someone assigned to the client. System owners may answer any step.
CREATE FUNCTION app_private.mkt_may_decide(p_client uuid, p_step jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id();
BEGIN
  IF me IS NULL THEN RETURN false; END IF;
  IF app_private.is_system_owner() THEN RETURN true; END IF;
  RETURN CASE p_step->>'who'
    WHEN 'person' THEN (p_step->>'user_id')::uuid = me
    WHEN 'role' THEN EXISTS (SELECT 1 FROM public.app_workspace_members m JOIN public.app_workspace_member_roles mr ON mr.member_id = m.id
                              WHERE m.user_id = me AND m.status = 'active' AND mr.role_id = (p_step->>'role_id')::uuid)
                  OR EXISTS (SELECT 1 FROM public.app_workspaces w WHERE w.kind = 'marketing' AND w.default_role_id = (p_step->>'role_id')::uuid
                               AND NOT EXISTS (SELECT 1 FROM public.app_workspace_members m WHERE m.workspace_id = w.id AND m.user_id = me AND m.status <> 'active'))
    -- The client's own answer: someone assigned to the client who may record it (never the External agency role).
    WHEN 'client' THEN app_private.has('marketing', 'mkt_clients.client_answer')
                   AND EXISTS (SELECT 1 FROM public.app_mkt_client_staff st WHERE st.client_id = p_client AND st.user_id = me)
    ELSE false END;
END $$;

CREATE FUNCTION public.app_mkt_approval_decide(p_subject text, p_id uuid, p_decision text, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require(NULL); st jsonb; cid uuid;
BEGIN
  IF p_decision NOT IN ('approved', 'changes') THEN
    RAISE EXCEPTION 'mkt_approval_decision: Approve or ask for changes' USING ERRCODE = 'WS422';
  END IF;
  IF p_decision = 'changes' AND coalesce(btrim(p_note), '') = '' THEN
    RAISE EXCEPTION 'mkt_approval_note: Say what should change' USING ERRCODE = 'WS422';
  END IF;
  st := public.app_mkt_approval_state(p_subject, p_id);
  IF (st->>'done')::boolean THEN RAISE EXCEPTION 'mkt_approval_done: Nothing is waiting for approval' USING ERRCODE = 'WS409'; END IF;
  IF NOT (st->>'can_decide')::boolean THEN RAISE EXCEPTION 'mkt_approval_not_yours: This step is someone else''s' USING ERRCODE = 'WS403'; END IF;
  cid := (st->>'client_id')::uuid;
  INSERT INTO public.app_mkt_approvals(client_id, subject, subject_id, round, step_no, step, decision, note, decided_by)
  VALUES (cid, p_subject, p_id, (st->>'round')::int, (st->>'next_step')::int, (st->'steps'->((st->>'next_step')::int - 1)) - 'step_no' - 'decision' - 'decided_by' - 'decided_at' - 'note',
          p_decision, nullif(btrim(p_note), ''), me);
  RETURN public.app_mkt_approval_state(p_subject, p_id);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'mkt_approval_taken: Someone answered this step a moment ago' USING ERRCODE = 'WS409';
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.mkt_default_client(), app_private.mkt_default_identity(), app_private.mkt_visible_clients(),
  app_private.mkt_client_visible(uuid), app_private.mkt_project_client(uuid), app_private.mkt_main_identity(uuid),
  app_private.mkt_owner_row(), app_private.mkt_links_check(), app_private.mkt_publication_check(), app_private.mkt_project_row(),
  app_private.mkt_identity_row(), app_private.mkt_require(text), app_private.mkt_require_client(uuid), app_private.mkt_audit(text, jsonb),
  app_private.mkt_identity_json(public.app_mkt_identities), app_private.mkt_client_json(public.app_mkt_clients),
  app_private.mkt_subject_client(text, uuid), app_private.mkt_may_decide(uuid, jsonb),
  app_private.mkt_require_marketing(), app_private.mkt_agency_clients_open(), app_private.mkt_publication_identities(uuid),
  app_private.mkt_client_styles_check(), app_private.mkt_writing_settings_check(), app_private.mkt_client_style(uuid, text),
  app_private.mkt_platform_advertised(text) FROM PUBLIC, anon;
-- Row security on the root tables calls these as the signed-in person.
GRANT EXECUTE ON FUNCTION app_private.mkt_visible_clients(), app_private.mkt_client_visible(uuid), app_private.mkt_project_client(uuid),
  app_private.mkt_default_client(), app_private.mkt_default_identity() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.app_mkt_clients_me(), public.app_mkt_client_file(uuid), public.app_mkt_staff_candidates(),
  public.app_mkt_client_save(jsonb), public.app_mkt_identity_save(jsonb), public.app_mkt_client_staff_save(jsonb),
  public.app_mkt_project_save(jsonb), public.app_mkt_owner_move(jsonb), public.app_mkt_approval_path_save(uuid, text, jsonb),
  public.app_mkt_approval_state(text, uuid), public.app_mkt_approval_decide(text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_mkt_clients_me(), public.app_mkt_client_file(uuid), public.app_mkt_staff_candidates(),
  public.app_mkt_client_save(jsonb), public.app_mkt_identity_save(jsonb), public.app_mkt_client_staff_save(jsonb),
  public.app_mkt_project_save(jsonb), public.app_mkt_owner_move(jsonb), public.app_mkt_approval_path_save(uuid, text, jsonb),
  public.app_mkt_approval_state(text, uuid), public.app_mkt_approval_decide(text, uuid, text, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

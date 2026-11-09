-- Shared groundwork for the workspace build (owner, 2026-11-09, after the build plan
-- https://claude.ai/artifact/XswjJHnCv4WRV2FAmhAeTY, tab "Shared groundwork";
-- docs/shared-groundwork.md). What Procurement, Finance, Legal, HR and Property Management
-- stand on together:
--
-- * Four new workspace kinds, Procurement, Finance, Legal and HR (sort 33-36). Each row
--   makes its workspace with a Manager and a default Member role (20261102100000). Their
--   screens, keys and working roles come in each workspace's own migrations.
-- * A switch per workspace (app_workspace_switches). A workspace is on unless switched off;
--   when the workspace a handoff goes to is off, a named person records dated evidence.
-- * One shared list of outside parties (ruling 2): app_parties, one record per commercial
--   registration or VAT number, and app_party_bank. Procurement edits trade details
--   (procurement.suppliers.manage), Finance alone adds and verifies bank details
--   (finance.payees.bank, by a second person), and Finance may add a party while
--   Procurement is off.
-- * Handoffs between workspaces (app_handoffs, app_handoff_types, app_handoff_events): one
--   per source record, version and type, so a retry returns the same one; a frozen copy of
--   what was passed; status and answer. Only holders of the sending or receiving side's key
--   see one.
-- * Files: app_private.file_attachable (the caller uploaded the file or can already open it)
--   for every workspace's own attach guards, and the guard that closes the gap in
--   docs/files-access.md: a record save or a document link that names a file the caller
--   neither uploaded nor can open is refused (file_not_yours).
--
-- No grants on the new tables: browsers read and write only through the checked functions
-- below, which refuse with a stable code before the colon (src/lib/parties/errors.ts words
-- them). Additive and backward compatible: no existing table, function or row changes, and
-- no file a person can open today stops opening.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- the four workspaces
INSERT INTO public.app_workspace_kinds(kind, is_workspace, name_en, name_ar, icon, sort) VALUES
  ('procurement', true, 'Procurement', 'المشتريات', 'shopping-cart', 33),
  ('finance', true, 'Finance', 'المالية', 'landmark', 34),
  ('legal', true, 'Legal', 'الشؤون القانونية', 'scale', 35),
  ('hr', true, 'HR', 'الموارد البشرية', 'users', 36)
ON CONFLICT (kind) DO NOTHING;

-- The keys the shared party list needs. Each workspace's own migration adds the rest of its
-- keys and gives these to its working roles; the Manager holds them from here.
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('procurement.suppliers.view', 'procurement', false, false, 'See the shared list of suppliers', 'عرض قائمة الموردين المشتركة', 40),
 ('procurement.suppliers.manage', 'procurement', false, false, 'Add suppliers and edit their trade details', 'إضافة الموردين وتعديل بياناتهم التجارية', 41),
 ('finance.payees.view', 'finance', false, false, 'See payees on the shared list of outside parties', 'عرض المستفيدين في قائمة الأطراف الخارجية', 40),
 ('finance.payees.bank', 'finance', false, false, 'Add and verify payees'' bank details', 'إضافة الحسابات البنكية للمستفيدين والتحقق منها', 41)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, c.key, 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id
  JOIN public.app_permission_catalog c ON c.workspace_kind = w.kind
 WHERE r.key = 'manager'
   AND c.key IN ('procurement.suppliers.view', 'procurement.suppliers.manage', 'finance.payees.view', 'finance.payees.bank')
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- helpers
CREATE FUNCTION app_private.gw_today() RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT (now() AT TIME ZONE 'Asia/Riyadh')::date $$;

-- Rows of the logs below are never edited or removed.
CREATE FUNCTION app_private.gw_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'append_only: % keeps every row as written', TG_TABLE_NAME USING ERRCODE = 'WS409';
END $$;

-- Refusals carry a stable code before the colon.
CREATE FUNCTION app_private.gw_signed_in() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  RETURN me;
END $$;

-- ---------------------------------------------------------------- workspace switches
CREATE TABLE public.app_workspace_switches (
  kind text PRIMARY KEY REFERENCES public.app_workspace_kinds(kind),
  enabled boolean NOT NULL,
  reason text CHECK (char_length(reason) <= 500),
  changed_by uuid REFERENCES public.users(id),
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.app_workspace_switch_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL REFERENCES public.app_workspace_kinds(kind),
  enabled boolean NOT NULL,
  reason text,
  changed_by uuid REFERENCES public.users(id),
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER app_workspace_switch_log_append_only BEFORE UPDATE OR DELETE ON public.app_workspace_switch_log
  FOR EACH ROW EXECUTE FUNCTION app_private.gw_append_only();

-- Is a workspace on? It exists and nobody switched it off.
CREATE FUNCTION app_private.workspace_on(p_kind text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_workspaces w WHERE w.kind = p_kind)
     AND coalesce((SELECT s.enabled FROM public.app_workspace_switches s WHERE s.kind = p_kind), true) $$;

-- Switching is a setting of that workspace: its own settings function checks its own key
-- and calls this. Switching off needs a reason.
CREATE FUNCTION app_private.workspace_enabled_set(p_kind text, p_on boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); why text := nullif(btrim(p_reason), '');
BEGIN
  IF p_on IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_workspaces w WHERE w.kind = p_kind) THEN
    RAISE EXCEPTION 'workspace_unknown: %', p_kind USING ERRCODE = 'WS404';
  END IF;
  IF NOT p_on AND why IS NULL THEN RAISE EXCEPTION 'reason_required: Say why the workspace is switched off' USING ERRCODE = 'WS422'; END IF;
  IF app_private.workspace_on(p_kind) = p_on THEN RETURN jsonb_build_object('kind', p_kind, 'enabled', p_on, 'changed', false); END IF;
  INSERT INTO public.app_workspace_switches(kind, enabled, reason, changed_by, changed_at)
  VALUES (p_kind, p_on, why, me, now())
  ON CONFLICT (kind) DO UPDATE SET enabled = EXCLUDED.enabled, reason = EXCLUDED.reason,
    changed_by = EXCLUDED.changed_by, changed_at = EXCLUDED.changed_at;
  INSERT INTO public.app_workspace_switch_log(kind, enabled, reason, changed_by) VALUES (p_kind, p_on, why, me);
  RETURN jsonb_build_object('kind', p_kind, 'enabled', p_on, 'changed', true);
END $$;

-- Which workspaces are on, for any signed-in person (screens say "Finance is off").
CREATE FUNCTION public.app_workspace_switches() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.gw_signed_in();
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', w.kind, 'enabled', app_private.workspace_on(w.kind),
      'reason', s.reason, 'changed_at', s.changed_at) ORDER BY k.sort), '[]'::jsonb)
    FROM public.app_workspaces w JOIN public.app_workspace_kinds k ON k.kind = w.kind
    LEFT JOIN public.app_workspace_switches s ON s.kind = w.kind);
END $$;

-- ---------------------------------------------------------------- files
-- Could the caller open this file right now? The live read rules of public.files decide,
-- read from the catalogue so a later migration's new or changed rule counts at once. A rule
-- may look up another protected table (a file follows the records it is attached to): such a
-- table is read through its own rules for the same person, as the database does for a
-- signed-in query, so this is true exactly when the person's own SELECT would find the file.
-- (Functions run as their owner skip row security, so the rules are applied by hand.)

-- The read rules of one public table for signed-in people, as one condition: any permissive
-- rule and every restrictive one. Tables those rules look up are wrapped the same way, to a
-- depth; deeper than that nothing is seen (fail closed).
CREATE FUNCTION app_private.rls_filter(p_table text, p_depth integer) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE rls boolean; permissive text; restrictive text;
BEGIN
  SELECT c.relrowsecurity INTO rls FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname = p_table AND c.relkind IN ('r', 'p');
  IF rls IS NULL OR p_depth < 1 THEN RETURN 'false'; END IF;
  IF NOT rls THEN RETURN 'true'; END IF;
  SELECT string_agg('(' || app_private.rls_expand(p.qual, p_depth - 1) || ')', ' OR ') FILTER (WHERE p.permissive = 'PERMISSIVE'),
         string_agg('(' || app_private.rls_expand(p.qual, p_depth - 1) || ')', ' AND ') FILTER (WHERE p.permissive = 'RESTRICTIVE')
    INTO permissive, restrictive
    FROM pg_catalog.pg_policies p
   WHERE p.schemaname = 'public' AND p.tablename = p_table AND p.cmd IN ('SELECT', 'ALL') AND p.qual IS NOT NULL
     AND p.roles && ARRAY['authenticated', 'public']::name[];
  RETURN '(' || coalesce(permissive, 'false') || ') AND (' || coalesce(restrictive, 'true') || ')';
END $$;

-- Every protected public table a rule's text reads FROM or JOINs becomes that table filtered by
-- its own rules ("FROM records r" -> "FROM (SELECT * FROM ONLY public.records WHERE ...) r").
CREATE FUNCTION app_private.rls_expand(p_sql text, p_depth integer) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t text; s text := p_sql; f text;
BEGIN
  IF p_sql IS NULL THEN RETURN NULL; END IF;
  FOR t IN SELECT DISTINCT m.x[2] FROM regexp_matches(p_sql, '(?:FROM|JOIN)\s+(public\.)?([a-z_][a-z0-9_]*)\M', 'g') AS m(x)
             JOIN pg_catalog.pg_class c ON c.relname = m.x[2] AND c.relkind IN ('r', 'p') AND c.relrowsecurity
             JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public' LOOP
    f := replace(app_private.rls_filter(t, p_depth), '\', '\\');
    -- No alias after the table: the subquery takes the table's own name.
    s := regexp_replace(s, '(FROM|JOIN)\s+(public\.)?' || t
        || '(?=\s+(WHERE|JOIN|LEFT|RIGHT|INNER|FULL|CROSS|ON|GROUP|ORDER|LIMIT|UNION|EXCEPT|INTERSECT)\M|\s*[),]|\s*$)',
      '\1 (SELECT * FROM ONLY public.' || t || ' WHERE ' || f || ') ' || t, 'g');
    s := regexp_replace(s, '(FROM|JOIN)\s+(public\.)?' || t || '\M', '\1 (SELECT * FROM ONLY public.' || t || ' WHERE ' || f || ')', 'g');
  END LOOP;
  RETURN s;
END $$;

CREATE FUNCTION app_private.file_visible_now(p_file uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ok boolean;
BEGIN
  IF p_file IS NULL OR NOT EXISTS (SELECT 1 FROM public.files WHERE id = p_file) THEN RETURN false; END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.files WHERE files.id = $1 AND %s)', app_private.rls_filter('files', 3))
    INTO ok USING p_file;
  RETURN coalesce(ok, false);
EXCEPTION WHEN OTHERS THEN
  -- A rule that cannot be read this way counts as not visible: the attach is refused, never let through.
  RAISE WARNING 'file_visible_now(%): %', p_file, SQLERRM;
  RETURN false;
END $$;

-- May the caller put this file on something others will see? Yes when nobody is signed in
-- (imports, workers, the service role), for a system owner, for the file's uploader, and for
-- anyone who can already open it. Every workspace uses this in its own attach guards.
CREATE FUNCTION app_private.file_attachable(p_file uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid;
BEGIN
  IF p_file IS NULL OR auth.uid() IS NULL THEN RETURN true; END IF;
  me := app_private.app_user_id();
  IF me IS NULL THEN RETURN false; END IF;
  IF app_private.is_system_owner() THEN RETURN true; END IF;
  IF EXISTS (SELECT 1 FROM public.files f WHERE f.id = p_file AND f.uploaded_by_user_id = me) THEN RETURN true; END IF;
  RETURN app_private.file_visible_now(p_file);
END $$;

-- The files a record's file fields name, read the way file_links reads them
-- (file_link_field_occurrences_scoped): a file id, an object with an id, or a list of either.
CREATE FUNCTION app_private.record_named_files(p_model uuid, p_data jsonb) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH flds AS (
    SELECT fld->>'name' AS field
      FROM public.models m,
           LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(m.schema->'sections') = 'array' THEN m.schema->'sections' ELSE '[]'::jsonb END) sec,
           LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(sec->'fields') = 'array' THEN sec->'fields' ELSE '[]'::jsonb END) fld
     WHERE m.id = p_model AND m.is_hardcoded IS NOT TRUE
       AND fld->>'type' = ANY (public.file_link_candidate_types())
  ), raw AS (
    SELECT p_data->>f.field AS v FROM flds f WHERE jsonb_typeof(p_data->f.field) = 'string'
    UNION ALL
    SELECT p_data->f.field->>'id' FROM flds f
     WHERE jsonb_typeof(p_data->f.field) = 'object' AND coalesce(p_data->f.field->>'type', '') <> 'folder'
    UNION ALL
    SELECT CASE WHEN jsonb_typeof(e.val) = 'object' AND coalesce(e.val->>'type', '') <> 'folder' THEN e.val->>'id'
                WHEN jsonb_typeof(e.val) = 'string' THEN e.val #>> '{}' END
      FROM flds f,
           LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p_data->f.field) = 'array' THEN p_data->f.field ELSE '[]'::jsonb END) e(val)
  )
  SELECT DISTINCT raw.v::uuid FROM raw
   WHERE raw.v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND EXISTS (SELECT 1 FROM public.files fi WHERE fi.id = raw.v::uuid) $$;

-- A record save (any path: the record functions, row security, an import run by a person)
-- that names a file it did not name before must name one the person may attach. Runs after
-- the other BEFORE triggers, so it sees the data as it will be stored.
CREATE FUNCTION app_private.records_file_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f uuid;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.data IS NOT DISTINCT FROM NEW.data AND OLD.model_id IS NOT DISTINCT FROM NEW.model_id THEN RETURN NEW; END IF;
  IF app_private.is_system_owner() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    FOR f IN SELECT app_private.record_named_files(NEW.model_id, NEW.data) LOOP
      IF NOT app_private.file_attachable(f) THEN
        RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
      END IF;
    END LOOP;
  ELSE
    FOR f IN SELECT n FROM app_private.record_named_files(NEW.model_id, NEW.data) n
             EXCEPT SELECT o FROM app_private.record_named_files(OLD.model_id, OLD.data) o LOOP
      IF NOT app_private.file_attachable(f) THEN
        RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER zz_records_file_guard BEFORE INSERT OR UPDATE ON public.records
  FOR EACH ROW EXECUTE FUNCTION app_private.records_file_guard();

-- The same rule for a file linked to a record by hand (document_links).
CREATE FUNCTION app_private.document_links_file_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NEW.file_id IS NULL OR auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.file_id IS NOT DISTINCT FROM OLD.file_id THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.files f WHERE f.id = NEW.file_id) OR app_private.file_attachable(NEW.file_id) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
END $$;
DO $$ BEGIN
  IF to_regclass('public.document_links') IS NOT NULL THEN
    CREATE TRIGGER zz_document_links_file_guard BEFORE INSERT OR UPDATE OF file_id ON public.document_links
      FOR EACH ROW EXECUTE FUNCTION app_private.document_links_file_guard();
  END IF;
END $$;

-- ---------------------------------------------------------------- outside parties
CREATE TABLE public.app_parties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL DEFAULT 'company' CHECK (kind IN ('company', 'person')),
  name_ar text CHECK (char_length(name_ar) <= 200),
  name_en text CHECK (char_length(name_en) <= 200),
  -- Commercial registration: 10 digits. VAT number: 15 digits, first and last 3.
  cr_number text CHECK (cr_number ~ '^[0-9]{10}$'),
  vat_number text CHECK (vat_number ~ '^3[0-9]{13}3$'),
  email text CHECK (char_length(email) <= 200),
  phone text CHECK (phone ~ '^[0-9]{8,16}$'),
  city text CHECK (char_length(city) <= 120),
  address text CHECK (char_length(address) <= 500),
  -- Procurement's trade details (categories, lead time, supplier status...). Procurement
  -- decides what goes inside; only procurement.suppliers.manage writes it.
  trade jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(trade) = 'object'),
  notes text CHECK (char_length(notes) <= 2000),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  version integer NOT NULL DEFAULT 1,
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 120),
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_parties_named CHECK (coalesce(btrim(name_ar), '') <> '' OR coalesce(btrim(name_en), '') <> '')
);
-- One record per commercial registration and per VAT number, archived ones included.
CREATE UNIQUE INDEX app_parties_cr ON public.app_parties(cr_number) WHERE cr_number IS NOT NULL;
CREATE UNIQUE INDEX app_parties_vat ON public.app_parties(vat_number) WHERE vat_number IS NOT NULL;
CREATE UNIQUE INDEX app_parties_request ON public.app_parties(created_by, request_key) WHERE request_key IS NOT NULL;

CREATE TABLE public.app_party_bank (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  party_id uuid NOT NULL REFERENCES public.app_parties(id),
  bank_name text NOT NULL CHECK (char_length(btrim(bank_name)) BETWEEN 1 AND 120),
  iban text NOT NULL CHECK (iban ~ '^SA[0-9]{22}$'),
  account_name text NOT NULL CHECK (char_length(btrim(account_name)) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'retired')),
  entered_by uuid NOT NULL REFERENCES public.users(id),
  entered_at timestamptz NOT NULL DEFAULT now(),
  -- A second person verifies; the one who typed it never does.
  verified_by uuid REFERENCES public.users(id),
  verified_at timestamptz,
  evidence_file_id uuid,
  retired_by uuid REFERENCES public.users(id),
  retired_at timestamptz,
  retire_reason text CHECK (char_length(retire_reason) <= 500),
  CONSTRAINT app_party_bank_four_eyes CHECK (verified_by IS NULL OR verified_by <> entered_by),
  CONSTRAINT app_party_bank_verified CHECK ((status = 'verified') = (verified_by IS NOT NULL AND retired_at IS NULL) OR status = 'retired')
);
-- An account is entered once per party; a change of account is a new row and a retirement.
CREATE UNIQUE INDEX app_party_bank_live ON public.app_party_bank(party_id, iban) WHERE status <> 'retired';
CREATE INDEX app_party_bank_party ON public.app_party_bank(party_id);

CREATE TABLE public.app_party_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  party_id uuid NOT NULL REFERENCES public.app_parties(id),
  entity text NOT NULL CHECK (entity IN ('party', 'bank')),
  entity_id uuid NOT NULL,
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text,
  actor uuid REFERENCES public.users(id),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_party_log_party ON public.app_party_log(party_id, at DESC);
CREATE TRIGGER app_party_log_append_only BEFORE UPDATE OR DELETE ON public.app_party_log
  FOR EACH ROW EXECUTE FUNCTION app_private.gw_append_only();

-- The standard check of a Saudi IBAN (ISO 13616, modulo 97), so a mistyped digit is caught.
CREATE FUNCTION app_private.iban_valid(p_iban text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE s text; d text := ''; c text; r int := 0; i int;
BEGIN
  IF p_iban IS NULL OR p_iban !~ '^SA[0-9]{22}$' THEN RETURN false; END IF;
  s := substr(p_iban, 5) || substr(p_iban, 1, 4);
  FOR i IN 1 .. length(s) LOOP
    c := substr(s, i, 1);
    d := d || CASE WHEN c ~ '[0-9]' THEN c ELSE (ascii(c) - 55)::text END;
  END LOOP;
  FOR i IN 1 .. length(d) LOOP r := (r * 10 + substr(d, i, 1)::int) % 97; END LOOP;
  RETURN r = 1;
END $$;

-- A name as people search for it: no case, marks, spaces or punctuation; Arabic letter forms
-- unified; a leading «ال» and common company words dropped.
CREATE FUNCTION app_private.party_name_key(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT nullif(regexp_replace(
           regexp_replace(
             regexp_replace(
               regexp_replace(
                 regexp_replace(translate(lower(coalesce(p, '')), 'أإآٱةىـ', 'ااااهي'), '[' || chr(1611) || '-' || chr(1618) || chr(1648) || ']', '', 'g'),
               '[^a-z0-9' || chr(1569) || '-' || chr(1610) || ']+', ' ', 'g'),
             '(^| )(شركه|مؤسسه|company|co|est|establishment|ltd|llc|the)(?= |$)', '\1', 'g'),
           '(^| )ال', '\1', 'g'),
         ' ', '', 'g'), '') $$;

CREATE FUNCTION app_private.party_reader() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.has('procurement', 'procurement.suppliers.view') OR app_private.has('procurement', 'procurement.suppliers.manage')
      OR app_private.has('finance', 'finance.payees.view') OR app_private.has('finance', 'finance.payees.bank') $$;

-- Identity fields (names, numbers, contact): Procurement's supplier managers, or Finance's
-- bank holders while Procurement is off.
CREATE FUNCTION app_private.party_identity_editor() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.has('procurement', 'procurement.suppliers.manage')
      OR (app_private.has('finance', 'finance.payees.bank') AND NOT app_private.workspace_on('procurement')) $$;

CREATE FUNCTION app_private.party_log(p_party uuid, p_entity text, p_entity_id uuid, p_action text,
  p_details jsonb DEFAULT '{}'::jsonb, p_reason text DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  INSERT INTO public.app_party_log(party_id, entity, entity_id, action, details, reason, actor)
  VALUES (p_party, p_entity, p_entity_id, p_action, coalesce(p_details, '{}'::jsonb), p_reason, app_private.app_user_id()) $$;

CREATE FUNCTION app_private.person_json(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN p_user IS NULL THEN NULL ELSE
    (SELECT jsonb_build_object('id', u.id, 'name', u.name_ar, 'name_en', u.name_en) FROM public.users u WHERE u.id = p_user) END $$;

CREATE FUNCTION app_private.party_bank_json(b public.app_party_bank, p_full boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', b.id, 'bank_name', b.bank_name, 'account_name', b.account_name,
    'iban', CASE WHEN p_full THEN b.iban ELSE left(b.iban, 4) || ' •••• ' || right(b.iban, 4) END,
    'iban_masked', NOT p_full, 'status', b.status,
    'entered_by', app_private.person_json(b.entered_by), 'entered_at', b.entered_at,
    'verified_by', app_private.person_json(b.verified_by), 'verified_at', b.verified_at,
    'evidence_file_id', CASE WHEN p_full THEN b.evidence_file_id END,
    'retired_at', b.retired_at, 'retire_reason', b.retire_reason) $$;

CREATE FUNCTION app_private.party_json(p public.app_parties, p_detail boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE full_bank boolean := app_private.has('finance', 'finance.payees.bank'); j jsonb;
BEGIN
  j := jsonb_build_object('id', p.id, 'kind', p.kind, 'name_ar', p.name_ar, 'name_en', p.name_en,
    'cr_number', p.cr_number, 'vat_number', p.vat_number, 'email', p.email, 'phone', p.phone,
    'city', p.city, 'address', p.address, 'trade', p.trade, 'status', p.status, 'version', p.version,
    'has_verified_bank', EXISTS (SELECT 1 FROM public.app_party_bank b WHERE b.party_id = p.id AND b.status = 'verified'),
    'updated_at', p.updated_at);
  IF p_detail THEN
    j := j || jsonb_build_object('notes', p.notes,
      'created_by', app_private.person_json(p.created_by), 'created_at', p.created_at,
      'updated_by', app_private.person_json(p.updated_by),
      'bank', coalesce((SELECT jsonb_agg(app_private.party_bank_json(b, full_bank) ORDER BY (b.status = 'retired'), b.entered_at DESC)
                          FROM public.app_party_bank b WHERE b.party_id = p.id), '[]'::jsonb),
      'can', jsonb_build_object('edit', app_private.party_identity_editor(),
        'trade', app_private.has('procurement', 'procurement.suppliers.manage'),
        'bank', full_bank));
  END IF;
  RETURN j;
END $$;

-- For other workspaces' checked functions (not callable from browsers).
CREATE FUNCTION app_private.party_exists(p_party uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_parties p WHERE p.id = p_party AND p.status = 'active') $$;
CREATE FUNCTION app_private.party_label(p_party uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', p.id, 'name_ar', p.name_ar, 'name_en', p.name_en, 'cr_number', p.cr_number,
    'vat_number', p.vat_number, 'status', p.status) FROM public.app_parties p WHERE p.id = p_party $$;
-- The verified account a payment would go to (Finance decides who may see it).
CREATE FUNCTION app_private.party_verified_bank(p_party uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', b.id, 'bank_name', b.bank_name, 'iban', b.iban, 'account_name', b.account_name, 'verified_at', b.verified_at)
    FROM public.app_party_bank b WHERE b.party_id = p_party AND b.status = 'verified' ORDER BY b.verified_at DESC LIMIT 1 $$;

CREATE FUNCTION public.app_parties_list(p_search text DEFAULT NULL, p_include_archived boolean DEFAULT false, p_limit integer DEFAULT 200)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE q text := nullif(btrim(p_search), ''); k text := app_private.party_name_key(p_search);
BEGIN
  PERFORM app_private.gw_signed_in();
  IF NOT app_private.party_reader() THEN RAISE EXCEPTION 'permission_required: procurement.suppliers.view' USING ERRCODE = 'WS403'; END IF;
  RETURN jsonb_build_object(
    'parties', coalesce((SELECT jsonb_agg(app_private.party_json(p) ORDER BY coalesce(p.name_ar, p.name_en))
      FROM (SELECT * FROM public.app_parties p
             WHERE (p_include_archived OR p.status = 'active')
               AND (q IS NULL OR p.cr_number = regexp_replace(q, '\D', '', 'g') OR p.vat_number = regexp_replace(q, '\D', '', 'g')
                    OR p.name_ar ILIKE '%' || q || '%' OR p.name_en ILIKE '%' || q || '%'
                    OR (k IS NOT NULL AND (position(k IN coalesce(app_private.party_name_key(p.name_ar), '')) > 0
                                        OR position(k IN coalesce(app_private.party_name_key(p.name_en), '')) > 0)))
             ORDER BY coalesce(p.name_ar, p.name_en) LIMIT least(greatest(coalesce(p_limit, 200), 1), 500)) p), '[]'::jsonb),
    'can', jsonb_build_object('create', app_private.party_identity_editor(),
      'trade', app_private.has('procurement', 'procurement.suppliers.manage'),
      'bank', app_private.has('finance', 'finance.payees.bank')));
END $$;

CREATE FUNCTION public.app_party_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p public.app_parties;
BEGIN
  PERFORM app_private.gw_signed_in();
  IF NOT app_private.party_reader() THEN RAISE EXCEPTION 'permission_required: procurement.suppliers.view' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO p FROM public.app_parties WHERE id = p_id;
  IF p.id IS NULL THEN RAISE EXCEPTION 'not_found: party' USING ERRCODE = 'WS404'; END IF;
  RETURN app_private.party_json(p, true) || jsonb_build_object('history',
    coalesce((SELECT jsonb_agg(jsonb_build_object('at', l.at, 'entity', l.entity, 'action', l.action, 'details', l.details,
        'reason', l.reason, 'by', app_private.person_json(l.actor)) ORDER BY l.at DESC, l.id DESC)
      FROM (SELECT * FROM public.app_party_log l WHERE l.party_id = p.id ORDER BY l.at DESC, l.id DESC LIMIT 100) l), '[]'::jsonb));
END $$;

-- Likely matches before a party is added: the same registration or VAT number (which the
-- save refuses), or a name that reads the same (which only warns: never merged).
CREATE FUNCTION public.app_party_similar(p_name_ar text DEFAULT NULL, p_name_en text DEFAULT NULL,
  p_cr text DEFAULT NULL, p_vat text DEFAULT NULL, p_exclude uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cr text := nullif(regexp_replace(coalesce(p_cr, ''), '\D', '', 'g'), '');
  vat text := nullif(regexp_replace(coalesce(p_vat, ''), '\D', '', 'g'), '');
  ka text := app_private.party_name_key(p_name_ar); ke text := app_private.party_name_key(p_name_en);
BEGIN
  PERFORM app_private.gw_signed_in();
  IF NOT (app_private.party_reader() OR app_private.party_identity_editor()) THEN
    RAISE EXCEPTION 'permission_required: procurement.suppliers.view' USING ERRCODE = 'WS403';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(m ORDER BY m->>'reason', m->>'name_ar') FROM (
    SELECT jsonb_build_object('id', p.id, 'name_ar', p.name_ar, 'name_en', p.name_en, 'cr_number', p.cr_number,
      'vat_number', p.vat_number, 'status', p.status,
      'reason', CASE WHEN cr IS NOT NULL AND p.cr_number = cr THEN 'cr' WHEN vat IS NOT NULL AND p.vat_number = vat THEN 'vat' ELSE 'name' END) AS m
      FROM public.app_parties p
     WHERE p.id IS DISTINCT FROM p_exclude
       AND ((cr IS NOT NULL AND p.cr_number = cr) OR (vat IS NOT NULL AND p.vat_number = vat)
            OR (length(ka) >= 3 AND (app_private.party_name_key(p.name_ar) = ka OR app_private.party_name_key(p.name_en) = ka
                OR (length(ka) >= 5 AND (position(ka IN coalesce(app_private.party_name_key(p.name_ar), '')) > 0
                                       OR position(coalesce(app_private.party_name_key(p.name_ar), '#') IN ka) > 0))))
            OR (length(ke) >= 3 AND (app_private.party_name_key(p.name_en) = ke OR app_private.party_name_key(p.name_ar) = ke
                OR (length(ke) >= 5 AND (position(ke IN coalesce(app_private.party_name_key(p.name_en), '')) > 0
                                       OR position(coalesce(app_private.party_name_key(p.name_en), '#') IN ke) > 0)))))
     LIMIT 20) x), '[]'::jsonb);
END $$;

-- Add (p_id null) or change a party. p_fields holds only what changes. A repeated add with the
-- same request key returns the first result; a change names the version it was read at.
CREATE FUNCTION public.app_party_save(p_id uuid, p_version integer, p_fields jsonb, p_request_key text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); f jsonb := coalesce(p_fields, '{}'::jsonb); p public.app_parties; old public.app_parties;
  k text; identity_keys text[] := ARRAY['kind','name_ar','name_en','cr_number','vat_number','email','phone','city','address','notes','status'];
  changed jsonb := '{}'::jsonb; dup uuid; rk text := nullif(btrim(p_request_key), '');
BEGIN
  IF jsonb_typeof(f) <> 'object' THEN RAISE EXCEPTION 'invalid_fields: an object is expected' USING ERRCODE = 'WS422'; END IF;
  FOR k IN SELECT jsonb_object_keys(f) LOOP
    IF NOT (k = ANY (identity_keys) OR k = 'trade') THEN RAISE EXCEPTION 'unknown_field: %', k USING ERRCODE = 'WS422'; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(f) x WHERE x = ANY (identity_keys)) OR p_id IS NULL THEN
    IF NOT app_private.party_identity_editor() THEN RAISE EXCEPTION 'permission_required: procurement.suppliers.manage' USING ERRCODE = 'WS403'; END IF;
  END IF;
  IF f ? 'trade' THEN
    IF NOT app_private.has('procurement', 'procurement.suppliers.manage') THEN
      RAISE EXCEPTION 'permission_required: procurement.suppliers.manage' USING ERRCODE = 'WS403';
    END IF;
    IF jsonb_typeof(f->'trade') <> 'object' THEN RAISE EXCEPTION 'invalid_trade: an object is expected' USING ERRCODE = 'WS422'; END IF;
  END IF;
  -- Numbers are kept as digits only; empty text clears a field.
  FOREACH k IN ARRAY ARRAY['name_ar','name_en','email','city','address','notes'] LOOP
    IF f ? k THEN f := jsonb_set(f, ARRAY[k], coalesce(to_jsonb(nullif(btrim(f->>k), '')), 'null'::jsonb)); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['cr_number','vat_number','phone'] LOOP
    IF f ? k THEN f := jsonb_set(f, ARRAY[k], coalesce(to_jsonb(nullif(regexp_replace(coalesce(f->>k, ''), '\D', '', 'g'), '')), 'null'::jsonb)); END IF;
  END LOOP;
  IF f->>'cr_number' IS NOT NULL AND f->>'cr_number' !~ '^[0-9]{10}$' THEN RAISE EXCEPTION 'cr_invalid: 10 digits' USING ERRCODE = 'WS422'; END IF;
  IF f->>'vat_number' IS NOT NULL AND f->>'vat_number' !~ '^3[0-9]{13}3$' THEN RAISE EXCEPTION 'vat_invalid: 15 digits, first and last 3' USING ERRCODE = 'WS422'; END IF;
  IF f->>'phone' IS NOT NULL AND f->>'phone' !~ '^[0-9]{8,16}$' THEN RAISE EXCEPTION 'phone_invalid' USING ERRCODE = 'WS422'; END IF;
  IF f ? 'kind' AND f->>'kind' NOT IN ('company', 'person') THEN RAISE EXCEPTION 'invalid_kind: %', f->>'kind' USING ERRCODE = 'WS422'; END IF;
  IF f ? 'status' AND f->>'status' NOT IN ('active', 'archived') THEN RAISE EXCEPTION 'invalid_status: %', f->>'status' USING ERRCODE = 'WS422'; END IF;

  IF p_id IS NULL THEN
    IF rk IS NOT NULL THEN
      SELECT * INTO p FROM public.app_parties WHERE created_by = me AND request_key = rk;
      IF p.id IS NOT NULL THEN RETURN app_private.party_json(p, true) || jsonb_build_object('repeated', true, 'similar', '[]'::jsonb); END IF;
    END IF;
    IF coalesce(f->>'name_ar', f->>'name_en') IS NULL THEN RAISE EXCEPTION 'name_required: an Arabic or English name' USING ERRCODE = 'WS422'; END IF;
    SELECT id INTO dup FROM public.app_parties WHERE cr_number = f->>'cr_number';
    IF dup IS NOT NULL THEN RAISE EXCEPTION 'party_duplicate_cr: %', dup USING ERRCODE = 'WS409'; END IF;
    SELECT id INTO dup FROM public.app_parties WHERE vat_number = f->>'vat_number';
    IF dup IS NOT NULL THEN RAISE EXCEPTION 'party_duplicate_vat: %', dup USING ERRCODE = 'WS409'; END IF;
    INSERT INTO public.app_parties(kind, name_ar, name_en, cr_number, vat_number, email, phone, city, address, notes, trade, status,
      request_key, created_by, updated_by)
    VALUES (coalesce(f->>'kind', 'company'), f->>'name_ar', f->>'name_en', f->>'cr_number', f->>'vat_number', f->>'email', f->>'phone',
      f->>'city', f->>'address', f->>'notes', coalesce(f->'trade', '{}'::jsonb), coalesce(f->>'status', 'active'), rk, me, me)
    RETURNING * INTO p;
    PERFORM app_private.party_log(p.id, 'party', p.id, 'created', f - 'notes');
    RETURN app_private.party_json(p, true) || jsonb_build_object('repeated', false,
      'similar', public.app_party_similar(p.name_ar, p.name_en, NULL, NULL, p.id));
  END IF;

  SELECT * INTO old FROM public.app_parties WHERE id = p_id FOR UPDATE;
  IF old.id IS NULL THEN RAISE EXCEPTION 'not_found: party' USING ERRCODE = 'WS404'; END IF;
  IF p_version IS DISTINCT FROM old.version THEN RAISE EXCEPTION 'stale_version: read it again' USING ERRCODE = 'WS409'; END IF;
  IF f ? 'cr_number' AND f->>'cr_number' IS DISTINCT FROM old.cr_number THEN
    SELECT id INTO dup FROM public.app_parties WHERE cr_number = f->>'cr_number' AND id <> p_id;
    IF dup IS NOT NULL THEN RAISE EXCEPTION 'party_duplicate_cr: %', dup USING ERRCODE = 'WS409'; END IF;
  END IF;
  IF f ? 'vat_number' AND f->>'vat_number' IS DISTINCT FROM old.vat_number THEN
    SELECT id INTO dup FROM public.app_parties WHERE vat_number = f->>'vat_number' AND id <> p_id;
    IF dup IS NOT NULL THEN RAISE EXCEPTION 'party_duplicate_vat: %', dup USING ERRCODE = 'WS409'; END IF;
  END IF;
  UPDATE public.app_parties SET
    kind = CASE WHEN f ? 'kind' THEN f->>'kind' ELSE kind END,
    name_ar = CASE WHEN f ? 'name_ar' THEN f->>'name_ar' ELSE name_ar END,
    name_en = CASE WHEN f ? 'name_en' THEN f->>'name_en' ELSE name_en END,
    cr_number = CASE WHEN f ? 'cr_number' THEN f->>'cr_number' ELSE cr_number END,
    vat_number = CASE WHEN f ? 'vat_number' THEN f->>'vat_number' ELSE vat_number END,
    email = CASE WHEN f ? 'email' THEN f->>'email' ELSE email END,
    phone = CASE WHEN f ? 'phone' THEN f->>'phone' ELSE phone END,
    city = CASE WHEN f ? 'city' THEN f->>'city' ELSE city END,
    address = CASE WHEN f ? 'address' THEN f->>'address' ELSE address END,
    notes = CASE WHEN f ? 'notes' THEN f->>'notes' ELSE notes END,
    trade = CASE WHEN f ? 'trade' THEN f->'trade' ELSE trade END,
    status = CASE WHEN f ? 'status' THEN f->>'status' ELSE status END,
    version = version + 1, updated_by = me, updated_at = now()
  WHERE id = p_id RETURNING * INTO p;
  SELECT coalesce(jsonb_object_agg(x.key, jsonb_build_object('from', to_jsonb(old)->x.key, 'to', to_jsonb(p)->x.key)), '{}'::jsonb) INTO changed
    FROM jsonb_object_keys(f) x(key) WHERE to_jsonb(old)->x.key IS DISTINCT FROM to_jsonb(p)->x.key;
  IF changed <> '{}'::jsonb THEN
    PERFORM app_private.party_log(p.id, 'party', p.id, CASE WHEN changed ? 'status' THEN 'status_' || p.status ELSE 'updated' END, changed);
  END IF;
  RETURN app_private.party_json(p, true) || jsonb_build_object('repeated', false,
    'similar', CASE WHEN changed ?| ARRAY['name_ar','name_en'] THEN public.app_party_similar(p.name_ar, p.name_en, NULL, NULL, p.id) ELSE '[]'::jsonb END);
END $$;

-- Bank details: entered by a holder of finance.payees.bank, verified by another one, never
-- edited in place (a change is a new account and the old one retired).
CREATE FUNCTION public.app_party_bank_save(p_party uuid, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); f jsonb := coalesce(p_fields, '{}'::jsonb); b public.app_party_bank;
  v_iban text := upper(regexp_replace(coalesce(p_fields->>'iban', ''), '\s', '', 'g'));
BEGIN
  IF NOT app_private.has('finance', 'finance.payees.bank') THEN RAISE EXCEPTION 'permission_required: finance.payees.bank' USING ERRCODE = 'WS403'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_parties p WHERE p.id = p_party) THEN RAISE EXCEPTION 'not_found: party' USING ERRCODE = 'WS404'; END IF;
  IF NOT app_private.iban_valid(v_iban) THEN RAISE EXCEPTION 'iban_invalid: a Saudi IBAN is SA and 22 digits' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(btrim(f->>'bank_name'), '') = '' OR coalesce(btrim(f->>'account_name'), '') = '' THEN
    RAISE EXCEPTION 'bank_fields_required: bank and account name' USING ERRCODE = 'WS422';
  END IF;
  SELECT * INTO b FROM public.app_party_bank x WHERE x.party_id = p_party AND x.iban = v_iban AND x.status <> 'retired';
  IF b.id IS NOT NULL THEN RETURN app_private.party_bank_json(b, true) || jsonb_build_object('repeated', true); END IF;
  INSERT INTO public.app_party_bank(party_id, bank_name, iban, account_name, entered_by)
  VALUES (p_party, btrim(f->>'bank_name'), v_iban, btrim(f->>'account_name'), me) RETURNING * INTO b;
  PERFORM app_private.party_log(p_party, 'bank', b.id, 'bank_added',
    jsonb_build_object('bank_name', b.bank_name, 'iban_last4', right(b.iban, 4), 'account_name', b.account_name));
  RETURN app_private.party_bank_json(b, true) || jsonb_build_object('repeated', false);
END $$;

CREATE FUNCTION public.app_party_bank_verify(p_id uuid, p_evidence_file_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); b public.app_party_bank;
BEGIN
  IF NOT app_private.has('finance', 'finance.payees.bank') THEN RAISE EXCEPTION 'permission_required: finance.payees.bank' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO b FROM public.app_party_bank WHERE id = p_id FOR UPDATE;
  IF b.id IS NULL THEN RAISE EXCEPTION 'not_found: bank account' USING ERRCODE = 'WS404'; END IF;
  IF b.status = 'verified' THEN RETURN app_private.party_bank_json(b, true) || jsonb_build_object('repeated', true); END IF;
  IF b.status <> 'pending' THEN RAISE EXCEPTION 'bank_retired: this account was retired' USING ERRCODE = 'WS409'; END IF;
  IF b.entered_by = me THEN RAISE EXCEPTION 'four_eyes_required: someone other than the person who entered it verifies' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.file_attachable(p_evidence_file_id) THEN
    RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
  END IF;
  UPDATE public.app_party_bank SET status = 'verified', verified_by = me, verified_at = now(), evidence_file_id = p_evidence_file_id
   WHERE id = p_id RETURNING * INTO b;
  PERFORM app_private.party_log(b.party_id, 'bank', b.id, 'bank_verified', jsonb_build_object('iban_last4', right(b.iban, 4), 'evidence_file_id', p_evidence_file_id));
  RETURN app_private.party_bank_json(b, true) || jsonb_build_object('repeated', false);
END $$;

CREATE FUNCTION public.app_party_bank_retire(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); b public.app_party_bank; why text := nullif(btrim(p_reason), '');
BEGIN
  IF NOT app_private.has('finance', 'finance.payees.bank') THEN RAISE EXCEPTION 'permission_required: finance.payees.bank' USING ERRCODE = 'WS403'; END IF;
  IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Say why the account is retired' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO b FROM public.app_party_bank WHERE id = p_id FOR UPDATE;
  IF b.id IS NULL THEN RAISE EXCEPTION 'not_found: bank account' USING ERRCODE = 'WS404'; END IF;
  IF b.status = 'retired' THEN RETURN app_private.party_bank_json(b, true) || jsonb_build_object('repeated', true); END IF;
  UPDATE public.app_party_bank SET status = 'retired', retired_by = me, retired_at = now(), retire_reason = why
   WHERE id = p_id RETURNING * INTO b;
  PERFORM app_private.party_log(b.party_id, 'bank', b.id, 'bank_retired', jsonb_build_object('iban_last4', right(b.iban, 4)), why);
  RETURN app_private.party_bank_json(b, true) || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- handoffs
CREATE TABLE public.app_handoff_types (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{2,60}$'),
  from_kind text NOT NULL REFERENCES public.app_workspace_kinds(kind),
  to_kind text NOT NULL REFERENCES public.app_workspace_kinds(kind),
  -- Who sees the handoff on each side, and who records dated evidence when the receiving
  -- workspace is off (a key of the sending workspace).
  from_key text NOT NULL CHECK (from_key ~ '^[a-z_]+(\.[a-z_]+)+$'),
  to_key text NOT NULL CHECK (to_key ~ '^[a-z_]+(\.[a-z_]+)+$'),
  manual_key text NOT NULL CHECK (manual_key ~ '^[a-z_]+(\.[a-z_]+)+$'),
  label_en text NOT NULL CHECK (char_length(label_en) BETWEEN 1 AND 120),
  label_ar text NOT NULL CHECK (char_length(label_ar) BETWEEN 1 AND 120),
  sort integer NOT NULL DEFAULT 100
);
-- The handoffs of the build plan. The keys are the workspaces' own (their migrations add
-- them); until a key exists nobody but a system owner holds it.
INSERT INTO public.app_handoff_types(key, from_kind, to_kind, from_key, to_key, manual_key, label_en, label_ar, sort) VALUES
 ('pm_repair_buying', 'property', 'procurement', 'pm.repairs.route', 'procurement.requests.view', 'pm.repairs.route',
  'Company-paid repair to buy', 'صيانة على حساب الشركة للشراء', 10),
 ('pm_repair_cost', 'property', 'finance', 'pm.repairs.route', 'finance.bills.view', 'pm.repairs.route',
  'Company-paid repair cost', 'تكلفة صيانة على حساب الشركة', 20),
 ('pm_agreement_review', 'property', 'legal', 'pm.agreements.manage', 'legal.agreements.view', 'pm.agreements.approve',
  'Agreement for legal review', 'اتفاقية للمراجعة القانونية', 30),
 ('proc_funding', 'procurement', 'finance', 'procurement.orders.view', 'finance.reservations.decide', 'procurement.orders.issue',
  'Funding for a purchase order', 'تمويل أمر شراء', 40),
 ('proc_order_issued', 'procurement', 'finance', 'procurement.orders.view', 'finance.reservations.decide', 'procurement.orders.issue',
  'Issued purchase order to commit', 'أمر شراء صادر لتحويل الحجز إلى التزام', 45),
 ('proc_receipt', 'procurement', 'finance', 'procurement.orders.view', 'finance.bills.view', 'procurement.receiving.inspect',
  'Accepted delivery', 'استلام مقبول', 50),
 ('proc_legal', 'procurement', 'legal', 'procurement.orders.view', 'legal.agreements.view', 'procurement.orders.issue',
  'Order or supplier agreement for legal review', 'أمر شراء أو اتفاقية مورد للمراجعة القانونية', 60),
 ('legal_hold', 'legal', 'finance', 'legal.agreements.view', 'finance.bills.view', 'legal.clear',
  'Legal hold on a supplier or agreement', 'إيقاف قانوني على مورد أو اتفاقية', 70),
 ('hr_terms_review', 'hr', 'legal', 'hr.cases.manage', 'legal.agreements.view', 'hr.cases.manage',
  'Employment terms for legal review', 'شروط توظيف للمراجعة القانونية', 80),
 ('hr_access', 'hr', 'system', 'hr.cases.manage', 'users.invite', 'hr.cases.manage',
  'App access for a joiner or leaver', 'صلاحية دخول لموظف منضم أو مغادر', 90)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE public.app_handoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL REFERENCES public.app_handoff_types(key),
  source_table text NOT NULL CHECK (source_table ~ '^[a-z][a-z0-9_]{2,62}$'),
  source_id uuid NOT NULL,
  source_version integer NOT NULL CHECK (source_version >= 1),
  -- What was passed, frozen: the receiver works from this copy, never from the live row.
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  payload_sha256 text NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'answered', 'refused', 'withdrawn', 'superseded')),
  outcome text CHECK (char_length(outcome) BETWEEN 1 AND 60),
  answer jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(answer) = 'object'),
  -- The record the receiving workspace made from it (a request, a reservation, a review).
  target_table text CHECK (target_table ~ '^[a-z][a-z0-9_]{2,62}$'),
  target_id uuid,
  answered_mode text CHECK (answered_mode IN ('workspace', 'manual')),
  -- With the receiving workspace off: the named person, the date and what they saw.
  evidence_by uuid REFERENCES public.users(id),
  evidence_date date,
  evidence_note text CHECK (char_length(evidence_note) <= 2000),
  evidence_file_id uuid,
  refusal_code text CHECK (refusal_code ~ '^[a-z][a-z0-9_]{1,60}$'),
  reason text CHECK (char_length(reason) <= 2000),
  opened_by uuid REFERENCES public.users(id),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES public.users(id),
  closed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT app_handoffs_once UNIQUE (type, source_id, source_version),
  CONSTRAINT app_handoffs_manual CHECK (answered_mode IS DISTINCT FROM 'manual' OR (evidence_by IS NOT NULL AND evidence_date IS NOT NULL))
);
CREATE INDEX app_handoffs_open ON public.app_handoffs(type, status);
CREATE INDEX app_handoffs_source ON public.app_handoffs(source_id);
CREATE INDEX app_handoffs_target ON public.app_handoffs(target_id) WHERE target_id IS NOT NULL;

CREATE TABLE public.app_handoff_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  handoff_id uuid NOT NULL REFERENCES public.app_handoffs(id),
  action text NOT NULL,
  from_status text,
  to_status text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor uuid REFERENCES public.users(id),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_handoff_events_handoff ON public.app_handoff_events(handoff_id, at);
CREATE TRIGGER app_handoff_events_append_only BEFORE UPDATE OR DELETE ON public.app_handoff_events
  FOR EACH ROW EXECUTE FUNCTION app_private.gw_append_only();

CREATE FUNCTION app_private.handoff_event(h public.app_handoffs, p_action text, p_from text, p_details jsonb DEFAULT '{}'::jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  INSERT INTO public.app_handoff_events(handoff_id, action, from_status, to_status, details, actor)
  VALUES (h.id, p_action, p_from, h.status, coalesce(p_details, '{}'::jsonb), app_private.app_user_id()) $$;

-- A side holds its key; nobody signed in (a worker) passes; a system owner holds every key.
CREATE FUNCTION app_private.handoff_side(p_type text, p_side text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT auth.uid() IS NULL OR EXISTS (SELECT 1 FROM public.app_handoff_types t WHERE t.key = p_type
    AND CASE p_side WHEN 'from' THEN app_private.has(t.from_kind, t.from_key)
                    WHEN 'to' THEN app_private.has(t.to_kind, t.to_key)
                    WHEN 'manual' THEN app_private.has(t.from_kind, t.manual_key) ELSE false END) $$;

CREATE FUNCTION app_private.handoff_visible(p_type text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.is_system_owner() OR app_private.handoff_side(p_type, 'from') OR app_private.handoff_side(p_type, 'to') $$;

-- Sending (called by the sending workspace's checked function after its own checks). A
-- retry of the same source version returns the same handoff; the same version with other
-- content is refused, since a changed source must carry a new version; a newer version
-- supersedes the earlier ones still waiting.
CREATE FUNCTION app_private.handoff_open(p_type text, p_source_table text, p_source_id uuid, p_source_version integer, p_payload jsonb)
RETURNS public.app_handoffs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs; old public.app_handoffs; h_old public.app_handoffs; sha text; me uuid := app_private.app_user_id();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_handoff_types t WHERE t.key = p_type) THEN RAISE EXCEPTION 'handoff_type_unknown: %', p_type USING ERRCODE = 'WS422'; END IF;
  IF p_source_id IS NULL OR p_source_version IS NULL OR p_source_version < 1 OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'handoff_invalid: a source, its version and an object to pass' USING ERRCODE = 'WS422';
  END IF;
  IF NOT app_private.handoff_side(p_type, 'from') THEN
    RAISE EXCEPTION 'permission_required: %', (SELECT from_key FROM public.app_handoff_types WHERE key = p_type) USING ERRCODE = 'WS403';
  END IF;
  sha := encode(sha256(convert_to(p_payload::text, 'UTF8')), 'hex');
  INSERT INTO public.app_handoffs(type, source_table, source_id, source_version, payload, payload_sha256, opened_by)
  VALUES (p_type, p_source_table, p_source_id, p_source_version, p_payload, sha, me)
  ON CONFLICT ON CONSTRAINT app_handoffs_once DO NOTHING
  RETURNING * INTO h;
  IF h.id IS NULL THEN
    SELECT * INTO h FROM public.app_handoffs WHERE type = p_type AND source_id = p_source_id AND source_version = p_source_version;
    IF h.payload_sha256 <> sha THEN RAISE EXCEPTION 'handoff_payload_changed: the source changed without a new version' USING ERRCODE = 'WS409'; END IF;
    RETURN h;
  END IF;
  PERFORM app_private.handoff_event(h, 'opened', NULL, jsonb_build_object('source_version', p_source_version));
  FOR old IN SELECT * FROM public.app_handoffs x
              WHERE x.type = p_type AND x.source_id = p_source_id AND x.source_version < p_source_version AND x.status IN ('open', 'accepted')
              FOR UPDATE LOOP
    UPDATE public.app_handoffs SET status = 'superseded', closed_by = me, closed_at = now(), updated_at = now(), version = version + 1
     WHERE id = old.id RETURNING * INTO h_old;
    PERFORM app_private.handoff_event(h_old, 'superseded', old.status, jsonb_build_object('by_version', p_source_version));
  END LOOP;
  RETURN h;
END $$;

CREATE FUNCTION app_private.handoff_lock(p_id uuid) RETURNS public.app_handoffs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs;
BEGIN
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_id FOR UPDATE;
  IF h.id IS NULL THEN RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404'; END IF;
  RETURN h;
END $$;

-- Receiving (called by the receiving workspace's checked functions).
CREATE FUNCTION app_private.handoff_accept(p_id uuid, p_target_table text DEFAULT NULL, p_target_id uuid DEFAULT NULL) RETURNS public.app_handoffs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs := app_private.handoff_lock(p_id); was text := h.status;
BEGIN
  IF NOT app_private.handoff_side(h.type, 'to') THEN
    RAISE EXCEPTION 'permission_required: %', (SELECT to_key FROM public.app_handoff_types WHERE key = h.type) USING ERRCODE = 'WS403';
  END IF;
  IF h.status = 'accepted' AND h.target_id IS NOT DISTINCT FROM coalesce(p_target_id, h.target_id) THEN RETURN h; END IF;
  IF h.status <> 'open' THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_handoffs SET status = 'accepted', target_table = coalesce(p_target_table, target_table), target_id = coalesce(p_target_id, target_id),
    updated_at = now(), version = version + 1 WHERE id = p_id RETURNING * INTO h;
  PERFORM app_private.handoff_event(h, 'accepted', was, jsonb_build_object('target_table', p_target_table, 'target_id', p_target_id));
  RETURN h;
END $$;

-- The answer (a reservation, a clearance, an order number...). An answered handoff may be
-- answered again as the receiver's record moves on (matching, then paid); each is kept.
CREATE FUNCTION app_private.handoff_answer(p_id uuid, p_outcome text, p_answer jsonb DEFAULT '{}'::jsonb,
  p_target_table text DEFAULT NULL, p_target_id uuid DEFAULT NULL) RETURNS public.app_handoffs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs := app_private.handoff_lock(p_id); was text := h.status; me uuid := app_private.app_user_id();
  a jsonb := coalesce(p_answer, '{}'::jsonb);
BEGIN
  IF NOT app_private.handoff_side(h.type, 'to') THEN
    RAISE EXCEPTION 'permission_required: %', (SELECT to_key FROM public.app_handoff_types WHERE key = h.type) USING ERRCODE = 'WS403';
  END IF;
  IF nullif(btrim(p_outcome), '') IS NULL OR jsonb_typeof(a) <> 'object' THEN RAISE EXCEPTION 'handoff_invalid: an outcome and an object' USING ERRCODE = 'WS422'; END IF;
  IF h.status NOT IN ('open', 'accepted', 'answered') OR (h.status = 'answered' AND h.answered_mode = 'manual') THEN
    RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409';
  END IF;
  IF h.status = 'answered' AND h.outcome = p_outcome AND h.answer = a
     AND h.target_id IS NOT DISTINCT FROM coalesce(p_target_id, h.target_id) THEN RETURN h; END IF;
  UPDATE public.app_handoffs SET status = 'answered', answered_mode = 'workspace', outcome = p_outcome, answer = a,
    target_table = coalesce(p_target_table, target_table), target_id = coalesce(p_target_id, target_id),
    closed_by = coalesce(closed_by, me), closed_at = coalesce(closed_at, now()), updated_at = now(), version = version + 1
   WHERE id = p_id RETURNING * INTO h;
  PERFORM app_private.handoff_event(h, CASE WHEN was = 'answered' THEN 'answer_updated' ELSE 'answered' END, was,
    jsonb_build_object('outcome', p_outcome, 'answer', a));
  RETURN h;
END $$;

CREATE FUNCTION app_private.handoff_refuse(p_id uuid, p_code text, p_reason text) RETURNS public.app_handoffs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs := app_private.handoff_lock(p_id); was text := h.status; me uuid := app_private.app_user_id();
BEGIN
  IF NOT app_private.handoff_side(h.type, 'to') THEN
    RAISE EXCEPTION 'permission_required: %', (SELECT to_key FROM public.app_handoff_types WHERE key = h.type) USING ERRCODE = 'WS403';
  END IF;
  IF p_code IS NULL OR p_code !~ '^[a-z][a-z0-9_]{1,60}$' THEN RAISE EXCEPTION 'handoff_invalid: a refusal code' USING ERRCODE = 'WS422'; END IF;
  IF h.status = 'refused' AND h.refusal_code = p_code THEN RETURN h; END IF;
  IF h.status NOT IN ('open', 'accepted') THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_handoffs SET status = 'refused', refusal_code = p_code, reason = nullif(btrim(p_reason), ''),
    closed_by = me, closed_at = now(), updated_at = now(), version = version + 1 WHERE id = p_id RETURNING * INTO h;
  PERFORM app_private.handoff_event(h, 'refused', was, jsonb_build_object('code', p_code, 'reason', p_reason));
  RETURN h;
END $$;

CREATE FUNCTION app_private.handoff_withdraw(p_id uuid, p_reason text) RETURNS public.app_handoffs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs := app_private.handoff_lock(p_id); was text := h.status; me uuid := app_private.app_user_id();
BEGIN
  IF NOT app_private.handoff_side(h.type, 'from') THEN
    RAISE EXCEPTION 'permission_required: %', (SELECT from_key FROM public.app_handoff_types WHERE key = h.type) USING ERRCODE = 'WS403';
  END IF;
  IF nullif(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'reason_required: Say why it is withdrawn' USING ERRCODE = 'WS422'; END IF;
  IF h.status = 'withdrawn' THEN RETURN h; END IF;
  IF h.status NOT IN ('open', 'accepted') THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_handoffs SET status = 'withdrawn', reason = btrim(p_reason), closed_by = me, closed_at = now(), updated_at = now(),
    version = version + 1 WHERE id = p_id RETURNING * INTO h;
  PERFORM app_private.handoff_event(h, 'withdrawn', was, jsonb_build_object('reason', p_reason));
  RETURN h;
END $$;

CREATE FUNCTION app_private.handoff_json(h public.app_handoffs) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', h.id, 'type', h.type, 'label_ar', t.label_ar, 'label_en', t.label_en,
    'from_kind', t.from_kind, 'to_kind', t.to_kind, 'source_table', h.source_table, 'source_id', h.source_id,
    'source_version', h.source_version, 'payload', h.payload, 'status', h.status, 'outcome', h.outcome, 'answer', h.answer,
    'target_table', h.target_table, 'target_id', h.target_id, 'answered_mode', h.answered_mode,
    'evidence', CASE WHEN h.evidence_by IS NULL THEN NULL ELSE jsonb_build_object('by', app_private.person_json(h.evidence_by),
      'date', h.evidence_date, 'note', h.evidence_note, 'file_id', h.evidence_file_id) END,
    'refusal_code', h.refusal_code, 'reason', h.reason,
    'opened_by', app_private.person_json(h.opened_by), 'opened_at', h.opened_at,
    'closed_by', app_private.person_json(h.closed_by), 'closed_at', h.closed_at, 'version', h.version,
    'receiver_on', app_private.workspace_on(t.to_kind),
    'can', jsonb_build_object('record_evidence', h.status IN ('open', 'accepted') AND NOT app_private.workspace_on(t.to_kind)
      AND app_private.has(t.from_kind, t.manual_key)))
  FROM public.app_handoff_types t WHERE t.key = h.type $$;

-- p_kind: a workspace kind; p_direction 'in' (to it), 'out' (from it) or null (either).
CREATE FUNCTION public.app_handoffs_list(p_kind text DEFAULT NULL, p_direction text DEFAULT NULL, p_status text[] DEFAULT NULL,
  p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.gw_signed_in();
  IF p_direction IS NOT NULL AND p_direction NOT IN ('in', 'out') THEN RAISE EXCEPTION 'invalid_direction: %', p_direction USING ERRCODE = 'WS422'; END IF;
  RETURN coalesce((SELECT jsonb_agg(app_private.handoff_json(h) ORDER BY h.opened_at DESC) FROM (
    SELECT h.* FROM public.app_handoffs h JOIN public.app_handoff_types t ON t.key = h.type
     WHERE app_private.handoff_visible(h.type)
       AND (p_kind IS NULL OR (coalesce(p_direction, 'in') = 'in' AND t.to_kind = p_kind) OR (coalesce(p_direction, 'out') = 'out' AND t.from_kind = p_kind))
       AND (p_status IS NULL OR h.status = ANY (p_status))
     ORDER BY h.opened_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) h), '[]'::jsonb);
END $$;

CREATE FUNCTION public.app_handoff_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs;
BEGIN
  PERFORM app_private.gw_signed_in();
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_id;
  -- Whoever may not see it learns nothing, not even that it exists.
  IF h.id IS NULL OR NOT app_private.handoff_visible(h.type) THEN RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404'; END IF;
  RETURN app_private.handoff_json(h) || jsonb_build_object('events', coalesce((SELECT jsonb_agg(jsonb_build_object('at', e.at,
      'action', e.action, 'from', e.from_status, 'to', e.to_status, 'details', e.details, 'by', app_private.person_json(e.actor))
      ORDER BY e.at, e.id) FROM public.app_handoff_events e WHERE e.handoff_id = h.id), '[]'::jsonb));
END $$;

-- With the receiving workspace switched off, a named person (the caller, who holds the
-- type's manual key) records what happened outside the app and when.
CREATE FUNCTION public.app_handoff_record_evidence(p_id uuid, p_evidence_date date, p_note text, p_file_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); h public.app_handoffs; t public.app_handoff_types; was text; note text := nullif(btrim(p_note), '');
BEGIN
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_id FOR UPDATE;
  IF h.id IS NULL OR NOT app_private.handoff_visible(h.type) THEN RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO t FROM public.app_handoff_types WHERE key = h.type;
  IF NOT app_private.has(t.from_kind, t.manual_key) THEN RAISE EXCEPTION 'permission_required: %', t.manual_key USING ERRCODE = 'WS403'; END IF;
  IF h.status = 'answered' AND h.answered_mode = 'manual' AND h.evidence_date = p_evidence_date AND h.evidence_note = note
     AND h.evidence_file_id IS NOT DISTINCT FROM p_file_id THEN
    RETURN app_private.handoff_json(h) || jsonb_build_object('repeated', true);
  END IF;
  IF h.status NOT IN ('open', 'accepted') THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  IF app_private.workspace_on(t.to_kind) THEN RAISE EXCEPTION 'receiver_on: % answers this in the app', t.to_kind USING ERRCODE = 'WS409'; END IF;
  IF p_evidence_date IS NULL OR p_evidence_date > app_private.gw_today() THEN RAISE EXCEPTION 'evidence_date_invalid: a date up to today' USING ERRCODE = 'WS422'; END IF;
  IF note IS NULL OR char_length(note) < 3 THEN RAISE EXCEPTION 'evidence_note_required: say what was seen' USING ERRCODE = 'WS422'; END IF;
  IF NOT app_private.file_attachable(p_file_id) THEN RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403'; END IF;
  was := h.status;
  UPDATE public.app_handoffs SET status = 'answered', answered_mode = 'manual', outcome = 'manual_evidence', evidence_by = me,
    evidence_date = p_evidence_date, evidence_note = note, evidence_file_id = p_file_id, closed_by = me, closed_at = now(),
    updated_at = now(), version = version + 1 WHERE id = p_id RETURNING * INTO h;
  PERFORM app_private.handoff_event(h, 'evidence_recorded', was, jsonb_build_object('date', p_evidence_date, 'file_id', p_file_id));
  RETURN app_private.handoff_json(h) || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- access
ALTER TABLE public.app_workspace_switches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_workspace_switch_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_parties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_party_bank ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_party_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_handoff_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_handoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_handoff_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_workspace_switches, public.app_workspace_switch_log, public.app_parties, public.app_party_bank,
  public.app_party_log, public.app_handoff_types, public.app_handoffs, public.app_handoff_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_workspace_switches, public.app_workspace_switch_log, public.app_parties, public.app_party_bank,
  public.app_party_log, public.app_handoff_types, public.app_handoffs, public.app_handoff_events TO service_role;

REVOKE ALL ON FUNCTION app_private.gw_today(), app_private.gw_append_only(), app_private.gw_signed_in(),
  app_private.workspace_on(text), app_private.workspace_enabled_set(text, boolean, text),
  app_private.rls_filter(text, integer), app_private.rls_expand(text, integer),
  app_private.file_visible_now(uuid), app_private.file_attachable(uuid), app_private.record_named_files(uuid, jsonb),
  app_private.records_file_guard(), app_private.document_links_file_guard(),
  app_private.iban_valid(text), app_private.party_name_key(text), app_private.party_reader(), app_private.party_identity_editor(),
  app_private.party_log(uuid, text, uuid, text, jsonb, text), app_private.person_json(uuid),
  app_private.party_bank_json(public.app_party_bank, boolean), app_private.party_json(public.app_parties, boolean),
  app_private.party_exists(uuid), app_private.party_label(uuid), app_private.party_verified_bank(uuid),
  app_private.handoff_event(public.app_handoffs, text, text, jsonb), app_private.handoff_side(text, text), app_private.handoff_visible(text),
  app_private.handoff_open(text, text, uuid, integer, jsonb), app_private.handoff_lock(uuid),
  app_private.handoff_accept(uuid, text, uuid), app_private.handoff_answer(uuid, text, jsonb, text, uuid),
  app_private.handoff_refuse(uuid, text, text), app_private.handoff_withdraw(uuid, text), app_private.handoff_json(public.app_handoffs)
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.app_workspace_switches(), public.app_parties_list(text, boolean, integer), public.app_party_get(uuid),
  public.app_party_similar(text, text, text, text, uuid), public.app_party_save(uuid, integer, jsonb, text),
  public.app_party_bank_save(uuid, jsonb), public.app_party_bank_verify(uuid, uuid), public.app_party_bank_retire(uuid, text),
  public.app_handoffs_list(text, text, text[], integer), public.app_handoff_get(uuid),
  public.app_handoff_record_evidence(uuid, date, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_workspace_switches(), public.app_parties_list(text, boolean, integer), public.app_party_get(uuid),
  public.app_party_similar(text, text, text, text, uuid), public.app_party_save(uuid, integer, jsonb, text),
  public.app_party_bank_save(uuid, jsonb), public.app_party_bank_verify(uuid, uuid), public.app_party_bank_retire(uuid, text),
  public.app_handoffs_list(text, text, text[], integer), public.app_handoff_get(uuid),
  public.app_handoff_record_evidence(uuid, date, text, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

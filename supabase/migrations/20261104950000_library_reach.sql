-- The library rebuilt around workspaces: one label for how far a file may go, the library's
-- permissions and named papers (owner approved the plan 2026-11-04; docs/library.md).
-- * files.reach says how far a file may go: public, clients (customers and brokers), staff, or
--   named (only the people on that deal or lease). It takes over from confidentiality and usage
--   rights, which stay in step for code that still reads or writes them.
-- * A file's type sets its label when it is added. A client-facing label holds only for someone
--   who may approve that kind of file; anyone else's file waits at staff (reach_waiting) until an
--   approver lets it go further. Price lists and payment plans always wait. Retyping a file to a
--   stricter type tightens its label at once; nothing loosens a label by itself.
-- * Every way out asks one question, app_private.file_may_leave, through share_file_ok: chat and
--   tracked links, the broker portal and its approvals. A file past its valid_until never leaves.
-- * Named files open, beyond their uploader and system owners, to people who hold the deal papers
--   permission for that client in their scope, and to property staff and portals by the rules
--   property rows already have. Marketing's broad rules no longer open them.
-- * The library's permissions arrive, each seeded from the access people have today. The library
--   search opens with any of them instead of files.manage alone, and still returns only what the
--   person can see. app_file_reach_set approves or tightens a file.
-- Additive and backward compatible: existing readers and writers keep working.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('project_files.view', 'inventory', false, false, 'Project material: each project''s files and what is missing', 'مواد المشاريع: ملفات كل مشروع وما ينقصها', 60),
 ('project_files.manage', 'inventory', false, false, 'Add, replace, retype and archive project and unit files', 'إضافة ملفات المشاريع والوحدات واستبدالها وتصنيفها وأرشفتها', 61),
 ('project_files.approve', 'inventory', false, false, 'Approve project files for clients and the public', 'اعتماد ملفات المشاريع للعملاء وللعموم', 62),
 ('sales_kit.view', 'sales', false, false, 'Sales kit: what may be sent to clients, by project', 'حقيبة المبيعات: ما يمكن إرساله للعملاء لكل مشروع', 80),
 ('deal_papers.view', 'sales', true, false, 'See deal papers: IDs, reservation forms, contracts and receipts', 'عرض أوراق الصفقات: الهويات ونماذج الحجز والعقود والإيصالات', 81),
 ('deal_papers.manage', 'sales', true, false, 'Add or remove deal papers', 'إضافة أوراق الصفقات أو إزالتها', 82),
 ('pm.papers.view', 'property', false, false, 'Property papers: leases, deeds, inspections and statements in one place', 'أوراق الأملاك: العقود والصكوك والمعاينات والكشوف في مكان واحد', 90),
 ('assets.approve', 'marketing', false, false, 'Approve designs and material for clients', 'اعتماد التصاميم والمواد للعملاء', 40),
 ('files.search', 'technical', false, false, 'Search all the files you can see', 'البحث في كل الملفات المتاحة لك', 100),
 ('company_files.view', 'technical', false, false, 'Company papers: brand kit, templates and licences', 'أوراق الشركة: الهوية والقوالب والتراخيص', 103),
 ('company_files.manage', 'technical', false, false, 'Change company papers', 'تعديل أوراق الشركة', 104)
ON CONFLICT (key) DO NOTHING;
UPDATE public.app_permission_catalog SET label_en = 'Marketing material: raw footage, designs and rights', label_ar = 'مواد التسويق: التصوير الخام والتصاميم والحقوق'
 WHERE key = 'assets.library';
UPDATE public.app_permission_catalog SET label_en = 'Look after files: AI review, duplicates and bulk changes', label_ar = 'العناية بالملفات: مراجعة الذكاء الاصطناعي والمكرر والتعديل الجماعي'
 WHERE key = 'files.manage';

-- Seeds: roles of a kind holding any of the listed keys get the new key, so nobody loses access.
CREATE FUNCTION pg_temp.seed(p_key text, p_kind text, p_scope text, VARIADIC p_held text[]) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
  SELECT DISTINCT rp.role_id, p_key, p_scope
    FROM public.app_workspace_role_permissions rp
    JOIN public.app_workspace_roles r ON r.id = rp.role_id
    JOIN public.app_workspaces w ON w.id = r.workspace_id
   WHERE w.kind = p_kind AND rp.permission_key = ANY(p_held)
  ON CONFLICT DO NOTHING $$;

SELECT pg_temp.seed('project_files.view', 'inventory', 'all', 'projects.view');
SELECT pg_temp.seed('project_files.manage', 'inventory', 'all', 'projects.edit');
SELECT pg_temp.seed('project_files.approve', 'inventory', 'all', 'prices.edit');
SELECT pg_temp.seed('sales_kit.view', 'sales', 'all', 'clients.view', 'conversations.send');
SELECT pg_temp.seed('assets.approve', 'marketing', 'all', 'studio.approve');
SELECT pg_temp.seed('pm.papers.view', 'property', 'all', 'pm.properties.view', 'pm.leasing.view', 'pm.maintenance.view',
  'pm.rent.view', 'pm.finance.view', 'pm.agreements.view');
SELECT pg_temp.seed('files.search', 'technical', 'all', 'files.manage');
SELECT pg_temp.seed('company_files.view', 'technical', 'all', 'company.profile.manage', 'health.view');
SELECT pg_temp.seed('company_files.manage', 'technical', 'all', 'company.profile.manage');
-- Deal papers are new reach. The owner chose (2026-11-04): a salesperson for their own clients,
-- the Sales manager for all, customer service none. Seeded once on the roles the product ships;
-- each company changes it per role afterwards.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, k, 'own' FROM public.app_workspace_roles r JOIN public.app_workspaces w ON w.id = r.workspace_id,
  unnest(ARRAY['deal_papers.view', 'deal_papers.manage']) k
 WHERE w.kind = 'sales' AND r.key = 'agent'
ON CONFLICT DO NOTHING;
SELECT pg_temp.seed(k, 'sales', 'all', 'workspace.settings.manage') FROM unnest(ARRAY['deal_papers.view', 'deal_papers.manage']) k;

-- ---------------------------------------------------------------- types and their starting label
ALTER TABLE public.file_document_types
  ADD COLUMN IF NOT EXISTS default_reach text NOT NULL DEFAULT 'staff',
  ADD COLUMN IF NOT EXISTS shelf text,
  ADD COLUMN IF NOT EXISTS always_review boolean NOT NULL DEFAULT false;
ALTER TABLE public.file_document_types
  ADD CONSTRAINT file_document_types_reach_chk CHECK (default_reach IN ('public', 'clients', 'staff', 'named')),
  ADD CONSTRAINT file_document_types_shelf_chk CHECK (shelf IS NULL OR shelf IN ('project', 'deal', 'property', 'marketing', 'company'));

UPDATE public.file_document_types SET default_reach = CASE default_confidentiality WHEN 'restricted' THEN 'named' WHEN 'public' THEN 'public' ELSE 'staff' END;
UPDATE public.file_document_types SET default_reach = 'clients', shelf = 'project'
 WHERE value IN ('gallery_image', 'video', 'exterior', 'interior', 'plan', 'aerial', 'lifestyle', 'amenity', 'pool', 'kitchen',
                 'bedroom', 'majlis', 'facade', 'garden', 'street', 'render');
UPDATE public.file_document_types SET shelf = 'project' WHERE value = 'people';
UPDATE public.file_document_types SET default_reach = 'public', shelf = 'company' WHERE value = 'logo';
UPDATE public.file_document_types SET shelf = 'marketing' WHERE value = 'text_card';

INSERT INTO public.file_document_types(value, label_ar, label_en, applies_to_kinds, default_confidentiality, sort, active, default_reach, shelf, always_review) VALUES
 ('master_plan', 'المخطط العام', 'Master plan', '{}', 'internal', 200, true, 'clients', 'project', false),
 ('brochure', 'بروشور', 'Brochure', '{}', 'internal', 201, true, 'clients', 'project', false),
 ('specifications', 'المواصفات', 'Specifications', '{}', 'internal', 202, true, 'clients', 'project', false),
 ('construction_update', 'تحديث الإنشاء', 'Construction update', '{}', 'internal', 203, true, 'clients', 'project', false),
 ('price_list', 'قائمة الأسعار', 'Price list', '{}', 'internal', 204, true, 'clients', 'project', true),
 ('payment_plan', 'خطة الدفع', 'Payment plan', '{}', 'internal', 205, true, 'clients', 'project', true),
 ('national_id', 'الهوية', 'National ID', '{}', 'restricted', 300, true, 'named', 'deal', false),
 ('reservation_form', 'نموذج الحجز', 'Reservation form', '{}', 'restricted', 301, true, 'named', 'deal', false),
 ('sales_contract', 'عقد البيع', 'Sales contract', '{}', 'restricted', 302, true, 'named', 'deal', false),
 ('payment_receipt', 'إيصال الدفع', 'Payment receipt', '{}', 'restricted', 303, true, 'named', 'deal', false),
 ('bank_letter', 'خطاب البنك', 'Bank letter', '{}', 'restricted', 304, true, 'named', 'deal', false),
 ('lease', 'عقد الإيجار', 'Lease', '{}', 'restricted', 400, true, 'named', 'property', false),
 ('ownership_deed', 'صك الملكية', 'Ownership deed', '{}', 'restricted', 401, true, 'named', 'property', false),
 ('invoice', 'فاتورة', 'Invoice', '{}', 'restricted', 402, true, 'named', 'property', false),
 ('owner_statement', 'كشف حساب المالك', 'Owner statement', '{}', 'restricted', 403, true, 'named', 'property', false),
 ('inspection_report', 'تقرير المعاينة', 'Inspection report', '{}', 'internal', 404, true, 'staff', 'property', false),
 ('repair_photo', 'صورة الصيانة', 'Repair photo', '{}', 'internal', 405, true, 'staff', 'property', false),
 ('raw_footage', 'تصوير خام', 'Raw footage', '{}', 'internal', 500, true, 'staff', 'marketing', false),
 ('design', 'تصميم', 'Design', '{}', 'internal', 501, true, 'staff', 'marketing', false),
 ('ad', 'إعلان', 'Ad', '{}', 'internal', 502, true, 'staff', 'marketing', false),
 ('brand_guide', 'دليل الهوية', 'Brand guide', '{}', 'internal', 600, true, 'staff', 'company', false),
 ('template', 'قالب', 'Template', '{}', 'internal', 601, true, 'staff', 'company', false),
 ('licence', 'ترخيص', 'Licence', '{}', 'internal', 602, true, 'staff', 'company', false),
 ('commercial_registration', 'السجل التجاري', 'Commercial registration', '{}', 'internal', 603, true, 'staff', 'company', false)
ON CONFLICT (value) DO NOTHING;

-- The rights menu shows the two labels the reach rule writes.
INSERT INTO public.file_vocabularies(dimension, value, label_ar, label_en, applies_to_kinds, sort, active) VALUES
 ('usage_rights', 'internal_only', 'للموظفين فقط', 'Staff only', '{}', 40, true),
 ('usage_rights', 'restricted', 'لأشخاص محددين', 'Named people', '{}', 50, true)
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- the label
ALTER TABLE public.files
  ADD COLUMN IF NOT EXISTS reach text,
  ADD COLUMN IF NOT EXISTS reach_waiting boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reach_set_by uuid,
  ADD COLUMN IF NOT EXISTS reach_set_at timestamptz;
-- Files already stored keep what the old checks let them do.
UPDATE public.files SET reach = CASE
    WHEN confidentiality = 'restricted' THEN 'named'
    WHEN coalesce(usage_rights, '') IN ('internal_only', 'do_not_use', 'restricted', 'needs_review') THEN 'staff'
    WHEN confidentiality = 'public' THEN 'public'
    ELSE 'clients' END
 WHERE reach IS NULL;
ALTER TABLE public.files ALTER COLUMN reach SET NOT NULL,
  ADD CONSTRAINT files_reach_chk CHECK (reach IN ('public', 'clients', 'staff', 'named'));
CREATE INDEX IF NOT EXISTS files_reach_waiting ON public.files(created_at DESC) WHERE reach_waiting;

-- How far a label lets a file go: named 0, staff 1, clients 2, public 3.
CREATE FUNCTION app_private.reach_rank(p text) RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS
  $$ SELECT CASE p WHEN 'public' THEN 3 WHEN 'clients' THEN 2 WHEN 'staff' THEN 1 WHEN 'named' THEN 0 END $$;

-- May the caller let a file of this type reach clients or the public? Each shelf has its approver.
CREATE FUNCTION app_private.file_can_approve(p_type text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.is_system_owner() OR app_private.has('technical', 'files.manage')
      OR CASE (SELECT t.shelf FROM public.file_document_types t WHERE t.value = p_type)
           WHEN 'project' THEN app_private.has('inventory', 'project_files.approve')
           WHEN 'marketing' THEN app_private.has('marketing', 'assets.approve')
           WHEN 'company' THEN app_private.has('technical', 'company_files.manage')
           WHEN 'deal' THEN false
           WHEN 'property' THEN false
           ELSE app_private.has('inventory', 'project_files.approve') OR app_private.has('marketing', 'assets.approve')
         END $$;

-- May the caller move a file's label from one level to another? Tightening is always allowed here
-- (who may touch the file at all is decided before); loosening needs the approver, and loosening
-- named papers needs a system owner or the files.manage upkeep permission.
CREATE FUNCTION app_private.file_may_set_reach(p_type text, p_from text, p_to text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.reach_rank(p_to) <= app_private.reach_rank(p_from)
      OR app_private.is_system_owner() OR app_private.has('technical', 'files.manage')
      OR (p_from IS DISTINCT FROM 'named' AND app_private.file_can_approve(p_type)) $$;

-- Sets the label when a file is added, and keeps it honest when the file or its old columns change.
CREATE FUNCTION app_private.files_reach_set() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE actor uuid := app_private.app_user_id(); t public.file_document_types; want text;
BEGIN
  SELECT * INTO t FROM public.file_document_types x WHERE x.value = NEW.document_type;
  IF TG_OP = 'INSERT' THEN
    want := coalesce(NEW.reach, t.default_reach, 'staff');
    -- What an older writer asked for through the old columns only ever tightens.
    IF NEW.confidentiality = 'restricted' THEN want := 'named';
    ELSIF coalesce(NEW.usage_rights, '') IN ('internal_only', 'do_not_use', 'restricted', 'needs_review')
          AND app_private.reach_rank(want) > 1 THEN want := 'staff';
    END IF;
    NEW.reach_waiting := false;
    IF app_private.reach_rank(want) >= 2 AND (coalesce(t.always_review, false)
         OR (actor IS NOT NULL AND NOT app_private.file_can_approve(NEW.document_type))) THEN
      want := 'staff';
      NEW.reach_waiting := true;
    END IF;
    NEW.reach := want;
    NEW.reach_set_by := actor;
    NEW.reach_set_at := now();
  ELSE
    want := coalesce(NEW.reach, OLD.reach);
    IF want IS DISTINCT FROM OLD.reach THEN
      IF actor IS NOT NULL AND NOT app_private.file_may_set_reach(NEW.document_type, OLD.reach, want) THEN
        RAISE EXCEPTION 'reach_not_allowed: Only an approver can let this file go further' USING ERRCODE = 'WS403';
      END IF;
    ELSE
      IF NEW.confidentiality = 'restricted' AND OLD.confidentiality IS DISTINCT FROM 'restricted' THEN
        want := 'named';
      ELSIF NEW.usage_rights IS DISTINCT FROM OLD.usage_rights THEN
        IF coalesce(NEW.usage_rights, '') IN ('internal_only', 'do_not_use', 'restricted', 'needs_review')
           AND app_private.reach_rank(want) > 1 THEN
          want := 'staff';
        -- An approver marking it approved on an older screen is an approval. A writer with nobody
        -- signed in (the file AI) can only tighten.
        ELSIF NEW.usage_rights = 'approved' AND want = 'staff'
              AND actor IS NOT NULL AND app_private.file_can_approve(NEW.document_type) THEN
          want := 'clients';
        END IF;
      END IF;
      -- Retyped to a stricter type: the label follows at once. It never loosens by itself.
      IF NEW.document_type IS DISTINCT FROM OLD.document_type AND t.default_reach IS NOT NULL
         AND app_private.reach_rank(t.default_reach) < app_private.reach_rank(want) THEN
        want := t.default_reach;
      END IF;
    END IF;
    IF want IS DISTINCT FROM OLD.reach THEN
      NEW.reach_set_by := actor;
      NEW.reach_set_at := now();
      IF app_private.reach_rank(want) <> 1 THEN NEW.reach_waiting := false; END IF;
    END IF;
    NEW.reach := want;
  END IF;
  -- Keep the old columns in step for code that still reads them.
  NEW.confidentiality := CASE NEW.reach WHEN 'named' THEN 'restricted' WHEN 'public' THEN 'public' ELSE 'internal' END;
  IF app_private.reach_rank(NEW.reach) >= 2 THEN
    NEW.usage_rights := 'approved';
  ELSIF NEW.reach = 'named' THEN
    NEW.usage_rights := 'restricted';
  ELSIF coalesce(NEW.usage_rights, '') NOT IN ('internal_only', 'do_not_use', 'needs_review') THEN
    NEW.usage_rights := CASE WHEN NEW.reach_waiting THEN 'needs_review' ELSE 'internal_only' END;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER files_reach_set BEFORE INSERT OR UPDATE ON public.files
  FOR EACH ROW EXECUTE FUNCTION app_private.files_reach_set();

-- ---------------------------------------------------------------- the one way out
-- May this file leave the company? To clients and brokers it needs the clients or public label; to
-- the public it needs public. An archived file or one past its valid_until never leaves.
CREATE FUNCTION app_private.file_may_leave(f public.files, p_to text DEFAULT 'clients') RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT f.id IS NOT NULL AND f.status = 'active' AND f.archived_at IS NULL
     AND (f.valid_until IS NULL OR f.valid_until > now())
     AND CASE WHEN p_to = 'public' THEN f.reach = 'public' ELSE f.reach IN ('clients', 'public') END $$;

-- Chat and tracked links, the broker portal and broker approvals all ask through this one.
CREATE OR REPLACE FUNCTION app_private.share_file_ok(f public.files) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.file_may_leave(f, 'clients') $$;

-- Sending a project from a conversation (send-project) chose its files with the old columns,
-- which let a file waiting for approval through. It asks the same question now.
CREATE OR REPLACE FUNCTION app_private.project_sendable_files(p_project uuid)
RETURNS TABLE(id uuid, name text, mime text, category text, size_bytes bigint, bucket text, path text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp' AS $function$
  SELECT DISTINCT ON (f.id) f.id, coalesce(nullif(f.title,''), f.original_name), f.mime_type, coalesce(f.primary_category, f.document_type), f.size_bytes::bigint,
         f.storage_bucket, f.storage_path
    FROM public.files f
   WHERE (f.record_id = p_project OR EXISTS (SELECT 1 FROM public.file_links l WHERE l.file_id = f.id AND l.record_id = p_project))
     AND f.archived_at IS NULL AND f.storage_path IS NOT NULL
     AND (f.mime_type = 'application/pdf' OR f.mime_type LIKE 'image/%')
     AND coalesce(f.primary_category,'') NOT IN ('floor_plan','social_media','design_template')
     AND app_private.file_may_leave(f, 'clients')
     AND coalesce(f.size_bytes, 0) <= 16 * 1024 * 1024
   ORDER BY f.id $function$;

-- ---------------------------------------------------------------- named papers
-- Does the caller hold the deal papers permission for the client a record belongs to?
CREATE FUNCTION app_private.record_papers_visible(p_model uuid, p_record uuid, p_data jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE g public.app_model_grants; cid uuid;
BEGIN
  SELECT gr.* INTO g FROM public.app_model_grants gr JOIN public.models m ON m.name = gr.model_name WHERE m.id = p_model;
  IF NOT FOUND OR g.client_field IS NULL THEN RETURN false; END IF;
  cid := CASE WHEN g.client_field = 'id' THEN p_record
              ELSE app_private.as_uuid(app_private.sales_id(p_data -> g.client_field)) END;
  RETURN cid IS NOT NULL AND app_private.sales_client_scope(cid, 'deal_papers.view');
END $$;

-- A named file on a record the person can see (that record's own rules) and whose client is in
-- their deal papers scope.
CREATE POLICY app_files_named_papers ON public.files FOR SELECT TO authenticated
  USING (confidentiality = 'restricted' AND storage_bucket IS DISTINCT FROM 'call-recordings'
    AND EXISTS (SELECT 1 FROM public.records r WHERE r.id IN (SELECT app_private.file_record_ids(files.id))
                 AND app_private.record_papers_visible(r.model_id, r.id, r.data)));

-- A named file on a property row: the property keys already scope each row to its staff, and a
-- portal shows only its own party's rows.
CREATE POLICY app_files_named_property ON public.files FOR SELECT TO authenticated
  USING (confidentiality = 'restricted' AND storage_bucket IS DISTINCT FROM 'call-recordings'
    AND app_private.file_pm_visible(id));

-- Function patches: each text must appear exactly once, or the migration stops.
CREATE FUNCTION pg_temp.patch_fn(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text; i integer; n integer;
BEGIN
  IF to_regprocedure(p_sig) IS NULL THEN RAISE NOTICE 'patch_fn: % is not here, skipped', p_sig; RETURN; END IF;
  d := pg_get_functiondef(to_regprocedure(p_sig));
  FOR i IN 1 .. coalesce(array_length(p_pairs, 1), 0) BY 2 LOOP
    n := (length(d) - length(replace(d, p_pairs[i], ''))) / length(p_pairs[i]);
    IF n <> 1 THEN RAISE EXCEPTION 'patch_fn %: expected one "%", found %', p_sig, p_pairs[i], n; END IF;
    d := replace(d, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE d;
END $$;

-- The portal's "My files" lists named papers on its own rows too: a tenant's lease, an owner's deed.
SELECT pg_temp.patch_fn('public.app_pm_portal_files()',
  E'f.confidentiality IS DISTINCT FROM \'restricted\' AND f.status = \'active\'', E'f.status = \'active\'');

-- Marketing's broad rules (content one sees, the marketing material permission) never open named papers.
DO $marketing$
BEGIN
  IF to_regclass('public.mos_assets') IS NULL OR to_regclass('public.mos_asset_links') IS NULL THEN RETURN; END IF;
  ALTER POLICY app_workspace_read ON public.files USING (
    uploaded_by_user_id = (SELECT app_private.app_user_id())
    OR (confidentiality IS DISTINCT FROM 'restricted' AND (
         EXISTS (SELECT 1 FROM public.mos_assets a JOIN public.mos_asset_links l ON l.asset_id = a.id
                  WHERE a.file_id = files.id AND app_private.mk_content_visible(l.content_id))
      OR ((SELECT app_private.has('marketing', 'assets.library'))
          AND EXISTS (SELECT 1 FROM public.mos_assets a WHERE a.file_id = files.id)))));
END $marketing$;

-- ---------------------------------------------------------------- the library search
-- Opens with any library permission; row security still decides every file it returns.
CREATE FUNCTION app_private.file_library_open() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.is_system_owner()
      OR app_private.has('technical', 'files.search') OR app_private.has('technical', 'files.manage')
      OR app_private.has('inventory', 'project_files.view') OR app_private.has('sales', 'sales_kit.view')
      OR app_private.has('sales', 'deal_papers.view') OR app_private.has('marketing', 'assets.library')
      OR app_private.has('property', 'pm.papers.view') OR app_private.has('technical', 'company_files.view') $$;

SELECT pg_temp.patch_fn('public.business_files_search(text, jsonb, text, integer, integer)',
  E'IF NOT app_private.has(\'technical\', \'files.manage\') THEN', 'IF NOT app_private.file_library_open() THEN',
  'v_out jsonb;',
  E'v_reach     text[]      := CASE WHEN f ? \'reach\' THEN ARRAY(SELECT jsonb_array_elements_text(f->\'reach\')) END;\n'
  || E'  v_waiting   boolean     := coalesce((f->>\'waiting\')::boolean, false);\n  v_out jsonb;',
  'fi.primary_category,', 'fi.primary_category, fi.reach, fi.reach_waiting,',
  '= ANY(v_pcat))',
  E'= ANY(v_pcat))\n       AND (v_reach    IS NULL OR fi.reach = ANY(v_reach))\n       AND (NOT v_waiting OR fi.reach_waiting)',
  E'\'primary_category\', s.primary_category,', E'\'primary_category\', s.primary_category, \'reach\', s.reach, \'reach_waiting\', s.reach_waiting,',
  E'\'kind\', coalesce((SELECT jsonb_object_agg(k, n) FROM',
  E'\'reach\', coalesce((SELECT jsonb_object_agg(k, n) FROM\n          (SELECT reach k, count(*) n FROM base GROUP BY 1) x), \'{}\'::jsonb),\n'
  || E'      \'waiting\', (SELECT count(*) FROM base bw WHERE bw.reach_waiting),\n'
  || E'      \'kind\', coalesce((SELECT jsonb_object_agg(k, n) FROM');

-- ---------------------------------------------------------------- approve or tighten a file
CREATE FUNCTION app_private.file_reach_apply(p_file uuid, p_reach text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f public.files;
BEGIN
  SELECT * INTO f FROM public.files WHERE id = p_file FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'file_not_found: This file is not there' USING ERRCODE = 'WS403'; END IF;
  IF app_private.reach_rank(p_reach) <= app_private.reach_rank(f.reach) THEN
    -- Tightening: the uploader, or anyone who looks after files on a shelf.
    IF NOT (f.uploaded_by_user_id = app_private.app_user_id() OR app_private.is_system_owner()
            OR app_private.has('technical', 'files.manage') OR app_private.has('inventory', 'project_files.manage')
            OR app_private.has('inventory', 'project_files.approve') OR app_private.has('marketing', 'assets.approve')
            OR app_private.has('technical', 'company_files.manage') OR app_private.has('sales', 'deal_papers.manage')) THEN
      RAISE EXCEPTION 'reach_not_allowed: You cannot change who sees this file' USING ERRCODE = 'WS403';
    END IF;
  ELSIF NOT app_private.file_may_set_reach(f.document_type, f.reach, p_reach) THEN
    RAISE EXCEPTION 'reach_not_allowed: Only an approver can let this file go further' USING ERRCODE = 'WS403';
  END IF;
  UPDATE public.files SET reach = p_reach, reach_waiting = false WHERE id = p_file;
  RETURN (SELECT jsonb_build_object('id', x.id, 'reach', x.reach, 'reach_waiting', x.reach_waiting,
                                    'reach_set_at', x.reach_set_at) FROM public.files x WHERE x.id = p_file);
END $$;

-- The entry point runs as the caller, so it acts only on a file the caller can see.
CREATE FUNCTION public.app_file_reach_set(p_file uuid, p_reach text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF p_reach IS NULL OR p_reach NOT IN ('public', 'clients', 'staff', 'named') THEN
    RAISE EXCEPTION 'bad_reach: Choose public, clients, staff or named' USING ERRCODE = 'WS422';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.files f WHERE f.id = p_file) THEN
    RAISE EXCEPTION 'file_not_found: This file is not there, or not yours to see' USING ERRCODE = 'WS403';
  END IF;
  RETURN app_private.file_reach_apply(p_file, p_reach);
END $$;

-- ---------------------------------------------------------------- reading and editing file details
-- Type labels, vocabularies, subjects and provenance were readable by system owners alone, so
-- everyone else saw files with no names for their types. Labels are not sensitive; a file's
-- subjects and provenance follow the file.
GRANT SELECT ON public.file_document_types, public.file_vocabularies, public.file_subjects, public.file_metadata_provenance TO authenticated;
CREATE POLICY app_file_document_types_read ON public.file_document_types FOR SELECT TO authenticated USING (active);
CREATE POLICY app_file_vocabularies_read ON public.file_vocabularies FOR SELECT TO authenticated USING (active);
CREATE POLICY app_file_subjects_follow_file ON public.file_subjects FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.files f WHERE f.id = file_subjects.file_id));
CREATE POLICY app_file_provenance_follow_file ON public.file_metadata_provenance FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.files f WHERE f.id = file_metadata_provenance.file_id));

-- Who looks after files on a shelf: they may change the details of files of its types.
CREATE FUNCTION app_private.file_shelf_manager(p_shelf text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE p_shelf
    WHEN 'marketing' THEN app_private.has('marketing', 'assets.approve')
    WHEN 'company' THEN app_private.has('technical', 'company_files.manage')
    WHEN 'deal' THEN app_private.has('sales', 'deal_papers.manage')
    WHEN 'property' THEN false
    ELSE app_private.has('inventory', 'project_files.manage')
  END $$;

-- May the caller change this file's details? A system owner or the upkeep permission, the
-- uploader, or whoever looks after the shelf of its type.
CREATE FUNCTION app_private.file_can_edit(f public.files) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.is_system_owner() OR app_private.has('technical', 'files.manage')
      OR f.uploaded_by_user_id = app_private.app_user_id()
      OR app_private.file_shelf_manager(app_private.file_type_shelf(f.document_type)) $$;

CREATE FUNCTION app_private.file_edit_apply(p_file uuid, p_changes jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f public.files; k text; upkeep boolean := app_private.is_system_owner() OR app_private.has('technical', 'files.manage');
  allowed text[] := ARRAY['title', 'description', 'tags', 'document_type', 'primary_category', 'valid_from', 'valid_until', 'status',
                          'asset_nature', 'production_state', 'acquisition_source', 'owner_user_id', 'subjects'];
BEGIN
  SELECT * INTO f FROM public.files WHERE id = p_file FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'file_not_found: This file is not there' USING ERRCODE = 'WS403'; END IF;
  IF jsonb_typeof(p_changes) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'bad_changes: Send the changes as an object' USING ERRCODE = 'WS422'; END IF;
  FOR k IN SELECT jsonb_object_keys(p_changes) LOOP
    IF NOT k = ANY(allowed) THEN RAISE EXCEPTION 'bad_field: % cannot be changed here', k USING ERRCODE = 'WS422'; END IF;
  END LOOP;
  IF NOT app_private.file_can_edit(f) THEN
    RAISE EXCEPTION 'edit_not_allowed: You cannot change this file' USING ERRCODE = 'WS403';
  END IF;
  IF p_changes ? 'owner_user_id' AND NOT upkeep THEN
    RAISE EXCEPTION 'edit_not_allowed: Only a system owner can hand a file to someone else' USING ERRCODE = 'WS403';
  END IF;
  -- Retyped onto another shelf: that shelf's people must look after it too.
  IF p_changes ? 'document_type' AND p_changes->>'document_type' IS DISTINCT FROM f.document_type AND NOT upkeep
     AND f.uploaded_by_user_id IS DISTINCT FROM app_private.app_user_id()
     AND NOT app_private.file_shelf_manager(app_private.file_type_shelf(p_changes->>'document_type')) THEN
    RAISE EXCEPTION 'edit_not_allowed: You cannot move this file to that type' USING ERRCODE = 'WS403';
  END IF;
  IF p_changes ? 'status' AND coalesce(p_changes->>'status', '') NOT IN ('draft', 'active', 'superseded', 'archived') THEN
    RAISE EXCEPTION 'bad_field: A file is draft, active, superseded or archived' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.files SET
    title = CASE WHEN p_changes ? 'title' THEN coalesce(nullif(btrim(p_changes->>'title'), ''), title) ELSE title END,
    description = CASE WHEN p_changes ? 'description' THEN nullif(btrim(p_changes->>'description'), '') ELSE description END,
    tags = CASE WHEN p_changes ? 'tags' THEN ARRAY(SELECT jsonb_array_elements_text(coalesce(p_changes->'tags', '[]'::jsonb))) ELSE tags END,
    document_type = CASE WHEN p_changes ? 'document_type' THEN p_changes->>'document_type' ELSE document_type END,
    primary_category = CASE WHEN p_changes ? 'primary_category' THEN p_changes->>'primary_category' ELSE primary_category END,
    valid_from = CASE WHEN p_changes ? 'valid_from' THEN (p_changes->>'valid_from')::timestamptz ELSE valid_from END,
    valid_until = CASE WHEN p_changes ? 'valid_until' THEN (p_changes->>'valid_until')::timestamptz ELSE valid_until END,
    status = CASE WHEN p_changes ? 'status' THEN p_changes->>'status' ELSE status END,
    archived_at = CASE WHEN p_changes->>'status' = 'active' THEN NULL ELSE archived_at END,
    asset_nature = CASE WHEN p_changes ? 'asset_nature' THEN p_changes->>'asset_nature' ELSE asset_nature END,
    production_state = CASE WHEN p_changes ? 'production_state' THEN p_changes->>'production_state' ELSE production_state END,
    acquisition_source = CASE WHEN p_changes ? 'acquisition_source' THEN p_changes->>'acquisition_source' ELSE acquisition_source END,
    owner_user_id = CASE WHEN p_changes ? 'owner_user_id' THEN (p_changes->>'owner_user_id')::uuid ELSE owner_user_id END
  WHERE id = p_file;
  -- The full set of types the file is (its type is always one of them).
  IF p_changes ? 'subjects' THEN
    DELETE FROM public.file_subjects WHERE file_id = p_file;
    INSERT INTO public.file_subjects(file_id, subject)
    SELECT DISTINCT p_file, btrim(x) FROM jsonb_array_elements_text(coalesce(p_changes->'subjects', '[]'::jsonb)) x WHERE btrim(x) <> ''
    UNION SELECT p_file, f2.document_type FROM public.files f2 WHERE f2.id = p_file AND f2.document_type IS NOT NULL
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN (SELECT to_jsonb(x) - 'search_text' - 'linked_search_text' - 'ocr_text' FROM public.files x WHERE x.id = p_file);
END $$;

-- The entry point runs as the caller, so it acts only on a file the caller can see.
CREATE FUNCTION public.app_file_edit(p_file uuid, p_changes jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.files f WHERE f.id = p_file) THEN
    RAISE EXCEPTION 'file_not_found: This file is not there, or not yours to see' USING ERRCODE = 'WS403';
  END IF;
  RETURN app_private.file_edit_apply(p_file, p_changes);
END $$;

-- What the caller may do with each of these files (the ones they can see): change its details,
-- let it go further, and look after it (subjects, handing over, loosening named papers).
CREATE FUNCTION public.app_file_rights(p_files uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(jsonb_object_agg(f.id, jsonb_build_object(
      'edit', app_private.file_can_edit(f),
      'approve', app_private.file_can_approve(f.document_type),
      'upkeep', app_private.is_system_owner() OR app_private.has('technical', 'files.manage'),
      'delete', public.wassell_can_access_file(f.id, 'delete'))), '{}'::jsonb)
    FROM public.files f WHERE f.id = ANY(p_files) $$;

-- Deleting asks wassell_can_access_file as the signed-in person (api/_lib/files.ts), but nobody
-- signed in could run it, so every delete failed with a permission error. It answers yes or no
-- (a system owner, or the uploader for their own file) and reads nothing else.
GRANT EXECUTE ON FUNCTION public.wassell_can_access_file(uuid, text), public.wassell_can_access_folder(uuid, text) TO authenticated;

-- ---------------------------------------------------------------- company papers
-- Which shelf a type belongs to. Signed-in people cannot read the type table under its row rules,
-- so policies and the search ask through this.
CREATE FUNCTION app_private.file_type_shelf(p_type text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT t.shelf FROM public.file_document_types t WHERE t.value = p_type $$;
-- A company paper (a company shelf type, never named) opens to holders of company_files.view when
-- someone allowed to change company papers added it, so anyone else's upload stays theirs.
CREATE FUNCTION app_private.company_paper_ok(p_uploader uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_system_owners o WHERE o.user_id = p_uploader)
      OR coalesce(app_private.user_scope(app_private.workspace_of_kind('technical'), p_uploader, 'company_files.manage'), 'none') <> 'none' $$;
CREATE POLICY app_files_company_papers ON public.files FOR SELECT TO authenticated
  USING (reach <> 'named' AND storage_bucket IS DISTINCT FROM 'call-recordings'
    AND app_private.file_type_shelf(document_type) = 'company'
    AND (SELECT app_private.has('technical', 'company_files.view'))
    AND app_private.company_paper_ok(uploaded_by_user_id));

-- ---------------------------------------------------------------- where a file is used
-- Every place a file is attached, not only record links: property rows, broker approvals and
-- marketing content. "Unlinked" and the use count in the library read these.
CREATE FUNCTION app_private.file_use_count(p_file uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT ((SELECT count(*) FROM public.file_links l WHERE l.file_id = p_file)
        + (SELECT count(*) FROM public.app_pm_files x WHERE x.file_id = p_file AND x.removed_at IS NULL)
        + (SELECT count(*) FROM public.app_pm_agreements a WHERE a.signed_file_id = p_file)
        + (SELECT count(*) FROM public.app_pm_ownership o WHERE o.evidence_file_id = p_file)
        + (SELECT count(*) FROM public.app_broker_files b WHERE b.file_id = p_file AND b.removed_at IS NULL)
        + (SELECT count(*) FROM public.mos_assets a JOIN public.mos_asset_links k ON k.asset_id = a.id
            WHERE a.file_id = p_file AND k.superseded_at IS NULL))::integer $$;

-- The uses of one file the caller can see, plus how many there are in all. Record uses follow
-- the record's own row security; the others follow the screen that shows them.
CREATE FUNCTION app_private.file_other_uses(p_file uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce((SELECT jsonb_agg(jsonb_build_object('kind', 'property', 'entity', x.entity, 'id', x.entity_id, 'role', x.kind) ORDER BY x.added_at)
            FROM public.app_pm_files x WHERE x.file_id = p_file AND x.removed_at IS NULL
             AND (app_private.pm_entity_visible(x.entity, x.entity_id) OR app_private.pm_entity_portal_visible(x.entity, x.entity_id))), '[]'::jsonb)
      || coalesce((SELECT jsonb_agg(jsonb_build_object('kind', 'brokers', 'id', b.project_id, 'role', b.section) ORDER BY b.approved_at)
            FROM public.app_broker_files b WHERE b.file_id = p_file AND b.removed_at IS NULL
             AND app_private.has('sales', 'brokers.files.manage')), '[]'::jsonb)
      || coalesce((SELECT jsonb_agg(DISTINCT jsonb_build_object('kind', 'content', 'id', c.id, 'title', c.title, 'role', k.role))
            FROM public.mos_assets a JOIN public.mos_asset_links k ON k.asset_id = a.id JOIN public.mos_content c ON c.id = k.content_id
           WHERE a.file_id = p_file AND k.superseded_at IS NULL AND app_private.mk_content_visible(c.id)), '[]'::jsonb) $$;

CREATE FUNCTION public.app_file_uses(p_file uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE recs jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.files f WHERE f.id = p_file) THEN
    RAISE EXCEPTION 'file_not_found: This file is not there, or not yours to see' USING ERRCODE = 'WS403';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('kind', 'record', 'model', m.name, 'id', r.id, 'role', l.role) ORDER BY l.created_at), '[]'::jsonb)
    INTO recs
    FROM public.file_links l JOIN public.records r ON r.id = l.record_id JOIN public.models m ON m.id = r.model_id
   WHERE l.file_id = p_file;
  RETURN jsonb_build_object('uses', recs || app_private.file_other_uses(p_file), 'total', app_private.file_use_count(p_file));
END $$;

SELECT pg_temp.patch_fn('public.business_files_search(text, jsonb, text, integer, integer)',
  'AND (NOT v_unlinked OR NOT EXISTS (SELECT 1 FROM public.file_links l WHERE l.file_id = fi.id))',
  E'AND (NOT v_unlinked OR app_private.file_use_count(fi.id) = 0)\n'
  || E'       AND (v_shelf    IS NULL OR app_private.file_type_shelf(fi.document_type) = ANY(v_shelf))\n'
  || E'       AND (NOT v_mkt OR EXISTS (SELECT 1 FROM public.mos_assets ma WHERE ma.file_id = fi.id AND ma.archived_at IS NULL))',
  'WHERE NOT EXISTS (SELECT 1 FROM public.file_links l WHERE l.file_id = b5.id)', 'WHERE app_private.file_use_count(b5.id) = 0',
  E'\'link_count\', (SELECT count(*) FROM public.file_links l WHERE l.file_id = s.id)', E'\'link_count\', app_private.file_use_count(s.id)',
  '  v_out jsonb;',
  E'  v_shelf     text[]      := CASE WHEN f ? \'shelf\' THEN ARRAY(SELECT jsonb_array_elements_text(f->\'shelf\')) END;\n'
  || E'  v_mkt       boolean     := coalesce((f->>\'marketing\')::boolean, false);\n  v_out jsonb;');

-- ---------------------------------------------------------------- the shelves' own reads
-- Project material: per project the person can see, what a client could be sent today and what
-- is missing, expired or waiting. Row security decides the projects, units and files counted.
CREATE FUNCTION public.app_project_material() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.has('inventory', 'project_files.view') THEN
    RAISE EXCEPTION 'not_allowed: Project material needs its permission' USING ERRCODE = 'WS403';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(x.row ORDER BY x.name, x.id), '[]'::jsonb) FROM (
    SELECT p.id, coalesce(nullif(p.data->>'project_name', ''), nullif(p.data->>'name', ''), '') AS name, jsonb_build_object(
      'id', p.id,
      'name', coalesce(nullif(p.data->>'project_name', ''), nullif(p.data->>'name', ''), ''),
      'photos', (SELECT count(DISTINCT f.id) FROM public.file_links l JOIN public.files f ON f.id = l.file_id
                  WHERE l.record_id = p.id AND f.kind = 'image' AND app_private.file_may_leave(f, 'clients')
                    AND coalesce(f.document_type, '') NOT IN ('plan', 'floor_plan', 'price_list', 'payment_plan')),
      'videos', (SELECT count(DISTINCT f.id) FROM public.file_links l JOIN public.files f ON f.id = l.file_id
                  WHERE l.record_id = p.id AND f.kind = 'video' AND app_private.file_may_leave(f, 'clients')),
      'brochure', EXISTS (SELECT 1 FROM public.file_links l JOIN public.files f ON f.id = l.file_id
                  WHERE l.record_id = p.id AND app_private.file_may_leave(f, 'clients')
                    AND (f.document_type = 'brochure' OR f.primary_category = 'brochure')),
      'price_list', CASE
          WHEN EXISTS (SELECT 1 FROM public.file_links l JOIN public.files f ON f.id = l.file_id
                        WHERE l.record_id = p.id AND f.document_type = 'price_list' AND app_private.file_may_leave(f, 'clients')) THEN 'ok'
          WHEN EXISTS (SELECT 1 FROM public.file_links l JOIN public.files f ON f.id = l.file_id
                        WHERE l.record_id = p.id AND f.document_type = 'price_list' AND f.reach_waiting AND f.archived_at IS NULL) THEN 'waiting'
          WHEN EXISTS (SELECT 1 FROM public.file_links l JOIN public.files f ON f.id = l.file_id
                        WHERE l.record_id = p.id AND f.document_type = 'price_list' AND f.valid_until <= now()) THEN 'expired'
          ELSE 'none' END,
      'units', (SELECT count(*) FROM public.records u JOIN public.models um ON um.id = u.model_id AND um.name = 'units'
                 WHERE u.data->>'project_id' = p.id::text AND app_private.unit_offered(u.data)),
      'units_without_plan', (SELECT count(*) FROM public.records u JOIN public.models um ON um.id = u.model_id AND um.name = 'units'
                 WHERE u.data->>'project_id' = p.id::text AND app_private.unit_offered(u.data)
                   AND NOT EXISTS (SELECT 1 FROM public.files f WHERE f.id::text = u.data->>'unit_plan' AND app_private.file_may_leave(f, 'clients'))),
      'waiting', (SELECT count(DISTINCT f.id) FROM public.file_links l JOIN public.files f ON f.id = l.file_id
                  WHERE f.reach_waiting AND f.archived_at IS NULL
                    AND (l.record_id = p.id OR l.record_id IN (SELECT u.id FROM public.records u JOIN public.models um ON um.id = u.model_id
                                                                 AND um.name = 'units' WHERE u.data->>'project_id' = p.id::text)))
    ) AS row
    FROM public.records p JOIN public.models m ON m.id = p.model_id AND m.name = 'all_projects') x);
END $$;

-- Property papers: every attachment on a property row the person can see, newest first.
CREATE FUNCTION public.app_pm_papers() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.has('property', 'pm.papers.view') THEN
    RAISE EXCEPTION 'not_allowed: Property papers need their permission' USING ERRCODE = 'WS403';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('file_id', f.id, 'name', coalesce(nullif(f.title, ''), f.original_name),
      'mime_type', f.mime_type, 'kind', f.kind, 'document_type', f.document_type, 'reach', f.reach, 'entity', x.entity,
      'entity_id', x.entity_id, 'role', x.kind, 'added_at', x.added_at,
      'label', CASE x.entity
        WHEN 'unit' THEN (SELECT coalesce(nullif(u.label, ''), u.unit_number) FROM public.app_pm_units u WHERE u.id = x.entity_id)
        WHEN 'building' THEN (SELECT coalesce(nullif(b.name_ar, ''), b.name_en) FROM public.app_pm_buildings b WHERE b.id = x.entity_id)
        WHEN 'lease' THEN (SELECT l.number FROM public.app_pm_leases l WHERE l.id = x.entity_id)
        WHEN 'party' THEN (SELECT coalesce(nullif(p.name_ar, ''), p.name_en) FROM public.app_pm_parties p WHERE p.id = x.entity_id)
        WHEN 'request' THEN (SELECT r.title FROM public.app_pm_requests r WHERE r.id = x.entity_id)
      END) ORDER BY x.added_at DESC), '[]'::jsonb)
    FROM public.app_pm_files x JOIN public.files f ON f.id = x.file_id
   WHERE x.removed_at IS NULL AND f.status = 'active' AND app_private.pm_entity_visible(x.entity, x.entity_id));
END $$;

-- Pure checks on a row's own data; the material read runs as the caller and needs them.
GRANT EXECUTE ON FUNCTION app_private.unit_offered(jsonb) TO authenticated;
REVOKE ALL ON FUNCTION app_private.file_type_shelf(text), app_private.file_shelf_manager(text), app_private.file_can_edit(public.files),
  app_private.file_edit_apply(uuid, jsonb), public.app_file_edit(uuid, jsonb), public.app_file_rights(uuid[]), app_private.company_paper_ok(uuid), app_private.file_use_count(uuid), app_private.file_other_uses(uuid),
  public.app_file_uses(uuid), public.app_project_material(), public.app_pm_papers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.file_type_shelf(text), app_private.file_shelf_manager(text), app_private.file_can_edit(public.files),
  app_private.file_edit_apply(uuid, jsonb), public.app_file_edit(uuid, jsonb), public.app_file_rights(uuid[]), app_private.company_paper_ok(uuid), app_private.file_use_count(uuid), app_private.file_other_uses(uuid),
  public.app_file_uses(uuid), public.app_project_material(), public.app_pm_papers() TO authenticated;

REVOKE ALL ON FUNCTION app_private.reach_rank(text), app_private.file_can_approve(text),
  app_private.file_may_set_reach(text, text, text), app_private.files_reach_set(),
  app_private.file_may_leave(public.files, text), app_private.record_papers_visible(uuid, uuid, jsonb),
  app_private.file_library_open(), app_private.file_reach_apply(uuid, text), public.app_file_reach_set(uuid, text)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.files_reach_set() FROM authenticated;
GRANT EXECUTE ON FUNCTION app_private.reach_rank(text), app_private.file_can_approve(text), app_private.file_may_leave(public.files, text),
  app_private.file_may_set_reach(text, text, text), app_private.record_papers_visible(uuid, uuid, jsonb),
  app_private.file_library_open(), app_private.file_reach_apply(uuid, text), public.app_file_reach_set(uuid, text)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- The company profile (owner, 2026-11-01).
--
-- The app is branded Wassel for every company. Everything a company's own
-- customers see carries that company's identity, so its facts live here, in one
-- row, instead of in code: display and legal names, logo, stamp, website, support
-- phone and email, address, commercial registration and primary brand colour.
--
-- * company.profile.manage opens the Settings screen and every write. System
--   owners pass every check; the Technical workspace's admin role holds it.
-- * app_company_profile_public() is the only anonymous read. It returns what a
--   customer page shows and nothing else: no stamp, no commercial registration.
-- * The logo lives in a public bucket because customer pages have no account.
--   The stamp lives in a private one: only signed-in people can reach it.
-- * {{company}} in a message template is filled from this row (app_private
--   .company_fill here, src/lib/companyProfile in the app).
--
-- The second half brings databases that ran the earlier chain in line with the
-- edited files: a replayed chain starts neutral and finds nothing to change.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- permission
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort)
VALUES ('company.profile.manage', 'technical', false, false,
        'Company profile: name, logo, contact details and legal facts',
        'ملف الشركة: الاسم والشعار وبيانات التواصل والبيانات النظامية', 85)
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, 'company.profile.manage', 'all' FROM public.app_workspace_roles r
 WHERE r.workspace_id = app_private.workspace_of_kind('technical') AND r.key = 'admin'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- the row
CREATE TABLE public.app_company_profile (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  display_name_ar text NOT NULL DEFAULT '' CHECK (char_length(display_name_ar) <= 120),
  display_name_en text NOT NULL DEFAULT '' CHECK (char_length(display_name_en) <= 120),
  legal_name_ar text NOT NULL DEFAULT '' CHECK (char_length(legal_name_ar) <= 250),
  legal_name_en text NOT NULL DEFAULT '' CHECK (char_length(legal_name_en) <= 250),
  -- Objects in the company-public and company-private buckets.
  logo_path text CHECK (logo_path IS NULL OR logo_path ~ '^logo/[0-9a-f-]{36}\.(png|jpg|webp)$'),
  stamp_path text CHECK (stamp_path IS NULL OR stamp_path ~ '^stamp/[0-9a-f-]{36}\.(png|jpg)$'),
  website text CHECK (website IS NULL OR char_length(website) <= 200),
  support_phone text NOT NULL DEFAULT '' CHECK (char_length(support_phone) <= 40),
  support_email text NOT NULL DEFAULT '' CHECK (char_length(support_email) <= 200),
  address_ar text NOT NULL DEFAULT '' CHECK (char_length(address_ar) <= 500),
  address_en text NOT NULL DEFAULT '' CHECK (char_length(address_en) <= 500),
  commercial_registration text NOT NULL DEFAULT '' CHECK (char_length(commercial_registration) <= 40),
  primary_color text NOT NULL DEFAULT '' CHECK (primary_color = '' OR primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  version integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.app_company_profile(id) VALUES (true);

-- Reads and writes go only through the functions below.
ALTER TABLE public.app_company_profile ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_company_profile FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- reads
-- What a customer page needs. Every other field stays out of this function.
CREATE FUNCTION public.app_company_profile_public() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'display_name_ar', display_name_ar, 'display_name_en', display_name_en,
    'legal_name_ar', legal_name_ar, 'legal_name_en', legal_name_en,
    'logo_path', logo_path, 'website', coalesce(website, ''),
    'support_phone', support_phone, 'support_email', support_email,
    'address_ar', address_ar, 'address_en', address_en,
    'primary_color', primary_color)
  FROM public.app_company_profile WHERE id $$;

-- The whole row for people inside the company: documents print the commercial
-- registration, and the Settings screen edits everything.
CREATE FUNCTION public.app_company_profile_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p public.app_company_profile;
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  SELECT * INTO p FROM public.app_company_profile WHERE id;
  RETURN (to_jsonb(p) - 'id' - 'updated_by') || jsonb_build_object(
    'website', coalesce(p.website, ''),
    'updated_by', (SELECT coalesce(nullif(name_ar, ''), name_en) FROM public.users WHERE id = p.updated_by),
    'can_edit', app_private.has('technical', 'company.profile.manage'));
END $$;

-- ---------------------------------------------------------------- write
CREATE FUNCTION public.app_company_profile_save(p_profile jsonb, p_base_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cur public.app_company_profile; actor uuid := app_private.app_user_id();
  name_ar text := btrim(coalesce(p_profile->>'display_name_ar', ''));
  name_en text := btrim(coalesce(p_profile->>'display_name_en', ''));
  site text := btrim(coalesce(p_profile->>'website', ''));
  phone text := btrim(coalesce(p_profile->>'support_phone', ''));
  mail text := btrim(coalesce(p_profile->>'support_email', ''));
  color text := btrim(coalesce(p_profile->>'primary_color', ''));
BEGIN
  IF NOT app_private.has('technical', 'company.profile.manage') THEN
    RAISE EXCEPTION 'Permission required: company profile' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_profile) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid company profile'; END IF;
  SELECT * INTO cur FROM public.app_company_profile WHERE id FOR UPDATE;
  IF p_base_version IS DISTINCT FROM cur.version THEN
    RAISE EXCEPTION 'The company profile was changed by someone else; reload it before saving' USING ERRCODE = 'WS409';
  END IF;
  IF name_ar = '' AND name_en = '' THEN RAISE EXCEPTION 'Enter the company name in Arabic or English'; END IF;
  IF site <> '' AND site !~* '^(https?://)?[a-z0-9-]+(\.[a-z0-9-]+)+(/[^\s]*)?$' THEN RAISE EXCEPTION 'Enter a valid website address'; END IF;
  IF phone <> '' AND phone !~ '^\+?[0-9][0-9 ()-]{3,38}$' THEN RAISE EXCEPTION 'Enter a valid support phone number'; END IF;
  IF mail <> '' AND mail !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN RAISE EXCEPTION 'Enter a valid support email'; END IF;
  IF color <> '' AND color !~ '^#[0-9A-Fa-f]{6}$' THEN RAISE EXCEPTION 'Enter the brand colour as a hex value such as #1F4E79'; END IF;
  UPDATE public.app_company_profile SET
    display_name_ar = name_ar, display_name_en = name_en,
    legal_name_ar = btrim(coalesce(p_profile->>'legal_name_ar', '')),
    legal_name_en = btrim(coalesce(p_profile->>'legal_name_en', '')),
    logo_path = nullif(btrim(coalesce(p_profile->>'logo_path', '')), ''),
    stamp_path = nullif(btrim(coalesce(p_profile->>'stamp_path', '')), ''),
    website = nullif(site, ''), support_phone = phone, support_email = mail,
    address_ar = btrim(coalesce(p_profile->>'address_ar', '')),
    address_en = btrim(coalesce(p_profile->>'address_en', '')),
    commercial_registration = btrim(coalesce(p_profile->>'commercial_registration', '')),
    primary_color = color,
    version = version + 1, updated_by = actor, updated_at = now()
  WHERE id;
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (actor, app_private.workspace_of_kind('technical'), 'company_profile.save', jsonb_build_object('version', cur.version + 1));
  RETURN public.app_company_profile_get();
END $$;

REVOKE ALL ON FUNCTION public.app_company_profile_public(), public.app_company_profile_get(),
  public.app_company_profile_save(jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_company_profile_public() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.app_company_profile_get(), public.app_company_profile_save(jsonb, integer) TO authenticated, service_role;

-- ---------------------------------------------------------------- templates
-- The name a message uses: the language's display name, the other language's,
-- the legal name, then a neutral word. A customer never reads a placeholder.
CREATE FUNCTION app_private.company_name(p_lang text DEFAULT 'ar') RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(
    nullif(CASE WHEN p_lang = 'en' THEN display_name_en ELSE display_name_ar END, ''),
    nullif(CASE WHEN p_lang = 'en' THEN display_name_ar ELSE display_name_en END, ''),
    nullif(CASE WHEN p_lang = 'en' THEN legal_name_en ELSE legal_name_ar END, ''),
    nullif(CASE WHEN p_lang = 'en' THEN legal_name_ar ELSE legal_name_en END, ''),
    CASE WHEN p_lang = 'en' THEN 'our team' ELSE 'فريقنا' END)
  FROM public.app_company_profile WHERE id $$;

CREATE FUNCTION app_private.company_fill(p_text text, p_lang text DEFAULT 'ar') RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT replace(p_text, '{{company}}', app_private.company_name(p_lang)) $$;

-- Held customer messages carry the finished text, so whatever sends them later
-- reads no placeholder. Bookkeeping: it never fails the write it watches.
CREATE FUNCTION app_private.customer_outbox_fill_company() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE k text;
BEGIN
  FOREACH k IN ARRAY ARRAY['message_ar', 'message_en'] LOOP
    IF NEW.payload->>k LIKE '%{{company}}%' THEN
      NEW.payload := jsonb_set(NEW.payload, ARRAY[k], to_jsonb(app_private.company_fill(NEW.payload->>k, right(k, 2))));
    END IF;
  END LOOP;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'customer outbox company fill failed: %', SQLERRM;
  RETURN NEW;
END $$;
CREATE TRIGGER app_customer_outbox_fill_company BEFORE INSERT ON public.app_customer_outbox
  FOR EACH ROW EXECUTE FUNCTION app_private.customer_outbox_fill_company();

REVOKE ALL ON FUNCTION app_private.company_name(text), app_private.company_fill(text, text),
  app_private.customer_outbox_fill_company() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- files
DO $storage$
BEGIN
  IF to_regclass('storage.objects') IS NULL THEN RETURN; END IF;
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES
    ('company-public', 'company-public', true, 2097152, ARRAY['image/png', 'image/jpeg', 'image/webp']),
    ('company-private', 'company-private', false, 2097152, ARRAY['image/png', 'image/jpeg'])
  ON CONFLICT (id) DO NOTHING;
  CREATE POLICY app_company_files_read ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id IN ('company-public', 'company-private') AND (SELECT app_private.app_user_id()) IS NOT NULL);
  CREATE POLICY app_company_files_insert ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id IN ('company-public', 'company-private') AND app_private.has('technical', 'company.profile.manage'));
  CREATE POLICY app_company_files_delete ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id IN ('company-public', 'company-private') AND app_private.has('technical', 'company.profile.manage'));
END $storage$;

-- ---------------------------------------------------------------- reservations need the company's own form
-- The form now starts blank, so nothing is issued until the company has written
-- its terms and bank details. The earlier file carries this check now, so only a
-- database that ran the earlier chain has the old one.
DO $form$
DECLARE d text := pg_get_functiondef('app_private.reservation_document(uuid,uuid,jsonb,jsonb)'::regprocedure);
  old_check text := $t$IF form.id IS NULL THEN RAISE EXCEPTION 'Set up the reservation form in Sales settings first'; END IF;$t$;
  new_check text := $t$IF form.id IS NULL OR jsonb_array_length(coalesce(form.form->'terms','[]'::jsonb))=0 OR NULLIF(btrim(form.form->'bank'->>'iban'),'') IS NULL THEN RAISE EXCEPTION 'Set up the reservation form in Sales settings first'; END IF;$t$;
BEGIN
  IF position(old_check IN d) > 0 THEN EXECUTE replace(d, old_check, new_check); END IF;
  IF position(new_check IN pg_get_functiondef('app_private.reservation_document(uuid,uuid,jsonb,jsonb)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'Reservation form check missing from reservation_document';
  END IF;
END $form$;

-- ---------------------------------------------------------------- report: projects are the company's own
CREATE OR REPLACE FUNCTION app_private.whatsapp_insight_messages(p_start timestamptz,p_end timestamptz)
RETURNS TABLE(contact_id text,message_id text,occurred_at timestamptz,direction text,kind text,
 human_sender text,author text,source_error text,body text,sales_request boolean,topics text[],projects text[])
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$
 WITH normalized AS MATERIALIZED (
   SELECT m.*,translate(regexp_replace(lower(coalesce(m.body,'')),'[ـًٌٍَُِّْٰ]','','g'),
     'أإآى٠١٢٣٤٥٦٧٨٩','اااي0123456789') n
   FROM app_private.whatsapp_report_messages(p_start,p_end) m
 ), known_projects AS MATERIALIZED (
   SELECT DISTINCT btrim(r.data->>'project_name') AS name,
     translate(regexp_replace(lower(btrim(r.data->>'project_name')),'[ـًٌٍَُِّْٰ]','','g'),
       'أإآى٠١٢٣٤٥٦٧٨٩','اااي0123456789') AS key
   FROM public.records r JOIN public.models pm ON pm.id=r.model_id
   WHERE pm.name='all_projects' AND nullif(btrim(r.data->>'project_name'),'') IS NOT NULL
 ), classified AS MATERIALIZED (
   SELECT n.*,ARRAY(SELECT kp.name FROM known_projects kp WHERE position(kp.key IN n.n)>0 ORDER BY kp.name) mentioned,
     direction='in' AND n !~ '^(العودة|عودة)' AND n !~ '(لا اريد|لا ارغب|لا احتاج|ما ابي|ما ابغي|ما ابغى|do not|don.t|no thanks)'
     AND (n IN ('التحدث مع المبيعات','تحدث مع المبيعات')
       OR n ~ '(ارغب|اريد|ابي|ابغي|ابغى|احتاج|ممكن|لو سمحت|بانتظار|انتظر|اتحدث|اكلم|اتواصل|التحدث|تحدث|تواصل|الاتصال|اتصال|رقم).{0,55}(المبيعات|موظف|مندوب|بشري)'
       OR n ~ '(المبيعات|موظف|مندوب).{0,35}(يتواصل|يكلمني|يتصل|تواصل معي)'
       OR n ~ '(speak|talk|connect|contact|call|want|need).{0,40}(sales|human|agent|representative)') requested
   FROM normalized n
 )
 SELECT contact_id,message_id,occurred_at,direction,kind,human_sender,author,source_error,body,requested,
   CASE WHEN direction='in' AND n !~ '^(العودة|عودة)' THEN array_remove(ARRAY[
     CASE WHEN n ~ '(مشروع|مشاريع|تفاصيل|فلل|شقق|projects?|details|villas?|apartments?)' OR cardinality(mentioned)>0 THEN 'projects' END,
     CASE WHEN n ~ '(متاح|متوفر|available|availability)' THEN 'availability' END,
     CASE WHEN n ~ '(سعر|اسعار|تكلف|prices?|cost)' THEN 'price' END,
     CASE WHEN n ~ '(تمويل|اقساط|قسط|دفعة|بنك|mortgage|financ|installment)' THEN 'finance' END,
     CASE WHEN n ~ '(زيار|معاين|visit|viewing)' THEN 'visit' END,
     CASE WHEN n ~ '(صيان|اصلاح|maintenance|repair)' THEN 'maintenance' END,
     CASE WHEN requested THEN 'sales' END
   ],NULL) ELSE ARRAY[]::text[] END,
   CASE WHEN direction='in' THEN mentioned ELSE ARRAY[]::text[] END
 FROM classified
$function$;
ALTER FUNCTION app_private.whatsapp_insight_messages(timestamptz,timestamptz) ROWS 200000;

-- ---------------------------------------------------------------- databases that ran the earlier chain
-- The earlier files were edited to stop seeding the source company's wording, but
-- a company that already ran them keeps what they wrote. The words below are the
-- exact old wording; scripts/product/check-neutral.mjs lists this file as the one
-- exception, because this is the only place that can name what it removes.
CREATE FUNCTION pg_temp.neutral(p_text text) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE out text := p_text; pair text[];
BEGIN
  FOREACH pair SLICE 1 IN ARRAY ARRAY[
    ['من الخيول العربية', 'من {{company}}'],
    ['في أقرب وقت. — الخيول العربية', 'في أقرب وقت. — {{company}}'],
    ['from Alkhoyool.', 'from {{company}}.'],
    ['we will call you back shortly. Alkhoyool', 'we will call you back shortly. {{company}}'],
    ['الخيول — إنتاج فيديو', 'إنتاج فيديو'],
    ['الخيول — إنتاج منشور', 'إنتاج منشور'],
    ['Alkhoyool video production', 'Video production'],
    ['Alkhoyool post production', 'Post production'],
    ['''Alkhoyool paused ''', '''Paused '''],
    ['-- Alkhoyool Sales (2026-10-13):', '-- Sales (2026-10-13):'],
    ['''reservation_number'', ''الخيول'')', '''reservation_number'', ''نسخة'')'],
    ['''الخيول العربية'',''Alkhoyool'',COALESCE', '''حساب إنستغرام الشركة'',''Company Instagram'',COALESCE'],
    ['''Alkhoyool administrator required''', '''Administrator required'''],
    ['''Invalid Alkhoyool session''', '''Invalid session''']
  ] LOOP
    out := replace(out, pair[1], pair[2]);
  END LOOP;
  RETURN out;
END $$;

-- The untouched seed, known by its fingerprint so this file never repeats the
-- bank details it replaces. A company's own saved form is a later version.
ALTER TABLE public.app_reservation_form_versions DISABLE TRIGGER app_reservation_form_versions_immutable;
UPDATE public.app_reservation_form_versions SET form = jsonb_build_object(
    'title', 'نموذج حجز وحدة', 'terms', '[]'::jsonb,
    'bank', jsonb_build_object('name', '', 'account_name', '', 'iban', ''),
    'fee', 0, 'days', 2, 'projects', '{}'::jsonb,
    'signatory', jsonb_build_object('name', '', 'title', ''), 'signature_image', NULL, 'stamp_image', NULL)
 WHERE version = 1 AND created_by IS NULL AND md5(form::text) = '1bc2d2efa1c8ebc0823bd5298bc852dd';
ALTER TABLE public.app_reservation_form_versions ENABLE TRIGGER app_reservation_form_versions_immutable;

UPDATE public.app_sales_policy SET catalog = pg_temp.neutral(catalog::text)::jsonb WHERE catalog::text <> pg_temp.neutral(catalog::text);
UPDATE public.app_sales_policy_versions SET catalog = pg_temp.neutral(catalog::text)::jsonb WHERE catalog::text <> pg_temp.neutral(catalog::text);
UPDATE public.app_service_rules SET apology = pg_temp.neutral(apology::text)::jsonb WHERE apology::text <> pg_temp.neutral(apology::text);
UPDATE public.app_service_rule_versions SET rules = pg_temp.neutral(rules::text)::jsonb WHERE rules::text <> pg_temp.neutral(rules::text);
UPDATE public.workflows SET label_ar = pg_temp.neutral(label_ar), label_en = pg_temp.neutral(label_en)
 WHERE label_ar <> pg_temp.neutral(label_ar) OR label_en <> pg_temp.neutral(label_en);
UPDATE public.workflow_versions SET definition = pg_temp.neutral(definition::text)::jsonb WHERE definition::text <> pg_temp.neutral(definition::text);

DO $functions$
DECLARE f record; src text; fixed text;
BEGIN
  FOR f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname IN ('public', 'app_private') AND p.prokind IN ('f', 'p')
              AND p.prosrc ~* 'alkhoyool|الخيول' LOOP
    src := pg_get_functiondef(f.oid);
    fixed := pg_temp.neutral(src);
    IF fixed ~* 'alkhoyool|الخيول' THEN RAISE EXCEPTION 'Unhandled wording in %', f.oid::regprocedure; END IF;
    EXECUTE fixed;
  END LOOP;
END $functions$;

DROP FUNCTION pg_temp.neutral(text);

NOTIFY pgrst, 'reload schema';
COMMIT;

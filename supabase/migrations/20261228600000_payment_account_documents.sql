-- Payment account documents (docs/payments-documents.md): Settings → Online payments → Payment account documents.
--
-- Before a company can take card payments through Wassel, the payment provider opens a "payment account" for it and
-- asks for papers: the commercial registration, the bank IBAN certificate, each owner's ID and so on. The provider's
-- own answer decides which papers and how many (its required_documents); each paper has a few typed details besides
-- the file. The provider gives no accepted/refused flag per paper: only the account's status and a list of reason
-- codes, and a Nafath signing link once the owner's ID is in.
--
-- What this adds, for this company only (each company has its own database and storage):
-- * Two Technical permissions, payments.documents.view and payments.documents.edit, seeded only to the Technical roles
--   that already hold billing.pay (the company's owners and administrators who pay Wassel by card). System owners pass
--   every check anyway. Nobody else gets them; the owner grants them per role afterwards.
-- * app_payment_account: one row, what the provider last said (status, reasons, required papers, signature).
--   Written only by service-role functions, from the provider's own answers.
-- * app_payment_account_documents: one row per paper (type and number for repeated types, owner 1, owner 2), its typed
--   details, its file in the private bucket payment-documents, and its state (draft, ready, sent).
-- * Personal data (an ID number, an IBAN, a date of birth, a mobile, an owner's or signatory's address) is stored in
--   full only so the server can send it to the provider. NO read returns it in full, to anyone: the signed-in read
--   (app_payment_documents_read) masks it, the table's columns that hold it are not granted to signed-in people, and
--   the only function that returns it whole is service-role only (app_payment_documents_to_send), called by the server
--   right before it sends the papers to the provider's allowlisted host. Decision: strict, no "stronger key" that
--   unmasks, because nobody in the company needs to read these values back from Wassel (they have the papers).
-- * Files live in the private bucket payment-documents with no policy for signed-in people: only the server (service
--   role) reads or writes an object, and only at a path that belongs to a row of this table
--   (<document id>/<random id>.<ext>). A file opens to a holder of payments.documents.view through a one-minute
--   signed address the server makes after app_payment_document_file says yes.
-- * Who signs for the company (app_payment_account.signatory_type): the owner, a signatory under the articles of
--   association (commercial_contract) or a power of attorney (power_of_attorney), with how many signatories. The
--   provider takes it only when the account is opened, so it is answered before: Wassel's opening step reads it
--   (app_payment_account_opening) and it cannot change afterwards here. After opening, the papers follow the
--   provider's own list.
-- * The CR number and the VAT number are never typed here: they come from the Company profile
--   (app_company_profile.commercial_registration and .vat_number), when saved and when sent.
-- * No AI: these files are not rows of public.files, so the file AI worker, the project reader and every other reader
--   never see them. They leave the company only to the payment provider.
--
-- Writes happen only through SECURITY DEFINER functions with a fixed search_path. The server checks the permission
-- under the caller's own token (app_payment_documents_may) and every service-role step checks it again for the person
-- behind the call (p_auth_uid). Backward compatible and replayable: new keys, tables, a bucket and functions only; no
-- company data.

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('payments.documents.view', 'technical', false, false, 'See the payment account''s documents and their review',
  'عرض مستندات حساب الدفع ومراجعتها', 106),
 ('payments.documents.edit', 'technical', false, true, 'Upload the payment account''s documents and send them for review',
  'رفع مستندات حساب الدفع وإرسالها للمراجعة', 107)
ON CONFLICT (key) DO NOTHING;

-- Only the roles that already pay Wassel by card (billing.pay: the company's owners and administrators).
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, k.key, 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'technical'
  CROSS JOIN (VALUES ('payments.documents.view'), ('payments.documents.edit')) AS k(key)
 WHERE rp.permission_key = 'billing.pay'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- the account
CREATE TABLE IF NOT EXISTS public.app_payment_account (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  provider_merchant_id text CHECK (provider_merchant_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  provider_status text NOT NULL DEFAULT 'not_opened' CHECK (provider_status IN
    ('not_opened', 'pending', 'missing_docs', 'under_review', 'semi_active', 'active', 'hold', 'rejected', 'disabled')),
  -- The provider's reason codes, as it sent them (the screen words them; it never shows a code).
  reasons text[] NOT NULL DEFAULT '{}' CHECK (cardinality(reasons) <= 60
    AND array_to_string(reasons, ',') ~ '^([a-z0-9_]{1,64}(,|$))*$'),
  -- [{"type": "...", "required_count": n, "requires_upload": bool}], from the provider.
  required_documents jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(required_documents) = 'array'),
  documents_complete boolean NOT NULL DEFAULT false,
  signature_status text NOT NULL DEFAULT 'unsigned' CHECK (signature_status IN ('unsigned', 'initiated', 'signed')),
  signature_url text CHECK (char_length(signature_url) <= 2000 AND signature_url ~ '^https://[^[:space:]<>"]+$'),
  sent_for_review_at timestamptz,
  -- Who signs the provider's contract for the company, as the person answered on the page.
  signatory_type text NOT NULL DEFAULT 'owner' CHECK (signatory_type IN ('owner', 'commercial_contract', 'power_of_attorney')),
  signatory_count integer NOT NULL DEFAULT 1 CHECK (signatory_count BETWEEN 1 AND 5),
  -- When the provider's review was last read back by a refresh (never the send's own answer). A paper sent before this
  -- that a reason still names needs a new file, however often the same reason comes back.
  reasons_read_at timestamptz,
  last_read_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- the documents
CREATE TABLE IF NOT EXISTS public.app_payment_account_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_type text NOT NULL CHECK (doc_type IN ('activity_license', 'bank_iban_certificate', 'commercial_registration', 'company_address',
    'freelance_certificate', 'investment_license', 'official_letter', 'owner_address', 'owner_id', 'power_of_attorney', 'signatory_address',
    'signatory_id', 'vat_certificate', 'memorandum_of_association', 'other')),
  -- Owner 1, owner 2…: the provider asks for a type as many times as its required_count.
  doc_index integer NOT NULL DEFAULT 1 CHECK (doc_index BETWEEN 1 AND 20),
  -- The typed details in full (masked in every read; see the head of this file).
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  file_path text,
  file_name text CHECK (char_length(file_name) BETWEEN 1 AND 200),
  file_mime text CHECK (file_mime IN ('application/pdf', 'image/png', 'image/jpeg', 'image/webp')),
  file_size integer CHECK (file_size BETWEEN 1 AND 3145728),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'ready', 'sent')),
  provider_document_id text CHECK (provider_document_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  sent_at timestamptz,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_payment_account_documents_one UNIQUE (doc_type, doc_index),
  -- A file is always this row's own: <row id>/<random id>.<ext>, in the private bucket.
  CONSTRAINT app_payment_account_documents_own_path CHECK (file_path IS NULL
    OR (file_path ~ '^[0-9a-f-]{36}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|png|jpg|webp)$'
        AND split_part(file_path, '/', 1) = id::text)),
  CONSTRAINT app_payment_account_documents_file_parts CHECK ((file_path IS NULL) = (file_name IS NULL)
    AND (file_path IS NULL) = (file_mime IS NULL) AND (file_path IS NULL) = (file_size IS NULL)),
  CONSTRAINT app_payment_account_documents_sent CHECK (state <> 'sent' OR provider_document_id IS NOT NULL)
);

ALTER TABLE public.app_payment_account ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_payment_account_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_payment_account, public.app_payment_account_documents FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_payment_account, public.app_payment_account_documents TO service_role;
-- Signed-in holders of the view key may read the columns that hold no personal data and no storage path; the details
-- and the file path are never granted. Writes are not granted at all.
GRANT SELECT (id, provider_status, reasons, required_documents, documents_complete, signature_status, signatory_type, signatory_count, sent_for_review_at,
  reasons_read_at, last_read_at, updated_at) ON public.app_payment_account TO authenticated;
GRANT SELECT (id, doc_type, doc_index, file_name, file_mime, file_size, state, sent_at, updated_at)
  ON public.app_payment_account_documents TO authenticated;
DROP POLICY IF EXISTS app_payment_account_view ON public.app_payment_account;
CREATE POLICY app_payment_account_view ON public.app_payment_account FOR SELECT TO authenticated
  USING ((SELECT app_private.has('technical', 'payments.documents.view')));
DROP POLICY IF EXISTS app_payment_account_documents_view ON public.app_payment_account_documents;
CREATE POLICY app_payment_account_documents_view ON public.app_payment_account_documents FOR SELECT TO authenticated
  USING ((SELECT app_private.has('technical', 'payments.documents.view')));

-- ---------------------------------------------------------------- the private bucket
-- No policy on storage.objects names it, so signed-in people can neither list, read nor write its files: the server
-- does, with the service role, for the paths of this table only.
DO $bucket$
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN RETURN; END IF;
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('payment-documents', 'payment-documents', false, 3145728, ARRAY['application/pdf', 'image/png', 'image/jpeg', 'image/webp'])
  ON CONFLICT (id) DO NOTHING;
END $bucket$;

-- ---------------------------------------------------------------- checks and masking
-- The details a paper takes, exactly as the provider's documents API asks (keys outside the list are refused).
CREATE OR REPLACE FUNCTION app_private.payment_doc_details_ok(p_type text, p_details jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  allowed text[];
  k text;
  v text;
BEGIN
  IF p_details IS NULL OR jsonb_typeof(p_details) <> 'object' THEN RETURN false; END IF;
  allowed := CASE p_type
    WHEN 'commercial_registration' THEN ARRAY['number']
    WHEN 'bank_iban_certificate' THEN ARRAY['holder', 'iban']
    WHEN 'owner_id' THEN ARRAY['id', 'date_of_birth', 'mobile']
    WHEN 'signatory_id' THEN ARRAY['id', 'date_of_birth', 'mobile']
    WHEN 'owner_address' THEN ARRAY['name', 'street', 'district', 'building_number', 'secondary_number', 'postal_code', 'city', 'country']
    WHEN 'signatory_address' THEN ARRAY['name', 'street', 'district', 'building_number', 'secondary_number', 'postal_code', 'city', 'country']
    WHEN 'company_address' THEN ARRAY['name', 'street', 'district', 'building_number', 'secondary_number', 'postal_code', 'city', 'country']
    WHEN 'vat_certificate' THEN ARRAY['number']
    WHEN 'activity_license' THEN ARRAY['number']
    WHEN 'power_of_attorney' THEN ARRAY['number']
    WHEN 'investment_license' THEN ARRAY['number', 'expiry_date']
    WHEN 'freelance_certificate' THEN ARRAY['number', 'expiry_date']
    WHEN 'official_letter' THEN ARRAY['description']
    WHEN 'other' THEN ARRAY['description']
    WHEN 'memorandum_of_association' THEN ARRAY[]::text[]
  END;
  IF allowed IS NULL THEN RETURN false; END IF;
  FOR k, v IN SELECT e.key, e.value FROM jsonb_each_text(p_details) e LOOP
    IF NOT (k = ANY(allowed)) OR jsonb_typeof(p_details->k) <> 'string' OR v IS NULL OR char_length(v) > 255 OR btrim(v) = '' THEN RETURN false; END IF;
    IF k = 'iban' AND v !~ '^SA[0-9]{22}$' THEN RETURN false; END IF;
    IF k = 'id' AND v !~ '^[12][0-9]{9}$' THEN RETURN false; END IF;
    IF k = 'mobile' AND v !~ '^05[0-9]{8}$' THEN RETURN false; END IF;
    IF k IN ('date_of_birth', 'expiry_date') AND v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN false; END IF;
    IF k = 'country' AND v !~ '^[A-Z]{2}$' THEN RETURN false; END IF;
    IF k = 'number' AND p_type = 'commercial_registration' AND v !~ '^[17][0-9]{9}$' THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END $$;

-- What a read may show of the details. An ID number keeps its first digit and last two, an IBAN its country and last
-- four, a mobile its first two and last two digits, an account holder's name its first word (its first letter when it is
-- one word: a freelancer's own name); a date of birth and a person's address (but the city) are hidden.
CREATE OR REPLACE FUNCTION app_private.payment_doc_masked(p_type text, p_details jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  out jsonb := '{}'::jsonb;
  k text;
  v text;
BEGIN
  IF p_details IS NULL OR jsonb_typeof(p_details) <> 'object' THEN RETURN '{}'::jsonb; END IF;
  FOR k, v IN SELECT e.key, e.value FROM jsonb_each_text(p_details) e LOOP
    out := out || jsonb_build_object(k, CASE
      WHEN k = 'id' THEN left(v, 1) || repeat('•', greatest(char_length(v) - 3, 1)) || right(v, 2)
      WHEN k = 'iban' THEN left(v, 2) || '•• •••• ' || right(v, 4)
      WHEN k = 'mobile' THEN left(v, 2) || repeat('•', greatest(char_length(v) - 4, 1)) || right(v, 2)
      WHEN k = 'date_of_birth' THEN '••••-••-••'
      WHEN k = 'holder' THEN CASE WHEN btrim(v) ~ '\s' THEN split_part(btrim(v), ' ', 1) || ' •••' ELSE left(btrim(v), 1) || '•••' END
      WHEN p_type IN ('owner_address', 'signatory_address') AND k NOT IN ('city', 'country') THEN '•••'
      ELSE v END);
  END LOOP;
  RETURN out;
END $$;

-- The company's CR or VAT number from its Company profile, when it is one the provider accepts; otherwise null.
CREATE OR REPLACE FUNCTION app_private.payment_docs_profile_number(p_type text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text;
BEGIN
  IF p_type = 'commercial_registration' THEN
    SELECT btrim(p.commercial_registration) INTO v FROM public.app_company_profile p WHERE p.id;
    RETURN CASE WHEN v ~ '^[17][0-9]{9}$' THEN v END;
  ELSIF p_type = 'vat_certificate' THEN
    SELECT btrim(p.vat_number) INTO v FROM public.app_company_profile p WHERE p.id;
    RETURN CASE WHEN v ~ '^3[0-9]{13}3$' THEN v END;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.payment_docs_profile_number(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.payment_docs_profile_number(text) TO service_role;

-- ---------------------------------------------------------------- who
-- The active person behind a call the server verified.
CREATE OR REPLACE FUNCTION app_private.payment_docs_actor(p_auth_uid uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v uuid;
BEGIN
  SELECT u.id INTO v FROM public.users u WHERE u.auth_uid = p_auth_uid AND u.is_active LIMIT 1;
  IF v IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  RETURN v;
END $$;

-- The person holds the Technical key (system owners hold every key).
CREATE OR REPLACE FUNCTION app_private.payment_docs_require(p_actor uuid, p_key text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF p_key NOT IN ('payments.documents.view', 'payments.documents.edit')
     OR coalesce(app_private.user_scope(app_private.workspace_of_kind('technical'), p_actor, p_key), 'none') = 'none' THEN
    RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403';
  END IF;
END $$;

REVOKE ALL ON FUNCTION app_private.payment_doc_details_ok(text, jsonb), app_private.payment_doc_masked(text, jsonb),
  app_private.payment_docs_actor(uuid), app_private.payment_docs_require(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.payment_doc_details_ok(text, jsonb), app_private.payment_doc_masked(text, jsonb),
  app_private.payment_docs_actor(uuid), app_private.payment_docs_require(uuid, text) TO service_role;

-- ---------------------------------------------------------------- signed-in reads
-- May the signed-in person see ('view') or change ('edit') the payment account's documents? Refuses with WS403.
CREATE OR REPLACE FUNCTION public.app_payment_documents_may(p_need text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF p_need NOT IN ('view', 'edit') THEN RAISE EXCEPTION 'unknown_need: %', p_need USING ERRCODE = 'WS400'; END IF;
  IF NOT app_private.has('technical', 'payments.documents.' || p_need) THEN
    RAISE EXCEPTION 'permission_required: payments.documents.%', p_need USING ERRCODE = 'WS403';
  END IF;
END $$;

-- The page: what the provider last said, and every paper with its details masked. Never a storage path.
CREATE OR REPLACE FUNCTION public.app_payment_documents_read() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a record;
BEGIN
  PERFORM public.app_payment_documents_may('view');
  SELECT * INTO a FROM public.app_payment_account WHERE id;
  RETURN jsonb_build_object(
    'can_edit', app_private.has('technical', 'payments.documents.edit'),
    'account', jsonb_build_object(
      'opened', a.provider_merchant_id IS NOT NULL,
      'status', coalesce(a.provider_status, 'not_opened'),
      'reasons', to_jsonb(coalesce(a.reasons, '{}'::text[])),
      'required_documents', coalesce(a.required_documents, '[]'::jsonb),
      'documents_complete', coalesce(a.documents_complete, false),
      'signature_status', coalesce(a.signature_status, 'unsigned'),
      -- The Nafath link only while it is waiting to be signed.
      'signature_url', CASE WHEN a.signature_status = 'initiated' THEN a.signature_url END,
      'sent_for_review_at', a.sent_for_review_at,
      'reasons_read_at', a.reasons_read_at,
      'last_read_at', a.last_read_at,
      'signatory_type', coalesce(a.signatory_type, 'owner'),
      'signatory_count', coalesce(a.signatory_count, 1)),
    -- The company's own numbers from its Company profile (not personal data), as typed there.
    'company', (SELECT jsonb_build_object('commercial_registration', btrim(p.commercial_registration), 'vat_number', btrim(p.vat_number))
      FROM public.app_company_profile p WHERE p.id),
    'documents', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', d.id, 'type', d.doc_type, 'index', d.doc_index, 'details', app_private.payment_doc_masked(d.doc_type, d.details),
        'file', CASE WHEN d.file_path IS NULL THEN NULL ELSE jsonb_build_object('name', d.file_name, 'mime', d.file_mime, 'size', d.file_size) END,
        'state', d.state, 'sent_at', d.sent_at, 'updated_at', d.updated_at,
        'updated_by', (SELECT coalesce(nullif(btrim(u.name_ar), ''), nullif(btrim(u.name_en), '')) FROM public.users u WHERE u.id = d.updated_by))
        ORDER BY d.doc_type, d.doc_index), '[]'::jsonb)
      FROM public.app_payment_account_documents d));
END $$;

REVOKE ALL ON FUNCTION public.app_payment_documents_may(text), public.app_payment_documents_read() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_payment_documents_may(text), public.app_payment_documents_read() TO authenticated, service_role;

-- ---------------------------------------------------------------- the server's steps (service role only)
-- Saves a paper's typed details. A detail left out (or empty) keeps the saved one, so a masked value never has to be
-- typed again; the whole must still be what the provider accepts. A sent paper whose details change goes back to
-- 'ready' (sent again with the next send). A paper the provider takes without a file (requires_upload false) is ready
-- as soon as its details are saved. Returns the row's id.
CREATE OR REPLACE FUNCTION public.app_payment_document_save(p_auth_uid uuid, p_type text, p_index integer, p_details jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_actor uuid := app_private.payment_docs_actor(p_auth_uid);
  v_row public.app_payment_account_documents;
  v_new jsonb := '{}'::jsonb;
  v_merged jsonb;
  v_no_upload boolean;
  k text;
  v jsonb;
BEGIN
  PERFORM app_private.payment_docs_require(v_actor, 'payments.documents.edit');
  SELECT EXISTS (SELECT 1 FROM public.app_payment_account a, jsonb_array_elements(a.required_documents) r
     WHERE a.id AND r->>'type' = p_type AND (r->>'requires_upload') = 'false') INTO v_no_upload;
  IF p_details IS NOT NULL AND jsonb_typeof(p_details) <> 'object' THEN RAISE EXCEPTION 'details_invalid: details must be an object' USING ERRCODE = 'WS422'; END IF;
  FOR k, v IN SELECT e.key, e.value FROM jsonb_each(coalesce(p_details, '{}'::jsonb)) e LOOP
    IF jsonb_typeof(v) = 'string' AND btrim(v #>> '{}') <> '' THEN v_new := v_new || jsonb_build_object(k, btrim(v #>> '{}')); END IF;
  END LOOP;
  SELECT * INTO v_row FROM public.app_payment_account_documents WHERE doc_type = p_type AND doc_index = coalesce(p_index, 1) FOR UPDATE;
  -- The CR and VAT numbers come from the Company profile only, never from what was typed.
  IF p_type IN ('commercial_registration', 'vat_certificate') THEN
    v_new := v_new - 'number';
    IF app_private.payment_docs_profile_number(p_type) IS NOT NULL THEN
      v_new := v_new || jsonb_build_object('number', app_private.payment_docs_profile_number(p_type));
    END IF;
  END IF;
  v_merged := coalesce(v_row.details, '{}'::jsonb) || v_new;
  IF NOT app_private.payment_doc_details_ok(p_type, v_merged) THEN
    RAISE EXCEPTION 'details_invalid: %', p_type USING ERRCODE = 'WS422';
  END IF;
  IF v_row.id IS NULL THEN
    INSERT INTO public.app_payment_account_documents(doc_type, doc_index, details, state, updated_by)
    VALUES (p_type, coalesce(p_index, 1), v_merged, CASE WHEN v_no_upload AND v_merged <> '{}'::jsonb THEN 'ready' ELSE 'draft' END, v_actor)
    RETURNING * INTO v_row;
  ELSIF v_merged IS DISTINCT FROM v_row.details OR (v_row.state = 'draft' AND v_no_upload) THEN
    UPDATE public.app_payment_account_documents SET details = v_merged, updated_by = v_actor, updated_at = now(),
      state = CASE WHEN file_path IS NULL AND NOT v_no_upload THEN 'draft' ELSE 'ready' END
     WHERE id = v_row.id RETURNING * INTO v_row;
  END IF;
  RETURN v_row.id;
END $$;

-- Attaches the file the server just stored at this row's own path. Returns the path it replaced (the server removes
-- that object), or null.
CREATE OR REPLACE FUNCTION public.app_payment_document_file_set(p_auth_uid uuid, p_document_id uuid, p_path text, p_name text,
  p_mime text, p_size integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_actor uuid := app_private.payment_docs_actor(p_auth_uid); v_old text; v_found boolean;
BEGIN
  PERFORM app_private.payment_docs_require(v_actor, 'payments.documents.edit');
  SELECT true, d.file_path INTO v_found, v_old FROM public.app_payment_account_documents d WHERE d.id = p_document_id FOR UPDATE;
  IF v_found IS NULL THEN RAISE EXCEPTION 'document_not_found: This paper is not available' USING ERRCODE = 'WS404'; END IF;
  IF p_path IS NULL OR split_part(p_path, '/', 1) <> p_document_id::text THEN
    RAISE EXCEPTION 'path_refused: A file belongs to its own paper' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_payment_account_documents
     SET file_path = p_path, file_name = left(btrim(p_name), 200), file_mime = p_mime, file_size = p_size,
         state = 'ready', updated_by = v_actor, updated_at = now()
   WHERE id = p_document_id;
  RETURN CASE WHEN v_old IS DISTINCT FROM p_path THEN v_old END;
END $$;

-- A paper's file, for a holder of the view key: its path in this company's own bucket (the server signs it for one
-- minute). Only a row of this table has a path, so an id or a path from anywhere else opens nothing.
CREATE OR REPLACE FUNCTION public.app_payment_document_file(p_auth_uid uuid, p_document_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_actor uuid := app_private.payment_docs_actor(p_auth_uid); r record;
BEGIN
  PERFORM app_private.payment_docs_require(v_actor, 'payments.documents.view');
  SELECT d.file_path, d.file_name, d.file_mime INTO r FROM public.app_payment_account_documents d WHERE d.id = p_document_id;
  IF r.file_path IS NULL THEN RAISE EXCEPTION 'document_not_found: This paper has no file' USING ERRCODE = 'WS404'; END IF;
  RETURN jsonb_build_object('bucket', 'payment-documents', 'path', r.file_path, 'name', r.file_name, 'mime', r.file_mime);
END $$;

-- What the server sends to the provider: the account's id at the provider and every paper ready to send, with its
-- details IN FULL and its file's path. The only read that returns personal data whole, for the service role only.
-- `missing` counts the papers the provider asks for that have no file yet; the server refuses to send while it is not 0.
CREATE OR REPLACE FUNCTION public.app_payment_documents_to_send(p_auth_uid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_actor uuid := app_private.payment_docs_actor(p_auth_uid); a record; v_missing integer;
BEGIN
  PERFORM app_private.payment_docs_require(v_actor, 'payments.documents.edit');
  SELECT * INTO a FROM public.app_payment_account WHERE id;
  IF a.provider_merchant_id IS NULL THEN RAISE EXCEPTION 'account_not_opened: The payment account is not opened yet' USING ERRCODE = 'WS409'; END IF;
  SELECT coalesce(sum(greatest(0, least(coalesce((r->>'required_count')::int, 1), 20) - (
      SELECT count(*) FROM public.app_payment_account_documents d
       WHERE d.doc_type = r->>'type' AND d.doc_index <= least(coalesce((r->>'required_count')::int, 1), 20)
         AND (d.file_path IS NOT NULL OR coalesce((r->>'requires_upload')::boolean, true) = false)))), 0)::int
    INTO v_missing
    FROM jsonb_array_elements(a.required_documents) r WHERE jsonb_typeof(r) = 'object';
  RETURN jsonb_build_object('merchant_id', a.provider_merchant_id, 'missing', v_missing,
    'documents', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'type', d.doc_type, 'index', d.doc_index,
        -- The CR and VAT numbers as the Company profile holds them now (none when it holds no valid one).
        'details', CASE WHEN d.doc_type IN ('commercial_registration', 'vat_certificate')
          THEN (d.details - 'number') || CASE WHEN app_private.payment_docs_profile_number(d.doc_type) IS NULL THEN '{}'::jsonb
            ELSE jsonb_build_object('number', app_private.payment_docs_profile_number(d.doc_type)) END
          ELSE d.details END,
        'path', d.file_path, 'mime', d.file_mime, 'provider_document_id', d.provider_document_id,
        'requires_upload', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(a.required_documents) r
          WHERE r->>'type' = d.doc_type AND (r->>'requires_upload') = 'false')) ORDER BY d.doc_type, d.doc_index), '[]'::jsonb)
      FROM public.app_payment_account_documents d WHERE d.state = 'ready'));
END $$;

-- The account's id at the provider, for the server to read the account back for a holder of the view key; null while
-- Wassel has not linked it. Never returned to the browser.
CREATE OR REPLACE FUNCTION public.app_payment_account_merchant(p_auth_uid uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_actor uuid := app_private.payment_docs_actor(p_auth_uid);
BEGIN
  PERFORM app_private.payment_docs_require(v_actor, 'payments.documents.view');
  RETURN (SELECT a.provider_merchant_id FROM public.app_payment_account a WHERE a.id);
END $$;

-- The provider took a paper: the file (path, or none for a details-only paper) the server sent. A paper whose file was
-- replaced while it was being sent is not marked sent; it stays ready for the next send.
CREATE OR REPLACE FUNCTION public.app_payment_document_sent(p_auth_uid uuid, p_document_id uuid, p_provider_document_id text, p_path text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_actor uuid := app_private.payment_docs_actor(p_auth_uid);
BEGIN
  PERFORM app_private.payment_docs_require(v_actor, 'payments.documents.edit');
  -- A CR or VAT paper keeps the Company profile number it was sent with, so the page can tell when the profile changes.
  UPDATE public.app_payment_account_documents SET state = 'sent', provider_document_id = p_provider_document_id, sent_at = now(),
    details = CASE WHEN doc_type IN ('commercial_registration', 'vat_certificate') AND app_private.payment_docs_profile_number(doc_type) IS NOT NULL
      THEN details || jsonb_build_object('number', app_private.payment_docs_profile_number(doc_type)) ELSE details END
   WHERE id = p_document_id AND state = 'ready' AND file_path IS NOT DISTINCT FROM p_path;
  IF NOT FOUND THEN RAISE EXCEPTION 'document_not_found: This paper is not waiting to be sent' USING ERRCODE = 'WS404'; END IF;
END $$;

-- Records what the provider said about the account (its merchant object, read back by the server). Keeps only the
-- reviewed fields; reason codes that are not plain codes are dropped. With p_sent_for_review the server has just sent
-- the account for review.
CREATE OR REPLACE FUNCTION public.app_payment_account_reading(p_auth_uid uuid, p_reading jsonb, p_sent_for_review boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_actor uuid := app_private.payment_docs_actor(p_auth_uid);
  v_status text := p_reading->>'status';
  v_reasons text[];
  v_required jsonb;
  v_sig text := p_reading#>>'{signature,status}';
  v_url text := p_reading#>>'{signature,url}';
BEGIN
  PERFORM app_private.payment_docs_require(v_actor, CASE WHEN p_sent_for_review THEN 'payments.documents.edit' ELSE 'payments.documents.view' END);
  IF p_reading IS NULL OR jsonb_typeof(p_reading) <> 'object' THEN RAISE EXCEPTION 'reading_invalid: not an object' USING ERRCODE = 'WS422'; END IF;
  IF v_status IS NULL OR v_status NOT IN ('pending', 'missing_docs', 'under_review', 'semi_active', 'active', 'hold', 'rejected', 'disabled') THEN
    RAISE EXCEPTION 'reading_invalid: status' USING ERRCODE = 'WS422';
  END IF;
  SELECT coalesce(array_agg(DISTINCT r ORDER BY r), '{}') INTO v_reasons
    FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_reading->'reasons') = 'array' THEN p_reading->'reasons' ELSE '[]'::jsonb END) r
   WHERE r ~ '^[a-z0-9_]{1,64}$';
  SELECT coalesce(jsonb_agg(jsonb_build_object('type', r->>'type',
      'required_count', least(greatest(coalesce((r->>'required_count')::int, 1), 1), 20),
      'requires_upload', coalesce((r->>'requires_upload')::boolean, true))), '[]'::jsonb) INTO v_required
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_reading->'required_documents') = 'array' THEN p_reading->'required_documents' ELSE '[]'::jsonb END) r
   WHERE jsonb_typeof(r) = 'object' AND r->>'type' ~ '^[a-z_]{1,40}$';
  IF v_sig IS NULL OR v_sig NOT IN ('unsigned', 'initiated', 'signed') THEN v_sig := 'unsigned'; END IF;
  IF v_url IS NOT NULL AND (char_length(v_url) > 2000 OR v_url !~ '^https://[^[:space:]<>"]+$') THEN v_url := NULL; END IF;
  INSERT INTO public.app_payment_account(id) VALUES (true) ON CONFLICT (id) DO NOTHING;
  UPDATE public.app_payment_account SET
      provider_status = v_status,
      reasons_read_at = CASE WHEN p_sent_for_review THEN reasons_read_at ELSE now() END,
      reasons = v_reasons,
      required_documents = v_required,
      documents_complete = coalesce((p_reading->>'documents_complete')::boolean, false),
      signature_status = v_sig,
      signature_url = v_url,
      sent_for_review_at = CASE WHEN p_sent_for_review THEN now() ELSE sent_for_review_at END,
      last_read_at = now(), updated_at = now()
   WHERE id;
END $$;

-- Who signs for the company: the owner, a signatory under the articles of association, or a power of attorney, and how
-- many signatories (1 for the owner). Answered before the account is opened (the provider takes it only then); once
-- Wassel has linked the account it is refused here (WS409): changing it is a request to Wassel's support. Changing it
-- never deletes a saved paper.
CREATE OR REPLACE FUNCTION public.app_payment_signatory_save(p_auth_uid uuid, p_type text, p_count integer DEFAULT 1) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_actor uuid := app_private.payment_docs_actor(p_auth_uid);
BEGIN
  PERFORM app_private.payment_docs_require(v_actor, 'payments.documents.edit');
  IF p_type IS NULL OR p_type NOT IN ('owner', 'commercial_contract', 'power_of_attorney') OR coalesce(p_count, 1) NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION 'signatory_invalid' USING ERRCODE = 'WS422';
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_payment_account a WHERE a.id AND a.provider_merchant_id IS NOT NULL) THEN
    RAISE EXCEPTION 'account_opened: who signs was set when the account was opened' USING ERRCODE = 'WS409';
  END IF;
  INSERT INTO public.app_payment_account(id) VALUES (true) ON CONFLICT (id) DO NOTHING;
  UPDATE public.app_payment_account SET signatory_type = p_type,
      signatory_count = CASE WHEN p_type = 'owner' THEN 1 ELSE coalesce(p_count, 1) END, updated_at = now()
   WHERE id;
END $$;

-- The provider refused Wassel's own connection (its key), does not know the linked account, or answered in a way the
-- server cannot read: one system alert for Wassel's team (app_private.lz_alert), with the kind of problem only: no
-- person, detail, key or provider words. lz_alert never fails its caller, so the answer says whether the alert is there.
CREATE OR REPLACE FUNCTION public.app_payment_documents_alert(p_auth_uid uuid, p_problem text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_actor uuid := app_private.payment_docs_actor(p_auth_uid);
BEGIN
  PERFORM app_private.payment_docs_require(v_actor, 'payments.documents.view');
  IF p_problem NOT IN ('key_refused', 'refused', 'unreadable', 'not_found') THEN RAISE EXCEPTION 'unknown_problem' USING ERRCODE = 'WS400'; END IF;
  PERFORM app_private.lz_alert('payment_documents_provider', 'error', jsonb_build_object('problem', p_problem));
  RETURN EXISTS (SELECT 1 FROM public.system_alerts s WHERE s.kind = 'payment_documents_provider' AND s.created_at >= now()
    AND s.detail->>'problem' = p_problem);
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE IN ('WS403', 'WS400') THEN RAISE; END IF;
  RETURN false;
END $$;

-- What Wassel's step that opens the account at the provider sends with it: who signs, and how many signatories when it
-- is not the owner (the provider's signatory and signatory_count). Service role only; no person.
CREATE OR REPLACE FUNCTION public.app_payment_account_opening() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('signatory', coalesce((SELECT a.signatory_type FROM public.app_payment_account a WHERE a.id), 'owner'),
    'signatory_count', (SELECT CASE WHEN a.signatory_type = 'owner' THEN NULL ELSE a.signatory_count END FROM public.app_payment_account a WHERE a.id))
$$;

-- Wassel links the company's account at the provider (the fleet's step once the provider has opened it). No person.
CREATE OR REPLACE FUNCTION public.app_payment_account_link(p_merchant_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.app_payment_account(id, provider_merchant_id, provider_status) VALUES (true, lower(p_merchant_id), 'pending')
  ON CONFLICT (id) DO UPDATE SET provider_merchant_id = excluded.provider_merchant_id, updated_at = now();
END $$;

REVOKE ALL ON FUNCTION public.app_payment_document_save(uuid, text, integer, jsonb),
  public.app_payment_document_file_set(uuid, uuid, text, text, text, integer),
  public.app_payment_document_file(uuid, uuid),
  public.app_payment_documents_to_send(uuid),
  public.app_payment_account_merchant(uuid),
  public.app_payment_document_sent(uuid, uuid, text, text),
  public.app_payment_documents_alert(uuid, text),
  public.app_payment_signatory_save(uuid, text, integer),
  public.app_payment_account_opening(),
  public.app_payment_account_reading(uuid, jsonb, boolean),
  public.app_payment_account_link(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_payment_document_save(uuid, text, integer, jsonb),
  public.app_payment_document_file_set(uuid, uuid, text, text, text, integer),
  public.app_payment_document_file(uuid, uuid),
  public.app_payment_documents_to_send(uuid),
  public.app_payment_account_merchant(uuid),
  public.app_payment_document_sent(uuid, uuid, text, text),
  public.app_payment_documents_alert(uuid, text),
  public.app_payment_signatory_save(uuid, text, integer),
  public.app_payment_account_opening(),
  public.app_payment_account_reading(uuid, jsonb, boolean),
  public.app_payment_account_link(text) TO service_role;

NOTIFY pgrst, 'reload schema';

-- Digital reservation signing (owner, 2026-10-19; docs/reservation-signing.md).
--
-- 1. The reservation form lives in Sales settings (alk_reservation_form_versions):
--    form text, bank details, fee and duration (company default with per-project
--    values), the company signatory, signature and stamp. Every save is a new
--    immutable version; a reservation freezes the version it was issued with.
--    Only admins and holders of workspace.settings.manage in Sales can save it.
-- 2. reservation_document no longer takes the template, fee, duration or bank
--    details from the browser: they come from the current form version. Agents
--    enter only the client's ID number, phone and email.
-- 3. A secure customer link (alk_reservation_links): a random token stored only
--    as a hash; the customer verifies with a one-time code (official WhatsApp
--    template, or SMS as a backup) sent to the phone
--    frozen on the reservation, reads the frozen document, signs on screen and
--    uploads the payment receipt. Every step is in alk_reservation_link_events.
--    The public side runs only through alk_reservation_public, executable by the
--    service role (api/reservation-link.ts), never by anon or authenticated.
-- 4. The agent who owns the client may confirm the payment (as well as holders
--    of reservations.confirm). Confirmation applies the company signature from
--    the settings automatically (alk_reservation_signatures); the browser then
--    stores the final signed PDF (alk_reservation_signed_copies).
-- 5. A requested reservation with a payment receipt does not expire on its own;
--    it stays requested until it is confirmed or cancelled.
-- 6. The manual route stays: attach a paper-signed form and a receipt, confirm.

BEGIN;

-- ---------------------------------------------------------------- tables
CREATE TABLE public.alk_reservation_form_versions(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version integer NOT NULL UNIQUE,
  form jsonb NOT NULL,
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE public.alk_reservation_links(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  phone text NOT NULL,
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz);
CREATE UNIQUE INDEX alk_reservation_links_active ON public.alk_reservation_links(transaction_id) WHERE revoked_at IS NULL;

CREATE TABLE public.alk_reservation_codes(
  id bigserial PRIMARY KEY,
  link_id uuid NOT NULL REFERENCES public.alk_reservation_links(id),
  phone text NOT NULL,
  code_hash text NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  used_at timestamptz,
  ip text);
CREATE INDEX alk_reservation_codes_link ON public.alk_reservation_codes(link_id, created_at DESC);
CREATE INDEX alk_reservation_codes_phone ON public.alk_reservation_codes(phone, created_at DESC);

CREATE TABLE public.alk_reservation_sessions(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL REFERENCES public.alk_reservation_links(id),
  session_hash text NOT NULL UNIQUE CHECK (session_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  ip text, user_agent text);

CREATE TABLE public.alk_reservation_signatures(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL,
  party text NOT NULL CHECK (party IN ('client','company')),
  signer_name text NOT NULL,
  signer_title text,
  image text NOT NULL,
  stamp_image text,
  document_hash text NOT NULL,
  method text NOT NULL CHECK (method IN ('link','settings')),
  phone text, ip text, user_agent text,
  link_id uuid REFERENCES public.alk_reservation_links(id),
  signed_by uuid REFERENCES public.users(id),
  signed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (transaction_id, party));

CREATE TABLE public.alk_reservation_signed_copies(
  transaction_id uuid PRIMARY KEY,
  file_id uuid NOT NULL,
  document_hash text NOT NULL,
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE public.alk_reservation_link_events(
  id bigserial PRIMARY KEY,
  transaction_id uuid NOT NULL,
  link_id uuid,
  event text NOT NULL,
  ip text, user_agent text,
  details jsonb NOT NULL DEFAULT '{}',
  at timestamptz NOT NULL DEFAULT now());
CREATE INDEX alk_reservation_link_events_tx ON public.alk_reservation_link_events(transaction_id, at);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['alk_reservation_form_versions','alk_reservation_links','alk_reservation_codes','alk_reservation_sessions',
    'alk_reservation_signatures','alk_reservation_signed_copies','alk_reservation_link_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
  END LOOP;
  REVOKE ALL ON SEQUENCE public.alk_reservation_codes_id_seq, public.alk_reservation_link_events_id_seq FROM PUBLIC, anon, authenticated;
END $$;

-- Issued versions, signatures and signed copies never change.
CREATE FUNCTION alkhoyool_private.reservation_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RAISE EXCEPTION 'Reservation signing records are immutable' USING ERRCODE = '42501'; END $$;
CREATE TRIGGER alk_reservation_form_versions_immutable BEFORE UPDATE OR DELETE ON public.alk_reservation_form_versions FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.reservation_immutable();
CREATE TRIGGER alk_reservation_signatures_immutable BEFORE UPDATE OR DELETE ON public.alk_reservation_signatures FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.reservation_immutable();
CREATE TRIGGER alk_reservation_signed_copies_immutable BEFORE UPDATE OR DELETE ON public.alk_reservation_signed_copies FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.reservation_immutable();

-- ---------------------------------------------------------------- the form (settings)
CREATE FUNCTION alkhoyool_private.reservation_form_clean(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE terms jsonb := '[]'; t jsonb; projects jsonb := '{}'; e record; fee numeric; days integer; img text;
  out jsonb; pm uuid := (SELECT id FROM public.models WHERE name = 'all_projects');
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid reservation form'; END IF;
  IF length(btrim(coalesce(p->>'title',''))) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'Enter the form title (up to 120 characters)'; END IF;
  IF jsonb_typeof(p->'terms') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'terms') NOT BETWEEN 1 AND 40 THEN RAISE EXCEPTION 'The form needs 1 to 40 terms'; END IF;
  FOR t IN SELECT value FROM jsonb_array_elements(p->'terms') LOOP
    IF jsonb_typeof(t) IS DISTINCT FROM 'string' OR length(btrim(t #>> '{}')) NOT BETWEEN 1 AND 3000 THEN RAISE EXCEPTION 'Each term needs text (up to 3000 characters)'; END IF;
    terms := terms || jsonb_build_array(btrim(t #>> '{}'));
  END LOOP;
  IF length(btrim(coalesce(p->'bank'->>'name',''))) NOT BETWEEN 1 AND 120 OR length(btrim(coalesce(p->'bank'->>'account_name',''))) NOT BETWEEN 1 AND 250
     OR btrim(coalesce(p->'bank'->>'iban','')) !~ '^SA[0-9]{22}$' THEN RAISE EXCEPTION 'Enter the bank name, account name and a Saudi IBAN (SA + 22 digits)'; END IF;
  BEGIN fee := (p->>'fee')::numeric; days := (p->>'days')::integer; EXCEPTION WHEN OTHERS THEN fee := NULL; END;
  IF fee IS NULL OR fee < 0 OR fee > 10000000 OR days IS NULL OR days NOT BETWEEN 1 AND 90 THEN RAISE EXCEPTION 'The default fee must be 0 or more and the duration 1 to 90 days'; END IF;
  IF p ? 'projects' AND jsonb_typeof(p->'projects') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid project values'; END IF;
  FOR e IN SELECT key, value FROM jsonb_each(coalesce(p->'projects','{}')) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.records WHERE id::text = e.key AND model_id = pm) THEN RAISE EXCEPTION 'Unknown project in the reservation form'; END IF;
    DECLARE pf numeric; pd integer; BEGIN
      pf := nullif(e.value->>'fee','')::numeric; pd := nullif(e.value->>'days','')::integer;
      IF (pf IS NOT NULL AND (pf < 0 OR pf > 10000000)) OR (pd IS NOT NULL AND pd NOT BETWEEN 1 AND 90) THEN RAISE EXCEPTION 'A project fee must be 0 or more and its duration 1 to 90 days'; END IF;
      IF pf IS NOT NULL OR pd IS NOT NULL THEN projects := projects || jsonb_build_object(e.key, jsonb_strip_nulls(jsonb_build_object('fee', pf, 'days', pd))); END IF;
    EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'A project fee and duration must be numbers'; END;
  END LOOP;
  IF length(coalesce(p->'signatory'->>'name','')) > 120 OR length(coalesce(p->'signatory'->>'title','')) > 120 THEN RAISE EXCEPTION 'The signatory name and title are up to 120 characters'; END IF;
  FOREACH img IN ARRAY ARRAY[p->>'signature_image', p->>'stamp_image'] LOOP
    IF nullif(img,'') IS NOT NULL AND (img !~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$' OR length(img) > 700000) THEN RAISE EXCEPTION 'The signature and stamp must be PNG or JPEG images under 500 KB'; END IF;
  END LOOP;
  out := jsonb_build_object('title', btrim(p->>'title'), 'terms', terms,
    'bank', jsonb_build_object('name', btrim(p->'bank'->>'name'), 'account_name', btrim(p->'bank'->>'account_name'), 'iban', btrim(p->'bank'->>'iban')),
    'fee', fee, 'days', days, 'projects', projects,
    'signatory', jsonb_build_object('name', btrim(coalesce(p->'signatory'->>'name','')), 'title', btrim(coalesce(p->'signatory'->>'title',''))),
    'signature_image', nullif(p->>'signature_image',''), 'stamp_image', nullif(p->>'stamp_image',''));
  RETURN out;
END $$;

CREATE FUNCTION alkhoyool_private.reservation_form() RETURNS public.alk_reservation_form_versions
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT * FROM public.alk_reservation_form_versions ORDER BY version DESC LIMIT 1 $$;

CREATE FUNCTION alkhoyool_private.reservation_form_editor() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
  SELECT alkhoyool_private.is_foundation_administrator()
      OR coalesce(alkhoyool_private.can_in(alkhoyool_private.workspace_of_kind('sales'), 'workspace.settings.manage') <> 'none', false) $$;

-- The current form for the reservation tool and the settings page.
CREATE FUNCTION public.alk_reservation_form_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE f public.alk_reservation_form_versions;
BEGIN
  IF NOT (alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.sales_member() OR alkhoyool_private.reservation_form_editor()) THEN
    RAISE EXCEPTION 'Sales workspace access required' USING ERRCODE = '42501';
  END IF;
  f := alkhoyool_private.reservation_form();
  RETURN jsonb_build_object('id', f.id, 'version', f.version, 'form', f.form, 'created_at', f.created_at,
    'created_by', (SELECT coalesce(nullif(name_ar,''), name_en) FROM public.users WHERE id = f.created_by),
    'can_edit', alkhoyool_private.reservation_form_editor());
END $$;

CREATE FUNCTION public.alk_reservation_form_save(p_form jsonb, p_base_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE clean jsonb; cur public.alk_reservation_form_versions; actor uuid;
BEGIN
  IF NOT alkhoyool_private.reservation_form_editor() THEN
    RAISE EXCEPTION 'Only an administrator or a sales manager can change the reservation form' USING ERRCODE = '42501';
  END IF;
  SELECT id INTO actor FROM public.users WHERE auth_uid = auth.uid() AND is_active;
  LOCK TABLE public.alk_reservation_form_versions IN SHARE ROW EXCLUSIVE MODE;
  cur := alkhoyool_private.reservation_form();
  IF p_base_version IS DISTINCT FROM cur.version THEN
    RAISE EXCEPTION 'The reservation form was changed by someone else; reload it before saving' USING ERRCODE = 'WS409';
  END IF;
  clean := alkhoyool_private.reservation_form_clean(p_form);
  IF clean = cur.form THEN RETURN public.alk_reservation_form_get(); END IF;
  INSERT INTO public.alk_reservation_form_versions(version, form, created_by) VALUES (cur.version + 1, clean, actor);
  RETURN public.alk_reservation_form_get();
END $$;

-- Fee and duration for a project: the project's own values, else the default.
CREATE FUNCTION alkhoyool_private.reservation_terms_for(p_form jsonb, p_project uuid) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'fee', coalesce((p_form->'projects'->(p_project::text)->>'fee')::numeric, (p_form->>'fee')::numeric),
    'days', coalesce((p_form->'projects'->(p_project::text)->>'days')::integer, (p_form->>'days')::integer)) $$;

INSERT INTO public.alk_reservation_form_versions(version, form) VALUES (1, jsonb_build_object(
  'title', 'نموذج حجز وحدة',
  'terms', jsonb_build_array(
    'قامت الخيول العربية بتطوير الوحدة السكنية المذكورة في الجدول (2) أعلاه لغرض البيع.',
    'قام العميل المذكور في الجدول (1) أعلاه بحجز الوحدة المذكورة في الجدول (2) أعلاه مقابل رسوم الحجز المذكورة في الجدول (3) أعلاه وذلك لغرض الشراء بالقيمة المذكورة في الجدول (3) أعلاه خلال مدة الحجز المذكورة في الجدول (2) أعلاه ووافق المطور على ذلك.',
    'لا يعد هذا الحجز عقد بيع ولا يقوم مقامه.',
    'يتم حجز الوحدة للعميل مدة الحجز في الجدول (2) أعلاه وفي حال لم يقم العميل بالشراء حسب ما ورد في البند (2) أعلاه وانتهت مدة الحجز المذكورة في الجدول (2) أعلاه فسيتم وفورا رفع الحجز عن الوحدة السكنية ويكون العميل بعدم شراءه خلال مدة الحجز أعطى المطور الحق في ذلك بدون الرجوع له ولن يتم إعادة رسوم الحجز مالم يكن التأخير بسبب رفض التمويل للعميل من جهات التمويل.',
    'لا تعد رسوم الحجز جزء من قيمة الوحدة السكنية ويقوم العميل عند جاهزيته للشراء بإصدار شيك مصرفي بكامل قيمة الوحدة المذكورة في الجدول (3) وما يتبعها من ضرائب ويرسل صورة من الشيك لعنوان المطور ويطلب شراء الوحدة السكنية المذكورة في الجدول (2) أعلاه ويجب أن يكون ذلك خلال مدة الحجز وسيتم إعادة رسوم الحجز بعد الإفراغ وسداد كامل القيمة.',
    'في حال الشراء عن طريق جهات التمويل لن يتم توقيع أي عقود بيع أو شراء أو نحوه مع العميل وإنما مع جهة التمويل وعنده سيكون الحجز لاغي فور التوقيع مع جهة التمويل وبدون الرجوع للعميل وسيتم تسليم العميل نسخة من الضمانات ونسخة من مخططات البناء ونسخة من رخصة البناء فقط.',
    'جميع الضمانات تقدم من منفذي الأعمال من مقاولين وموردين ولا يقدم المطور أي ضمانات.',
    'للشركة في أي وقت وحسب تقديرها أن تعيد إلى العميل كامل رسوم الحجز وتنهي حجز الوحدة السكنية إذا وجد لديها ما يقتضي ذلك بدون قيد أو شرط وبدون الرجوع للعميل وأخذ موافقته إنما يكتفي بإشعاره بذلك.',
    'لا تتقاضى الخيول العربية أي عمولات أو سعي لهذه الفيلا وتكون مسؤولية العمولات والسعي لأي أطراف أخرى على العميل.',
    'شيك رسوم الحجز يصدر باسم شركة الخيول العربية للتطوير العمراني، أو حوالة على حساب الشركة في البنك {{bank_name}} باسم ({{bank_account_name}}) وآيبان رقم ({{bank_iban}}).',
    'شيك الشراء يصدر باسم شركة الخيول العربية للتطوير العمراني.',
    'عنوان العميل هو المذكور في الجدول (1) أعلاه وعنوان المطور هو إيميل: (hello@alkhoyool.com).',
    'بتوقيع العميل أدناه فإنه يُقر ويؤكد ويوافق على كل ما تضمنه هذا الحجز.'),
  'bank', jsonb_build_object('name', 'الراجحي', 'account_name', 'الخيول العربية للتطوير العمراني', 'iban', 'SA9480000454608016990120'),
  'fee', 20000, 'days', 2, 'projects', '{}'::jsonb,
  'signatory', jsonb_build_object('name', '', 'title', ''), 'signature_image', NULL, 'stamp_image', NULL));

-- ---------------------------------------------------------------- shared helpers
CREATE FUNCTION alkhoyool_private.reservation_hash(p_template jsonb, p_snapshot jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT encode(sha256(convert_to(p_template::text || p_snapshot::text, 'UTF8')), 'hex') $$;

-- The fingerprint of the frozen document a reservation was issued with.
CREATE FUNCTION alkhoyool_private.reservation_doc_hash(p_tx uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
  SELECT alkhoyool_private.reservation_hash(d.template_json, d.snapshot) FROM public.alkhoyool_inventory_documents d
   WHERE d.transaction_id = p_tx AND d.kind = 'reservation' $$;

CREATE FUNCTION alkhoyool_private.reservation_mask(p_phone text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN length(p_phone) >= 6 THEN '0' || substr(p_phone, 4, 2) || repeat('•', greatest(length(p_phone) - 7, 1)) || right(p_phone, 2) ELSE '•••' END $$;

-- After a receipt held the reservation past its expiry, confirming restarts the
-- reservation duration from today (Riyadh) instead of expiring at once.
CREATE FUNCTION alkhoyool_private.reservation_held_expiry(p_tx uuid, p_expires timestamptz) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days integer;
BEGIN
  IF p_expires > now() THEN RETURN p_expires; END IF;
  SELECT (snapshot->>'reservation_days')::integer INTO days FROM public.alkhoyool_inventory_documents WHERE transaction_id = p_tx AND kind = 'reservation';
  RETURN ((((now() AT TIME ZONE 'Asia/Riyadh')::date + coalesce(days, 2))::timestamp) AT TIME ZONE 'Asia/Riyadh');
END $$;

-- The company signature from the current settings, applied once on confirmation.
CREATE FUNCTION alkhoyool_private.reservation_company_sign(p_tx uuid, p_actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE f jsonb := (alkhoyool_private.reservation_form()).form; h text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.alk_reservation_signatures WHERE transaction_id = p_tx AND party = 'company') THEN RETURN; END IF;
  IF nullif(f->>'signature_image','') IS NULL OR nullif(btrim(f->'signatory'->>'name'),'') IS NULL THEN
    RAISE EXCEPTION 'Add the company signatory and signature in Sales settings → Reservation form before confirming';
  END IF;
  h := coalesce(alkhoyool_private.reservation_doc_hash(p_tx), 'no-document');
  INSERT INTO public.alk_reservation_signatures(transaction_id, party, signer_name, signer_title, image, stamp_image, document_hash, method, signed_by)
  VALUES (p_tx, 'company', btrim(f->'signatory'->>'name'), nullif(btrim(f->'signatory'->>'title'),''), f->>'signature_image', nullif(f->>'stamp_image',''), h, 'settings', p_actor);
END $$;

-- Who may act on a reservation: managers, or the agent who requested it for their own client.
CREATE FUNCTION alkhoyool_private.reservation_actor_can(p_tx public.records, p_write boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
  SELECT alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has('sales','reservations.manage')
      OR (alkhoyool_private.inventory_own_client(alkhoyool_private.inventory_id(p_tx.data->'client_id'))
          AND (NOT p_write OR alkhoyool_private.inventory_id(p_tx.data->'sales_rep') = alkhoyool_private.sales_actor())) $$;

-- Writes to a reservation outside inventory_action: the unit is locked first
-- (the commercial lock order), the record guard is opened for this change only.
CREATE FUNCTION alkhoyool_private.reservation_patch(p_tx uuid, p_patch jsonb, p_event text, p_actor uuid, p_details jsonb DEFAULT '{}') RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE unit uuid; st text;
BEGIN
  SELECT alkhoyool_private.inventory_id(data->'unit_id') INTO unit FROM public.records WHERE id = p_tx;
  PERFORM 1 FROM public.records WHERE id = unit FOR UPDATE;
  PERFORM set_config('alkhoyool.inventory_action', 'on', true);
  UPDATE public.records SET data = data || p_patch, updated_at = now(), version = version + 1 WHERE id = p_tx AND NOT (data @> p_patch);
  st := alkhoyool_private.inventory_reconcile(unit);
  PERFORM set_config('alkhoyool.inventory_action', 'off', true);
  IF p_event IS NOT NULL THEN
    INSERT INTO public.alkhoyool_inventory_events(unit_id, transaction_id, action, before_status, after_status, actor_id, details)
    VALUES (unit, p_tx, p_event, st, st, p_actor, p_details);
  END IF;
END $$;

-- ---------------------------------------------------------------- staff actions
CREATE FUNCTION public.alk_reservation_staff(p_action text, p_tx uuid, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE tx public.records; rm uuid := (SELECT id FROM public.models WHERE name = 'reservations'); actor uuid; doc public.alkhoyool_inventory_documents;
  token text; phone text; link public.alk_reservation_links; held boolean; f public.files; channel text; out jsonb;
BEGIN
  SELECT * INTO tx FROM public.records WHERE id = p_tx AND model_id = rm;
  IF tx.id IS NULL OR NOT alkhoyool_private.reservation_actor_can(tx, p_action <> 'state') THEN
    RAISE EXCEPTION 'Reservation not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT id INTO actor FROM public.users WHERE auth_uid = auth.uid() AND is_active;
  SELECT * INTO doc FROM public.alkhoyool_inventory_documents WHERE transaction_id = p_tx AND kind = 'reservation';
  held := tx.data->>'reservation_status' = 'draft' AND nullif(tx.data->>'payment_evidence_file_id','') IS NOT NULL;
  SELECT * INTO link FROM public.alk_reservation_links WHERE transaction_id = p_tx AND revoked_at IS NULL;

  IF p_action = 'state' THEN
    RETURN jsonb_build_object(
      'link', CASE WHEN link.id IS NULL THEN NULL ELSE jsonb_build_object('created_at', link.created_at, 'phone_masked', alkhoyool_private.reservation_mask(link.phone),
        'last_code_at', (SELECT max(created_at) FROM public.alk_reservation_codes WHERE link_id = link.id),
        'verified_at', (SELECT max(used_at) FROM public.alk_reservation_codes WHERE link_id = link.id)) END,
      'signatures', coalesce((SELECT jsonb_agg(jsonb_build_object('party', s.party, 'signer_name', s.signer_name, 'signer_title', s.signer_title, 'image', s.image,
          'stamp_image', s.stamp_image, 'document_hash', s.document_hash, 'method', s.method, 'phone_masked', alkhoyool_private.reservation_mask(s.phone),
          'ip', s.ip, 'user_agent', s.user_agent, 'signed_at', s.signed_at,
          'signed_by', (SELECT coalesce(nullif(name_ar,''), name_en) FROM public.users WHERE id = s.signed_by)) ORDER BY s.signed_at)
        FROM public.alk_reservation_signatures s WHERE s.transaction_id = p_tx), '[]'),
      'events', coalesce((SELECT jsonb_agg(jsonb_build_object('event', e.event, 'at', e.at, 'ip', e.ip, 'user_agent', e.user_agent, 'details', e.details) ORDER BY e.at, e.id)
        FROM public.alk_reservation_link_events e WHERE e.transaction_id = p_tx), '[]'),
      'document_hash', alkhoyool_private.reservation_doc_hash(p_tx),
      'signed_copy', (SELECT jsonb_build_object('file_id', c.file_id, 'created_at', c.created_at) FROM public.alk_reservation_signed_copies c WHERE c.transaction_id = p_tx),
      'company_signature_ready', (SELECT nullif(form->>'signature_image','') IS NOT NULL AND nullif(btrim(form->'signatory'->>'name'),'') IS NOT NULL FROM alkhoyool_private.reservation_form()),
      'held', held,
      'data', tx.data,
      'document', CASE WHEN doc.id IS NULL THEN NULL ELSE jsonb_build_object('id', doc.id, 'template_json', doc.template_json, 'snapshot', doc.snapshot, 'file_id', doc.file_id) END);
  END IF;

  IF p_action IN ('create_link','revoke_link') THEN
    -- A request that is still open, or a confirmed one whose signed copy is ready to download.
    IF NOT ((tx.data->>'reservation_status' = 'draft' AND ((tx.data->>'expires_at')::timestamptz > now() OR held))
            OR (tx.data->>'reservation_status' IN ('confirmed','sold') AND EXISTS (SELECT 1 FROM public.alk_reservation_signed_copies WHERE transaction_id = p_tx))) THEN
      RAISE EXCEPTION 'Only an active reservation request, or a signed copy, can be sent to the client';
    END IF;
    UPDATE public.alk_reservation_links SET revoked_at = now() WHERE transaction_id = p_tx AND revoked_at IS NULL;
    IF p_action = 'revoke_link' THEN
      INSERT INTO public.alk_reservation_link_events(transaction_id, link_id, event, details) VALUES (p_tx, link.id, 'link_revoked', jsonb_build_object('by', actor));
      RETURN jsonb_build_object('ok', true);
    END IF;
    IF doc.id IS NULL THEN RAISE EXCEPTION 'This reservation has no issued document'; END IF;
    phone := public.ksa_phone_canon(doc.snapshot->>'client_phone');
    IF phone IS NULL OR phone !~ '^9665[0-9]{8}$' THEN RAISE EXCEPTION 'The phone on the reservation is not a Saudi mobile number; send the PDF instead'; END IF;
    channel := coalesce(nullif(p_payload->>'channel',''), 'link');
    -- whatsapp = the agent's own WhatsApp; whatsapp_api = the official template sent by the app.
    IF channel NOT IN ('link','sms','whatsapp','whatsapp_api') THEN RAISE EXCEPTION 'Choose how the link is sent'; END IF;
    IF channel IN ('sms','whatsapp_api') AND (SELECT count(*) FROM public.alk_reservation_link_events WHERE transaction_id = p_tx AND event = 'link_created'
        AND details->>'channel' IN ('sms','whatsapp_api') AND at > now() - interval '24 hours') >= 5 THEN
      RAISE EXCEPTION 'This reservation was sent to the client 5 times today; try again tomorrow or send it another way';
    END IF;
    token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    INSERT INTO public.alk_reservation_links(transaction_id, token_hash, phone, created_by)
    VALUES (p_tx, encode(sha256(convert_to(token, 'UTF8')), 'hex'), phone, actor) RETURNING * INTO link;
    INSERT INTO public.alk_reservation_link_events(transaction_id, link_id, event, details) VALUES (p_tx, link.id, 'link_created', jsonb_build_object('by', actor, 'channel', channel));
    PERFORM alkhoyool_private.reservation_patch(p_tx,
      jsonb_build_object('link_created_at', now()) || CASE WHEN nullif(tx.data->>'sent_at','') IS NULL
        THEN jsonb_build_object('sent_at', now(), 'sent_by', actor, 'sent_channel', channel) ELSE '{}'::jsonb END,
      'reservation_link_created', actor, jsonb_build_object('channel', channel));
    RETURN jsonb_build_object('token', token, 'phone', phone, 'phone_masked', alkhoyool_private.reservation_mask(phone));
  END IF;

  IF p_action = 'company_sign' THEN
    IF tx.data->>'reservation_status' NOT IN ('confirmed','sold') THEN RAISE EXCEPTION 'Confirm the payment first'; END IF;
    IF NOT (alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has('sales','reservations.confirm')
            OR alkhoyool_private.inventory_id(tx.data->'sales_rep') = alkhoyool_private.sales_actor()) THEN
      RAISE EXCEPTION 'Only the agent or someone who can confirm reservations can sign' USING ERRCODE = '42501';
    END IF;
    PERFORM alkhoyool_private.reservation_company_sign(p_tx, actor);
    PERFORM alkhoyool_private.reservation_patch(p_tx, jsonb_build_object('company_signed_at', coalesce(tx.data->>'company_signed_at', now()::text)), NULL, actor);
    RETURN jsonb_build_object('ok', true);
  END IF;

  IF p_action = 'attach_signed_copy' THEN
    IF tx.data->>'reservation_status' NOT IN ('confirmed','sold') THEN RAISE EXCEPTION 'Confirm the payment first'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.alk_reservation_signatures WHERE transaction_id = p_tx AND party = 'company') THEN RAISE EXCEPTION 'The company signature is missing'; END IF;
    IF EXISTS (SELECT 1 FROM public.alk_reservation_signed_copies WHERE transaction_id = p_tx) THEN
      IF (SELECT file_id::text FROM public.alk_reservation_signed_copies WHERE transaction_id = p_tx) = p_payload->>'file_id' THEN RETURN jsonb_build_object('ok', true); END IF;
      RAISE EXCEPTION 'The signed copy is already saved';
    END IF;
    BEGIN SELECT * INTO f FROM public.files WHERE id = (p_payload->>'file_id')::uuid; EXCEPTION WHEN OTHERS THEN f := NULL; END;
    IF f.id IS NULL OR f.mime_type <> 'application/pdf' OR f.record_id IS DISTINCT FROM p_tx OR f.uploaded_by_user_id IS DISTINCT FROM actor THEN
      RAISE EXCEPTION 'The signed PDF must be uploaded to this reservation by you';
    END IF;
    INSERT INTO public.alk_reservation_signed_copies(transaction_id, file_id, document_hash, created_by)
    VALUES (p_tx, f.id, coalesce(alkhoyool_private.reservation_doc_hash(p_tx), 'no-document'), actor);
    PERFORM alkhoyool_private.reservation_patch(p_tx, jsonb_build_object('signed_copy_file_id', f.id, 'signed_copy_at', now()), 'reservation_signed_copy', actor);
    RETURN jsonb_build_object('ok', true);
  END IF;

  IF p_action = 'mark_copy_sent' THEN
    IF NOT EXISTS (SELECT 1 FROM public.alk_reservation_signed_copies WHERE transaction_id = p_tx) THEN RAISE EXCEPTION 'Save the signed copy first'; END IF;
    channel := coalesce(nullif(p_payload->>'channel',''), 'other');
    IF channel NOT IN ('sms','whatsapp','whatsapp_api','email','in_person','link','other') THEN RAISE EXCEPTION 'Choose how the signed copy was sent'; END IF;
    PERFORM alkhoyool_private.reservation_patch(p_tx,
      jsonb_build_object('signed_copy_sent_at', coalesce(tx.data->>'signed_copy_sent_at', now()::text), 'signed_copy_sent_channel', coalesce(tx.data->>'signed_copy_sent_channel', channel)),
      'reservation_signed_copy_sent', actor, jsonb_build_object('channel', channel));
    RETURN jsonb_build_object('ok', true);
  END IF;
  RAISE EXCEPTION 'Unknown reservation action';
END $$;

-- ---------------------------------------------------------------- the customer link (service role only)
CREATE FUNCTION public.alk_reservation_public(p_action text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE link public.alk_reservation_links; tx public.records; doc public.alkhoyool_inventory_documents; sess public.alk_reservation_sessions;
  code public.alk_reservation_codes; st text; expired boolean; held boolean; active boolean; h text; rep uuid; rep_auth uuid;
  fid uuid; ext text; obj record; size bigint; mime text; failures integer; client_sig public.alk_reservation_signatures; company_sig public.alk_reservation_signatures;
  copy public.alk_reservation_signed_copies; cf public.files;
BEGIN
  SELECT * INTO link FROM public.alk_reservation_links WHERE token_hash = p->>'token_hash' AND revoked_at IS NULL;
  IF link.id IS NULL THEN RETURN jsonb_build_object('state', 'gone'); END IF;
  SELECT * INTO tx FROM public.records WHERE id = link.transaction_id;
  SELECT * INTO doc FROM public.alkhoyool_inventory_documents WHERE transaction_id = link.transaction_id AND kind = 'reservation';
  st := tx.data->>'reservation_status';
  held := st = 'draft' AND nullif(tx.data->>'payment_evidence_file_id','') IS NOT NULL;
  expired := st = 'expired' OR (st = 'draft' AND (tx.data->>'expires_at')::timestamptz <= now() AND NOT held);
  active := (st = 'draft' AND NOT expired) OR st IN ('confirmed','sold');
  SELECT * INTO copy FROM public.alk_reservation_signed_copies WHERE transaction_id = tx.id;

  IF p_action = 'open' THEN
    RETURN jsonb_build_object('state', CASE WHEN st = 'cancelled' THEN 'cancelled' WHEN expired THEN 'expired' ELSE 'active' END,
      'phone_masked', alkhoyool_private.reservation_mask(link.phone), 'title', doc.snapshot->'form'->>'title');
  END IF;
  IF NOT active THEN RETURN jsonb_build_object('error', CASE WHEN st = 'cancelled' THEN 'cancelled' ELSE 'expired' END); END IF;

  IF p_action = 'issue_code' THEN
    IF coalesce(p->>'code_hash','') !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Invalid code'; END IF;
    PERFORM 1 FROM public.alk_reservation_links WHERE id = link.id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.alk_reservation_codes WHERE link_id = link.id AND created_at > now() - interval '60 seconds') THEN
      RETURN jsonb_build_object('error', 'wait', 'retry_after',
        60 - floor(extract(epoch FROM now() - (SELECT max(created_at) FROM public.alk_reservation_codes WHERE link_id = link.id))));
    END IF;
    IF (SELECT count(*) FROM public.alk_reservation_codes WHERE link_id = link.id AND created_at > now() - interval '24 hours') >= 8
       OR (SELECT count(*) FROM public.alk_reservation_codes WHERE phone = link.phone AND created_at > now() - interval '24 hours') >= 12 THEN
      RETURN jsonb_build_object('error', 'limit');
    END IF;
    INSERT INTO public.alk_reservation_codes(link_id, phone, code_hash, expires_at, ip) VALUES (link.id, link.phone, p->>'code_hash', now() + interval '5 minutes', left(p->>'ip', 100));
    INSERT INTO public.alk_reservation_link_events(transaction_id, link_id, event, ip, user_agent) VALUES (tx.id, link.id, 'code_sent', left(p->>'ip', 100), left(p->>'user_agent', 300));
    RETURN jsonb_build_object('ok', true, 'phone', link.phone);
  END IF;

  IF p_action = 'verify_code' THEN
    IF coalesce(p->>'session_hash','') !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Invalid session'; END IF;
    SELECT coalesce(sum(attempts), 0) INTO failures FROM public.alk_reservation_codes WHERE link_id = link.id AND created_at > now() - interval '1 hour' AND used_at IS NULL;
    IF failures >= 15 THEN RETURN jsonb_build_object('error', 'locked'); END IF;
    SELECT * INTO code FROM public.alk_reservation_codes WHERE link_id = link.id ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE;
    IF code.id IS NULL OR code.used_at IS NOT NULL OR code.expires_at <= now() OR code.attempts >= 5 THEN RETURN jsonb_build_object('error', 'expired_code'); END IF;
    UPDATE public.alk_reservation_codes SET attempts = attempts + 1 WHERE id = code.id;
    IF code.code_hash IS DISTINCT FROM p->>'code_hash' OR code.phone IS DISTINCT FROM link.phone THEN
      INSERT INTO public.alk_reservation_link_events(transaction_id, link_id, event, ip, user_agent) VALUES (tx.id, link.id, 'code_wrong', left(p->>'ip', 100), left(p->>'user_agent', 300));
      RETURN jsonb_build_object('error', 'wrong', 'remaining', greatest(0, 4 - code.attempts));
    END IF;
    UPDATE public.alk_reservation_codes SET used_at = now() WHERE id = code.id;
    INSERT INTO public.alk_reservation_sessions(link_id, session_hash, expires_at, ip, user_agent)
    VALUES (link.id, p->>'session_hash', now() + interval '30 minutes', left(p->>'ip', 100), left(p->>'user_agent', 300));
    INSERT INTO public.alk_reservation_link_events(transaction_id, link_id, event, ip, user_agent, details)
    VALUES (tx.id, link.id, 'phone_verified', left(p->>'ip', 100), left(p->>'user_agent', 300), jsonb_build_object('phone_masked', alkhoyool_private.reservation_mask(link.phone)));
    IF nullif(tx.data->>'opened_at','') IS NULL THEN
      PERFORM alkhoyool_private.reservation_patch(tx.id, jsonb_build_object('opened_at', now()), 'reservation_opened_by_client', NULL, jsonb_build_object('by', 'client'));
    END IF;
    RETURN jsonb_build_object('ok', true);
  END IF;

  -- Everything below needs a verified session for this link.
  SELECT * INTO sess FROM public.alk_reservation_sessions WHERE session_hash = p->>'session_hash' AND link_id = link.id AND expires_at > now();
  IF sess.id IS NULL THEN RETURN jsonb_build_object('error', 'session'); END IF;
  SELECT * INTO client_sig FROM public.alk_reservation_signatures WHERE transaction_id = tx.id AND party = 'client';
  SELECT * INTO company_sig FROM public.alk_reservation_signatures WHERE transaction_id = tx.id AND party = 'company';

  IF p_action = 'view' THEN
    RETURN jsonb_build_object('template_json', doc.template_json, 'snapshot', doc.snapshot, 'document_hash', alkhoyool_private.reservation_hash(doc.template_json, doc.snapshot),
      'status', st, 'expires_at', tx.data->>'expires_at', 'held', held,
      'paper_signed', nullif(tx.data->>'signed_document_file_id','') IS NOT NULL,
      'client_signature', CASE WHEN client_sig.id IS NULL THEN NULL ELSE jsonb_build_object('signer_name', client_sig.signer_name, 'image', client_sig.image, 'signed_at', client_sig.signed_at) END,
      'company_signature', CASE WHEN company_sig.id IS NULL THEN NULL ELSE jsonb_build_object('signer_name', company_sig.signer_name, 'signer_title', company_sig.signer_title,
        'image', company_sig.image, 'stamp_image', company_sig.stamp_image, 'signed_at', company_sig.signed_at) END,
      'receipt_at', tx.data->>'payment_evidence_at', 'confirmed_at', tx.data->>'confirmed_at', 'signed_copy', copy.file_id IS NOT NULL);
  END IF;

  IF p_action = 'sign' THEN
    IF st <> 'draft' THEN RETURN jsonb_build_object('error', 'closed'); END IF;
    IF client_sig.id IS NOT NULL OR nullif(tx.data->>'signed_document_file_id','') IS NOT NULL THEN RETURN jsonb_build_object('error', 'already_signed'); END IF;
    h := alkhoyool_private.reservation_hash(doc.template_json, doc.snapshot);
    IF p->>'document_hash' IS DISTINCT FROM h THEN RETURN jsonb_build_object('error', 'document_changed'); END IF;
    IF length(btrim(coalesce(p->>'name',''))) NOT BETWEEN 2 AND 120 THEN RETURN jsonb_build_object('error', 'name'); END IF;
    IF coalesce(p->>'image','') !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' OR length(p->>'image') > 400000 OR length(p->>'image') < 200 THEN RETURN jsonb_build_object('error', 'signature'); END IF;
    INSERT INTO public.alk_reservation_signatures(transaction_id, party, signer_name, image, document_hash, method, phone, ip, user_agent, link_id)
    VALUES (tx.id, 'client', btrim(p->>'name'), p->>'image', h, 'link', link.phone, left(p->>'ip', 100), left(p->>'user_agent', 300), link.id);
    INSERT INTO public.alk_reservation_link_events(transaction_id, link_id, event, ip, user_agent, details)
    VALUES (tx.id, link.id, 'client_signed', left(p->>'ip', 100), left(p->>'user_agent', 300), jsonb_build_object('signer_name', btrim(p->>'name'), 'document_hash', h));
    PERFORM alkhoyool_private.reservation_patch(tx.id, jsonb_build_object('client_signed_at', now(), 'client_signed_name', btrim(p->>'name'), 'client_signed_via', 'link'),
      'reservation_signed_by_client', NULL, jsonb_build_object('by', 'client'));
    RETURN jsonb_build_object('ok', true);
  END IF;

  IF p_action IN ('receipt_target','receipt_attach') THEN
    IF st <> 'draft' THEN RETURN jsonb_build_object('error', 'closed'); END IF;
    IF client_sig.id IS NULL AND nullif(tx.data->>'signed_document_file_id','') IS NULL THEN RETURN jsonb_build_object('error', 'sign_first'); END IF;
    rep := alkhoyool_private.inventory_id(tx.data->'sales_rep');
    SELECT auth_uid INTO rep_auth FROM public.users WHERE id = rep;
    IF rep_auth IS NULL THEN RAISE EXCEPTION 'The reservation has no sales representative'; END IF;
    IF p_action = 'receipt_target' THEN
      mime := p->>'mime'; size := (p->>'size')::bigint;
      ext := CASE mime WHEN 'application/pdf' THEN 'pdf' WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' WHEN 'image/webp' THEN 'webp' WHEN 'image/heic' THEN 'heic' END;
      IF ext IS NULL THEN RETURN jsonb_build_object('error', 'type'); END IF;
      IF size IS NULL OR size <= 0 OR size > 10485760 THEN RETURN jsonb_build_object('error', 'size'); END IF;
      fid := gen_random_uuid();
      RETURN jsonb_build_object('file_id', fid, 'path', rep_auth::text || '/' || fid::text || '.' || ext);
    END IF;
    BEGIN fid := (p->>'file_id')::uuid; EXCEPTION WHEN OTHERS THEN fid := NULL; END;
    IF fid IS NULL OR p->>'path' !~ ('^' || rep_auth::text || '/' || fid::text || '\.(pdf|jpg|png|webp|heic)$') THEN RETURN jsonb_build_object('error', 'path'); END IF;
    SELECT * INTO obj FROM storage.objects WHERE bucket_id = 'wassel-files' AND name = p->>'path';
    IF NOT FOUND THEN RETURN jsonb_build_object('error', 'missing'); END IF;
    size := (obj.metadata->>'size')::bigint; mime := obj.metadata->>'mimetype';
    IF size IS NULL OR size <= 0 OR size > 10485760 OR mime NOT IN ('application/pdf','image/jpeg','image/png','image/webp','image/heic') THEN RETURN jsonb_build_object('error', 'type'); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.files WHERE id = fid) THEN
      INSERT INTO public.files(id, model_id, record_id, uploaded_by_user_id, original_name, mime_type, size_bytes, storage_bucket, storage_path, kind)
      VALUES (fid, tx.model_id, tx.id, rep, left('إيصال دفع الحجز - من العميل.' || split_part(p->>'path', '.', 2), 200), mime, size, 'wassel-files', p->>'path',
        CASE WHEN mime = 'application/pdf' THEN 'pdf' ELSE 'image' END);
    END IF;
    INSERT INTO public.alk_reservation_link_events(transaction_id, link_id, event, ip, user_agent, details)
    VALUES (tx.id, link.id, 'receipt_uploaded', left(p->>'ip', 100), left(p->>'user_agent', 300), jsonb_build_object('file_id', fid, 'size', size, 'mime', mime));
    PERFORM alkhoyool_private.reservation_patch(tx.id, jsonb_build_object('payment_evidence_file_id', fid, 'payment_evidence_at', now(), 'payment_evidence_by', NULL, 'payment_evidence_via', 'link'),
      'reservation_receipt_from_client', NULL, jsonb_build_object('by', 'client', 'file_id', fid));
    RETURN jsonb_build_object('ok', true);
  END IF;

  IF p_action = 'copy' THEN
    IF copy.file_id IS NULL THEN RETURN jsonb_build_object('error', 'not_ready'); END IF;
    SELECT * INTO cf FROM public.files WHERE id = copy.file_id;
    INSERT INTO public.alk_reservation_link_events(transaction_id, link_id, event, ip, user_agent) VALUES (tx.id, link.id, 'signed_copy_downloaded', left(p->>'ip', 100), left(p->>'user_agent', 300));
    RETURN jsonb_build_object('bucket', cf.storage_bucket, 'path', cf.storage_path,
      'name', 'نموذج-حجز-موقع-' || coalesce(doc.snapshot->>'reservation_number', 'الخيول') || '.pdf');
  END IF;
  RAISE EXCEPTION 'Unknown reservation link action';
END $$;

REVOKE ALL ON FUNCTION public.alk_reservation_public(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_reservation_public(text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.alk_reservation_staff(text, uuid, jsonb), public.alk_reservation_form_get(), public.alk_reservation_form_save(jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.alk_reservation_staff(text, uuid, jsonb), public.alk_reservation_form_get(), public.alk_reservation_form_save(jsonb, integer) TO authenticated;
DO $$ DECLARE f regprocedure; BEGIN
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.reservation_form_clean(jsonb)','alkhoyool_private.reservation_form()','alkhoyool_private.reservation_form_editor()',
    'alkhoyool_private.reservation_terms_for(jsonb,uuid)','alkhoyool_private.reservation_hash(jsonb,jsonb)','alkhoyool_private.reservation_doc_hash(uuid)',
    'alkhoyool_private.reservation_mask(text)','alkhoyool_private.reservation_held_expiry(uuid,timestamptz)','alkhoyool_private.reservation_company_sign(uuid,uuid)',
    'alkhoyool_private.reservation_actor_can(public.records,boolean)','alkhoyool_private.reservation_patch(uuid,jsonb,text,uuid,jsonb)',
    'alkhoyool_private.reservation_immutable()']::regprocedure[] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- replaced functions (latest live bodies, edited)

-- reservation_document: the form, fee, duration and bank details come from the
-- current Sales settings version; the browser sends only the client's ID
-- number, phone and email (legacy bank keys are accepted and ignored).
CREATE OR REPLACE FUNCTION alkhoyool_private.reservation_document(p_request uuid, p_unit uuid, p_payload jsonb, p_template jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private'
AS $function$
DECLARE actor uuid; u public.records%ROWTYPE; c public.records%ROWTYPE; tx public.records%ROWTYPE;
 project_data jsonb; parcels jsonb; parcel_data jsonb; unit_price numeric; extra jsonb; snapshot jsonb; template jsonb; response jsonb;
 prior public.alkhoyool_inventory_documents%ROWTYPE; doc_id uuid; fingerprint text; form public.alk_reservation_form_versions; terms jsonb;
 rm uuid; um uuid; cm uuid; deadline timestamptz; start_date date; days integer; fee numeric; project uuid;
BEGIN
 IF NOT (alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has('sales','reservations.manage') OR alkhoyool_private.inventory_own_client(alkhoyool_private.inventory_id(p_payload->'client_id'))) THEN RAISE EXCEPTION 'Approved administrator access required' USING ERRCODE='42501'; END IF;
 SELECT id INTO STRICT actor FROM users WHERE auth_uid=auth.uid() AND is_active;
 IF p_request IS NULL OR p_unit IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Choose a unit and reservation details'; END IF;
 -- The browser's template is no longer used; the request is identified by the unit and payload.
 fingerprint:=md5(p_unit::text||p_payload::text);
 -- Lock the unit first, matching the existing commercial lock order.
 SELECT * INTO STRICT u FROM records WHERE id=p_unit AND model_id=(SELECT id FROM models WHERE name='units') FOR UPDATE;
 SELECT * INTO prior FROM alkhoyool_inventory_documents doc WHERE doc.snapshot->>'generation_request_id'=p_request::text;
 IF prior.id IS NOT NULL THEN
   IF prior.snapshot->>'generation_fingerprint' IS DISTINCT FROM fingerprint OR prior.snapshot->>'generated_by' IS DISTINCT FROM actor::text THEN RAISE EXCEPTION 'Generation request does not match'; END IF;
   RETURN jsonb_build_object('transaction_id',prior.transaction_id,'document_id',prior.id);
 END IF;
 SELECT id INTO rm FROM models WHERE name='reservations';
 SELECT id INTO cm FROM models WHERE name='clients';
 SELECT id INTO um FROM models WHERE name='units';
 SELECT * INTO STRICT c FROM records WHERE id=alkhoyool_private.inventory_id(p_payload->'client_id') AND model_id=cm;
 project:=alkhoyool_private.inventory_id(u.data->'project_id');
 SELECT data INTO STRICT project_data FROM records WHERE id=project AND model_id=(SELECT id FROM models WHERE name='all_projects');
 extra:=COALESCE(p_payload->'document_fields','{}');
 IF jsonb_typeof(extra) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_each(extra) e WHERE e.key NOT IN ('client_id_number','client_email','client_phone','plan_number','parcel_number','bank_name','bank_account_name','bank_iban') OR jsonb_typeof(e.value)<>'string' OR length(e.value#>>'{}')>250) THEN RAISE EXCEPTION 'Invalid document field'; END IF;
 -- Agents may edit only the client's details on the document.
 extra:=jsonb_strip_nulls(jsonb_build_object('client_id_number',extra->'client_id_number','client_email',extra->'client_email','client_phone',extra->'client_phone'));
 IF NULLIF(btrim(extra->>'client_id_number'),'') IS NULL THEN RAISE EXCEPTION 'Enter the client identity number'; END IF;
 form:=alkhoyool_private.reservation_form();
 IF form.id IS NULL THEN RAISE EXCEPTION 'Set up the reservation form in Sales settings first'; END IF;
 -- Date and price are authoritative; reject stale previews before creating anything.
 start_date:=(now() AT TIME ZONE 'Asia/Riyadh')::date;
 unit_price:=(u.data->>'total_price')::numeric;
 IF unit_price IS NULL OR unit_price<=0 THEN RAISE EXCEPTION 'The selected unit needs a valid inventory price'; END IF;
 IF (p_payload->>'agreed_price')::numeric IS DISTINCT FROM unit_price THEN RAISE EXCEPTION 'Unit price changed; refresh the selected unit'; END IF;
 fee:=(alkhoyool_private.reservation_terms_for(form.form,project)->>'fee')::numeric;
 days:=(alkhoyool_private.reservation_terms_for(form.form,project)->>'days')::integer;
 IF fee IS NULL OR fee<0 OR fee>unit_price OR days IS NULL OR days<1 OR days>90 THEN RAISE EXCEPTION 'The reservation fee or duration in Sales settings is not valid for this unit'; END IF;
 p_payload:=(p_payload-'template_id')||jsonb_build_object('agreed_price',unit_price,'reservation_date',start_date,'reservation_amount',fee,'reservation_days',days);
 parcels:=CASE WHEN jsonb_typeof(project_data->'project_parcels')='array' THEN project_data->'project_parcels' ELSE '[]'::jsonb END;
 SELECT value INTO parcel_data FROM jsonb_array_elements(parcels)
 WHERE (NULLIF(u.data->>'parcel_reference','') IS NOT NULL AND value->>'parcel_reference'=u.data->>'parcel_reference') OR jsonb_array_length(parcels)=1
 ORDER BY (value->>'parcel_reference'=u.data->>'parcel_reference') DESC NULLS LAST LIMIT 1;
 deadline:=((start_date+days)::timestamp AT TIME ZONE 'Asia/Riyadh');
 IF deadline<=now() THEN RAISE EXCEPTION 'Reservation expiry must be in the future'; END IF;
 response:=alkhoyool_private.inventory_action('draft_reservation',p_unit,NULL,p_payload||jsonb_build_object('expires_at',deadline));
 SELECT * INTO STRICT tx FROM records WHERE id=(response->>'transaction_id')::uuid;
 template:=jsonb_build_object('type','doc','attrs',jsonb_build_object('reservationForm','alkhoyool-photo-v1','reservationLayout','v3','formVersion',form.version),'content','[]'::jsonb);
 snapshot:=tx.data||extra||jsonb_build_object(
   'transaction_id',tx.id,'reservation_number',to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD')||'-'||upper(left(replace(tx.id::text,'-',''),8)),
   'generation_request_id',p_request,'generation_fingerprint',fingerprint,'generated_by',actor,
   'reservation_date',start_date,'reservation_days',days,'reservation_amount',fee,
   'client_name',COALESCE(c.data->>'client_name',c.data->>'name',c.data->>'name_ar',c.data->>'name_en'),
   'client_phone',CASE WHEN extra ? 'client_phone' THEN btrim(extra->>'client_phone') ELSE COALESCE(NULLIF(c.data->>'client_phone',''),NULLIF(c.data->>'phone_number',''),NULLIF(c.data->>'phone',''),NULLIF(c.data->>'mobile','')) END,
   'client_email',CASE WHEN extra ? 'client_email' THEN btrim(extra->>'client_email') ELSE COALESCE(NULLIF(c.data->>'client_email',''),NULLIF(c.data->>'email','')) END,
   'client_id_number',btrim(extra->>'client_id_number'),
   'plan_number',COALESCE(u.data->>'plan_number',parcel_data->>'plan_number'),
   'parcel_number',COALESCE(u.data->>'parcel_number',parcel_data->>'parcel_number'),
   'project_name',project_data->>'project_name','unit_number',u.data->>'unit_number','unit_model',u.data->>'unit_model','unit_area',u.data->'unit_area','unit_type',u.data->>'unit_type',
   'unit_type_labels',(SELECT option FROM models m CROSS JOIN LATERAL jsonb_array_elements(m.schema->'sections') s CROSS JOIN LATERAL jsonb_array_elements(s->'fields') field CROSS JOIN LATERAL jsonb_array_elements(field->'options') option WHERE m.id=um AND field->>'name'='unit_type' AND option->>'value'=u.data->>'unit_type' LIMIT 1),
   'sales_rep',(SELECT COALESCE(name_ar,name_en) FROM users WHERE id=alkhoyool_private.inventory_id(tx.data->'sales_rep')),
   'sales_rep_ar',(SELECT name_ar FROM users WHERE id=alkhoyool_private.inventory_id(tx.data->'sales_rep')),
   'bank_name',form.form->'bank'->>'name','bank_account_name',form.form->'bank'->>'account_name','bank_iban',form.form->'bank'->>'iban',
   'form',jsonb_build_object('version',form.version,'title',form.form->>'title','terms',form.form->'terms'),
   'today',to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD'));
 IF NULLIF(btrim(snapshot->>'client_name'),'') IS NULL OR NULLIF(btrim(snapshot->>'client_phone'),'') IS NULL THEN RAISE EXCEPTION 'Client name and phone are required'; END IF;
 INSERT INTO alkhoyool_inventory_documents(unit_id,transaction_id,kind,language,snapshot,template_json)
 VALUES(p_unit,tx.id,'reservation','ar',snapshot,template) RETURNING id INTO doc_id;
 INSERT INTO alkhoyool_inventory_events(unit_id,transaction_id,action,before_status,after_status,actor_id)
 VALUES(p_unit,tx.id,'generate_reservation_document',response->>'status',response->>'status',actor);
 -- The fingerprint of the frozen document, which every signature records.
 PERFORM set_config('alkhoyool.inventory_action','on',true);
 UPDATE records SET data=data||jsonb_build_object('document_hash',alkhoyool_private.reservation_hash(template,snapshot),'form_version',form.version),updated_at=now(),version=version+1 WHERE id=tx.id;
 PERFORM set_config('alkhoyool.inventory_action','off',true);
 RETURN jsonb_build_object('transaction_id',tx.id,'document_id',doc_id);
END $function$;


-- inventory_action: the agent confirms payment for their own client; confirming applies the
-- company signature; a receipt holds a requested reservation past its expiry.

CREATE OR REPLACE FUNCTION alkhoyool_private.inventory_action(p_action text, p_unit uuid DEFAULT NULL::uuid, p_transaction uuid DEFAULT NULL::uuid, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private'
AS $function$
<<inventory_operation>>
DECLARE u public.records%ROWTYPE; tx public.records%ROWTYPE; r record; actor uuid;
  um uuid; pm uuid; om uuid; rm uuid; cm uuid; fm uuid; project uuid; client uuid;
  new_tx_id uuid; mid uuid; status text; before_status text; d jsonb; price numeric; lim numeric; discount numeric;
  snapshot jsonb; template jsonb; template_model uuid; deadline timestamptz; kind text;
  can_confirm boolean; file uuid; fkind text; amount numeric; cap numeric; missing text[];
BEGIN
 IF NOT (alkhoyool_private.inventory_own_draft(p_action,p_unit,p_transaction,p_payload) OR alkhoyool_private.is_foundation_administrator() OR (p_action='settings' AND alkhoyool_private.has('inventory','prices.edit')) OR (p_action IN ('block','unblock') AND alkhoyool_private.has('inventory','projects.edit')) OR (p_action NOT IN ('settings','block','unblock') AND (alkhoyool_private.has('sales','reservations.manage') OR alkhoyool_private.has('inventory','projects.edit')))) THEN RAISE EXCEPTION 'Approved administrator access required' USING ERRCODE='42501'; END IF;
 SELECT id INTO actor FROM public.users WHERE auth_uid=auth.uid() AND is_active;
 can_confirm:=alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has('sales','reservations.confirm')
   -- The agent who requested the reservation for their own client confirms the payment (owner, 2026-10-19).
   OR (p_action='confirm_reservation' AND alkhoyool_private.inventory_own_draft(p_action,p_unit,p_transaction,p_payload));
 SELECT id INTO um FROM public.models WHERE name='units';
 SELECT id INTO pm FROM public.models WHERE name='all_projects';
 SELECT id INTO om FROM public.models WHERE name='offer_prices';
 SELECT id INTO rm FROM public.models WHERE name='reservations';
 SELECT id INTO cm FROM public.models WHERE name='clients';
 SELECT id INTO fm FROM public.models WHERE name='followups';
 PERFORM set_config('alkhoyool.inventory_action','on',true);
 IF p_action='settings' THEN
   UPDATE public.alkhoyool_inventory_settings SET discount_limit=(p_payload->>'discount_limit')::numeric WHERE id;
   PERFORM set_config('alkhoyool.inventory_action','off',true);
   RETURN jsonb_build_object('discount_limit',(SELECT discount_limit FROM public.alkhoyool_inventory_settings WHERE id));
 END IF;
 IF p_action='refresh' THEN
   -- Stable lock order. Expiry needs no worker/cron and is also enforced before every write.
   PERFORM id FROM public.records WHERE model_id=um ORDER BY id FOR UPDATE;
   FOR r IN SELECT id FROM public.records WHERE model_id=um ORDER BY id LOOP
     PERFORM alkhoyool_private.inventory_action('expire',r.id);
   END LOOP;
   PERFORM set_config('alkhoyool.inventory_action','off',true);
   RETURN '{}'::jsonb;
 END IF;
 SELECT * INTO STRICT u FROM public.records WHERE id=p_unit AND model_id=um FOR UPDATE;
 before_status:=u.data->>'unit_status';
 project:=alkhoyool_private.inventory_id(u.data->'project_id');
 IF NOT EXISTS(SELECT 1 FROM public.records WHERE id=project AND model_id=pm) THEN RAISE EXCEPTION 'Unit must link to a project master'; END IF;
 FOR r IN SELECT * FROM public.records WHERE model_id IN (om,rm) AND alkhoyool_private.inventory_id(data->'unit_id')=p_unit
   AND ((model_id=om AND data->>'offer_status' IN ('sent','accepted','signed') AND (data->>'valid_until')::timestamptz<=now())
     OR (model_id=rm AND data->>'reservation_status' IN ('draft','confirmed') AND (data->>'expires_at')::timestamptz<=now()
       -- A requested reservation with a payment receipt waits for confirmation or cancellation.
       AND NOT (data->>'reservation_status'='draft' AND nullif(data->>'payment_evidence_file_id','') IS NOT NULL))) ORDER BY id FOR UPDATE
 LOOP
   UPDATE public.records SET data=data||jsonb_build_object(CASE WHEN r.model_id=om THEN 'offer_status' ELSE 'reservation_status' END,'expired'),updated_at=now(),version=version+1 WHERE records.id=r.id;
   INSERT INTO public.alkhoyool_inventory_events(unit_id,transaction_id,action,actor_id,before_status,after_status) VALUES(p_unit,r.id,'expired',actor,before_status,alkhoyool_private.inventory_reconcile(p_unit));
 END LOOP;
 status:=alkhoyool_private.inventory_reconcile(p_unit);
 SELECT * INTO u FROM public.records WHERE id=p_unit;
 IF p_action='expire' THEN PERFORM set_config('alkhoyool.inventory_action','off',true); RETURN jsonb_build_object('unit',to_jsonb(u)); END IF;
 IF p_transaction IS NOT NULL THEN
   SELECT * INTO STRICT tx FROM public.records WHERE records.id=p_transaction AND model_id IN (om,rm) FOR UPDATE;
   IF alkhoyool_private.inventory_id(tx.data->'unit_id') IS DISTINCT FROM p_unit THEN RAISE EXCEPTION 'Transaction belongs to another unit'; END IF;
 END IF;
 IF p_action IN ('draft_offer','draft_reservation') THEN
   IF status NOT IN ('available','under_offer','requested_reservation') THEN RAISE EXCEPTION 'Unit is not open for sale'; END IF;
   mid:=CASE WHEN p_action='draft_offer' THEN om ELSE rm END;
   IF p_transaction IS NOT NULL AND (tx.model_id<>mid OR COALESCE(tx.data->>'offer_status',tx.data->>'reservation_status')<>'draft') THEN RAISE EXCEPTION 'Only drafts can be edited'; END IF;
   IF p_transaction IS NOT NULL AND (p_payload->>'expected_version')::integer IS DISTINCT FROM tx.version THEN RAISE EXCEPTION 'Draft changed; refresh and reopen it before editing' USING ERRCODE='WS409'; END IF;
   IF p_transaction IS NOT NULL AND EXISTS(SELECT 1 FROM public.alkhoyool_inventory_documents WHERE transaction_id=p_transaction) THEN RAISE EXCEPTION 'Generated reservation is immutable; cancel it and create a new reservation'; END IF;
   client:=alkhoyool_private.inventory_id(p_payload->'client_id');
   IF NOT EXISTS(SELECT 1 FROM public.records WHERE records.id=client AND model_id=cm) THEN RAISE EXCEPTION 'Choose an existing client'; END IF;
   price:=(p_payload->>CASE WHEN mid=om THEN 'offer_amount' ELSE 'agreed_price' END)::numeric;
   IF price IS NULL OR price<=0 THEN RAISE EXCEPTION 'A positive agreed/offered price is required'; END IF;
   deadline:=(p_payload->>CASE WHEN mid=om THEN 'valid_until' ELSE 'expires_at' END)::timestamptz;
   IF deadline IS NULL OR deadline<=now() THEN RAISE EXCEPTION 'Expiry must be in the future'; END IF;
   IF NULLIF(p_payload->>'sales_rep','') IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=(p_payload->>'sales_rep')::uuid AND is_active) THEN RAISE EXCEPTION 'Choose an active sales representative'; END IF;
   d:=jsonb_build_object('unit_id',p_unit,'client_id',client,'project_master_id',project,'project_id',project,'sales_rep',p_payload->>'sales_rep','notes',COALESCE(p_payload->>'notes',''),'terms',COALESCE(p_payload->>'terms',''),'document_template_id',NULLIF(p_payload->>'template_id',''));
   IF mid=om THEN
     d:=d||jsonb_build_object('offer_status','draft','offer_amount',price,'offer_date',COALESCE(p_payload->>'offer_date',now()::text),'valid_until',deadline);
   ELSE
     IF COALESCE((p_payload->>'reservation_amount')::numeric,-1)<0 OR (p_payload->>'reservation_amount')::numeric>price THEN RAISE EXCEPTION 'Invalid reservation amount'; END IF;
     IF COALESCE(p_payload->>'payment_status','pending') NOT IN ('pending','paid','cheque_received') THEN RAISE EXCEPTION 'Invalid payment status'; END IF;
     -- Discount control: below the unit list price needs reservations.confirm.
     IF nullif(u.data->>'total_price','') IS NOT NULL AND price<(u.data->>'total_price')::numeric AND NOT can_confirm THEN
       RAISE EXCEPTION 'A price below the list price needs approval by someone who can confirm reservations' USING ERRCODE='42501';
     END IF;
     IF nullif(p_payload->>'payment_method','') IS NOT NULL AND p_payload->>'payment_method' NOT IN ('cash','financing') THEN RAISE EXCEPTION 'Payment method must be cash or financing'; END IF;
     d:=d||jsonb_build_object('reservation_status','draft','agreed_price',price,'reservation_amount',(p_payload->>'reservation_amount')::numeric,'payment_status',COALESCE(p_payload->>'payment_status','pending'),'reservation_date',COALESCE(p_payload->>'reservation_date',now()::text),'expires_at',deadline);
     IF nullif(p_payload->>'payment_method','') IS NOT NULL THEN d:=d||jsonb_build_object('payment_method',p_payload->>'payment_method'); END IF;
     IF nullif(u.data->>'total_price','') IS NOT NULL AND price<(u.data->>'total_price')::numeric THEN
       d:=d||jsonb_build_object('list_price_at_request',(u.data->>'total_price')::numeric,'discount_approved_by',actor);
     END IF;
     -- The follow-up the request came from (completed by the engine).
     IF nullif(p_payload->>'source_followup_id','') IS NOT NULL THEN
       IF NOT EXISTS(SELECT 1 FROM public.records f WHERE f.id=alkhoyool_private.inventory_id(p_payload->'source_followup_id') AND f.model_id=fm
           AND alkhoyool_private.inventory_id(f.data->'client_id')=client) THEN RAISE EXCEPTION 'The follow-up belongs to another client'; END IF;
       d:=d||jsonb_build_object('source_followup_id',p_payload->>'source_followup_id');
     END IF;
     IF NULLIF(p_payload->>'offer_id','') IS NOT NULL THEN
       IF NOT EXISTS(SELECT 1 FROM public.records WHERE records.id=(p_payload->>'offer_id')::uuid AND model_id=om AND alkhoyool_private.inventory_id(data->'unit_id')=p_unit AND alkhoyool_private.inventory_id(data->'client_id')=client AND data->>'offer_status' IN ('sent','accepted','signed') AND (data->>'valid_until')::timestamptz>now()) THEN RAISE EXCEPTION 'Linked offer must be active for this client and unit'; END IF;
       d:=d||jsonb_build_object('offer_id',p_payload->>'offer_id');
     END IF;
   END IF;
   new_tx_id:=COALESCE(p_transaction,gen_random_uuid());
   PERFORM alkhoyool_private.record_save(mid,new_tx_id,d,actor,CASE WHEN p_transaction IS NOT NULL THEN tx.version ELSE NULL END);
   IF NOT EXISTS(SELECT 1 FROM public.records WHERE id=new_tx_id AND model_id=mid AND data @> d) THEN RAISE EXCEPTION 'Record save was blocked; refresh before retrying'; END IF;
 ELSIF p_action IN ('issue_offer','approve_offer','accept_offer','reject_offer') THEN
   IF tx.id IS NULL OR tx.model_id<>om THEN RAISE EXCEPTION 'Choose a price offer'; END IF;
   IF p_action IN ('issue_offer','approve_offer') THEN
     IF status NOT IN ('available','under_offer','requested_reservation') THEN RAISE EXCEPTION 'Unit is not open for sale'; END IF;
     IF (tx.data->>'valid_until')::timestamptz<=now() THEN RAISE EXCEPTION 'Offer has expired'; END IF;
     IF tx.data->>'offer_status' NOT IN ('draft','pending_approval') THEN RAISE EXCEPTION 'Offer is already issued or closed'; END IF;
     IF p_action='approve_offer' AND tx.data->>'offer_status'<>'pending_approval' THEN RAISE EXCEPTION 'Offer is not awaiting approval'; END IF;
     price:=(u.data->>'total_price')::numeric;
     IF price IS NULL OR price<=0 THEN RAISE EXCEPTION 'Set a positive unit list price before issuing'; END IF;
     discount:=greatest(0,(price-(tx.data->>'offer_amount')::numeric)/price*100);
     SELECT discount_limit INTO lim FROM public.alkhoyool_inventory_settings WHERE id;
     d:=tx.data||jsonb_build_object('list_price_at_issue',price,'discount_percent',discount);
     IF discount>lim AND p_action<>'approve_offer' THEN d:=d||'{"offer_status":"pending_approval"}';
     ELSE d:=d||jsonb_build_object('offer_status','sent','issued_at',now(),'approved_by',CASE WHEN p_action='approve_offer' THEN actor ELSE NULL END); kind:='offer'; END IF;
   ELSE
     IF tx.data->>'offer_status' NOT IN ('sent','accepted','signed','pending_approval','draft') THEN RAISE EXCEPTION 'Offer is closed'; END IF;
     IF p_action='accept_offer' AND tx.data->>'offer_status' NOT IN ('sent','signed') THEN RAISE EXCEPTION 'Only an issued offer can be accepted'; END IF;
     d:=tx.data||jsonb_build_object('offer_status',CASE WHEN p_action='accept_offer' THEN 'accepted' ELSE 'rejected' END);
   END IF;
   new_tx_id:=tx.id; UPDATE public.records SET data=d,updated_at=now(),version=version+1 WHERE records.id=new_tx_id;
 ELSIF p_action IN ('confirm_reservation','cancel_reservation') THEN
   IF tx.id IS NULL OR tx.model_id<>rm THEN RAISE EXCEPTION 'Choose a reservation'; END IF;
   IF p_action='confirm_reservation' THEN
     IF tx.data->>'reservation_status'<>'draft' THEN RAISE EXCEPTION 'Only a draft can be confirmed'; END IF;
     IF status NOT IN ('available','under_offer','requested_reservation') THEN RAISE EXCEPTION 'Unit is not open for sale'; END IF;
     IF (tx.data->>'expires_at')::timestamptz<=now() AND nullif(tx.data->>'payment_evidence_file_id','') IS NULL THEN RAISE EXCEPTION 'Reservation has expired'; END IF;
     -- Level Zero gates: sending or paying alone confirms nothing.
     missing:=ARRAY[]::text[];
     IF nullif(tx.data->>'sent_at','') IS NULL THEN missing:=missing||'the reservation form was not marked as sent'::text; END IF;
     IF nullif(tx.data->>'signed_document_file_id','') IS NULL AND nullif(tx.data->>'client_signed_at','') IS NULL THEN missing:=missing||'the client has not signed the reservation form'::text; END IF;
     IF nullif(tx.data->>'payment_evidence_file_id','') IS NULL THEN missing:=missing||'the payment evidence is not attached'::text; END IF;
     IF cardinality(missing)>0 THEN RAISE EXCEPTION 'The reservation cannot be confirmed yet: %', array_to_string(missing,'; '); END IF;
     IF NOT can_confirm THEN RAISE EXCEPTION 'Confirming a reservation needs the reservations.confirm permission' USING ERRCODE='42501'; END IF;
     IF tx.data->>'offer_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.records offer WHERE offer.id=alkhoyool_private.inventory_id(tx.data->'offer_id') AND offer.model_id=om AND alkhoyool_private.inventory_id(offer.data->'unit_id')=p_unit AND alkhoyool_private.inventory_id(offer.data->'client_id')=alkhoyool_private.inventory_id(tx.data->'client_id') AND offer.data->>'offer_status' IN ('sent','accepted','signed') AND (offer.data->>'valid_until')::timestamptz>now()) THEN RAISE EXCEPTION 'Linked offer is no longer active'; END IF;
     price:=(u.data->>'total_price')::numeric;
     SELECT discount_limit INTO lim FROM public.alkhoyool_inventory_settings WHERE id;
     IF price IS NULL OR price<=0 THEN RAISE EXCEPTION 'Set a positive unit list price before confirming'; END IF;
     IF greatest(0,(price-(tx.data->>'agreed_price')::numeric)/price*100)>lim AND NOT EXISTS(SELECT 1 FROM public.records offer WHERE offer.id=alkhoyool_private.inventory_id(tx.data->'offer_id') AND offer.data->>'approved_by' IS NOT NULL AND (offer.data->>'offer_amount')::numeric=(tx.data->>'agreed_price')::numeric) THEN RAISE EXCEPTION 'Discounted reservation requires a matching approved price offer'; END IF;
     -- Confirming the payment applies the company signature from the settings.
     PERFORM alkhoyool_private.reservation_company_sign(tx.id,actor);
     d:=tx.data||jsonb_build_object('reservation_status','confirmed','confirmed_at',now(),'confirmed_by',actor,'payment_confirmed_at',now(),'payment_confirmed_by',actor,
       'company_signed_at',now(),'expires_at',alkhoyool_private.reservation_held_expiry(tx.id,(tx.data->>'expires_at')::timestamptz)); kind:='reservation';
   ELSE
     IF tx.data->>'reservation_status' NOT IN ('draft','confirmed') THEN RAISE EXCEPTION 'Reservation is closed'; END IF;
     d:=tx.data||jsonb_build_object('reservation_status','cancelled','cancelled_at',now(),'cancelled_by',actor);
   END IF;
   new_tx_id:=tx.id; UPDATE public.records SET data=d,updated_at=now(),version=version+1 WHERE records.id=new_tx_id;
 ELSIF p_action IN ('mark_reservation_sent','attach_reservation_file','set_payment_method') THEN
   IF tx.id IS NULL OR tx.model_id<>rm THEN RAISE EXCEPTION 'Choose a reservation'; END IF;
   IF tx.data->>'reservation_status'<>'draft' THEN RAISE EXCEPTION 'Only a requested reservation can be changed'; END IF;
   IF (tx.data->>'expires_at')::timestamptz<=now() AND nullif(tx.data->>'payment_evidence_file_id','') IS NULL THEN RAISE EXCEPTION 'Reservation has expired'; END IF;
   IF p_action='mark_reservation_sent' THEN
     IF coalesce(p_payload->>'channel','whatsapp') NOT IN ('whatsapp','email','in_person','other','link','sms') THEN RAISE EXCEPTION 'Choose how the form was sent'; END IF;
     d:=CASE WHEN nullif(tx.data->>'sent_at','') IS NOT NULL THEN tx.data
        ELSE tx.data||jsonb_build_object('sent_at',now(),'sent_by',actor,'sent_channel',coalesce(p_payload->>'channel','whatsapp')) END;
   ELSIF p_action='attach_reservation_file' THEN
     fkind:=p_payload->>'kind';
     IF fkind IS NULL OR fkind NOT IN ('signed_document','payment_evidence') THEN RAISE EXCEPTION 'Choose the signed form or the payment evidence'; END IF;
     BEGIN file:=(p_payload->>'file_id')::uuid; EXCEPTION WHEN OTHERS THEN file:=NULL; END;
     IF file IS NULL OR NOT EXISTS(SELECT 1 FROM public.files WHERE id=file) THEN RAISE EXCEPTION 'Upload the file to this reservation first'; END IF;
     d:=tx.data||jsonb_build_object(fkind||'_file_id',file,fkind||'_at',now(),fkind||'_by',actor);
   ELSE
     IF coalesce(p_payload->>'payment_method','') NOT IN ('cash','financing') THEN RAISE EXCEPTION 'Payment method must be cash or financing'; END IF;
     d:=tx.data||jsonb_build_object('payment_method',p_payload->>'payment_method');
   END IF;
   new_tx_id:=tx.id;
   IF d IS DISTINCT FROM tx.data THEN UPDATE public.records SET data=d,updated_at=now(),version=version+1 WHERE records.id=new_tx_id; END IF;
 ELSIF p_action IN ('request_refund','approve_refund','mark_refund_paid') THEN
   IF tx.id IS NULL OR tx.model_id<>rm THEN RAISE EXCEPTION 'Choose a reservation'; END IF;
   IF tx.data->>'reservation_status' NOT IN ('cancelled','expired') THEN RAISE EXCEPTION 'Only a cancelled or expired reservation can be refunded'; END IF;
   IF nullif(tx.data->>'payment_evidence_file_id','') IS NULL THEN RAISE EXCEPTION 'A refund needs recorded payment evidence'; END IF;
   IF p_action='request_refund' THEN
     IF nullif(tx.data->>'refund_status','') IS NOT NULL THEN RAISE EXCEPTION 'A refund is already %', tx.data->>'refund_status'; END IF;
     BEGIN amount:=(p_payload->>'refund_amount')::numeric; EXCEPTION WHEN OTHERS THEN amount:=NULL; END;
     cap:=CASE WHEN coalesce(nullif(tx.data->>'reservation_amount','')::numeric,0)>0 THEN (tx.data->>'reservation_amount')::numeric ELSE (tx.data->>'agreed_price')::numeric END;
     IF amount IS NULL OR amount<=0 OR amount>cap THEN RAISE EXCEPTION 'The refund amount must be more than 0 and at most %', cap; END IF;
     d:=tx.data||jsonb_build_object('refund_status','requested','refund_amount',amount,'refund_requested_at',now(),'refund_requested_by',actor,
       'refund_note',left(coalesce(p_payload->>'notes',''),500));
   ELSE
     IF NOT can_confirm THEN RAISE EXCEPTION 'Refunds are approved and paid by someone with the reservations.confirm permission' USING ERRCODE='42501'; END IF;
     IF p_action='approve_refund' AND tx.data->>'refund_status' IS DISTINCT FROM 'requested' THEN RAISE EXCEPTION 'No refund is awaiting approval'; END IF;
     IF p_action='mark_refund_paid' AND tx.data->>'refund_status' IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'Only an approved refund can be marked as paid'; END IF;
     d:=tx.data||CASE WHEN p_action='approve_refund' THEN jsonb_build_object('refund_status','approved','refund_approved_at',now(),'refund_approved_by',actor)
                      ELSE jsonb_build_object('refund_status','paid','refund_paid_at',now(),'refund_paid_by',actor) END;
   END IF;
   new_tx_id:=tx.id; UPDATE public.records SET data=d,updated_at=now(),version=version+1 WHERE records.id=new_tx_id;
 ELSIF p_action='sell' THEN
   IF status<>'reserved' OR tx.id IS NULL OR tx.model_id<>rm OR tx.data->>'reservation_status'<>'confirmed' THEN RAISE EXCEPTION 'A confirmed reservation is required to record the sale'; END IF;
   new_tx_id:=tx.id; UPDATE public.records SET data=data||jsonb_build_object('reservation_status','sold','sold_at',now()),updated_at=now(),version=version+1 WHERE records.id=new_tx_id;
   UPDATE public.records SET data=data||'{"unit_status":"sold"}',updated_at=now(),version=version+1 WHERE records.id=p_unit;
 ELSIF p_action IN ('block','unblock') THEN
   IF (p_action='block' AND status NOT IN ('available','under_offer','requested_reservation')) OR (p_action='unblock' AND status<>'blocked') THEN RAISE EXCEPTION 'Invalid management hold transition'; END IF;
   IF NULLIF(btrim(p_payload->>'notes'),'') IS NULL THEN RAISE EXCEPTION 'A management reason is required'; END IF;
   UPDATE public.records SET data=data||jsonb_build_object('management_hold',p_action='block','unit_status','available'),updated_at=now(),version=version+1 WHERE records.id=p_unit;
 ELSE RAISE EXCEPTION 'Unknown inventory action';
 END IF;
 status:=alkhoyool_private.inventory_reconcile(p_unit);
 INSERT INTO public.alkhoyool_inventory_events(unit_id,transaction_id,action,before_status,after_status,actor_id,details)
 VALUES(p_unit,new_tx_id,p_action,before_status,status,actor,jsonb_strip_nulls(jsonb_build_object('notes',p_payload->>'notes','kind',p_payload->>'kind','file_id',p_payload->>'file_id',
   'payment_method',p_payload->>'payment_method','refund_amount',p_payload->>'refund_amount','channel',p_payload->>'channel')));
 IF kind IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.alkhoyool_inventory_documents WHERE transaction_id=new_tx_id AND alkhoyool_inventory_documents.kind=inventory_operation.kind) THEN
   SELECT data INTO d FROM public.records WHERE records.id=new_tx_id;
   snapshot:=d||jsonb_build_object('transaction_id',new_tx_id,'unit_number',u.data->>'unit_number','unit_type',u.data->>'unit_type','unit_area',u.data->'unit_area','total_price',u.data->'total_price','payment_plans',u.data->'payment_plans','project_name',(SELECT data->>'project_name' FROM public.records WHERE records.id=project),'client_name',(SELECT COALESCE(data->>'client_name',data->>'name',data->>'name_en') FROM public.records WHERE records.id=alkhoyool_private.inventory_id(d->'client_id')),'sales_rep',(SELECT COALESCE(name_ar,name_en) FROM public.users WHERE users.id=alkhoyool_private.inventory_id(d->'sales_rep')),'today',to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD'));
   snapshot:=snapshot||jsonb_build_object('client_phone',(SELECT COALESCE(data->>'client_phone',data->>'phone',data->>'mobile') FROM public.records WHERE records.id=alkhoyool_private.inventory_id(d->'client_id')),
     'sales_rep_ar',(SELECT name_ar FROM public.users WHERE users.id=alkhoyool_private.inventory_id(d->'sales_rep')),'sales_rep_en',(SELECT name_en FROM public.users WHERE users.id=alkhoyool_private.inventory_id(d->'sales_rep')),
     'unit_type_labels',(SELECT option FROM public.models model CROSS JOIN LATERAL jsonb_array_elements(model.schema->'sections') section CROSS JOIN LATERAL jsonb_array_elements(section->'fields') field CROSS JOIN LATERAL jsonb_array_elements(field->'options') option WHERE model.id=um AND field->>'name'='unit_type' AND option->>'value'=u.data->>'unit_type' LIMIT 1));
   IF NULLIF(COALESCE(p_payload->>'template_id',d->>'document_template_id'),'') IS NOT NULL THEN
     SELECT wd.content_json INTO STRICT template FROM public.document_templates dt JOIN public.wassel_documents wd ON wd.file_id=dt.file_id WHERE dt.id=COALESCE(NULLIF(p_payload->>'template_id',''),d->>'document_template_id')::uuid AND dt.is_active AND dt.model_id=CASE WHEN kind='offer' THEN om ELSE rm END;
   ELSE
     template:=p_payload->'template_json';
   END IF;
   IF template->>'type' IS DISTINCT FROM 'doc' OR jsonb_typeof(template->'content') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'A document template snapshot is required to issue'; END IF;
   INSERT INTO public.alkhoyool_inventory_documents(unit_id,transaction_id,kind,language,snapshot,template_json)
     VALUES(p_unit,new_tx_id,kind,CASE WHEN p_payload->>'language'='en' THEN 'en' ELSE 'ar' END,snapshot,template);
   -- Local follow-up record, no workflow execution or external send. A
   -- confirmed reservation's next step comes from the sales engine
   -- (catalog milestone reservation_confirmed: financing, cash or payment), so
   -- only offers keep this legacy follow-up.
   IF fm IS NOT NULL AND kind='offer' AND false THEN
     PERFORM alkhoyool_private.record_save(fm,gen_random_uuid(),jsonb_build_object('client_id',d->'client_id','followup_type',jsonb_build_array(CASE WHEN kind='offer' THEN 'offer_follow_up' ELSE 'reservation_payment_follow_up' END),'followup_status','open','scheduled_datetime',now()+interval '1 day','sales_rep',d->'sales_rep','inventory_transaction_id',new_tx_id),actor,NULL);
   END IF;
 END IF;
 PERFORM set_config('alkhoyool.inventory_action','off',true);
 RETURN jsonb_build_object('transaction_id',new_tx_id,'status',status);
END $function$;


-- inventory_own_draft: the agent may confirm their own client's reservation.

CREATE OR REPLACE FUNCTION alkhoyool_private.inventory_own_draft(p_action text, p_unit uuid, p_transaction uuid, p_payload jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $function$
DECLARE me uuid := alkhoyool_private.sales_actor(); tx public.records; client uuid;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('draft_reservation','mark_reservation_sent','attach_reservation_file','set_payment_method','confirm_reservation') OR me IS NULL THEN RETURN false; END IF;
  IF p_transaction IS NOT NULL THEN
    SELECT * INTO tx FROM public.records WHERE id = p_transaction AND model_id = (SELECT id FROM public.models WHERE name = 'reservations');
    IF tx.id IS NULL OR alkhoyool_private.inventory_id(tx.data->'sales_rep') IS DISTINCT FROM me THEN RETURN false; END IF;
    client := alkhoyool_private.inventory_id(tx.data->'client_id');
    IF p_action = 'draft_reservation' AND alkhoyool_private.inventory_id(p_payload->'client_id') IS DISTINCT FROM client THEN RETURN false; END IF;
  ELSE
    IF p_action <> 'draft_reservation' THEN RETURN false; END IF;
    client := alkhoyool_private.inventory_id(p_payload->'client_id');
  END IF;
  IF p_action = 'draft_reservation' AND nullif(p_payload->>'sales_rep','') IS DISTINCT FROM me::text THEN RETURN false; END IF;
  RETURN alkhoyool_private.inventory_own_client(client);
END $function$;


-- inventory_reconcile: a held reservation keeps the unit requested.

CREATE OR REPLACE FUNCTION alkhoyool_private.inventory_reconcile(p_unit uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private'
AS $function$
DECLARE d jsonb; s text; stage text; offers uuid; reservations uuid;
BEGIN
 SELECT data INTO d FROM public.records WHERE id=p_unit FOR UPDATE;
 SELECT id INTO offers FROM public.models WHERE name='offer_prices';
 SELECT id INTO reservations FROM public.models WHERE name='reservations';
 s:=CASE
  WHEN d->>'unit_status'='sold' THEN 'sold'
  WHEN d->>'management_hold'='true' OR d->>'unit_status'='blocked' THEN 'blocked'
  WHEN EXISTS(SELECT 1 FROM public.records WHERE model_id=reservations AND alkhoyool_private.inventory_id(data->'unit_id')=p_unit AND data->>'reservation_status'='confirmed' AND (data->>'expires_at')::timestamptz>now()) THEN 'reserved'
  WHEN d->>'unit_status'='reserved' AND NOT EXISTS(SELECT 1 FROM public.records WHERE model_id=reservations AND alkhoyool_private.inventory_id(data->'unit_id')=p_unit AND data ? 'reservation_status') THEN 'reserved'
  WHEN EXISTS(SELECT 1 FROM public.records WHERE model_id=reservations AND alkhoyool_private.inventory_id(data->'unit_id')=p_unit AND data->>'reservation_status'='draft' AND ((data->>'expires_at')::timestamptz>now() OR nullif(data->>'payment_evidence_file_id','') IS NOT NULL)) THEN 'requested_reservation'
  WHEN EXISTS(SELECT 1 FROM public.records WHERE model_id=offers AND alkhoyool_private.inventory_id(data->'unit_id')=p_unit AND data->>'offer_status' IN ('sent','accepted','signed') AND (data->>'valid_until')::timestamptz>now()) THEN 'under_offer'
  ELSE 'available' END;
 -- Cancellation/expiry changes current status while retaining the reached stage.
 stage:=CASE WHEN s='reserved' THEN 'حجز' WHEN s='requested_reservation' THEN 'طلب حجز' ELSE d->>'unit_stage' END;
 UPDATE public.records SET data=data||jsonb_strip_nulls(jsonb_build_object('unit_status',s,'unit_stage',stage)),updated_at=now(),version=version+1
 WHERE id=p_unit AND (data->>'unit_status' IS DISTINCT FROM s OR data->>'unit_stage' IS DISTINCT FROM stage);
 RETURN s;
END $function$;


-- sales_effects: a signature on the customer link counts as the signed form.

CREATE OR REPLACE FUNCTION alkhoyool_private.sales_effects()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $function$
DECLARE n text; cid uuid; typ text; result text; recipe jsonb; na jsonb; next_type text; next_due timestamptz; task uuid; appt uuid;
 stage text; status text; event text; extra jsonb; c jsonb; cat jsonb; routing jsonb; ws uuid; ov jsonb; explicit boolean;
 milestone text; ms jsonb; cr jsonb; idx bigint; anchor timestamptz; skip_creates boolean := false; owner uuid; key text; due timestamptz; latest timestamptz;
 run uuid; rem jsonb; src uuid; cancel_reminders boolean := false; phone text; fstatus text; reused jsonb;
BEGIN
 SELECT name INTO n FROM models WHERE id=NEW.model_id;
 IF n NOT IN ('clients','followups','appointments','visits','offer_prices','reservations','financing','ownership_transfer','phone_calls','chats') THEN RETURN NULL; END IF;
 SELECT p.catalog INTO cat FROM alk_sales_policy p WHERE p.id;
 ws:=alkhoyool_private.workspace_of_kind('sales');
 cid:=CASE WHEN n='clients' THEN NEW.id ELSE nullif(alkhoyool_private.sales_id(CASE WHEN n IN ('phone_calls','chats') THEN NEW.data->'client_link' ELSE NEW.data->'client_id' END),'')::uuid END;
 IF n='followups' AND TG_OP='INSERT' THEN
 routing:=alkhoyool_private.sales_allocate(NEW.id,cid,coalesce(nullif(NEW.data->>'scheduled_datetime','')::timestamptz,now()));
 -- Allocation metadata is stamped through an internal update. Its mutation is
 -- allowed only while nested in this trigger, never by a client request.
 UPDATE records SET data=data||routing WHERE id=NEW.id;
 END IF;
 IF cid IS NULL THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-client:'||cid::text,0));
 SELECT data INTO c FROM records WHERE id=cid;
 extra:='{}';
 IF n='clients' THEN
 IF TG_OP='INSERT' AND coalesce(NEW.data->>'initial_action','call')<>'none' THEN
 IF NEW.data->>'initial_action'='inbound_answered' THEN RETURN NULL; END IF;
 task:=alkhoyool_private.sales_task(cid,CASE WHEN NEW.data->>'initial_action'='whatsapp' THEN 'whatsapp_follow_up' ELSE 'appointment_booking_call' END,
 coalesce(nullif(NEW.data->>'initial_action_at','')::timestamptz,now()),'initial:'||cid::text,
 CASE WHEN NEW.data->>'initial_action'='whatsapp' THEN '{"whatsapp_state":"replied"}'::jsonb ELSE '{}'::jsonb END
 ||CASE WHEN nullif(NEW.data->>'initial_action_at','') IS NOT NULL THEN '{"due_explicit":true}'::jsonb ELSE '{}'::jsonb END);
 END IF;
 RETURN NULL;
 ELSIF n='followups' THEN
 IF NEW.data->>'followup_status'<>'completed' OR (TG_OP='UPDATE' AND OLD.data->>'followup_status'='completed') THEN RETURN NULL; END IF;
 event:='complete:'||NEW.id::text;
 INSERT INTO alk_sales_events(event_key,client_id) VALUES(event,cid) ON CONFLICT DO NOTHING; IF NOT FOUND THEN RETURN NULL; END IF;
 typ:=alkhoyool_private.sales_id(NEW.data->'followup_type'); result:=NEW.data->>'call_result';
 recipe:=alkhoyool_private.sales_outcome(cat,typ,result,true);
 na:=alkhoyool_private.sales_next_action(NEW.data,cid,now());
 stage:=na->>'stage'; status:=na->>'status';
 run:=alkhoyool_private.lz_uuid(NEW.data->>'sequence_run_id');
 ov:=NEW.data->'override_next_action';
 -- The appointment this outcome confirms, moves or cancels (catalog appointment_status).
 IF nullif(recipe->>'appointment_status','') IS NOT NULL THEN
 appt:=nullif(alkhoyool_private.sales_id(NEW.data->'appointment_id'),'')::uuid;
 IF appt IS NOT NULL THEN
 UPDATE records SET data=data||jsonb_build_object('sales_outcome_followup_id',NEW.id,'appointment_status',recipe->>'appointment_status')||
 CASE WHEN recipe->>'appointment_status'='rescheduled' THEN jsonb_build_object('appointment_date',NEW.data->>'new_appointment_datetime') ELSE '{}'::jsonb END WHERE id=appt;
 ELSIF recipe->>'appointment_status'='rescheduled' THEN
 INSERT INTO records(model_id,data) SELECT id,jsonb_build_object('client_id',cid,'appointment_date',NEW.data->>'new_appointment_datetime','appointment_status','rescheduled','source_followup_id',NEW.id) FROM models WHERE name='appointments';
 END IF;
 END IF;
 -- Later contact outcomes never erase a reached milestone. A deliberate
 -- terminal outcome (lost/won) still applies, as does a human reopening a lead.
 IF alkhoyool_private.sales_stage_order(stage)>=0
 AND alkhoyool_private.sales_stage_order(c->>'client_stage')>alkhoyool_private.sales_stage_order(stage) THEN stage:=NULL; END IF;
 IF stage IS NOT NULL OR status IS NOT NULL THEN UPDATE records SET data=data||jsonb_strip_nulls(jsonb_build_object('client_stage',stage,'client_status',status))
 ||CASE WHEN stage IS NOT NULL AND alkhoyool_private.sales_stage_order(stage)>=0 THEN jsonb_build_object('sales_milestones',coalesce(data->'sales_milestones','{}'::jsonb)||
 CASE WHEN coalesce(data->'sales_milestones','{}'::jsonb) ? stage THEN '{}'::jsonb ELSE jsonb_build_object(stage,now()) END) ELSE '{}'::jsonb END WHERE id=cid; END IF;
 IF (recipe->>'is_terminal')::boolean IS TRUE THEN
   PERFORM alkhoyool_private.sales_supersede(cid,NULL,'terminal_outcome',NEW.id);
   PERFORM alkhoyool_private.sales_sequence_cancel_all(cid,'terminal_outcome:'||coalesce(result,'?'),NEW.id);
   PERFORM alkhoyool_private.sales_outbox_cancel(cid,NULL,'terminal_outcome:'||coalesce(result,'?'));
 END IF;
 IF jsonb_typeof(recipe->'supersedes')='array' THEN PERFORM alkhoyool_private.sales_supersede(cid,recipe->'supersedes','outcome:'||result,NEW.id); END IF;
 IF nullif(NEW.data->>'completed_by_call_id','') IS NOT NULL THEN UPDATE records SET data=data||jsonb_build_object('linked_followup_id',NEW.id) WHERE id=(NEW.data->>'completed_by_call_id')::uuid; END IF;
 -- A sequence step answered with any other outcome (or a changed next action)
 -- ends its sequence; the outcome's own next action applies.
 IF run IS NOT NULL AND (jsonb_typeof(ov)='object' OR coalesce(na->>'kind','none') NOT IN ('sequence_step','sequence_end')) THEN
   PERFORM alkhoyool_private.sales_sequence_cancel(run,'outcome:'||coalesce(result,'?'),NEW.id);
 END IF;
 IF jsonb_typeof(ov)='object' THEN
 -- The employee changed the next action (type and time) with a reason.
 next_type:=ov->>'type'; next_due:=(ov->>'due_at')::timestamptz; explicit:=true;
 extra:=CASE WHEN next_type=na->>'type' THEN coalesce(na->'extra','{}'::jsonb) ELSE jsonb_build_object('followup_number',1) END;
 INSERT INTO alk_next_action_events(client_id,task_id,kind,rule,detail) VALUES(cid,NEW.id,'override',coalesce(NEW.data->>'override_reason','?'),
 jsonb_build_object('default',NEW.data->'default_next_action','chosen',ov,'note',NEW.data->>'override_note','by',NEW.data->>'override_by'));
 ELSIF na->>'kind'='sequence' THEN
 PERFORM alkhoyool_private.sales_sequence_start(cid,na->>'sequence',now(),na->>'rule',NEW.id);
 ELSIF na->>'kind' IN ('sequence_step','sequence_end') THEN
 PERFORM alkhoyool_private.sales_sequence_advance(run,now(),'outcome:'||coalesce(result,'?'));
 ELSE
 next_type:=na->>'type'; next_due:=(na->>'due_at')::timestamptz; explicit:=coalesce((na->>'explicit')::boolean,false); extra:=coalesce(na->'extra','{}'::jsonb);
 IF na->>'assignee' IS DISTINCT FROM 'owner' AND nullif(na->>'assignee_user_id','') IS NOT NULL THEN
 PERFORM set_config('alk.sales_assign_to',na->>'assignee_user_id',true);
 PERFORM set_config('alk.sales_assign_rule','catalog_assignee:'||(na->>'assignee'),true);
 END IF;
 END IF;
 IF next_type IS NOT NULL THEN
 task:=alkhoyool_private.sales_task(cid,next_type,next_due,event,extra||jsonb_build_object('previous_followup_id',NEW.id,'due_explicit',explicit,
 'next_action_rule',CASE WHEN jsonb_typeof(ov)='object' THEN 'override:'||coalesce(NEW.data->>'override_reason','?') ELSE na->>'rule' END));
 -- Phase 3 gap: the chosen type already had an open task (sales_task reuses
 -- it). The employee's chosen time applies to that task.
 SELECT data INTO reused FROM records WHERE id=task;
 IF jsonb_typeof(ov)='object' AND reused->>'sales_event_key' IS DISTINCT FROM event THEN
   UPDATE records SET data=data||jsonb_build_object('scheduled_datetime',next_due,'due_explicit',true,'previous_followup_id',NEW.id,
     'next_action_rule','override:'||coalesce(NEW.data->>'override_reason','?'),'override_applied_from',NEW.id,'original_due_at',reused->'scheduled_datetime') WHERE id=task;
   INSERT INTO alk_next_action_events(client_id,task_id,kind,rule,detail) VALUES(cid,task,'override','reused_open_task',
     jsonb_build_object('from_task',NEW.id,'previous_due_at',reused->'scheduled_datetime','chosen_due_at',next_due));
 END IF;
 END IF;
 PERFORM set_config('alk.sales_assign_to','',true);
 PERFORM set_config('alk.sales_assign_rule','',true);
 RETURN NULL;
 END IF;
 -- Record activity cannot silently reopen a closed deal. A new human outcome
 -- is required, consistent with returning-customer intake.
 IF alkhoyool_private.sales_closed_stage(cat,c->>'client_stage') THEN RETURN NULL; END IF;
 anchor:=now();
 IF n='appointments' THEN
 appt:=NEW.id;
 -- A move is a different moment, not a different text: the same time written
 -- with its offset is not a move (20261018170000).
 IF TG_OP='INSERT' OR alkhoyool_private.appointment_at(NEW.data->>'appointment_date',alkhoyool_private.ws_tz(ws))
   IS DISTINCT FROM alkhoyool_private.appointment_at(OLD.data->>'appointment_date',alkhoyool_private.ws_tz(ws)) THEN
 stage:='موعد زيارة'; status:=CASE WHEN NEW.data->>'appointment_status'='rescheduled' THEN 'تمت إعادة الجدولة' ELSE 'تم حجز موعد' END;
 milestone:='appointment_booked'; anchor:=alkhoyool_private.appointment_at(NEW.data->>'appointment_date',alkhoyool_private.ws_tz(ws));
 -- Booked from a task (the booking form passes it as source_followup_id): the
 -- booking is that task's result «تم حجز موعد» (2026-10-13), before the
 -- milestone below cancels the client's other open booking work.
 IF TG_OP='INSERT' THEN
   src:=alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(NEW.data->'source_followup_id'));
   IF src IS NOT NULL THEN PERFORM alkhoyool_private.sales_complete_from_appointment(src,cid,NEW.id); END IF;
 END IF;
 cancel_reminders:=TG_OP='UPDATE';
 ELSIF NEW.data->>'appointment_status'='confirmed' AND (OLD.data->>'appointment_status') IS DISTINCT FROM 'confirmed' THEN
 status:='تم تأكيد الحضور';
 ELSIF NEW.data->>'appointment_status'='no_show' AND (OLD.data->>'appointment_status') IS DISTINCT FROM 'no_show' THEN
 status:='لم يحضر الموعد'; milestone:='appointment_no_show'; cancel_reminders:=true;
 ELSIF NEW.data->>'appointment_status'='cancelled' AND (OLD.data->>'appointment_status') IS DISTINCT FROM 'cancelled' THEN
 status:='تم إلغاء الموعد'; milestone:='appointment_cancelled'; cancel_reminders:=true;
 -- An outcome that cancelled the appointment creates its own next task.
 skip_creates:=NEW.data->>'sales_outcome_followup_id' IS NOT NULL;
 ELSIF NEW.data->>'appointment_status'='completed' AND (OLD.data->>'appointment_status') IS DISTINCT FROM 'completed' THEN
 cancel_reminders:=true;
 END IF;
 IF cancel_reminders THEN PERFORM alkhoyool_private.sales_appointment_reminders_cancel(NEW.id,cid,coalesce(milestone,'appointment_completed')||CASE WHEN milestone='appointment_booked' THEN ':moved' ELSE '' END); END IF;
 ELSIF n='visits' AND TG_OP='INSERT' THEN
 stage:='زيارة'; status:='زار المشروع'; milestone:='visit_recorded';
 ELSIF n='offer_prices' AND NEW.data->>'offer_status' IN ('sent','accepted','signed') AND (TG_OP='INSERT' OR coalesce(OLD.data->>'offer_status','') NOT IN ('sent','accepted','signed')) THEN
 status:=CASE WHEN NEW.data->>'offer_status'='accepted' THEN 'تم قبول العرض' WHEN NEW.data->>'offer_status'='signed' THEN 'تم توقيع عرض السعر' ELSE 'تم إرسال عرض السعر' END;
 milestone:='offer_issued';
 ELSIF n='reservations' AND NEW.data->>'reservation_status'='draft' AND (TG_OP='INSERT' OR OLD.data->>'reservation_status' IS DISTINCT FROM 'draft') THEN
 stage:='طلب حجز'; status:='تم إنشاء طلب حجز'; milestone:='reservation_created';
 -- Requested from a follow-up (the reservation tool opened on the task):
 -- the draft reservation is the request and completes that task.
 src:=alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(NEW.data->'source_followup_id'));
 IF src IS NOT NULL THEN PERFORM alkhoyool_private.sales_complete_from_reservation(src,cid,NEW.id); END IF;
 ELSIF n='reservations' AND NEW.data->>'reservation_status'='confirmed' AND (TG_OP='INSERT' OR OLD.data->>'reservation_status' IS DISTINCT FROM 'confirmed') THEN
 stage:='حجز'; status:='تم تأكيد الحجز';
 milestone:=CASE WHEN cat->'milestones' ? 'reservation_confirmed' THEN 'reservation_confirmed' ELSE 'reservation_created' END;
 ELSIF n='reservations' AND TG_OP='UPDATE' AND NEW.data->>'reservation_status'='draft' AND nullif(NEW.data->>'sent_at','') IS NOT NULL AND nullif(OLD.data->>'sent_at','') IS NULL THEN
 status:='تم إرسال نموذج الحجز'; milestone:='reservation_sent';
 ELSIF n='reservations' AND TG_OP='UPDATE' AND NEW.data->>'reservation_status'='draft'
   AND ((nullif(NEW.data->>'payment_evidence_file_id','') IS NOT NULL AND nullif(OLD.data->>'payment_evidence_file_id','') IS NULL)
     OR (nullif(NEW.data->>'signed_document_file_id','') IS NOT NULL AND nullif(OLD.data->>'signed_document_file_id','') IS NULL)
     OR (nullif(NEW.data->>'client_signed_at','') IS NOT NULL AND nullif(OLD.data->>'client_signed_at','') IS NULL)) THEN
 status:=CASE WHEN nullif(NEW.data->>'payment_evidence_file_id','') IS NOT NULL AND nullif(OLD.data->>'payment_evidence_file_id','') IS NULL THEN 'تم استلام دفعة الحجز' ELSE 'تم توقيع نموذج الحجز' END;
 ELSIF n='reservations' AND NEW.data->>'reservation_status' IN ('cancelled','expired') AND (TG_OP='INSERT' OR OLD.data->>'reservation_status' IS DISTINCT FROM NEW.data->>'reservation_status') THEN
 status:=CASE
 WHEN EXISTS(SELECT 1 FROM records other WHERE other.model_id=NEW.model_id AND other.id<>NEW.id AND alkhoyool_private.sales_id(other.data->'client_id')=cid::text AND other.data->>'reservation_status'='confirmed' AND (other.data->>'expires_at')::timestamptz>now()) THEN 'تم تأكيد الحجز'
 WHEN EXISTS(SELECT 1 FROM records other WHERE other.model_id=NEW.model_id AND other.id<>NEW.id AND alkhoyool_private.sales_id(other.data->'client_id')=cid::text AND other.data->>'reservation_status'='draft' AND (other.data->>'expires_at')::timestamptz>now()) THEN 'تم إنشاء طلب حجز'
 WHEN NEW.data->>'reservation_status'='cancelled' THEN 'حجز ملغي' ELSE 'حجز منتهي' END;
 IF status IN ('حجز ملغي','حجز منتهي') THEN milestone:='reservation_closed'; END IF;
 ELSIF n='financing' AND (TG_OP='INSERT' OR NEW.data->>'financing_status' IS DISTINCT FROM OLD.data->>'financing_status') THEN
 fstatus:=NEW.data->>'financing_status';
 IF fstatus='completed' THEN stage:='الإفراغ'; milestone:='financing_completed';
 ELSE stage:='تمويل';
 status:=coalesce(nullif(cat->'financing'->'statuses'->fstatus->>'client_status',''),
   CASE WHEN fstatus='bank_submitted' THEN 'البنك' WHEN fstatus='valuation' THEN 'التقييم' ELSE 'تم بدء التمويل' END);
 milestone:='financing_started'; END IF;
 ELSIF n='ownership_transfer' AND (TG_OP='INSERT' OR NEW.data->>'transfer_status' IS DISTINCT FROM OLD.data->>'transfer_status') THEN
 IF NEW.data->>'transfer_status'='completed' THEN
 stage:='مغلق ناجح'; status:='تم الإفراغ'; milestone:='transfer_completed';
 ELSE stage:='الإفراغ';
 IF NEW.data->>'transfer_status'='form_issued' THEN status:='تم إصدار نموذج الإفراغ'; END IF;
 milestone:='transfer_started'; END IF;
 END IF;
 ms:=CASE WHEN milestone IS NOT NULL AND jsonb_typeof(cat->'milestones'->milestone)='object' THEN cat->'milestones'->milestone END;
 IF ms IS NOT NULL THEN
 IF ms->'supersedes'='"all"'::jsonb THEN PERFORM alkhoyool_private.sales_supersede(cid,NULL,milestone,NULL);
 ELSIF jsonb_typeof(ms->'supersedes')='array' THEN PERFORM alkhoyool_private.sales_supersede(cid,ms->'supersedes',milestone,NULL); END IF;
 IF coalesce((ms->>'ends_sequences')::boolean,false) THEN PERFORM alkhoyool_private.sales_sequence_cancel_all(cid,milestone,NULL); END IF;
 IF ms->'supersedes'='"all"'::jsonb THEN PERFORM alkhoyool_private.sales_outbox_cancel(cid,NULL,milestone); END IF;
 END IF;
 IF n='visits' AND TG_OP='INSERT' THEN
 -- The visit completes the client's nearest open appointment (same project first).
 UPDATE records SET data=data||jsonb_build_object('appointment_status','completed','completed_by_visit_id',NEW.id)
 WHERE id=coalesce(nullif(NEW.data->>'appointment_id','')::uuid,(SELECT a.id FROM records a JOIN models m ON m.id=a.model_id WHERE m.name='appointments' AND alkhoyool_private.sales_id(a.data->'client_id')=cid::text
 AND coalesce(a.data->>'appointment_status','scheduled') IN ('scheduled','confirmed','rescheduled') AND abs(extract(epoch FROM (alkhoyool_private.appointment_at(a.data->>'appointment_date',alkhoyool_private.ws_tz(ws))-coalesce(nullif(NEW.data->>'scheduled_datetime','')::timestamptz,now()))))<259200
 ORDER BY (nullif(alkhoyool_private.sales_id(NEW.data->'project_id'),'') IS NOT NULL AND alkhoyool_private.sales_id(a.data->'project_id')=alkhoyool_private.sales_id(NEW.data->'project_id')) DESC,
   abs(extract(epoch FROM (alkhoyool_private.appointment_at(a.data->>'appointment_date',alkhoyool_private.ws_tz(ws))-now()))) LIMIT 1));
 END IF;
 IF alkhoyool_private.sales_stage_order(c->>'client_stage')>alkhoyool_private.sales_stage_order(stage) THEN stage:=NULL; END IF;
 IF stage IS NOT NULL OR status IS NOT NULL THEN UPDATE records SET data=data||jsonb_strip_nulls(jsonb_build_object('client_stage',stage,'client_status',status))
 ||CASE WHEN stage IS NOT NULL THEN jsonb_build_object('sales_milestones',coalesce(data->'sales_milestones','{}'::jsonb)||
 CASE WHEN coalesce(data->'sales_milestones','{}'::jsonb) ? stage THEN '{}'::jsonb ELSE jsonb_build_object(stage,now()) END) ELSE '{}'::jsonb END WHERE id=cid; END IF;
 owner:=alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(c->'client_owner'));
 IF ms IS NOT NULL AND NOT skip_creates AND jsonb_typeof(ms->'creates')='array' THEN
 FOR cr,idx IN SELECT x.value,x.ordinality FROM jsonb_array_elements(ms->'creates') WITH ORDINALITY x LOOP
 CONTINUE WHEN (cr->>'only_on_insert')::boolean IS TRUE AND TG_OP<>'INSERT';
 CONTINUE WHEN cr ? 'only_before_stage_order' AND alkhoyool_private.sales_stage_order(c->>'client_stage')>=(cr->>'only_before_stage_order')::int;
 CONTINUE WHEN (cr->>'only_if_future')::boolean IS TRUE AND NOT (anchor>now());
 CONTINUE WHEN jsonb_typeof(cr->'when')='object' AND NOT alkhoyool_private.sales_when(cr->'when',NEW.data);
 IF cr ? 'delay_ref' THEN
   cr:=(cr-'delay_ref'-'delay_days')||jsonb_build_object('delay',jsonb_build_object('value',alkhoyool_private.sales_delay_ref(cat,cr->>'delay_ref',cid,NEW.data),'unit','days'));
 END IF;
 latest:=CASE WHEN (cr->>'only_if_future')::boolean IS TRUE THEN anchor END;
 due:=alkhoyool_private.sales_due(ws,cr,anchor,owner,latest);
 IF (cr->>'not_before_now')::boolean IS TRUE THEN due:=greatest(now(),due); END IF;
 key:=CASE WHEN milestone='appointment_booked' THEN 'appointment:'||NEW.id::text||':'||anchor::text||':'||coalesce(cr->>'key',idx::text)
   ELSE n||':'||NEW.id::text||':'||milestone||':'||coalesce(NEW.data->>'appointment_status',NEW.data->>'financing_status',NEW.data->>'reservation_status','created')||':'||coalesce(cr->>'key',idx::text) END;
 extra:=CASE WHEN jsonb_typeof(cr->'set')='object' THEN cr->'set' ELSE '{}'::jsonb END
   ||CASE WHEN nullif(cr->>'link','') IS NOT NULL THEN jsonb_build_object(cr->>'link',NEW.id) ELSE '{}'::jsonb END
   ||CASE WHEN nullif(cr->>'priority','') IS NOT NULL THEN jsonb_build_object('priority',cr->>'priority') ELSE '{}'::jsonb END
   ||CASE WHEN n='reservations' THEN jsonb_build_object('reservation_id',NEW.id) WHEN n='financing' THEN jsonb_build_object('financing_id',NEW.id,'financing_status',fstatus) ELSE '{}'::jsonb END
   ||jsonb_build_object('next_action_rule','milestone:'||milestone||':'||coalesce(cr->>'key',idx::text),'due_explicit',latest IS NOT NULL);
 task:=alkhoyool_private.sales_task(cid,cr->>'type',due,key,extra);
 END LOOP;
 END IF;
 -- Appointment reminders (catalog appointment.reminders): a task for the
 -- owner, or a held message in "auto" mode; only before the appointment.
 IF milestone='appointment_booked' AND NOT skip_creates AND jsonb_typeof(cat->'appointment'->'reminders')='array' AND anchor>now() THEN
 FOR rem IN SELECT value FROM jsonb_array_elements(cat->'appointment'->'reminders') LOOP
 CONTINUE WHEN NOT coalesce((rem->>'enabled')::boolean,false) OR nullif(rem->>'type','') IS NULL;
 -- Booked for the same day: no confirmation call (owner, 2026-10-13).
 CONTINUE WHEN coalesce(rem->>'channel','call')='call'
   AND (anchor AT TIME ZONE alkhoyool_private.ws_tz(ws))::date=(now() AT TIME ZONE alkhoyool_private.ws_tz(ws))::date;
 IF coalesce(rem->>'channel','call')='whatsapp' THEN
   -- A message: the configured time in the workspace timezone (when the
   -- customer receives it), not moved into anyone's shift.
   due:=(((anchor AT TIME ZONE alkhoyool_private.ws_tz(ws))::date
     +coalesce(nullif(rem->'delay'->>'value','')::int,nullif(rem->>'delay_days','')::int,0)
     +coalesce(nullif(rem->>'at_time','')::time,(alkhoyool_private.sales_config()->>'default_contact_time')::time)) AT TIME ZONE alkhoyool_private.ws_tz(ws));
 ELSE
   -- A call: inside the owner's covered time, before the appointment.
   due:=alkhoyool_private.sales_due(ws,rem,anchor,owner,anchor);
 END IF;
 due:=greatest(now(),due);
 CONTINUE WHEN due>=anchor;
 IF coalesce(rem->>'mode','task')='auto' THEN
   phone:=public.ksa_phone_canon(c->>'phone_number');
   IF phone IS NOT NULL THEN
     INSERT INTO alk_customer_outbox(workspace_id,kind,channel,company_number,customer_phone,template,payload,dedupe_key,client_id,source_id,scheduled_for)
     VALUES (ws,'appointment_reminder','whatsapp',alkhoyool_private.sales_outbox_line(cid),phone,coalesce(rem->>'template_key','appointment_reminder'),
       jsonb_build_object('appointment_id',NEW.id,'appointment_date',anchor,'reminder',rem->>'key','message_ar',rem->'message_ar','message_en',rem->'message_en','owner',owner),
       'appointment:'||NEW.id::text||':'||anchor::text||':reminder:'||(rem->>'key'),cid,NEW.id::text,due)
     ON CONFLICT (dedupe_key) DO NOTHING;
   END IF;
 ELSE
   task:=alkhoyool_private.sales_task(cid,rem->>'type',due,'appointment:'||NEW.id::text||':'||anchor::text||':reminder:'||(rem->>'key'),
     jsonb_build_object('appointment_id',NEW.id,'appointment_reminder_key',rem->>'key','due_explicit',true,
       'next_action_rule','catalog:appointment.reminders.'||(rem->>'key'))
     ||jsonb_strip_nulls(jsonb_build_object('suggested_template',rem->>'template_key','suggested_message_ar',rem->>'message_ar','suggested_message_en',rem->>'message_en')));
 END IF;
 END LOOP;
 END IF;
 RETURN NULL;
END $function$;

COMMIT;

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

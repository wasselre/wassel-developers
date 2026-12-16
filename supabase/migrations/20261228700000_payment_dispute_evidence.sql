-- Dispute evidence kept with every card payment (docs/payments-disputes.md): Settings → Online payments → Card payments.
--
-- When a cardholder disputes a card payment (a chargeback), the payment provider asks the merchant for evidence and
-- gives a few business days to answer; a dispute left unanswered is lost and the money is taken back. The provider asks
-- for: the masked card number, the transaction's approval code, its date, the amount, a description of what was paid
-- for, the requester's name and address, the merchant's invoice, the payment-confirmation email and proof of delivery.
-- So every card payment keeps these, ready to export in one go.
--
-- What this adds, for this company only (each company has its own database and storage):
-- * Two Technical permissions: payments.disputes.view (see the card payments and how complete their evidence is, with
--   the payer's details masked) and payments.disputes.edit (add proof of delivery or a note, and download a payment's
--   dispute pack, which carries the payer's details whole because the provider needs them). Seeded only to the Technical
--   roles that already hold billing.pay (the company's owners and administrators who pay by card). System owners pass
--   every check. Nobody else gets them; the owner grants them per role afterwards.
-- * app_payment_evidence: one row per card payment, keyed by the kind of payment and its own id:
--     wallet_topup  public.app_wallet_payments (Plan and usage: wallet top-ups)
--     ai_payment    public.app_ai_payments (AI credit and AI invoices)
--     payment_link  a payment made on a company's payment link (pay.wassel.re, not built yet): its own table will hold
--                   the payment; its evidence lands here with no new table.
--   Written by the server right after it confirmed the payment with the provider (app_payment_evidence_capture, service
--   role only), from the provider's own payment object, never from the browser. Missing fields stay empty and are named
--   as missing; a capture never fails or undoes the payment (the server records a system alert instead).
--   Every capture fills only empty fields. A row a failed capture left empty is filled from this database whenever it is
--   used (payment_evidence_row), and "Capture again" (app_payment_evidence_reread) gives the server the provider invoice
--   to read back. A wallet top-up now keeps its provider invoice id (app_wallet_payments.provider_invoice_ref, a new
--   nullable column filled by a trigger when paying replaces provider_ref with the payment id).
-- * app_payment_evidence_proofs: proof of delivery and notes added by hand (a file in the private bucket
--   payment-evidence, or a short note), with who added it and when.
-- * Personal data (the cardholder's and payer's name, the payer's address, email and phone, and the confirmation email's
--   recipient and text) is never granted to signed-in people: the list (app_payment_disputes_read) masks it, and only
--   app_payment_evidence_pack, service role only and for a holder of payments.disputes.edit, returns it whole, for the
--   server to put in the dispute pack it hands to that person.
-- * No card number is ever stored whole: the column takes only the first six and last four digits (the provider's own
--   masked form).
--
-- Writes happen only through SECURITY DEFINER functions with a fixed search_path. Backward compatible and replayable:
-- new keys, tables, a bucket and functions only; no company data. Nothing is sent anywhere by this change.

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('payments.disputes.view', 'technical', false, false, 'See card payments and the evidence kept for disputes',
  'عرض المدفوعات بالبطاقة والإثباتات المحفوظة للاعتراضات', 108),
 ('payments.disputes.edit', 'technical', false, false, 'Add proof of delivery and download a payment''s dispute pack, with the payer''s details',
  'إضافة إثبات التسليم وتنزيل ملف الاعتراض لدفعة مع بيانات الدافع', 109)
ON CONFLICT (key) DO NOTHING;

-- Only the roles that already pay by card (billing.pay: the company's owners and administrators).
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, k.key, 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'technical'
  CROSS JOIN (VALUES ('payments.disputes.view'), ('payments.disputes.edit')) AS k(key)
 WHERE rp.permission_key = 'billing.pay'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- the evidence
CREATE TABLE IF NOT EXISTS public.app_payment_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_kind text NOT NULL CHECK (payment_kind IN ('wallet_topup', 'ai_payment', 'payment_link')),
  payment_id uuid NOT NULL,
  provider_payment_id text CHECK (provider_payment_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  provider_invoice_id text CHECK (provider_invoice_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  source_type text CHECK (source_type IN ('creditcard', 'applepay', 'samsungpay', 'stcpay')),
  card_brand text CHECK (card_brand IN ('mada', 'visa', 'master', 'amex', 'unionpay')),
  -- Never a whole card number: at most the first six and the last four digits, the middle as stars.
  card_masked text CHECK (card_masked ~ '^([0-9]{6})?[*]{4,9}[0-9]{4}$'),
  authorization_code text CHECK (authorization_code ~ '^[0-9A-Za-z]{1,12}$'),
  reference_number text CHECK (reference_number ~ '^[0-9A-Za-z]{1,32}$'),
  paid_at timestamptz,
  amount_halalas bigint CHECK (amount_halalas > 0),
  currency text CHECK (currency ~ '^[A-Z]{3}$'),
  description text CHECK (char_length(description) BETWEEN 1 AND 500),
  -- Personal data: never granted to signed-in people; masked in the list, whole only in the dispute pack.
  cardholder_name text CHECK (char_length(cardholder_name) BETWEEN 1 AND 200),
  payer_name text CHECK (char_length(payer_name) BETWEEN 1 AND 200),
  payer_address text CHECK (char_length(payer_address) BETWEEN 1 AND 500),
  payer_email text CHECK (char_length(payer_email) BETWEEN 3 AND 320),
  payer_phone text CHECK (char_length(payer_phone) BETWEEN 3 AND 40),
  -- The merchant invoice or receipt the payment has in this database, when there is one.
  invoice_kind text CHECK (invoice_kind IN ('wallet_tax_invoice', 'ai_invoice', 'payment_link_invoice')),
  invoice_ref text CHECK (char_length(invoice_ref) BETWEEN 1 AND 100),
  -- The payment-confirmation email: when and to whom it was sent, and a copy of its subject and text.
  email_sent_at timestamptz,
  email_to text CHECK (char_length(email_to) BETWEEN 3 AND 320),
  email_subject text CHECK (char_length(email_subject) BETWEEN 1 AND 300),
  email_body text CHECK (char_length(email_body) BETWEEN 1 AND 20000),
  -- Proof of delivery recorded by the payment flow itself: what was delivered and when.
  delivery_kind text CHECK (delivery_kind IN ('wallet_credited', 'ai_credit_added', 'ai_invoice_paid', 'service_delivered')),
  delivered_at timestamptz,
  captured_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_payment_evidence_one UNIQUE (payment_kind, payment_id),
  CONSTRAINT app_payment_evidence_delivery CHECK ((delivery_kind IS NULL) = (delivered_at IS NULL)),
  CONSTRAINT app_payment_evidence_email CHECK (email_sent_at IS NOT NULL OR (email_to IS NULL AND email_subject IS NULL AND email_body IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS app_payment_evidence_provider_payment ON public.app_payment_evidence(provider_payment_id)
  WHERE provider_payment_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.app_payment_evidence_proofs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  evidence_id uuid NOT NULL REFERENCES public.app_payment_evidence(id) ON DELETE CASCADE,
  note text CHECK (char_length(btrim(note)) BETWEEN 1 AND 1000),
  file_path text,
  file_name text CHECK (char_length(file_name) BETWEEN 1 AND 200),
  file_mime text CHECK (file_mime IN ('application/pdf', 'image/png', 'image/jpeg', 'image/webp')),
  file_size integer CHECK (file_size BETWEEN 1 AND 3145728),
  added_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_payment_evidence_proofs_something CHECK (note IS NOT NULL OR file_path IS NOT NULL),
  -- A file is always its payment's own: <evidence id>/<proof id>.<ext>, in the private bucket.
  CONSTRAINT app_payment_evidence_proofs_own_path CHECK (file_path IS NULL
    OR (file_path ~ '^[0-9a-f-]{36}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|png|jpg|webp)$'
        AND split_part(file_path, '/', 1) = evidence_id::text AND split_part(split_part(file_path, '/', 2), '.', 1) = id::text)),
  CONSTRAINT app_payment_evidence_proofs_file_parts CHECK ((file_path IS NULL) = (file_name IS NULL)
    AND (file_path IS NULL) = (file_mime IS NULL) AND (file_path IS NULL) = (file_size IS NULL))
);
CREATE INDEX IF NOT EXISTS app_payment_evidence_proofs_evidence ON public.app_payment_evidence_proofs(evidence_id, added_at);

ALTER TABLE public.app_payment_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_payment_evidence_proofs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_payment_evidence, public.app_payment_evidence_proofs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_payment_evidence, public.app_payment_evidence_proofs TO service_role;
-- Signed-in holders of the view key may read the columns that hold no personal data, no provider id and no storage path
-- (the description names the payer, so it is not among them).
-- Writes are not granted at all.
GRANT SELECT (id, payment_kind, payment_id, source_type, card_brand, authorization_code, reference_number, paid_at,
  amount_halalas, currency, invoice_kind, invoice_ref, email_sent_at, delivery_kind, delivered_at, captured_at, updated_at)
  ON public.app_payment_evidence TO authenticated;
GRANT SELECT (id, evidence_id, file_name, file_mime, file_size, added_at) ON public.app_payment_evidence_proofs TO authenticated;
DROP POLICY IF EXISTS app_payment_evidence_view ON public.app_payment_evidence;
CREATE POLICY app_payment_evidence_view ON public.app_payment_evidence FOR SELECT TO authenticated
  USING ((SELECT app_private.has('technical', 'payments.disputes.view')));
DROP POLICY IF EXISTS app_payment_evidence_proofs_view ON public.app_payment_evidence_proofs;
CREATE POLICY app_payment_evidence_proofs_view ON public.app_payment_evidence_proofs FOR SELECT TO authenticated
  USING ((SELECT app_private.has('technical', 'payments.disputes.view')));

-- ---------------------------------------------------------------- the private bucket
-- No policy on storage.objects names it: only the server (service role) reads or writes a proof file, at a path that
-- belongs to a row of app_payment_evidence_proofs.
DO $bucket$
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN RETURN; END IF;
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('payment-evidence', 'payment-evidence', false, 3145728, ARRAY['application/pdf', 'image/png', 'image/jpeg', 'image/webp'])
  ON CONFLICT (id) DO NOTHING;
END $bucket$;

-- ---------------------------------------------------------------- helpers
-- A name as the list may show it: its first word and dots (its first letter and dots when it is one word).
CREATE OR REPLACE FUNCTION app_private.payment_evidence_mask_name(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN nullif(btrim(p), '') IS NULL THEN NULL
    WHEN btrim(p) ~ '\s' THEN split_part(btrim(p), ' ', 1) || ' •••'
    ELSE left(btrim(p), 1) || '•••' END
$$;

-- An email as the list may show it: its first letter, dots and its domain.
CREATE OR REPLACE FUNCTION app_private.payment_evidence_mask_email(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN nullif(btrim(p), '') IS NULL THEN NULL
    WHEN position('@' IN p) > 1 THEN left(btrim(p), 1) || '•••@' || split_part(btrim(p), '@', 2)
    ELSE '•••' END
$$;

-- The items of a dispute pack this payment has no evidence for yet, in the provider's order. Proof of delivery counts
-- when the payment flow recorded the delivery or a person added a proof.
CREATE OR REPLACE FUNCTION app_private.payment_evidence_missing(e public.app_payment_evidence, p_proofs integer) RETURNS text[]
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN e.card_masked IS NULL THEN 'card_number' END,
    CASE WHEN e.authorization_code IS NULL THEN 'approval_code' END,
    CASE WHEN e.paid_at IS NULL THEN 'paid_at' END,
    CASE WHEN e.amount_halalas IS NULL THEN 'amount' END,
    CASE WHEN e.description IS NULL THEN 'description' END,
    CASE WHEN coalesce(e.payer_name, e.cardholder_name) IS NULL THEN 'payer_name' END,
    CASE WHEN e.payer_address IS NULL THEN 'payer_address' END,
    CASE WHEN e.invoice_ref IS NULL THEN 'invoice' END,
    CASE WHEN e.email_sent_at IS NULL THEN 'confirmation_email' END,
    CASE WHEN e.delivered_at IS NULL AND coalesce(p_proofs, 0) = 0 THEN 'delivery_proof' END
  ], NULL)
$$;

-- Every card payment this company made that was paid, newest first: the wallet's card top-ups, the AI payments, and any
-- other payment the evidence already names (a payment link, later). A payment without an evidence row is listed too, so
-- a capture that failed shows every item missing instead of hiding the payment.
CREATE OR REPLACE FUNCTION app_private.payment_evidence_payments() RETURNS TABLE(kind text, payment_id uuid, paid_at timestamptz, amount_halalas bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN QUERY
    SELECT 'wallet_topup'::text, w.id, w.paid_at, coalesce(w.paid_halalas, round(w.gross_sar * 100)::bigint)
      FROM public.app_wallet_payments w WHERE w.method = 'card' AND w.status = 'paid'
    UNION ALL
    SELECT 'ai_payment'::text, a.id, a.paid_at, round(a.total_sar * 100)::bigint
      FROM public.app_ai_payments a WHERE a.status = 'paid'
    UNION ALL
    SELECT e.payment_kind, e.payment_id, e.paid_at, e.amount_halalas
      FROM public.app_payment_evidence e WHERE e.payment_kind = 'payment_link';
END $$;

-- The active person behind a call the server verified, and that they hold the key (system owners hold every key).
CREATE OR REPLACE FUNCTION app_private.payment_evidence_actor(p_auth_uid uuid, p_key text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v uuid;
BEGIN
  SELECT u.id INTO v FROM public.users u WHERE u.auth_uid = p_auth_uid AND u.is_active LIMIT 1;
  IF v IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF p_key NOT IN ('payments.disputes.view', 'payments.disputes.edit')
     OR coalesce(app_private.user_scope(app_private.workspace_of_kind('technical'), v, p_key), 'none') = 'none' THEN
    RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403';
  END IF;
  RETURN v;
END $$;


REVOKE ALL ON FUNCTION app_private.payment_evidence_mask_name(text), app_private.payment_evidence_mask_email(text),
  app_private.payment_evidence_missing(public.app_payment_evidence, integer), app_private.payment_evidence_payments(),
  app_private.payment_evidence_actor(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.payment_evidence_mask_name(text), app_private.payment_evidence_mask_email(text),
  app_private.payment_evidence_missing(public.app_payment_evidence, integer), app_private.payment_evidence_payments(),
  app_private.payment_evidence_actor(uuid, text) TO service_role;

-- ---------------------------------------------------------------- the wallet's provider invoice id
-- A wallet top-up keeps the provider's invoice id in provider_ref until it is paid; then provider_ref becomes the
-- provider's payment id. "Capture again" reads the invoice back, so the invoice id is kept beside it, in the same
-- transaction that replaces it. Additive: a new nullable column and a trigger that only fills it.
ALTER TABLE public.app_wallet_payments ADD COLUMN IF NOT EXISTS provider_invoice_ref text;

CREATE OR REPLACE FUNCTION app_private.wallet_payment_keep_invoice_ref() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.provider_invoice_ref IS NULL AND OLD.provider_ref IS NOT NULL AND NEW.provider_ref IS DISTINCT FROM OLD.provider_ref THEN
    NEW.provider_invoice_ref := OLD.provider_ref;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS app_wallet_payments_keep_invoice_ref ON public.app_wallet_payments;
CREATE TRIGGER app_wallet_payments_keep_invoice_ref BEFORE UPDATE OF provider_ref ON public.app_wallet_payments
  FOR EACH ROW EXECUTE FUNCTION app_private.wallet_payment_keep_invoice_ref();

-- ---------------------------------------------------------------- capture (the payment flow, service role only)
-- Fills a payment's evidence: what the server read back from the provider (p_provider, already checked field by field
-- by the server: id, invoice_id, source type, brand, masked card, approval code, reference number, cardholder name,
-- created_at, amount, currency, description) and what this database knows: the payer (the buyer the payment was billed
-- to, with the Latin name beside the Arabic one), its invoice, its delivery and the provider's ids it keeps. Only empty
-- fields are filled: a value already kept is never changed or cleared, so a capture can run again safely. A value that
-- fails its check is left out (and so named missing). Returns the evidence id.
CREATE OR REPLACE FUNCTION app_private.payment_evidence_fill(p_kind text, p_payment_id uuid, p_provider jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  pr jsonb := CASE WHEN jsonb_typeof(p_provider) = 'object' THEN p_provider ELSE '{}'::jsonb END;
  v_buyer jsonb := '{}'::jsonb;
  v_paid timestamptz; v_amount bigint; v_desc text; v_invoice_kind text; v_invoice_ref text; v_delivery text; v_delivered timestamptz;
  v_purpose text; v_invoice uuid; v_id uuid; v_at timestamptz; v_pay_id text; v_inv_id text;
  v_name_ar text; v_name_en text; v_company text;
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('wallet_topup', 'ai_payment', 'payment_link') OR p_payment_id IS NULL THEN
    RAISE EXCEPTION 'unknown_payment' USING ERRCODE = 'WS422';
  END IF;
  IF p_kind = 'wallet_topup' THEN
    SELECT w.paid_at, coalesce(w.paid_halalas, round(w.gross_sar * 100)::bigint), w.buyer, w.provider_ref, w.provider_invoice_ref
      INTO v_paid, v_amount, v_buyer, v_pay_id, v_inv_id FROM public.app_wallet_payments w
     WHERE w.id = p_payment_id AND w.method = 'card' AND w.status = 'paid';
    IF NOT FOUND THEN RAISE EXCEPTION 'payment_not_paid' USING ERRCODE = 'WS409'; END IF;
    -- Once paid, provider_ref is the provider's payment id; the invoice id is kept in provider_invoice_ref.
    IF v_inv_id IS NULL THEN v_pay_id := NULL; END IF;
    v_desc := 'Prepaid credit for Wassel platform services (wallet top-up) · رصيد مسبق الدفع لخدمات منصة وصل (شحن المحفظة)';
    -- The wallet's tax invoice is written with the payment (app_wallet_tax_exports, wassel.invoice.v2).
    IF EXISTS (SELECT 1 FROM public.app_wallet_tax_exports x WHERE x.payment_id = p_payment_id) THEN
      v_invoice_kind := 'wallet_tax_invoice'; v_invoice_ref := p_payment_id::text;
    END IF;
    v_delivery := 'wallet_credited'; v_delivered := v_paid;
  ELSIF p_kind = 'ai_payment' THEN
    SELECT a.paid_at, round(a.total_sar * 100)::bigint, a.purpose, a.invoice_id, a.provider_payment_id, a.provider_invoice_id
      INTO v_paid, v_amount, v_purpose, v_invoice, v_pay_id, v_inv_id FROM public.app_ai_payments a WHERE a.id = p_payment_id AND a.status = 'paid';
    IF NOT FOUND THEN RAISE EXCEPTION 'payment_not_paid' USING ERRCODE = 'WS409'; END IF;
    IF v_purpose = 'invoice' THEN
      SELECT i.buyer, i.number INTO v_buyer, v_invoice_ref FROM public.app_ai_invoices i WHERE i.id = v_invoice;
      IF v_invoice_ref IS NOT NULL THEN v_invoice_kind := 'ai_invoice'; END IF;
      v_desc := 'Wassel platform AI services, monthly invoice' || coalesce(' ' || v_invoice_ref, '') || ' · خدمات الذكاء الاصطناعي في منصة وصل، فاتورة شهرية';
      v_delivery := 'ai_invoice_paid';
    ELSE
      SELECT s.buyer INTO v_buyer FROM public.app_ai_billing_settings s WHERE s.id;
      v_desc := 'Prepaid credit for Wassel platform AI services · رصيد مسبق الدفع لخدمات الذكاء الاصطناعي في منصة وصل';
      v_delivery := 'ai_credit_added';
    END IF;
    v_delivered := v_paid;
  ELSE
    -- A payment link (pay.wassel.re, not built yet): its flow sends the payer, the invoice and the delivery it knows.
    v_buyer := CASE WHEN jsonb_typeof(pr->'payer') = 'object' THEN pr->'payer' ELSE '{}'::jsonb END;
    v_invoice_ref := nullif(left(btrim(pr->>'invoice_ref'), 100), '');
    IF v_invoice_ref IS NOT NULL THEN v_invoice_kind := 'payment_link_invoice'; END IF;
    IF pr->>'delivered_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}' THEN
      BEGIN v_delivered := (pr->>'delivered_at')::timestamptz; EXCEPTION WHEN OTHERS THEN v_delivered := NULL; END;
    END IF;
    IF v_delivered IS NOT NULL THEN v_delivery := 'service_delivered'; END IF;
  END IF;
  v_buyer := CASE WHEN jsonb_typeof(v_buyer) = 'object' THEN v_buyer ELSE '{}'::jsonb END;
  -- The payer's name: the Arabic one and, when it differs, the Latin one beside it.
  v_name_ar := nullif(btrim(coalesce(v_buyer->>'name_ar', v_buyer->>'name')), '');
  v_name_en := nullif(btrim(v_buyer->>'name_en'), '');
  v_company := CASE WHEN v_name_ar IS NOT NULL AND v_name_en IS NOT NULL AND v_name_ar <> v_name_en THEN v_name_ar || ' · ' || v_name_en
    ELSE coalesce(v_name_ar, v_name_en) END;
  IF v_desc IS NOT NULL AND v_company IS NOT NULL THEN v_desc := v_desc || ' — ' || v_company; END IF;

  -- Only an ISO 8601 time: PostgreSQL would also take words such as 'yesterday' or 'now'.
  IF pr->>'created_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}' THEN
    BEGIN v_at := (pr->>'created_at')::timestamptz; EXCEPTION WHEN OTHERS THEN v_at := NULL; END;
  END IF;

  INSERT INTO public.app_payment_evidence AS e (payment_kind, payment_id, provider_payment_id, provider_invoice_id, source_type, card_brand,
      card_masked, authorization_code, reference_number, paid_at, amount_halalas, currency, description, cardholder_name,
      payer_name, payer_address, payer_email, payer_phone, invoice_kind, invoice_ref, delivery_kind, delivered_at)
  VALUES (p_kind, p_payment_id,
    CASE WHEN pr->>'id' ~ uuid_re THEN pr->>'id' WHEN lower(v_pay_id) ~ uuid_re THEN lower(v_pay_id) END,
    CASE WHEN pr->>'invoice_id' ~ uuid_re THEN pr->>'invoice_id' WHEN lower(v_inv_id) ~ uuid_re THEN lower(v_inv_id) END,
    CASE WHEN pr->>'source_type' IN ('creditcard', 'applepay', 'samsungpay', 'stcpay') THEN pr->>'source_type' END,
    CASE WHEN pr->>'card_brand' IN ('mada', 'visa', 'master', 'amex', 'unionpay') THEN pr->>'card_brand' END,
    CASE WHEN pr->>'card_masked' ~ '^([0-9]{6})?[*]{4,9}[0-9]{4}$' THEN pr->>'card_masked' END,
    CASE WHEN pr->>'authorization_code' ~ '^[0-9A-Za-z]{1,12}$' THEN pr->>'authorization_code' END,
    CASE WHEN pr->>'reference_number' ~ '^[0-9A-Za-z]{1,32}$' THEN pr->>'reference_number' END,
    -- The transaction's own date as the provider has it; else when this database recorded the payment.
    coalesce(v_at, v_paid),
    CASE WHEN p_kind = 'payment_link' AND pr->>'amount' ~ '^[1-9][0-9]{0,14}$' THEN (pr->>'amount')::bigint
         WHEN p_kind <> 'payment_link' THEN v_amount END,
    CASE WHEN pr->>'currency' ~ '^[A-Z]{3}$' THEN pr->>'currency' ELSE 'SAR' END,
    -- What was paid for, in the words this database gives it (the provider only has the short text Wassel sent).
    left(coalesce(v_desc, nullif(btrim(pr->>'description'), '')), 500),
    nullif(left(btrim(pr->>'cardholder_name'), 200), ''),
    left(v_company, 200),
    nullif(left(btrim(coalesce(v_buyer->>'address_ar', v_buyer->>'address', v_buyer->>'address_en')), 500), ''),
    CASE WHEN btrim(coalesce(v_buyer->>'email', v_buyer->>'email_en', '')) ~ '^[^@[:space:]]+@[^@[:space:]]+$'
      THEN left(btrim(coalesce(v_buyer->>'email', v_buyer->>'email_en')), 320) END,
    CASE WHEN char_length(btrim(coalesce(v_buyer->>'phone', ''))) BETWEEN 3 AND 40 THEN btrim(v_buyer->>'phone') END,
    v_invoice_kind, v_invoice_ref,
    CASE WHEN v_delivered IS NOT NULL THEN v_delivery END, v_delivered)
  ON CONFLICT (payment_kind, payment_id) DO UPDATE SET
    provider_payment_id = coalesce(e.provider_payment_id, excluded.provider_payment_id),
    provider_invoice_id = coalesce(e.provider_invoice_id, excluded.provider_invoice_id),
    source_type = coalesce(e.source_type, excluded.source_type),
    card_brand = coalesce(e.card_brand, excluded.card_brand),
    card_masked = coalesce(e.card_masked, excluded.card_masked),
    authorization_code = coalesce(e.authorization_code, excluded.authorization_code),
    reference_number = coalesce(e.reference_number, excluded.reference_number),
    paid_at = coalesce(e.paid_at, excluded.paid_at),
    amount_halalas = coalesce(e.amount_halalas, excluded.amount_halalas),
    currency = coalesce(e.currency, excluded.currency),
    description = coalesce(e.description, excluded.description),
    cardholder_name = coalesce(e.cardholder_name, excluded.cardholder_name),
    payer_name = coalesce(e.payer_name, excluded.payer_name),
    payer_address = coalesce(e.payer_address, excluded.payer_address),
    payer_email = coalesce(e.payer_email, excluded.payer_email),
    payer_phone = coalesce(e.payer_phone, excluded.payer_phone),
    invoice_kind = coalesce(e.invoice_kind, excluded.invoice_kind),
    invoice_ref = coalesce(e.invoice_ref, excluded.invoice_ref),
    delivery_kind = coalesce(e.delivery_kind, excluded.delivery_kind),
    delivered_at = coalesce(e.delivered_at, excluded.delivered_at),
    updated_at = now()
  RETURNING e.id INTO v_id;
  RETURN v_id;
END $$;

-- The evidence row of a paid card payment. A row that does not exist yet (a capture that failed) is made, and every
-- field still empty is filled from this database (payer, invoice, delivery, amount, date, the provider's ids it keeps),
-- exactly as app_payment_evidence_capture(kind, id, '{}') does; a value already kept is never changed. A payment link's
-- row exists only once its payment flow recorded it. Null when there is no such paid payment.
CREATE OR REPLACE FUNCTION app_private.payment_evidence_row(p_kind text, p_payment_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v uuid;
BEGIN
  IF p_kind = 'payment_link' THEN
    SELECT e.id INTO v FROM public.app_payment_evidence e WHERE e.payment_kind = p_kind AND e.payment_id = p_payment_id;
    RETURN v;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app_private.payment_evidence_payments() p WHERE p.kind = p_kind AND p.payment_id = p_payment_id) THEN
    RETURN NULL;
  END IF;
  RETURN app_private.payment_evidence_fill(p_kind, p_payment_id, '{}'::jsonb);
END $$;

-- The payment flow's capture, for the server only (never a signed-in caller).
CREATE OR REPLACE FUNCTION public.app_payment_evidence_capture(p_kind text, p_payment_id uuid, p_provider jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only the server records payment evidence' USING ERRCODE = 'WS403'; END IF;
  RETURN app_private.payment_evidence_fill(p_kind, p_payment_id, p_provider);
END $$;

-- "Capture again" (a holder of payments.disputes.edit): the provider invoice to read back for a wallet top-up or an AI
-- payment, so the server can fill what a failed capture left empty. Fills the empty fields from this database first.
-- `invoice_id` is null when this database does not know it (a wallet top-up paid before this migration).
CREATE OR REPLACE FUNCTION public.app_payment_evidence_reread(p_auth_uid uuid, p_kind text, p_payment_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v uuid; e public.app_payment_evidence;
BEGIN
  PERFORM app_private.payment_evidence_actor(p_auth_uid, 'payments.disputes.edit');
  IF p_kind NOT IN ('wallet_topup', 'ai_payment') THEN RAISE EXCEPTION 'not_rereadable' USING ERRCODE = 'WS409'; END IF;
  v := app_private.payment_evidence_row(p_kind, p_payment_id);
  IF v IS NULL THEN RAISE EXCEPTION 'payment_not_found: This payment is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO e FROM public.app_payment_evidence WHERE id = v;
  RETURN jsonb_build_object('invoice_id', e.provider_invoice_id, 'payment_id', e.provider_payment_id);
END $$;

REVOKE ALL ON FUNCTION app_private.payment_evidence_fill(text, uuid, jsonb), app_private.payment_evidence_row(text, uuid),
  app_private.wallet_payment_keep_invoice_ref() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.payment_evidence_fill(text, uuid, jsonb), app_private.payment_evidence_row(text, uuid) TO service_role;

-- Records the payment-confirmation email the payer was sent: when, to whom, and a copy of its subject and text. For the
-- flow that sends it (no flow sends one today; docs/payments-disputes.md). Service role only.
CREATE OR REPLACE FUNCTION public.app_payment_evidence_email(p_kind text, p_payment_id uuid, p_to text, p_subject text, p_body text,
  p_sent_at timestamptz DEFAULT now()) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v uuid;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only the server records payment evidence' USING ERRCODE = 'WS403'; END IF;
  v := app_private.payment_evidence_row(p_kind, p_payment_id);
  IF v IS NULL THEN RAISE EXCEPTION 'payment_not_found' USING ERRCODE = 'WS404'; END IF;
  IF p_to IS NULL OR btrim(p_to) !~ '^[^@[:space:]]+@[^@[:space:]]+$' OR nullif(btrim(p_subject), '') IS NULL OR nullif(btrim(p_body), '') IS NULL THEN
    RAISE EXCEPTION 'email_invalid' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_payment_evidence SET email_sent_at = coalesce(p_sent_at, now()), email_to = left(btrim(p_to), 320),
    email_subject = left(btrim(p_subject), 300), email_body = left(p_body, 20000), updated_at = now()
   WHERE id = v;
  RETURN v;
END $$;

-- A capture failed: one system alert for Wassel's team (app_private.lz_alert), with the kind of problem only: no person,
-- payment detail or provider words. lz_alert never fails its caller, so the answer says whether the alert is there.
CREATE OR REPLACE FUNCTION public.app_payment_evidence_alert(p_problem text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only the server records payment evidence' USING ERRCODE = 'WS403'; END IF;
  IF p_problem IS NULL OR p_problem NOT IN ('not_recorded', 'unreadable', 'database') THEN RAISE EXCEPTION 'unknown_problem' USING ERRCODE = 'WS400'; END IF;
  PERFORM app_private.lz_alert('payment_evidence_capture', 'warning', jsonb_build_object('problem', p_problem));
  RETURN EXISTS (SELECT 1 FROM public.system_alerts s WHERE s.kind = 'payment_evidence_capture' AND s.created_at >= now()
    AND s.detail->>'problem' = p_problem);
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE IN ('WS403', 'WS400') THEN RAISE; END IF;
  RETURN false;
END $$;

-- ---------------------------------------------------------------- signed-in reads
-- May the signed-in person see ('view') or change ('edit') the dispute evidence? Refuses with WS403.
CREATE OR REPLACE FUNCTION public.app_payment_disputes_may(p_need text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF p_need IS NULL OR p_need NOT IN ('view', 'edit') THEN RAISE EXCEPTION 'unknown_need: %', p_need USING ERRCODE = 'WS400'; END IF;
  IF NOT app_private.has('technical', 'payments.disputes.' || p_need) THEN
    RAISE EXCEPTION 'permission_required: payments.disputes.%', p_need USING ERRCODE = 'WS403';
  END IF;
END $$;

-- The page: every paid card payment (at most 500, newest first) with its evidence, personal data masked and the items
-- still missing named. Never a storage path, a provider id, an email's text or a whole name.
CREATE OR REPLACE FUNCTION public.app_payment_disputes_read() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM public.app_payment_disputes_may('view');
  RETURN jsonb_build_object(
    'can_edit', app_private.has('technical', 'payments.disputes.edit'),
    'payments', (SELECT coalesce(jsonb_agg(item ORDER BY (item->>'paid_at') DESC NULLS LAST), '[]'::jsonb) FROM (
      SELECT jsonb_build_object(
        'kind', p.kind, 'payment_id', p.payment_id,
        'paid_at', coalesce(e.paid_at, p.paid_at),
        'amount_halalas', coalesce(e.amount_halalas, p.amount_halalas),
        'currency', coalesce(e.currency, 'SAR'),
        -- The screen shows the brand and the last four digits only; the first six stay in the pack.
        'card_brand', e.card_brand, 'card_last4', right(e.card_masked, 4), 'source_type', e.source_type,
        'approval_code', e.authorization_code,
        'payer_name', app_private.payment_evidence_mask_name(coalesce(e.payer_name, e.cardholder_name)),
        'payer_email', app_private.payment_evidence_mask_email(e.payer_email),
        'invoice_ref', e.invoice_ref, 'email_sent_at', e.email_sent_at,
        'delivery_kind', e.delivery_kind, 'delivered_at', e.delivered_at,
        'captured', e.id IS NOT NULL AND e.captured_at IS NOT NULL AND (e.card_masked IS NOT NULL OR e.authorization_code IS NOT NULL),
        -- A note written by hand may name a person: whole only for holders of the edit key, its first word otherwise.
        'proofs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id,
            'note', CASE WHEN app_private.has('technical', 'payments.disputes.edit') THEN f.note ELSE app_private.payment_evidence_mask_name(f.note) END,
            'file_name', f.file_name, 'file_mime', f.file_mime,
            'file_size', f.file_size, 'added_at', f.added_at,
            'added_by', (SELECT coalesce(nullif(btrim(u.name_ar), ''), nullif(btrim(u.name_en), '')) FROM public.users u WHERE u.id = f.added_by))
            ORDER BY f.added_at), '[]'::jsonb) FROM public.app_payment_evidence_proofs f WHERE f.evidence_id = e.id),
        'missing', to_jsonb(CASE WHEN e.id IS NULL
          THEN ARRAY['card_number', 'approval_code', 'paid_at', 'amount', 'description', 'payer_name', 'payer_address', 'invoice', 'confirmation_email', 'delivery_proof']
          ELSE app_private.payment_evidence_missing(e, (SELECT count(*)::int FROM public.app_payment_evidence_proofs f WHERE f.evidence_id = e.id)) END)
      ) AS item
      FROM app_private.payment_evidence_payments() p
      LEFT JOIN public.app_payment_evidence e ON e.payment_kind = p.kind AND e.payment_id = p.payment_id
      ORDER BY coalesce(e.paid_at, p.paid_at) DESC NULLS LAST
      LIMIT 500) s));
END $$;

REVOKE ALL ON FUNCTION public.app_payment_disputes_may(text), public.app_payment_disputes_read() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_payment_disputes_may(text), public.app_payment_disputes_read() TO authenticated, service_role;

-- ---------------------------------------------------------------- adding proof by hand
-- Adds proof of delivery or a note to a paid card payment, as the person who adds it. A signed-in person calls it under
-- their own access and may add a note only (needs payments.disputes.edit). The server calls it for a file it just
-- stored at the proof's own path (p_auth_uid: the person it verified, who must hold the same key). Returns the proof id.
CREATE OR REPLACE FUNCTION public.app_payment_evidence_proof_add(p_kind text, p_payment_id uuid, p_note text DEFAULT NULL,
  p_auth_uid uuid DEFAULT NULL, p_proof_id uuid DEFAULT NULL, p_path text DEFAULT NULL, p_name text DEFAULT NULL,
  p_mime text DEFAULT NULL, p_size integer DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_actor uuid; v_evidence uuid; v_id uuid := coalesce(p_proof_id, gen_random_uuid());
BEGIN
  IF auth.uid() IS NOT NULL THEN
    v_actor := app_private.app_user_id();
    IF v_actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
    IF NOT app_private.has('technical', 'payments.disputes.edit') THEN
      RAISE EXCEPTION 'permission_required: payments.disputes.edit' USING ERRCODE = 'WS403';
    END IF;
    -- Only the server stores a file, at a path it chose; a signed-in caller adds a note.
    IF p_path IS NOT NULL OR p_proof_id IS NOT NULL THEN RAISE EXCEPTION 'path_refused: Files are added through the app' USING ERRCODE = 'WS403'; END IF;
  ELSE
    v_actor := app_private.payment_evidence_actor(p_auth_uid, 'payments.disputes.edit');
  END IF;
  IF nullif(btrim(p_note), '') IS NULL AND p_path IS NULL THEN RAISE EXCEPTION 'proof_empty: a note or a file' USING ERRCODE = 'WS422'; END IF;
  IF char_length(btrim(coalesce(p_note, ''))) > 1000 THEN RAISE EXCEPTION 'note_too_long' USING ERRCODE = 'WS422'; END IF;
  v_evidence := app_private.payment_evidence_row(p_kind, p_payment_id);
  IF v_evidence IS NULL THEN RAISE EXCEPTION 'payment_not_found: This payment is not available' USING ERRCODE = 'WS404'; END IF;
  -- At most 10 proofs a payment, so a pack stays small enough to send.
  IF (SELECT count(*) FROM public.app_payment_evidence_proofs f WHERE f.evidence_id = v_evidence) >= 10 THEN
    RAISE EXCEPTION 'proof_limit: at most 10 proofs a payment' USING ERRCODE = 'WS409';
  END IF;
  IF p_path IS NOT NULL AND p_path !~ ('^' || v_evidence::text || '/' || v_id::text || '\.(pdf|png|jpg|webp)$') THEN
    RAISE EXCEPTION 'path_refused: A file belongs to its own proof' USING ERRCODE = 'WS422';
  END IF;
  INSERT INTO public.app_payment_evidence_proofs(id, evidence_id, note, file_path, file_name, file_mime, file_size, added_by)
  VALUES (v_id, v_evidence, nullif(btrim(p_note), ''), p_path,
    CASE WHEN p_path IS NOT NULL THEN left(btrim(p_name), 200) END, CASE WHEN p_path IS NOT NULL THEN p_mime END,
    CASE WHEN p_path IS NOT NULL THEN p_size END, v_actor);
  UPDATE public.app_payment_evidence SET updated_at = now() WHERE id = v_evidence;
  RETURN v_id;
END $$;

-- The evidence id a new proof file goes under (the server stores it at <evidence id>/<proof id>.<ext>), for a holder of
-- payments.disputes.edit. Service role only.
CREATE OR REPLACE FUNCTION public.app_payment_evidence_slot(p_auth_uid uuid, p_kind text, p_payment_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v uuid;
BEGIN
  PERFORM app_private.payment_evidence_actor(p_auth_uid, 'payments.disputes.edit');
  v := app_private.payment_evidence_row(p_kind, p_payment_id);
  IF v IS NULL THEN RAISE EXCEPTION 'payment_not_found: This payment is not available' USING ERRCODE = 'WS404'; END IF;
  RETURN v;
END $$;

-- ---------------------------------------------------------------- the dispute pack (service role only)
-- Everything kept for one payment, whole, for the server to build the dispute pack for a holder of
-- payments.disputes.edit: the evidence, the invoice record, the proofs with their files' paths in this company's own
-- bucket, and the items still missing. The only read that returns personal data whole.
CREATE OR REPLACE FUNCTION public.app_payment_evidence_pack(p_auth_uid uuid, p_kind text, p_payment_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_evidence uuid; e public.app_payment_evidence; v_proofs integer; v_invoice jsonb;
BEGIN
  PERFORM app_private.payment_evidence_actor(p_auth_uid, 'payments.disputes.edit');
  v_evidence := app_private.payment_evidence_row(p_kind, p_payment_id);
  IF v_evidence IS NULL THEN RAISE EXCEPTION 'payment_not_found: This payment is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO e FROM public.app_payment_evidence WHERE id = v_evidence;
  SELECT count(*)::int INTO v_proofs FROM public.app_payment_evidence_proofs f WHERE f.evidence_id = e.id;
  IF e.invoice_kind = 'wallet_tax_invoice' THEN
    SELECT x.payload INTO v_invoice FROM public.app_wallet_tax_exports x WHERE x.payment_id = e.payment_id;
  ELSIF e.invoice_kind = 'ai_invoice' THEN
    SELECT jsonb_build_object('number', i.number, 'issued_at', i.issued_at, 'currency', i.currency, 'net_sar', i.net_sar,
        'vat_sar', i.vat_sar, 'total_sar', i.total_sar, 'lines', i.lines, 'seller', i.issuer, 'buyer', i.buyer, 'paid_at', i.paid_at)
      INTO v_invoice FROM public.app_ai_invoices i WHERE i.number = e.invoice_ref;
  END IF;
  RETURN jsonb_build_object(
    'kind', e.payment_kind, 'payment_id', e.payment_id,
    'provider_payment_id', e.provider_payment_id, 'provider_invoice_id', e.provider_invoice_id,
    'source_type', e.source_type, 'card_brand', e.card_brand, 'card_masked', e.card_masked,
    'approval_code', e.authorization_code, 'reference_number', e.reference_number,
    'paid_at', e.paid_at, 'amount_halalas', e.amount_halalas, 'currency', e.currency, 'description', e.description,
    'cardholder_name', e.cardholder_name, 'payer_name', e.payer_name, 'payer_address', e.payer_address,
    'payer_email', e.payer_email, 'payer_phone', e.payer_phone,
    'invoice_kind', e.invoice_kind, 'invoice_ref', e.invoice_ref, 'invoice', v_invoice,
    'email', CASE WHEN e.email_sent_at IS NULL THEN NULL ELSE jsonb_build_object('sent_at', e.email_sent_at, 'to', e.email_to,
      'subject', e.email_subject, 'body', e.email_body) END,
    'delivery_kind', e.delivery_kind, 'delivered_at', e.delivered_at, 'captured_at', e.captured_at,
    'proofs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'note', f.note, 'path', f.file_path, 'file_name', f.file_name,
        'file_mime', f.file_mime, 'file_size', f.file_size, 'added_at', f.added_at,
        'added_by', (SELECT coalesce(nullif(btrim(u.name_ar), ''), nullif(btrim(u.name_en), '')) FROM public.users u WHERE u.id = f.added_by))
        ORDER BY f.added_at), '[]'::jsonb) FROM public.app_payment_evidence_proofs f WHERE f.evidence_id = e.id),
    'missing', to_jsonb(app_private.payment_evidence_missing(e, v_proofs)));
END $$;

REVOKE ALL ON FUNCTION public.app_payment_evidence_capture(text, uuid, jsonb),
  public.app_payment_evidence_reread(uuid, text, uuid),
  public.app_payment_evidence_email(text, uuid, text, text, text, timestamptz),
  public.app_payment_evidence_alert(text),
  public.app_payment_evidence_slot(uuid, text, uuid),
  public.app_payment_evidence_pack(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_payment_evidence_capture(text, uuid, jsonb),
  public.app_payment_evidence_reread(uuid, text, uuid),
  public.app_payment_evidence_email(text, uuid, text, text, text, timestamptz),
  public.app_payment_evidence_alert(text),
  public.app_payment_evidence_slot(uuid, text, uuid),
  public.app_payment_evidence_pack(uuid, text, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.app_payment_evidence_proof_add(text, uuid, text, uuid, uuid, text, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_payment_evidence_proof_add(text, uuid, text, uuid, uuid, text, text, text, integer) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

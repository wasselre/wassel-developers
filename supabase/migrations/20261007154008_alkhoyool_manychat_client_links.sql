-- Source identities and historical payloads remain unchanged. One source contact
-- can link to one CRM client; one client can retain several source contacts.
CREATE TABLE public.alkhoyool_manychat_client_links (
  account_id text NOT NULL CHECK (account_id = '1569714'),
  contact_id text NOT NULL,
  client_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  matched_phone text NOT NULL CHECK (matched_phone ~ '^[0-9]{7,15}$'),
  match_method text NOT NULL DEFAULT 'exact_normalized_phone' CHECK (match_method = 'exact_normalized_phone'),
  linked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, contact_id),
  FOREIGN KEY (account_id, contact_id) REFERENCES public.alkhoyool_manychat_contacts(account_id, contact_id) ON DELETE CASCADE
);
CREATE INDEX alkhoyool_manychat_client_links_client ON public.alkhoyool_manychat_client_links(client_id, account_id, contact_id);
ALTER TABLE public.alkhoyool_manychat_client_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alkhoyool_manychat_client_links FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.alkhoyool_manychat_client_links TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.alkhoyool_manychat_client_links TO service_role;
CREATE POLICY manychat_client_links_admin_read ON public.alkhoyool_manychat_client_links
  FOR SELECT TO authenticated USING ((SELECT alkhoyool_private.is_foundation_administrator()));

CREATE FUNCTION alkhoyool_private.manychat_client_record_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $guard$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id
                 WHERE r.id = NEW.client_id AND m.name = 'clients') THEN
    RAISE EXCEPTION 'ManyChat links require a clients record' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$guard$;
REVOKE ALL ON FUNCTION alkhoyool_private.manychat_client_record_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.manychat_client_record_guard() TO service_role;
CREATE TRIGGER manychat_client_record_guard BEFORE INSERT OR UPDATE ON public.alkhoyool_manychat_client_links
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.manychat_client_record_guard();

-- Full-number normalization only: punctuation, Arabic digits and known Saudi
-- local forms. Never use a suffix or a person's name as an identity match.
CREATE FUNCTION alkhoyool_private.manychat_client_phone(raw_phone text) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = pg_catalog AS $phone$
  WITH digits AS (
    SELECT regexp_replace(translate(coalesce(raw_phone, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '[^0-9]', '', 'g') d0
  ), prefix AS (SELECT CASE WHEN d0 LIKE '00%' THEN substring(d0 FROM 3) ELSE d0 END d FROM digits), normalized AS (
  SELECT CASE WHEN length(d) < 7 OR length(d) > 15 THEN NULL
              WHEN d LIKE '966%' THEN d
              WHEN d LIKE '0%' THEN '966' || substring(d FROM 2)
              WHEN length(d) = 9 AND d LIKE '5%' THEN '966' || d
              ELSE d END phone FROM prefix)
  SELECT CASE WHEN length(phone) BETWEEN 7 AND 15 THEN phone ELSE NULL END FROM normalized
$phone$;
REVOKE ALL ON FUNCTION alkhoyool_private.manychat_client_phone(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.manychat_client_phone(text) TO service_role;

-- A contact whose phone variants point to different clients is skipped.
-- Existing links are preserved; this does not edit client or message rows.
WITH client_phones AS MATERIALIZED (
  SELECT r.id, alkhoyool_private.manychat_client_phone(r.data->>'phone_number') phone
  FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE m.name = 'clients'
), contact_phones AS MATERIALIZED (
  SELECT DISTINCT c.account_id, c.contact_id, alkhoyool_private.manychat_client_phone(p.phone) phone
  FROM public.alkhoyool_manychat_contacts c CROSS JOIN LATERAL (VALUES (c.phone), (c.whatsapp_id)) p(phone)
  WHERE c.account_id = '1569714'
), candidates AS (
  SELECT c.account_id, c.contact_id, min(r.id::text)::uuid client_id, min(c.phone) matched_phone
  FROM contact_phones c JOIN client_phones r ON r.phone = c.phone
  WHERE c.phone IS NOT NULL
  GROUP BY c.account_id, c.contact_id HAVING count(DISTINCT r.id) = 1
)
INSERT INTO public.alkhoyool_manychat_client_links(account_id, contact_id, client_id, matched_phone)
SELECT account_id, contact_id, client_id, matched_phone FROM candidates
ON CONFLICT (account_id, contact_id) DO NOTHING;

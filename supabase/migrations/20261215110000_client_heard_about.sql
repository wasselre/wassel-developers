-- "How did you hear about us?" (كيف عرفت عنا؟) on a client (Saad, 13 Dec 2026).
--
-- A field of its own on clients, heard_about_us, with six answers. How the client was added (creation_source) and the
-- sources the calls, WhatsApp and ads write (client_sources) are other fields and stay exactly as they are. The answer is
-- optional. No client is filled in: a client without an answer reads "Not recorded" (غير مسجل).
-- "Broker" records only how the client heard of the company. It registers nobody and gives no commission.
-- The field follows the rights the client record already has (clients.edit and its scope); it needs no new permission.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $field$
DECLARE section jsonb;
BEGIN
  -- Beside the client's sources, whatever the company calls that section.
  SELECT s INTO section FROM public.models m, jsonb_array_elements(m.schema->'sections') WITH ORDINALITY x(s, n)
   WHERE m.name = 'clients' ORDER BY (s->'fields' @> '[{"name":"client_sources"}]') DESC, (s->'fields' @> '[{"name":"client_name"}]') DESC, n LIMIT 1;
  PERFORM app_private.model_add_fields('clients', coalesce(section->>'label_en', 'Basic'), coalesce(section->>'label_ar', 'أساسي'), $json$[
    {"name":"heard_about_us","label_ar":"كيف عرفت عنا؟","label_en":"How did you hear about us?","type":"dropdown","width":"half","options":[
      {"value":"exhibition","label_ar":"معرض","label_en":"Exhibition"},
      {"value":"billboard","label_ar":"لوحة","label_en":"Billboard"},
      {"value":"referral","label_ar":"توصية","label_en":"Referral"},
      {"value":"ad","label_ar":"إعلان","label_en":"Ad"},
      {"value":"broker","label_ar":"وسيط","label_en":"Broker"},
      {"value":"other","label_ar":"غيره","label_en":"Other"}]}]$json$::jsonb);
END $field$;

COMMIT;

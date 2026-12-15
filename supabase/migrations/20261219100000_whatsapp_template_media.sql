-- WhatsApp templates (step 3 of the WhatsApp workspace, 15 Dec 2026): a template whose header is a picture, a video or
-- a document keeps that file here, so every send (chat, broadcast, flow) carries it. Meta keeps only the sample it
-- reviewed and does not let a sender reuse it. The file is written and read by the server only: it uploads the sample
-- when the template is written and signs a short-lived link for Meta when a message goes.
-- Additive and replayable: a nullable column and a private bucket; no company data.

ALTER TABLE public.app_whatsapp_templates
  ADD COLUMN IF NOT EXISTS header_file text CHECK (header_file IS NULL OR header_file ~ '^[0-9]{1,30}/header\.(jpg|png|mp4|pdf)$');

COMMENT ON COLUMN public.app_whatsapp_templates.header_file IS
  'Path in the private whatsapp-templates bucket of the file a media header sends with; null when there is none.';

DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN RETURN; END IF;
  -- 3 MB: the file travels to the server inside one request. No policy on storage.objects for this bucket, so only
  -- the service role reads or writes it.
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES
    ('whatsapp-templates', 'whatsapp-templates', false, 3145728, ARRAY['image/jpeg', 'image/png', 'video/mp4', 'application/pdf'])
  ON CONFLICT (id) DO NOTHING;
END $$;

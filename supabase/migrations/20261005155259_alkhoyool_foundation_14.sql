-- ============================================================================
-- branch-bootstrap-14.sql — storage buckets + storage.objects policies + realtime publication
-- Generated offline from the reviewed schema/configuration capture.
-- Apply reviewed migration files in order to the bound Alkhoyool project only.
-- ============================================================================
SET check_function_bodies = off;
SET client_min_messages = warning;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('call-recordings', 'call-recordings', true, 104857600, NULL) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('hire-assets', 'hire-assets', true, NULL, NULL) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('job-applications', 'job-applications', false, NULL, NULL) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('listing-photos', 'listing-photos', true, NULL, NULL) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('market-detail', 'market-detail', false, 10485760, NULL) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('market-raw', 'market-raw', false, 104857600, NULL) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('marketing-assets', 'marketing-assets', true, NULL, NULL) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('portal-registrations', 'portal-registrations', false, NULL, NULL) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('wassel-decks', 'wassel-decks', false, 104857600, ARRAY['application/vnd.openxmlformats-officedocument.presentationml.presentation','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/msword','application/pdf','image/png','image/jpeg','image/webp','image/gif','image/heic','image/heif','text/csv','text/plain']::text[]) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('wassel-files', 'wassel-files', false, 524288000, ARRAY['image/png','image/jpeg','image/webp','image/gif','image/heic','image/heif','image/svg+xml','image/bmp','image/tiff','application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation','text/plain','text/csv','text/markdown','application/zip','application/x-7z-compressed','application/x-rar-compressed','application/gzip','video/mp4','video/webm','video/quicktime','audio/mpeg','audio/wav','audio/mp4','audio/ogg','audio/x-m4a']::text[]) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('wassel-migrations', 'wassel-migrations', false, 134217728, NULL) ON CONFLICT (id) DO NOTHING;

-- storage policies (NOTE: requires ownership of storage.objects — may need dashboard/storage-admin if this errors)
DROP POLICY IF EXISTS "call_recordings_public_read" ON storage."objects";
CREATE POLICY "call_recordings_public_read" ON storage."objects" AS PERMISSIVE FOR SELECT TO public
  USING ((bucket_id = 'call-recordings'::text));
DROP POLICY IF EXISTS "listing_photos_public_read" ON storage."objects";
CREATE POLICY "listing_photos_public_read" ON storage."objects" AS PERMISSIVE FOR SELECT TO public
  USING ((bucket_id = 'listing-photos'::text));
DROP POLICY IF EXISTS "market_raw_admin_read" ON storage."objects";
CREATE POLICY "market_raw_admin_read" ON storage."objects" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (((bucket_id = 'market-raw'::text) AND wassell_is_admin(( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "market_raw_uploader_insert" ON storage."objects";
CREATE POLICY "market_raw_uploader_insert" ON storage."objects" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (((bucket_id = 'market-raw'::text) AND (( SELECT auth.uid() AS uid) = 'a994dfda-1723-481f-9bc7-701843b07d45'::uuid) AND (name ~ '^[a-z][a-z0-9_]{1,31}/[a-f0-9]{64}$'::text)));
DROP POLICY IF EXISTS "marketing_assets_authenticated_delete" ON storage."objects";
CREATE POLICY "marketing_assets_authenticated_delete" ON storage."objects" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING ((bucket_id = 'marketing-assets'::text));
DROP POLICY IF EXISTS "marketing_assets_authenticated_insert" ON storage."objects";
CREATE POLICY "marketing_assets_authenticated_insert" ON storage."objects" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((bucket_id = 'marketing-assets'::text));
DROP POLICY IF EXISTS "marketing_assets_authenticated_update" ON storage."objects";
CREATE POLICY "marketing_assets_authenticated_update" ON storage."objects" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING ((bucket_id = 'marketing-assets'::text))
  WITH CHECK ((bucket_id = 'marketing-assets'::text));
DROP POLICY IF EXISTS "marketing_assets_public_read" ON storage."objects";
CREATE POLICY "marketing_assets_public_read" ON storage."objects" AS PERMISSIVE FOR SELECT TO public
  USING ((bucket_id = 'marketing-assets'::text));
DROP POLICY IF EXISTS "mos_assets_remove" ON storage."objects";
CREATE POLICY "mos_assets_remove" ON storage."objects" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (((bucket_id = 'marketing-assets'::text) AND (name ~~ 'mos/%'::text) AND wassell_mos_can('manage_assets'::text)));
DROP POLICY IF EXISTS "mos_assets_upload" ON storage."objects";
CREATE POLICY "mos_assets_upload" ON storage."objects" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (((bucket_id = 'marketing-assets'::text) AND (name ~~ 'mos/%'::text) AND wassell_mos_can('manage_assets'::text)));
DROP POLICY IF EXISTS "objects_public_marketing_read" ON storage."objects";
CREATE POLICY "objects_public_marketing_read" ON storage."objects" AS PERMISSIVE FOR SELECT TO "anon"
  USING (((bucket_id = 'wassel-files'::text) AND wassell_object_is_public_marketing(bucket_id, name)));
DROP POLICY IF EXISTS "wassel_decks_delete_own" ON storage."objects";
CREATE POLICY "wassel_decks_delete_own" ON storage."objects" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (((bucket_id = 'wassel-decks'::text) AND ((storage.foldername(name))[1] = ( SELECT (auth.uid())::text AS uid))));
DROP POLICY IF EXISTS "wassel_decks_insert_own" ON storage."objects";
CREATE POLICY "wassel_decks_insert_own" ON storage."objects" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (((bucket_id = 'wassel-decks'::text) AND ((storage.foldername(name))[1] = ( SELECT (auth.uid())::text AS uid))));
DROP POLICY IF EXISTS "wassel_decks_select_own" ON storage."objects";
CREATE POLICY "wassel_decks_select_own" ON storage."objects" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (((bucket_id = 'wassel-decks'::text) AND ((storage.foldername(name))[1] = ( SELECT (auth.uid())::text AS uid))));
DROP POLICY IF EXISTS "wassel_decks_update_own" ON storage."objects";
CREATE POLICY "wassel_decks_update_own" ON storage."objects" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (((bucket_id = 'wassel-decks'::text) AND ((storage.foldername(name))[1] = ( SELECT (auth.uid())::text AS uid))))
  WITH CHECK (((bucket_id = 'wassel-decks'::text) AND ((storage.foldername(name))[1] = ( SELECT (auth.uid())::text AS uid))));
DROP POLICY IF EXISTS "wassel_files_delete_own" ON storage."objects";
CREATE POLICY "wassel_files_delete_own" ON storage."objects" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (((bucket_id = 'wassel-files'::text) AND ((storage.foldername(name))[1] = ( SELECT (auth.uid())::text AS uid))));
DROP POLICY IF EXISTS "wassel_files_insert_own" ON storage."objects";
CREATE POLICY "wassel_files_insert_own" ON storage."objects" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (((bucket_id = 'wassel-files'::text) AND ((storage.foldername(name))[1] = ( SELECT (auth.uid())::text AS uid))));
DROP POLICY IF EXISTS "wassel_files_select_own" ON storage."objects";
CREATE POLICY "wassel_files_select_own" ON storage."objects" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (((bucket_id = 'wassel-files'::text) AND ((storage.foldername(name))[1] = ( SELECT (auth.uid())::text AS uid))));
DROP POLICY IF EXISTS "wassel_files_update_own" ON storage."objects";
CREATE POLICY "wassel_files_update_own" ON storage."objects" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (((bucket_id = 'wassel-files'::text) AND ((storage.foldername(name))[1] = ( SELECT (auth.uid())::text AS uid))))
  WITH CHECK (((bucket_id = 'wassel-files'::text) AND ((storage.foldername(name))[1] = ( SELECT (auth.uid())::text AS uid))));
DROP POLICY IF EXISTS "wassel_migrations_delete_own" ON storage."objects";
CREATE POLICY "wassel_migrations_delete_own" ON storage."objects" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (((bucket_id = 'wassel-migrations'::text) AND ((storage.foldername(name))[1] = ( SELECT (auth.uid())::text AS uid))));
DROP POLICY IF EXISTS "wassel_migrations_insert_own" ON storage."objects";
CREATE POLICY "wassel_migrations_insert_own" ON storage."objects" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (((bucket_id = 'wassel-migrations'::text) AND ((storage.foldername(name))[1] = ( SELECT (auth.uid())::text AS uid))));
DROP POLICY IF EXISTS "wassel_migrations_select_own" ON storage."objects";
CREATE POLICY "wassel_migrations_select_own" ON storage."objects" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (((bucket_id = 'wassel-migrations'::text) AND ((storage.foldername(name))[1] = ( SELECT (auth.uid())::text AS uid))));

-- realtime publication membership
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='call_logs') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."call_logs"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='call_result_suggestions') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."call_result_suggestions"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='chat_messages') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."chat_messages"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='chat_outcome_suggestions') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."chat_outcome_suggestions"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='claude_jobs') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."claude_jobs"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='model_groups') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."model_groups"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='model_views') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."model_views"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='models') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."models"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='notifications') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."notifications"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='portal_registration_jobs') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."portal_registration_jobs"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='profiles') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."profiles"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='records') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."records"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='roles') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."roles"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='users') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."users"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='wa_agent_questions') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."wa_agent_questions"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='webhook_payloads') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."webhook_payloads"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='workflow_capture_models') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."workflow_capture_models"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='workflow_groups') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."workflow_groups"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='workflow_runs') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."workflow_runs"';
  END IF;
END
$pub$;
DO $pub$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='workflows') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public."workflows"';
  END IF;
END
$pub$;

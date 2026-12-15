-- WhatsApp workspace step 3, lines: the business profile customers see on an official number (photo, about,
-- description, address, email, websites, category), read and saved through Meta in the WhatsApp workspace
-- (docs/whatsapp/workspace.md "Business profile"). The profile lives at Meta; nothing of it is stored here.
-- One new permission, `whatsapp.lines.profile`, seeded to the roles that connect official numbers
-- (`whatsapp.official.connect`) when the key is first added, so the release changes no one's access to anything that
-- existed and a replay never gives back a grant the owner took away. No company data. Replayable.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $profile$
BEGIN
  IF EXISTS (SELECT 1 FROM public.app_permission_catalog WHERE key = 'whatsapp.lines.profile') THEN
    RETURN;
  END IF;
  INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
    ('whatsapp.lines.profile', 'whatsapp', false, false, 'Edit the business profile customers see on an official number',
     'تعديل ملف النشاط الذي يراه العملاء على الرقم الرسمي', 25);
  -- The plan opens it with the official numbers, as it opens connecting one.
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_permission_catalog' AND column_name = 'module') THEN
    EXECUTE $sql$UPDATE public.app_permission_catalog n SET module = o.module
      FROM public.app_permission_catalog o
     WHERE n.key = 'whatsapp.lines.profile' AND o.key = 'whatsapp.official.connect'$sql$;
  END IF;
  -- Whoever connects official numbers also edits what customers see on them.
  INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
  SELECT rp.role_id, 'whatsapp.lines.profile', 'all' FROM public.app_workspace_role_permissions rp
   WHERE rp.permission_key = 'whatsapp.official.connect'
  ON CONFLICT (role_id, permission_key) DO NOTHING;
END $profile$;

NOTIFY pgrst, 'reload schema';
COMMIT;

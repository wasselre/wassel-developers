-- Property management: "Read files with AI" in Import (owner brief, 6 Dec 2026; docs/property-management.md, "Import").
--
-- * A new key, pm.import.ai: may ask the AI to map a messy CSV or Excel file's columns to the import's
--   fields. It is granted to every role that holds pm.import today (the Manager included), with the same
--   scope, and is otherwise given in Roles like any key. The mapped rows still go through
--   app_pm_import_preview and app_pm_import_apply, so pm.import still decides what is written.
-- * app_pm_import_ai_enabled(): true only while the company's AI file reading switch is on
--   (app_reader_settings.is_enabled, the same switch the Projects & Inventory reader uses) and the caller
--   holds pm.import.ai. /api/projects-reader reads it under the caller's own access before any model call.
--
-- Additive: one catalogue row, its grants and one read function. No company data changes.
BEGIN;

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('pm.import.ai', 'property', false, false, 'Read import files with AI (map a file''s columns)', 'قراءة ملفات الاستيراد بالذكاء الاصطناعي (مطابقة أعمدة الملف)', 91)
ON CONFLICT (key) DO NOTHING;

-- Granted where pm.import is: the Manager and any role a company gave pm.import to.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT p.role_id, 'pm.import.ai', p.scope
  FROM public.app_workspace_role_permissions p
 WHERE p.permission_key = 'pm.import'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- A Manager role always holds every key, even where pm.import was taken away.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, 'pm.import.ai', 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
 WHERE r.key = 'manager'
ON CONFLICT (role_id, permission_key) DO NOTHING;

/** True only while the company has AI file reading on and the caller may read import files with it. */
CREATE FUNCTION public.app_pm_import_ai_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
  SELECT coalesce((SELECT is_enabled FROM public.app_reader_settings WHERE id), false)
     AND app_private.pm_holds('pm.import.ai')
$$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION public.app_pm_import_ai_enabled() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_import_ai_enabled() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

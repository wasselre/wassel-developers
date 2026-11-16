-- B16 LinkedIn comments read permission.
-- Backward compatible: adds one Marketing permission and seeds it from performance.view.
-- Idempotent: every insert uses ON CONFLICT DO NOTHING. No company data.
-- TEST has applied migrations up to 20261116700000; this file is numbered in the marketing range
-- after 20261116300100 and is not applied by this branch.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('performance.comments', 'marketing', false, false, 'Read post comments', 'قراءة تعليقات المنشورات', 31)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'performance.comments', rp.scope
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
 WHERE rp.permission_key = 'performance.view'
ON CONFLICT (role_id, permission_key) DO NOTHING;

NOTIFY pgrst, 'reload schema';
COMMIT;

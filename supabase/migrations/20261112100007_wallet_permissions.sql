BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('billing.view', 'technical', false, false, 'See the plan, wallet and usage', 'عرض الباقة والمحفظة والاستخدام', 100),
  ('billing.manage', 'technical', false, false, 'Set wallet warnings and spending alarms', 'ضبط تنبيهات المحفظة وحدود الصرف', 101),
  ('billing.pay', 'technical', false, false, 'Top up the wallet and pay', 'شحن المحفظة والدفع', 102),
  ('billing.subscriptions_manage', 'technical', false, false, 'Add or cancel paid add-ons', 'إضافة الخدمات المدفوعة أو إلغاؤها', 103),
  ('billing.statements_view', 'technical', false, false, 'See statements and invoices', 'عرض كشوف الحساب والفواتير', 104),
  ('storage.usage_view', 'technical', false, false, 'See storage use', 'عرض استخدام التخزين', 105)
ON CONFLICT (key) DO NOTHING;

WITH follows(held, added) AS (VALUES
  ('ai.usage_view', 'billing.view'), ('ai.usage_manage', 'billing.view'),
  ('ai.usage_manage', 'billing.manage'),
  ('ai.billing_pay', 'billing.pay'),
  ('ai.usage_manage', 'billing.subscriptions_manage'),
  ('ai.usage_view', 'billing.statements_view'), ('ai.usage_manage', 'billing.statements_view'),
  ('ai.usage_view', 'storage.usage_view'), ('ai.usage_manage', 'storage.usage_view'))
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, f.added, 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'technical'
  JOIN follows f ON f.held = rp.permission_key
ON CONFLICT (role_id, permission_key) DO NOTHING;

NOTIFY pgrst, 'reload schema';
COMMIT;

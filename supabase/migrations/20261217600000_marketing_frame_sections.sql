-- Marketing becomes one bar of seven sections (owner, 15 December 2026; research/marketing-product/APPROVED-STRUCTURE.md):
-- «الرئيسية», «الخطط», «الحملات», «المحتوى», «التفاعل», «السوق» and «النتائج», plus the settings gear. Every section
-- and every view inside one opens with its own permission (AGENTS.md "Access comes from workspace roles"), read by
-- PAGE_GRANTS in src/lib/access/pages.ts.
--
-- Views that already existed and shared a key now have their own, seeded to every role that opened them before, so
-- this release changes no one's access; the owner switches each per role afterwards:
--   content.calendar_view, content.publishing_view, content.accounts_view  ← content.view or publishing.schedule
--                                                                            (the old marketing_social page)
--   studio.brand_view                                                     ← studio.view (Brand sat behind the writer)
--   performance.posts_view                                                ← performance.view (post results)
-- The three new sections are empty until their area sessions fill them; their keys go to the roles that do the work
-- they will hold (coordinator decision, owner may reverse):
--   plans.view       ← content.view, content.plan, campaigns.view or campaigns.manage
--   engagement.view  ← content.view or publishing.schedule (the people who run the accounts)
--   market_watch.view      ← performance.view (competitor watch's key) or campaigns.view
-- The data behind each page keeps its own checks: these keys open the pages, they read nothing by themselves.
-- Only rows are added: no key, grant or function is removed or changed. Replayed on a blank database, the keys follow
-- the roles the chain has seeded by then (the default «عضو» role included).
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('plans.view', 'marketing', false, false, 'Open Plans: annual, launch, seasonal and monthly marketing plans', 'فتح «الخطط»: خطط التسويق السنوية، وخطط إطلاق المشاريع، والموسمية، والشهرية', 5),
  ('engagement.view', 'marketing', false, false, 'Open Engagement: comments and messages from the connected accounts', 'فتح «التفاعل»: التعليقات والرسائل من الحسابات المتصلة', 6),
  ('market_watch.view', 'marketing', false, false, 'Open Market: competitors and opportunities', 'فتح «السوق»: المنافسون والفرص', 7),
  ('content.calendar_view', 'marketing', false, false, 'Open the content calendar', 'فتح تقويم المحتوى', 12),
  ('content.publishing_view', 'marketing', false, false, 'Open the publishing list', 'فتح قائمة النشر', 13),
  ('content.accounts_view', 'marketing', false, false, 'Open the publishing accounts and their state', 'فتح حسابات النشر وحالتها', 14),
  ('studio.brand_view', 'marketing', false, false, 'Open the brand page (changing it needs its own permission)', 'فتح صفحة الهوية (تعديلها له صلاحية خاصة)', 38),
  ('performance.posts_view', 'marketing', false, false, 'Open post results', 'فتح نتائج المنشورات', 32)
ON CONFLICT (key) DO NOTHING;

WITH follows(held, added) AS (VALUES
  ('content.view', 'content.calendar_view'), ('publishing.schedule', 'content.calendar_view'),
  ('content.view', 'content.publishing_view'), ('publishing.schedule', 'content.publishing_view'),
  ('content.view', 'content.accounts_view'), ('publishing.schedule', 'content.accounts_view'),
  ('studio.view', 'studio.brand_view'),
  ('performance.view', 'performance.posts_view'),
  ('content.view', 'plans.view'), ('content.plan', 'plans.view'), ('campaigns.view', 'plans.view'), ('campaigns.manage', 'plans.view'),
  ('content.view', 'engagement.view'), ('publishing.schedule', 'engagement.view'),
  ('performance.view', 'market_watch.view'), ('campaigns.view', 'market_watch.view'))
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, f.added, 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
  JOIN follows f ON f.held = rp.permission_key
 WHERE rp.scope IS DISTINCT FROM 'none'
ON CONFLICT (role_id, permission_key) DO NOTHING;

NOTIFY pgrst, 'reload schema';
COMMIT;

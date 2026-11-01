-- Marketing becomes three sections: Paid ads, Social and Studio (Phase 6).
--
-- Every new thing gets its own permission, shown in the workspace's Roles tab:
--   campaigns.activate   turning anything on at Meta: this starts spending
--   campaigns.budget     changing a budget at Meta
--   publishing.publish   handing a scheduled post to the publishing service
--   studio.view / .make / .approve / .brand   the writer and the brand
--
-- campaigns.view, .manage, .push, performance.view, content.view, .plan,
-- publishing.schedule and assets.library already exist and keep their holders.
--
-- Seeding is what keeps this release from taking anything away: a role gets the
-- new key when it already holds the key that opened the same work. The two keys
-- that spend money go to the roles that already run Meta (campaigns.push), since
-- nobody below them could reach these actions before. System owners pass every
-- check. The owner changes all of it per role afterwards.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('campaigns.activate', 'marketing', false, true, 'Turn ads on at Meta (this spends money)', 'تشغيل الإعلانات على ميتا (يبدأ الإنفاق)', 29),
  ('campaigns.budget', 'marketing', false, true, 'Change a budget at Meta (this spends money)', 'تغيير الميزانية على ميتا (يغيّر الإنفاق)', 29),
  ('publishing.publish', 'marketing', false, true, 'Send a scheduled post to the publishing service', 'إرسال المنشور المجدول إلى خدمة النشر', 26),
  ('studio.view', 'marketing', false, false, 'Open the Studio: writing profiles, cards and brand', 'فتح الاستوديو: ملفات الكتابة والبطاقات والهوية', 34),
  ('studio.make', 'marketing', false, false, 'Write with the AI: briefs, cards and new profiles', 'الكتابة بالذكاء الاصطناعي: الموجزات والبطاقات والملفات الجديدة', 35),
  ('studio.approve', 'marketing', false, false, 'Approve writing profiles and written words', 'اعتماد ملفات الكتابة والكلمات المكتوبة', 36),
  ('studio.brand', 'marketing', false, false, 'Edit the brand the writer uses', 'تعديل الهوية التي يكتب بها الكاتب', 37)
ON CONFLICT (key) DO NOTHING;

-- campaigns.push now also pauses and renames at Meta. Neither spends money.
UPDATE public.app_permission_catalog
   SET label_en = 'Create, rename and pause at Meta (never spends)',
       label_ar = 'الإنشاء والتسمية والإيقاف على ميتا (دون إنفاق)'
 WHERE key = 'campaigns.push';

WITH follows(held, added) AS (VALUES
  ('campaigns.push', 'campaigns.activate'),
  ('campaigns.push', 'campaigns.budget'),
  ('publishing.schedule', 'publishing.publish'),
  ('content.view', 'studio.view'),
  ('content.plan', 'studio.make'),
  ('content.override', 'studio.approve'),
  ('workspace.settings.manage', 'studio.brand'))
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT r.id, f.added, 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
  JOIN public.app_workspace_role_permissions p ON p.role_id = r.id
  JOIN follows f ON f.held = p.permission_key
ON CONFLICT DO NOTHING;

-- Content writers write: the template role keeps doing its job in the Studio.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, 'studio.make', 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
 WHERE r.key = 'content_writer'
ON CONFLICT DO NOTHING;

COMMIT;

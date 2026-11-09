-- Shared groundwork, fixes from its first independent review (2026-11-09; docs/shared-groundwork.md).
--
-- * Order: the Website workspace already sat at 35, so Legal tied with it and Settings could
--   list the two either way. Legal and HR move to 36 and 37; nothing else moves.
-- * Words: the four party permissions now say everything they open. The list is called
--   «الأطراف الخارجية» / "outside parties" in all four, the supplier manager edits every
--   party's names, numbers and contact (not only trade details), and the bank key shows full
--   account numbers and, while Procurement is off, edits parties too.
--
-- Data only: no table, function or permission changes, and no role gains or loses a key.
BEGIN;
SET LOCAL lock_timeout = '5s';

UPDATE public.app_workspace_kinds SET sort = 36 WHERE kind = 'legal' AND sort = 35;
UPDATE public.app_workspace_kinds SET sort = 37 WHERE kind = 'hr' AND sort = 36;

UPDATE public.app_permission_catalog AS c SET label_en = v.en, label_ar = v.ar
  FROM (VALUES
    ('procurement.suppliers.view', 'See the shared list of outside parties (suppliers and payees)',
     'عرض قائمة الأطراف الخارجية المشتركة (الموردون والمستفيدون)'),
    ('procurement.suppliers.manage', 'Add outside parties and edit their names, numbers, contact and trade details',
     'إضافة الأطراف الخارجية وتعديل أسمائها وأرقامها وبيانات التواصل والبيانات التجارية'),
    ('finance.payees.view', 'See outside parties and whether their bank details are verified, with account numbers hidden',
     'عرض الأطراف الخارجية وحالة التحقق من حساباتها البنكية دون إظهار أرقام الحسابات'),
    ('finance.payees.bank', 'See full bank details, add and verify them, and edit outside parties while Procurement is off',
     'عرض الحسابات البنكية كاملة وإضافتها والتحقق منها، وتعديل الأطراف الخارجية عند إيقاف المشتريات')
  ) AS v(key, en, ar)
 WHERE c.key = v.key;

COMMIT;

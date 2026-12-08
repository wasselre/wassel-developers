import type { MyAccess } from '@/lib/access/types';

/*
 * The home greeting's «عميل جديد» and «متابعة جديدة» show only to someone who may create those records
 * (HomeOverview.tsx HomeGreeting): the record types' own edit keys, read through app_model_grants. Previews
 * whose sample person should see both buttons give that person these keys and the two record types.
 */
export const CREATE_MODELS = [
  { id: 'model-clients', name: 'clients', label_ar: 'العملاء', label_en: 'Clients', schema: { sections: [] } },
  { id: 'model-followups', name: 'followups', label_ar: 'المتابعات', label_en: 'Follow-ups', schema: { sections: [] } },
];

const GRANTS: MyAccess['model_grants'] = [
  { model: 'clients', kind: 'sales', view: 'clients.view', edit: 'clients.edit', delete: 'clients.delete', hidden: false, guarded: {} },
  { model: 'followups', kind: 'sales', view: 'followups.view', edit: 'followups.view', delete: 'followups.delete', hidden: false, guarded: {} },
] as MyAccess['model_grants'];

/** The same access with the clients and follow-ups create keys added to its Sales workspace (one is added if missing). */
export function withCreateKeys(access: MyAccess): MyAccess {
  const keys = { 'clients.view': 'all', 'clients.edit': 'all', 'followups.view': 'all' } as const;
  const hasSales = access.workspaces.some((w) => w.kind === 'sales');
  const workspaces = hasSales
    ? access.workspaces.map((w) => (w.kind === 'sales' ? { ...w, permissions: { ...keys, ...w.permissions } } : w))
    : [...access.workspaces, { id: 'sales-create-preview', kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات', member: true, can_configure: false, permissions: { ...keys } }];
  return { ...access, model_grants: [...access.model_grants.filter((g) => g.model !== 'clients' && g.model !== 'followups'), ...GRANTS], workspaces } as MyAccess;
}

/** A sample person the permission layer resolves: active, on a non-admin profile. */
export const previewPerson = (id: string) => ({ id, name_ar: 'شخص تجريبي', name_en: 'Sample person', profile_id: 'create-keys-preview', is_active: true });
export const PREVIEW_PROFILE = { id: 'create-keys-preview', name: 'Sample profile', label_ar: 'ملف تجريبي', label_en: 'Sample profile', is_admin: false, permissions: {}, page_access: {}, model_permissions: [] };

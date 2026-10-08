import { describe, expect, it } from 'vitest';
import { buildWorkspaceProfile } from './workspaceProfile';
import type { AppModel, Profile } from '@/types';
import type { MyAccess } from './types';

const base = { id: 'team', label_ar: 'عضو الفريق', label_en: 'Team member', model_permissions: [], is_system: true, is_admin: false } as Profile;
const model = (id: string, name: string) => ({ id, name }) as AppModel;
const models = [model('m1', 'clients'), model('m2', 'all_projects'), model('m3', 'chats'), model('m4', 'invoices')];
const access = (kind: 'sales' | 'inventory', permissions: Record<string, 'own' | 'all'>): MyAccess => ({
  user_id: 'u', is_owner: false,
  workspaces: [
    { id: 's', kind: 'sales', name_en: '', name_ar: '', member: kind === 'sales', can_configure: false, permissions: kind === 'sales' ? permissions : {} },
    { id: 'i', kind: 'inventory', name_en: '', name_ar: '', member: true, can_configure: false, permissions: kind === 'inventory' ? permissions : { 'projects.view': 'all' } },
  ],
});

describe('buildWorkspaceProfile', () => {
  it('gives an agent their sales record types and read-only projects, nothing else', () => {
    const p = buildWorkspaceProfile(access('sales', { 'clients.view': 'own', 'clients.edit': 'own', 'conversations.view': 'own' }), base, models);
    expect(p.is_admin).toBe(false);
    const byModel = Object.fromEntries(p.model_permissions.map((m) => [m.model_id, m.permissions]));
    expect(byModel.m1).toEqual(['view', 'create', 'edit']);
    expect(byModel.m2).toEqual(['view']);
    expect(byModel.m3).toEqual(['view']);
    expect(byModel.m4).toBeUndefined();
    expect(p.page_access?.sales_workspace).toBe(true);
    expect(p.page_access?.project_finder).toBe(true);
    expect(p.page_access?.marketing_management).toBe(false);
  });
  it('makes system owners administrators', () => {
    expect(buildWorkspaceProfile({ user_id: 'u', is_owner: true, workspaces: [] }, base, models).is_admin).toBe(true);
  });
});

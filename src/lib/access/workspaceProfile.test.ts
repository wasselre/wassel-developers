import { describe, expect, it } from 'vitest';
import { buildWorkspaceProfile, modelGrantFor } from './workspaceProfile';
import { workspacePageGrant } from './pages';
import type { AppModel, Profile } from '@/types';
import type { ModelGrant, MyAccess } from './types';

const base = { id: 'team', label_ar: 'عضو الفريق', label_en: 'Team member', model_permissions: [], is_system: true, is_admin: false } as Profile;
const model = (id: string, name: string, fields: string[] = []) => ({
  id, name, schema: { sections: [{ fields: fields.map((f) => ({ id: `field-${f}`, name: f })) }] },
}) as unknown as AppModel;
const models = [model('m1', 'clients'), model('m2', 'units', ['total_price', 'unit_number']), model('m3', 'chats'), model('m4', 'invoices'), model('m5', 'decks')];

const grant = (name: string, kind: string, view: string | null, edit: string | null, del: string | null, guarded: Record<string, string[]> = {}, hidden = false): ModelGrant =>
  ({ model: name, kind, view, edit, delete: del, hidden, guarded });
const model_grants = [
  grant('clients', 'sales', 'clients.view', 'clients.edit', 'clients.delete'),
  grant('chats', 'sales', 'conversations.view', 'conversations.send', null),
  grant('units', 'inventory', 'projects.view', 'projects.edit', 'projects.delete', { 'prices.edit': ['total_price'] }),
  grant('decks', 'technical', null, null, null, {}, true),
];
const access = (kind: 'sales' | 'inventory', permissions: Record<string, 'own' | 'all'>): MyAccess => ({
  user_id: 'u', is_owner: false, kinds: [], model_grants,
  workspaces: [
    { id: 's', kind: 'sales', name_en: '', name_ar: '', member: kind === 'sales', can_configure: false, permissions: kind === 'sales' ? permissions : {} },
    { id: 'i', kind: 'inventory', name_en: '', name_ar: '', member: true, can_configure: false, permissions: kind === 'inventory' ? permissions : { 'projects.view': 'all' } },
  ],
});
const byModel = (me: MyAccess) => Object.fromEntries(buildWorkspaceProfile(me, base, models).model_permissions.map((m) => [m.model_id, m]));

describe('buildWorkspaceProfile', () => {
  it('gives an agent their sales record types and read-only projects, nothing else', () => {
    const p = buildWorkspaceProfile(access('sales', { 'clients.view': 'own', 'clients.edit': 'own', 'conversations.view': 'own' }), base, models);
    expect(p.is_admin).toBe(false);
    const permissions = Object.fromEntries(p.model_permissions.map((m) => [m.model_id, m.permissions]));
    expect(permissions.m1).toEqual(['view', 'create', 'edit']);
    expect(permissions.m2).toEqual(['view']);
    expect(permissions.m3).toEqual(['view']);
    expect(permissions.m4).toBeUndefined();
    expect(p.page_access?.sales_workspace).toBe(true);
    expect(p.page_access?.project_finder).toBe(true);
    expect(p.page_access?.marketing_management).toBe(false);
  });
  it('gives delete only with the delete key', () => {
    const me = access('sales', { 'clients.view': 'all', 'clients.edit': 'all', 'clients.delete': 'team' });
    expect(byModel(me).m1?.permissions).toEqual(['view', 'create', 'edit', 'delete']);
  });
  it('opens import and export with the workspace keys', () => {
    const me = access('sales', { 'clients.view': 'all', 'records.export': 'all' });
    expect(byModel(me).m1?.permissions).toEqual(['view', 'export']);
  });
  it('gives a model with no keys or no grant to nobody but owners', () => {
    const me = access('sales', { 'clients.view': 'all' });
    expect(byModel(me).m5).toBeUndefined();
    expect(byModel(me).m4).toBeUndefined();
    expect(buildWorkspaceProfile({ ...me, is_owner: true }, base, models).is_admin).toBe(true);
  });
  it('shows a guarded field read-only without its key', () => {
    const without = byModel(access('inventory', { 'projects.view': 'all', 'projects.edit': 'all' }));
    expect(without.m2?.field_permissions).toEqual({ 'field-total_price': 'readonly' });
    const holding = byModel(access('inventory', { 'projects.view': 'all', 'projects.edit': 'all', 'prices.edit': 'all' }));
    expect(holding.m2?.field_permissions).toBeUndefined();
  });
  it('makes system owners administrators', () => {
    expect(buildWorkspaceProfile({ user_id: 'u', is_owner: true, kinds: [], model_grants: [], workspaces: [] }, base, models).is_admin).toBe(true);
  });
  it('reads the grants the server sent, and has none before they arrive', () => {
    expect(modelGrantFor(access('sales', {}), 'decks')?.hidden).toBe(true);
    expect(modelGrantFor(null, 'decks')).toBeUndefined();
  });
});

describe('workspacePageGrant', () => {
  it('opens the Deals tab with deals.view, not clients.view', () => {
    expect(workspacePageGrant(access('sales', { 'clients.view': 'all' }), 'sw_deals')).toBe(false);
    expect(workspacePageGrant(access('sales', { 'deals.view': 'own' }), 'sw_deals')).toBe(true);
  });
  it('opens a settings page with its own key, not with an owner flag', () => {
    const me = access('sales', {});
    expect(workspacePageGrant(me, 'settings_audit_log')).toBe(false);
    me.workspaces.push({ id: 't', kind: 'technical', name_en: '', name_ar: '', member: true, can_configure: false, permissions: { 'audit.view': 'all' } });
    expect(workspacePageGrant(me, 'settings_audit_log')).toBe(true);
    expect(workspacePageGrant(me, 'settings_menu')).toBe(false);
    expect(workspacePageGrant({ ...me, is_owner: true }, 'settings_menu')).toBe(true);
  });
  it('opens Team & Access for whoever may configure a workspace', () => {
    const me = access('sales', {});
    expect(workspacePageGrant(me, 'settings_team')).toBe(false);
    me.workspaces[0]!.can_configure = true;
    expect(workspacePageGrant(me, 'settings_team')).toBe(true);
  });
  it('opens Get started for a workspace viewer or a company-level action', () => {
    const me = access('sales', {});
    expect(workspacePageGrant(me, 'setup')).toBe(false);
    me.workspaces[1]!.permissions['setup.view'] = 'own';
    expect(workspacePageGrant(me, 'setup')).toBe(true);
    const company = access('sales', {});
    company.workspaces.push({ id: 't', kind: 'technical', name_en: '', name_ar: '', member: true, can_configure: false, permissions: { 'company.profile.manage': 'all' } });
    expect(workspacePageGrant(company, 'setup')).toBe(true);
  });
  it('never opens an unknown page', () => {
    expect(workspacePageGrant({ ...access('sales', {}), is_owner: true }, 'made_up')).toBe(false);
  });
});

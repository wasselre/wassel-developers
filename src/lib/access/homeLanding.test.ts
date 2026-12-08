import { describe, expect, it } from 'vitest';
import { ownWorkspaceLanding } from './homeLanding';
import { roleFacts } from './fieldRep';
import type { MyAccess, MyWorkspace } from './types';

// The shape TEST gives the property contracts officer (8 Dec 2026): a role of their own in Property
// only, and every workspace's default role, which reaches everyone, granting a few keys elsewhere.
const ws = (id: string, kind: string, permissions: MyWorkspace['permissions'] = {}): MyWorkspace =>
  ({ id, kind, name_en: kind, name_ar: kind, member: true, can_configure: false, permissions });
const defaults: MyWorkspace[] = [
  ws('ws-sales', 'sales', { 'clients.view': 'own', 'followups.view': 'own', 'deals.view': 'own', 'conversations.view': 'own' }),
  ws('ws-marketing', 'marketing', { 'content.view': 'own', 'overview.view': 'all' }),
  ws('ws-inventory', 'inventory', { 'projects.view': 'all' }),
  ws('ws-legal', 'legal', { 'legal.today.view': 'all', 'legal.requests.create': 'all' }),
  ws('ws-hr', 'hr'),
];
const access = (extra: MyWorkspace[], patch: Partial<MyAccess> = {}): MyAccess =>
  ({ user_id: 'u', is_owner: false, kinds: [], model_grants: [], workspaces: [...defaults, ...extra], ...patch });
const contractsOfficer = access([ws('ws-property', 'property', { 'pm.properties.view': 'all', 'pm.agreements.view': 'all', 'pm.requests.view': 'all' })]);

describe('ownWorkspaceLanding: where the root opens (coordinator, 2026-12-08)', () => {
  it('opens the one workspace someone holds roles in when they cannot open the dashboards', () => {
    expect(ownWorkspaceLanding({ me: contractsOfficer, workspaces: ['ws-property'] })).toBe('/property-management');
    expect(ownWorkspaceLanding({ me: contractsOfficer, workspaces: ['ws-legal'] })).toBe('/legal');
  });

  it('keeps the home page for anyone who may open the dashboards', () => {
    const manager = access([ws('ws-property', 'property', { 'pm.properties.view': 'all' })]);
    manager.workspaces[0] = { ...manager.workspaces[0]!, permissions: { ...manager.workspaces[0]!.permissions, 'workspace.reports.view': 'all' } };
    expect(ownWorkspaceLanding({ me: manager, workspaces: ['ws-property'] })).toBeNull();
  });

  it('keeps the home page for roles in several workspaces, in none, and for system owners', () => {
    expect(ownWorkspaceLanding({ me: contractsOfficer, workspaces: ['ws-property', 'ws-sales'] })).toBeNull();
    expect(ownWorkspaceLanding({ me: contractsOfficer, workspaces: [] })).toBeNull();
    expect(ownWorkspaceLanding({ me: { ...contractsOfficer, is_owner: true }, workspaces: ['ws-property'] })).toBeNull();
    expect(ownWorkspaceLanding({ me: null, workspaces: ['ws-property'] })).toBeNull();
  });

  it('never opens a row the person cannot open, and skips rows hidden from the menu', () => {
    // A role of their own in HR that holds no HR key: the HR row does not open, so the home page stays.
    expect(ownWorkspaceLanding({ me: contractsOfficer, workspaces: ['ws-hr'] })).toBeNull();
    expect(ownWorkspaceLanding({ me: contractsOfficer, workspaces: ['ws-property'], canPage: (id) => id !== 'property_management' })).toBeNull();
    // pm_today is a Property page too, but it is hidden from the menu.
    expect(ownWorkspaceLanding({ me: contractsOfficer, workspaces: ['ws-property'], canPage: (id) => id === 'pm_today' })).toBeNull();
  });

  it('opens «My portal» only for a portal account', () => {
    const owner = access([ws('ws-property', 'property', { 'pm.portal.owner': 'own' })]);
    expect(ownWorkspaceLanding({ me: owner, workspaces: ['ws-property'] })).toBe('/property-portal');
  });

  it('a Sales role of one\'s own lands in Sales; the Sales default role alone never does', () => {
    const agent = access([]);
    expect(ownWorkspaceLanding({ me: agent, workspaces: ['ws-sales'] })).toBe('/sales-workspace');
    // The facts come from the person's own roles only: the default role is not a row of theirs.
    expect(roleFacts([], 'ws-sales').workspaces).toEqual([]);
  });
});

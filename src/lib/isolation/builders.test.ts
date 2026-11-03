import { describe, expect, it } from 'vitest';
import { builders } from '../../../config/runtimeBindings.js';
import { canAccessPage, canViewWorkflows } from '@/lib/permissions';
import type { Profile, User } from '@/types';
import { builderKeyClosed, builderPageClosed } from './builders';

const open = { modelBuilderEnabled: true, workflowBuilderEnabled: true };
const modelsOnly = { modelBuilderEnabled: true, workflowBuilderEnabled: false };

const owner = { id: 'u1', profile_id: 'p1', is_active: true } as User;
const admin = { id: 'p1', is_admin: true } as Profile;

describe('the builders', () => {
  it('ship closed for every company', () => {
    expect(builders.modelBuilderEnabled).toBe(false);
    expect(builders.workflowBuilderEnabled).toBe(false);
  });

  it('close their own pages and nothing else', () => {
    for (const page of ['builder', 'settings_menu', 'workflows', 'workflow_runs']) expect(builderPageClosed(page)).toBe(true);
    for (const page of ['settings_team', 'settings_whatsapp', 'company_profile', 'sales_workspace']) expect(builderPageClosed(page)).toBe(false);
  });

  it('close the permissions that open those pages', () => {
    for (const key of ['models.manage', 'custom_models.view', 'workflows.view', 'workflows.manage']) expect(builderKeyClosed(key)).toBe(true);
    for (const key of ['users.manage', 'clients.view', 'workspace.settings.view']) expect(builderKeyClosed(key)).toBe(false);
  });

  it('open one at a time', () => {
    expect(builderPageClosed('builder', modelsOnly)).toBe(false);
    expect(builderPageClosed('workflows', modelsOnly)).toBe(true);
    expect(builderKeyClosed('workflows.manage', open)).toBe(false);
  });

  it('stay shut for a system owner, who passes every other page', () => {
    expect(canAccessPage('u1', [owner], [admin], 'settings_team')).toBe(true);
    for (const page of ['builder', 'settings_menu', 'workflows', 'workflow_runs']) expect(canAccessPage('u1', [owner], [admin], page)).toBe(false);
    expect(canViewWorkflows('u1', [owner], [admin])).toBe(false);
  });

  it('stay shut before anyone has signed in', () => {
    expect(canAccessPage(null, [], [], 'builder')).toBe(false);
    expect(canViewWorkflows(null, [], [])).toBe(false);
  });
});

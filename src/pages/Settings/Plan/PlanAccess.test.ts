import { describe, expect, it } from 'vitest';
import { PAGE_GRANTS, workspacePageGrant } from '@/lib/access/pages';
import type { GrantScope, MyAccess } from '@/lib/access/types';

function access(key?: string): MyAccess {
  const permissions: Record<string, GrantScope> = key ? { [key]: 'all' } : {};
  return {
    user_id: 'test-user', is_owner: false, kinds: [], model_grants: [],
    workspaces: [{ id: 'technical', kind: 'technical', name_en: 'Technical', name_ar: 'التقنية', member: true, can_configure: false, permissions }],
  };
}

describe('Plan page access', () => {
  it.each(['billing.view', 'storage.usage_view', 'billing.statements_view', 'billing.manage'])('opens the Plan page and Settings card with %s', (key) => {
    expect(workspacePageGrant(access(key), 'settings_plan')).toBe(true);
  });

  it('includes the editions tab through the billing.view grant that already opens Plan', () => {
    expect(PAGE_GRANTS.settings_plan_contents).toEqual({ kind: 'technical', key: 'billing.view' });
    expect(workspacePageGrant(access('billing.view'), 'settings_plan_contents')).toBe(true);
    expect(workspacePageGrant(access('billing.view'), 'settings_plan')).toBe(true);
    expect(workspacePageGrant(access('storage.usage_view'), 'settings_plan_contents')).toBe(false);
  });

  it('does not open the page without any Plan grant', () => {
    expect(workspacePageGrant(access(), 'settings_plan')).toBe(false);
  });

  it('keeps each section behind its own permission', () => {
    expect(workspacePageGrant(access('storage.usage_view'), 'settings_plan_usage')).toBe(false);
    expect(workspacePageGrant(access('storage.usage_view'), 'settings_plan_storage')).toBe(true);
    expect(workspacePageGrant(access('billing.statements_view'), 'settings_plan_statements')).toBe(true);
    expect(workspacePageGrant(access('billing.manage'), 'settings_plan_settings')).toBe(true);
  });

  it('has no unused invoice page grant', () => {
    expect(PAGE_GRANTS.settings_plan_invoice).toBeUndefined();
    expect(PAGE_GRANTS.settings_plan_statements).toBeDefined();
  });
});

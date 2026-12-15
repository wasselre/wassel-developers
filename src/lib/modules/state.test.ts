import { beforeEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { canAccessPage } from '@/lib/permissions';
import { workspacePageGrant } from '@/lib/access/pages';
import RequirePageAccess from '@/components/guards/RequirePageAccess';
import i18n from '@/lib/i18n';
import type { MyAccess } from '@/lib/access/types';
import type { Profile, User } from '@/types';
import { filterRoleCatalog, moduleClosed, moduleOn, permissionKeyClosed, setModuleState } from './state';
import { resetModules } from './useModules';
import type { ModuleRow } from './state';

const owner = { id: 'u1', profile_id: 'p1', is_active: true } as User;
const admin = { id: 'p1', is_admin: true } as Profile;
const ownerAccess = { is_owner: true, workspaces: [] } as MyAccess;

function row(key: string, over: Partial<ModuleRow> = {}): ModuleRow {
  return {
    key,
    kind: key === 'core' ? 'core' : key.startsWith('ai_') || key === 'calling' ? 'service' : 'workspace',
    workspace_kind: null,
    name_en: key,
    name_ar: key,
    always_on: key === 'core' || key === 'technical',
    entitled: true,
    source: 'grandfathered',
    paid_until: null,
    on: true,
    ...over,
  };
}

describe('browser module state', () => {
  beforeEach(() => resetModules());

  it('closes nothing before a state answer, or for a missing row', () => {
    expect(moduleClosed('sw_clients')).toBe(false);
    expect(permissionKeyClosed('sales', 'deals.view')).toBe(false);
    setModuleState([row('sales', { on: false })]);
    expect(moduleOn('marketing')).toBe(true);
    expect(moduleClosed('marketing_management')).toBe(false);
  });

  it('opens the WhatsApp workspace only with one of the two WhatsApp products', () => {
    setModuleState([row('whatsapp_line', { entitled: false, on: false }), row('whatsapp_official', { entitled: false, on: false })]);
    expect(moduleClosed('whatsapp_workspace')).toBe(true);
    expect(moduleClosed('whatsapp_lines')).toBe(false);
    setModuleState([row('whatsapp_line', { entitled: false, on: false }), row('whatsapp_official')]);
    expect(moduleClosed('whatsapp_workspace')).toBe(false);
  });

  it('closes a non-entitled module\'s pages and filters its Roles keys', () => {
    setModuleState([
      row('sales', { entitled: false, on: true }),
      row('sales_developer', { entitled: false, on: false }),
      row('calling', { entitled: false, on: false }),
    ]);
    expect(moduleClosed('sw_clients')).toBe(true);
    expect(permissionKeyClosed('sales', 'deals.view')).toBe(true);
    expect(permissionKeyClosed('sales', 'calls.view')).toBe(true);
    const catalog = [
      { workspace_kind: 'sales', key: 'clients.view' },
      { workspace_kind: 'sales', key: 'deals.view' },
      { workspace_kind: 'sales', key: 'calls.view' },
      { workspace_kind: 'technical', key: 'users.manage' },
    ];
    expect(filterRoleCatalog(catalog)).toEqual([catalog[3]]);
  });

  it('ignores the company workspace switch when the entitlement is current', () => {
    setModuleState([row('sales', { entitled: true, on: false })]);
    expect(moduleOn('sales')).toBe(true);
    expect(moduleClosed('sw_clients')).toBe(false);
    expect(permissionKeyClosed('sales', 'deals.view')).toBe(false);
  });

  it('keeps always-on modules open even with a contradictory row', () => {
    setModuleState([
      row('core', { entitled: false, paid_until: '2026-01-01T00:00:00Z', on: false }),
      row('technical', { entitled: false, paid_until: '2026-01-01T00:00:00Z', on: false }),
    ]);
    expect(moduleOn('core')).toBe(true);
    expect(moduleOn('technical')).toBe(true);
    expect(moduleClosed('settings_team')).toBe(false);
    expect(moduleClosed('settings_plan_contents')).toBe(false);
  });

  it('closes an expired module even when its effective on answer is true', () => {
    setModuleState([row('sales', { paid_until: '2026-01-01T00:00:00Z', on: true })]);
    expect(moduleOn('sales')).toBe(false);
    expect(moduleClosed('sw_clients')).toBe(true);
  });

  it('applies the module gate before admin and system-owner access', () => {
    expect(canAccessPage('u1', [owner], [admin], 'sw_clients')).toBe(true);
    expect(workspacePageGrant(ownerAccess, 'sw_clients')).toBe(true);
    setModuleState([row('sales', { entitled: false, on: true })]);
    expect(canAccessPage('u1', [owner], [admin], 'sw_clients')).toBe(false);
    expect(canAccessPage(null, [], [], 'sw_clients')).toBe(false);
    expect(workspacePageGrant(ownerAccess, 'sw_clients')).toBe(false);
  });

  it('renders the named module-denial page instead of the protected page or a plan link', async () => {
    setModuleState([row('sales', { entitled: false, on: true })]);
    await i18n.changeLanguage('en');
    const guard = () => createElement(
      MemoryRouter,
      null,
      createElement(RequirePageAccess, { pageId: 'sw_clients' }, createElement('div', null, 'protected sales page')),
    );
    const english = renderToStaticMarkup(guard());
    expect(english).toContain('Sales isn&#x27;t in your company&#x27;s plan.');
    expect(english).toContain('Ask your company&#x27;s system owner to contact Wassel to add it.');
    expect(english).toContain('Back to home');
    expect(english).toContain('href="/"');
    expect(english).not.toContain('<main');
    expect(english).not.toContain('protected sales page');
    expect(english).not.toContain('/settings/plan');
    await i18n.changeLanguage('ar');
    expect(renderToStaticMarkup(guard())).toContain('لا تشمل باقة شركتك المبيعات.');
  });

  it('shows the end date and renewal wording for an expired entitlement', async () => {
    setModuleState([row('sales', { paid_until: '2020-01-15T12:00:00Z', on: true })]);
    await i18n.changeLanguage('en');
    const guard = createElement(
      MemoryRouter,
      null,
      createElement(RequirePageAccess, { pageId: 'sw_clients' }, createElement('div', null, 'protected sales page')),
    );
    const english = renderToStaticMarkup(guard);
    expect(english).toContain('Your company&#x27;s Sales add-on ended on 15 January 2020.');
    expect(english).toContain('Ask your company&#x27;s system owner to contact Wassel to renew it.');
    expect(english).toContain('Back to home');
    await i18n.changeLanguage('ar');
    const arabic = renderToStaticMarkup(guard);
    expect(arabic).toContain('انتهى اشتراك شركتك في المبيعات بتاريخ 15 يناير 2020.');
    expect(arabic).toContain('اطلب من مالك النظام في شركتك التواصل مع وصل لتجديدها.');
    expect(arabic).not.toMatch(/[٠-٩]/);
  });
});

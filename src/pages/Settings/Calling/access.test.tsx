import { act, create } from 'react-test-renderer';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import RequireConfigAccess from '@/components/guards/RequireConfigAccess';
import type { MyAccess } from '@/lib/access/types';
import { PAGE_GRANTS, workspacePageGrant } from '@/lib/access/pages';

const gates = vi.hoisted(() => ({ allowed: false, service: false }));
vi.mock('@/hooks/usePermission', () => ({ useCanAccessPage: () => gates.allowed }));
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/telephony/connection' && gates.service }));
vi.mock('@/lib/auth', () => ({ isAuthAvailable: () => false }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/stores/appStore', () => ({
  useAppStore: <T,>(selector: (state: { initialized: boolean; configFromDevice: boolean; addToast: () => void }) => T) => selector({ initialized: true, configFromDevice: false, addToast: () => undefined }),
}));
vi.mock('@/lib/access/useAccess', async () => {
  const actual = await vi.importActual<typeof import('@/lib/access/useAccess')>('@/lib/access/useAccess');
  return { ...actual, useAccessStore: <T,>(selector: (state: { status: string }) => T) => selector({ status: 'ready' }) };
});
vi.mock('./CallingPage', () => ({ default: () => <div>Calling page</div> }));
import CallingRoute from './CallingRoute';

async function renderRoute() {
  let renderer: ReturnType<typeof create> | null = null;
  await act(async () => {
    renderer = create(<MemoryRouter initialEntries={['/settings/calling']}><Routes>
      <Route path="/settings/calling" element={<RequireConfigAccess pageId="settings_calling"><CallingRoute /></RequireConfigAccess>} />
      <Route path="/" element={<div>Home</div>} />
    </Routes></MemoryRouter>);
  });
  return renderer!;
}

beforeEach(() => { gates.allowed = false; gates.service = false; });

describe('Calling route and page grant', () => {
  it('opens for a connection manager or a mapping-only Technical role', () => {
    expect(PAGE_GRANTS.settings_calling).toEqual({ kind: 'technical', key: 'calls.connection_manage', or: [['technical', 'calls.agents_map']] });
    const me = { is_owner: false, workspaces: [{ kind: 'technical', member: true, permissions: {} }] } as unknown as MyAccess;
    expect(workspacePageGrant(me, 'settings_calling')).toBe(false);
    me.workspaces[0]!.permissions['calls.connection_manage'] = 'all';
    expect(workspacePageGrant(me, 'settings_calling')).toBe(true);
    me.workspaces[0]!.permissions = { 'calls.agents_map': 'all' };
    expect(workspacePageGrant(me, 'settings_calling')).toBe(true);
    me.workspaces[0]!.permissions = { 'connections.manage': 'all' };
    expect(workspacePageGrant(me, 'settings_calling')).toBe(false);
  });

  it('redirects a direct URL when the permission is missing', async () => {
    gates.service = true;
    const renderer = await renderRoute();
    expect(renderer.root.findByType('div').children).toEqual(['Home']);
  });

  it('hides an allowed direct URL while its service is off', async () => {
    gates.allowed = true;
    const renderer = await renderRoute();
    expect(renderer.root.findByType('div').children).toEqual(['Home']);
  });

  it('opens only with both the permission and service', async () => {
    gates.allowed = true; gates.service = true;
    const renderer = await renderRoute();
    expect(renderer.root.findByType('div').children).toEqual(['Calling page']);
  });
});

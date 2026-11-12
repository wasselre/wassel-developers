import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { create as createStore } from 'zustand';

// The guard's inputs, as small stores the test moves in the order a direct load or reload sees them.
type Status = 'idle' | 'loading' | 'ready' | 'error';
const app = createStore(() => ({
  initialized: false,
  criticalDataReady: false,
  currentUserId: null as string | null,
  configFromDevice: false,
  addToast: vi.fn(),
}));
const loadAccess = vi.fn(async () => undefined);
const access = createStore(() => ({ status: 'idle' as Status, me: null as { workspaces: string[] } | null, error: '', load: loadAccess }));

vi.mock('@/stores/appStore', () => ({ useAppStore: <T,>(selector: (s: ReturnType<typeof app.getState>) => T) => app(selector) }));
vi.mock('@/lib/access/useAccess', () => ({
  useAccessStore: Object.assign(<T,>(selector: (s: ReturnType<typeof access.getState>) => T) => access(selector), { getState: () => access.getState() }),
}));
// Workspace roles open the page; the legacy profile does not (the property-manager case of RV-SI-1).
const opensPage = () => access((s) => Boolean(s.me?.workspaces.includes('property')));
vi.mock('@/hooks/usePermission', () => ({ useCanAccessPage: opensPage, useCanViewWorkflows: opensPage }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/lib/modules/state', () => ({ moduleClosed: () => false }));
vi.mock('@/lib/modules/manifest', () => ({ moduleForPage: () => null }));
vi.mock('@/pages/NotInPlan/NotInPlanPage', () => ({ default: () => <p>not in plan</p> }));

const { default: RequirePageAccess } = await import('./RequirePageAccess');
const { default: RequireWorkflowView } = await import('./RequireWorkflowView');

let renderer: ReactTestRenderer | null = null;

function mount(guard: 'page' | 'workflow') {
  const page = <p>properties page</p>;
  act(() => {
    renderer = create(
      <MemoryRouter initialEntries={['/property-management/properties']}>
        <Routes>
          <Route path="/" element={<p>home</p>} />
          <Route
            path="/property-management/properties"
            element={guard === 'page'
              ? <RequirePageAccess pageId="property_management">{page}</RequirePageAccess>
              : <RequireWorkflowView>{page}</RequireWorkflowView>}
          />
        </Routes>
      </MemoryRouter>,
    );
  });
}
const shown = () => JSON.stringify(renderer?.toJSON() ?? null);
const step = (fn: () => void) => act(() => { fn(); });

beforeEach(() => {
  // The standard loading state times its appearance on window (S2).
  vi.stubGlobal('window', globalThis);
  app.setState({ initialized: false, criticalDataReady: false, currentUserId: null, configFromDevice: false });
  app.getState().addToast.mockClear();
  access.setState({ status: 'idle', me: null, error: '' });
  loadAccess.mockClear();
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

describe('RequirePageAccess on a direct load or reload (RV-SI-1, BW-SI1-1)', () => {
  it('does not send a workspace member home while their access is still loading', () => {
    mount('page');
    // The config is ready and the records painted, but app_access_me has not answered.
    step(() => app.setState({ currentUserId: 'pm-1', criticalDataReady: true, initialized: true }));
    step(() => access.setState({ status: 'loading' }));
    expect(shown()).not.toContain('home');
    expect(shown()).not.toContain('properties page');
    expect(app.getState().addToast).not.toHaveBeenCalled();
    // Workspace membership arrives: the page opens, with no denial on the way.
    step(() => access.setState({ status: 'ready', me: { workspaces: ['property'] } }));
    expect(shown()).toContain('properties page');
    expect(app.getState().addToast).not.toHaveBeenCalled();
  });

  it('waits while the access store is still idle, and asks it to load', () => {
    mount('page');
    step(() => app.setState({ currentUserId: 'pm-1', criticalDataReady: true, initialized: true }));
    expect(shown()).not.toContain('home');
    expect(loadAccess).toHaveBeenCalled();
  });

  it('denies once access has loaded without the page', () => {
    mount('page');
    step(() => app.setState({ currentUserId: 'agent-1', criticalDataReady: true, initialized: true }));
    step(() => access.setState({ status: 'loading' }));
    expect(shown()).not.toContain('home');
    step(() => access.setState({ status: 'ready', me: { workspaces: ['sales'] } }));
    expect(shown()).toContain('home');
    expect(app.getState().addToast).toHaveBeenCalledTimes(1);
  });

  it('shows the standard loading state while it waits, never a blank page (BW-FA-1 b)', () => {
    mount('page');
    step(() => app.setState({ currentUserId: 'pm-1', criticalDataReady: true, initialized: true }));
    step(() => access.setState({ status: 'loading' }));
    expect(shown()).toContain('"data-guard":"waiting"');
    expect(shown()).toContain('standard-loading');
  });

  it('says the check failed and reads access again, instead of denying, when the read fails (BW-FA-1 a)', async () => {
    mount('page');
    step(() => app.setState({ currentUserId: 'pm-1', criticalDataReady: true, initialized: true }));
    step(() => access.setState({ status: 'error' }));
    expect(shown()).not.toContain('home');
    expect(shown()).toContain('تعذّر التحقق من صلاحيتك');
    expect(app.getState().addToast).not.toHaveBeenCalled();
    loadAccess.mockImplementationOnce(async () => { access.setState({ status: 'ready', me: { workspaces: ['property'] } }); });
    const text = (node: ReactTestInstance | string): string => (typeof node === 'string' ? node : node.children.map(text).join(''));
    const retry = renderer!.root.findAllByType('button').find((button) => text(button).includes('إعادة المحاولة'));
    expect(retry).toBeDefined();
    await act(async () => { await retry!.props.onClick(); });
    expect(loadAccess).toHaveBeenCalledWith(true);
    expect(shown()).toContain('properties page');
  });

  it('keeps an allowed page mounted while the device copy of access is re-read', () => {
    mount('page');
    step(() => {
      access.setState({ status: 'ready', me: { workspaces: ['property'] } });
      app.setState({ currentUserId: 'pm-1', criticalDataReady: true, initialized: true, configFromDevice: true });
    });
    expect(shown()).toContain('properties page');
    step(() => access.setState({ status: 'loading' }));
    step(() => app.setState({ configFromDevice: false }));
    expect(shown()).toContain('properties page');
    expect(app.getState().addToast).not.toHaveBeenCalled();
  });
});

describe('RequireWorkflowView on a direct load', () => {
  it('does not deny while workspace access is still loading', () => {
    mount('workflow');
    step(() => app.setState({ currentUserId: 'pm-1', criticalDataReady: true, initialized: true }));
    step(() => access.setState({ status: 'loading' }));
    expect(shown()).not.toContain('home');
    expect(app.getState().addToast).not.toHaveBeenCalled();
    step(() => access.setState({ status: 'ready', me: { workspaces: ['property'] } }));
    expect(shown()).toContain('properties page');
  });

  it('offers a retry when the access read fails, never a denial', () => {
    mount('workflow');
    step(() => app.setState({ currentUserId: 'pm-1', criticalDataReady: true, initialized: true }));
    step(() => access.setState({ status: 'error' }));
    expect(shown()).not.toContain('home');
    expect(shown()).toContain('تعذّر التحقق من صلاحيتك');
  });
});

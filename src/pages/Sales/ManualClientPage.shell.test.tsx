import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetShellPage } from '@/components/layout/shellTrail';
import { buildFormsFixture } from '@/dev/screens/forms/formsFixture';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import ManualClientPage from './ManualClientPage';

// Zustand's server snapshot is the initial (empty) store: read the current state instead, keeping the real setters.
vi.mock('@/stores/appStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/appStore')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAppStore.getState>) => unknown) => {
    const state = actual.useAppStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAppStore);
  return { ...actual, useAppStore: hook };
});
vi.mock('@/lib/access/useAccess', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/access/useAccess')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAccessStore.getState>) => unknown) => {
    const state = actual.useAccessStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAccessStore);
  return { ...actual, useAccessStore: hook };
});

const originalApp = useAppStore.getState();
const originalAccess = useAccessStore.getState();
afterEach(() => {
  useAppStore.setState(originalApp, true);
  useAccessStore.setState(originalAccess, true);
  resetShellPage();
});

function render(framed: string | null) {
  const fixture = buildFormsFixture({ status: 'ready' });
  useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
  useAppStore.setState({
    models: fixture.models, records: fixture.records, users: fixture.users, profiles: fixture.profiles,
    currentUserId: fixture.currentUserId, previewProfileId: null, initialized: fixture.initialized, language: 'ar',
  });
  resetShellPage(framed);
  return renderToStaticMarkup(<MemoryRouter initialEntries={['/model/clients/new']}><ManualClientPage /></MemoryRouter>);
}

const crumbs = (html: string) => (html.match(/standard-page-top__breadcrumb/g) ?? []).length;

// DB-UI-3, D1-RV-2: the new-client form has one breadcrumb, the bar's, where the bar frames it.
describe('ManualClientPage in the app frame', () => {
  it('draws no breadcrumb of its own where the top bar frames /model/clients/new', () => {
    expect(crumbs(render('/model/clients/new'))).toBe(0);
  });

  it('keeps its own breadcrumb shown alone, or where the bar frames another page', () => {
    expect(crumbs(render(null))).toBe(1);
    expect(crumbs(render('/sales-workspace/clients'))).toBe(1);
  });
});

/** Home's one main button: New content, for someone who plans content and may open Requests. */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const page = vi.hoisted(() => ({ studio: {} as Record<string, unknown>, denied: '', closed: '' }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_: string, can: string) => can !== page.denied, useAccessStore: (pick: (state: unknown) => unknown) => pick({ me: null, status: 'ready' }) }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));
vi.mock('../StudioWorkspace', async (original) => ({ ...(await original<object>()), useStudio: () => page.studio, ProjectChip: () => null }));
const workspace = vi.hoisted(() => ({
  freshness: {}, costReport: { report: async () => { throw new Error('not read here'); } },
  api: { act: async () => ({}), view: async () => { throw new Error('not read here'); } },
}));
vi.mock('./context', () => ({ useWorkspace: () => workspace, useOptionalWorkspace: () => workspace, useCanOpen: () => (to: string) => !page.closed || !to.startsWith(page.closed) }));
import { HomePage } from './HomePage';
import { useAppStore } from '@/stores/appStore';

let view: ReactTestRenderer | null = null;
const Address = () => { const at = useLocation(); return <output>{at.pathname + at.search}</output>; };
const button = () => view!.root.findAll((node) => node.type === 'button' && node.findAll((inner) => inner.children.includes('New content')).length > 0);
const open = async () => {
  await act(async () => { view = create(<MemoryRouter initialEntries={['/m']}><Routes><Route path="/m" element={<HomePage />} /><Route path="*" element={<Address />} /></Routes></MemoryRouter>); });
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined); // the reads this test leaves out
  vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener: () => undefined, removeEventListener: () => undefined });
  useAppStore.setState({ language: 'en', authUid: 'me' });
  page.denied = ''; page.closed = '';
  page.studio = {
    text: (_: string, en: string) => en, ar: false, busy: false, project: 'p', userId: 'me', projectName: () => 'Sample project', href: (path: string) => `${path}${path.includes('?') ? '&' : '?'}project=p`,
    reload: async () => undefined, act: async () => undefined, instagram: { activated: true, routes: [] },
    data: { projects: [], campaigns: [], tasks: [], assets: [], links: [], accounts: [], presets: [], people: [], types: [], versions: [], comments: [], standalone: [], paid: [], attributions: [], paidAds: [], content: [], publications: [], execution: [] },
  };
});
afterEach(async () => { await act(async () => view?.unmount()); view = null; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('New content on Home', () => {
  it('opens the form on Requests by its address, with the chosen project', async () => {
    await open();
    expect(button()).toHaveLength(1);
    await act(async () => button()[0]!.props.onClick());
    expect(view!.root.findByType('output').children.join('')).toBe('/m/content?new=content&project=p');
  });
  it('is not there for someone who cannot plan content, or cannot open Requests', async () => {
    page.denied = 'content.plan'; await open();
    expect(button()).toHaveLength(0);
    await act(async () => view!.unmount());
    page.denied = ''; page.closed = '/m/content'; await open();
    expect(button()).toHaveLength(0);
  });
});

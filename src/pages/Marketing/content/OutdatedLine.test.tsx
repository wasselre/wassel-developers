import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({ language: 'ar' }));
const state = vi.hoisted(() => ({ canSee: true, open: 2, calls: 0, fail: false }));
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((pick: (s: typeof app) => unknown) => pick(app), { getState: () => app }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_w: string, key: string) => (key === 'content.outdated_view' ? state.canSee : false) }));
vi.mock('@/lib/marketingClients', () => ({ useMarketingClient: () => ({ clientId: null }) }));
vi.mock('../StudioWorkspace', () => ({ useStudio: () => ({ project: '' }) }));
vi.mock('@/lib/marketingContent/api', () => ({
  contentApi: {
    flags: async () => {
      state.calls += 1;
      if (state.fail) throw new Error('refused');
      return { flags: [...Array.from({ length: state.open }, () => ({ state: 'open' })), { state: 'updated' }] };
    },
  },
}));

const { OutdatedLine } = await import('./OutdatedLine');

let renderer: ReactTestRenderer | undefined;
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = undefined; state.calls = 0; state.fail = false; });

async function show(address = '/m/content?client=c1') {
  await act(async () => { renderer = create(<MemoryRouter initialEntries={[address]}><OutdatedLine /></MemoryRouter>); });
  await act(async () => { await Promise.resolve(); });
  return renderer!;
}
const text = (r: ReactTestRenderer) => JSON.stringify(r.toJSON());

describe('the outdated-materials line on the requests page and «الحزم»', () => {
  it('says how many materials wait for a decision and keeps the page address on its link', async () => {
    state.canSee = true; state.open = 2;
    const r = await show();
    expect(text(r)).toContain('مادتان');
    const link = r.root.findAll((n) => typeof n.props.to === 'string')[0];
    expect(link?.props.to).toBe('/m/outdated?client=c1');
  });

  it('shows nothing when no warning waits', async () => {
    state.canSee = true; state.open = 0;
    expect((await show()).toJSON()).toBeNull();
  });

  it('says so when the warnings could not be read, instead of hiding them', async () => {
    state.canSee = true; state.open = 2; state.fail = true;
    const r = await show();
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    expect(text(r)).toContain('تعذّر التحقق');
  });

  it('reads nothing and shows nothing without content.outdated_view', async () => {
    state.canSee = false; state.open = 3;
    expect((await show()).toJSON()).toBeNull();
    expect(state.calls).toBe(0);
  });
});

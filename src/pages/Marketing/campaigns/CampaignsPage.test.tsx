import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const page = vi.hoisted(() => ({ view: true, studio: {} as unknown }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_: string, key: string) => (key === 'campaigns.view' ? page.view : false), useAccessStore: (pick: (s: unknown) => unknown) => pick({ me: null, status: 'ready' }) }));
vi.mock('@/lib/marketingClients', () => ({ useMarketingClient: () => ({ clientId: 'k1', client: null, clients: [], shown: false, setClient: () => undefined, ready: true }) }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false, useNarrowPage: () => false }));
vi.mock('@/components/ui/standard/HelpButton', async () => (await import('../paidAds/listTestKit')).helpMock);
vi.mock('@/components/ui/standard/ActionsMenu', async () => (await import('../paidAds/listTestKit')).menuMock);
vi.mock('@/components/ui/standard/Overlay', async (original) => ({ ...(await original<object>()), ...(await import('./testKit')).overlayMock }));
vi.mock('../paidAds/PaidAdsPage', () => ({ PaidAdsPage: () => <p>Per-platform page</p> }));
vi.mock('../StudioWorkspace', async (original) => ({ ...(await original<object>()), useStudio: () => page.studio }));
import { CampaignsPage } from './CampaignsPage';
import { allCan, fakeApi, list, studio } from './testKit';

let view: ReactTestRenderer | null = null;
const text = () => JSON.stringify(view!.toJSON());
const words = (n: { children: unknown[] }): string => n.children.map((c) => (typeof c === 'string' ? c : words(c as { children: unknown[] }))).join('');
const buttons = (w: string) => view!.root.findAll((n) => n.type === 'button' && words(n as unknown as { children: unknown[] }).includes(w));
const open = async (api = fakeApi(), at = '/m/campaigns') => {
  await act(async () => { view = create(<MemoryRouter initialEntries={[at]}><CampaignsPage api={api} /></MemoryRouter>); });
  await act(async () => { await Promise.resolve(); });
  return api;
};

beforeEach(() => {
  page.view = true;
  page.studio = studio(false);
  vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener: () => undefined, removeEventListener: () => undefined, location: { origin: 'https://test.example', search: '', pathname: '/m/campaigns', hash: '' }, history: { state: null, length: 1, back: () => undefined, pushState: () => undefined, replaceState: () => undefined }, matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) });
});
afterEach(async () => { if (view) await act(async () => view!.unmount()); view = null; vi.unstubAllGlobals(); });

describe('Campaigns list', () => {
  it('reads the chosen client and shows every campaign with its project and platforms', async () => {
    const api = await open();
    expect(api.list).toHaveBeenCalledWith('k1', expect.objectContaining({ status: 'all' }));
    const json = text();
    expect(json).toContain('Family flats');
    expect(json).toContain('Billboards north');
    expect(json).toContain('Sidr Oasis');
    expect(json).toContain('From the agent');
  });

  it('hides «New campaign» and its choices when the person may create nothing', async () => {
    await open();
    expect(buttons('New campaign')).toHaveLength(0);
    expect(text()).not.toContain('The agent prepares it');
  });

  it('offers only the kinds the person may create', async () => {
    await open(fakeApi({ list: vi.fn(async () => list({ can: { ...allCan, manage: false, offline: false } })) }));
    expect(buttons('New campaign').length).toBeGreaterThan(0);
    await act(async () => { buttons('New campaign')[0].props.onClick(); });
    expect(text()).not.toContain('Field campaign');
  });

  it('never shows unknown spend as zero, and says a total is only the known part', async () => {
    await open();
    const json = text();
    expect(json).toContain('Not known');
    expect(json).toContain('Known part');
    expect(json).toContain('Spend is incomplete');
    expect(json).not.toMatch(/(^|[^\d,.])0\.00/);
  });

  it('keeps the platforms view in the address and shows the per-platform page there', async () => {
    const api = await open(fakeApi(), '/m/campaigns?view=platforms');
    expect(text()).toContain('Per-platform page');
    expect(api.list).not.toHaveBeenCalled();
  });

  it('says who can give access when the role does not open Campaigns', async () => {
    page.view = false;
    const api = await open();
    expect(api.list).not.toHaveBeenCalled();
    expect(text()).toContain('Your role does not open Campaigns');
  });
});

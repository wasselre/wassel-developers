import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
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
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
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

  it('creates in one step: «New campaign» opens the form at once, with no chooser in between', async () => {
    const api = fakeApi({ list: vi.fn(async () => list({ can: { ...allCan, manage: false, offline: false } })) });
    await act(async () => {
      view = create(<MemoryRouter initialEntries={['/m/campaigns?status=running']}><Routes>
        <Route path="/m/campaigns" element={<CampaignsPage api={api} />} />
        <Route path="/m/campaigns/new" element={<p>The new campaign form</p>} />
      </Routes></MemoryRouter>);
    });
    await act(async () => { await Promise.resolve(); });
    expect(buttons('New campaign').length).toBeGreaterThan(0);
    await act(async () => { buttons('New campaign')[0].props.onClick(); });
    expect(text()).toContain('The new campaign form');
    expect(text()).not.toContain('The agent prepares it');
  });

  it('keeps Approve greyed with its reason until the client’s spend approval is done', async () => {
    await open(fakeApi({ list: vi.fn(async () => list({ can: allCan, attention: [
      { kind: 'budget_request', id: 'br-1', campaign_id: 'c1', campaign: 'Family flats', at: '2026-12-14', amount: 5000, path_done: false, approval_status: 'waiting' },
      { kind: 'budget_request', id: 'br-2', campaign_id: 'c2', campaign: 'Billboards north', at: '2026-12-14', amount: 3000, path_done: false, approval_status: 'unopened' },
    ] })) }));
    const approve = buttons('Approve');
    expect(approve).toHaveLength(2);
    expect(approve.every((b) => b.props.disabled === true)).toBe(true);
    expect(text()).toContain('Waiting for the client’s spend approval');
    expect(text()).toContain('could not be opened, so this request cannot be approved. Refuse or withdraw it, then ask again.');
    // Refuse comes first, quiet; Approve after it, secondary (one pattern everywhere).
    const row = view!.root.findAll((n) => n.type === 'div' && n.props.className === 'cmp-card__actions')[0]!;
    const order = row.findAll((n) => n.type === 'button').map((b) => words(b as unknown as { children: unknown[] }));
    expect(order[0]).toContain('Refuse');
    expect(order[1]).toContain('Approve');
  });

  it('offers «Try again» for a change that could not run yet, and sends it back in line', async () => {
    const decideAction = vi.fn(async () => ({ status: 'approved' }));
    const api = await open(fakeApi({ decideAction, list: vi.fn(async () => list({ can: allCan, attention: [
      { kind: 'action', id: 'a-9', campaign_id: 'c1', campaign: 'Family flats', at: '2026-12-14', action: 'pause', platform: 'meta', status: 'waiting', reason_en: 'Too dear a visit' },
    ] })) }));
    expect(buttons('Approve')).toHaveLength(0);
    // The waiting change names its platform.
    expect(text()).toContain('Pause an ad · Meta');
    await act(async () => { buttons('Try again')[0].props.onClick(); });
    await act(async () => { await view!.root.findByType(ConfirmAction).props.onConfirm(); });
    expect(decideAction).toHaveBeenCalledWith('a-9', 'approve');
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it('does not offer «Try again» to a person who may not decide changes', async () => {
    await open(fakeApi({ list: vi.fn(async () => list({ can: { ...allCan, actions_decide: false }, attention: [
      { kind: 'action', id: 'a-9', campaign_id: 'c1', campaign: 'Family flats', at: '2026-12-14', action: 'pause', status: 'waiting' },
    ] })) }));
    expect(buttons('Try again')).toHaveLength(0);
  });

  it('searches by name and keeps the term in the address', async () => {
    await open(fakeApi(), '/m/campaigns?q=billboards');
    const json = text();
    expect(json).toContain('Billboards north');
    expect(json).not.toContain('Family flats');
    const box = view!.root.findAll((n) => n.type === 'input' && n.props.value === 'billboards');
    expect(box.length).toBe(1);
  });

  it('says the period in Arabic as Arabic counts it', async () => {
    page.studio = studio(true);
    await open();
    const json = text();
    expect(json).toContain('آخر 30 يوماً');
    expect(json).toContain('المهتمون: ');
    expect(json).not.toContain('مهتم"');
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

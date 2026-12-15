import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Proposal } from '@/lib/marketingCampaigns/api';

const page = vi.hoisted(() => ({ studio: {} as unknown }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => true, useAccessStore: (pick: (s: unknown) => unknown) => pick({ me: null, status: 'ready' }) }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false, useNarrowPage: () => false }));
vi.mock('@/components/ui/standard/HelpButton', async () => (await import('../paidAds/listTestKit')).helpMock);
vi.mock('@/components/ui/standard/ActionsMenu', async () => (await import('../paidAds/listTestKit')).menuMock);
vi.mock('@/components/ui/standard/Overlay', async (original) => ({ ...(await original<object>()), ...(await import('./testKit')).overlayMock }));
vi.mock('../CampaignDetail', () => ({ CampaignDetail: () => <p>Content page</p> }));
vi.mock('../StudioWorkspace', async (original) => ({ ...(await original<object>()), useStudio: () => page.studio }));
import { CampaignPage } from './CampaignPage';
import { allCan, detail, fakeApi, studio } from './testKit';

let view: ReactTestRenderer | null = null;
const text = () => JSON.stringify(view!.toJSON());
const open = async (data = detail(), tab = 'performance') => {
  const api = fakeApi({ get: vi.fn(async () => data) });
  await act(async () => {
    view = create(<MemoryRouter initialEntries={[`/m/campaigns/c1?tab=${tab}`]}><Routes><Route path="/m/campaigns/:campaignId" element={<CampaignPage api={api} />} /></Routes></MemoryRouter>);
  });
  await act(async () => { await Promise.resolve(); });
  return api;
};

function proposal(costPerVisit: number | null): Proposal {
  return {
    id: 'pr1', status: 'proposed', input: {}, feasibility: {}, created_at: '2026-12-14T09:00:00Z', approved_at: null, versions: 1,
    plan: {
      engine: 'rules-v1', project_id: 'p1', project_name: 'Sidr Oasis', goal_kind: 'sell_units', goal_count: 8, goal_text: null,
      budget: 80000, starts_on: '2027-01-04', ends_on: '2027-02-28', weeks: 8,
      inventory: { available_units: 26, price: null, area: null, unit_types: null, sold_out: false },
      history: { campaigns: 0, spend: null, visits: null, sales: null, cost_per_visit: costPerVisit, visit_to_sale: costPerVisit ? 0.06 : null, per_platform: {} },
      platforms: [{ platform: 'meta', amount: 76000, share: 95, reason_ar: 'يصل إلى العائلات', reason_en: 'Reaches families' }, { platform: 'reserve', amount: 4000, share: 5, reason_ar: 'لدعم الأفضل', reason_en: 'To back the best' }],
      connected: ['meta'],
      tiers: [{ budget: 40000, visits_low: 551, visits_high: 652, sales_low: 31, sales_high: 39, chosen: false }, { budget: 80000, visits_low: 1101, visits_high: 1302, sales_low: 71, sales_high: 83, chosen: true }],
      audiences: [{ ar: 'عائلات شمال الرياض', en: 'Families in north Riyadh', kind: 'interest' }], messages: [],
      landing: { kind: 'whatsapp', ar: 'محادثة واتساب', en: 'A WhatsApp chat' }, limits: { max_total: 80000, shift_pct: 20, pause_after_visits: 5 },
      question: null, steps: [],
    },
  };
}

beforeEach(() => {
  page.studio = studio(false);
  vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener: () => undefined, removeEventListener: () => undefined, location: { origin: 'https://test.example', search: '', pathname: '/m/campaigns', hash: '' }, history: { state: null, length: 1, back: () => undefined, pushState: () => undefined, replaceState: () => undefined }, matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) });
});
afterEach(async () => { if (view) await act(async () => view!.unmount()); view = null; vi.unstubAllGlobals(); });

describe('Campaign page', () => {
  it('reads the campaign it was opened for and shows its funnel', async () => {
    const api = await open();
    expect(api.get).toHaveBeenCalledWith('c1', expect.objectContaining({ from: expect.any(String), to: expect.any(String) }));
    const json = text();
    expect(json).toContain('Family flats');
    expect(json).toContain('From interest to sale');
  });

  it('shows no expected numbers when the company has no past results to estimate from', async () => {
    await open(detail({ proposal: proposal(null), can: { ...allCan, push: false } }, { origin: 'agent', proposal: { id: 'pr1', status: 'proposed', created_at: '2026-12-14T09:00:00Z' } }), 'proposal');
    const json = text();
    expect(json).toContain('No past results to estimate from');
    expect(json).toContain('so no expected numbers are shown');
    for (const n of ['551', '652', '1,101', '1,302']) expect(json).not.toContain(n);
  });

  it('shows the expected ranges when there are past results', async () => {
    await open(detail({ proposal: proposal(65), can: { ...allCan, push: false } }, { origin: 'agent' }), 'proposal');
    expect(text()).toContain('1,101');
  });

  it('shows the agent’s spending ceiling as the approved budget, read only', async () => {
    await open(detail({ can: { ...allCan, push: false } }, { budget_approved: 80000, agent_limits: { max_total: 80000, shift_pct: 20, pause_after_visits: 5 } }), 'agent');
    const json = text();
    expect(json).toContain('Spending ceiling');
    expect(json).toMatch(/80,000\.00/);
    const inputs = view!.root.findAll((n) => n.type === 'input');
    expect(inputs.length).toBeGreaterThan(0);
    expect(inputs.some((n) => String(n.props.value ?? '').replace(/,/g, '') === '80000')).toBe(false);
  });
});

import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Proposal } from '@/lib/marketingCampaigns/api';

const page = vi.hoisted(() => ({ studio: {} as unknown, access: {} as Record<string, boolean> }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_: string, key: string) => page.access[key] ?? true, useAccessStore: (pick: (s: unknown) => unknown) => pick({ me: null, status: 'ready' }) }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false, useNarrowPage: () => false }));
vi.mock('@/components/ui/standard/HelpButton', async () => (await import('../paidAds/listTestKit')).helpMock);
vi.mock('@/components/ui/standard/ActionsMenu', async () => (await import('../paidAds/listTestKit')).menuMock);
vi.mock('@/components/ui/standard/Overlay', async (original) => ({ ...(await original<object>()), ...(await import('./testKit')).overlayMock }));
vi.mock('../CampaignDetail', () => ({ CampaignDetail: () => <p>Content page</p> }));
vi.mock('../StudioWorkspace', async (original) => ({ ...(await original<object>()), useStudio: () => page.studio }));
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { CampaignPage } from './CampaignPage';
import { allCan, detail, fakeApi, studio } from './testKit';

let view: ReactTestRenderer | null = null;
const text = () => JSON.stringify(view!.toJSON());
const words = (n: { children: unknown[] }): string => n.children.map((c) => (typeof c === 'string' ? c : words(c as { children: unknown[] }))).join('');
const buttons = (w: string) => view!.root.findAll((n) => n.type === 'button' && words(n as unknown as { children: unknown[] }).includes(w));
const confirm = async () => { await act(async () => { await view!.root.findByType(ConfirmAction).props.onConfirm(); }); };
const open = async (data = detail(), tab = 'performance') => {
  const api = fakeApi({ get: vi.fn(async () => data) });
  await act(async () => {
    view = create(<MemoryRouter initialEntries={[`/m/campaigns/c1?tab=${tab}`]}><Routes><Route path="/m/campaigns/:campaignId" element={<CampaignPage api={api} />} /></Routes></MemoryRouter>);
  });
  await act(async () => { await Promise.resolve(); });
  return api;
};

function proposal(costPerVisit: number | null, pathDone = true): Proposal {
  return {
    id: 'pr1', status: 'proposed', approval_status: pathDone ? null : 'waiting', path_done: pathDone, input: {}, feasibility: {}, created_at: '2026-12-14T09:00:00Z', approved_at: null, versions: 1,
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
  page.access = {};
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

  it('shows a person with content access only the content page, without reading the campaign’s numbers', async () => {
    page.access = { 'campaigns.view': false, 'content.view': true };
    const api = await open();
    expect(text()).toContain('Content page');
    expect(api.get).not.toHaveBeenCalled();
  });

  it('keeps the proposal’s Approve greyed with its reason while the client’s approval is open', async () => {
    await open(detail({ proposal: proposal(65, false), can: { ...allCan, push: false } }, { origin: 'agent' }), 'proposal');
    const approve = buttons('Approve the proposal');
    expect(approve).toHaveLength(1);
    expect(approve[0]!.props.disabled).toBe(true);
    expect(approve[0]!.props.className).toContain('standard-button--secondary');
    expect(text()).toContain('Waiting for the client’s spend approval');
  });

  it('words the facts of a proposal made before they were put into words, without showing the stored ranges', async () => {
    const old = proposal(65);
    old.plan = { ...old.plan, inventory: { ...old.plan.inventory, area: { min: 317, max: 480 }, price: { min: 1610000, max: 2615000 } },
      messages: [{ angle: 'price', title_ar: 'السعر', title_en: 'Price', line_ar: 'الأسعار {"max": 2615000, "min": 1610000}', line_en: 'Prices {"max": 2615000, "min": 1610000}', platforms: ['meta'] }] };
    await open(detail({ proposal: old }, { origin: 'agent' }), 'proposal');
    expect(text()).toContain('Prices from SAR 1,610,000 to 2,615,000');
    expect(text()).not.toContain('"min"');
  });

  it('says the client asked for changes, not that their answer is still awaited', async () => {
    await open(detail({ proposal: { ...proposal(65, false), approval_status: 'changes' }, can: { ...allCan, push: false } }, { origin: 'agent' }), 'proposal');
    expect(buttons('Approve the proposal')[0]!.props.disabled).toBe(true);
    expect(text()).toContain('The client asked for changes');
    expect(text()).not.toContain('Waiting for the client’s spend approval');
  });

  const request = (over: Record<string, unknown> = {}) => ({ id: 'br-1', amount: 5000, kind: 'increase' as const, source: 'person' as const, status: 'pending' as const, reason_ar: null, reason_en: null,
    requested_at: '2026-12-14T09:00:00Z', decided_at: null, decision_note: null, requested_by: null, decided_by: null, approval_status: null, path_done: true, can_withdraw: false, ...over });

  it('greys the agent tab’s Approve with the reason when the client’s approval could not be opened', async () => {
    await open(detail({ budget_requests: [request({ approval_status: 'unopened', path_done: false })], can: { ...allCan, push: false } }), 'agent');
    const approve = buttons('Approve').filter((b) => words(b as unknown as { children: unknown[] }).trim().startsWith('Approve'));
    expect(approve[0]!.props.disabled).toBe(true);
    expect(text()).toContain('could not be opened, so this request cannot be approved. Refuse or withdraw it, then ask again.');
  });

  it('withdraws a pending request through the confirmation, then reloads', async () => {
    const withdrawBudget = vi.fn(async () => ({ id: 'br-1', status: 'withdrawn' }));
    const data = detail({ budget_requests: [request({ can_withdraw: true })] });
    const api = fakeApi({ get: vi.fn(async () => data), withdrawBudget });
    await act(async () => {
      view = create(<MemoryRouter initialEntries={['/m/campaigns/c1?tab=agent']}><Routes><Route path="/m/campaigns/:campaignId" element={<CampaignPage api={api} />} /></Routes></MemoryRouter>);
    });
    await act(async () => { await Promise.resolve(); });
    expect(buttons('Approve')).toHaveLength(0);
    await act(async () => { buttons('Withdraw the request')[0]!.props.onClick(); });
    await confirm();
    expect(withdrawBudget).toHaveBeenCalledWith('br-1');
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('offers no withdraw when the request may not be withdrawn by this person', async () => {
    await open(detail({ budget_requests: [request({ can_withdraw: false })] }), 'agent');
    expect(buttons('Withdraw the request')).toHaveLength(0);
  });

  it('tries a waiting change again for a person who decides changes', async () => {
    const decideAction = vi.fn(async () => ({ status: 'approved' }));
    const waiting = { id: 'a-7', kind: 'pause' as const, source: 'agent' as const, mode: 'act' as const, status: 'waiting' as const, platform: 'meta', target: {}, reason_ar: 'سبب', reason_en: 'A reason',
      evidence: {}, waiting_for: 'platform_changes_off' as const, rule_id: null, rule: null, created_at: '2026-12-14T09:00:00Z', decided_at: null, done_at: null, result: null, decided_by: null };
    const data = detail({ actions: [waiting], can: { ...allCan, push: false } });
    const api = fakeApi({ get: vi.fn(async () => data), decideAction });
    await act(async () => {
      view = create(<MemoryRouter initialEntries={['/m/campaigns/c1?tab=agent']}><Routes><Route path="/m/campaigns/:campaignId" element={<CampaignPage api={api} />} /></Routes></MemoryRouter>);
    });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { buttons('Try again')[0]!.props.onClick(); });
    await confirm();
    expect(decideAction).toHaveBeenCalledWith('a-7', 'approve');
  });

  it('keeps the list’s filters on the back link after switching tabs', async () => {
    const api = fakeApi({ get: vi.fn(async () => detail()) });
    await act(async () => {
      view = create(<MemoryRouter initialEntries={[{ pathname: '/m/campaigns/c1', search: '?tab=performance', state: { list: '?status=active&q=sidr' } }]}><Routes><Route path="/m/campaigns/:campaignId" element={<CampaignPage api={api} />} /></Routes></MemoryRouter>);
    });
    await act(async () => { await Promise.resolve(); });
    const backHref = () => view!.root.findAll((n) => n.type === 'a' && String(n.props.href ?? '').startsWith('/m/campaigns?'))[0]?.props.href;
    expect(backHref()).toBe('/m/campaigns?status=active&q=sidr');
    await act(async () => { view!.root.findAll((n) => typeof n.props.onChange === 'function' && Array.isArray(n.props.items))[0]!.props.onChange('ads'); });
    expect(backHref()).toBe('/m/campaigns?status=active&q=sidr');
  });

  it('reloads when someone else decided first, as the refusal says', async () => {
    const { CampaignError } = await import('@/lib/marketingCampaigns/api');
    const decideBudget = vi.fn(async () => { throw new CampaignError('budget_request_decided', 'x'); });
    const data = detail({ budget_requests: [request()], can: { ...allCan, push: false } });
    const api = fakeApi({ get: vi.fn(async () => data), decideBudget });
    await act(async () => {
      view = create(<MemoryRouter initialEntries={['/m/campaigns/c1?tab=agent']}><Routes><Route path="/m/campaigns/:campaignId" element={<CampaignPage api={api} />} /></Routes></MemoryRouter>);
    });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { buttons('Refuse')[0]!.props.onClick(); });
    await act(async () => { await view!.root.findByType(ConfirmAction).props.onConfirm().catch(() => undefined); });
    expect(api.get).toHaveBeenCalledTimes(2);
  });
});

/**
 * Test stand-ins for the Campaigns screens: a fake campaignsApi, sample rows and the Studio context they read. The
 * pop-up and menu are drawn in the page's body in a browser, so tests draw them in place once open.
 */
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import type { CampaignDetailData, CampaignList, CampaignRow, CampaignsApi, Spend } from '@/lib/marketingCampaigns/api';

export const overlayMock = {
  Overlay: ({ open, title, children }: { open: boolean; title: string; children: ReactNode }) => (open ? <section aria-label={title}>{children}</section> : null),
};

export const studio = (ar = false) => ({
  ar, text: (a: string, e: string) => (ar ? a : e), project: '', href: (path: string) => path, reload: async () => undefined,
  data: { projects: [{ id: 'p1', project_name: 'Sidr Oasis' }], campaigns: [] },
});

const known = (n: number): Spend => ({ platforms: { meta: { spend: n, status: 'known' } }, total: n, known_part: n, status: 'known' });
export const unknownSpend: Spend = { platforms: { meta: { spend: null, status: 'unknown' } }, total: null, known_part: null, status: 'unknown' };

export function row(over: Partial<CampaignRow> = {}): CampaignRow {
  return {
    id: 'c1', ref: 'CMP-1', name: 'Family flats', kind: 'paid', status: 'active', origin: 'person', platforms: ['meta'], offline_medium: null, objective: 'leads', goal: null,
    project_id: 'p1', project_name: 'Sidr Oasis', mkt_client_id: 'k1', mkt_identity_id: null, mkt_plan_id: null, starts_on: '2026-12-01', ends_on: '2027-01-31',
    budget_planned: 60000, budget_approved: 60000, agent_state: 'off', agent_limits: { max_total: 60000, shift_pct: 20, pause_after_visits: 5 }, archived: false, meta_campaign_ids: [],
    proposal: null, budget_request: null, waiting_actions: 0, spend: known(1200), spent_to_date: known(1200),
    funnel: { interested: 30, visits: 6, bookings: 2, sales: 1, value: 1200000, value_known_part: 1200000, value_missing: 0, open_bookings: 1 },
    measures: { cost_per_interested: 40, cost_per_visit: 200, cost_per_booking: 600, cost_per_sale: 1200, roas: 1000 },
    ...over,
  };
}

export const noCan = { manage: false, offline: false, agent_request: false, agent_approve: false, actions_decide: false, budget_plan: false };
export const allCan = { manage: true, offline: true, agent_request: true, agent_approve: true, actions_decide: true, budget_plan: true };

export function list(over: Partial<CampaignList> = {}): CampaignList {
  return {
    from: '2026-11-16', to: '2026-12-15', coverage: { state: 'covered' }, currency: 'SAR',
    campaigns: [row(), row({ id: 'c2', name: 'Billboards north', kind: 'offline', platforms: [], offline_medium: 'billboard', spend: unknownSpend, origin: 'agent' })],
    totals: { interested: 30, visits: 6, bookings: 2, sales: 1, value: 1200000, value_known_part: 1200000, value_missing: 0, open_bookings: 1,
      cost_per_interested: null, cost_per_visit: null, cost_per_booking: null, cost_per_sale: null, roas: null, spend: null, spend_known_part: 1200, spend_complete: false, budget_approved: 60000 },
    attention: [], can: noCan, ...over,
  };
}

export function detail(over: Partial<CampaignDetailData> = {}, campaign: Partial<CampaignRow> = {}): CampaignDetailData {
  return {
    from: '2026-11-16', to: '2026-12-15', coverage: { state: 'covered' }, currency: 'SAR',
    campaign: { ...row(campaign), note: null, audience: null, offer: null, destination_url: null, spend_path_done: true },
    weeks: [], ads: [], platforms: {}, links: [], costs: [], actions: [], proposal: null, budget_requests: [], quality: { interested: 0 }, whatsapp_lines: [],
    can: { ...noCan, push: false }, ...over,
  };
}

export function fakeApi(over: Partial<CampaignsApi> = {}): CampaignsApi {
  const none = vi.fn(async () => { throw new Error('not used in this test'); });
  return {
    list: vi.fn(async () => list()), get: vi.fn(async () => detail()), save: none, propose: none, editProposal: none, decideProposal: none, setAgent: none,
    decideAction: none, requestBudget: none, decideBudget: none, withdrawBudget: none, saveCost: none, deleteCost: none, saveLink: none, budget: none, rules: none, rule: none, ruleAct: none,
    ...over,
  } as unknown as CampaignsApi;
}

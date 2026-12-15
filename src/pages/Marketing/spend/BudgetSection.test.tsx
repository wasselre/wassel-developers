import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { BudgetView, CampaignsApi } from '@/lib/marketingCampaigns/api';

vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/marketingClients', () => ({ useMarketingClient: () => ({ clientId: null }) }));
vi.mock('@/stores/appStore', () => ({ useAppStore: <T,>(select: (state: { language: string }) => T) => select({ language: 'ar' }) }));
vi.mock('./GoogleTransparency', () => ({ default: () => null }));
vi.mock('./MetaAccountOverview', () => ({ default: () => null }));
vi.mock('./ClientOwnedSpend', () => ({ default: () => null }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));
const { BudgetSection } = await import('./BudgetSection');

const unknown = { platforms: { tiktok: { spend: null, status: 'unknown' as const } }, total: null, known_part: null, status: 'unknown' as const };
const view = (over: Partial<BudgetView> = {}): BudgetView => ({
  from: '2026-12-01', to: '2026-12-15', coverage: { state: 'covered' }, currency: 'SAR',
  totals: { approved: 10000, spend: null, spend_known_part: 0, remaining: null, waiting: 2000 },
  campaigns: [{ id: 'c1', name: 'حملة الربيع', kind: 'paid', status: 'active', platforms: ['tiktok'], project_id: null, project_name: 'برج', mkt_plan_id: null, mkt_client_id: 'k',
    budget_planned: 10000, budget_approved: 10000, spend: unknown, spent_to_date: unknown, remaining: null, pending: 2000, proposal_budget: null }],
  platforms: { tiktok: { spend: 0, complete: false } }, plans: [], projects: [],
  requests: [{ id: 'r1', campaign_id: 'c1', campaign: 'حملة الربيع', amount: 2000, kind: 'increase', source: 'agent', reason_ar: 'الزيارات أرخص من المتوقع', reason_en: null, requested_at: '2026-12-14', path_done: true }],
  can: { budget_plan: false, export: false }, ...over,
});
const api = (v: BudgetView) => ({ budget: vi.fn().mockResolvedValue(v), decideBudget: vi.fn() }) as unknown as CampaignsApi;

describe('BudgetSection', () => {
  async function shown(v: BudgetView) {
    let tree!: ReactTestRenderer;
    await act(async () => { tree = create(<MemoryRouter><BudgetSection range={{ from: '2026-12-01', to: '2026-12-15' }} ar api={api(v)} /></MemoryRouter>); });
    await act(async () => { await Promise.resolve(); });
    const words = JSON.stringify(tree.toJSON());
    const textOf = (n: unknown): string => typeof n === 'string' ? n : n && typeof n === 'object' && 'children' in n ? ((n as { children: unknown[] }).children ?? []).map(textOf).join('') : '';
    const buttons = tree.root.findAll((n) => n.type === 'button').map(textOf);
    return { words, buttons };
  }
  it('never shows unknown spend as zero', async () => {
    const { words } = await shown(view());
    expect(words).toContain('غير معروف');
    expect(words).not.toMatch(/"0\.00/);
  });
  it('hides the decision buttons without the budget permission', async () => {
    const { words, buttons } = await shown(view());
    expect(words).toContain('طلبات بانتظار القرار');
    expect(words).not.toContain('يحتاج قرارك');
    expect(buttons.some((b) => b.includes('اعتمد'))).toBe(false);
  });
  it('offers the decision to the person who may decide', async () => {
    const { buttons } = await shown(view({ can: { budget_plan: true, export: true } }));
    expect(buttons.some((b) => b.includes('اعتمد'))).toBe(true);
    expect(buttons.some((b) => b.includes('تنزيل الجدول'))).toBe(true);
  });
});

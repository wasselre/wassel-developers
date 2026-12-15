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
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false, useNarrowPage: () => false }));
vi.mock('@/components/ui/standard/Overlay', async (original) => ({ ...(await original<object>()), ...(await import('../campaigns/testKit')).overlayMock }));
const { BudgetSection } = await import('./BudgetSection');

const unknown = { platforms: { tiktok: { spend: null, status: 'unknown' as const } }, total: null, known_part: null, status: 'unknown' as const };
const view = (over: Partial<BudgetView> = {}): BudgetView => ({
  from: '2026-12-01', to: '2026-12-15', coverage: { state: 'covered' }, currency: 'SAR',
  totals: { approved: 10000, spend: null, spend_known_part: 0, remaining: null, waiting: 2000 },
  campaigns: [{ id: 'c1', name: 'حملة الربيع', kind: 'paid', status: 'active', platforms: ['tiktok'], project_id: null, project_name: 'برج', mkt_plan_id: null, mkt_client_id: 'k',
    budget_planned: 10000, budget_approved: 10000, spend: unknown, spent_to_date: unknown, remaining: null, pending: 2000, proposal_budget: null }],
  platforms: { tiktok: { spend: 0, complete: false } }, plans: [], projects: [],
  requests: [{ id: 'r1', campaign_id: 'c1', campaign: 'حملة الربيع', amount: 2000, kind: 'increase', source: 'agent', reason_ar: 'الزيارات أرخص من المتوقع', reason_en: null, requested_at: '2026-12-14', path_done: true, approval_status: null }],
  can: { budget_plan: false, export: false }, ...over,
});
const api = (v: BudgetView, decideBudget = vi.fn()) => ({ budget: vi.fn().mockResolvedValue(v), decideBudget }) as unknown as CampaignsApi;

describe('BudgetSection', () => {
  async function shown(v: BudgetView, decideBudget = vi.fn()) {
    let tree!: ReactTestRenderer;
    await act(async () => { tree = create(<MemoryRouter><BudgetSection range={{ from: '2026-12-01', to: '2026-12-15' }} ar api={api(v, decideBudget)} /></MemoryRouter>); });
    await act(async () => { await Promise.resolve(); });
    const words = JSON.stringify(tree.toJSON());
    const textOf = (n: unknown): string => typeof n === 'string' ? n : n && typeof n === 'object' && 'children' in n ? ((n as { children: unknown[] }).children ?? []).map(textOf).join('') : '';
    const buttons = tree.root.findAll((n) => n.type === 'button').map(textOf);
    return { words, buttons, tree, textOf };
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
  it('names a plan by its name, never by its id', async () => {
    const { tree, textOf } = await shown(view({ plans: [
      { plan_id: '5b1f0c2e-1111-4000-8000-00000000a001', plan_name: 'خطة الإطلاق', approved: 8000, spend: 100, campaigns: 1 },
      { plan_id: '5b1f0c2e-2222-4000-8000-00000000a002', plan_name: null, approved: 2000, spend: 0, campaigns: 1 },
      { plan_id: null, plan_name: null, approved: 0, spend: 0, campaigns: 0 },
    ] }));
    const choice = tree.root.findAll((n) => n.type === 'button' && n.props.role === 'radio' && textOf(n) === 'الخطة')[0]!;
    await act(async () => { choice.props.onClick(); });
    // What is on screen (the row's own key attribute is not text).
    const words = textOf(tree.toJSON());
    expect(words).toContain('خطة الإطلاق');
    expect(words).toContain('خطة بلا اسم');
    expect(words).toContain('بلا خطة');
    expect(words).not.toContain('5b1f0c2e');
  });
  it('greys Approve with the reason while the client’s approval is open or could not be opened', async () => {
    const { tree, textOf, words } = await shown(view({ can: { budget_plan: true, export: false }, requests: [
      { id: 'r1', campaign_id: 'c1', campaign: 'حملة الربيع', amount: 2000, kind: 'increase', source: 'agent', reason_ar: null, reason_en: null, requested_at: '2026-12-14', path_done: false, approval_status: 'waiting' },
      { id: 'r2', campaign_id: 'c1', campaign: 'حملة الصيف', amount: 1000, kind: 'increase', source: 'person', reason_ar: null, reason_en: null, requested_at: '2026-12-14', path_done: false, approval_status: 'unopened' },
    ] }));
    const approve = tree.root.findAll((n) => n.type === 'button' && textOf(n).startsWith('اعتمد'));
    expect(approve).toHaveLength(2);
    expect(approve.every((b) => b.props.disabled === true)).toBe(true);
    expect(words).toContain('بانتظار موافقة العميل على الصرف');
    expect(words).toContain('ارفضه أو اسحبه، ثم اطلبه من جديد');
    // Refuse first and quiet, Approve after it.
    const first = tree.root.findAll((n) => n.type === 'div' && n.props.className === 'budget-request__actions')[0]!.findAll((n) => n.type === 'button');
    expect(textOf(first[0])).toContain('ارفض');
    expect(first[0]!.props.className).toContain('standard-button--quiet');
    expect(first[1]!.props.className).toContain('standard-button--secondary');
  });
  it('names the campaign after a decision, and shows a refused decision in the standard failure banner', async () => {
    const { CampaignError, } = await import('@/lib/marketingCampaigns/api');
    const { ConfirmAction } = await import('@/components/ui/standard/ConfirmAction');
    const { FailureBanner } = await import('@/components/ui/standard/FailureBanner');
    const ok = await shown(view({ can: { budget_plan: true, export: false } }), vi.fn().mockResolvedValue({ id: 'r1', status: 'approved' }));
    await act(async () => { ok.tree.root.findAll((n) => n.type === 'button' && ok.textOf(n).startsWith('اعتمد'))[0]!.props.onClick(); });
    expect(ok.tree.root.findByType(ConfirmAction).props.consequence).toContain('الحد الأعلى الذي يصرف الوكيل والفريق ضمنه');
    await act(async () => { await ok.tree.root.findByType(ConfirmAction).props.onConfirm(); });
    expect(JSON.stringify(ok.tree.toJSON())).toContain('اعتُمدت ميزانية «حملة الربيع».');

    const bad = await shown(view({ can: { budget_plan: true, export: false } }), vi.fn().mockRejectedValue(new CampaignError('approval_path_open', 'x')));
    await act(async () => { bad.tree.root.findAll((n) => n.type === 'button' && bad.textOf(n).startsWith('اعتمد'))[0]!.props.onClick(); });
    await act(async () => { await bad.tree.root.findByType(ConfirmAction).props.onConfirm(); });
    expect(bad.tree.root.findAllByType(FailureBanner)).toHaveLength(1);
    expect(bad.tree.root.findByType(FailureBanner).props.message).toContain('موافقة العميل على الصرف لم تكتمل بعد');
  });
});

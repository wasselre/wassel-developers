/**
 * DEV-only preview of the Marketing «الحملات» screens (CampaignsPage, NewCampaignPage, CampaignPage and its tabs) and the
 * budget section, mounted with a fake in-memory CampaignsApi. Nothing leaves the page: every /api and off-origin request
 * is refused. Opened by scripts/product/rendered/marketing-campaigns.mjs.
 *
 * Query: at=<in-app path, e.g. /m/campaigns/c-board?tab=links> · lang=ar|en · state=loading|empty|failed|noaccess|viewer
 * (viewer: opens Campaigns, every can flag false) · delay=<ms, default 60>.
 */
import { useEffect, type ContextType } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { CampaignsPage } from '@/pages/Marketing/campaigns/CampaignsPage';
import { NewCampaignPage } from '@/pages/Marketing/campaigns/NewCampaignPage';
import { CampaignPage } from '@/pages/Marketing/campaigns/CampaignPage';
import { BudgetSection } from '@/pages/Marketing/spend/BudgetSection';
import { MarketingPageHead } from '@/pages/Marketing/MarketingPageHead';
import { Studio } from '@/pages/Marketing/StudioWorkspace';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { APP_FRAME_CLASS, APP_MAIN_CLASS } from '@/components/layout/appFrame';
import {
  CampaignError, type BudgetView, type CampaignAction, type CampaignDetailData, type CampaignLink, type CampaignList, type CampaignRow,
  type CampaignsApi, type CampaignsCan, type Proposal, type ProposalPlan, type Spend,
} from '@/lib/marketingCampaigns/api';
import { useMarketingClientsStore, type MarketingClientsMe } from '@/lib/marketingClients';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import type { MyAccess } from '@/lib/access/types';
import { setModuleState, setModuleSettled } from '@/lib/modules/state';
import '@/index.css';
import '@/brand.css';
import '@/components/ui/standard/tokens.css';
import i18n from '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('Marketing campaigns fixtures are development-only.');

const params = new URLSearchParams(location.search);
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const ar = language === 'ar';
const state = params.get('state') ?? '';
const at = params.get('at') ?? '/m/campaigns';
const delay = Number(params.get('delay') ?? 60);

// ── Fixtures ────────────────────────────────────────────────────────────────────────────────────────────────────────
const today = new Date();
const iso = (days: number) => new Date(today.getTime() + days * 86400000).toISOString().slice(0, 10);
const stamp = (days: number) => new Date(today.getTime() + days * 86400000).toISOString();

const known = (n: number, platform = 'meta'): Spend => ({ platforms: { [platform]: { spend: n, status: 'known' } }, total: n, known_part: n, status: 'known' });
const unknown = (platform: string): Spend => ({ platforms: { [platform]: { spend: null, status: 'unknown' } }, total: null, known_part: null, status: 'unknown' });
const offlineSpend = (n: number): Spend => ({ platforms: { offline: { spend: n, status: 'known' } }, total: n, known_part: n, status: 'known' });

const allCan: CampaignsCan = { manage: true, offline: true, agent_request: true, agent_approve: true, actions_decide: true, budget_plan: true };
const noCan: CampaignsCan = { manage: false, offline: false, agent_request: false, agent_approve: false, actions_decide: false, budget_plan: false };
const can = state === 'viewer' ? noCan : allCan;

function row(over: Partial<CampaignRow>): CampaignRow {
  return {
    id: 'c-meta', ref: 'CMP-101', name: ar ? 'شقق العائلات – سدر' : 'Family flats – Sidr', kind: 'paid', status: 'active', origin: 'person', platforms: ['meta'], offline_medium: null,
    objective: 'leads', goal: null, project_id: 'p1', project_name: ar ? 'واحة سدر' : 'Sidr Oasis', mkt_client_id: 'k1', mkt_identity_id: null, mkt_plan_id: null,
    starts_on: iso(-40), ends_on: iso(30), budget_planned: 60000, budget_approved: 60000, agent_state: 'on',
    agent_limits: { max_total: 60000, shift_pct: 20, pause_after_visits: 5, pause_cost_per_visit: 350, stop_units_left: 3 }, archived: false, meta_campaign_ids: ['120200000000001'],
    proposal: null, budget_request: null, waiting_actions: 0, spend: known(18450.5), spent_to_date: known(32100.75),
    funnel: { interested: 142, visits: 38, bookings: 9, sales: 4, value: 4200000, value_known_part: 4200000, value_missing: 0, open_bookings: 3 },
    measures: { cost_per_interested: 129.93, cost_per_visit: 485.54, cost_per_booking: 2050.06, cost_per_sale: 4612.63, roas: 227.6 },
    ...over,
  };
}

const metaRow = row({ budget_request: { id: 'br-1', amount: 15000, kind: 'increase', source: 'agent' }, waiting_actions: 1 });
const tiktokRow = row({
  id: 'c-tiktok', ref: 'CMP-102', name: ar ? 'فيديوهات الجولة – تيك توك' : 'Tour videos – TikTok', platforms: ['tiktok'], agent_state: 'off', meta_campaign_ids: [],
  spend: unknown('tiktok'), spent_to_date: unknown('tiktok'), budget_approved: 20000, budget_planned: 20000,
  funnel: { interested: 21, visits: 4, bookings: 1, sales: 0, value: 0, value_known_part: 0, value_missing: 0, open_bookings: 1 },
  measures: { cost_per_interested: null, cost_per_visit: null, cost_per_booking: null, cost_per_sale: null, roas: null },
});
const boardRow = row({
  id: 'c-board', ref: 'CMP-103', name: ar ? 'لوحات طريق الملك فهد' : 'King Fahd Road billboards', kind: 'offline', platforms: [], offline_medium: 'billboard', agent_state: 'off',
  meta_campaign_ids: [], spend: offlineSpend(24000), spent_to_date: offlineSpend(24000), budget_approved: 30000, budget_planned: 30000,
  funnel: { interested: 17, visits: 5, bookings: 1, sales: 1, value: 980000, value_known_part: 980000, value_missing: 0, open_bookings: 0 },
  measures: { cost_per_interested: 1411.76, cost_per_visit: 4800, cost_per_booking: 24000, cost_per_sale: 24000, roas: 40.8 },
});
const agentRow = row({
  id: 'c-agent', ref: 'CMP-104', name: ar ? 'مقترح الوكيل – فلل الندى' : 'Agent proposal – Nada villas', origin: 'agent', status: 'planning', platforms: ['meta', 'snapchat'],
  agent_state: 'off', meta_campaign_ids: [], budget_approved: null, budget_planned: 45000, project_id: 'p2', project_name: ar ? 'فلل الندى' : 'Nada Villas',
  proposal: { id: 'pr-1', status: 'proposed', created_at: stamp(-1) }, spend: { platforms: {}, total: null, known_part: null, status: 'none' },
  spent_to_date: { platforms: {}, total: null, known_part: null, status: 'none' },
  funnel: { interested: 0, visits: 0, bookings: 0, sales: 0, value: null, value_known_part: null, value_missing: 0, open_bookings: 0 },
  measures: { cost_per_interested: null, cost_per_visit: null, cost_per_booking: null, cost_per_sale: null, roas: null },
});
const agentNewRow = { ...agentRow, id: 'c-agent-new', ref: 'CMP-105', name: ar ? 'مقترح لعميل جديد' : 'Proposal for a new client', proposal: { id: 'pr-2', status: 'proposed' as const, created_at: stamp(-1) } };

const listFixture = (): CampaignList => ({
  from: iso(-30), to: iso(0), coverage: { state: 'outside_import' }, currency: 'SAR',
  campaigns: state === 'empty' ? [] : [metaRow, tiktokRow, boardRow, agentRow],
  totals: state === 'empty'
    ? { interested: 0, visits: 0, bookings: 0, sales: 0, value: 0, value_known_part: 0, value_missing: 0, open_bookings: 0, cost_per_interested: null, cost_per_visit: null, cost_per_booking: null, cost_per_sale: null, roas: null, spend: 0, spend_known_part: 0, spend_complete: true, budget_approved: 0 }
    : { interested: 180, visits: 47, bookings: 11, sales: 5, value: 5180000, value_known_part: 5180000, value_missing: 1, open_bookings: 4,
      cost_per_interested: null, cost_per_visit: null, cost_per_booking: null, cost_per_sale: null, roas: null, spend: null, spend_known_part: 42450.5, spend_complete: false, budget_approved: 110000 },
  attention: state === 'empty' ? [] : [
    { kind: 'proposal', campaign_id: 'c-agent', campaign: agentRow.name, at: stamp(-1), amount: 45000, path_done: true, approval_status: null },
    { kind: 'budget_request', id: 'br-1', campaign_id: 'c-meta', campaign: metaRow.name, at: stamp(-2), amount: 15000, path_done: true, approval_status: null,
      reason_ar: 'أفضل إعلان تنتهي ميزانيته قبل نهاية الحملة بأسبوعين.', reason_en: 'The best ad runs out of budget two weeks before the campaign ends.' },
    { kind: 'budget_request', id: 'br-2', campaign_id: 'c-tiktok', campaign: tiktokRow.name, at: stamp(-1), amount: 8000, path_done: false, approval_status: 'waiting',
      reason_ar: null, reason_en: null },
    { kind: 'action', id: 'a-2', campaign_id: 'c-meta', campaign: metaRow.name, at: stamp(-3), action: 'shift_budget', status: 'proposed',
      reason_ar: 'زيارة ميتا أرخص بـ 40% من سناب شات في آخر أسبوعين.', reason_en: 'A Meta visit cost 40% less than Snapchat over the last two weeks.' },
    { kind: 'action', id: 'a-4', campaign_id: 'c-meta', campaign: metaRow.name, at: stamp(-4), action: 'pause', status: 'waiting',
      reason_ar: 'إعلان صور المطبخ تجاوزت زيارته 350 ريالاً.', reason_en: 'The kitchen photos ad went over 350 riyals a visit.' },
  ],
  can,
});

const action = (over: Partial<CampaignAction>): CampaignAction => ({
  id: 'a-1', kind: 'pause', source: 'agent', mode: 'act', status: 'done', platform: 'meta', target: {}, reason_ar: 'تكلفة الزيارة تجاوزت 350 ريالاً بعد 5 زيارات.',
  reason_en: 'The cost per visit went over 350 riyals after 5 visits.', evidence: {}, waiting_for: null, rule_id: null, rule: null,
  created_at: stamp(-6), decided_at: null, done_at: stamp(-6), result: null, decided_by: null, ...over,
});

const link = (over: Partial<CampaignLink>): CampaignLink => ({
  id: 'l-1', code: 'WSL-1A2B3C4D', label: ar ? 'لوحة طريق الملك فهد – شمال' : 'King Fahd Road – north', placement: 'billboard', destination: 'whatsapp',
  target_url: null, whatsapp_phone: '966500000001', whatsapp_text: null, active: true, hits: 312, last_hit_at: stamp(-1), hits_in_period: 120, messages: 41, interested: 12,
  days: [], ...over,
});

const plan = (history: boolean): ProposalPlan => ({
  engine: 'v1', project_id: 'p2', project_name: ar ? 'فلل الندى' : 'Nada Villas', goal_kind: 'sell_units', goal_count: 6, goal_text: ar ? 'فلل أربع غرف قبل نهاية مارس' : 'Four-bedroom villas before the end of March',
  budget: 45000, starts_on: iso(3), ends_on: iso(59), weeks: 8,
  inventory: { available_units: 14, price: { min: 1650000, max: 2100000 }, area: { min: 320, max: 410 }, unit_types: ar ? ['فيلا دوبلكس', 'فيلا مستقلة'] : ['Duplex villa', 'Detached villa'], sold_out: false },
  history: history
    ? { campaigns: 5, spend: 182000, visits: 390, sales: 21, cost_per_visit: 466.67, visit_to_sale: 0.054, per_platform: { meta: 410, snapchat: 560 } }
    : { campaigns: 0, spend: null, visits: null, sales: null, cost_per_visit: null, visit_to_sale: null, per_platform: {} },
  platforms: [
    { platform: 'meta', amount: 27000, share: 60, reason_ar: 'أرخص زيارة في حملاتكم السابقة.', reason_en: 'The cheapest visit in your past campaigns.', cost_per_visit_seen: history ? 410 : null },
    { platform: 'snapchat', amount: 13500, share: 30, reason_ar: 'يصل إلى العائلات الشابة في الرياض.', reason_en: 'Reaches young families in Riyadh.' },
    { platform: 'reserve', amount: 4500, share: 10, reason_ar: 'للتجربة ونقلها إلى الأفضل.', reason_en: 'For testing, moved to what works.' },
  ],
  connected: ['meta', 'snapchat'],
  tiers: [
    { budget: 30000, visits_low: history ? 55 : null, visits_high: history ? 70 : null, sales_low: history ? 2 : null, sales_high: history ? 4 : null, chosen: false },
    { budget: 45000, visits_low: history ? 85 : null, visits_high: history ? 105 : null, sales_low: history ? 4 : null, sales_high: history ? 6 : null, chosen: true },
    { budget: 60000, visits_low: history ? 110 : null, visits_high: history ? 135 : null, sales_low: history ? 5 : null, sales_high: history ? 8 : null, chosen: false },
  ],
  audiences: [{ ar: 'عائلات في شمال الرياض، 30 إلى 45 سنة', en: 'Families in north Riyadh, 30 to 45', kind: 'geo' }],
  messages: [{ angle: 'space', title_ar: 'مساحة لكل فرد', title_en: 'Room for everyone', line_ar: 'فلل أربع غرف بحديقة خاصة.', line_en: 'Four-bedroom villas with a private garden.', platforms: ['meta', 'snapchat'] }],
  landing: { kind: 'whatsapp', ar: 'محادثة واتساب برسالة أولى تحمل رمز الحملة.', en: 'A WhatsApp chat whose first message carries the campaign code.' },
  limits: { max_total: 45000, shift_pct: 20, pause_after_visits: 5, pause_cost_per_visit: 600, stop_units_left: 2 },
  question: history ? null : { expected_weekly_visits: 12, current_weekly_visits: 4, ar: 'كم زيارة يستقبلها مكتب المبيعات أسبوعياً الآن؟', en: 'How many visits does the sales office take a week now?' },
  steps: [{ ar: 'قرأ 14 وحدة متاحة وأسعارها.', en: 'Read 14 available units and their prices.', detail: null }],
});
// Without history the client's spend approval is still open, so «اعتمد المقترح» waits with its reason.
const proposal = (history: boolean, id: string): Proposal => ({ id, status: 'proposed', approval_status: history ? null : 'waiting', path_done: history, input: {}, plan: plan(history), feasibility: {}, created_at: stamp(-1), approved_at: null, versions: 1 });

function detailFixture(id: string): CampaignDetailData {
  const base = { from: iso(-30), to: iso(0), coverage: { state: 'covered' as const }, currency: 'SAR', weeks: [], ads: [], platforms: {}, links: [], costs: [], actions: [],
    proposal: null, budget_requests: [], quality: { interested: 0 }, whatsapp_lines: ['966500000001'], can: { ...can, push: can.manage } };
  const extra = { note: null, audience: null, offer: null, destination_url: 'https://example.com/sidr', spend_path_done: true };
  switch (id) {
    case 'c-meta': return { ...base, campaign: { ...metaRow, ...extra },
      weeks: [-28, -21, -14, -7].map((d, i) => ({ week: iso(d), visits: [6, 9, 11, 12][i]! })),
      ads: [
        { meta_id: '120210000000001', name: ar ? 'فيديو الواجهة' : 'Front video', status: 'ACTIVE', platform: 'meta', spend: 9800.25, interested: 80, visits: 24, bookings: 6, sales: 3, cost_per_visit: 408.34, paused_by_agent: false },
        { meta_id: '120210000000002', name: ar ? 'صور المطبخ' : 'Kitchen photos', status: 'PAUSED', platform: 'meta', spend: null, interested: 12, visits: 2, bookings: 0, sales: 0, cost_per_visit: null, paused_by_agent: true },
      ],
      platforms: { meta: { spend: 18450.5, status: 'known' } },
      links: [link({ id: 'l-9', code: 'WSL-9Z8Y7X6W', label: ar ? 'معرض الرياض – المنصة' : 'Riyadh exhibition stand', placement: 'exhibition' })],
      actions: [
        action({ id: 'a-2', kind: 'shift_budget', mode: 'suggest', status: 'proposed', created_at: stamp(-3), done_at: null,
          reason_ar: 'زيارة ميتا أرخص بـ 40% من سناب شات في آخر أسبوعين.', reason_en: 'A Meta visit cost 40% less than Snapchat over the last two weeks.' }),
        action({ id: 'a-3', kind: 'raise_budget', mode: 'suggest', status: 'waiting', waiting_for: 'budget_approval', created_at: stamp(-2), done_at: null,
          reason_ar: 'أفضل إعلان تنتهي ميزانيته قبل نهاية الحملة.', reason_en: 'The best ad runs out of budget before the campaign ends.' }),
        action({ id: 'a-4', kind: 'pause', mode: 'act', status: 'waiting', waiting_for: 'platform_changes_off', created_at: stamp(-4), done_at: null,
          reason_ar: 'إعلان صور المطبخ تجاوزت زيارته 350 ريالاً.', reason_en: 'The kitchen photos ad went over 350 riyals a visit.' }),
        action({ id: 'a-1' }),
      ],
      budget_requests: [
        { id: 'br-1', amount: 15000, kind: 'increase', source: 'agent', status: 'pending', reason_ar: 'أفضل إعلان تنتهي ميزانيته قبل نهاية الحملة بأسبوعين.', reason_en: 'The best ad runs out of budget two weeks before the campaign ends.',
          requested_at: stamp(-2), decided_at: null, decision_note: null, requested_by: null, decided_by: null, approval_status: null, path_done: true, can_withdraw: can.budget_plan },
        { id: 'br-0', amount: 60000, kind: 'initial', source: 'person', status: 'approved', reason_ar: null, reason_en: null, requested_at: stamp(-41), decided_at: stamp(-40), decision_note: null, requested_by: null, decided_by: null,
          approval_status: 'approved', path_done: true, can_withdraw: false },
      ] };
    case 'c-tiktok': return { ...base, campaign: { ...tiktokRow, ...extra }, platforms: { tiktok: { spend: null, status: 'unknown' } },
      budget_requests: [
        { id: 'br-2', amount: 8000, kind: 'increase', source: 'person', status: 'pending', reason_ar: null, reason_en: null, requested_at: stamp(-1), decided_at: null, decision_note: null,
          requested_by: null, decided_by: null, approval_status: 'unopened', path_done: false, can_withdraw: can.budget_plan },
      ] };
    case 'c-board': return { ...base, campaign: { ...boardRow, ...extra },
      links: [
        link({}),
        link({ id: 'l-2', code: 'WSL-5E6F7G8H', label: ar ? 'لوحة طريق الملك فهد – جنوب' : 'King Fahd Road – south', destination: 'website', whatsapp_phone: null, target_url: 'https://example.com/sidr', hits: 88, hits_in_period: 30, messages: 0, interested: 3 }),
      ],
      costs: [
        { id: 'k-1', day: iso(-35), amount: 18000, kind: 'media', note: ar ? 'إيجار اللوحتين لشهر' : 'Two boards for a month', reference: 'INV-2291', by: null },
        { id: 'k-2', day: iso(-36), amount: 6000, kind: 'print', note: null, reference: null, by: null },
      ] };
    case 'c-agent': return { ...base, campaign: { ...agentRow, ...extra }, proposal: proposal(true, 'pr-1') };
    case 'c-agent-new': return { ...base, campaign: { ...agentNewRow, ...extra }, proposal: proposal(false, 'pr-2') };
    default: throw new CampaignError('campaign_not_found', 'campaign_not_found');
  }
}

const budgetFixture = (): BudgetView => ({
  from: iso(-30), to: iso(0), coverage: { state: 'outside_import' }, currency: 'SAR',
  totals: { approved: 110000, spend: null, spend_known_part: 56100.75, remaining: null, waiting: 23000 },
  campaigns: [
    { id: 'c-meta', name: metaRow.name, kind: 'paid', status: 'active', platforms: ['meta'], project_id: 'p1', project_name: metaRow.project_name, mkt_plan_id: null, mkt_client_id: 'k1',
      budget_planned: 60000, budget_approved: 60000, spend: known(18450.5), spent_to_date: known(32100.75), remaining: 27899.25, pending: 15000, proposal_budget: null },
    { id: 'c-tiktok', name: tiktokRow.name, kind: 'paid', status: 'active', platforms: ['tiktok'], project_id: 'p1', project_name: tiktokRow.project_name, mkt_plan_id: null, mkt_client_id: 'k1',
      budget_planned: 20000, budget_approved: 20000, spend: unknown('tiktok'), spent_to_date: { platforms: { tiktok: { spend: 4000, status: 'partial' } }, total: null, known_part: 4000, status: 'partial' },
      remaining: null, pending: 8000, proposal_budget: null },
    { id: 'c-board', name: boardRow.name, kind: 'offline', status: 'active', platforms: [], project_id: 'p1', project_name: boardRow.project_name, mkt_plan_id: null, mkt_client_id: 'k1',
      budget_planned: 30000, budget_approved: 30000, spend: offlineSpend(24000), spent_to_date: offlineSpend(24000), remaining: 6000, pending: null, proposal_budget: null },
  ],
  platforms: { meta: { spend: 18450.5, complete: true }, tiktok: { spend: 4000, complete: false }, offline: { spend: 24000, complete: true } },
  plans: [
    { plan_id: '5b1f0c2e-0000-4000-8000-00000000a001', plan_name: ar ? 'خطة إطلاق واحة سدر' : 'Sidr Oasis launch plan', approved: 80000, spend: 50600.75, campaigns: 2 },
    { plan_id: '5b1f0c2e-0000-4000-8000-00000000a002', plan_name: null, approved: 30000, spend: 5500, campaigns: 1 },
    { plan_id: null, plan_name: null, approved: 0, spend: 0, campaigns: 0 },
  ],
  projects: [{ project_id: 'p1', project_name: metaRow.project_name, approved: 110000, spend: 56100.75, campaigns: 3 }],
  requests: [
    { id: 'br-1', campaign_id: 'c-meta', campaign: metaRow.name, amount: 15000, kind: 'increase', source: 'agent', reason_ar: 'أفضل إعلان تنتهي ميزانيته قبل نهاية الحملة بأسبوعين.',
      reason_en: 'The best ad runs out of budget two weeks before the campaign ends.', requested_at: stamp(-2), path_done: true, approval_status: null },
    { id: 'br-2', campaign_id: 'c-tiktok', campaign: tiktokRow.name, amount: 8000, kind: 'increase', source: 'person', reason_ar: null, reason_en: null, requested_at: stamp(-1), path_done: false, approval_status: 'unopened' },
  ],
  can: { budget_plan: can.budget_plan, export: can.budget_plan },
});

// ── Fake API: in memory, a short delay, state switches ─────────────────────────────────────────────────────────────
const calls: Array<{ method: string; args: unknown[] }> = [];
const failedOnce = new Set<string>();
const never = new Promise<never>(() => undefined);
async function answer<T>(method: string, args: unknown[], make: () => T): Promise<T> {
  calls.push({ method, args });
  if (state === 'loading') return never;
  await new Promise((resolve) => setTimeout(resolve, delay));
  if (state === 'noaccess') throw new CampaignError('access_denied', 'access_denied');
  if (state === 'failed' && !failedOnce.has(method)) { failedOnce.add(method); throw new Error('SIMULATED read failure'); }
  return structuredClone(make());
}
const api: CampaignsApi = {
  list: (...args) => answer('list', args, listFixture),
  get: (...args) => answer('get', args, () => detailFixture(args[0])),
  budget: (...args) => answer('budget', args, budgetFixture),
  save: (...args) => answer('save', args, () => ({ id: 'c-new' })),
  propose: (...args) => answer('propose', args, () => ({ campaign_id: 'c-agent', proposal_id: 'pr-1' })),
  editProposal: (...args) => answer('editProposal', args, () => ({ proposal_id: 'pr-1' })),
  decideProposal: (...args) => answer('decideProposal', args, () => ({ status: 'approved' })),
  setAgent: (...args) => answer('setAgent', args, () => ({ state: args[1], limits: args[2] ?? {} })),
  decideAction: (...args) => answer('decideAction', args, () => ({ status: 'approved' })),
  requestBudget: (...args) => answer('requestBudget', args, () => ({ id: 'br-new' })),
  decideBudget: (...args) => answer('decideBudget', args, () => ({ id: args[0], status: 'approved' })),
  withdrawBudget: (...args) => answer('withdrawBudget', args, () => ({ id: args[0], status: 'withdrawn' })),
  saveCost: (...args) => answer('saveCost', args, () => ({ id: 'k-new' })),
  deleteCost: (...args) => answer('deleteCost', args, () => ({ deleted: true })),
  saveLink: (...args) => answer('saveLink', args, () => ({ id: 'l-new', code: 'WSL-NEW00001' })),
  rules: (...args) => answer('rules', args, () => ({ rules: [], campaigns: [], can_act: false })),
  rule: (...args) => answer('rule', args, () => ({ actions: [], can_act: false })),
  ruleAct: (...args) => answer('ruleAct', args, () => ({})),
};

// ── Environment: no network, a signed-in person, the role the state asks for, one marketing client ─────────────────
const nativeFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) throw new Error('Marketing campaigns fixtures block all API and external requests.');
  return nativeFetch(input, init);
};
const actor = '00000000-0000-4000-8000-000000000004';
useAppStore.setState({ initialized: true, language, authUid: actor, authEmail: 'actor@example.invalid', currentUserId: actor, users: [], profiles: [], roles: [], models: [], records: {} });
const keys = state === 'noaccess' ? [] : state === 'viewer' ? ['campaigns.view']
  : ['campaigns.view', 'campaigns.manage', 'campaigns.offline', 'campaigns.agent_request', 'campaigns.agent_approve', 'campaigns.actions_decide', 'campaigns.budget_plan'];
const me = { user_id: actor, is_owner: false, workspaces: [{ kind: 'marketing', member: true, permissions: Object.fromEntries(keys.map((k) => [k, 'all'])) }] } as unknown as MyAccess;
useAccessStore.setState({ me, status: 'ready' });
const clientsMe: MarketingClientsMe = {
  default_client_id: 'k1', has_agency_clients: false, agency_clients_open: false, scope: 'all' as MarketingClientsMe['scope'],
  can: { manage: false, staff: false, publishing: false, approvals: false, client_answer: false },
  clients: [{ id: 'k1', is_default: true, name_ar: 'الشركة', name_en: 'The company', status: 'active', sales_source: 'wassel', note: null, created_at: stamp(-400), writing_profile_id: null } as MarketingClientsMe['clients'][number]],
};
useMarketingClientsStore.setState({ me: clientsMe, status: 'ready', error: null });
setModuleState([]); setModuleSettled(true); void i18n.changeLanguage(language);
Object.assign(window, { marketingCampaignsCalls: calls });

const studio = {
  instagram: { ready: true, connected: false, handle: '' }, currency: 'SAR', ar, userId: actor, project: '', setProject: () => undefined,
  reload: async () => undefined, act: async () => ({}), busy: false, text: (a: string, e: string) => (ar ? a : e),
  projectName: (id: string | null) => (id === 'p2' ? (ar ? 'فلل الندى' : 'Nada Villas') : ar ? 'واحة سدر' : 'Sidr Oasis'), personName: () => (ar ? 'عضو الفريق' : 'Team member'),
  href: (path: string) => path,
  data: { projects: [{ id: 'p1', project_name: ar ? 'واحة سدر' : 'Sidr Oasis' }, { id: 'p2', project_name: ar ? 'فلل الندى' : 'Nada Villas' }], campaigns: [], content: [], tasks: [], publications: [], execution: [] },
} as unknown as NonNullable<ContextType<typeof Studio>>;

function BudgetFixture() {
  const range = { from: iso(-30), to: iso(0) };
  return <div className="mw-page"><MarketingPageHead title={ar ? 'الميزانية' : 'Budget'} /><BudgetSection range={range} ar={ar} api={api} /></div>;
}

function Preview() {
  useEffect(() => { document.documentElement.lang = language; document.documentElement.dir = ar ? 'rtl' : 'ltr'; }, []);
  return (
    <MemoryRouter initialEntries={[at]}>
      <UndoProvider><Studio.Provider value={studio}>
        <div className={APP_FRAME_CLASS}><div className="main-content"><main className={APP_MAIN_CLASS}>
          <Routes>
            <Route path="/m/campaigns" element={<CampaignsPage api={api} />} />
            <Route path="/m/campaigns/new" element={<NewCampaignPage api={api} />} />
            <Route path="/m/campaigns/:campaignId" element={<CampaignPage api={api} content={<p>{ar ? 'محتوى الحملة (معاينة)' : 'Campaign content (preview)'}</p>} />} />
            <Route path="/m/budget" element={<BudgetFixture />} />
            <Route path="*" element={<CampaignsPage api={api} />} />
          </Routes>
        </main></div></div>
      </Studio.Provider></UndoProvider>
    </MemoryRouter>
  );
}
createRoot(document.getElementById('root')!).render(<Preview />);

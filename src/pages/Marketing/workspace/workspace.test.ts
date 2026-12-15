import { describe, expect, it } from 'vitest';
import type { MyAccess } from '@/lib/access/types';
import type { CostReport } from '@/lib/campaignResults/client';
import { PAGE_GRANTS } from '@/lib/access/pages';
import { explain, needsReload, type Readiness } from './api';
import { changeLines, conditionText, counted, factValue, monthWeeks, orderFacts, riyadhDay, riyadhInstant, WORDS } from './facts';
import { WORKSPACE_TABS, landingTab, linkOfPath, pathAllowed, tabDestination, tabOfPath, visibleLinks, visibleTabs } from './nav';
import { costReportLines, resultsByProject } from './results';
import { capabilityRows } from './ReadinessPage';
import { factNamesFrom } from './useFactNames';
import type { AppModel, AppRecord } from '@/types';

const role = (keys: string[]): MyAccess => ({
  user_id: 'u', is_owner: false,
  workspaces: [{ kind: 'marketing', member: true, permissions: Object.fromEntries(keys.map((k) => [k, 'all'])) }],
} as unknown as MyAccess);

describe('one bar of seven sections', () => {
  it('is the owner’s seven, in order, each with Arabic and English', () => {
    expect(WORKSPACE_TABS.map((t) => t.key)).toEqual(['home', 'plans', 'campaigns', 'content', 'engagement', 'market', 'results']);
    expect(WORKSPACE_TABS.map((t) => t.ar)).toEqual(['الرئيسية', 'الخطط', 'الحملات', 'المحتوى', 'التفاعل', 'السوق', 'النتائج']);
    for (const t of WORKSPACE_TABS) { expect(t.en).toBeTruthy(); for (const l of t.links) expect(l.ar && l.en).toBeTruthy(); }
  });
  it('names a PAGE_GRANTS page for every tab and link', () => {
    for (const t of WORKSPACE_TABS) {
      expect(PAGE_GRANTS[t.page], t.page).toBeDefined();
      for (const l of t.links) if (l.page) expect(PAGE_GRANTS[l.page], l.page).toBeDefined();
    }
  });
  it('gives every view inside a section its own key, apart from the requests every member works from', () => {
    const keys = WORKSPACE_TABS.flatMap((t) => t.links).filter((l) => l.page).map((l) => l.page!);
    const shared = keys.filter((k, i) => keys.indexOf(k) !== i);
    expect(shared).toEqual([]);
    expect(WORKSPACE_TABS.flatMap((t) => t.links).filter((l) => !l.page).map((l) => l.to)).toEqual(['/m/content']);
  });
  it('puts every existing page in its section, at its old address', () => {
    const at: Record<string, string> = {
      '/m': 'home', '/m/readiness': 'home',
      '/m/plans': 'plans', '/m/projects/123': 'plans', '/m/clients': 'plans', '/m/clients/abc': 'plans',
      '/m/campaigns': 'campaigns', '/m/campaigns/9': 'campaigns', '/m/rules/5': 'campaigns', '/m/spend': 'campaigns', '/m/connections': 'campaigns',
      '/m/content/9': 'content', '/m/my-work': 'content', '/m/studio/brand': 'content', '/m/studio/designer/learn': 'content', '/m/studio/brochures': 'content',
      '/m/library': 'content', '/m/calendar': 'content', '/m/publishing': 'content', '/m/social': 'content',
      '/m/engagement': 'engagement', '/m/market': 'market', '/m/market/competitors/7': 'market', '/m/market/opportunities': 'market', '/m/competitors': 'market',
      '/m/results': 'results', '/m/social/results': 'results',
    };
    for (const [path, key] of Object.entries(at)) expect(tabOfPath(path)?.key, path).toBe(key);
    expect(tabOfPath('/m/settings')).toBeUndefined();
    expect(tabOfPath('/m/studiofoo')).toBeUndefined();
    expect(linkOfPath(tabOfPath('/m/social/results'), '/m/social/results')?.to).toBe('/m/social/results');
    expect(linkOfPath(tabOfPath('/m/social'), '/m/social')?.to).toBe('/m/social');
    expect(linkOfPath(tabOfPath('/m/studio/profiles/1'), '/m/studio/profiles/1')?.to).toBe('/m/studio');
    expect(linkOfPath(tabOfPath('/m/studio/brand'), '/m/studio/brand')?.to).toBe('/m/studio/brand');
  });
  it('links only where a role can go, inside Marketing', () => {
    const writer = role(['content.view', 'studio.view', 'overview.view', 'facts.view']);
    expect(pathAllowed(writer, '/m/content?project=1')).toBe(true);
    expect(pathAllowed(writer, '/m/campaigns?project=1')).toBe(false);
    expect(pathAllowed(writer, '/m/results')).toBe(false);
    expect(pathAllowed(writer, '/m/calendar')).toBe(false); // the calendar has its own key now
    expect(pathAllowed(role(['content.calendar_view']), '/m/calendar')).toBe(true);
    expect(pathAllowed(writer, '/model/all_projects')).toBe(true);
    // Competitor watch needs /api/marketing, which this product does not serve (AGENTS.md rule 10).
    expect(pathAllowed(role(['performance.view']), '/m/competitors')).toBe(false);
  });
  it('shows a role only what it holds', () => {
    // A writer as the release seeds them: the old keys plus the views they opened before.
    const writer = role(['content.view', 'studio.view', 'studio.make', 'overview.view', 'content.calendar_view', 'content.publishing_view', 'content.accounts_view', 'studio.brand_view', 'plans.view', 'engagement.view']);
    expect(visibleTabs(writer).map((t) => t.key)).toEqual(['home', 'plans', 'content', 'engagement']);
    expect(visibleLinks(WORKSPACE_TABS.find((t) => t.key === 'content'), writer).map((l) => l.to))
      .toEqual(['/m/content', '/m/studio', '/m/studio/brand', '/m/calendar', '/m/publishing', '/m/social']);
    // The Results release seeds performance.view's roles with sources_view and reports_view, not the funnel (money).
    const analyst = role(['performance.view', 'performance.sources_view', 'performance.reports_view', 'performance.posts_view', 'campaigns.view', 'rules.view', 'overview.view', 'facts.view', 'market_watch.view']);
    expect(visibleTabs(analyst).map((t) => t.key)).toEqual(['home', 'plans', 'campaigns', 'market', 'results']);
    const plans = WORKSPACE_TABS.find((t) => t.key === 'plans')!;
    expect(tabDestination(plans, analyst)).toBe('/m/projects');
    const results = WORKSPACE_TABS.find((t) => t.key === 'results')!;
    expect(visibleLinks(results, analyst).map((l) => l.to)).toEqual(['/m/results/sources', '/m/results/reports', '/m/social/results']);
    expect(visibleLinks(results, role(['performance.view'])).map((l) => l.to)).toEqual([]);
    // campaigns.view also reads the connections list (marketing_connections); spend has its own key.
    expect(visibleLinks(WORKSPACE_TABS.find((t) => t.key === 'campaigns'), role(['campaigns.view'])).map((l) => l.to)).toEqual(['/m/campaigns', '/m/connections']);
    expect(visibleTabs(role([]))).toEqual([]);
  });
  it('opens a section at a permitted child when its parent page is denied', () => {
    const campaigns = WORKSPACE_TABS.find((t) => t.key === 'campaigns')!;
    const rulesOnly = role(['rules.view']);
    expect(visibleTabs(rulesOnly).map((t) => t.key)).toEqual(['campaigns']);
    expect(tabDestination(campaigns, rulesOnly)).toBe('/m/rules');
    expect(visibleLinks(campaigns, rulesOnly).map((l) => l.to)).toEqual(['/m/rules']);

    const spendOnly = role(['ads.spend_view']);
    expect(visibleTabs(spendOnly).map((t) => t.key)).toEqual(['campaigns']);
    expect(tabDestination(campaigns, spendOnly)).toBe('/m/spend');
    // Wassel no longer reviews ads (owner, 13 November 2026): ads.review opens no tab or link.
    expect(visibleTabs(role(['ads.review']))).toEqual([]);
    expect(visibleLinks(campaigns, role(['ads.spend_view', 'ads.review'])).map((l) => l.to)).toEqual(['/m/spend']);
    expect(campaigns.links.some((l) => l.to === '/m/ad-reviews')).toBe(false);

    const content = WORKSPACE_TABS.find((t) => t.key === 'content')!;
    const studioOnly = role(['studio.view']);
    expect(visibleTabs(studioOnly).map((t) => t.key)).toEqual(['content']);
    expect(tabDestination(content, studioOnly)).toBe('/m/content');
    expect(pathAllowed(studioOnly, '/m/content')).toBe(true);
    expect(pathAllowed(studioOnly, '/m/studio')).toBe(true);
    expect(pathAllowed(role([]), '/m/content')).toBe(false);
    const calendarOnly = role(['content.calendar_view']);
    expect(visibleTabs(calendarOnly).map((t) => t.key)).toEqual(['content']);
    expect(tabDestination(content, calendarOnly)).toBe('/m/calendar');

    const results = WORKSPACE_TABS.find((t) => t.key === 'results')!;
    const postResultsOnly = role(['performance.posts_view']);
    expect(visibleTabs(postResultsOnly).map((t) => t.key)).toEqual(['results']);
    expect(tabDestination(results, postResultsOnly)).toBe('/m/social/results');
    expect(visibleTabs(role([]))).toEqual([]);
  });
  it('opens Plans at the plans now that it holds them, and at Projects for a role without them', () => {
    const plans = WORKSPACE_TABS.find((t) => t.key === 'plans')!;
    expect(plans.pending).toBeUndefined();
    expect(tabDestination(plans, role(['plans.view', 'facts.view']))).toBe('/m/plans');
    expect(tabDestination(plans, role(['plans.view']))).toBe('/m/plans');
    expect(tabDestination(plans, role(['facts.view']))).toBe('/m/projects');
    const market = WORKSPACE_TABS.find((t) => t.key === 'market')!;
    expect(tabDestination(market, role(['market_watch.view', 'market_watch.competitors_view']))).toBe('/m/market');
    expect(tabDestination(market, role(['market_watch.view', 'market_watch.opportunities_view']))).toBe('/m/market/opportunities');
    expect(linkOfPath(market, '/m/market/competitors/7')?.to).toBe('/m/market');
  });
  it('lands a role without the home on a section that holds something, never an empty one ahead of it', () => {
    // A role holding the Market section but none of its views lands where it can do something: Results (its sources key).
    expect(landingTab(role(['market_watch.view', 'performance.view', 'performance.sources_view']))?.key).toBe('results');
    // With the competitors view (seeded with market_watch.view), Market comes first, in bar order.
    expect(landingTab(role(['market_watch.view', 'market_watch.competitors_view', 'performance.view', 'performance.sources_view']))?.key).toBe('market');
    expect(landingTab(role(['plans.view', 'facts.view', 'performance.view']))?.key).toBe('plans');
    expect(landingTab(role(['engagement.view']))?.key).toBe('engagement');
    expect(landingTab(role([]))).toBeUndefined();
  });
});

describe('dates on the calendar', () => {
  it('reads an instant as Riyadh’s day', () => {
    expect(riyadhDay('2026-11-03T22:30:00Z')).toBe('2026-11-04');
    expect(riyadhDay('2026-11-03T20:59:00Z')).toBe('2026-11-03');
    expect(riyadhDay(null)).toBeNull();
    expect(riyadhDay('not a date')).toBeNull();
    expect(riyadhInstant('2026-11-20')).toBe('2026-11-20T09:00:00+03:00');
    expect(riyadhDay(riyadhInstant('2026-11-20'))).toBe('2026-11-20');
  });
  it('lays a month out in Saudi weeks, Sunday to Saturday', () => {
    const weeks = monthWeeks(2026, 10); // November 2026 starts on a Sunday
    expect(weeks[0]?.[0]).toBe('2026-11-01');
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks.at(-1)?.[6]).toBe('2026-12-05');
    const feb = monthWeeks(2027, 1); // 1 February 2027 is a Monday
    expect(feb[0]?.[0]).toBe('2027-01-31');
    expect(feb.flat()).toContain('2027-02-28');
  });
});

describe('facts as a developer reads them', () => {
  it('keeps units and never turns a missing value into zero', () => {
    expect(factValue('price', { min: 850000, max: 1200000 }, false)).toBe('SAR\u00a0850,000 – 1,200,000');
    expect(factValue('price', { min: 900000, max: 900000 }, false)).toBe('SAR\u00a0900,000');
    expect(factValue('area', { min: 120, max: 210 }, false)).toBe('120 – 210 m²');
    expect(factValue('down_payment_percent', 10, false)).toBe('10%');
    expect(factValue('down_payment_percent', '10', true)).toBe('10%');
    expect(factValue('price', null, false)).toBe('—');
    expect(factValue('sold_out', true, true)).toBe('نعم');
    expect(factValue('unit_types', ['شقة', 'فيلا'], true)).toBe('شقة، فيلا');
  });
  it('names places, statuses and unit types as the project does, never by a key or an id', () => {
    const CITY = '44254a38-ce40-938f-17b7-55814a44e45c', DISTRICT = '97931c92-9993-a625-b14d-05da3488efa0';
    const names = {
      option: (key: string, value: string, ar: boolean) => ({ 'unit_types:villa': ['فيلا فاخرة', 'Luxury villa'], 'project_status:available': ['متاح', 'Available'] } as Record<string, string[]>)[`${key}:${value}`]?.[ar ? 0 : 1] ?? null,
      place: (model: 'cities' | 'districts', id: string, ar: boolean) => (id === CITY ? (ar ? 'الرياض' : 'Riyadh') : id === DISTRICT ? (ar ? 'النرجس' : 'Al Narjis') : null),
    };
    expect(factValue('location', { city: CITY, district: DISTRICT }, true, names)).toBe('النرجس، الرياض');
    expect(factValue('location', { city: CITY, district: DISTRICT }, false, names)).toBe('Al Narjis, Riyadh');
    expect(factValue('unit_types', ['villa', 'townhouse'], true, names)).toBe('فيلا فاخرة، تاون هاوس');
    expect(factValue('project_status', 'available', false, names)).toBe('Available');
    expect(factValue('construction_status', 'under_construction', true, names)).toBe('تحت الإنشاء');
    // Without the app's names: words where known, never the ids.
    expect(factValue('location', { city: CITY, district: DISTRICT }, true)).toBe('—');
    expect(factValue('unit_types', ['villa', 'villas'], false)).toBe('Villas');
    expect(factValue('city_name', CITY, true)).toBe('—');
    expect(changeLines([{ key: 'unit_types', before: ['villa'], after: ['villa', 'apartment'] }], true, names))
      .toEqual(['أنواع الوحدات: فيلا فاخرة ← فيلا فاخرة، شقق']);
  });
  it('takes the names from the company\'s own models and places, Arabic when English is missing', () => {
    const CITY = '44254a38-ce40-938f-17b7-55814a44e45c', DISTRICT = '97931c92-9993-a625-b14d-05da3488efa0';
    const field = { id: 'f1', name: 'unit_types', label_ar: 'أنواع الوحدات', label_en: 'Unit types', type: 'multiselect', required: false, order: 0, section_id: 's', width: 'full', show_in_table: true,
      options: [{ id: 'o1', value: 'villa', label_ar: 'فيلا', label_en: 'Villa' }] };
    const models = [
      { id: 'mp', name: 'all_projects', schema: { sections: [{ id: 's', fields: [field] }] } },
      { id: 'mc', name: 'cities', schema: { sections: [] } },
      { id: 'md', name: 'districts', schema: { sections: [] } },
    ] as unknown as AppModel[];
    const records = {
      mc: [{ id: CITY, data: { name_ar: 'الرياض', name_en: 'Riyadh' } }],
      md: [{ id: DISTRICT, data: { name_ar: 'النرجس' } }],
    } as unknown as Record<string, AppRecord[]>;
    const names = factNamesFrom(models, records);
    expect(factValue('location', { city: CITY, district: DISTRICT }, true, names)).toBe('النرجس، الرياض');
    expect(factValue('location', { city: CITY, district: DISTRICT }, false, names)).toBe('النرجس, Riyadh');
    expect(factValue('unit_types', ['villa'], true, names)).toBe('فيلا');
    // A key nothing names is said plainly, never shown; a value typed by hand is shown as typed.
    expect(factValue('construction_status', 'roof_works', true, names)).toBe('قيمة غير مدرجة');
    expect(factValue('construction_status', 'roof_works', false, names)).toBe('Unlisted value');
    expect(factValue('unit_types', ['شاليه'], true, names)).toBe('شاليه');
  });
  it('says what changed, from before to after', () => {
    expect(changeLines([{ key: 'price', before: { min: 850000, max: 1200000 }, after: { min: 900000, max: 1200000 } }], false))
      .toEqual(['Available unit prices: SAR\u00a0850,000 – 1,200,000 → SAR\u00a0900,000 – 1,200,000']);
    expect(changeLines(null, true)).toEqual([]);
    // Two values nothing names would read alike: the line says the value changed instead.
    expect(changeLines([{ key: 'construction_status', before: 'roof_works', after: 'mep_works' }], true)).toEqual(['حالة البناء: تغيّرت قيمته']);
    expect(changeLines([{ key: 'construction_status', before: 'roof_works', after: 'mep_works' }], false)).toEqual(['Construction: its value changed']);
  });
  it('writes a rule condition in words', () => {
    expect(conditionText({ metric: 'cost_per_conversation', op: '>', value: 40 }, 7, false)).toBe('Cost per conversation above SAR\u00a040.00 over the last 7 days');
    expect(conditionText({ metric: 'cost_per_conversation', op: '>', value: 40 }, 14, true)).toBe('تكلفة المحادثة أكثر من \u2067\u206640.00\u2069\u00a0ر.س\u061c\u2069 خلال آخر 14 يومًا');
    expect(conditionText({ metric: 'conversations', op: '<', value: 3 }, 7, true)).toBe('المحادثات أقل من 3 خلال آخر 7 أيام');
    expect(conditionText({ metric: 'ctr', op: '<', value: 1 }, 2, true)).toBe('نسبة النقر % أقل من 1% خلال آخر يومين');
  });
  it('explains a refusal in the screen’s language', () => {
    expect(explain(new Error('MARKETING:FACTS_CHANGED Launch post'), false)).toContain('facts changed');
    expect(explain(new Error('permission_required: facts.approve'), true)).toContain('صلاحية');
    expect(explain(new Error('something unexpected'), false)).toBe('That did not work. Try again.');
    expect(explain(new Error('rule_invalid: recipients_required'), false)).toMatch(/needs at least one person/);
    expect(explain(new Error('rule_invalid: window_days'), true)).not.toMatch(/المظللة/);
    expect(explain(new Error('date_out_of_range: x'), false)).toMatch(/a year ago to three years ahead/);
    expect(explain(new Error('preview_only: rule_check_unavailable'), true)).toContain('لم يُسجَّل فحص');
    expect(explain(new Error('preview_only: rule_check_unavailable'), false)).toContain('no check was recorded');
    expect(needsReload(new Error('source_changed: x'))).toBe(true);
    expect(needsReload(new Error('permission_required: x'))).toBe(false);
  });
  it('counts the way Arabic says them, and reads facts in a fixed order', () => {
    expect([1, 2, 7, 10, 11, 14, 100].map((v) => counted(true, v, WORDS.unit))).toEqual(['وحدة واحدة', 'وحدتان', '7 وحدات', '10 وحدات', '11 وحدة', '14 وحدة', '100 وحدة']);
    expect(counted(true, 14, WORDS.day)).toBe('14 يومًا');
    expect([counted(false, 1, WORDS.campaign), counted(false, 3, WORDS.campaign)]).toEqual(['1 campaign', '3 campaigns']);
    expect(orderFacts(['price', 'zzz_new', 'project_name', 'area', 'price'])).toEqual(['project_name', 'price', 'area', 'zzz_new']);
  });
});

const line = (campaign_id: string, spend: number | null, spend_status: 'known' | 'partial' | 'unknown', signed: number) => ({
  campaign_id, name: campaign_id, status: null, meta_campaign_ids: [], spend, spend_status, spend_reason: null,
  arrivals: 10, visits: 4, signed, cancelled_after_signing: 1, signed_time_unknown: 0, sold: 0, cost_per_signed: null, cost_reason: null,
});
const report = (campaigns: ReturnType<typeof line>[]): CostReport => ({
  from: '2026-10-01', to: '2026-10-31', model: 'last', currency: 'SAR', stamped_now: 0,
  coverage: { state: 'covered', covered_from: '2026-08-01', covered_to: '2026-11-01', last_success_at: null, enabled: true },
  campaigns, unlinked_meta: [], unattributed: { signed: 0, signed_total: 0 }, reservations: null, can_correct: false,
});

describe('results by project', () => {
  const projectOf = (id: string) => ({ a: 'P1', b: 'P1', c: 'P2' } as Record<string, string>)[id] ?? null;
  it('scopes campaign details to the selected project and hides unknown-project rows', () => {
    const r = report([line('a', 1000, 'known', 2), line('c', 800, 'known', 1)]);
    r.unlinked_meta = [{ meta_campaign_id: '7001', name: 'Old', spend: 300, spend_known_part: 300, spend_status: 'known', signed: 1 }];
    expect(costReportLines(r, ['a'])).toEqual({ campaigns: [r.campaigns[0]], unlinkedMeta: [] });
    expect(costReportLines(r, [])).toEqual({ campaigns: [], unlinkedMeta: [] });
    expect(costReportLines(r)).toEqual({ campaigns: r.campaigns, unlinkedMeta: r.unlinked_meta });
  });
  it('adds counts and claims a cost only when every spend is known', () => {
    const rows = resultsByProject(report([line('a', 1000, 'known', 2), line('b', 500, 'known', 1), line('c', 800, 'known', 0)]), projectOf);
    const p1 = rows.find((r) => r.project_id === 'P1')!;
    expect(p1).toMatchObject({ campaigns: 2, arrivals: 20, visits: 8, signed: 3, cancelled: 2, spend: 1500, spend_status: 'known', cost_per_signed: 500 });
    expect(rows.find((r) => r.project_id === 'P2')).toMatchObject({ spend: 800, spend_status: 'known', cost_per_signed: null });
  });
  it('keeps Meta campaigns no app campaign holds apart, with their unreported counts unknown', () => {
    const r = report([line('a', 1000, 'known', 2)]);
    r.unlinked_meta = [{ meta_campaign_id: '7001', name: 'Old', spend: 300, spend_known_part: 300, spend_status: 'known', signed: 1 }];
    const rows = resultsByProject(r, projectOf);
    const unlinked = rows.find((x) => x.kind === 'unlinked')!;
    expect(unlinked).toMatchObject({ project_id: null, arrivals: null, visits: null, cancelled: null, sold: null, signed: 1, cost_per_signed: null });
    expect(rows[rows.length - 1]!.kind).toBe('unlinked');
    const single = resultsByProject(report([{ ...line('c', 900, 'known', 3), cost_per_signed: 300 }]), projectOf)[0]!;
    expect(single.cost_per_signed).toBe(300); // one campaign: the report's own figure
  });
  it('says at least, or unknown, instead of inventing a total', () => {
    const partial = resultsByProject(report([line('a', 1000, 'known', 2), line('b', null, 'unknown', 1)]), projectOf)[0]!;
    expect(partial).toMatchObject({ spend: 1000, spend_status: 'partial', cost_per_signed: null });
    const unknown = resultsByProject(report([line('a', null, 'unknown', 2)]), projectOf)[0]!;
    expect(unknown).toMatchObject({ spend: null, spend_status: 'unknown', cost_per_signed: null });
  });
});

describe('what works today', () => {
  const ready: Readiness = {
    brand: { name: true, logo: false }, projects: { total: 2, approved: 1 },
    accounts: [{ platform: 'instagram', handle: 'co', connected: true, can_publish: true }, { platform: 'tiktok', handle: null, connected: false, can_publish: false }],
    meta: { imported_at: null, from: null, enabled: false, currency: 'SAR', timezone: 'Asia/Riyadh', objects: 0 },
    ad_settings: null, writer: { enabled: false }, rules: { total: 0, enabled: 0 }, automatic_rule_checks: false,
  };
  it('gives each provider and action its own state', () => {
    const rows = capabilityRows(ready, false);
    const meta = rows.find((r) => r.provider === 'meta')!;
    expect(meta.cells).toMatchObject({ read: 'off', create: 'unknown', publish: 'unknown', rules: 'notify', lead_forms: 'manual' }); // not readable: never guessed
    const status = { configured: true, connected: true, advertisingEnabled: false as const, management: true, spending: false, workflow: true, adAccount: { id: '1' }, instagram: { id: '1', handle: 'co', connected: true }, pageId: '1' };
    expect(capabilityRows(ready, false, status).find((r) => r.provider === 'meta')!.cells).toMatchObject({ create: 'ready', pause: 'ready', publish: 'off', budget: 'off' });
    expect(capabilityRows(ready, false, { ...status, connected: false }).find((r) => r.provider === 'meta')!.cells.create).toBe('not_connected');
    expect(rows.find((r) => r.provider === 'instagram')!.cells).toMatchObject({ read: 'ready', publish: 'off', budget: 'unsupported' });
    expect(rows.find((r) => r.provider === 'tiktok')!.cells.publish).toBe('not_connected');
    expect(rows.find((r) => r.provider === 'snapchat')!.cells.read).toBe('not_connected');
    expect(capabilityRows(ready, true).find((r) => r.provider === 'instagram')!.cells.publish).toBe('ready');
  });
});

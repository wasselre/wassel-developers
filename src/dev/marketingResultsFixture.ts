/**
 * Made-up results for the design previews (no company's data): every view of «النتائج» with known, partial and
 * unknown money, a masked name, a report waiting for a client's approval, and the project's Marketing tab.
 */
import type {
  ClientJourney, JourneysReport, MarketingResultsApi, ProjectMarketing, ReportIssue, ResultsCoverage, ResultsLine, ResultsReport,
  ResultsReportDef, SourcesReport,
} from '@/lib/marketingResults';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const line = (key: string, label: string | null, i: number, v: number, b: number, s: number, value: number | null, spend: number | null, status: ResultsLine['spend_status'] = 'known'): ResultsLine => ({
  key, label, interested: i, visits: v, bookings: b, cancelled: b > 2 ? 1 : 0, sales: s,
  sales_value: value, value_status: value === null && s > 0 ? 'unknown' : 'known', value_unknown: value === null ? s : 0,
  spend, spend_status: spend === null ? (status === 'none' ? 'none' : 'unknown') : status,
  cost_per_booking: spend !== null && b ? Math.round(spend / b) : null, cost_per_sale: spend !== null && s ? Math.round(spend / s) : null,
  roas: spend && value ? Math.round((value / spend) * 10) / 10 : null, roas_status: spend && value ? (status === 'partial' ? 'at_least' : 'known') : 'unknown',
});
const coverage: ResultsCoverage = { state: 'outside_import', covered_from: '2026-10-01', covered_to: '2026-12-14', last_success_at: '2026-12-14T06:00:00Z' };

const campaigns = [
  line(id(301), 'إطلاق المرحلة الثانية', 64, 22, 7, 4, 3_840_000, 41_500),
  line(id(302), 'معرض الربيع', 38, 15, 4, 2, null, 18_000, 'partial'),
  line('meta:120200000000001', 'حملة إعادة الاستهداف', 21, 6, 1, 0, null, 6_200),
  line('none', null, 17, 5, 2, 1, 910_000, null, 'none'),
];
const sum = (rows: ResultsLine[]) => rows.reduce((a, r) => line('total', null, a.interested + r.interested, a.visits + r.visits, a.bookings + r.bookings, a.sales + r.sales,
  (a.sales_value ?? 0) + (r.sales_value ?? 0), (a.spend ?? 0) + (r.spend ?? 0), 'partial'), line('total', null, 0, 0, 0, 0, 0, 0));
const months = ['2026-09', '2026-10', '2026-11', '2026-12'].map((m, n) => line(m, null, [22, 41, 46, 31][n]!, [8, 14, 17, 9][n]!, [2, 5, 5, 2][n]!, [1, 2, 3, 1][n]!, null, null, 'none'));
const report = (group: ResultsReport['group'], rows: ResultsLine[]): ResultsReport => ({
  from: '2026-09-17', to: '2026-12-15', model: 'last', basis: 'period', group, client: null, project: null, currency: 'SAR', coverage,
  totals: sum(rows), rows,
  previous: { from: '2026-06-19', to: '2026-09-16', totals: line('total', null, 112, 35, 9, 4, 2_100_000, 52_000), rows: rows.map((r) => ({ ...r, interested: Math.max(0, r.interested - 9) })) },
});
const sourceLines = [
  line('channel:paid_ad', null, 85, 28, 8, 4, 3_840_000, 65_700, 'partial'),
  line('answer:exhibition', null, 19, 9, 3, 2, 910_000, null, 'none'),
  line('answer:referral', null, 12, 6, 2, 1, null, null, 'none'),
  line('not_recorded', null, 24, 5, 1, 0, null, null, 'none'),
];
const sources: SourcesReport = {
  from: '2026-09-17', to: '2026-12-15', currency: 'SAR', coverage, first: sourceLines,
  last: [line('channel:paid_ad', null, 92, 30, 9, 5, 4_750_000, 65_700, 'partial'), ...sourceLines.slice(1).map((r) => ({ ...r, interested: Math.max(1, r.interested - 3) }))],
  totals: sum(sourceLines),
  pairs: [{ first: 'answer:exhibition', last: 'channel:paid_ad', clients: 5, changed_campaign: 0 }, { first: 'channel:paid_ad', last: 'channel:paid_ad', clients: 79, changed_campaign: 11 }],
};
const journeys: JourneysReport = {
  from: '2026-09-17', to: '2026-12-15', step: 'any', total: 3, limit: 50, offset: 0,
  patterns: [{ first: 'channel:paid_ad', reached: 'interest', clients: 57, median_days_to_sale: null }, { first: 'channel:paid_ad', reached: 'sale', clients: 4, median_days_to_sale: 38 }],
  journeys: [
    { client_id: id(401), label: { name: 'عميل تجريبي', masked: false, code: '4A1C' }, added_at: '2026-10-03T09:00:00Z', first: 'channel:paid_ad', first_campaign: 'إطلاق المرحلة الثانية', last: 'channel:paid_ad', last_campaign: 'حملة إعادة الاستهداف', project: 'مشروع النخيل', reached: 'sale', days_to_sale: 41, value: 960_000 },
    { client_id: id(402), label: { name: null, masked: true, code: '7B2E' }, added_at: '2026-11-12T13:00:00Z', first: 'answer:exhibition', first_campaign: null, last: 'answer:exhibition', last_campaign: null, project: 'مشروع النخيل', reached: 'visit', days_to_sale: null, value: null },
    { client_id: id(403), label: { name: 'Sample client', masked: false, code: '9C3F' }, added_at: '2026-12-01T08:00:00Z', first: 'not_recorded', first_campaign: null, last: 'not_recorded', last_campaign: null, project: null, reached: 'interest', days_to_sale: null, value: null },
  ],
};
const clientJourney: ClientJourney = {
  client_id: id(401), label: { name: 'عميل تجريبي', masked: false, code: '4A1C' }, added_at: '2026-10-03T09:00:00Z', first: 'channel:paid_ad', last: 'channel:paid_ad', can_open: true,
  steps: [
    { at: '2026-10-03T08:40:00Z', kind: 'ad_arrival', campaign: 'إطلاق المرحلة الثانية', ad: 'إعلان الواجهة' },
    { at: '2026-10-03T09:00:00Z', kind: 'added', answer: 'ad' },
    { at: '2026-10-20T10:00:00Z', kind: 'touch', channel: 'paid_ad', campaign: 'حملة إعادة الاستهداف' },
    { at: '2026-10-25T16:00:00Z', kind: 'visit', project: 'مشروع النخيل' },
    { at: '2026-11-02T11:00:00Z', kind: 'booking', project: 'مشروع النخيل', number: 'R-1042' },
    { at: '2026-11-13T12:00:00Z', kind: 'sale', project: 'مشروع النخيل', number: 'S-311', value: 960_000 },
  ],
};
const reportDef = (n: number, name: string, audience: ResultsReportDef['audience'], issues: ResultsReportDef['issues']): ResultsReportDef => ({
  id: id(n), name, audience, scope: 'client', period: 'last_month', model: 'last', basis: 'period', project_id: null,
  sections: ['summary', 'funnel', 'campaigns', 'sources', 'journeys'], intro: audience === 'client' ? 'ملخص شهر نوفمبر للحملات.' : null,
  client_id: id(audience === 'client' ? 502 : 501), identity_id: id(601), updated_at: '2026-12-01T09:00:00Z', archived_at: null, issues,
});
const reports = [
  reportDef(701, 'تقرير الإدارة الشهري', 'management', [{ id: id(801), from: '2026-11-01', to: '2026-11-30', status: 'issued', made_at: '2026-12-01T09:00:00Z', issued_at: '2026-12-01T09:00:00Z' }]),
  reportDef(702, 'تقرير العميل الشهري', 'client', [{ id: id(802), from: '2026-11-01', to: '2026-11-30', status: 'waiting', made_at: '2026-12-02T09:00:00Z', issued_at: null }]),
];
const issue = (issueId: string): ReportIssue => {
  const waiting = issueId === id(802);
  const def = waiting ? reports[1]! : reports[0]!;
  return {
    id: issueId, report: def, from: '2026-11-01', to: '2026-11-30',
    numbers: {
      campaigns: report('campaign', campaigns), projects: report('project', [line(id(201), 'مشروع النخيل', 98, 35, 11, 6, 4_750_000, 65_700, 'partial')]),
      months: report('month', months), sources, journeys: journeys.patterns,
      report: { name: def.name, audience: def.audience, scope: def.scope, sections: def.sections, intro: def.intro, project: null,
        client: { id: def.client_id, is_default: !waiting, name_ar: waiting ? 'عميل تسويق تجريبي' : 'الشركة', name_en: waiting ? 'Sample marketing client' : 'The company' } },
    },
    note: 'ارتفعت الحجوزات بعد إعلان المرحلة الثانية.', status: waiting ? 'waiting' : 'issued', made_at: '2026-12-02T09:00:00Z', issued_at: waiting ? null : '2026-12-01T09:00:00Z', withdrawn_at: null,
    made_by: 'مسوّق تجريبي', can_manage: true,
    approval: waiting ? { round: 1, next_step: 1, done: false, can_decide: true, steps: [{ who: 'client', label: 'مدير التسويق لدى العميل', step_no: 1, decision: null, decided_at: null, note: null }] } : null,
  };
};
const project: ProjectMarketing = {
  project_id: id(201), visible: true, name: 'مشروع النخيل', client: { id: id(501), is_default: true, name_ar: 'الشركة', name_en: 'The company' }, publishing: null,
  demand: { months: months.map((m) => ({ month: m.key, interested: m.interested })), sources_90_days: [{ key: 'channel:paid_ad', clients: 85 }, { key: 'answer:exhibition', clients: 19 }, { key: 'not_recorded', clients: 24 }] },
  campaigns: [{ id: id(301), name: 'إطلاق المرحلة الثانية', status: 'active', kind: 'paid', starts_on: '2026-10-01', ends_on: null, budget_total: 60_000, archived: false }],
  results: { last_90_days: report('campaign', campaigns) },
  facts: {
    quotable: { project_name: 'مشروع النخيل', project_status: 'selling', construction_status: 'under_construction', price: '850,000 – 1,400,000',
      area: '140 – 230', bedrooms: '3 – 5', unit_types: ['شقق', 'تاون هاوس'], handover_date: '2027-09-30', payment_plan_summary: '10% عند الحجز والباقي على مراحل البناء', city_name: 'الرياض' },
    counts: { available_units: 42, unit_count: 120 }, approved_version: 3, approved_at: '2026-11-20T09:00:00Z', current: false,
  },
  plan: { title_ar: 'خطة الربع الأول', title_en: 'First-quarter plan', status_ar: 'معتمدة', status_en: 'Approved',
    items: [{ label_ar: 'الفترة', label_en: 'Period', kind: 'period', value: '2027-01-01/2027-03-31' }, { label_ar: 'الميزانية', label_en: 'Budget', kind: 'money', value: 120000 },
      { label_ar: 'الحجوزات المستهدفة', label_en: 'Reservations aimed at', kind: 'count', value: 40 }],
    link: '/m/plans' },
  competition: null,
  read: { plan: true, competition: true },
  // Two units have a price offer sent (open − available) and three a reservation request, so the tab's units line shows both, in the plural.
  units: { total: 12, available: 6, open: 8, requested: 3 },
  can: { results: true, facts: true, plans: true, market: true, campaigns: true },
};

const later = <T,>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(structuredClone(value)), 120));
export const previewResultsApi: MarketingResultsApi = {
  results: (q) => later(report(q.group ?? 'campaign', q.group === 'month' ? months : q.group === 'source' ? sourceLines : campaigns)),
  sources: () => later(sources),
  journeys: (q) => later({ ...journeys, step: q.step ?? 'any' }),
  clientJourney: () => later(clientJourney),
  reports: () => later({ can_manage: true, reports }),
  saveReport: (p) => later({ ...reports[0]!, ...p, id: p.id ?? id(799) } as ResultsReportDef),
  issueReport: () => later(issue(id(802))),
  issue: (issueId) => later(issue(issueId)),
  issueAct: (issueId) => later(issue(issueId)),
  decide: async () => undefined,
  projectMarketing: () => later(project),
  sourceSettings: () => later({ required: true, ask_campaign: true, can_change: true, updated_at: null }),
  saveSourceSettings: (p) => later({ required: p.required ?? true, ask_campaign: p.ask_campaign ?? true, can_change: true, updated_at: null }),
  sourceCampaigns: () => later([{ id: id(302), name: 'معرض الربيع', kind: 'offline', project_id: id(201) }]),
  setSourceCampaign: async () => undefined,
};

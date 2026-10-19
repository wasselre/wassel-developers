import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { AdLeadsPanel } from '../pages/Marketing/StudioAdLeads';
import type { AdAttributionApi, AdLeadRow, AdLink, AdLinkInput, FunnelStep } from '../lib/adAttribution/client';
import type { MetaCampaignNumbers, MetaInsightsApi, MetaObject, MetaSums } from '../lib/metaInsights/client';
import '../pages/Marketing/studio.css';
// A DEV-only exercise of the campaign «Ad leads» tab (docs/ad-attribution.md). Synthetic data; no requests.
// Shaped like Samma - IG1: two ad sets (G1, Option1 Olaya+Nafel), five linked ads each.
if (!import.meta.env.DEV) throw Error('This fixture is development-only.');

const CAMPAIGN = '00000000-0000-4000-8000-000000000001';
const META_CAMPAIGN = '120248871281800732';
const SETS = { g1: '120248871281790732', opt: '120248871281790999' };
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60000).toISOString();
const ADS: { n: string; set: 'g1' | 'opt'; meta: string; contacts: number; fresh: number; spend: number }[] = [
  { n: '1', set: 'g1', meta: '120252390372720732', contacts: 9, fresh: 7, spend: 310 },
  { n: '3', set: 'g1', meta: '120252392129360732', contacts: 6, fresh: 5, spend: 240 },
  { n: '7', set: 'g1', meta: '120252392132630732', contacts: 3, fresh: 3, spend: 150 },
  { n: '8', set: 'g1', meta: '120252392136440732', contacts: 1, fresh: 1, spend: 120 },
  { n: '9', set: 'g1', meta: '120252392137990732', contacts: 0, fresh: 0, spend: 80 },
  { n: '1', set: 'opt', meta: '120252401027550732', contacts: 5, fresh: 4, spend: 210 },
  { n: '3', set: 'opt', meta: '120252401027880732', contacts: 2, fresh: 2, spend: 140 },
  { n: '7', set: 'opt', meta: '120252401028120732', contacts: 2, fresh: 1, spend: 90 },
  { n: '8', set: 'opt', meta: '120252401028320732', contacts: 0, fresh: 0, spend: 70 },
  { n: '9', set: 'opt', meta: '120252401028890732', contacts: 1, fresh: 1, spend: 40 },
];
const label = (a: (typeof ADS)[number]) => `Samma ${a.set === 'g1' ? 'G1' : 'Option1'} Ad${a.n}`;
const linkOf = (a: (typeof ADS)[number], i: number): AdLink => ({
  id: 'link-' + i, tag_id: String(99330000 + i), tag_name: `Samma-IG1-${a.set === 'g1' ? 'G1' : 'Option1'}(${a.n}P)`, meta_ad_id: a.meta, label: label(a),
  active: true, project_id: 'p', project_name: 'سما الخيول العربية', campaign_id: CAMPAIGN, campaign_name: 'Samma - IG1',
  ad_row_id: a.set === 'g1' ? 'row-' + i : null, ad_name: a.set === 'g1' ? `Samma - IG1 - G1 - Ad${a.n}` : null, ad_set_name: a.set === 'g1' ? 'Samma - IG1 - G1' : null,
  in_app: a.set === 'g1', updated_at: at(600), leads: a.contacts + 1, contacts: a.contacts, new_clients: a.fresh, tasks: a.contacts,
  last_at: a.contacts ? at(a.contacts * 7) : null,
});
let links: AdLink[] = ADS.map(linkOf);
const recent: AdLeadRow[] = [
  { id: 'r1', event_at: at(3), received_at: at(3), source: 'manychat_request', outcome: 'task_updated', detail: null, label: 'Samma G1 Ad3', meta_ad_id: ADS[1]!.meta,
    new_client: true, client_id: 'c1', client_name: 'عميل تجريبي', phone: '966551200001', task_id: 't1', task_status: 'open', task_result: null, task_rep: 'Ahmed' },
  { id: 'r2', event_at: at(40), received_at: at(25), source: 'mirror', outcome: 'task_created', detail: null, label: 'Samma Option1 Ad1', meta_ad_id: ADS[5]!.meta,
    new_client: false, client_id: 'c2', client_name: null, phone: '966551200002', task_id: 't2', task_status: 'completed', task_result: 'appointment_booked', task_rep: 'Ahmed' },
  { id: 'r3', event_at: at(90), received_at: at(90), source: 'manychat_request', outcome: 'test_number', detail: null, label: 'Samma G1 Ad1', meta_ad_id: ADS[0]!.meta,
    new_client: false, client_id: null, client_name: null, phone: '966554107812', task_id: null, task_status: null, task_result: null, task_rep: null },
];
const funnel = (k: number): Record<FunnelStep, number> => ({ '1_in_group': k, '2_contacted': Math.round(k * 0.9), '3_reached': Math.round(k * 0.6),
  '4_interested': Math.round(k * 0.4), '5_booked': Math.round(k * 0.3), '6_visited': Math.round(k * 0.1), '7_reserved': k > 8 ? 1 : 0 });
const api: AdAttributionApi = {
  links: async () => ({ can_manage: true, links }),
  recent: async () => recent,
  funnel: async (g) => funnel(g.campaign_ids ? links.reduce((a, x) => a + x.contacts, 0)
    : links.filter((x) => g.ad_tag_ids?.includes(x.id)).reduce((a, x) => a + x.contacts, 0)),
  save: async (l: AdLinkInput) => {
    await new Promise((r) => setTimeout(r, 150));
    if (links.some((x) => x.tag_id === l.tag_id && x.id !== l.id)) throw Error('This ManyChat tag is already linked to an ad');
    const next: AdLink = { ...linkOf(ADS[0]!, links.length), id: l.id ?? 'link-new-' + links.length, label: l.label, tag_id: l.tag_id, meta_ad_id: l.meta_ad_id,
      tag_name: l.tag_name ?? null, active: l.active ?? true, contacts: 0, new_clients: 0, last_at: null };
    links = l.id ? links.map((x) => (x.id === l.id ? { ...x, ...next, contacts: x.contacts } : x)) : [...links, next];
    return next;
  },
};

// Meta's numbers for the same campaign (synthetic).
const sums = (spend: number, k = 1): MetaSums => ({ days: 9, spend, impressions: Math.round(spend * 80), clicks: Math.round(spend * 1.6),
  link_clicks: Math.round(spend * 1.1), outbound_clicks: null, conversations: Math.round(spend / 9 * k), first_replies: Math.round(spend / 12 * k),
  depth2: Math.round(spend / 15 * k), depth3: Math.round(spend / 25 * k), post_engagement: Math.round(spend * 2), reactions: Math.round(spend / 6),
  comments: 3, saves: 4, shares: 2, profile_visits: 7, video_plays: 0, video_p25: 0, video_p50: 0, video_p75: 0, video_p95: 0, video_p100: 0, thruplays: 0,
  video_watch_seconds: 0, actions: { 'onsite_conversion.messaging_conversation_started_7d': Math.round(spend / 9 * k), post_engagement: Math.round(spend * 2),
    'onsite_conversion.total_messaging_connection': Math.round(spend / 8), ig_profile_visit: 7 } });
const obj = (meta_id: string, level: MetaObject['level'], name: string, spend: number | null, extra: Partial<MetaObject> = {}): MetaObject => ({
  meta_id, level, name, campaign_meta_id: META_CAMPAIGN, adset_meta_id: level === 'adset' ? meta_id : null,
  status: 'ACTIVE', effective_status: 'ACTIVE', objective: 'OUTCOME_ENGAGEMENT', optimization_goal: null, daily_budget: null, lifetime_budget: null,
  budget_remaining: null, learning_stage: null, issues: [], listed_at: at(10), period: spend == null ? null : sums(spend), today: spend == null ? null : sums(spend / 9),
  total: spend == null ? null : { reach: Math.round(spend * 55), frequency: 1.45, date_start: '2026-10-10', date_stop: '2026-10-19', quality_ranking: 'AVERAGE',
    engagement_rate_ranking: 'ABOVE_AVERAGE', conversion_rate_ranking: null, fetched_at: at(10), impressions: Math.round(spend * 80) },
  link: null, ...extra });
const setSpend = (s: 'g1' | 'opt') => ADS.filter((a) => a.set === s).reduce((t, a) => t + a.spend, 0);
const metaNumbers: MetaCampaignNumbers = {
  enabled: true, timezone: 'Asia/Riyadh', currency: 'SAR', today: '2026-10-19', from: '2026-10-10', to: '2026-10-19', updated_at: at(7), running: false,
  next_allowed_at: null, last_run: { id: 'run', trigger: 'schedule', started_at: at(7), finished_at: at(7), status: 'ok', error: null, warnings: [] },
  meta_campaign_ids: [META_CAMPAIGN],
  objects: [
    obj(META_CAMPAIGN, 'campaign', 'Samma - IG1', setSpend('g1') + setSpend('opt')),
    obj(SETS.g1, 'adset', 'Samma - IG1 - G1', setSpend('g1'), { daily_budget: 150, budget_remaining: 42.5, learning_stage: 'LEARNING' }),
    obj(SETS.opt, 'adset', 'Samma - IG1 - Option1 Olaya+Nafel', setSpend('opt'), { daily_budget: 100, budget_remaining: 61 }),
    ...ADS.map((a, i) => obj(a.meta, 'ad', `Samma - IG1 - ${a.set === 'g1' ? 'G1' : 'Option1'} - Ad${a.n}`, a.spend, { adset_meta_id: SETS[a.set],
      ...(i === 6 ? { effective_status: 'WITH_ISSUES', issues: [{ summary: 'Ad not delivering in some placements', message: null }] } : {}) })),
  ],
  days: Array.from({ length: 9 }, (_, i) => ({ ...sums(120 + i * 15), day: `2026-10-${String(19 - i).padStart(2, '0')}` })),
  placements: [
    { platform: 'instagram', position: 'instagram_stories', spend: 760, impressions: 61000, clicks: 900, link_clicks: 640, conversations: 92 },
    { platform: 'instagram', position: 'feed', spend: 520, impressions: 40000, clicks: 700, link_clicks: 520, conversations: 61 },
    { platform: 'instagram', position: 'instagram_reels', spend: 170, impressions: 15000, clicks: 160, link_clicks: 110, conversations: 9 },
  ],
};
const metaApi: MetaInsightsApi = {
  campaign: async () => metaNumbers,
  refresh: async () => { await new Promise((r) => setTimeout(r, 400)); metaNumbers.updated_at = new Date().toISOString(); return { outcome: 'ok' }; },
  spend: async () => ({ spend: 1450, days: 9, currency: 'SAR', updated_at: at(7), covered: true, scope: 'chosen' }),
};

function Preview() {
  const [ar, setAr] = React.useState(true);
  return <main className="alk-marketing" dir={ar ? 'rtl' : 'ltr'} style={{ maxWidth: 1100, margin: '30px auto', padding: 24, fontFamily: 'Arial', background: '#f5f2ee' }}>
    <div className="alk-header"><div><span className="alk-eyebrow">ALKHOYOOL · DEV QA</span><h1>Samma - IG1</h1>
      <p>{ar ? 'بيانات تجريبية — لا اتصال بالحساب' : 'Synthetic data — no account requests'}</p></div>
      <button className="alk-btn" onClick={() => setAr(!ar)}>العربية / English</button></div>
    <MemoryRouter><AdLeadsPanel key={String(ar)} campaignId={CAMPAIGN} projectId="p" since={at(60 * 24 * 30)} ar={ar} api={api} metaApi={metaApi} /></MemoryRouter>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Preview />);

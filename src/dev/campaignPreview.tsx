import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { CampaignCardLive, CampaignLive, type CampaignApis, type Creative } from '../pages/Marketing/StudioCampaignView';
import type { AdLeadRow, AdLink } from '../lib/adAttribution/client';
import type { AdRow, MarketingAds } from '../lib/dashboards/client';
import type { MetaCampaignNumbers, MetaObject, MetaSums } from '../lib/metaInsights/client';
import '../components/ui/standard/tokens.css';
import '../pages/Marketing/studio.css';
import '../pages/Marketing/mos.css';
// A DEV-only exercise of the campaign page (docs/marketing-campaign-view.md). Synthetic data; no requests.
// Shaped like Samma - IG1: running, two ad sets (G1 with a daily budget, Option1 with a lifetime one), five ads each;
// the five G1 ads have designs in the app; Option1 Ad7 is paused (for the tables' status filter). A second campaign is not in Meta yet.
if (!import.meta.env.DEV) throw Error('This fixture is development-only.');

const LIVE = '00000000-0000-4000-8000-000000000002';
const PLAN = '00000000-0000-4000-8000-000000000001';
const TODAY = '2026-10-25';
const DAYS = ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25'];
const WEIGHT = [335, 372, 379, 558, 559, 605, 200];
const SETS = { g1: '120248871281790732', opt: '120252401006200732' };
type Ad = { n: string; set: 'g1' | 'opt'; meta: string; spend: number; impr: number; clicks: number; conv: number; leads: number; fresh: number; booked: number };
const ADS: Ad[] = [
  { n: '1', set: 'g1', meta: '120252390372720732', spend: 359, impr: 9800, clicks: 71, conv: 12, leads: 6, fresh: 5, booked: 1 },
  { n: '3', set: 'g1', meta: '120252392129360732', spend: 233, impr: 7600, clicks: 58, conv: 17, leads: 9, fresh: 8, booked: 2 },
  { n: '7', set: 'g1', meta: '120252392132630732', spend: 310, impr: 8900, clicks: 66, conv: 25, leads: 5, fresh: 5, booked: 0 },
  { n: '8', set: 'g1', meta: '120252392136440732', spend: 294, impr: 8100, clicks: 101, conv: 27, leads: 9, fresh: 8, booked: 1 },
  { n: '9', set: 'g1', meta: '120252392137990732', spend: 139, impr: 3400, clicks: 30, conv: 7, leads: 2, fresh: 2, booked: 0 },
  { n: '1', set: 'opt', meta: '120252401027550732', spend: 533, impr: 13200, clicks: 92, conv: 17, leads: 6, fresh: 5, booked: 0 },
  { n: '3', set: 'opt', meta: '120252401027880732', spend: 375, impr: 9300, clicks: 55, conv: 8, leads: 2, fresh: 2, booked: 0 },
  { n: '7', set: 'opt', meta: '120252401028120732', spend: 321, impr: 8000, clicks: 40, conv: 2, leads: 1, fresh: 1, booked: 0 },
  { n: '8', set: 'opt', meta: '120252401028320732', spend: 174, impr: 5600, clicks: 37, conv: 9, leads: 6, fresh: 6, booked: 1 },
  { n: '9', set: 'opt', meta: '120252401028890732', spend: 271, impr: 4730, clicks: 38, conv: 6, leads: 2, fresh: 2, booked: 0 },
];
const name = (a: Ad) => `Samma - IG1 - ${a.set === 'g1' ? 'G1' : 'Option1'} - Ad${a.n}`;
const share = (from: string | null, to: string | null) => {
  const total = WEIGHT.reduce((x, y) => x + y, 0);
  return DAYS.reduce((x, d, i) => x + ((!from || d >= from) && (!to || d <= to) ? WEIGHT[i]! : 0), 0) / total;
};
const sums = (k: number, a: { spend: number; impr: number; clicks: number; conv: number }, days = 7): MetaSums => ({
  days, spend: Math.round(a.spend * k * 100) / 100, impressions: Math.round(a.impr * k), clicks: Math.round(a.clicks * k * 1.6), link_clicks: Math.round(a.clicks * k),
  outbound_clicks: Math.round(a.clicks * k), conversations: Math.round(a.conv * k), first_replies: Math.round(a.conv * k), depth2: Math.round(a.conv * k * 0.12),
  depth3: Math.round(a.conv * k * 0.08), post_engagement: Math.round(a.clicks * k * 1.2), reactions: Math.round(a.clicks * k * 0.1), comments: 0, saves: Math.round(a.clicks * k * 0.02),
  shares: 0, profile_visits: 0, video_plays: 0, video_p25: 0, video_p50: 0, video_p75: 0, video_p95: 0, video_p100: 0, thruplays: 0, video_watch_seconds: 0, actions: {},
});
const add = (xs: Ad[]) => xs.reduce((s, a) => ({ spend: s.spend + a.spend, impr: s.impr + a.impr, clicks: s.clicks + a.clicks, conv: s.conv + a.conv }), { spend: 0, impr: 0, clicks: 0, conv: 0 });
const object = (o: Partial<MetaObject> & Pick<MetaObject, 'meta_id' | 'level' | 'name'>, k: number, a: { spend: number; impr: number; clicks: number; conv: number }): MetaObject => ({
  campaign_meta_id: '120248871281800732', adset_meta_id: null, status: 'ACTIVE', effective_status: 'ACTIVE', objective: null, optimization_goal: 'CONVERSATIONS',
  daily_budget: null, lifetime_budget: null, budget_remaining: null, learning_stage: 'LEARNING', issues: [], listed_at: null,
  period: k ? sums(k, a) : null, today: sums(share(TODAY, TODAY), a, 1), total: { reach: Math.round(a.impr * 0.55), frequency: 1.8 } as MetaObject['total'], link: null, ...o,
});

function metaFor(campaign: string, from: string | null, to: string | null): MetaCampaignNumbers {
  const base = { enabled: true, timezone: 'Asia/Riyadh', currency: 'SAR', today: TODAY, from: from ?? '2000-01-01', to: to ?? TODAY,
    updated_at: new Date(Date.now() - 6 * 60000).toISOString(), running: false, next_allowed_at: null, last_run: null };
  if (campaign !== LIVE) return { ...base, meta_campaign_ids: [], objects: [], days: [], placements: [] };
  const k = share(from, to);
  const all = add(ADS);
  const objects: MetaObject[] = [
    object({ meta_id: '120248871281800732', level: 'campaign', name: 'Samma - IG1', campaign_meta_id: null, objective: 'OUTCOME_LEADS', optimization_goal: null, learning_stage: null }, k, all),
    object({ meta_id: SETS.g1, level: 'adset', name: 'Samma - IG1 - G1', daily_budget: 200 }, k, add(ADS.filter((a) => a.set === 'g1'))),
    object({ meta_id: SETS.opt, level: 'adset', name: 'Samma - IG1 - Option1 Olaya+Nafel', lifetime_budget: 2000, budget_remaining: 230 }, k, add(ADS.filter((a) => a.set === 'opt'))),
    ...ADS.map((a) => object({ meta_id: a.meta, level: 'ad', name: name(a), adset_meta_id: SETS[a.set], learning_stage: null,
      ...(a.meta === '120252401028120732' ? { status: 'PAUSED', effective_status: 'PAUSED' } : {}) }, k, a)),
  ];
  const days = DAYS.filter((d) => (!from || d >= from) && (!to || d <= to)).map((day) => ({ ...sums(share(day, day), all, 1), day })).reverse();
  return { ...base, meta_campaign_ids: ['120248871281800732'], objects, days,
    placements: [
      { platform: 'instagram', position: 'instagram_reels', spend: Math.round(1802 * k), impressions: Math.round(64921 * k), clicks: 0, link_clicks: Math.round(479 * k), conversations: Math.round(99 * k) },
      { platform: 'instagram', position: 'feed', spend: Math.round(1025 * k), impressions: Math.round(12629 * k), clicks: 0, link_clicks: Math.round(93 * k), conversations: Math.round(28 * k) },
      { platform: 'instagram', position: 'instagram_stories', spend: Math.round(183 * k), impressions: Math.round(1209 * k), clicks: 0, link_clicks: Math.round(16 * k), conversations: Math.round(3 * k) },
    ] };
}

const day = (iso: string) => iso.slice(0, 10);
const people = (n: number, k: number) => Math.round(n * k);
function adsFor(from: string, to: string): MarketingAds {
  const k = share(day(from), day(to));
  const rows = ADS.map((a): AdRow & { adset_meta_id: string; campaign_meta_id: string } => ({ meta_id: a.meta, name: name(a), status: 'ACTIVE', adset_meta_id: SETS[a.set],
    campaign_meta_id: '120248871281800732', spend: a.spend * k, impressions: a.impr * k, link_clicks: a.clicks * k, conversations: a.conv * k, first_replies: 0,
    leads: people(a.leads, k), new_clients: people(a.fresh, k), booked: people(a.booked, k), visited: 0 }));
  const leads = rows.reduce((s, r) => s + r.leads, 0);
  const zero = { spend: 0, impressions: 0, link_clicks: 0, conversations: 0, first_replies: 0, leads: 0, new_clients: 0, booked: 0, visited: 0, reach: 0, reserved: 0 };
  return { currency: 'SAR', updated_at: null, from: day(from), to: day(to), before_from: day(from), before_to: day(to), campaigns: [], ads: rows,
    totals: { now: { ...zero, leads: Math.max(0, leads - 1), new_clients: rows.reduce((s, r) => s + r.new_clients, 0), booked: rows.reduce((s, r) => s + r.booked, 0), visited: 1 }, before: zero },
    daily: DAYS.filter((d) => d >= day(from) && d <= day(to)).map((d, i) => ({ day: d, spend: 0, conversations: 0, leads: [8, 8, 6, 6, 8, 10, 2][DAYS.indexOf(d)] ?? i })) };
}

let links: AdLink[] = ADS.map((a, i) => ({ id: 'link-' + i,
  meta_ad_id: a.meta, label: name(a), active: true, project_id: 'p', project_name: 'سما الخيول العربية', campaign_id: LIVE, campaign_name: 'Samma - IG1',
  ad_row_id: null, ad_name: null, ad_set_name: null, in_app: a.set === 'g1', updated_at: new Date().toISOString(), leads: a.leads, contacts: a.leads, new_clients: a.fresh,
  tasks: a.leads, last_at: null }));
// No customer has arrived from one ad yet, to show how the page says so.
links = links.filter((l) => l.meta_ad_id !== '120252401028120732');

const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60000).toISOString();
const recent: AdLeadRow[] = [
  { id: 'r1', event_at: at(30), received_at: at(30), source: 'whatsapp', outcome: 'task_updated', detail: null, label: name(ADS[3]!), meta_ad_id: ADS[3]!.meta,
    new_client: true, client_id: 'c1', client_name: 'عميل تجريبي', phone: '966551200001', task_id: 't1', task_status: 'open', task_result: null, task_rep: 'أحمد' },
  { id: 'r2', event_at: at(140), received_at: at(140), source: 'whatsapp', outcome: 'task_created', detail: null, label: name(ADS[5]!), meta_ad_id: ADS[5]!.meta,
    new_client: false, client_id: 'c2', client_name: null, phone: '966551200002', task_id: 't2', task_status: 'completed', task_result: 'appointment_booked', task_rep: 'أحمد' },
];

const wait = <T,>(v: T, ms = 250) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const apis: CampaignApis = {
  meta: { campaign: (c, from, to) => wait(metaFor(c, from, to ?? null)), refresh: () => wait({ outcome: 'not_due' as const }, 600) },
  ads: (from, to) => wait(adsFor(from, to)),
  attribution: {
    links: (from?: string | null) => wait({ can_manage: true, links: links.map((l) => ({ ...l, contacts: people(l.contacts, share(from ? day(from) : null, TODAY)) })) }),
    recent: () => wait(recent),
    save: async (l) => { await wait(null, 300); const next = { ...links[0]!, id: 'link-new', label: l.label, meta_ad_id: l.meta_ad_id, contacts: 0 }; links = [...links, next]; return next; },
  },
};

// A design per G1 ad: tinted stand-ins for the uploaded final files (square feed, tall vertical).
const swatch = (hue: number, text: string, w: number, h: number) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="hsl(${hue} 35% 72%)"/><text x="${w / 2}" y="${h / 2}" font-size="${w / 6}" text-anchor="middle" dominant-baseline="middle" fill="#332943" font-family="sans-serif">${text}</text></svg>`)}`;
const creativeOf = (metaAdId: string): Creative | null => {
  const a = ADS.find((x) => x.meta === metaAdId);
  if (!a || a.set !== 'g1') return null;
  const hue = 30 + Number(a.n) * 30;
  return { title: `Samma - IG1 - G1 - Ad${a.n} (تصميم ${a.n})`, images: [
    { fileId: null, kind: 'design', role: 'final', thumbUrl: swatch(hue, `Ad${a.n}`, 1080, 1080) },
    { fileId: null, kind: 'design', role: 'final_vertical', thumbUrl: swatch(hue, `Ad${a.n} 9:16`, 1080, 1920) },
  ] };
};

function Preview() {
  const [ar, setAr] = useState(new URLSearchParams(location.search).get('lang') !== 'en');
  const [page, setPage] = useState<'list' | 'live' | 'plan'>('live');
  const t = (x: string, e: string) => (ar ? x : e);
  return (
    <MemoryRouter>
      <div className="app-marketing" dir={ar ? 'rtl' : 'ltr'} lang={ar ? 'ar' : 'en'} style={{ padding: 24, maxWidth: 1240, margin: '30px auto', fontFamily: 'var(--standard-font-family)', background: '#f5f2ee' }}>
        <div className="app-actions" style={{ marginBottom: 16 }}>
          <button className="app-btn" onClick={() => setAr(!ar)}>{ar ? 'English' : 'العربية'}</button>
          <button className="app-btn" onClick={() => setPage('list')}>{t('قائمة الحملات', 'Campaigns list')}</button>
          <button className="app-btn" onClick={() => setPage('live')}>{t('حملة تعمل', 'Running campaign')}</button>
          <button className="app-btn" onClick={() => setPage('plan')}>{t('حملة ليست في Meta', 'Campaign not in Meta')}</button>
        </div>
        {page === 'list' ? (
          <div className="app-grid cards">
            {[[LIVE, 'C-002', 'Samma - IG1'], [PLAN, 'C-001', 'اختبار ربط Meta — متوقف دون إنفاق']].map(([id, ref, title]) => (
              <article className="app-card clickable" key={id} onClick={() => setPage(id === LIVE ? 'live' : 'plan')}>
                <div className="app-card-top"><span className="app-ref">{ref}</span></div>
                <span className="app-card-title">{title}</span>
                <div className="app-divider" />
                <CampaignCardLive campaignId={id!} ar={ar} apis={apis} />
              </article>
            ))}
          </div>
        ) : (
          <>
            <span className="app-eyebrow">{page === 'live' ? 'C-002' : 'C-001'}</span>
            <h2>{page === 'live' ? 'Samma - IG1' : 'اختبار ربط Meta — متوقف دون إنفاق'}</h2>
            <CampaignLive key={page} campaignId={page === 'live' ? LIVE : PLAN} projectId="p" ar={ar} apis={apis} creativeOf={creativeOf}
              contentCount={page === 'live' ? 5 : 0} content={<p className="app-sidebar-note">{t('(جدول المحتوى كما هو اليوم)', '(the content table, as today)')}</p>}
              setup={<div className="app-card"><h3 className="app-panel-title">{t('خطة الحملة في التطبيق · إنشاؤها في Meta', "The campaign's plan · creating it in Meta")}</h3></div>} />
          </>
        )}
      </div>
    </MemoryRouter>
  );
}

if (!document.documentElement.hasAttribute('data-marketing-controls')) createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
export const marketingCampaignFixture = { apis, creativeOf, LIVE, PLAN };

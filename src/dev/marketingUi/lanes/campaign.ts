/**
 * Lane: the campaign page (Officer: Meta), one sample campaign in each state a person can meet it in:
 *
 *   /marketing-ui-preview.html?lang=en&campaign=<state>#/m/campaigns/00000000-0000-4000-8000-000000002000
 *
 *   not        not at Meta (press «Create paused campaign in Meta» for the confirm step)
 *   refused    Meta refused the paused campaign · uncertain: its result is not confirmed · draftfail: its state could not be read
 *   created    created and paused, the ad plan form open (the whole journey works from here, or from «not»)
 *   prepared   the plan is prepared, every step waiting
 *   running    the steps stop answering after the second, to see them while they run
 *   rejected   one step refused by Meta
 *   verified   every step verified
 *   linked     linked and delivering, with results · unfinished: linked, with a refused step · problem: linked, last update failed
 *   unreadable Meta's numbers could not be read
 *   empty      a campaign with no content
 *
 * It adds its campaign only while `campaign` is in the address, so the other pages' samples stay as they are.
 */
import type { MetaCampaignDraft } from '@/lib/metaConnection/drafts';
import { workflowSteps, type MediaEvidence, type WorkflowPlan, type WorkflowReceipt, type WorkflowSettings, type WorkflowView } from '@/lib/metaConnection/workflow';
import type { MetaCampaignNumbers, MetaObject, MetaSums } from '@/lib/metaInsights/client';
import { DEFAULT_AD_SETTINGS } from '@/lib/metaConnection/adSettings';
import { day, json, OTHER, P1, sampleFile, uuid, type Lane, type Ratio } from '../base';

export const CAMPAIGN = uuid(2000);
const state = new URLSearchParams(window.location.search).get('campaign');
const META_CAMPAIGN = '120200000000000157';
const LINKED = ['linked', 'unfinished', 'problem'];

/* ── the campaign and its content ──────────────────────────────────────── */
interface Item { n: number; ar: string; caption: string; approved: boolean; video?: boolean }
const items: Item[] = [
  { n: 2010, ar: 'شقق الواحة: ثلاث غرف', caption: 'ثلاث غرف نوم وصالة تفتح على الحديقة.\nراسلنا على واتساب واطلب المخطط.', approved: true },
  { n: 2011, ar: 'جولة في الشقة النموذجية', caption: 'جولة قصيرة داخل الشقة النموذجية في مشروع الواحة. احجز زيارتك هذا الأسبوع.', approved: true, video: true },
  { n: 2012, ar: 'الدفعة الأولى ببساطة', caption: '', approved: false },
];
const SIZES: Record<'feed' | 'vertical', { ratio: Ratio; width: number; height: number }> = { feed: { ratio: '4:5', width: 1080, height: 1350 }, vertical: { ratio: '9:16', width: 1080, height: 1920 } };
const fileOf = (item: Item, variant: 'feed' | 'vertical') => uuid(item.n + (variant === 'feed' ? 100 : 200));
if (state) for (const [index, item] of items.entries()) for (const variant of ['feed', 'vertical'] as const) {
  sampleFile(item.n + (variant === 'feed' ? 100 : 200), index + 3, SIZES[variant].ratio, `${item.ar} (${variant})`, item.video ? 'video' : 'image', item.video ? '' : 'بيتك يبدأ هنا');
}
const contentIn = state === 'empty' ? [] : items;

const enrich: Lane['enrich'] = (data) => {
  if (!state) return;
  data.campaigns.unshift({
    id: CAMPAIGN, ref: 'C-157', name: 'حملة شقق الواحة', project_id: P1, objective: 'traffic', status: 'planned', starts_on: day(1).slice(0, 10), ends_on: day(31).slice(0, 10), audience: 'أسر تبحث عن أول بيت في الرياض',
    requirements: { execution_settings: { objective: 'traffic', audience: 'أسر تبحث عن أول بيت في الرياض', daily_budget: 100, lifetime_budget: 1500, placements: ['instagram_feed', 'instagram_story', 'instagram_reels'], destination: 'website', destination_url: 'https://example.com/waha' } }, created_at: day(-6),
  });
  for (const item of contentIn) {
    const id = uuid(item.n);
    data.content.push({
      id, ref: `C-${item.n}`, title: item.ar, content_type_id: uuid(90), project_id: P1, campaign_id: CAMPAIGN, purpose: 'paid', workflow_version_id: uuid(91), row_id: null, due_at: null, target_publish_at: null,
      organic_platforms: [], placements: ['instagram_feed', 'instagram_story'], format: item.video ? 'video' : 'image', slides: null, updated_at: day(-1), created_at: day(-5),
      data: { caption: item.caption, ...(item.approved ? { app_approval: { content_id: id, round: 1, caption: item.caption, files: (['feed', 'vertical'] as const).map((v) => ({ asset_id: uuid(item.n + (v === 'feed' ? 40 : 50)), file_id: fileOf(item, v), mime_type: item.video ? 'video/mp4' : 'image/png' })), approved_by: OTHER, approved_at: day(-2) } } : {}) },
    });
    if (!item.approved) { data.tasks.push({ id: uuid(item.n + 30), subject_table: 'mos_content', subject_id: id, step_key: 'design', workflow_version_id: uuid(91), role_key: 'designer', assignee_user_id: OTHER, due_at: day(2), blocked: false, blocked_reason: null, status: 'open', round: 1, note: null, opened_at: day(-1) }); continue; }
    for (const variant of ['feed', 'vertical'] as const) {
      const asset = uuid(item.n + (variant === 'feed' ? 40 : 50));
      data.assets.push({ id: asset, title: item.ar, kind: item.video ? 'video' : 'photo', file_id: fileOf(item, variant), mime_type: item.video ? 'video/mp4' : 'image/png', size_bytes: 2_400_000, duration_seconds: item.video ? 6 : null, aspect_ratio: SIZES[variant].ratio });
      data.links.push({ asset_id: asset, content_id: id, role: variant === 'feed' ? 'final' : 'final_vertical', superseded_at: null });
    }
    // As the app's own service does: a content's request is done once every ad of it is created at Meta.
    const made = LINKED.includes(state) || (state === 'verified' && item.n === 2010);
    data.execution.push({
      id: uuid(item.n + 60), kind: 'meta_ad', subject_id: id, campaign_id: CAMPAIGN, content_id: id, publication_id: null, revision: 1, destination: 'meta', status: made ? 'succeeded' : 'blocked',
      reason: made ? null : 'meta_not_configured', snapshot: {}, external_id: LINKED.includes(state) ? adOf(item.n) : null, external_url: null, published_at: null, attempts: 1,
    });
  }
};

/* ── creating it at Meta, and its paused ad steps ──────────────────────── */
let draftState: MetaCampaignDraft['state'] = state === 'refused' ? 'rejected' : state === 'uncertain' ? 'uncertain' : !state || ['not', 'empty', 'draftfail', 'unreadable'].includes(state) ? 'not_created' : 'created';
const draft = (): MetaCampaignDraft => ({
  campaignId: CAMPAIGN, state: draftState, advertisingEnabled: false,
  ...(draftState === 'created' ? { metaId: META_CAMPAIGN, metaUrl: 'https://example.com/ads-manager', checkedAt: day(0, 8) } : {}),
  ...(draftState === 'rejected' ? { reason: 'meta_error_200' } : {}),
});
const evidence = (item: Item, variant: 'feed' | 'vertical'): MediaEvidence => ({
  fileId: fileOf(item, variant), assetId: uuid(item.n + (variant === 'feed' ? 40 : 50)), bucket: 'files', path: 'sample', mime: item.video ? 'video/mp4' : 'image/png', bytes: item.video ? 8_900_000 : 2_400_000,
  width: SIZES[variant].width, height: SIZES[variant].height, sha256: 'sample', kind: item.video ? 'video' : 'image', ...(item.video ? { duration: 6 } : {}),
  warnings: [variant === 'vertical' ? 'Review top/bottom safe areas, subtitles and interface overlays.' : 'Review legibility and feed cropping.', ...(item.video ? ['Confirm music/voice rights and review the exported audio.'] : [])],
});
const planFor = (settings: WorkflowSettings, ids: string[], cityName?: string): WorkflowPlan => ({
  campaignId: CAMPAIGN, campaignName: 'حملة شقق الواحة', metaCampaignId: META_CAMPAIGN, objective: 'traffic', settings: { ...settings, variants: ['feed', 'vertical'], mobileOnly: true, minLifetimeBudget: 40 }, ...(cityName ? { cityName } : {}),
  content: items.filter((item) => ids.includes(uuid(item.n))).map((item) => ({ id: uuid(item.n), title: item.ar, revision: 1, caption: item.caption, approval: {}, media: { feed: [evidence(item, 'feed')], vertical: [evidence(item, 'vertical')] } })),
});
const samplePlan = (ids = [uuid(2010)]) => planFor({ lifetimeBudget: 1500, endsAt: day(30, 21), country: 'SA', destination: 'website', url: 'https://example.com/waha', policyReviewed: true }, ids);
const receipts = (plan: WorkflowPlan, of: (index: number, kind: string, variant: string) => Partial<WorkflowReceipt>): WorkflowReceipt[] =>
  workflowSteps(plan).map((step, index) => ({ ...step, state: 'pending', ...of(index, step.kind, step.variant) }));
const verified = (index: number): Partial<WorkflowReceipt> => ({ state: 'created', providerId: `1202000000000${String(300 + index)}`, checkedAt: day(0, 8) });
const opening = (): WorkflowView => {
  const none: WorkflowView = { plan: null, steps: [], advertisingEnabled: false };
  if (!state) return none;
  const plan = samplePlan();
  if (state === 'prepared' || state === 'running') return { plan, advertisingEnabled: false, steps: receipts(plan, () => ({})) };
  if (state === 'rejected' || state === 'unfinished') {
    return { plan, advertisingEnabled: false, steps: receipts(plan, (index, kind, variant) => (kind === 'ad' && variant === 'feed' ? { state: 'rejected', reason: 'meta_error_100_1359188', checkedAt: day(0, 8) } : kind === 'creative' && variant === 'vertical' ? { state: 'uncertain', providerId: undefined, checkedAt: day(0, 8) } : kind === 'ad' ? {} : verified(index))) };
  }
  if (state === 'verified' || state === 'linked' || state === 'problem') return { plan, advertisingEnabled: false, steps: receipts(plan, verified) };
  return none;
};
let view = opening(), answered = 0;

/* ── its numbers at Meta, and the app's people ─────────────────────────── */
interface Ad { meta: string; set: string; name: string; spend: number; views: number; clicks: number; leads: number; fresh: number; booked: number; content?: number; paused?: boolean }
const SETS = [{ id: '120200000000000201', name: 'الواحة · فيد' }, { id: '120200000000000202', name: 'الواحة · ستوري وريلز' }];
const ADS: Ad[] = [
  { meta: '120200000000000301', set: SETS[0]!.id, name: 'ثلاث غرف · فيد', spend: 2140, views: 61200, clicks: 702, leads: 31, fresh: 27, booked: 6, content: 2010 },
  { meta: '120200000000000302', set: SETS[0]!.id, name: 'جولة · فيد', spend: 1180, views: 38400, clicks: 415, leads: 14, fresh: 12, booked: 2, content: 2011 },
  { meta: '120200000000000303', set: SETS[1]!.id, name: 'ثلاث غرف · ستوري', spend: 860, views: 29900, clicks: 268, leads: 9, fresh: 9, booked: 1 },
  { meta: '120200000000000304', set: SETS[1]!.id, name: 'جولة · ريلز', spend: 520, views: 24100, clicks: 190, leads: 4, fresh: 3, booked: 0, paused: true },
];
function adOf(content: number) { return ADS.find((ad) => ad.content === content)?.meta ?? null; }
const DAYS = 9, dayName = (offset: number) => day(offset).slice(0, 10);
const share = (from: string | null, to: string | null) => Array.from({ length: DAYS }, (_, i) => dayName(-i)).filter((d) => (!from || d >= from) && (!to || d <= to)).length / DAYS;
const total = (ads: Ad[]) => ads.reduce((sum, ad) => ({ spend: sum.spend + ad.spend, views: sum.views + ad.views, clicks: sum.clicks + ad.clicks }), { spend: 0, views: 0, clicks: 0 });
const sums = (k: number, a: { spend: number; views: number; clicks: number }): MetaSums => ({
  days: 1, spend: Math.round(a.spend * k * 100) / 100, impressions: Math.round(a.views * k), clicks: Math.round(a.clicks * k * 1.5), link_clicks: Math.round(a.clicks * k), outbound_clicks: Math.round(a.clicks * k), conversations: Math.round(a.clicks * k * 0.1), first_replies: 0,
  depth2: 0, depth3: 0, post_engagement: Math.round(a.clicks * k * 1.3), reactions: Math.round(a.clicks * k * 0.2), comments: 3, saves: 12, shares: 5, profile_visits: 0, video_plays: 0, video_p25: 0, video_p50: 0, video_p75: 0, video_p95: 0, video_p100: 0, thruplays: 0, video_watch_seconds: 0, actions: {},
});
const object = (patch: Partial<MetaObject> & Pick<MetaObject, 'meta_id' | 'level' | 'name'>, k: number, a: ReturnType<typeof total>): MetaObject => ({
  campaign_meta_id: META_CAMPAIGN, adset_meta_id: null, status: 'ACTIVE', effective_status: 'ACTIVE', objective: null, optimization_goal: 'LINK_CLICKS', daily_budget: null, lifetime_budget: null, budget_remaining: null, learning_stage: null, issues: [], listed_at: null,
  period: k ? sums(k, a) : null, today: sums(1 / DAYS, a), total: { reach: Math.round(a.views * 0.6), frequency: 1.7, reactions: Math.round(a.clicks * 0.4), comments: 14, shares: 9 } as MetaObject['total'], link: null, ...patch,
});
function numbers(from: string | null, to: string | null): MetaCampaignNumbers {
  const linked = LINKED.includes(state ?? ''), base: MetaCampaignNumbers = {
    enabled: true, timezone: 'Asia/Riyadh', currency: 'SAR', today: dayName(0), from: from ?? dayName(-DAYS), to: to ?? dayName(0), updated_at: new Date(Date.now() - 6 * 60_000).toISOString(), running: false, next_allowed_at: null,
    last_run: state === 'problem' ? { id: 'r', trigger: 'schedule', started_at: day(0, 8), finished_at: day(0, 8), status: 'error', error: 'sample', warnings: [] } : null, meta_campaign_ids: [], objects: [], days: [], placements: [],
  };
  if (!linked) return base;
  const k = share(from, to), all = total(ADS), part = (n: number, of: number) => ({ spend: Math.round(all.spend * of * k), impressions: Math.round(n * k), clicks: 0, link_clicks: Math.round(all.clicks * of * k), conversations: 0 });
  return {
    ...base, meta_campaign_ids: [META_CAMPAIGN],
    objects: [object({ meta_id: META_CAMPAIGN, level: 'campaign', name: 'حملة شقق الواحة', campaign_meta_id: null, issues: state === 'problem' ? [{ summary: 'Sample', message: 'Sample issue' }] : [] }, k, all),
      ...SETS.map((set, index) => object({ meta_id: set.id, level: 'adset', name: set.name, ...(index ? { lifetime_budget: 2500, budget_remaining: 1120 } : { daily_budget: 400 }) }, k, total(ADS.filter((ad) => ad.set === set.id)))),
      ...ADS.map((ad) => object({ meta_id: ad.meta, level: 'ad', name: ad.name, adset_meta_id: ad.set, ...(ad.paused ? { status: 'PAUSED', effective_status: 'PAUSED' } : {}) }, k, ad))],
    days: Array.from({ length: DAYS }, (_, i) => dayName(-i)).filter((d) => (!from || d >= from) && (!to || d <= to)).map((d) => ({ ...sums(1 / DAYS, all), day: d })),
    placements: [['instagram', 'feed', 99600, 0.5], ['instagram', 'instagram_stories', 31400, 0.28], ['instagram', 'instagram_reels', 22600, 0.22]].map(([platform, position, n, of]) => ({ platform: platform as string, position: position as string, ...part(n as number, of as number) })),
  };
}
const people = (from: string, to: string) => {
  const k = share(from.slice(0, 10), to.slice(0, 10)), rows = ADS.map((ad) => ({ meta_id: ad.meta, name: ad.name, status: 'ACTIVE', adset_meta_id: ad.set, campaign_meta_id: META_CAMPAIGN, spend: ad.spend * k, impressions: ad.views * k, link_clicks: ad.clicks * k, conversations: 0, first_replies: 0, leads: Math.round(ad.leads * k), new_clients: Math.round(ad.fresh * k), booked: Math.round(ad.booked * k), visited: ad.booked > 3 ? Math.round(3 * k) : 0 }));
  const sum = (key: 'leads' | 'new_clients' | 'booked' | 'visited') => rows.reduce((n, row) => n + row[key], 0), zero = { spend: 0, impressions: 0, link_clicks: 0, conversations: 0, first_replies: 0, leads: 0, new_clients: 0, booked: 0, visited: 0, reach: 0, reserved: 0 };
  return { currency: 'SAR', updated_at: null, from, to, before_from: from, before_to: to, campaigns: [], ads: rows, totals: { now: { ...zero, leads: sum('leads'), new_clients: sum('new_clients'), booked: sum('booked'), visited: sum('visited') }, before: zero },
    daily: Array.from({ length: DAYS }, (_, i) => dayName(-i)).filter((d) => d >= from.slice(0, 10) && d <= to.slice(0, 10)).map((d, i) => ({ day: d, spend: 0, conversations: 0, leads: [8, 6, 7, 5, 9, 4, 8, 6, 5][i % 9]! })) };
};
const links = () => ADS.map((ad, index) => ({ id: uuid(2080 + index), meta_ad_id: ad.meta, label: ad.name, active: !ad.paused, project_id: P1, project_name: 'مشروع الواحة', campaign_id: CAMPAIGN, campaign_name: 'حملة شقق الواحة', ad_row_id: null, ad_name: null, ad_set_name: null, in_app: true, updated_at: day(-1), leads: ad.leads, contacts: ad.leads + 3, new_clients: ad.fresh, tasks: ad.leads, last_at: day(0, 8) }));
const arrivals = () => [
  { id: 'r1', event_at: day(0, 8), received_at: day(0, 8), source: 'whatsapp', outcome: 'task_created', detail: null, label: ADS[0]!.name, meta_ad_id: ADS[0]!.meta, new_client: true, client_id: uuid(2090), client_name: 'عميل تجريبي', phone: null, task_id: uuid(2091), task_status: 'open', task_result: null, task_rep: 'موظف تجريبي' },
  { id: 'r2', event_at: day(-1, 17), received_at: day(-1, 17), source: 'whatsapp', outcome: 'task_updated', detail: null, label: ADS[1]!.name, meta_ad_id: ADS[1]!.meta, new_client: false, client_id: uuid(2092), client_name: 'عميلة تجريبية', phone: null, task_id: uuid(2093), task_status: 'completed', task_result: 'appointment_booked', task_rep: 'موظف تجريبي' },
];

/** What the page asked Meta for, so a check can read exactly what was sent. */
const sent: Array<Record<string, unknown>> = [];
Object.assign(window, { campaignSent: sent });

export const campaign: Lane = {
  name: 'campaign', enrich,
  answer: ({ path, method, query, body }) => {
    if (!state) return null;
    switch (path) {
      case '/rest/v1/app_marketing_ad_settings': return method === 'GET' ? json(200, { ...DEFAULT_AD_SETTINGS, default_destination: 'website', fallback_link: 'https://example.com/waha' }) : null;
      case '/rest/v1/rpc/app_meta_insights_campaign': if (body.p_campaign !== CAMPAIGN) return null;
        return state === 'unreadable' ? json(500, { message: 'sample failure' }) : json(200, numbers(body.p_from as string | null, body.p_to as string | null));
      case '/rest/v1/rpc/app_marketing_ads': return body.p_campaign === META_CAMPAIGN ? json(200, people(String(body.p_from), String(body.p_to))) : null;
      case '/rest/v1/rpc/app_ad_tags_list': return json(200, { can_manage: true, links: LINKED.includes(state) ? links() : [] });
      case '/rest/v1/rpc/app_ad_leads_recent': return json(200, LINKED.includes(state) ? arrivals() : []);
      case '/api/meta-insights': return json(200, { outcome: 'ok' });
      case '/api/meta': break;
      default: return null;
    }
    if (method === 'GET') {
      if (query.get('campaign_id') !== CAMPAIGN) return null;
      if (query.get('view') === 'workflow') return json(200, view);
      if (query.get('view') === 'options') {
        const q = query.get('q');
        return json(200, { forms: q ? [] : [{ id: '9001', name: 'نموذج الواحة', status: 'ACTIVE' }, { id: '9002', name: 'نموذج قديم', status: 'ARCHIVED' }], cities: q ? [{ key: '101', name: 'الرياض', country_code: 'SA', type: 'city' }, { key: '102', name: 'رياض الخبراء', country_code: 'SA', type: 'city' }] : [] });
      }
      return state === 'draftfail' ? json(502, { error: 'sample' }) : json(200, draft());
    }
    if (body.campaign_id !== CAMPAIGN) return null;
    sent.push(structuredClone(body));
    if (['create_paused', 'retry_paused', 'recheck'].includes(String(body.action))) { if (body.action !== 'recheck' || draftState === 'uncertain') draftState = 'created'; return json(200, draft()); }
    if (body.action === 'workflow_prepare') {
      const plan = planFor(body.settings as WorkflowSettings, body.content_ids as string[], body.city_name as string | undefined), before = new Map(view.steps.map((step) => [step.key, step]));
      view = { plan, advertisingEnabled: false, steps: receipts(plan, () => ({})).map((step) => before.get(step.key) ?? step) };
      return json(200, view);
    }
    if (body.action === 'workflow_step') {
      if (state === 'running' && ++answered > 2) return 'never';
      view = { ...view, steps: view.steps.map((step, index) => (step.key === body.key ? { ...step, reason: undefined, ...verified(index) } : step)) };
      return json(200, view);
    }
    return null;
  },
};

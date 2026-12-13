import { cleanDesignSettings } from '@/lib/studioDesigner/core';
import { SpendingProtection } from '../pages/Marketing/paidAds/SpendingProtection';
import { activationFixture } from '../pages/Marketing/paidAds/activationFixture';
import { setPreviewService } from '@/lib/services';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useAccessStore } from '@/lib/access/useAccess';
import type { MyAccess } from '@/lib/access/types';
import { DEFAULT_AD_SETTINGS } from '@/lib/metaConnection/adSettings';
import type { WorkspaceData } from '@/lib/marketingOS/app';
import type { ChannelsView, PublishRouteView } from '@/lib/marketingOS/instagram';
import type { PaidAds, PaidAdsApi, PaidObject } from '@/lib/paidAds/client';
import { WriterApiProvider, type FoundType, type LearnRun, type ProfileRow, type ProfileVersion, type WriterApi, type WritingCard, type WritingPost } from '@/lib/studioWriter/client';
import { EMPTY_BRAND, cleanProfileSpec, splitPastedPosts, type BrandSettings, type CardDraft, type ProfileSample } from '@/lib/studioWriter/core';
import { useAppStore } from '@/stores/appStore';
import '../index.css';
import StudioWorkspace, { MarketingLanding, type StudioShellApi } from '../pages/Marketing/StudioWorkspace';
import { MarketingStudioSettings } from '../pages/Marketing/StudioPages';
import { CampaignDetail } from '../pages/Marketing/CampaignDetail';
import { ContentTasks } from '../pages/Marketing/studio/requests/ContentTasks';
import { OrganicPublishing } from '../pages/Marketing/StudioPublishing';
import { PaidAdsPage } from '../pages/Marketing/paidAds/PaidAdsPage';
import { SocialAccounts, SocialResults, type SocialResultsApi } from '../pages/Marketing/social/SocialPage';
import { WriterHome } from '../pages/Marketing/studio/WriterHome';
import { CardPage } from '../pages/Marketing/studio/CardPage';
import { ProfilePage, ProfilesPage } from '../pages/Marketing/studio/ProfilesPage';
import { LearnPage } from '../pages/Marketing/studio/LearnPage';
import { BrandPage } from '../pages/Marketing/studio/BrandPage';
import { DesignerHome } from '../pages/Marketing/studio/designer/DesignerHome';
import { DesignProfilePage, DesignProfilesPage } from '../pages/Marketing/studio/designer/DesignProfilesPage';
import { DesignLearnPage } from '../pages/Marketing/studio/designer/DesignLearnPage';
import { BrochuresPage } from '../pages/Marketing/studio/brochures/BrochuresPage';
import MarketingShell from '../pages/Marketing/workspace/MarketingShell';
import type { WorkspaceApi } from '../pages/Marketing/workspace/api';
import type { CostReportApi } from '@/lib/campaignResults/client';
import type { MetaConnectionStatus } from '@/lib/metaConnection/types';
import { DesignerApiProvider, type DesignProfileVersion, type DesignProfileRow, type DesignRow, type DesignerApi } from '@/lib/studioDesigner/client';

// A DEV-only exercise of the real marketing pages. Synthetic data; no requests.
if (!import.meta.env.DEV) throw Error('This fixture is development-only.');

const activation = new URLSearchParams(window.location.search).has('activation');
if (activation) for (const path of ['/api/tiktok-ads', '/api/snapchat-ads', '/api/x-ads']) setPreviewService(path, true);
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const now = '2026-11-01T09:00:00Z';
const PROJECT = uuid(1), PROJECT2 = uuid(2);

/* ── roles ─────────────────────────────────────────────────────────────── */
const grant = (keys: string[]): MyAccess => ({
  user_id: uuid(3), is_owner: false,
  workspaces: [{ kind: 'marketing', member: true, permissions: Object.fromEntries(keys.map((k) => [k, 'all'])) }, { kind: 'technical', member: true, permissions: {} }],
} as unknown as MyAccess);
const ROLES: Record<string, MyAccess> = {
  owner: { user_id: uuid(3), is_owner: true, workspaces: [] } as unknown as MyAccess,
  manager: grant(['campaigns.view', 'campaigns.manage', 'campaigns.push', 'performance.view', 'content.view', 'content.plan', 'publishing.schedule', 'studio.view', 'studio.make', 'studio.approve', 'assets.library', 'assets.add']),
  writer: grant(['content.view', 'performance.view', 'studio.view', 'studio.make']),
  designer: grant(['content.view', 'assets.library', 'assets.add', 'studio.view']),
};

/* ── the shell ─────────────────────────────────────────────────────────── */
const data: WorkspaceData = {
  content: [{ id: uuid(10), ref: 'C-101', title: 'منشور مزايا المشروع', content_type_id: uuid(11), project_id: PROJECT, campaign_id: null, purpose: 'organic', workflow_version_id: uuid(12), row_id: null, due_at: now, target_publish_at: now, organic_platforms: ['instagram'], placements: [], format: 'image', data: { app_approval: true }, updated_at: now, created_at: now }],
  campaigns: [{ id: uuid(20), ref: 'CMP-7', name: 'حملة الإطلاق', project_id: PROJECT, objective: 'leads', status: 'planned', starts_on: '2026-11-08', ends_on: '2026-12-07', audience: null, requirements: {}, created_at: now }],
  tasks: [], publications: [], execution: [], presets: [],
  people: [{ id: uuid(3), name_ar: 'مسؤول التسويق', name_en: 'Marketing lead', email: 'lead@example.com' }],
  projects: [{ id: PROJECT, project_name: 'مشروع الواحة' }, { id: PROJECT2, project_name: 'مشروع النخيل' }],
  types: [{ id: uuid(11), key: 'post', label_ar: 'منشور', label_en: 'Post', workflow_id: null }], versions: [], assets: [], links: [], comments: [],
  accounts: [{ id: uuid(30), platform: 'instagram', handle: 'company', is_connected: true, can_publish: true }], standalone: [], paid: [], attributions: [], paidAds: [],
};
if (activation) data.campaigns.push({ ...data.campaigns[0]!, id: uuid(21), name: 'حملة إضافية / Additional campaign' });
// Each platform's publishing route, one of each kind the Accounts page and the schedule pop-up explain.
const routes: PublishRouteView[] = [
  { platform: 'instagram', route: 'bundle', reason: null, inHouseOn: false, bridgeOn: true, handle: 'company', accountId: uuid(30) },
  { platform: 'facebook', route: null, reason: 'connect_account', inHouseOn: true, bridgeOn: false, handle: null, accountId: null },
  { platform: 'tiktok', route: null, reason: 'in_house_blocked', inHouseOn: false, bridgeOn: false, handle: null, accountId: null },
  { platform: 'snapchat', route: null, reason: 'bridge_account_missing', inHouseOn: false, bridgeOn: true, handle: null, accountId: null },
  { platform: 'linkedin', route: null, reason: 'not_available', inHouseOn: false, bridgeOn: false, handle: null, accountId: null },
  { platform: 'x', route: null, reason: 'not_available', inHouseOn: false, bridgeOn: false, handle: null, accountId: null },
];
const shell: StudioShellApi = {
  instagram: async () => ({ ready: false, connected: true, activated: false, handle: 'company', routes }),
  marketing: async () => data,
  action: (async () => ({})) as StudioShellApi['action'],
  currency: async () => 'SAR',
};

/* ── paid ads ──────────────────────────────────────────────────────────── */
const object = (level: PaidObject['level'], meta_id: string, name: string, status: string, patch: Partial<PaidObject>): PaidObject => ({
  meta_id, level, name, status, effective_status: status, objective: null, optimization_goal: null, daily_budget: null, lifetime_budget: null, budget_remaining: null,
  campaign_meta_id: null, adset_meta_id: null, issues: [], app_campaign_id: null, open_change: null, spend: 0, impressions: 0, link_clicks: 0, conversations: 0, first_replies: 0, leads: 0, new_clients: 0, ...patch,
});
// ?coverage=never | partial (default: covered) shows what the cards say about Meta's numbers.
const previewCoverage = new URLSearchParams(window.location.search).get('coverage');
const ads: PaidAds = {
  enabled: true, currency: 'SAR', timezone: 'Asia/Riyadh', updated_at: previewCoverage === 'never' ? null : now, from: '2026-10-03', to: '2026-11-01', results: true,
  coverage: previewCoverage === 'never' ? { state: 'never_imported', covered_from: null, covered_to: null }
    : previewCoverage === 'partial' ? { state: 'outside_import', covered_from: '2026-10-20', covered_to: '2026-11-01' }
      : { state: 'covered', covered_from: '2026-08-04', covered_to: '2026-11-01' },
  campaigns: [
    object('campaign', '700001', 'حملة مشروع الواحة', 'ACTIVE', { daily_budget: 300, spend: 4120.5, conversations: 186, leads: 42, new_clients: 31, app_campaign_id: uuid(20) }),
    object('campaign', '700002', 'حملة مشروع النخيل', 'PAUSED', { daily_budget: 150, spend: 980, conversations: 44, leads: 9, new_clients: 7 }),
    object('campaign', '700003', 'حملة الوعي', 'ACTIVE', { lifetime_budget: 5000, spend: 1200, open_change: { id: uuid(40), action: 'pause', status: 'uncertain', created_at: now } }),
    ...(new URLSearchParams(window.location.search).has('manyCampaigns') ? Array.from({ length: 5 }, (_, index) => object('campaign', String(700004 + index), `Review campaign ${index + 4} with a long campaign name for filter readability`, 'PAUSED', {})) : []),
  ],
  adsets: [object('adset', '710001', 'فيد إنستغرام', 'ACTIVE', { campaign_meta_id: '700001', daily_budget: 150, spend: 2100, leads: 25, conversations: 90 })],
  ads: [
    object('ad', '720001', 'قائمة المزايا', 'ACTIVE', { campaign_meta_id: '700001', adset_meta_id: '710001', spend: 1400, leads: 18, new_clients: 12, conversations: 60 }),
    object('ad', '720002', 'الموقع والقرب', 'PAUSED', { campaign_meta_id: '700001', adset_meta_id: '710001', spend: 700, leads: 7, new_clients: 5, conversations: 30, issues: [{ summary: 'Ad text was rejected', message: null }] }),
  ],
};
// Never imported: the server has no Meta numbers to add, so each object's spend and conversations read 0.
const unimported = (o: PaidObject): PaidObject => ({ ...o, spend: 0, impressions: 0, link_clicks: 0, conversations: 0, first_replies: 0 });
// DEV-only observations for period/filter regressions; no actual provider or business command is used.
const paidPreview = { loads: [] as Array<{ from: string | null; to: string | null }>, changes: 0, rechecks: 0 };
Object.assign(window, { __paidAdsPreview: paidPreview });
const paidApi: PaidAdsApi = {
  load: async (from, to) => {
    paidPreview.loads.push({ from, to });
    return previewCoverage === 'never'
      ? { ...ads, campaigns: ads.campaigns.map(unimported), adsets: ads.adsets.map(unimported), ads: ads.ads.map(unimported) } : ads;
  },
  // ?notices=1: Meta not set up and changes switched off, so the page's notices show.
  connection: async () => (new URLSearchParams(window.location.search).get('notices')
    ? { configured: false, connected: false, advertisingEnabled: false, management: false, spending: false, reason: 'not_configured', adAccount: null, instagram: null, pageId: null } as unknown as Awaited<ReturnType<PaidAdsApi['connection']>>
    : { configured: true, connected: true, advertisingEnabled: false, management: true, spending: true, adAccount: { id: 'act_1', name: 'Company' }, instagram: { id: '1', handle: 'company', connected: true }, pageId: '1' }),
  change: async () => { paidPreview.changes += 1; return { id: uuid(41), status: 'confirmed' }; },
  recheck: async () => { paidPreview.rechecks += 1; return { id: uuid(40), status: 'confirmed' }; },
  settings: async () => DEFAULT_AD_SETTINGS,
  saveSettings: async (s) => ({ ...s, version: s.version + 1 }),
  audiences: async () => [{ id: '1234567', name: 'Riyadh adults' }],
};

/* ── social ────────────────────────────────────────────────────────────── */
const channels = async (): Promise<ChannelsView> => ({
  activated: false, team: 'ok',
  channels: [{ platform: 'instagram', state: 'connected', handle: 'company' }, { platform: 'tiktok', state: 'not_connected', handle: null }, { platform: 'snapchat', state: 'not_connected', handle: null }],
});
const results: SocialResultsApi = {
  load: async () => ({ posts: [{ publication_id: uuid(50), content_id: uuid(10), title: 'منشور مزايا المشروع', platform: 'instagram', placement: 'instagram_feed', published_at: now, external_url: 'https://example.com/p/1', views: 12400, engagement: 830, likes: 610, comments: 44, saves: 21, reach: 10200, shares: 35, clicks: null, source: 'meta', measured_at: now, read_state: 'ok', read_error: null, read_at: now, meta_in_house: true }] }),
  refresh: async () => ({ checked: 1, updated: 1 }),
  capability: async () => ({ enabled: true }),
  refreshMeta: async () => ({ outcome: 'ok', checked: 1, updated: 1, noData: 0, errors: 0, stopped: false }),
};

/* ── the writer: the same lifecycle as the worker, in memory ───────────── */
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());
const spec = (name_ar: string, name_en: string, note: string) => cleanProfileSpec({
  name_ar, name_en, description_ar: `${note} يناسب مشروعًا لديه ما يعرضه.`, description_en: 'A short headline, then a clear list. Suits a project with plenty to show.',
  job: { goals_suited: ['space', 'price', 'design'], goal_notes: [{ goal: 'price', note: 'Lead with the starting price.', note_ar: 'ابدأ بالسعر.' }], default_cta: 'اطلب التفاصيل' },
  design: { guide: 'VOICE: plain and warm.\nHEADLINES: one idea in six words.', guide_ar: 'الأسلوب: بسيط ودافئ.\nالعناوين: فكرة واحدة في ست كلمات.', pieces: [
    { key: 'headline', label_en: 'Headline', label_ar: 'العنوان', what: 'The idea in one line.', count_min: 1, count_max: 1, words_max: 6, required: true },
    { key: 'features', label_en: 'Features', label_ar: 'المزايا', what: 'What the home has.', count_min: 2, count_max: 3, words_max: 5, required: true }] },
  caption: { guide: 'VOICE: warm.', guide_ar: 'الأسلوب: دافئ.', lines_min: 1, lines_max: 4, chars_max: 400 },
});
const sample = (goal: ProfileSample['goal'], issue?: string): ProfileSample => ({
  goal, purpose: 'paid', project_id: PROJECT, project_name: 'مشروع الواحة', words: { headline: 'بيتك يبدأ هنا', features: ['ثلاث غرف نوم', 'مسبح خاص'], caption: 'شقق على الخارطة في موقع هادئ.\nاطلب التفاصيل اليوم.' },
  gap: '', fact_issues: issue ? [issue] : [], fact_issues_ar: issue ? ['الرقم غير موجود في المعلومات'] : [], shape_issues: [], model: 'claude-opus-5-5', seconds: 9,
});
const profiles: ProfileRow[] = [
  { id: uuid(60), profile_no: 1, type_id: null, origin: 'starter', name_ar: 'قائمة مزايا', name_en: 'Feature list', status: 'approved', error: null, current_version: 1, approved_version: 1, sample_project_id: null, writer_model: 'claude-opus-5-5', updated_at: now },
  { id: uuid(61), profile_no: 2, type_id: null, origin: 'starter', name_ar: 'الموقع والقرب', name_en: 'Location and nearby', status: 'approved', error: null, current_version: 1, approved_version: 1, sample_project_id: null, writer_model: 'claude-opus-5-5', updated_at: now },
  { id: uuid(62), profile_no: 6, type_id: uuid(70), origin: 'learned', name_ar: 'إعلان مواصفات', name_en: 'Spec ad', status: 'draft', error: null, current_version: 1, approved_version: null, sample_project_id: PROJECT, writer_model: 'claude-opus-5-5', updated_at: now },
];
const versions: ProfileVersion[] = profiles.map((p, i) => ({
  profile_id: p.id, version: 1, spec: spec(p.name_ar, p.name_en, 'عنوان قصير ثم قائمة واضحة.'), source: p.origin === 'starter' ? 'starter' : 'ai', built_from: {},
  samples: i === 2 ? [sample('price', 'caption: 999 is not a number in the verified facts'), sample('space'), sample('design')] : [], samples_status: i === 2 ? 'done' : 'none', samples_error: null, created_at: now,
}));
const draftOf = (p: ProfileRow): CardDraft => ({
  headline: 'بيتك يبدأ هنا', sub: '', benefits: ['ثلاث غرف نوم', 'مسبح خاص'], caption: 'شقق على الخارطة في موقع هادئ.\nاطلب التفاصيل اليوم.', pieces: { headline: 'بيتك يبدأ هنا', features: ['ثلاث غرف نوم', 'مسبح خاص'] },
  claims: [], example_ids: [], issues: [{ code: 'profile_shape', severity: 'warning', message_ar: 'شكل الملف: «العنوان» أطول مما يقول الملف', message_en: 'Profile shape: the headline is longer than the profile says' }],
  gap: '', gap_ar: '', written_at: now, edited: false, shown: [], profile: { id: p.id, version: 1, name_ar: p.name_ar, name_en: p.name_en, pieces: [{ key: 'headline', label_en: 'Headline', label_ar: 'العنوان', count_max: 1 }, { key: 'features', label_en: 'Features', label_ar: 'المزايا', count_max: 3 }] },
} as CardDraft);
const cards: WritingCard[] = [
  { id: uuid(80), project_id: PROJECT, purpose: 'paid', step: 'words', brief: { goals: ['price'], focus: null, cta: 'اطلب التفاصيل', writer_note: null, writing_profile_id: profiles[0]!.id }, draft: draftOf(profiles[0]!), attention: null, ai_cost_usd: 0.04, content_id: null, approved_at: null, created_at: now, updated_at: now },
  { id: uuid(81), project_id: PROJECT2, purpose: 'organic', step: 'brief', brief: { goals: [], focus: null, cta: null, writer_note: null, writing_profile_id: null }, draft: null, attention: 'تعذرت الكتابة. أعد المحاولة.', ai_cost_usd: null, content_id: null, approved_at: null, created_at: now, updated_at: now },
];
const posts: WritingPost[] = [{ id: uuid(90), source: 'pasted', post_type: 'text', platform: null, slides: [], caption: 'شقق تبدأ من [رقم] في موقع هادئ', likes: 0, published_on: null, created_at: now }];
let run: LearnRun | null = { id: uuid(91), status: 'types_ready', stage: 'done', progress: { posts: 12, described: 12, types: 2 }, cost_usd: 0.18, error: null, created_at: now, finished_at: now };
const types: FoundType[] = [
  { id: uuid(70), run_id: uuid(91), key: 'spec', name_ar: 'إعلان مواصفات', name_en: 'Spec ad', definition_ar: 'يعرض مواصفات الوحدة وسعرها.', definition_en: 'Shows a unit\'s spec and price.', how_to_tell: '', typical_structure: '', use_tag: 'usable', post_ids: [], posts: 8, posts_with_words: 8, median_likes: 40, selected: true, merged_into: null, sort: 0 },
  { id: uuid(71), run_id: uuid(91), key: 'news', name_ar: 'أخبار الشركة', name_en: 'Company news', definition_ar: 'عن الشركة نفسها.', definition_en: 'About the company itself.', how_to_tell: '', typical_structure: '', use_tag: 'company_news', post_ids: [], posts: 4, posts_with_words: 4, median_likes: 12, selected: false, merged_into: null, sort: 1 },
];
let brand: BrandSettings = { ...EMPTY_BRAND, name_ar: 'شركة تجريبية', name_en: 'Test Developer', website: 'https://example.com', colors: [{ name: 'Primary', hex: '#1f4e79' }], house_rules: [{ ar: 'نقول «بيت» لا «وحدة».', en: 'We say home, not unit.' }] };
// ?writer=off: the writer is not switched on for the company, so its notice shows.
const setup = { enabled: new URLSearchParams(window.location.search).get('writer') !== 'off', default_profile_id: profiles[0]!.id, writer_model: 'claude-opus-5-5', reader_model: 'claude-sonnet-5-5', brand_named: true, projects_with_facts: 0, approved_profiles: 2 };
const later = (work: () => void) => setTimeout(() => { work(); changed(); }, 1500);
const cardBy = (id: unknown) => cards.find((c) => c.id === id)!;

const writer: WriterApi = {
  setup: async () => ({ ...setup, approved_profiles: profiles.filter((p) => p.status === 'approved').length }),
  brand: async () => brand,
  company: async () => ({ display_name_ar: 'شركة تجريبية', display_name_en: 'Test Developer', website: 'https://example.com' }),
  saveBrand: async (b) => { brand = { ...b, version: b.version + 1 }; return brand; },
  // Fresh objects each time, as a real read returns.
  cards: async () => structuredClone(cards),
  card: async (id) => structuredClone(cards.find((c) => c.id === id) ?? null),
  profiles: async () => structuredClone(profiles),
  profile: async (id) => { const profile = profiles.find((p) => p.id === id); return profile ? structuredClone({ profile, versions: versions.filter((v) => v.profile_id === id) }) : null; },
  currentVersions: async (ids) => structuredClone(versions.filter((v) => ids.includes(v.profile_id))),
  posts: async () => structuredClone(posts),
  latestRun: async () => structuredClone(run),
  types: async () => structuredClone(types),
  jobs: async () => [],
  subscribe: (_tables, f) => { listeners.add(f); return () => listeners.delete(f); },
  act: (async (action: string, p: Record<string, unknown> = {}) => {
    const out = ((): unknown => {
      if (action === 'card_create') {
        const id = uuid(800 + cards.length);
        cards.unshift({ id, project_id: String(p.project_id), purpose: p.purpose as 'paid', step: 'brief', brief: { goals: [], focus: null, cta: null, writer_note: null, writing_profile_id: setup.default_profile_id }, draft: null, attention: null, ai_cost_usd: null, content_id: null, approved_at: null, created_at: now, updated_at: now });
        return { card_id: id };
      }
      const card = p.card_id ? cardBy(p.card_id) : null;
      if (action === 'card_brief') Object.assign(card!, { brief: p.brief, purpose: p.purpose, updated_at: new Date().toISOString() });
      else if (action === 'card_write') {
        Object.assign(card!, { step: 'writing', attention: null, updated_at: new Date().toISOString() });
        later(() => Object.assign(card!, { step: 'words', updated_at: new Date().toISOString(), draft: draftOf(profiles.find((x) => x.id === card!.brief.writing_profile_id) ?? profiles[0]!) }));
      } else if (action === 'card_words') Object.assign(card!, { updated_at: new Date().toISOString(), draft: { ...card!.draft, pieces: p.pieces, caption: p.caption, edited: true } });
      else if (action === 'card_approve') Object.assign(card!, { step: 'approved', updated_at: new Date().toISOString() });
      else if (action === 'card_reopen') Object.assign(card!, { step: 'words', updated_at: new Date().toISOString() });
      else if (action === 'posts_add') { const list = splitPastedPosts(String(p.text)); list.forEach((caption, i) => posts.unshift({ ...posts[0]!, id: uuid(900 + posts.length + i), caption })); return { added: list.length }; }
      else if (action === 'posts_import') return { added: 0 };
      else if (action === 'post_delete') posts.splice(posts.findIndex((x) => x.id === p.post_id), 1);
      else if (action === 'run_start') {
        run = { ...run!, status: 'reading', stage: 'describe', progress: { posts: posts.length, described: 0 } };
        later(() => { run = { ...run!, status: 'types_ready', stage: 'done', progress: { posts: posts.length, described: posts.length, types: 2 } }; });
      } else if (action === 'type_update') Object.assign(types.find((t) => t.id === p.type_id)!, { selected: p.selected });
      else if (action === 'profile_save') {
        const profile = profiles.find((row) => row.id === p.profile_id); if (!profile) throw new Error('SIMULATED missing profile');
        const previous = versions.find((row) => row.profile_id === profile.id && row.version === profile.current_version); if (!previous) throw new Error('SIMULATED missing profile version');
        const version = profile.current_version + 1, spec = cleanProfileSpec(p.spec);
        versions.push({ ...structuredClone(previous), version, spec, samples_status: 'queued', samples: [] });
        Object.assign(profile, { current_version: version, name_ar: spec.name_ar, name_en: spec.name_en, sample_project_id: p.sample_project_id ?? profile.sample_project_id, updated_at: new Date().toISOString() });
      }
      else if (action === 'profile_approve') Object.assign(profiles.find((x) => x.id === p.profile_id)!, { status: 'approved', approved_version: 1 });
      else if (action === 'profile_lifecycle') Object.assign(profiles.find((x) => x.id === p.profile_id)!, { status: p.op === 'archive' ? 'archived' : 'approved' });
      else if (action === 'writer_switch') { if (typeof p.is_enabled === 'boolean') setup.enabled = p.is_enabled; if (typeof p.writer_model === 'string') setup.writer_model = p.writer_model; if (typeof p.reader_model === 'string') setup.reader_model = p.reader_model; }
      else if (action === 'default_profile') setup.default_profile_id = String(p.profile_id);
      return {};
    })();
    changed();
    return out;
  }) as WriterApi['act'],
};

/* ── the designer: rows only, nothing is drawn ─────────────────────────── */
const designProfiles: DesignProfileRow[] = [
  { id: uuid(100), profile_no: 1, type_id: null, name_ar: 'صورة وعنوان', name_en: 'Picture and headline', status: 'approved', error: null, current_version: 1, approved_version: 1, sample_project_id: PROJECT, updated_at: now },
  { id: uuid(101), profile_no: 2, type_id: null, name_ar: 'سعر كبير', name_en: 'Big price', status: 'draft', error: null, current_version: 1, approved_version: null, sample_project_id: PROJECT, updated_at: now },
];
const designs: DesignRow[] = [
  { id: uuid(110), card_id: uuid(80), project_id: PROJECT, profile_id: uuid(100), profile_version: 1, purpose: 'paid', formats: ['4x5'], step: 'review', words: { headline: 'بيتك يبدأ هنا', sub: '', benefits: [], caption: '' }, renders: [], attention: null, content_id: null, approved_at: null, created_at: now, updated_at: now },
  { id: uuid(111), card_id: uuid(80), project_id: PROJECT2, profile_id: uuid(100), profile_version: 1, purpose: 'organic', formats: ['9x16'], step: 'approved', words: { headline: 'موقع هادئ', sub: '', benefits: [], caption: '' }, renders: [], attention: null, content_id: null, approved_at: now, created_at: now, updated_at: now },
];
const designVersions: DesignProfileVersion[] = designProfiles.map((profile) => ({ profile_id: profile.id, version: 1, settings: cleanDesignSettings({}), directions: { words: { ar: 'تعليمات تجريبية للكلام.', en: 'TEST word directions.' } }, summary_ar: 'نسخة تصميم تجريبية', summary_en: 'TEST design version', source: 'human', built_from: {}, samples: [], samples_status: 'done', samples_error: null, created_at: now }));
const designSetup = { enabled: true, picture_edits_enabled: false, brand_named: true, logo_set: true, colors: 1, examples: 0, approved_words: 1, approved_profiles: 1 };
const designer: DesignerApi = {
  setup: async () => structuredClone(designSetup),
  examples: async () => [],
  latestRun: async () => null,
  types: async () => [],
  profiles: async () => structuredClone(designProfiles),
  profile: async (id) => { const profile = designProfiles.find((p) => p.id === id); return profile ? structuredClone({ profile, versions: designVersions.filter((row) => row.profile_id === profile.id) }) : null; },
  currentVersions: async (profiles) => structuredClone(designVersions.filter((row) => profiles.some((profile) => profile.id === row.profile_id && profile.current_version === row.version))),
  designs: async () => structuredClone(designs),
  design: async (id) => structuredClone(designs.find((d) => d.id === id) ?? null),
  act: (async (action: string, payload: Record<string, unknown> = {}) => { if (action === 'designer_plan') return { in_plan: true }; if (action === 'designer_switch') { if (typeof payload.is_enabled === 'boolean') designSetup.enabled = payload.is_enabled; if (typeof payload.picture_edits_enabled === 'boolean') designSetup.picture_edits_enabled = payload.picture_edits_enabled; }
    if (action === 'design_profile_lifecycle') { const row = designProfiles.find((item) => item.id === payload.profile_id); if (!row) throw new Error('SIMULATED missing design profile'); if (payload.op === 'archive') row.status = 'archived'; else if (payload.op === 'restore') row.status = row.approved_version ? 'approved' : 'draft'; else row.status = 'building'; row.updated_at = new Date().toISOString(); changed(); }
    if (action === 'design_profile_save') {
      const profile = designProfiles.find((row) => row.id === payload.profile_id); if (!profile || payload.expected_version !== profile.current_version) throw new Error('SIMULATED version conflict');
      const previous = designVersions.find((row) => row.profile_id === profile.id && row.version === profile.current_version); if (!previous) throw new Error('SIMULATED missing design version');
      profile.current_version++; designVersions.push({ ...structuredClone(previous), version: profile.current_version, settings: cleanDesignSettings(payload.settings), samples: [], samples_status: 'queued' });
      profile.updated_at = new Date().toISOString(); changed();
    }
    return {}; }) as DesignerApi['act'],
  urls: async () => ({}),
  subscribe: (_tables, f) => { listeners.add(f); return () => listeners.delete(f); },
};
// The workspace frame's own reads; the Studio pages read none of them.
const workspaceApi: WorkspaceApi = { view: (async () => ({})) as WorkspaceApi['view'], act: (async () => ({})) as WorkspaceApi['act'] };
const costReport = {} as CostReportApi;
const metaConnection = async () => ({}) as MetaConnectionStatus;

/* ── the page ──────────────────────────────────────────────────────────── */
function Preview() {
  const language = useAppStore((s) => s.language);
  const [role, setRole] = useState('owner');
  useEffect(() => { useAccessStore.setState({ me: ROLES[role]!, status: 'ready' }); }, [role]);
  useEffect(() => { document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; document.documentElement.lang = language; }, [language]);
  return (
    <>
      <div data-testid="preview-bar" style={{ display: 'flex', gap: 8, padding: 8, background: '#f3f3f3', flexWrap: 'wrap' }}>
        {activation && <span>Simulated Ads · No live provider actions</span>}
        <button onClick={() => useAppStore.setState({ language: 'ar' })}>العربية</button>
        <button onClick={() => useAppStore.setState({ language: 'en' })}>English</button>
        <select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}>{Object.keys(ROLES).map((r) => <option key={r}>{r}</option>)}</select>
      </div>
      <WriterApiProvider value={writer}>
        <DesignerApiProvider value={designer}>
        <HashRouter>
          <Routes>
            <Route element={<StudioWorkspace api={shell} />}>
              <Route path="/m" element={<MarketingLanding />} />
              <Route path="/m/protection" element={<SpendingProtection platform="google_ads" api={{view:async()=>({enabled:true,accounts:[{id:'1234567890',stopped:false,removed:false,healthy:false,last_success_at:null,last_error:'account_check_failed'}]}),action:async()=>({enabled:true,accounts:[{id:'1234567890',stopped:true,removed:false,healthy:false,last_success_at:null,last_error:'billing_stopped'}]})}}/>}/>
              <Route path="/m/campaigns" element={<div style={activation?{padding:16}:undefined}><PaidAdsPage api={paidApi} routeApis={activation ? activationFixture : undefined} /></div>} />
              <Route path="/m/campaigns/:campaignId" element={<CampaignDetail />} />
              <Route path="/m/social" element={<SocialAccounts load={channels} />} />
              <Route path="/m/social/results" element={<SocialResults api={results} />} />
              <Route path="/m/publishing" element={<OrganicPublishing />} />
              <Route path="/m/connections" element={<p>Connections</p>} />
              <Route path="/m/content" element={<ContentTasks />} />
              <Route path="/m/settings" element={<MarketingStudioSettings adsApi={paidApi} />} />
            </Route>
            {/* The Studio inside the real workspace frame, with its section strip (scripts/product/rendered/studio.mjs). */}
            <Route element={<MarketingShell shell={shell} api={workspaceApi} costReport={costReport} metaConnection={metaConnection} />}>
              <Route path="/m/studio" element={<WriterHome />} />
              <Route path="/m/studio/cards/:cardId" element={<CardPage />} />
              <Route path="/m/studio/profiles" element={<ProfilesPage />} />
              <Route path="/m/studio/profiles/:profileId" element={<ProfilePage />} />
              <Route path="/m/studio/learn" element={<LearnPage />} />
              <Route path="/m/studio/brand" element={<BrandPage />} />
              <Route path="/m/studio/designer" element={<DesignerHome />} />
              <Route path="/m/studio/designer/profiles" element={<DesignProfilesPage />} />
              <Route path="/m/studio/designer/profiles/:profileId" element={<DesignProfilePage />} />
              <Route path="/m/studio/designer/learn" element={<DesignLearnPage />} />
              <Route path="/m/studio/brochures" element={<BrochuresPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/m" replace />} />
          </Routes>
        </HashRouter>
        </DesignerApiProvider>
      </WriterApiProvider>
    </>
  );
}

// A signed-in account, so page access (the Connections link) is decided by the role picked above.
useAppStore.setState({
  language: 'ar', currentUserId: uuid(3),
  users: [{ id: uuid(3), is_active: true, profile_id: 'preview' }] as unknown as ReturnType<typeof useAppStore.getState>['users'],
  profiles: [{ id: 'preview', is_admin: false, page_access: {} }] as unknown as ReturnType<typeof useAppStore.getState>['profiles'],
});
useAccessStore.setState({ me: ROLES.owner!, status: 'ready' });
if (!document.documentElement.hasAttribute('data-marketing-controls')) createRoot(document.getElementById('root')!).render(<Preview />);

/** Additive DEV-only reuse for the isolated controls acceptance page; default preview behavior is unchanged. */
export const marketingStudioFixture = {
  shell, writer, designer, paidAds: paidApi, roles: ROLES,
  snapshot: () => structuredClone({ data, cards, profiles, versions, posts, types, run, brand, setup, designSetup, designVersions, designProfiles, designs }),
  restore: (saved: ReturnType<typeof studioFixtureSnapshot>) => {
    Object.assign(data, saved.data); cards.splice(0, cards.length, ...saved.cards); profiles.splice(0, profiles.length, ...saved.profiles);
    versions.splice(0, versions.length, ...saved.versions); posts.splice(0, posts.length, ...saved.posts); types.splice(0, types.length, ...saved.types);
    run = saved.run; brand = saved.brand; Object.assign(setup, saved.setup); if (saved.designSetup) Object.assign(designSetup, saved.designSetup);
    if (saved.designVersions) designVersions.splice(0, designVersions.length, ...saved.designVersions); designProfiles.splice(0, designProfiles.length, ...saved.designProfiles); designs.splice(0, designs.length, ...saved.designs);
  },
};
function studioFixtureSnapshot() { return marketingStudioFixture.snapshot(); }

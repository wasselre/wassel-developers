import { useEffect, useState, type ReactNode } from 'react';
import { UndoProvider } from '../components/ui/standard/UndoProvider';
import { createRoot } from 'react-dom/client';
import { HashRouter, Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { useAccessStore } from '@/lib/access/useAccess';
import { workspacePageGrant } from '@/lib/access/pages';
import type { MyAccess } from '@/lib/access/types';
import type { Step, WorkspaceData } from '@/lib/marketingOS/app';
import type { CostReport, CostReportApi } from '@/lib/campaignResults/client';
import { useAppStore } from '@/stores/appStore';
import '../index.css';
import type { StudioShellApi } from '../pages/Marketing/StudioWorkspace';
import { CompetitorsPage } from '../pages/Marketing/market/CompetitorsPage';
import { installMarketFixture } from './marketFixture';
import { InboxPage as EngagementPage } from '../pages/Marketing/engagement/InboxPage';
import { ThreadPage as EngagementThreadPage } from '../pages/Marketing/engagement/ThreadPage';
import { AnalysisPage as EngagementAnalysisPage } from '../pages/Marketing/engagement/AnalysisPage';
import { EngagementPreview } from './engagementPreview';
import { PlansPage } from '../pages/Marketing/plans/PlansPage';
import { PlanPage } from '../pages/Marketing/plans/PlanPage';
import './screens/mktplans/plansFixture';
import { useStudio } from '../pages/Marketing/StudioWorkspace';
import { CampaignCardLive, CampaignLive, type CampaignApis } from '../pages/Marketing/StudioCampaignView';
import { ContentTable } from '../pages/Marketing/studio/requests/ContentTable';
import { ContentTasks } from '../pages/Marketing/studio/requests/ContentTasks';
import MarketingShell from '../pages/Marketing/workspace/MarketingShell';
import { HomePage } from '../pages/Marketing/workspace/HomePage';
import { ProjectPage, ProjectsPage } from '../pages/Marketing/workspace/ProjectsPage';
import { CalendarPage } from '../pages/Marketing/workspace/CalendarPage';
import { RESULTS_PREVIEW_PAGES } from './marketingResultsPreview';
import { RulePage, RulesPage } from '../pages/Marketing/workspace/RulesPage';
import { ReadinessPage } from '../pages/Marketing/workspace/ReadinessPage';
import { ContentDetail, } from '../pages/Marketing/StudioContent';
import type { Attention, Freshness, Note, Person, ProjectFile, ProjectSummary, Readiness, Rule, RuleDefinition, RuleFile, WorkspaceApi } from '../pages/Marketing/workspace/api';
import type { MetaConnectionStatus } from '@/lib/metaConnection/types';
import { landingTab, tabDestination, visibleTabs } from '../pages/Marketing/workspace/nav';
import { SocialResults, type SocialResultsApi } from '../pages/Marketing/social/SocialPage';

// A DEV-only exercise of the marketing workspace's pages. Synthetic data; no requests.
if (!import.meta.env.DEV) throw Error('This fixture is development-only.');

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const day = (offset: number, hour = 9) => { const d = new Date(Date.now() + offset * 86400000); d.setUTCHours(hour - 3, 0, 0, 0); return d.toISOString(); };
const now = new Date().toISOString();
const P1 = uuid(1), P2 = uuid(2), P3 = uuid(3), ME = uuid(4), OTHER = uuid(5);

const grant = (keys: string[]): MyAccess => ({
  user_id: ME, is_owner: false,
  workspaces: [{ kind: 'marketing', member: true, permissions: Object.fromEntries(keys.map((k) => [k, 'all'])) }, { kind: 'technical', member: true, permissions: {} }],
} as unknown as MyAccess);
const ROLES: Record<string, MyAccess> = {
  owner: { user_id: ME, is_owner: true, workspaces: [] } as unknown as MyAccess,
  manager: grant(['overview.view', 'facts.view', 'facts.approve', 'content.recheck', 'content.view', 'content.plan', 'campaigns.view', 'campaigns.manage', 'campaigns.cost_report',
    'performance.view', 'publishing.schedule', 'studio.view', 'studio.approve', 'rules.view', 'rules.manage', 'assets.library', 'assets.add',
    // The seven-section frame's own keys, as 20261217600000_marketing_frame_sections.sql seeds them from the keys above.
    'plans.view', 'plans.manage', 'plans.budget', 'plans.suggest', 'plans.approve', 'approvals.view', 'agent_log.view', 'engagement.view', 'market_watch.view', 'content.calendar_view', 'content.publishing_view', 'content.accounts_view', 'studio.brand_view', 'performance.posts_view',
    // «السوق» (20261220300000_marketing_market.sql seeds them from the keys above).
    'market_watch.competitors_view', 'market_watch.opportunities_view', 'market_watch.indicators_view', 'market_watch.competitors_manage',
    'market_watch.observations_add', 'market_watch.opportunities_add', 'market_watch.opportunities_decide', 'market_watch.settings', 'market_watch.indicators_add']),
  writer: grant(['overview.view', 'facts.view', 'content.view', 'content.plan', 'studio.view', 'studio.make',
    'plans.view', 'engagement.view', 'content.calendar_view', 'content.publishing_view', 'content.accounts_view', 'studio.brand_view']),
  analyst: grant(['overview.view', 'facts.view', 'campaigns.view', 'performance.view', 'campaigns.cost_report', 'rules.view',
    'plans.view', 'market_watch.view', 'performance.posts_view', 'market_watch.competitors_view', 'market_watch.opportunities_view', 'market_watch.indicators_view']),
  browseOnly: grant(['overview.view', 'assets.library']),
  rulesOnly: grant(['rules.view']),
  studioOnly: grant(['studio.view', 'studio.brand_view']),
  postResultsOnly: grant(['performance.view', 'performance.posts_view', 'market_watch.view', 'market_watch.competitors_view', 'market_watch.opportunities_view', 'market_watch.indicators_view']),
  noPermissions: grant([]),
};

const approval = (id: string) => ({ content_id: id, round: 1, caption: 'نص معتمد', files: [], approved_by: OTHER, approved_at: day(-6) });
const content = (n: number, title: string, project: string | null, extra: Partial<WorkspaceData['content'][number]> = {}) => ({
  id: uuid(n), ref: `C-${n}`, title, content_type_id: uuid(90), project_id: project, campaign_id: null, purpose: 'organic' as const, workflow_version_id: uuid(91),
  row_id: null, due_at: null, target_publish_at: null, organic_platforms: ['instagram'], placements: [], format: 'image' as const, data: {}, updated_at: now, created_at: day(-10), ...extra,
});
const workflowSteps: Step[] = [
  { key: 'brief', label_ar: 'الموجز', label_en: 'Brief', role_key: 'marketing_manager', required_fields: ['brief'] },
  { key: 'writing', label_ar: 'الكتابة', label_en: 'Writing', role_key: 'writer', required_fields: ['headlines', 'caption', 'design_brief'] },
  { key: 'writing_review', label_ar: 'مراجعة الكتابة', label_en: 'Writing review', role_key: 'marketing_manager', is_approval: true },
  { key: 'design', label_ar: 'الإنتاج', label_en: 'Production', role_key: 'montage', required_files: ['final'] },
  { key: 'final_approval', label_ar: 'الاعتماد النهائي', label_en: 'Final approval', role_key: 'marketing_manager', is_approval: true, required_fields: ['caption'], required_files: ['final'] },
];
const data: WorkspaceData = {
  content: [
    content(20, 'منشور الأسعار الجديدة', P1, { data: { app_approval: approval(uuid(20)) } }),
    content(21, 'ستوري الافتتاح', P1, { data: { app_approval: approval(uuid(21)) } }),
    content(22, 'تصميم المخطط الأرضي', P2),
    content(26, 'منشور قديم قبل حفظ الحقائق', P3, { data: { app_approval: approval(uuid(26)) } }),
    content(23, 'فيديو الموقع', P3, { data: { app_approval: approval(uuid(23)) } }),
    content(24, 'كاروسيل المزايا', P1, { target_publish_at: day(5) }),
    content(25, 'منشور الدفعة الأولى', P2),
  ],
  campaigns: [
    { id: uuid(30), ref: 'CMP-7', name: 'حملة إطلاق الواحة', project_id: P1, objective: 'leads', status: 'planned', starts_on: null, ends_on: null, audience: null, requirements: {}, created_at: now },
    { id: uuid(31), ref: 'CMP-8', name: 'حملة إطلاق النخيل', project_id: P2, objective: 'leads', status: 'planned', starts_on: null, ends_on: null, audience: null, requirements: {}, created_at: now },
  ],
  tasks: [
    { id: uuid(40), subject_table: 'mos_content', subject_id: uuid(22), step_key: 'design', workflow_version_id: uuid(91), role_key: 'designer', assignee_user_id: ME, due_at: day(1), blocked: false, blocked_reason: null, status: 'open', round: 1, note: null, opened_at: now },
    { id: uuid(41), subject_table: 'mos_content', subject_id: uuid(24), step_key: 'writing', workflow_version_id: uuid(91), role_key: 'writer', assignee_user_id: null, due_at: day(2), blocked: false, blocked_reason: null, status: 'open', round: 1, note: null, opened_at: now },
  ],
  publications: [
    { id: uuid(50), content_id: uuid(21), platform: 'instagram', account_id: uuid(60), status: 'scheduled', scheduled_at: day(3, 19), published_at: null, external_url: null, hold_reason: null, hold_detail: null, bundle_status: 'SCHEDULED', bundle_error: null, placement: 'instagram_story' },
    { id: uuid(51), content_id: uuid(23), platform: 'instagram', account_id: uuid(60), status: 'published', scheduled_at: day(-2, 18), published_at: day(-2, 18), external_url: 'https://www.instagram.com/p/synthetic', hold_reason: null, hold_detail: null, bundle_status: 'POSTED', bundle_error: null, placement: 'instagram_feed' },
  ],
  execution: [
    { id: uuid(55), kind: 'organic', subject_id: uuid(21), campaign_id: null, content_id: uuid(21), publication_id: uuid(50), revision: 1, destination: 'instagram', status: 'submitted', reason: null, snapshot: {}, external_id: null, external_url: null, published_at: null, attempts: 1 },
    { id: uuid(56), kind: 'organic', subject_id: uuid(23), campaign_id: null, content_id: uuid(23), publication_id: uuid(51), revision: 1, destination: 'instagram', status: 'succeeded', reason: null, snapshot: {}, external_id: 'x', external_url: 'https://www.instagram.com/p/synthetic', published_at: day(-2, 18), attempts: 1 },
  ],
  presets: [],
  people: [{ id: ME, name_ar: 'مسؤولة التسويق', name_en: 'Marketing lead', email: 'lead@example.com' }, { id: OTHER, name_ar: 'المصمم', name_en: 'Designer', email: 'designer@example.com' }],
  projects: [{ id: P1, project_name: 'مشروع الواحة' }, { id: P2, project_name: 'مشروع النخيل' }, { id: P3, project_name: 'برج الريم' }],
  types: [{ id: uuid(90), key: 'post', label_ar: 'منشور', label_en: 'Post', workflow_id: null }],
  versions: [{ id: uuid(91), workflow_id: uuid(92), version_no: 1, definition: { metadata: { steps: workflowSteps } } }], assets: [], links: [], comments: [],
  accounts: [{ id: uuid(60), platform: 'instagram', handle: 'company', is_connected: true, can_publish: true }], standalone: [], paid: [], attributions: [], paidAds: [],
};

const quotable = (min: number) => ({ project_name: 'مشروع الواحة', project_status: 'off_plan', price: { min, max: 1200000 }, area: { min: 120, max: 210 }, unit_types: ['شقة', 'فيلا'], handover_date: '2027-12-31', down_payment_percent: 10 });
const files: Record<string, ProjectFile> = {
  [P1]: { id: P1, fingerprint: 'b'.repeat(32), live: { quotable: quotable(900000), counts: { available_units: 18, unit_count: 40 } },
    versions: [{ version: 1, fingerprint: 'a'.repeat(32), facts: { quotable: quotable(850000), counts: { available_units: 21, unit_count: 40 } }, note: 'قائمة أسعار أكتوبر', approved_at: day(-8), approved_by: ME }],
    changes: [{ key: 'price', before: { min: 850000, max: 1200000 }, after: { min: 900000, max: 1200000 } }], content: [] },
  [P2]: { id: P2, fingerprint: 'c'.repeat(32), live: { quotable: { project_name: 'مشروع النخيل', price: { min: 640000, max: 980000 }, unit_types: ['شقة'] }, counts: { available_units: 33, unit_count: 60 } }, versions: [], changes: null, content: [] },
  [P3]: { id: P3, fingerprint: 'd'.repeat(32), live: { quotable: { project_name: 'برج الريم', price: { min: 1450000, max: 2600000 } }, counts: { available_units: 7, unit_count: 50 } },
    versions: [{ version: 2, fingerprint: 'd'.repeat(32), facts: { quotable: { project_name: 'برج الريم', price: { min: 1450000, max: 2600000 } }, counts: { available_units: 9, unit_count: 50 } }, note: null, approved_at: day(-3), approved_by: OTHER }], changes: [], content: [] },
};
// The story is already handed to the platform: stale and booked.
const booked = { posts: [{ execution_id: uuid(55), publication_id: uuid(50), platform: 'instagram', scheduled_at: day(3, 19), status: 'submitted' }], ads: [] };
const freshness: Record<string, Freshness> = {
  [uuid(20)]: { state: 'stale', since: 'approved', fingerprint: 'b'.repeat(32), changes: files[P1]!.changes!, booked: { posts: [], ads: [] } },
  [uuid(21)]: { state: 'stale', since: 'approved', fingerprint: 'b'.repeat(32), changes: files[P1]!.changes!, booked },
  [uuid(23)]: { state: 'current', approved_version: 2, fingerprint: 'd'.repeat(32) },
  [uuid(26)]: { state: 'unchecked', fingerprint: 'd'.repeat(32) },
};
const people: Person[] = [{ id: ME, name_ar: 'مسؤولة التسويق', name_en: 'Marketing lead', email: 'lead@example.com' }];
let notes: Note[] = [{ id: uuid(70), day: day(5).slice(0, 10), project_id: P1, body: 'فعالية في الموقع', created_by: ME, created_at: now }];
let archived: Note | null = null;
const rule: Rule = {
  id: uuid(80), name: 'المحادثة مكلفة', version: 2, enabled: true, updated_at: day(-1), tellable: 1,
  definition: { level: 'campaign', window_days: 7, conditions: [{ metric: 'cost_per_conversation', op: '>', value: 40 }], min_spend: 200, cooldown_hours: 24, max_notices_per_day: 5, cadence_minutes: 60, include_paused: false, recipients: [ME] },
  last_run: { id: uuid(81), rule_id: uuid(80), rule_version: 2, at: day(0, 8), status: 'completed', reason: null, window_from: day(-6).slice(0, 10), window_to: day(0).slice(0, 10), data_as_of: day(0, 7), coverage: { state: 'covered' }, checked: 4, matched: 1, excluded: 2, held: 0, notices: 1, told: 1, automatic: true },
};
const ruleFile: RuleFile = {
  people, automatic: false,
  rule: { ...rule, created_at: day(-9), archived_at: null },
  versions: [{ rule_id: rule.id, version: 2, name: rule.name, enabled: true, definition: rule.definition, saved_by: ME, saved_at: day(-1) }, { rule_id: rule.id, version: 1, name: rule.name, enabled: false, definition: rule.definition, saved_by: ME, saved_at: day(-9) }],
  runs: [rule.last_run!],
  results: [
    { run_id: uuid(81), meta_id: '700001', level: 'campaign', name: 'حملة الواحة · فيد', outcome: 'matched', reason: null, metrics: { spend: 2400, cost_per_conversation: 62.5, cost_per_lead: 300 }, conditions: rule.definition.conditions, notified: true, at: day(0, 8) },
    { run_id: uuid(81), meta_id: '700002', level: 'campaign', name: 'حملة النخيل', outcome: 'excluded', reason: 'paused_by_person', metrics: { spend: 900, cost_per_conversation: 45, paused_by_person: { by: ME } }, conditions: [], notified: false, at: day(0, 8) },
    { run_id: uuid(81), meta_id: '700005', level: 'campaign', name: 'حملة بلا محادثات', outcome: 'held', reason: 'cooldown', metrics: { spend: 300, cost_per_conversation: null, no_conversations: true }, conditions: rule.definition.conditions, notified: false, at: day(0, 8) },
    { run_id: uuid(81), meta_id: '700003', level: 'campaign', name: 'حملة الوعي', outcome: 'excluded', reason: 'not_enough_data', metrics: { spend: 120, cost_per_conversation: null }, conditions: [], notified: false, at: day(0, 8) },
    { run_id: uuid(81), meta_id: '700004', level: 'campaign', name: 'حملة الريم', outcome: 'no_match', reason: null, metrics: { spend: 1800, cost_per_conversation: 22 }, conditions: rule.definition.conditions, notified: false, at: day(0, 8) },
  ],
};
const secondRule: Rule = {
  id: uuid(86), name: 'الإنفاق بلا محادثات', version: 2, enabled: false, updated_at: day(-2), tellable: 1,
  definition: { level: 'campaign', window_days: 14, conditions: [{ metric: 'spend', op: '>', value: 500 }], min_spend: 100, cooldown_hours: 24, max_notices_per_day: 3, cadence_minutes: 60, include_paused: false, recipients: [ME] },
  last_run: null,
};
const secondRuleFile: RuleFile = {
  people, automatic: false,
  rule: { ...secondRule, created_at: day(-12), archived_at: null },
  versions: [{ rule_id: secondRule.id, version: 2, name: secondRule.name, enabled: false, definition: secondRule.definition, saved_by: ME, saved_at: day(-2) }],
  runs: [], results: [],
};
const ruleFiles: Record<string, RuleFile> = { [rule.id]: ruleFile, [secondRule.id]: secondRuleFile };
const allRules: Rule[] = [rule, secondRule];
let conflictNextSave = false;
let nextContentNumber = Math.max(0, ...data.content.map((c) => Number(c.ref.match(/^C-(\d+)$/)?.[1] ?? 0))) + 1;
const summary = (id: string, name: string, approved: ProjectFile['versions'][number] | undefined, stale: number): ProjectSummary => ({
  id, name, live: files[id]!.live, fingerprint: files[id]!.fingerprint, approved: approved ? { version: approved.version, fingerprint: approved.fingerprint, approved_at: approved.approved_at, approved_by: approved.approved_by } : null,
  content: { total: 3, stale, approved: 2 - Math.min(stale, 2) + (id === P3 ? 0 : 0), in_progress: 1, drafts: 0 }, campaigns: data.campaigns.filter((c) => c.project_id === id).length,
});
const readiness: Readiness = {
  brand: { name: true, logo: false }, projects: { total: 3, approved: 1, outdated: 1, never: 1 },
  accounts: [{ platform: 'instagram', handle: 'company', connected: true, can_publish: true }, { platform: 'tiktok', handle: null, connected: false, can_publish: false }],
  meta: { imported_at: day(0, 7), from: day(-90).slice(0, 10), enabled: true, currency: 'SAR', timezone: 'Asia/Riyadh', objects: 14 },
  ad_settings: { saved_audience: true, destination: 'whatsapp', currency: 'SAR' }, writer: { enabled: false }, rules: { total: 1, enabled: 1, unheard: 0 }, automatic_rule_checks: false,
};

let listeners: (() => void)[] = [];
const changed = () => listeners.forEach((f) => f());
type HeldReadKind = 'project' | 'rule' | 'report';
type HeldRead = { id: number; kind: HeldReadKind; label: string; settle: (resolution: 'resolve' | 'reject') => void };
const heldReadKinds: Record<HeldReadKind, boolean> = { project: false, rule: false, report: false };
let heldReads: HeldRead[] = [];
let heldReadNumber = 0;
const mutationReceipts: string[] = [];
const receipt = (body: string) => { mutationReceipts.unshift(body); if (mutationReceipts.length > 8) mutationReceipts.pop(); };
function holdRead<Value>(kind: HeldReadKind, label: string, response: Value): Value | Promise<Value> {
  if (!heldReadKinds[kind]) return response;
  return new Promise<Value>((resolve, reject) => {
    const id = ++heldReadNumber;
    const entry: HeldRead = { id, kind, label, settle: (resolution) => {
      heldReads = heldReads.filter((read) => read.id !== id); changed();
      if (resolution === 'resolve') resolve(response);
      else reject(new Error(`preview_only: synthetic read failure ${id}`));
    } };
    heldReads = [...heldReads, entry]; changed();
  });
}
const settleRead = (id: number, resolution: 'resolve' | 'reject') => heldReads.find((read) => read.id === id)?.settle(resolution);
function releaseHeldReads() {
  for (const kind of Object.keys(heldReadKinds) as HeldReadKind[]) heldReadKinds[kind] = false;
  for (const read of [...heldReads]) read.settle('resolve');
}
const api: WorkspaceApi = {
  view: (async (action: string, p: Record<string, unknown> = {}) => {
    if (action === 'freshness') return freshness;
    if (action === 'attention') return { stale: data.content.filter((c) => freshness[c.id]?.state === 'stale').map((c) => { const f = freshness[c.id]!; return { id: c.id, title: c.title, project_id: c.project_id, changes: files[P1]!.changes, booked: 'booked' in f ? f.booked : undefined }; }),
      facts_changed: [{ id: P1, name: 'مشروع الواحة', version: 1 }], meta_changes: [{ id: uuid(85), meta_id: '700003', action: 'pause', status: 'uncertain', created_at: day(0, 6), name: 'حملة الوعي' }],
      notices: [{ rule_id: rule.id, rule: rule.name, meta_id: '700001', name: 'حملة الواحة · فيد', at: day(0, 8), metrics: {} }] } satisfies Attention;
    if (action === 'readiness') return readiness;
    if (action === 'projects') return { projects: [summary(P1, 'مشروع الواحة', files[P1]!.versions[0], 2), summary(P2, 'مشروع النخيل', undefined, 0), summary(P3, 'برج الريم', files[P3]!.versions[0], 0)] };
    if (action === 'project') {
      const id = String(p.project_id); const f = files[id]!;
      const response = structuredClone({ ...f, content: data.content.filter((c) => c.project_id === f.id).map((c) => ({ id: c.id, freshness: freshness[c.id] ?? { state: 'not_approved' } })) });
      return holdRead('project', `${data.projects.find((project) => project.id === id)?.project_name ?? id} · ${id}`, response);
    }
    if (action === 'notes') return notes;
    if (action === 'rules') return holdRead('rule', 'Rules list / new-rule recipients', structuredClone({ rules: allRules, people, automatic: false }));
    if (action === 'recheckers') return people;
    if (action === 'rule') {
      const id = String(p.id); const f = ruleFiles[id];
      if (!f) throw new Error('rule_not_found: synthetic rule');
      return holdRead('rule', `${f.rule.name} · ${id}`, structuredClone(f));
    }
    throw new Error(`unknown_action: ${action}`);
  }) as WorkspaceApi['view'],
  act: (async (action: string, p: Record<string, unknown> = {}) => {
    if (action === 'approve_facts') { const f = files[String(p.project_id)]!; f.versions.unshift({ version: (f.versions[0]?.version ?? 0) + 1, fingerprint: f.fingerprint, facts: f.live, note: String(p.note || '') || null, approved_at: new Date().toISOString(), approved_by: ME }); f.changes = []; receipt(`approve_facts · ${data.projects.find((project) => project.id === f.id)?.project_name ?? f.id} · ${f.id}`); changed(); return { version: f.versions[0]!.version, unchanged: false }; }
    if (action === 'confirm_content') {
      // As the database: a reason and the facts seen are required.
      if (String(p.note ?? '').trim().length < 3) throw new Error('reason_required: Say why it still holds');
      if (!p.fingerprint) throw new Error('source_changed: The project facts changed while you were reviewing them');
      const f: Freshness = { state: 'confirmed', confirmed_at: new Date().toISOString(), confirmed_by: ME, note: String(p.note), fingerprint: String(p.fingerprint) };
      freshness[String(p.content_id)] = f; changed(); return f;
    }
    if (action === 'plan_date') {
      const c = data.content.find((x) => x.id === p.content_id)!; c.target_publish_at = (p.target_publish_at as string | null) ?? null;
      const open = data.tasks.filter((t) => t.status === 'open' && t.subject_table === 'mos_content' && t.subject_id === c.id);
      const moved = c.target_publish_at ? open : [];
      const movedIds = new Set(moved.map((t) => t.id));
      data.tasks = data.tasks.map((t) => movedIds.has(t.id) ? { ...t, due_at: c.target_publish_at } : t);
      changed();
      return { id: c.id, target_publish_at: c.target_publish_at, moved_steps: moved.length, past_steps: c.target_publish_at && Date.parse(c.target_publish_at) < Date.now() ? moved.length : 0, kept_steps: 0 };
    }
    if (action === 'note_add') { notes = [...notes, { id: uuid(700 + notes.length), day: String(p.day), project_id: (p.project_id as string | null) ?? null, body: String(p.body), created_by: ME, created_at: now }]; return { id: 'n' }; }
    if (action === 'note_archive') { archived = notes.find((x) => x.id === p.id) ?? null; notes = notes.filter((x) => x.id !== p.id); return { id: p.id }; }
    if (action === 'note_restore') { if (archived) notes = [...notes, archived]; archived = null; return { id: p.id }; }
    if (action === 'rule_check') throw new Error('preview_only: rule_check_unavailable');
    if (action === 'rule_save') {
      if (p.id === null || p.id === undefined) {
        const id = uuid(900 + allRules.length); const at = new Date().toISOString(); const definition = p.definition as RuleDefinition;
        const created: Rule = { id, name: String(p.name), version: 1, enabled: false, definition, updated_at: at, last_run: null, tellable: 1 };
        ruleFiles[id] = { people, automatic: false, rule: { ...created, created_at: at, archived_at: null }, versions: [{ rule_id: id, version: 1, name: created.name, enabled: false, definition, saved_by: ME, saved_at: at }], runs: [], results: [] };
        allRules.push(created); receipt(`rule_save · ${created.name} · ${id}`); changed(); return { id, version: 1 };
      }
      const f = ruleFiles[String(p.id)]; const target = allRules.find((item) => item.id === p.id);
      if (!f || !target) throw new Error('rule_not_found: synthetic rule');
      if (conflictNextSave && target.id === rule.id) {
        conflictNextSave = false;
        Object.assign(target, { name: 'المحادثة مكلفة · حفظها زميل', version: target.version + 1, updated_at: new Date().toISOString() });
        f.rule = { ...f.rule, name: target.name, version: target.version, updated_at: target.updated_at };
        changed();
        throw new Error('version_mismatch: synthetic colleague save');
      }
      if (Number(p.expected_version) !== target.version) throw new Error('version_mismatch: synthetic rule version');
      Object.assign(target, { name: String(p.name), definition: p.definition, version: target.version + 1, updated_at: new Date().toISOString() });
      f.rule = { ...f.rule, name: target.name, definition: target.definition, version: target.version, updated_at: target.updated_at };
      receipt(`rule_save · ${target.name} · ${target.id}`); changed();
      return { id: target.id, version: target.version };
    }
    if (['rule_enable', 'rule_disable'].includes(action)) {
      const f = ruleFiles[String(p.id)]; const target = allRules.find((item) => item.id === p.id);
      if (!f || !target) throw new Error('rule_not_found: synthetic rule');
      if (Number(p.expected_version) !== target.version) throw new Error('version_mismatch: synthetic rule version');
      Object.assign(target, { enabled: action === 'rule_enable', version: target.version + 1 });
      f.rule = { ...f.rule, enabled: target.enabled, version: target.version };
      receipt(`${action} · ${target.name} · ${target.id}`); changed(); return { id: target.id, version: target.version };
    }
    if (action === 'rule_archive') { const target = allRules.find((item) => item.id === p.id); receipt(`rule_archive · ${target?.name ?? String(p.id)} · ${String(p.id)}`); changed(); return { id: p.id, version: (target?.version ?? 0) + 1 }; }
    throw new Error(`unknown_action: ${action}`);
  }) as WorkspaceApi['act'],
};
const shell: StudioShellApi = {
  instagram: async () => ({ ready: false, connected: true, activated: false, handle: 'company' }),
  marketing: async () => ({ ...data, content: data.content.map((c) => ({ ...c })) }),
  action: (async (action: string, p: Record<string, unknown>) => {
    if (action === 'campaign_create') {
      const existing = data.campaigns.find((item) => item.id === p.id); if (existing) return { id: existing.id };
      const id = String(p.id); data.campaigns.push({ id, ref: `CMP-${data.campaigns.length + 1}`, name: String(p.name), project_id: String(p.project_id), objective: String((p.settings as Record<string, unknown>).objective), status: 'planned', starts_on: String(p.starts_on) || null, ends_on: String(p.ends_on) || null, audience: null, requirements: { execution_settings: p.settings as WorkspaceData['presets'][number]['settings'] }, created_at: new Date().toISOString() }); changed(); return { id };
    }
    if (action === 'preset_save') {
      const existing = data.presets.find((item) => item.id === p.id);
      if (existing) Object.assign(existing, { name_ar: String(p.name_ar), name_en: String(p.name_en), settings: p.settings });
      else data.presets.push({ id: uuid(6000 + data.presets.length), key: `test-${data.presets.length}`, name_ar: String(p.name_ar), name_en: String(p.name_en), settings: p.settings as WorkspaceData['presets'][number]['settings'] });
      changed(); return { id: existing?.id ?? data.presets[data.presets.length - 1]!.id };
    }
    if (action === 'content_create') {
      const type = data.types.find((t) => t.id === p.content_type_id);
      if (!type) throw new Error('preview_only: The selected content type is not in this fixture');
      const requestedId = typeof p.id === 'string' && p.id ? p.id : null;
      const existing = data.content.find((c) => c.id === requestedId);
      if (existing) return { id: existing.id };
      const number = nextContentNumber++;
      const id = requestedId ?? uuid(1000 + number);
      const at = new Date().toISOString();
      const assignees = (p.assignees ?? {}) as Record<string, unknown>;
      const first = workflowSteps[0]!;
      const item = content(number, String(p.title ?? ''), String(p.project_id ?? '') || null, {
        id, content_type_id: type.id, campaign_id: String(p.campaign_id ?? '') || null,
        purpose: p.purpose as WorkspaceData['content'][number]['purpose'],
        due_at: p.due_at ? String(p.due_at) : null, target_publish_at: p.target_publish_at ? String(p.target_publish_at) : null,
        organic_platforms: Array.isArray(p.channels) ? p.channels.filter((x): x is string => typeof x === 'string') : [],
        data: { brief: String(p.brief ?? ''), message: String(p.message ?? ''), app_steps: workflowSteps }, created_at: at, updated_at: at,
      });
      const assigned = assignees[first.key];
      data.content.unshift(item);
      data.tasks.push({ id: uuid(100 + data.tasks.length), subject_table: 'mos_content', subject_id: id, step_key: first.key, workflow_version_id: item.workflow_version_id,
        role_key: first.role_key, assignee_user_id: typeof assigned === 'string' && assigned ? assigned : ME, due_at: item.due_at, blocked: false, blocked_reason: null, status: 'open', round: 1, note: null, opened_at: at });
      changed();
      return { id };
    }
    if (action === 'content_revise') {
      const c = data.content.find((x) => x.id === p.id);
      if (!c) throw new Error('preview_only: This content is not in the fixture');
      const note = String(p.note ?? '').trim();
      if (!note) throw new Error('preview_only: A revision reason is required');
      const at = new Date().toISOString();
      const writing = workflowSteps.find((step) => step.key === 'writing')!;
      const round = Math.max(1, ...data.tasks.filter((t) => t.subject_table === 'mos_content' && t.subject_id === c.id).map((t) => t.round)) + 1;
      const cancelled = new Set<string>();
      data.execution = data.execution.map((e) => {
        if (e.content_id !== c.id || ['submitted', 'succeeded', 'cancelled'].includes(e.status)) return e;
        cancelled.add(e.id);
        return { ...e, status: 'cancelled', reason: 'creative_revision' };
      });
      const publications = new Set(data.execution.filter((e) => cancelled.has(e.id)).map((e) => e.publication_id).filter((id): id is string => Boolean(id)));
      data.publications = data.publications.map((x) => publications.has(x.id) ? { ...x, status: 'cancelled', hold_reason: 'creative_revision', hold_detail: note } : x);
      data.tasks.push({ id: uuid(100 + data.tasks.length), subject_table: 'mos_content', subject_id: c.id, step_key: writing.key, workflow_version_id: c.workflow_version_id,
        role_key: writing.role_key, assignee_user_id: ME, due_at: c.due_at, blocked: false, blocked_reason: null, status: 'open', round, note, opened_at: at });
      // The old approval and its evidence stay; the open task makes this a new round in work.
      c.updated_at = at;
      changed();
      return { id: c.id, revision: round };
    }
    // Cancelling the booked story takes it off the platform's schedule.
    if (action === 'instagram_cancel' && p.id === uuid(55)) {
      data.execution = data.execution.map((e) => (e.id === uuid(55) ? { ...e, status: 'cancelled' } : e));
      data.publications = data.publications.map((x) => (x.id === uuid(50) ? { ...x, status: 'cancelled' } : x));
      const f = freshness[uuid(21)]; if (f && f.state === 'stale') freshness[uuid(21)] = { ...f, booked: { posts: [], ads: [] } };
      changed();
      return { id: p.id, status: 'cancelled' };
    }
    console.error('[marketing] unsupported preview action', action);
    throw new Error('preview_only: This action is not available in the local preview; no changes were made');
  }) as StudioShellApi['action'],
  currency: async () => 'SAR',
};
const line = (campaign_id: string, name: string, spend: number | null, status: 'known' | 'partial' | 'unknown', arrivals: number, visits: number, signed: number) => ({
  campaign_id, name, status: 'ACTIVE', meta_campaign_ids: ['700001'], spend, spend_status: status, spend_reason: null, arrivals, visits, signed, cancelled_after_signing: signed > 1 ? 1 : 0, signed_time_unknown: 0, sold: 0, cost_per_signed: null, cost_reason: null,
});
const metaConnection = async (): Promise<MetaConnectionStatus> => ({ configured: true, connected: true, advertisingEnabled: false, management: true, spending: false, workflow: true,
  adAccount: { id: '1', name: 'Company' }, instagram: { id: '1', handle: 'company', connected: true }, pageId: '1' });
const costReport: CostReportApi = {
  report: async (from, to, model, campaign = null, metaCampaign = null) => {
    const first = model === 'first';
    const response = {
      from, to, model, currency: 'SAR', stamped_now: 0,
      coverage: { state: 'covered', covered_from: day(-120).slice(0, 10), covered_to: day(0).slice(0, 10), last_success_at: day(0, 7), enabled: true },
      campaigns: [
        { ...line(uuid(30), 'حملة إطلاق الواحة', first ? 12000 : 18400, 'known', first ? 40 : 64, first ? 14 : 21, first ? 4 : 6), cost_per_signed: first ? 3000 : 3066.67 },
        { ...line(uuid(31), 'حملة إطلاق النخيل', first ? 6000 : 9000, 'known', first ? 20 : 32, first ? 8 : 12, first ? 2 : 3), cost_per_signed: 3000, meta_campaign_ids: ['700002'] },
      ],
      unlinked_meta: [{ meta_campaign_id: '700009', name: 'حملة قديمة', spend: null, spend_known_part: 0, spend_status: 'unknown', signed: first ? 0 : 1 }],
      unattributed: { signed: first ? 1 : 2, signed_total: first ? 8 : 10 },
      reservations: campaign ? [{
        record_id: uuid(200), number: campaign === uuid(30) ? 'R-100' : 'R-200', project: campaign === uuid(30) ? 'مشروع الواحة' : 'مشروع النخيل', unit: 'A-1', status: 'signed',
        signed_at: day(-3), sold_at: null, touch: { campaign_id: campaign, campaign_name: campaign === uuid(30) ? 'حملة إطلاق الواحة' : 'حملة إطلاق النخيل' }, stamped: null, corrections: [],
      }] : metaCampaign === '700009' && !first ? [{
        record_id: uuid(201), number: 'SYN-900', project: null, unit: null, status: 'signed',
        signed_at: day(-3), sold_at: null, touch: { meta_campaign_id: '700009' }, stamped: null, corrections: [],
      }] : metaCampaign ? [] : null,
      can_correct: false,
    } satisfies CostReport;
    const ar = useAppStore.getState().language === 'ar';
    const modelLabel = ar ? (first ? 'اللمسة الأولى' : 'اللمسة الأخيرة') : (first ? 'First touch' : 'Last touch');
    const subject = campaign ? ` · ${data.campaigns.find((item) => item.id === campaign)?.name ?? campaign}` : metaCampaign ? ` · ${metaCampaign}` : '';
    return holdRead('report', `${modelLabel} · ${from} → ${to}${subject}`, structuredClone(response));
  },
  correct: async () => undefined,
};

const previewCampaignApis: CampaignApis = {
  meta: {
    campaign: async (_campaignId, from, to) => ({
      enabled: false, timezone: 'Asia/Riyadh', currency: 'SAR', today: day(0).slice(0, 10), from: from ?? day(-30).slice(0, 10), to: to ?? day(0).slice(0, 10),
      updated_at: null, running: false, next_allowed_at: null, last_run: null, meta_campaign_ids: [], objects: [], days: [], placements: [],
    }),
    refresh: async () => ({ outcome: 'disabled' }),
  },
  ads: async () => { throw new Error('preview_only: no linked Meta campaign'); },
  attribution: {
    links: async () => ({ links: [], can_manage: false }),
    recent: async () => [],
    save: async () => { throw new Error('preview_only: attribution changes are not available'); },
  },
};

const previewSocialResults: SocialResultsApi = {
  load: async () => ({ posts: [{ publication_id: uuid(51), content_id: uuid(23), title: 'فيديو الموقع', platform: 'instagram', placement: 'instagram_feed', published_at: day(-2, 18), external_url: 'https://www.instagram.com/p/synthetic', views: 12400, engagement: 830, likes: 610, comments: 44, saves: 21, reach: 10200, shares: 35, clicks: null, source: 'meta', measured_at: day(0, 8), read_state: 'ok', read_error: null, read_at: day(0, 8), meta_in_house: true }] }),
  refresh: async () => ({ checked: 1, updated: 0 }),
  capability: async () => ({ enabled: true }),
  refreshMeta: async () => ({ outcome: 'ok', checked: 1, updated: 1, noData: 0, errors: 0, stopped: false }),
};

function PreviewCampaigns() {
  const s = useStudio();
  const campaigns = s.data.campaigns.filter((c) => !s.project || c.project_id === s.project);
  return <div className="mw-page">
    <div className="mw-section-head"><div><h1>{s.text('الحملات', 'Campaigns')}</h1><p className="app-muted">{s.text('بيانات تجريبية محلية فقط؛ لا اتصال بميتا ولا إنشاء أو إنفاق.', 'Local synthetic data only; no Meta connection, creation or spending.')}</p></div></div>
    <div className="mw-project-grid">{campaigns.map((c) => <Link key={c.id} className="mw-project-card" to={s.href(`/m/campaigns/${c.id}`)}>
      <span className="app-ref">{c.ref}</span><strong className="mw-project-name">{c.name}</strong>
      <span className="app-muted">{c.project_id ? s.projectName(c.project_id) : s.text('بلا مشروع', 'No project')}</span>
      <CampaignCardLive campaignId={c.id} ar={s.ar} apis={previewCampaignApis} />
    </Link>)}</div>
  </div>;
}

function PreviewCampaignDetail() {
  const s = useStudio();
  const { campaignId } = useParams();
  const campaign = s.data.campaigns.find((c) => c.id === campaignId);
  if (!campaign) return <PreviewOnly ar="الحملة غير متاحة" en="Campaign unavailable" />;
  const items = s.data.content.filter((c) => c.campaign_id === campaign.id);
  return <div className="mw-page">
    <Link className="app-back" to={s.href('/m/campaigns')}>{s.text('→ الحملات', '← Campaigns')}</Link>
    <h1>{campaign.name}</h1>
    <CampaignLive campaignId={campaign.id} projectId={campaign.project_id} ar={s.ar} apis={previewCampaignApis}
      content={items.length ? <ContentTable items={items} /> : <p className="app-muted">{s.text('لا محتوى مرتبطًا بهذه الحملة في البيانات التجريبية.', 'No content is linked to this campaign in the synthetic data.')}</p>}
      contentCount={items.length}
      setup={<p className="app-notice">{s.text('هذه حملة تجريبية داخل التطبيق فقط. لا يطلب العرض إنشاءها في ميتا.', 'This synthetic campaign exists only in the app. The preview does not ask Meta to create it.')}</p>} />
  </div>;
}

function PreviewOnly({ ar, en }: { ar: string; en: string }) {
  const s = useStudio();
  const navigate = useNavigate();
  return <div className="mw-page"><h1>{s.text(ar, en)}</h1>
    <p className="app-notice">{s.text('وجهة وصفية للمعاينة فقط. لا توجد بيانات أو إجراءات إنتاجية هنا.', 'A descriptive preview-only destination. No production data or actions are available here.')}</p>
    <div><button type="button" className="app-btn" onClick={() => navigate(-1)}>{s.text('رجوع', 'Back')}</button></div>
  </div>;
}

function PreviewPageAccess({ pageId, children }: { pageId: string; children: ReactNode }) {
  const s = useStudio();
  const me = useAccessStore((state) => state.me);
  const status = useAccessStore((state) => state.status);
  if (status !== 'ready') return <div className="mw-page"><p role="status">{s.text('جارٍ تحميل الصلاحيات…', 'Loading permissions…')}</p></div>;
  if (!workspacePageGrant(me, pageId)) return <div className="mw-page">
    <h1>{s.text('لا يمكن فتح هذه الصفحة', 'You cannot open this page')}</h1>
    <p className="app-notice danger" role="alert">{s.text('دورك الحالي لا يسمح بعرضها. اختر قسمًا متاحًا من القائمة أو اطلب الصلاحية من مدير مساحة التسويق.', 'Your current role does not allow you to see it. Choose an available section from the menu or ask a marketing workspace manager for access.')}</p>
  </div>;
  return <>{children}</>;
}

function Preview() {
  const language = useAppStore((s) => s.language);
  const [role, setRole] = useState('owner');
  const [asyncOpen, setAsyncOpen] = useState(false);
  const [, setTick] = useState(0);
  const tr = (ar: string, en: string) => language === 'ar' ? ar : en;
  const go = (path: string) => { window.location.hash = `#${path}`; };
  const number = (value: number) => new Intl.NumberFormat(language === 'ar' ? 'ar-SA' : 'en-SA').format(value);
  useEffect(() => { listeners = [() => setTick((t) => t + 1)]; }, []);
  useEffect(() => { useAccessStore.setState({ me: ROLES[role]!, status: 'ready' }); }, [role]);
  useEffect(() => { document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; document.documentElement.lang = language; }, [language]);
  return (
    <>
      <div data-testid="preview-bar" style={{ display: 'flex', gap: 8, padding: 8, background: '#f3f3f3', flexWrap: 'wrap' }}>
        <button onClick={() => useAppStore.setState({ language: 'ar' })}>العربية</button>
        <button onClick={() => useAppStore.setState({ language: 'en' })}>English</button>
        <select aria-label="Role" value={role} onChange={(e) => {
          const next = e.target.value; const access = ROLES[next]!;
          useAccessStore.setState({ me: access, status: 'ready' }); setRole(next);
          const first = visibleTabs(access).find((t) => t.key === 'home') ?? landingTab(access);
          window.location.hash = `#${first ? tabDestination(first, access) : '/m'}`;
        }}>{Object.keys(ROLES).map((r) => <option key={r}>{r}</option>)}</select>
        <button type="button" onClick={() => { window.location.hash = '#/m'; }}>افتح /m بهذا الدور · Open /m with this role</button>
        <button onClick={() => { conflictNextSave = true; }}>Make the next existing-rule save conflict</button>
        <button type="button" aria-pressed={asyncOpen} onClick={() => { if (asyncOpen) releaseHeldReads(); setAsyncOpen(!asyncOpen); }}>{tr('اختبار ترتيب القراءات', 'Read-order checks')}</button>
      </div>
      {asyncOpen && <div data-testid="async-identity-controls" style={{ display: 'grid', gap: 8, padding: 12, background: '#fff7df', borderBottom: '1px solid #ddd' }}>
        <strong>{tr('بيانات تجريبية فقط: علّق القراءة ثم انتقل قبل حلّها.', 'Synthetic data only: hold a read, navigate, then settle it.')}</strong>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          {(['project', 'rule', 'report'] as const).map((kind) => <label key={kind}><input type="checkbox" checked={heldReadKinds[kind]} onChange={(e) => { heldReadKinds[kind] = e.target.checked; changed(); }} /> {kind === 'project' ? tr('علّق قراءات المشاريع', 'Hold project reads') : kind === 'rule' ? tr('علّق قراءات القواعد', 'Hold rule reads') : tr('علّق قراءات التقارير', 'Hold report reads')}</label>)}
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="app-btn" onClick={() => go(`/m/projects/${P1}`)}>{tr('المشروع أ: الواحة', 'Project A: Oasis')}</button>
          <button type="button" className="app-btn" onClick={() => go(`/m/projects/${P2}`)}>{tr('المشروع ب: النخيل', 'Project B: Palm')}</button>
          <button type="button" className="app-btn" onClick={() => go(`/m/rules/${rule.id}`)}>{tr('القاعدة أ', 'Rule A')}</button>
          <button type="button" className="app-btn" onClick={() => go(`/m/rules/${secondRule.id}`)}>{tr('القاعدة ب', 'Rule B')}</button>
          <button type="button" className="app-btn" onClick={() => go('/m/rules/new')}>{tr('قاعدة جديدة', 'New rule')}</button>
          <button type="button" className="app-btn" onClick={() => go('/m/results')}>{tr('النتائج وتكلفة الحجز', 'Results and reservation cost')}</button>
        </div>
        {heldReads.length === 0 ? <p>{tr('لا قراءات معلّقة.', 'No held reads.')}</p> : <ul style={{ display: 'grid', gap: 6, margin: 0 }}>
          {heldReads.map((read) => <li key={read.id} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <span>{number(read.id)} · {read.label}</span>
            <button type="button" className="app-btn" onClick={() => settleRead(read.id, 'resolve')}>{tr('حلّ بنجاح', 'Resolve')}</button>
            <button type="button" className="app-btn danger" onClick={() => settleRead(read.id, 'reject')}>{tr('ارفض بخطأ تجريبي', 'Reject')}</button>
          </li>)}
        </ul>}
        <div>
          <strong>{tr('سجل التعديلات التجريبية داخل الذاكرة', 'In-memory synthetic mutation receipts')}</strong>
          {mutationReceipts.length === 0 ? <p>{tr('لا تعديلات بعد.', 'No mutations yet.')}</p> : <ul>{mutationReceipts.map((item, index) => <li key={`${index}-${item}`}><code dir="ltr">{item}</code></li>)}</ul>}
        </div>
      </div>}
      <div style={{ padding: 16 }}>
        <UndoProvider><HashRouter>
          <Routes>
            <Route element={<MarketingShell key={role} shell={shell} api={api} costReport={costReport} metaConnection={metaConnection} />}>
              <Route path="/m" element={<HomePage />} />
              <Route path="/m/readiness" element={<ReadinessPage />} />
              <Route path="/m/projects" element={<ProjectsPage />} />
              <Route path="/m/projects/:projectId" element={<ProjectPage />} />
              <Route path="/m/plans" element={<PreviewPageAccess pageId="marketing_plans"><PlansPage /></PreviewPageAccess>} />
              <Route path="/m/plans/:planId" element={<PreviewPageAccess pageId="marketing_plans"><PlanPage /></PreviewPageAccess>} />
              <Route path="/m/engagement" element={<PreviewPageAccess pageId="marketing_engagement"><EngagementPreview><EngagementPage /></EngagementPreview></PreviewPageAccess>} />
              <Route path="/m/engagement/analysis" element={<PreviewPageAccess pageId="marketing_engagement_analysis"><EngagementPreview><EngagementAnalysisPage /></EngagementPreview></PreviewPageAccess>} />
              <Route path="/m/engagement/:threadId" element={<PreviewPageAccess pageId="marketing_engagement"><EngagementPreview><EngagementThreadPage /></EngagementPreview></PreviewPageAccess>} />
              <Route path="/m/market" element={<PreviewPageAccess pageId="marketing_market_competitors"><CompetitorsPage /></PreviewPageAccess>} />
              <Route path="/m/calendar" element={<CalendarPage />} />
              {RESULTS_PREVIEW_PAGES.map(([path, pageId, el]) => <Route key={path} path={path} element={<PreviewPageAccess pageId={pageId}>{el}</PreviewPageAccess>} />)}
              <Route path="/m/rules" element={<PreviewPageAccess pageId="marketing_rules"><RulesPage /></PreviewPageAccess>} />
              <Route path="/m/rules/:ruleId" element={<PreviewPageAccess pageId="marketing_rules"><RulePage /></PreviewPageAccess>} />
              <Route path="/m/campaigns" element={<PreviewCampaigns />} />
              <Route path="/m/campaigns/:campaignId" element={<PreviewCampaignDetail />} />
              <Route path="/m/content" element={<ContentTasks />} />
              <Route path="/m/my-work" element={<ContentTasks />} />
              <Route path="/m/content/:contentId" element={<ContentDetail />} />
              <Route path="/m/studio/*" element={<PreviewOnly ar="الكاتب والمصمم والهوية" en="Writer, designer and brand" />} />
              <Route path="/m/library" element={<PreviewOnly ar="مكتبة الملفات" en="File library" />} />
              <Route path="/m/publishing" element={<PreviewOnly ar="النشر" en="Publishing" />} />
              <Route path="/m/social/results" element={<PreviewPageAccess pageId="marketing_post_results"><SocialResults api={previewSocialResults} /></PreviewPageAccess>} />
              <Route path="/m/social" element={<PreviewOnly ar="حسابات النشر" en="Publishing accounts" />} />
              <Route path="/m/settings" element={<PreviewOnly ar="إعدادات التسويق" en="Marketing settings" />} />
            </Route>
            <Route path="*" element={<Navigate to="/m" replace />} />
          </Routes>
        </HashRouter></UndoProvider>
      </div>
    </>
  );
}

useAppStore.setState({ language: 'ar', currentUserId: ME });
// ?clients=two adds an agency client, for the screens that change with more than one (New plan's projects).
installMarketFixture({ clients: new URLSearchParams(location.search).get('clients') === 'two' ? true : 'single' });
useAccessStore.setState({ me: ROLES.owner!, status: 'ready' });
if (!document.documentElement.hasAttribute('data-marketing-controls')) createRoot(document.getElementById('root')!).render(<Preview />);

/** The isolated controls page uses these same typed synthetic workspace views, never a live API. */
export const marketingWorkspaceFixture = { shell, api, costReport, metaConnection, roles: ROLES, campaignApis: previewCampaignApis,
  snapshot: () => structuredClone({ data, notes, archived, allRules, ruleFiles }),
  restore: (saved: ReturnType<typeof workspaceFixtureSnapshot>) => {
    Object.assign(data, saved.data); notes = saved.notes; archived = saved.archived;
    allRules.splice(0, allRules.length, ...saved.allRules); Object.assign(ruleFiles, saved.ruleFiles);
  },
};
function workspaceFixtureSnapshot() { return marketingWorkspaceFixture.snapshot(); }

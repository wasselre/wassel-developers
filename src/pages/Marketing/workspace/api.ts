import { supabase } from '@/lib/supabase';

/**
 * The marketing workspace's own reads and decisions (docs/marketing-workspace.md):
 * app_marketing_view reads, app_marketing_act decides. Every action checks its
 * permission in the database; the screens only hide what a role cannot use.
 */

export interface FactChange { key: string; before: unknown; after: unknown }
export type Freshness =
  | { state: 'current'; approved_version?: number | null }
  | { state: 'confirmed'; confirmed_at: string }
  | { state: 'stale'; changes: FactChange[] }
  | { state: 'unchecked' | 'no_project' | 'project_missing' | 'not_approved' };
export type FreshnessState = Freshness['state'];

export interface LiveFacts { quotable: Record<string, unknown>; counts: { available_units?: number | string; unit_count?: number | string } }
export interface ApprovedFacts { version: number; fingerprint: string; approved_at: string; approved_by: string | null }
export interface FactsVersion extends ApprovedFacts { facts: LiveFacts; note: string | null }
export interface ProjectSummary {
  id: string; name: string; live: LiveFacts | null; fingerprint: string | null; approved: ApprovedFacts | null;
  content: { total: number; stale: number; approved: number; in_progress: number }; campaigns: number;
}
export interface ProjectFile {
  id: string; live: LiveFacts; fingerprint: string; versions: FactsVersion[]; changes: FactChange[] | null;
  content: { id: string; freshness: Freshness }[];
}

export interface Attention {
  stale: { id: string; title: string; project_id: string | null; changes: FactChange[] | null }[] | null;
  facts_changed: { id: string; name: string; version: number }[] | null;
  meta_changes: { id: string; meta_id: string; action: string; status: string; created_at: string; name: string | null }[] | null;
  notices: { rule_id: string; rule: string; meta_id: string; name: string | null; at: string; metrics: Record<string, unknown> }[] | null;
}

export interface Readiness {
  brand: { name: boolean; logo: boolean } | null;
  projects: { total: number; approved: number };
  accounts: { platform: string; handle: string | null; connected: boolean; can_publish: boolean }[];
  meta: { imported_at: string | null; from: string | null; enabled: boolean | null; currency: string | null; timezone: string | null; objects: number } | null;
  ad_settings: { saved_audience: boolean; destination: string | null; currency: string | null } | null;
  writer: { enabled: boolean } | null;
  rules: { total: number; enabled: number };
  automatic_rule_checks: boolean;
}

export type RuleMetric = 'spend' | 'impressions' | 'link_clicks' | 'ctr' | 'conversations' | 'cost_per_conversation' | 'leads' | 'cost_per_lead';
export const RULE_METRICS: RuleMetric[] = ['cost_per_conversation', 'cost_per_lead', 'spend', 'conversations', 'leads', 'ctr', 'link_clicks', 'impressions'];
export type RuleOp = '>' | '>=' | '<' | '<=';
export interface RuleCondition { metric: RuleMetric; op: RuleOp; value: number }
export type RuleLevel = 'campaign' | 'adset' | 'ad';
export interface RuleDefinition {
  level: RuleLevel; window_days: number; conditions: RuleCondition[]; min_spend?: number;
  cooldown_hours: number; max_notices_per_day: number; cadence_minutes: number; include_paused: boolean;
  recipients: string[]; meta_ids?: string[];
}
export interface RuleRun {
  id: string; rule_id: string; rule_version: number; at: string; status: 'completed' | 'skipped'; reason: string | null;
  window_from: string | null; window_to: string | null; data_as_of: string | null; coverage: { state: string } | null;
  checked: number; matched: number; excluded: number; held: number; notices: number;
}
export interface Rule { id: string; name: string; version: number; enabled: boolean; definition: RuleDefinition; updated_at: string; last_run: RuleRun | null }
export interface RuleResult {
  run_id: string; meta_id: string; level: RuleLevel; name: string | null; outcome: 'no_match' | 'excluded' | 'matched' | 'held';
  reason: string | null; metrics: Record<string, unknown>; conditions: RuleCondition[]; notified: boolean; at: string;
}
export interface RuleVersion { rule_id: string; version: number; name: string; enabled: boolean; definition: RuleDefinition; saved_by: string | null; saved_at: string }
export interface RuleFile { rule: Omit<Rule, 'last_run'> & { created_at: string; archived_at: string | null }; versions: RuleVersion[]; runs: RuleRun[]; results: RuleResult[] }

export interface Note { id: string; day: string; project_id: string | null; body: string; created_by: string | null; created_at: string }

/** What the screens call. The dev preview passes a stand-in. */
export interface WorkspaceApi {
  view<T>(action: string, payload?: Record<string, unknown>): Promise<T>;
  act<T>(action: string, payload?: Record<string, unknown>): Promise<T>;
}

async function rpc<T>(fn: 'app_marketing_view' | 'app_marketing_act', action: string, payload: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured');
  const result = await supabase.rpc(fn, { p_action: action, p_payload: payload });
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}
export const liveWorkspaceApi: WorkspaceApi = {
  view: (action, payload = {}) => rpc('app_marketing_view', action, payload),
  act: (action, payload = {}) => rpc('app_marketing_act', action, payload),
};

const MESSAGES: [RegExp, string, string][] = [
  [/permission_required: ([a-z._]+)/, 'دورك لا يسمح بهذا. اطلب الصلاحية من مدير مساحة التسويق.', 'Your role does not allow this. Ask a marketing workspace manager for the permission.'],
  [/source_changed/, 'تغيّرت حقائق المشروع أثناء مراجعتك. راجعها مرة أخرى ثم اعتمدها.', 'The project’s facts changed while you were reviewing them. Look again, then approve.'],
  [/version_mismatch/, 'عدّل شخص آخر هذه القاعدة للتو. أعد التحميل ثم حاول مرة أخرى.', 'Someone else just changed this rule. Reload, then try again.'],
  [/FACTS_CHANGED/, 'تغيّرت حقائق المشروع بعد اعتماد هذا العمل. أكّد أنه ما زال صحيحًا أو افتح مراجعة.', 'The project’s facts changed after this was approved. Confirm it still holds, or open a revision.'],
  [/rule_invalid: ([a-z_]+)/, 'إعدادات القاعدة غير مكتملة. راجع الحقول المظللة.', 'The rule is not complete. Check the fields.'],
  [/period_invalid/, 'اختر فترة لا تزيد على أربعة أشهر.', 'Choose a period of up to four months.'],
  [/note_invalid/, 'الملاحظة تحتاج يومًا ونصًا لا يزيد على ٥٠٠ حرف.', 'A note needs a day and up to 500 characters.'],
  [/date_invalid/, 'التاريخ يحتاج منطقته الزمنية.', 'The date needs its time zone.'],
  [/(project|content|rule|note)_not_found/, 'لم يعد هذا العنصر موجودًا. أعد التحميل.', 'This item is no longer there. Reload.'],
  [/Supabase is not configured/, 'التطبيق غير متصل بقاعدة البيانات.', 'The app is not connected to its database.'],
];

/** A server answer in words a developer can act on, in the screen's language. */
export function explain(error: unknown, ar: boolean): string {
  const message = error instanceof Error ? error.message : String(error);
  for (const [pattern, arText, enText] of MESSAGES) if (pattern.test(message)) return ar ? arText : enText;
  return ar ? 'تعذّر إكمال العملية. حاول مرة أخرى.' : 'That did not work. Try again.';
}

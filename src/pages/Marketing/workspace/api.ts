import { supabase } from '@/lib/supabase';

/**
 * The marketing workspace's own reads and decisions (docs/marketing-workspace.md):
 * app_marketing_view reads, app_marketing_act decides. Every action checks its
 * permission in the database; the screens only hide what a role cannot use.
 */

export interface FactChange { key: string; before: unknown; after: unknown }
/** Where stale work is already booked: a post being handed or handed to a platform, or a running ad. */
export interface Booked {
  posts: { execution_id: string; publication_id: string; platform: string; scheduled_at: string | null; status: string }[];
  ads: { meta_id: string; name: string | null }[];
}
/** "fingerprint" is the live facts', which a confirmation sends back so nobody confirms facts they never saw. */
export type Freshness =
  | { state: 'current'; approved_version?: number | null; fingerprint?: string }
  | { state: 'confirmed'; confirmed_at: string; confirmed_by?: string | null; note?: string | null; fingerprint?: string }
  | { state: 'stale'; changes: FactChange[]; since?: 'approved' | 'confirmed'; fingerprint?: string; booked?: Booked }
  | { state: 'project_missing'; booked?: Booked }
  | { state: 'unchecked'; fingerprint?: string }
  | { state: 'no_project' | 'not_approved' };
export type FreshnessState = Freshness['state'];
export const bookedOf = (f: Freshness | undefined): Booked | undefined => (f && 'booked' in f ? f.booked : undefined);

export interface LiveFacts { quotable: Record<string, unknown>; counts: { available_units?: number | string; unit_count?: number | string } }
export interface ApprovedFacts { version: number; fingerprint: string; approved_at: string; approved_by: string | null }
export interface FactsVersion extends ApprovedFacts { facts: LiveFacts; note: string | null }
/** Counts are of the work this person may see. "approved" is work still true to its project. */
export interface WorkCounts { total: number; stale: number; approved: number; in_progress: number; drafts?: number }
export interface ProjectSummary {
  id: string; name: string; live: LiveFacts | null; fingerprint: string | null; approved: ApprovedFacts | null;
  content: WorkCounts; campaigns: number;
}
export interface ProjectFile {
  id: string; live: LiveFacts; fingerprint: string; versions: FactsVersion[]; changes: FactChange[] | null;
  content: { id: string; freshness: Freshness; open?: boolean }[];
}

export interface Attention {
  stale: { id: string; title: string; project_id: string | null; changes: FactChange[] | null; booked?: Booked }[] | null;
  facts_changed: { id: string; name: string; version: number }[] | null;
  meta_changes: { id: string; meta_id: string; action: string; status: string; created_at: string; name: string | null }[] | null;
  /** Only the notices of rules that tell this person. */
  notices: { rule_id: string; rule: string; meta_id: string; name: string | null; at: string; metrics: Record<string, unknown> }[] | null;
}

export interface Readiness {
  brand: { name: boolean; logo: boolean } | null;
  /** approved: the latest approval still matches inventory; outdated: inventory moved since; never: no approval. */
  projects: { total: number; approved: number; outdated?: number; never?: number };
  accounts: { platform: string; handle: string | null; connected: boolean; can_publish: boolean }[];
  meta: { imported_at: string | null; from: string | null; enabled: boolean | null; currency: string | null; timezone: string | null; objects: number } | null;
  ad_settings: { saved_audience: boolean; destination: string | null; currency: string | null } | null;
  writer: { enabled: boolean } | null;
  /** unheard: rules that are on but have nobody they may tell. */
  rules: { total: number; enabled: number; unheard?: number };
  automatic_rule_checks: boolean;
}

/** Someone a rule may tell, or who can recheck work. */
export interface Person { id: string; name_ar: string | null; name_en: string | null; email: string | null }

export type RuleMetric = 'spend' | 'impressions' | 'link_clicks' | 'ctr' | 'conversations' | 'cost_per_conversation' | 'leads' | 'cost_per_lead'
  | 'visits' | 'cost_per_visit' | 'budget_used_pct' | 'pace_pct' | 'units_left' | 'interested' | 'bookings' | 'cost_per_booking' | 'cost_per_interested';
/** Meta's ads, ad sets and campaigns: Meta's numbers, and the visits the app credits to them. */
export const RULE_METRICS: RuleMetric[] = ['cost_per_conversation', 'cost_per_lead', 'cost_per_visit', 'spend', 'conversations', 'leads', 'visits', 'ctr', 'link_clicks', 'impressions'];
/** The app's own campaigns, on every platform and offline (docs/marketing/campaigns.md). */
export const CAMPAIGN_RULE_METRICS: RuleMetric[] = ['cost_per_visit', 'cost_per_booking', 'cost_per_interested', 'budget_used_pct', 'pace_pct', 'units_left', 'spend', 'visits', 'bookings', 'interested'];
export const metricsOf = (level: RuleLevel): RuleMetric[] => (level === 'app_campaign' ? CAMPAIGN_RULE_METRICS : RULE_METRICS);
/** alert tells people; suggest adds a change a person accepts; act carries it out within an approved campaign whose agent is on. */
export type RuleMode = 'alert' | 'suggest' | 'act';
export interface RuleAction { kind: 'pause' | 'stop_campaign' | 'raise_budget'; amount?: number }
export type RuleOp = '>' | '>=' | '<' | '<=';
export interface RuleCondition { metric: RuleMetric; op: RuleOp; value: number }
export type RuleLevel = 'campaign' | 'adset' | 'ad' | 'app_campaign';
export interface RuleDefinition {
  level: RuleLevel; window_days: number; conditions: RuleCondition[]; min_spend?: number;
  cooldown_hours: number; max_notices_per_day: number; cadence_minutes: number; include_paused: boolean;
  recipients: string[]; meta_ids?: string[];
  mode?: RuleMode; action?: RuleAction; campaign_ids?: string[];
}
export interface RuleRun {
  id: string; rule_id: string; rule_version: number; at: string; status: 'completed' | 'skipped'; reason: string | null;
  window_from: string | null; window_to: string | null; data_as_of: string | null; coverage: { state: string } | null;
  checked: number; matched: number; excluded: number; held: number; notices: number;
  /** People told in the app (0 for a trial: the rule was off or had nobody to tell); after an import, or by hand. */
  told?: number; automatic?: boolean;
}
export interface Rule { id: string; name: string; version: number; enabled: boolean; definition: RuleDefinition; updated_at: string; last_run: RuleRun | null; tellable?: number;
  mkt_client_id?: string; actions_waiting?: number; last_action?: { kind: string; status: string; at: string } | null }
export interface RuleResult {
  run_id: string; meta_id: string; level: RuleLevel; name: string | null; outcome: 'no_match' | 'excluded' | 'matched' | 'held';
  reason: string | null; metrics: Record<string, unknown>; conditions: RuleCondition[]; notified: boolean; at: string;
}
export interface RuleVersion { rule_id: string; version: number; name: string; enabled: boolean; definition: RuleDefinition; saved_by: string | null; saved_at: string }
/** people: who a rule may tell (they can open the rules); automatic: Meta's numbers are imported on a timer, so rules that are on run by themselves. */
export interface RulesShared { people: Person[]; automatic: boolean }
export interface RuleList extends RulesShared { rules: Rule[]; campaigns?: { id: string; name: string; mkt_client_id: string }[]; can_act?: boolean }
/** A change a rule suggested or made (app_mkt_campaign_actions). */
export interface RuleChange { id: string; kind: string; status: string; mode: string; campaign_id: string | null; campaign: string | null; target: Record<string, unknown>; reason_ar: string; reason_en: string; waiting_for: string | null; created_at: string; done_at: string | null }
export interface RuleFile extends RulesShared { rule: Omit<Rule, 'last_run'> & { created_at: string; archived_at: string | null; tellable?: number }; versions: RuleVersion[]; runs: RuleRun[]; results: RuleResult[]; actions?: RuleChange[]; can_act?: boolean }
export interface PlanResult { id: string; target_publish_at: string | null; moved_steps: number; past_steps: number; kept_steps: number }

export interface Note { id: string; day: string; project_id: string | null; body: string; created_by: string | null; created_at: string }

/** What the screens call. The dev preview passes a stand-in. */
export interface WorkspaceApi {
  view<T>(action: string, payload?: Record<string, unknown>): Promise<T>;
  act<T>(action: string, payload?: Record<string, unknown>): Promise<T>;
}

// Rules are read and changed through the client-filtered functions of 20261220100000_marketing_campaigns.sql: the same
// answers, limited to the marketing clients the person sees, plus the changes a rule suggested or made.
const RULE_VIEWS = new Set(['rules', 'rule']);
const RULE_ACTS = new Set(['rule_save', 'rule_enable', 'rule_disable', 'rule_archive', 'rule_check']);
async function rpc<T>(fn: 'app_marketing_view' | 'app_marketing_act', action: string, payload: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured');
  const rules = fn === 'app_marketing_view' ? RULE_VIEWS.has(action) : RULE_ACTS.has(action);
  const result = rules
    ? await supabase.rpc(fn === 'app_marketing_view' ? 'app_mkt_rules_view' : 'app_mkt_rules_act', { p_action: action, p: payload })
    : await supabase.rpc(fn, { p_action: action, p_payload: payload });
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}
export const liveWorkspaceApi: WorkspaceApi = {
  view: (action, payload = {}) => rpc('app_marketing_view', action, payload),
  act: (action, payload = {}) => rpc('app_marketing_act', action, payload),
};

const MESSAGES: [RegExp, string, string][] = [
  [/preview_only: rule_check_unavailable/, 'الفحص التجريبي غير متاح في هذه المعاينة المحلية. لم تتغير القاعدة، ولم يُسجَّل فحص، ولم يُنبَّه أحد.', 'Trial checks are not available in this local preview. The rule was not changed, no check was recorded, and nobody was told.'],
  [/permission_required: ([a-z._]+)/, 'دورك لا يسمح بهذا. اطلب الصلاحية من مدير مساحة التسويق.', 'Your role does not allow this. Ask a marketing workspace manager for the permission.'],
  [/source_changed/, 'تغيّرت حقائق المشروع أثناء مراجعتك. يعرض الجدول الآن أحدثها: راجعها ثم حاول مرة أخرى.', 'The project’s facts changed while you were looking. The page now shows the latest: look again, then try again.'],
  [/version_mismatch/, 'عدّل شخص آخر هذه القاعدة للتو. راجع المحفوظ الأحدث قبل المحاولة مرة أخرى؛ لم تُستبدل مسودتك.', 'Someone else just changed this rule. Review the latest saved version before trying again; your draft was not replaced.'],
  [/FACTS_CHANGED/, 'تغيّرت حقائق المشروع بعد اعتماد هذا العمل. أكّد أنه ما زال صحيحًا أو افتح تعديلًا.', 'The project’s facts changed after this was approved. Confirm it still holds, or open a revision.'],
  [/reason_required/, 'اكتب سبب بقائه صحيحًا، في ثلاثة أحرف على الأقل.', 'Say why it still holds, in at least three characters.'],
  [/fingerprint_required/, 'أعد تحميل الصفحة ثم اعتمد الحقائق التي تراها.', 'Reload the page, then approve the facts you see.'],
  [/access_denied: rules\.act/, 'دورك لا يسمح بقاعدة تقترح أو تنفّذ. احفظها تنبيهًا فقط، أو اطلب الصلاحية من مدير مساحة التسويق.', 'Your role does not allow a rule that suggests or acts. Save it as an alert, or ask a marketing workspace manager for the permission.'],
  [/rule_invalid: action/, 'اختر ما تفعله القاعدة بما يناسب ما تراقبه: الإيقاف لإعلانات ميتا، وإيقاف الحملة أو طلب ميزانية لحملات وصل، مع مبلغ للطلب.', 'Choose what the rule does to match what it watches: pausing for Meta’s ads, stopping or asking for budget for Wassel campaigns, with an amount for the request.'],
  [/rule_invalid: campaign_ids/, 'إحدى الحملات المختارة لعميل آخر أو لم تعد موجودة.', 'One of the chosen campaigns belongs to another client or is gone.'],
  [/mkt_client_denied/, 'لست مسندًا إلى هذا العميل.', 'You are not assigned to this client.'],
  [/rule_invalid: recipients_required/, 'القاعدة المفعّلة تحتاج شخصًا واحدًا على الأقل تنبّهه. اختر من يُنبَّه.', 'A rule that is on needs at least one person to tell. Choose who is told.'],
  [/rule_invalid: recipients/, 'أحد من اخترتهم لا يستطيع فتح القواعد أو لم يعد نشطًا. اختر غيره.', 'Someone you chose cannot open the rules or is no longer active. Choose someone else.'],
  [/rule_invalid: name/, 'اكتب اسمًا للقاعدة.', 'Give the rule a name.'],
  [/rule_invalid: window_days/, 'الفترة من يوم إلى 90 يومًا.', 'The window is 1 to 90 days.'],
  [/rule_invalid: (conditions|condition)/, 'كل شرط يحتاج مقياسًا ومقارنة وقيمة لا تقل عن صفر، ومن شرط إلى خمسة شروط.', 'Each condition needs a metric, a comparison and a value of zero or more; one to five conditions.'],
  [/rule_invalid: cooldown_hours/, 'مدة عدم التكرار من ساعة إلى 168 ساعة.', 'The no-repeat time is 1 to 168 hours.'],
  [/rule_invalid: max_notices_per_day/, 'أقصى تنبيهات في اليوم من 1 إلى 50.', 'The daily notices are 1 to 50.'],
  [/rule_invalid: ([a-z_]+)/, 'إعدادات القاعدة غير مكتملة. راجع الحقول.', 'The rule is not complete. Check the fields.'],
  [/period_invalid/, 'اختر فترة لا تزيد على أربعة أشهر.', 'Choose a period of up to four months.'],
  [/note_invalid/, 'الملاحظة تحتاج يومًا ونصًا لا يزيد على 500 حرف.', 'A note needs a day and up to 500 characters.'],
  [/date_out_of_range/, 'اختر تاريخًا بين سنة مضت وثلاث سنوات قادمة.', 'Choose a date from a year ago to three years ahead.'],
  [/date_invalid/, 'هذا ليس تاريخًا صحيحًا.', 'That is not a valid date.'],
  [/(project|content|rule|note)_not_found/, 'لم يعد هذا العنصر موجودًا. أعد التحميل.', 'This item is no longer there. Reload.'],
  [/Supabase is not configured/, 'التطبيق غير متصل بقاعدة البيانات.', 'The app is not connected to its database.'],
];
/** A refusal that means the page shows something out of date and should read it again. */
export const needsReload = (error: unknown) => /source_changed|version_mismatch|STALE_CONTENT/.test(error instanceof Error ? error.message : String(error));

/** A server answer in words a developer can act on, in the screen's language. */
export function explain(error: unknown, ar: boolean): string {
  const message = error instanceof Error ? error.message : String(error);
  for (const [pattern, arText, enText] of MESSAGES) if (pattern.test(message)) return ar ? arText : enText;
  return ar ? 'تعذّر إكمال العملية. حاول مرة أخرى.' : 'That did not work. Try again.';
}

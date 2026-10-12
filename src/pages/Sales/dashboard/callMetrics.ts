import type { AppRecord } from '@/types';
import { TEST_PHONES } from './testNumbers';

export const RIYADH_OFFSET = 3 * 3600_000;
const DAY = 86400_000;
export type DateRange = { from: string; to: string; start: number; end: number };
export type Preset = 'today' | 'yesterday' | 'thisWeek' | 'lastWeek' | 'thisMonth' | 'lastMonth' | 'last30' | 'thisYear' | 'all' | 'custom';
export type Interval = 'hour' | 'day' | 'week' | 'month';
export type Family = 'volume' | 'service' | 'time';
export type Call = {
  record: AppRecord; at: number | null; direction: string; state: string;
  phone: string | null; agents: string[]; tags: string[]; sentiment: string;
  wait: number | null; ringing: number | null; handling: number | null;
  hold: number | null; duration: number | null; recorded: boolean;
  /** Maqsam named nobody; the app credited the person on the inbound-calls duty (20261011210000). */
  creditedByDuty: boolean;
  /** One of the team's test phones (testNumbers.ts). */
  isTest: boolean;
};
const text = (v: unknown) => typeof v === 'string' ? v : '';
/** Hidden fields and raw provider payloads never enter analytics or drill-downs. */
export function visibleCallRecord(record: AppRecord, visibleFields: Set<string>): AppRecord {
  return {...record, data: Object.fromEntries(Object.entries(record.data).filter(([name]) => visibleFields.has(name)))};
}
const numeric = (v: unknown) => v !== null && v !== undefined && v !== '' && (typeof v === 'number' || typeof v === 'string') && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null;
export function phoneKey(v: unknown): string | null {
  let s = text(v).replace(/\D/g, '').replace(/^00/, '');
  if (/^05\d{8}$/.test(s)) s = `966${s.slice(1)}`;
  else if (/^5\d{8}$/.test(s)) s = `966${s}`;
  return /^\d{7,15}$/.test(s) ? s : null;
}
function tags(v: unknown): string[] {
  if (typeof v === 'string') { try { return tags(JSON.parse(v)); } catch { return v.trim() ? [v.trim()] : []; } }
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : [];
}
/** Input data is field-permission filtered by the page before normalization. */
export function readCall(record: AppRecord, users: Map<string, string> = new Map()): Call {
  const d = record.data;
  const time = text(d.call_time), at = time ? Date.parse(time) : NaN;
  const direction = text(d.direction) || text(d.maqsam_type);
  const agent = text(d.agent_name);
  const agents = text(d.maqsam_agents).split('\n').map(s => s.split(' · ')[0]!.trim()).filter(Boolean);
  const phone = phoneKey(direction === 'inbound' ? d.maqsam_caller ?? d.customer_phone : d.maqsam_callee ?? d.customer_phone);
  const creditedByDuty = !agents.length && !!agent;
  if (!agents.length && agent) agents.push(users.get(agent) || agent);
  return {
    record, at: Number.isFinite(at) ? at : null, direction,
    state: text(d.maqsam_state) || text(d.status),
    phone,
    agents: [...new Set(agents)], tags: [...new Set([...tags(d.maqsam_tags), ...tags(d.maqsam_auto_tags)])],
    sentiment: text(d.sentiment), wait: numeric(d.maqsam_waiting_seconds),
    ringing: numeric(d.maqsam_ringing_seconds), handling: numeric(d.maqsam_handling_seconds),
    hold: numeric(d.maqsam_hold_seconds), duration: numeric(d.duration_seconds),
    recorded: d.maqsam_recording_status === 'ready' || !!d.recording_url,
    creditedByDuty,
    isTest: !!phone && TEST_PHONES.has(phone),
  };
}
export const dateKey = (ms: number) => new Date(ms + RIYADH_OFFSET).toISOString().slice(0, 10);
const dayMs = (s: string) => Date.parse(`${s}T00:00:00Z`);
const addDays = (s: string, n: number) => new Date(dayMs(s) + n * DAY).toISOString().slice(0, 10);
export function makeRange(from: string, to: string): DateRange | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return null;
  const a = dayMs(from), b = dayMs(to);
  if (!Number.isFinite(a) || !Number.isFinite(b) || new Date(a).toISOString().slice(0, 10) !== from || new Date(b).toISOString().slice(0, 10) !== to || a > b) return null;
  return { from, to, start: a - RIYADH_OFFSET, end: b + DAY - RIYADH_OFFSET };
}
export function presetRange(preset: Exclude<Preset, 'custom'>, now: number, earliest?: number): DateRange {
  const today = dateKey(now), weekday = new Date(dayMs(today)).getUTCDay();
  const monthStart = `${today.slice(0, 7)}-01`;
  let from = today, to = today;
  if (preset === 'yesterday') from = to = addDays(today, -1);
  if (preset === 'thisWeek') from = addDays(today, -weekday);
  if (preset === 'lastWeek') { from = addDays(today, -weekday - 7); to = addDays(today, -weekday - 1); }
  if (preset === 'thisMonth') from = monthStart;
  if (preset === 'lastMonth') { to = addDays(monthStart, -1); from = `${to.slice(0, 7)}-01`; }
  if (preset === 'last30') from = addDays(today, -29);
  if (preset === 'thisYear') from = `${today.slice(0, 4)}-01-01`;
  if (preset === 'all') from = earliest !== undefined ? dateKey(Math.min(earliest, now)) : today;
  return makeRange(from, to)!;
}
export function precedingRange(range: DateRange): DateRange {
  const days = Math.round((range.end - range.start) / DAY);
  return makeRange(addDays(range.from, -days), addDays(range.from, -1))!;
}
export const inRange = (c: Call, r: DateRange) => c.at !== null && c.at >= r.start && c.at < r.end;
export const inbound = (c: Call) => c.direction === 'inbound';
export const outbound = (c: Call) => ['outbound', 'campaign'].includes(c.direction);
const providerAnswered = (c: Call) => ['serviced', 'completed'].includes(c.state);
const providerUnanswered = (c: Call) => ['abandoned', 'dropped', 'out_of_hours', 'missed', 'no_answer', 'timedout', 'busy', 'failed', 'cancelled', 'canceled', 'blocked', 'rejected', 'rejected_by_callee', 'rejected_by_caller'].includes(c.state);
/** Inbound answer evidence comes from handling time, never provider outcomes.
 * Outbound metrics retain their existing definition. Missing/hidden or invalid
 * timing fields cannot be reclassified as a known unanswered result. */
export const answered = (c: Call) => inbound(c) ? c.handling !== null && c.handling > 0 : providerAnswered(c);
export const unanswered = (c: Call) => inbound(c)
  ? Object.prototype.hasOwnProperty.call(c.record.data, 'maqsam_handling_seconds') && (c.record.data.maqsam_handling_seconds === null || c.handling === 0)
  : providerUnanswered(c);
const finished = (c: Call) => answered(c) || unanswered(c);
/** Used only until the configured coverage has loaded, or when none is configured. */
export const SERVICE_HOURS = { start: 8, end: 16 } as const;
export type ServiceWindow = { start: number; end: number };
let serviceWindows: ServiceWindow[] | null = null;
/** Working hours from Settings → Workspaces → Sales → Coverage (shifts minus closures).
 *  `null` falls back to the legacy 8 AM–4 PM Riyadh window. */
export function setServiceWindows(windows: ServiceWindow[] | null) {
  serviceWindows = windows ? [...windows].sort((a, b) => a.start - b.start) : null;
}
export const usingConfiguredHours = () => serviceWindows !== null;
/** Call-start time inside a configured window; no browser timezone or inferred historical shifts. */
export function duringServiceHours(c: Call): boolean {
  if (c.at === null) return false;
  if (serviceWindows) {
    let lo = 0, hi = serviceWindows.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, w = serviceWindows[mid]!;
      if (c.at < w.start) hi = mid - 1;
      else if (c.at >= w.end) lo = mid + 1;
      else return true;
    }
    // Overlapping windows (two shifts at once) are rare; fall back to a scan.
    return serviceWindows.some((w) => c.at! >= w.start && c.at! < w.end);
  }
  const d = new Date(c.at + RIYADH_OFFSET);
  const minute = d.getUTCHours() * 60 + d.getUTCMinutes();
  return minute >= SERVICE_HOURS.start * 60 && minute < SERVICE_HOURS.end * 60;
}
const providerEligible = (c: Call) => inbound(c) && (providerAnswered(c) || providerUnanswered(c)) && c.state !== 'out_of_hours';
const eligible = (c: Call) => inbound(c) && duringServiceHours(c);
const agentEligible = (c: Call) => eligible(c) && (answered(c) || (c.ringing !== null && c.ringing > 0));
const outsideService = (c: Call) => inbound(c) && c.at !== null && !duringServiceHours(c);
export type Filters = { direction: string; agent: string; state: string; tag: string; sentiment: string };
export const EMPTY_FILTERS: Filters = { direction: '', agent: '', state: '', tag: '', sentiment: '' };
export function filterCalls(calls: Call[], filters: Filters): Call[] {
  return calls.filter(c => (!filters.direction || c.direction === filters.direction)
    && (!filters.agent || (filters.agent === '__unassigned' ? !c.agents.length : c.agents.includes(filters.agent)))
    && (!filters.state || c.state === filters.state) && (!filters.tag || c.tags.includes(filters.tag))
    && (!filters.sentiment || (filters.sentiment === '__unknown' ? !['positive', 'neutral', 'negative', 'mixed'].includes(c.sentiment) : c.sentiment === filters.sentiment)));
}
type Kind = 'total' | 'inbound' | 'outbound' | 'answeredInbound' | 'unansweredInbound' | 'uniqueCallers' | 'repeatCallers' | 'outOfHours' | 'providerOutOfHours' | 'hoursMismatch' | 'missingAgents' | 'abandoned' | 'inHoursAbandoned' | 'longAbandoned' | 'dropped' | 'callbacks' | 'recordings' | 'positive' | 'neutral' | 'negative' | 'mixed' | 'unknownSentiment' | 'answerRate' | 'agentAnswerRate' | 'providerAnswerRate' | 'answerRateAll' | 'outboundRate' | 'abandonRate' | 'avgWait' | 'p95Wait' | 'avgAnsweredWait' | 'avgHandling' | 'avgHold' | 'avgRing';
export type MetricId = Kind;
export type MetricDef = { id: MetricId; ar: string; en: string; family: Family; unit: 'count' | 'percent' | 'seconds'; arHelp: string; enHelp: string };
const def = (id: MetricId, ar: string, en: string, family: Family, unit: MetricDef['unit'], arHelp: string, enHelp: string): MetricDef => ({ id, ar, en, family, unit, arHelp, enHelp });
export const METRICS: MetricDef[] = [
  def('total','إجمالي المكالمات','Total calls','volume','count','كل المكالمات في النطاق المحدد.','Every call in the selected range.'),
  def('inbound','المكالمات الواردة','Inbound calls','volume','count','كل الاتصالات الواردة، بما فيها خارج الدوام.','All incoming calls, including outside-hours calls.'),
  def('outbound','المكالمات الصادرة','Outbound calls','volume','count','كل محاولات الاتصال الصادرة.','All outbound attempts.'),
  def('uniqueCallers','المتصلون الفريدون','Unique callers','volume','count','أرقام هاتف مختلفة في المكالمات الواردة؛ لا تعتمد على ربط العملاء.','Distinct incoming phone numbers; no lead association is required.'),
  def('answeredInbound','الواردة المجابة','Answered inbound','volume','count','الواردة ذات وقت معالجة مسجل أكبر من صفر، دون الاعتماد على تصنيف الحالة.','Inbound calls with recorded handling time greater than zero, independent of outcome labels.'),
  def('unansweredInbound','الواردة غير المجابة','Unanswered inbound','volume','count','الواردة ذات وقت معالجة مسجل يساوي صفرًا أو خالٍ في المصدر. حقول التوقيت غير المتاحة لا تُعتبر عدم إجابة.','Inbound calls with handling time recorded as zero or null in the source. Unavailable timing fields do not establish an unanswered call.'),
  def('answerRate','إجمالي معدل الرد أثناء ساعات العمل','Total response rate during working hours','service','percent','الواردة ذات معالجة أكبر من صفر ÷ كل الواردة التي بدأت خلال ساعات العمل المحددة في إعدادات التغطية. لا تُستبعد أي حالة حسب تصنيف مقسم.','Inbound calls with handling time > 0 ÷ all inbound calls starting during the working hours set in Coverage settings. No exclusions based on Maqsam outcome labels.'),
  def('agentAnswerRate','إجمالي معدل الإجابة بعد الرنين أثناء ساعات العمل','Total answer rate after ringing during working hours','service','percent','الواردة ذات معالجة أكبر من صفر ÷ الواردة ذات رنين أكبر من صفر أو معالجة أكبر من صفر، أثناء الدوام. يعتمد على التوقيت المسجل فقط.','Inbound calls with handling time > 0 ÷ inbound calls with positive ringing or handling time during staffed hours. Uses recorded timing only.'),
  def('providerAnswerRate','معدل الرد حسب تصنيف مقسم','Provider-labelled answer rate','service','percent','الحساب السابق: الواردة المجابة ÷ الواردة المنتهية باستثناء ما صنّفه مقسم خارج الدوام، دون تطبيق نافذة ساعات العمل.','Previous calculation: answered ÷ finished inbound, excluding provider-labelled outside-hours calls, without the working-hours window.'),
  def('answerRateAll','معدل الرد لكل الواردة','All-hours answer rate','service','percent','الواردة ذات معالجة أكبر من صفر ÷ كل الواردة، بما فيها خارج الدوام، دون تصنيف الحالة.','Inbound calls with handling time > 0 ÷ all inbound calls, including outside hours, independent of outcome labels.'),
  def('outboundRate','معدل اتصال الصادرة','Outbound connection rate','service','percent','الصادرة المتصلة ÷ محاولات الصادرة المنتهية.','Connected outbound ÷ finished outbound attempts.'),
  def('abandonRate','معدل التخلي أثناء الدوام','Staffed-hours abandonment rate','service','percent','المتروكة بعد التوجيه ÷ كل الواردة خلال ساعات العمل المحددة.','Recorded abandoned outcomes ÷ all inbound calls starting during configured working hours.'),
  def('avgWait','متوسط الانتظار','Average queue wait','time','seconds','متوسط الانتظار للواردة ذات وقت انتظار مسجل؛ القيم المفقودة مستبعدة.','Mean inbound queue wait where a value exists; missing values are excluded.'),
  def('p95Wait','الانتظار عند المئين ٩٥','95th-percentile wait','time','seconds','٩٥٪ من أوقات الانتظار المسجلة لا تتجاوز هذه القيمة.','95% of recorded queue waits are at or below this value (nearest rank).'),
  def('avgAnsweredWait','انتظار المكالمات المجابة','Answered-call queue wait','time','seconds','متوسط انتظار الواردة المجابة ذات وقت انتظار مسجل.','Mean queue wait for answered incoming calls with timing data.'),
  def('avgHandling','متوسط المعالجة','Average handling time','time','seconds','متوسط المعالجة للمكالمات المتصلة ذات وقت معالجة مسجل.','Mean provider handling time for connected calls with timing data.'),
  def('avgHold','متوسط التعليق','Average hold time','time','seconds','متوسط التعليق للمكالمات المتصلة ذات وقت تعليق مسجل.','Mean hold time for connected calls with a recorded hold value.'),
  def('avgRing','متوسط الرنين','Average ringing time','time','seconds','متوسط أوقات الرنين المسجلة.','Mean of available provider ringing times.'),
  def('repeatCallers','المتصلون المتكررون','Repeat callers','volume','count','أرقام اتصلت واردًا مرتين أو أكثر في النطاق المحدد.','Incoming phone numbers appearing at least twice within the selected range.'),
  def('outOfHours','الاتصالات خارج ساعات العمل','Outside working hours','volume','count','الواردة التي بدأت خارج ساعات العمل المحددة، حسب وقت بدء المكالمة الفعلي فقط.','Inbound calls starting outside the configured working hours, using actual call-start timestamps only.'),
  def('providerOutOfHours','خارج الدوام حسب مقسم','Provider-labelled outside hours','volume','count','الواردة التي صنّفها مقسم out_of_hours، بغض النظر عن وقت بدايتها.','Incoming calls labelled out_of_hours by the provider, regardless of start time.'),
  def('hoursMismatch','خارج نافذة الدوام دون تصنيف مغلق','Outside window without closed label','volume','count','الواردة المنتهية التي بدأت خارج ساعات العمل المحددة ولم يصنّفها مقسم خارج الدوام. لا يثبت ذلك إعدادات التوجيه التاريخية.','Finished inbound calls starting outside configured working hours without a provider closed label. Historical routing settings are not verified.'),
  def('missingAgents','مكالمات بلا بيانات موظف','Calls without agent metadata','volume','count','المكالمات التي لا تتضمن بيانات موظف متاحة؛ لا يعني ذلك أنها لم تصل إلى موظف.','Calls with no available agent metadata; this does not mean they did not reach an agent.'),
  def('abandoned','المتروكة في الانتظار','Abandoned calls','volume','count','الواردة التي انتهت بحالة abandoned في مقسم.','Incoming calls labelled abandoned by the provider.'),
  def('inHoursAbandoned','المتروكة أثناء الدوام','Staffed-hours abandoned calls','volume','count','الواردة خلال ساعات العمل التي انتهت بعد التوجيه دون إجابة؛ يشمل انقطاع المتصل أو انتهاء مهلة الرد.','Inbound calls starting during working hours that ended unanswered after routing; includes caller hangups and answer timeouts.'),
  def('longAbandoned','انتظار دقيقة دون إجابة أثناء الدوام','Unanswered after 60s wait','volume','count','المتروكة أثناء الدوام ذات انتظار مسجل لا يقل عن ٦٠ ثانية. القيم المفقودة مستبعدة.','Staffed-hours abandoned calls with recorded queue waits of at least 60 seconds. Missing waits are excluded.'),
  def('dropped','المنقطعة في القائمة الآلية','IVR drops','volume','count','الواردة التي قطعها المتصل داخل القائمة الآلية قبل التوجيه لموظف، حسب تصنيف مقسم.','Incoming calls dropped inside the automated menu before agent routing, as classified by the provider.'),
  def('callbacks','متصلون بحاجة لإعادة اتصال','Callers needing a callback','volume','count','أرقام ذات اتصال وارد غير مجاب، دون اتصال ناجح لاحق في السجل المتاح.','Numbers with unanswered incoming calls and no later successful call in available history.'),
  def('recordings','مكالمات لها تسجيل','Calls with recordings','volume','count','المكالمات التي يتوفر لها تسجيل.','Calls with an available recording.'),
  def('positive','انطباع إيجابي','Positive sentiment','volume','count','المكالمات المصنفة إيجابية.','Calls with positive sentiment.'),
  def('neutral','انطباع محايد','Neutral sentiment','volume','count','المكالمات المصنفة محايدة.','Calls with neutral sentiment.'),
  def('negative','انطباع سلبي','Negative sentiment','volume','count','المكالمات المصنفة سلبية.','Calls with negative sentiment.'),
  def('mixed','انطباع متباين','Mixed sentiment','volume','count','المكالمات المصنفة متباينة.','Calls with mixed sentiment.'),
  def('unknownSentiment','بلا تحليل انطباع','No sentiment result','volume','count','المكالمات التي لا تحمل نتيجة انطباع معروفة.','Calls without a known sentiment result.'),
];
export const metricDef = (id: MetricId) => METRICS.find(m => m.id === id)!;
export type MetricResult = { value: number | null; calls: Call[]; matched?: Call[]; denominator?: Call[]; distinct?: boolean };
const count = (calls: Call[], distinct = false): MetricResult => ({ value: distinct ? new Set(calls.map(c => c.phone)).size : calls.length, calls, distinct });
const rate = (calls: Call[], matched: Call[]): MetricResult => ({ value: calls.length ? matched.length / calls.length * 100 : null, calls, matched, denominator: calls });
/** Mirrored card summaries use inbound denominators, with the same raw ringing
 * cohort as the existing in-hours rates. Missing start times enter only totals. */
export function outcomeSummary(calls: Call[], outcome: 'answered' | 'unanswered') {
  const incoming = calls.filter(inbound), matches = outcome === 'answered' ? answered : unanswered;
  const period = (rows: Call[]) => {
    const ringing = rows.filter(c => answered(c) || (c.ringing !== null && c.ringing > 0));
    const matched = rows.filter(matches);
    return {
      total: count(matched), rate: rate(rows, matched),
      afterRingingRate: rate(ringing, ringing.filter(c => matches(c) && (outcome === 'answered' || (c.ringing !== null && c.ringing > 0)))),
    };
  };
  return {
    total: count(incoming.filter(matches)), totalShare: rate(incoming, incoming.filter(matches)),
    workingHours: period(incoming.filter(duringServiceHours)),
    outsideHours: period(incoming.filter(outsideService)),
  };
}
/** Answer evidence uses positive handling only; clock groups never use provider labels. */
export function answeredBreakdown(calls: Call[]) {
  const incoming = calls.filter(inbound), rows = incoming.filter(answered);
  const periodFor = (c: Call) => c.at === null ? 'unknown' : duringServiceHours(c) ? 'working_hours' : 'outside_hours';
  const periods = ['working_hours', 'outside_hours', ...(rows.some(c => c.at === null) ? ['unknown'] as const : [])] as const;
  return {
    total: count(rows), totalShare: rate(incoming, rows),
    periods: periods.map(period => {
      const matched = rows.filter(c => periodFor(c) === period);
      return { period, count: count(matched), share: rate(rows, matched), allShare: rate(incoming, matched) };
    }),
  };
}
/** Actual outside-hours timing takes precedence over ringing/menu evidence,
 * so every unanswered call appears once. Each share retains its own exact
 * denominator: unanswered inbound or every filtered inbound call. */
export function unansweredBreakdown(calls: Call[]) {
  const incoming = calls.filter(inbound), rows = incoming.filter(unanswered);
  const reasonFor = (c: Call) => outsideService(c) ? 'out_of_hours' : duringServiceHours(c) && c.ringing !== null && c.ringing > 0 ? 'after_ringing' : c.state === 'dropped' ? 'dropped' : 'other';
  const reasons = ['after_ringing', 'dropped', 'out_of_hours', ...(rows.some(c => reasonFor(c) === 'other') ? ['other'] as const : [])] as const;
  return {
    total: count(rows), totalShare: rate(incoming, rows),
    reasons: reasons.map(reason => {
      const matched = rows.filter(c => reasonFor(c) === reason);
      return { reason, count: count(matched), share: rate(rows, matched), allShare: rate(incoming, matched) };
    }),
  };
}
/** Known zero/null handling after positive ringing, over the same raw inbound
 * staffed-hours cohort as the ringing-stage answer rate. Missing/invalid
 * handling is not silently treated as unanswered. */
export function agentUnansweredRate(calls: Call[]): MetricResult {
  const rows = calls.filter(agentEligible);
  return rate(rows, rows.filter(c => unanswered(c) && c.ringing !== null && c.ringing > 0));
}
export function evaluate(id: MetricId, calls: Call[], universe: Call[] = calls): MetricResult {
  const incoming = calls.filter(inbound), outgoing = calls.filter(outbound);
  switch (id) {
    case 'total': return count(calls);
    case 'inbound': return count(incoming);
    case 'outbound': return count(outgoing);
    case 'answeredInbound': return count(incoming.filter(answered));
    case 'unansweredInbound': return count(incoming.filter(unanswered));
    case 'uniqueCallers': return count(incoming.filter(c => c.phone), true);
    case 'repeatCallers': {
      const frequency = new Map<string, number>();
      for (const c of incoming) if (c.phone) frequency.set(c.phone, (frequency.get(c.phone) || 0) + 1);
      return count(incoming.filter(c => c.phone && frequency.get(c.phone)! > 1), true);
    }
    case 'callbacks': {
      const missed = incoming.filter(c => c.phone && c.at !== null && unanswered(c));
      const latest = new Map<string, number>(), success = new Map<string, number>();
      for (const c of missed) latest.set(c.phone!, Math.max(latest.get(c.phone!) ?? -Infinity, c.at!));
      for (const c of universe) if (c.phone && c.at !== null && answered(c) && (inbound(c) || outbound(c))) success.set(c.phone, Math.max(success.get(c.phone) ?? -Infinity, c.at));
      return count(missed.filter(c => (success.get(c.phone!) ?? -Infinity) <= latest.get(c.phone!)!), true);
    }
    case 'outOfHours': return count(incoming.filter(outsideService));
    case 'providerOutOfHours': return count(incoming.filter(c => c.state === 'out_of_hours'));
    case 'hoursMismatch': return count(incoming.filter(c => providerEligible(c) && c.at !== null && !duringServiceHours(c)));
    case 'missingAgents': return count(calls.filter(c => !c.agents.length));
    case 'abandoned': return count(incoming.filter(c => c.state === 'abandoned'));
    case 'inHoursAbandoned': return count(incoming.filter(c => eligible(c) && c.state === 'abandoned'));
    case 'longAbandoned': return count(incoming.filter(c => eligible(c) && c.state === 'abandoned' && c.wait !== null && c.wait >= 60));
    case 'dropped': return count(incoming.filter(c => c.state === 'dropped'));
    case 'recordings': return count(calls.filter(c => c.recorded));
    case 'answerRate': { const rows = calls.filter(eligible); return rate(rows, rows.filter(answered)); }
    case 'agentAnswerRate': { const rows = calls.filter(agentEligible); return rate(rows, rows.filter(answered)); }
    case 'providerAnswerRate': { const rows = calls.filter(providerEligible); return rate(rows, rows.filter(providerAnswered)); }
    case 'answerRateAll': return rate(incoming, incoming.filter(answered));
    case 'outboundRate': { const rows = outgoing.filter(finished); return rate(rows, rows.filter(answered)); }
    case 'abandonRate': { const rows = calls.filter(eligible); return rate(rows, rows.filter(c => c.state === 'abandoned')); }
    case 'positive': case 'neutral': case 'negative': case 'mixed': return count(calls.filter(c => c.sentiment === id));
    case 'unknownSentiment': return count(calls.filter(c => !['positive','neutral','negative','mixed'].includes(c.sentiment)));
    default: {
      const key = id === 'avgHandling' ? 'handling' : id === 'avgHold' ? 'hold' : id === 'avgRing' ? 'ringing' : 'wait';
      const rows = calls.filter(c => c[key] !== null && (key === 'wait' ? inbound(c) && (id !== 'avgAnsweredWait' || answered(c)) : key === 'ringing' || answered(c)));
      const values = rows.map(c => c[key]!).sort((a,b) => a-b);
      return { calls: rows, value: values.length ? id === 'p95Wait' ? values[Math.ceil(values.length * .95)-1]! : values.reduce((a,b) => a+b,0) / values.length : null };
    }
  }
}
export const autoInterval = (range: DateRange): Interval => (range.end-range.start) <= 2*DAY ? 'hour' : (range.end-range.start) <= 62*DAY ? 'day' : (range.end-range.start) <= 366*DAY ? 'week' : 'month';
export type Bin = { key: string; start: number; end: number; calls: Call[] };
function bucketStart(at: number, interval: Interval): number {
  const d = new Date(at + RIYADH_OFFSET);
  if (interval !== 'hour') d.setUTCHours(0,0,0,0); else d.setUTCMinutes(0,0,0);
  if (interval === 'week') d.setUTCDate(d.getUTCDate()-d.getUTCDay());
  if (interval === 'month') d.setUTCDate(1);
  return d.getTime()-RIYADH_OFFSET;
}
function nextBucket(at: number, interval: Interval): number {
  if (interval !== 'month') return at + (interval === 'hour' ? 3600_000 : interval === 'week' ? 7*DAY : DAY);
  const d = new Date(at + RIYADH_OFFSET); d.setUTCMonth(d.getUTCMonth()+1); return d.getTime()-RIYADH_OFFSET;
}
export function makeBins(calls: Call[], range: DateRange, interval: Interval): Bin[] {
  const bins: Bin[] = [];
  for (let start=bucketStart(range.start,interval); start<range.end; start=nextBucket(start,interval)) {
    if (bins.length >= 600) throw Error('Too many chart intervals');
    const end = nextBucket(start, interval);
    bins.push({ key: new Date(start+RIYADH_OFFSET).toISOString().slice(0, interval==='hour'?13:10), start:Math.max(start,range.start), end:Math.min(end,range.end), calls:[] });
  }
  const byKey = new Map(bins.map(b => [b.key,b]));
  for (const c of calls) if (inRange(c,range)) byKey.get(new Date(bucketStart(c.at!,interval)+RIYADH_OFFSET).toISOString().slice(0,interval==='hour'?13:10))?.calls.push(c);
  return bins;
}
export function heatCell(c: Call): { day: number; hour: number } | null {
  if (c.at === null) return null;
  const d = new Date(c.at+RIYADH_OFFSET); return { day:d.getUTCDay(),hour:d.getUTCHours() };
}

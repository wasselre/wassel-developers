/**
 * Level Zero board (phase 5): standard vs actual for the operation, computed
 * by app_level_zero_report for the chosen range with sales visibility
 * (managers see everyone, others their own work). Every card opens the
 * records behind it; unresolved and late cases sit next to the averages.
 * Time when contact capture was off is "No data — capture off", never 100%.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, ShieldCheck } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import { HEALTH_LABELS } from '@/lib/levelZero/responses';
import {
  RANGES, captureBanner, customRange, loadLevelZeroReport, meets, minutesLabel, pctLabel, rangeFor, zonedDate,
  type LevelZeroReport, type RangeKey, type ServiceRuleCard, type UserRef,
} from '@/lib/levelZero/report';
import { hoursLabel } from '@/lib/levelZero/serviceRules';
import { DUTY_KEYS, dutyLabel } from '@/lib/levelZero/duties';
import type { DutyKey } from '@/lib/access/types';
import QualityReviewForm from './components/QualityReviewForm';
import LevelZeroReadiness from './components/LevelZeroReadiness';
import SalesRequestsCard from './SalesRequestsCard';
import './levelZero.css';

type CardKey = 'calls' | 'messages' | 'speed' | 'outside' | 'invariant' | 'overdue' | 'health' | 'quality' | 'outbox' | `rule:${string}`;
// The Phase 5 cards an enabled service rule replaces on the board (the rule card measures the same work by the rule).
const REPLACED_BY: Record<ServiceRuleCard['what'], CardKey[]> = {
  message_reply: ['messages'], new_lead_first_call: ['speed'], missed_call_callback: [], inbound_call_answer: ['calls'],
};
const BASIS_LABEL: Record<string, [string, string]> = {
  salesperson_requested: ['clock from the salesperson request', 'المهلة من طلب الموظف'], human_conversation: ['in a conversation with a person', 'في محادثة مع شخص'],
  first_message: ['clock from the first message', 'المهلة من أول رسالة'], first_message_fallback: ['first message — signal not set or not seen', 'أول رسالة — الإشارة غير مضبوطة أو لم تصل'],
  tap: ['Call-button tap', 'زر الاتصال'], result_time: ['result time (no tap)', 'وقت النتيجة (بلا ضغط)'], outbound_call: ['an outbound call', 'مكالمة صادرة'],
};
const RESULT_LABEL: Record<string, [string, string]> = {
  on_time: ['On time', 'في الوقت'], late: ['Late', 'متأخر'], pending: ['Pending', 'قيد الانتظار'], missed: ['Missed', 'فائتة'], missing_evidence: ['Answered, no evidence of who', 'مُجابة بلا دليل على المجيب'],
};
interface Card { key: CardKey; en: string; ar: string; actual: string; measured: boolean; standard: string; ok: boolean | null; facts: Array<{ label: string; bad?: boolean }> }

export default function LevelZeroBoard({ isAr, timeZone = 'Asia/Riyadh' }: { isAr: boolean; timeZone?: string }) {
  const navigate = useNavigate();
  const [rangeKey, setRangeKey] = useState<RangeKey>('today');
  const today = zonedDate(new Date(), timeZone);
  const [custom, setCustom] = useState<{ from: string; to: string }>({ from: today, to: today });
  const [report, setReport] = useState<LevelZeroReport | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [drill, setDrill] = useState<CardKey | null>(null);
  const [review, setReview] = useState<string | null>(null);
  const [readiness, setReadiness] = useState(false);
  const range = useMemo(() => (rangeKey === 'custom' ? customRange(custom.from, custom.to, timeZone) : rangeFor(rangeKey, new Date(), timeZone)), [rangeKey, custom, timeZone]);
  const load = useCallback(async () => {
    if (!range) return;
    setLoading(true); setError('');
    try { setReport(await loadLevelZeroReport(range.from, range.to)); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }, [range]);
  useEffect(() => { void load(); }, [load]);

  const tz = report?.timezone ?? timeZone;
  const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' }) : '—');
  const person = (u: UserRef | null | undefined) => (u ? (isAr ? u.ar : u.en) : (isAr ? 'بلا مسؤول' : 'Unassigned'));
  const n = (v: number | null | undefined) => (v ?? 0).toLocaleString(isAr ? 'ar-SA' : 'en-GB');
  const t = (en: string, ar: string) => (isAr ? ar : en);

  const rules = (report?.service_rules ?? []).filter((r) => r.enabled);
  const dutyWords = (d: string | undefined) => (d && DUTY_KEYS.includes(d as DutyKey) ? dutyLabel(d as DutyKey, isAr) : null);
  const replaced = new Set(rules.flatMap((r) => REPLACED_BY[r.what]));
  const ruleCards: Card[] = rules.map((r) => ({
    key: `rule:${r.key}` as CardKey, en: r.label_en, ar: r.label_ar,
    actual: pctLabel(r.pct_on_time, r.measured, isAr), measured: r.measured,
    standard: (r.target_minutes != null
      ? t(`Standard: ${r.target_pct}% within ${r.target_minutes} min · ${hoursLabel(r.hours, false)}`, `المعيار: ${r.target_pct}٪ خلال ${r.target_minutes} دقيقة · ${hoursLabel(r.hours, true)}`)
      : t(`Standard: ≥ ${r.target_pct}% answered by a person · ${hoursLabel(r.hours, false)}`, `المعيار: ≥ ${r.target_pct}٪ يرد عليها شخص · ${hoursLabel(r.hours, true)}`))
      + (dutyWords(r.duty) ? t(` · duty: ${dutyWords(r.duty)}`, ` · المهمة: ${dutyWords(r.duty)}`) : ''),
    ok: r.meets,
    facts: [
      { label: t(`${n(r.on_time)}/${n(r.total - r.pending)} on time`, `${n(r.on_time)}/${n(r.total - r.pending)} في الوقت`) },
      { label: t(`Late ${n(r.late)}`, `متأخرة ${n(r.late)}`), bad: r.late > 0 },
      ...(r.pending ? [{ label: t(`Pending ${n(r.pending)}`, `قيد الانتظار ${n(r.pending)}`) }] : []),
      r.outside.excluded ? { label: t(`Outside its hours ${n(r.outside.total)} (excluded)`, `خارج أوقاتها ${n(r.outside.total)} (مستبعدة)`) }
        : { label: t(`In hours ${n(r.inside.on_time)}/${n(r.inside.total)} · outside ${n(r.outside.on_time ?? 0)}/${n(r.outside.total)}`, `داخل الأوقات ${n(r.inside.on_time)}/${n(r.inside.total)} · خارجها ${n(r.outside.on_time ?? 0)}/${n(r.outside.total)}`) },
      ...(r.basis?.first_message_fallback ? [{ label: t(`${n(r.basis.first_message_fallback)} timed from the first message (signal not set/seen)`, `${n(r.basis.first_message_fallback)} محسوبة من أول رسالة (الإشارة غير مضبوطة/لم تصل)`), bad: true }] : []),
      ...(r.basis?.result_time ? [{ label: t(`${n(r.basis.result_time)} measured by result time (no tap)`, `${n(r.basis.result_time)} بوقت النتيجة (بلا ضغط زر الاتصال)`), bad: true }] : []),
      ...(r.apologies_held ? [{ label: t(`Apologies held ${n(r.apologies_held)} (not sent)`, `اعتذارات محجوزة ${n(r.apologies_held)} (لم تُرسل)`) }] : []),
      ...(r.awaiting_signal ? [{ label: t(`${n(r.awaiting_signal)} messages with the bot, no salesperson asked`, `${n(r.awaiting_signal)} رسالة مع البوت دون طلب موظف`) }] : []),
      ...(r.by_kind ? [{ label: t(`Ads ${n(r.by_kind.ad)} · broadcast replies ${n(r.by_kind.broadcast)}`, `إعلانات ${n(r.by_kind.ad)} · ردود بث ${n(r.by_kind.broadcast)}`) }] : []),
      ...(r.not_measured !== undefined ? [{ label: t(`Other new leads not measured: ${n(r.not_measured)}`, `عملاء جدد آخرون غير مقيسين: ${n(r.not_measured)}`) }] : []),
      ...(r.by_person.some((p) => p.misses > 0) ? [{ label: t(`Misses: ${r.by_person.filter((p) => p.misses > 0).map((p) => `${person(p.user)} ${n(p.misses)}`).join(', ')}`,
        `التأخير: ${r.by_person.filter((p) => p.misses > 0).map((p) => `${person(p.user)} ${n(p.misses)}`).join('، ')}`), bad: true }] : []),
    ],
  }));
  const cards: Card[] = report ? [...ruleCards, ...([
    { key: 'calls', en: 'Inbound answer rate (covered hours)', ar: 'نسبة الرد على المكالمات الواردة (أوقات التغطية)',
      actual: pctLabel(report.calls.rate_pct, report.calls.measured, isAr), measured: report.calls.measured,
      standard: t(`Standard ≥ ${report.calls.target_pct}% human-answered; callbacks do not count`, `المعيار ≥ ${report.calls.target_pct}٪ رد بشري؛ معاودة الاتصال لا تُحتسب`),
      ok: meets(report.calls.rate_pct, report.calls.target_pct, report.calls.measured, true),
      facts: [{ label: t(`${n(report.calls.human_answered)}/${n(report.calls.total)} answered`, `${n(report.calls.human_answered)}/${n(report.calls.total)} مُجابة`) },
        { label: t(`Missed ${n(report.calls.missed)}`, `فائتة ${n(report.calls.missed)}`), bad: report.calls.missed > 0 },
        { label: t(`Abandoned ${n(report.calls.abandoned)}`, `متروكة ${n(report.calls.abandoned)}`), bad: report.calls.abandoned > 0 },
        { label: t(`Callbacks ${n(report.calls.callbacks_done)} done / ${n(report.calls.callbacks_pending)} pending`, `معاودة ${n(report.calls.callbacks_done)} تمت / ${n(report.calls.callbacks_pending)} معلقة`), bad: report.calls.callbacks_pending > 0 },
        { label: t(`Missing evidence ${n(report.calls.missing_evidence)}`, `بلا دليل ${n(report.calls.missing_evidence)}`), bad: report.calls.missing_evidence > 0 },
        { label: t(`Outside coverage ${n(report.calls.outside_coverage)} (excluded)`, `خارج التغطية ${n(report.calls.outside_coverage)} (مستبعدة)`) }] },
    { key: 'messages', en: 'Message response', ar: 'الرد على الرسائل',
      actual: pctLabel(report.messages.pct_on_time, report.messages.measured, isAr), measured: report.messages.measured,
      standard: t(`Standard: replied within ${report.messages.target_minutes} min of the oldest message`, `المعيار: الرد خلال ${report.messages.target_minutes} دقائق من أقدم رسالة`),
      ok: meets(report.messages.pct_on_time, 100, report.messages.measured, true),
      facts: [{ label: t(`Median ${minutesLabel(report.messages.median_minutes, report.messages.measured, false)}`, `الوسيط ${minutesLabel(report.messages.median_minutes, report.messages.measured, true)}`) },
        { label: t(`Open ${n(report.messages.open)}`, `مفتوحة ${n(report.messages.open)}`) },
        { label: t(`Late, unanswered ${n(report.messages.late_open)}`, `متأخرة بلا رد ${n(report.messages.late_open)}`), bad: report.messages.late_open > 0 },
        { label: t(`Answered late ${n(report.messages.late_responded)}`, `رُد متأخراً ${n(report.messages.late_responded)}`), bad: report.messages.late_responded > 0 }] },
    { key: 'speed', en: 'Speed to lead', ar: 'سرعة التواصل مع العميل الجديد',
      actual: minutesLabel(report.speed_to_lead.median_minutes, report.speed_to_lead.measured, isAr), measured: report.speed_to_lead.measured,
      standard: t(`Standard: first human contact within ${report.speed_to_lead.target_minutes} min (median shown)`, `المعيار: أول تواصل بشري خلال ${report.speed_to_lead.target_minutes} دقائق (يظهر الوسيط)`),
      ok: meets(report.speed_to_lead.median_minutes, report.speed_to_lead.target_minutes, report.speed_to_lead.measured, false),
      facts: [{ label: t(`${n(report.speed_to_lead.leads)} leads`, `${n(report.speed_to_lead.leads)} عميل جديد`) },
        { label: t(`Within target ${n(report.speed_to_lead.within_target)}`, `ضمن المعيار ${n(report.speed_to_lead.within_target)}`) },
        { label: t(`Over target ${n(report.speed_to_lead.over_target)}`, `تجاوز المعيار ${n(report.speed_to_lead.over_target)}`), bad: report.speed_to_lead.over_target > 0 }] },
    { key: 'outside', en: 'Outside-hours handling', ar: 'التعامل مع ما يصل خارج الدوام',
      actual: report.outside_hours.measured ? `${n(report.outside_hours.backlog_on_time + report.outside_hours.callbacks_on_time)}/${n(report.outside_hours.backlog_total + report.outside_hours.callbacks_total)}` : t('No data — capture off', 'لا توجد بيانات — التسجيل متوقف'),
      measured: report.outside_hours.measured,
      standard: t('Standard: backlog and callbacks done by their deadline after opening', 'المعيار: إنجاز الرسائل المتراكمة ومعاودة الاتصال قبل مهلتها بعد الافتتاح'),
      ok: report.outside_hours.measured && report.outside_hours.backlog_total + report.outside_hours.callbacks_total > 0 ? report.outside_hours.backlog_late + report.outside_hours.callbacks_late === 0 : null,
      facts: [{ label: t(`Backlog ${n(report.outside_hours.backlog_on_time)}/${n(report.outside_hours.backlog_total)} on time`, `المتراكمة ${n(report.outside_hours.backlog_on_time)}/${n(report.outside_hours.backlog_total)} في الوقت`) },
        { label: t(`Late ${n(report.outside_hours.backlog_late + report.outside_hours.callbacks_late)}`, `متأخرة ${n(report.outside_hours.backlog_late + report.outside_hours.callbacks_late)}`), bad: report.outside_hours.backlog_late + report.outside_hours.callbacks_late > 0 },
        { label: t(`Callbacks ${n(report.outside_hours.callbacks_on_time)}/${n(report.outside_hours.callbacks_total)} on time`, `معاودة ${n(report.outside_hours.callbacks_on_time)}/${n(report.outside_hours.callbacks_total)} في الوقت`) }] },
    { key: 'invariant', en: 'Active customers without a next action', ar: 'عملاء نشطون بلا إجراء تالٍ',
      actual: n(report.invariant.count), measured: true, standard: t('Standard: 0 (now)', 'المعيار: 0 (الآن)'), ok: report.invariant.count === 0,
      facts: [{ label: t(`Past ${report.invariant.grace_minutes} min grace: ${n(report.invariant.past_grace)}`, `بعد مهلة ${report.invariant.grace_minutes} دقيقة: ${n(report.invariant.past_grace)}`), bad: report.invariant.past_grace > 0 }] },
    { key: 'overdue', en: 'Overdue tasks', ar: 'المهام المتأخرة',
      actual: n(report.overdue.count), measured: true, standard: t('Standard: 0 (now); due times are never moved', 'المعيار: 0 (الآن)؛ لا تُنقل المواعيد'), ok: report.overdue.count === 0,
      facts: [{ label: t(`Escalated ${n(report.overdue.escalated)}`, `مصعّدة ${n(report.overdue.escalated)}`), bad: report.overdue.escalated > 0 },
        { label: t(`Assignee notified ${n(report.overdue.assignee_notified)}`, `نُبّه المسؤول ${n(report.overdue.assignee_notified)}`) },
        { label: t(`${n(report.overdue.by_assignee.length)} people`, `${n(report.overdue.by_assignee.length)} أشخاص`) }] },
    { key: 'health', en: 'Connection health', ar: 'حالة الربط',
      actual: `${n(report.health.channels.filter((h) => h.enabled && h.status === 'ok').length)}/${n(report.health.channels.filter((h) => h.enabled).length)}`, measured: true,
      standard: t('Standard: every enabled connection updating', 'المعيار: كل ربط مفعّل يتحدث'),
      ok: report.health.channels.some((h) => h.enabled) || report.health.alerts.length ? report.health.channels.every((h) => !h.enabled || h.status === 'ok') && report.health.alerts.length === 0 : null,
      facts: [{ label: t(`Open alerts ${n(report.health.alerts.length)}`, `تنبيهات مفتوحة ${n(report.health.alerts.length)}`), bad: report.health.alerts.length > 0 },
        { label: t(`Off ${n(report.health.channels.filter((h) => !h.enabled).length)}`, `متوقفة ${n(report.health.channels.filter((h) => !h.enabled).length)}`) }] },
    { key: 'quality', en: 'Quality reviews', ar: 'مراجعات الجودة',
      actual: `${n(report.quality.done)}/${n(report.quality.required)}`, measured: true, standard: t('Standard: every sampled call and conversation reviewed', 'المعيار: مراجعة كل مكالمة ومحادثة في العيّنة'),
      ok: report.quality.required === 0 ? null : report.quality.done >= report.quality.required,
      facts: [{ label: t(`Open corrections ${n(report.quality.open_corrections)}`, `تصحيحات مفتوحة ${n(report.quality.open_corrections)}`), bad: report.quality.open_corrections > 0 },
        { label: t(`To review ${n(report.quality.pending.length)}`, `بانتظار المراجعة ${n(report.quality.pending.length)}`) }] },
    ...(report.outbox ? [{ key: 'outbox' as const, en: 'Customer messages held (not sent)', ar: 'رسائل للعملاء محجوزة (لم تُرسل)',
      actual: n(report.outbox.held), measured: true, standard: t('What would have been sent; sending is off', 'ما كان سيُرسل؛ الإرسال متوقف'), ok: null,
      facts: Object.entries(report.outbox.by_kind).map(([k, v]) => ({ label: `${k} ${n(v)}` })) }] : []),
  ] as Card[]).filter((c) => !replaced.has(c.key))] : [];

  const banner = report ? captureBanner(report.capture, isAr) : null;
  const pill = (c: Card) => (!c.measured ? <span className="lz-pill lz-none">{t('No data', 'لا بيانات')}</span>
    : c.ok === null ? null : c.ok ? <span className="lz-pill lz-ok">{t('Meets', 'ضمن المعيار')}</span> : <span className="lz-pill lz-below">{t('Below', 'دون المعيار')}</span>);
  const Row = ({ title, sub, to, action }: { title: string; sub: string; to?: string | null; action?: ReactNode }) => (
    <div className="lz-row"><span><strong>{title}</strong><small>{sub}</small></span>
      <span className="flex gap-2">{action}{to && <button type="button" className="app-secondary" onClick={() => navigate(to)} aria-label={t('Open', 'فتح')}><ArrowUpRight size={15} /></button>}</span></div>
  );
  const clientUrl = (id: string | null | undefined) => (id ? `/model/clients/${id}` : null);
  const drillBody = (key: CardKey): ReactNode => {
    if (!report) return null;
    const empty = <p>{t('Nothing behind this figure.', 'لا توجد عناصر لهذا الرقم.')}</p>;
    if (key.startsWith('rule:')) {
      const r = report.service_rules?.find((x) => `rule:${x.key}` === key);
      if (!r) return empty;
      return <>
        {r.basis && <p className="text-xs mb-2">{Object.entries(r.basis).filter(([, v]) => v > 0).map(([k, v]) => `${BASIS_LABEL[k]?.[isAr ? 1 : 0] ?? k}: ${n(v)}`).join(' · ') || ''}</p>}
        {r.signal && r.signal.clock_start === 'salesperson_requested' && <p className="text-xs mb-2">{!r.signal.configured
          ? t('The “asks for a salesperson” signal is not set: the clock starts at the first message (flagged).', 'إشارة «طلب موظف» غير مضبوطة: المهلة من أول رسالة (مُعلَّمة).')
          : !r.signal.seen_at ? t('The signal is set but has not arrived from ManyChat yet.', 'الإشارة مضبوطة ولم تصل من ManyChat بعد.') : t(`Signal arriving since ${when(r.signal.seen_at)}.`, `الإشارة تصل منذ ${when(r.signal.seen_at)}.`)}</p>}
        {dutyWords(r.duty) && <p className="text-xs mb-2">{t(`Responsible: whoever holds “${dutyWords(r.duty)}” (the owner first, then the least busy). A miss counts against the holder when the deadline passed.`, `المسؤول: من يتولى «${dutyWords(r.duty)}» (المالك أولاً ثم الأقل انشغالاً). التأخير يُحتسب على من يتولاها وقت انتهاء المهلة.`)}</p>}
        {!!r.by_person.length && <table className="lz-table mb-3"><thead><tr><th>{t('Duty holder', 'المناوب')}</th><th>{t('Total', 'الإجمالي')}</th><th>{t('Misses', 'المتأخرة')}</th></tr></thead>
          <tbody>{r.by_person.map((g) => <tr key={g.user_id ?? 'none'}><td>{person(g.user)}</td><td>{n(g.total)}</td><td>{n(g.misses)}</td></tr>)}</tbody></table>}
        {r.items.length ? r.items.map((i, k) => <Row key={(i.id ?? i.task_id ?? i.contact_id ?? '') + k} title={i.client_name ?? i.customer_phone ?? '—'}
          sub={`${RESULT_LABEL[i.result]?.[isAr ? 1 : 0] ?? i.result} · ${when(i.at)}${i.due_at ? ` · ${t('due', 'المستحق')} ${when(i.due_at)}` : ''}${i.done_at ? ` · ${t('done', 'تم')} ${when(i.done_at)}` : ''}${i.basis ? ` · ${BASIS_LABEL[i.basis]?.[isAr ? 1 : 0] ?? i.basis}` : ''} · ${i.inside ? t('in hours', 'داخل الأوقات') : t('outside hours', 'خارج الأوقات')}${i.assigned !== undefined ? ` · ${person(i.assigned)}` : ''}`}
          to={i.task_id ? `/model/followups/${i.task_id}` : clientUrl(i.client_id)} />) : empty}
        {!!r.not_measured_items?.length && <>
          <p className="text-xs font-semibold mt-3 mb-1">{t('Other new leads (not measured: not from an ad or a broadcast reply)', 'عملاء جدد آخرون (غير مقيسين: ليسوا من إعلان أو رد على بث)')}</p>
          {r.not_measured_items.map((i) => <Row key={i.task_id} title={i.client_name ?? '—'} sub={`${when(i.at)}${i.source ? ` · ${i.source}` : ''} · ${person(i.assigned)}`} to={`/model/followups/${i.task_id}`} />)}
        </>}
      </>;
    }
    const KIND: Record<string, [string, string]> = { missed: ['Missed', 'فائتة'], abandoned: ['Abandoned', 'متروكة'], missing_evidence: ['Answered, no evidence of who', 'مُجابة بلا دليل على المجيب'], open: ['Open', 'مفتوحة'], late_open: ['Late, unanswered', 'متأخرة بلا رد'], late_responded: ['Answered late', 'رُد متأخراً'] };
    switch (key) {
      case 'calls': return report.calls.items.length ? report.calls.items.map((i) => <Row key={i.id} title={i.client_name ?? i.customer_phone ?? '—'} sub={`${KIND[i.kind]![isAr ? 1 : 0]} · ${when(i.arrived_at)}${i.callback ? ` · ${t('callback', 'معاودة')}: ${i.callback}` : ''}`} to={i.task_id ? `/model/followups/${i.task_id}` : clientUrl(i.client_id)} />) : empty;
      case 'messages': return report.messages.items.length ? report.messages.items.map((i) => <Row key={i.id} title={i.client_name ?? i.customer_phone} sub={`${KIND[i.kind]![isAr ? 1 : 0]} · ${t('first message', 'أول رسالة')} ${when(i.first_arrival_at)} · ${t('due', 'المهلة')} ${when(i.due_at)}${i.minutes != null ? ` · ${i.minutes} ${t('min', 'د')}` : ''} · ${person(i.assigned)}`} to={clientUrl(i.client_id)} />) : empty;
      case 'speed': return report.speed_to_lead.items.length ? report.speed_to_lead.items.map((i) => <Row key={i.client_id} title={i.client_name ?? '—'} sub={`${t('arrived', 'وصل')} ${when(i.arrived_at)} · ${i.first_contact_at ? `${t('first contact', 'أول تواصل')} ${when(i.first_contact_at)} (${i.minutes} ${t('min', 'د')})` : t('not contacted yet', 'لم يُتواصل معه بعد')} · ${person(i.owner)}`} to={clientUrl(i.client_id)} />) : empty;
      case 'outside': return report.outside_hours.items.length ? report.outside_hours.items.map((i) => <Row key={i.kind + i.id} title={`${i.kind === 'message' ? t('Message', 'رسالة') : t('Callback', 'معاودة اتصال')} · ${i.customer_phone ?? '—'}`} sub={`${when(i.at)} · ${t('due', 'المهلة')} ${when(i.due_at)} · ${i.done_at ? `${t('done', 'تم')} ${when(i.done_at)}` : t('not done', 'لم يتم')}`} to={i.task_id ? `/model/followups/${i.task_id}` : clientUrl(i.client_id)} />) : empty;
      case 'invariant': return report.invariant.items.length ? report.invariant.items.map((i) => <Row key={i.client_id} title={i.client_name ?? '—'} sub={`${person(i.owner)} · ${t('quiet since', 'بلا نشاط منذ')} ${when(i.quiet_since)}`} to={clientUrl(i.client_id)} />) : empty;
      case 'overdue': return <>
        {!!report.overdue.by_assignee.length && <table className="lz-table mb-3"><thead><tr><th>{t('Assignee', 'المسؤول')}</th><th>{t('Overdue', 'متأخرة')}</th><th>{t('Oldest', 'الأقدم')}</th><th>{t('Escalated', 'مصعّدة')}</th></tr></thead>
          <tbody>{report.overdue.by_assignee.map((g) => <tr key={g.user_id ?? 'none'}><td>{person(g.user)}</td><td>{n(g.count)}</td><td>{Math.round(g.oldest_minutes / 60)} {t('h', 'س')}</td><td>{n(g.escalated)}</td></tr>)}</tbody></table>}
        {report.overdue.items.length ? report.overdue.items.map((i) => <Row key={i.task_id} title={i.client_name ?? i.type} sub={`${i.type} · ${t('due', 'المستحق')} ${when(i.due_at)} · ${Math.round(i.age_minutes / 60)} ${t('h late', 'س تأخير')} · ${i.state === 'escalated' ? t('escalated', 'مصعّدة') : i.state === 'assignee_notified' ? t('assignee notified', 'نُبّه المسؤول') : t('new', 'جديدة')}${i.recorded ? ` · ${t('recorded', 'مسجلة')}` : ''} · ${person(i.assignee)}`} to={`/model/followups/${i.task_id}`} />) : empty}
      </>;
      case 'health': return <>
        {report.health.channels.map((h) => <Row key={h.channel_key} title={isAr ? h.label_ar : h.label_en} sub={`${HEALTH_LABELS[h.status][isAr ? 1 : 0]}${h.last_ok_at ? ` · ${t('last good update', 'آخر تحديث')} ${when(h.last_ok_at)}` : ''}${h.error ? ` · ${h.error}` : ''}`} />)}
        {report.health.alerts.map((a) => <Row key={a.id} title={a.kind} sub={`${a.severity} · ${when(a.created_at)}`} />)}
        {!report.health.channels.length && !report.health.alerts.length && empty}
      </>;
      case 'quality': return <>
        {report.quality.pending.map((p) => <Row key={p.assignment_id} title={`${p.subject_kind === 'call' ? t('Call', 'مكالمة') : t('Conversation', 'محادثة')} · ${person(p.employee)}`} sub={`${when(p.subject_at)} · ${t('reviewer', 'المراجِع')}: ${person(p.reviewer)}`}
          action={<button type="button" className="app-button" onClick={() => { setDrill(null); setReview(p.assignment_id); }}>{t('Review', 'مراجعة')}</button>} />)}
        {report.quality.corrections.map((c) => <Row key={c.review_id} title={`${t('Open correction', 'تصحيح مفتوح')} · ${person(c.employee)}`} sub={`${when(c.reviewed_at)} · ${c.corrections}`} />)}
        {!report.quality.pending.length && !report.quality.corrections.length && empty}
      </>;
      case 'outbox': return report.outbox?.items.length ? report.outbox.items.map((i) => <Row key={i.id} title={`${i.kind} · ${i.template}`} sub={`${i.customer_phone} · ${when(i.created_at)}${i.scheduled_for ? ` · ${t('for', 'موعدها')} ${when(i.scheduled_for)}` : ''} · ${i.status}`} to={clientUrl(i.client_id)} />) : empty;
    }
  };

  return (
    <section className="lz-board" aria-label={t('Level Zero board', 'لوحة المستوى صفر')}>
      <div className="lz-head">
        <div><p className="app-eyebrow">{t('LEVEL ZERO', 'المستوى صفر')}</p><h2>{t('Standard vs actual', 'المعيار مقابل الفعلي')}</h2>
          {report && <p className="lz-mode">{report.escalation_mode === 'log_only' ? t('Escalations: log only (baseline week) — recorded, nobody notified.', 'التصعيد: تسجيل فقط (أسبوع القياس) — يُسجَّل ولا يُنبَّه أحد.') : t('Escalations: live.', 'التصعيد: مفعّل.')}</p>}</div>
        <div className="lz-ranges" role="group" aria-label={t('Date range', 'الفترة')}>
          {RANGES.map(([k, en, ar]) => <button key={k} type="button" aria-pressed={rangeKey === k} onClick={() => setRangeKey(k)}>{isAr ? ar : en}</button>)}
          {rangeKey === 'custom' && <>
            <input type="date" aria-label={t('From', 'من')} value={custom.from} max={custom.to} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
            <input type="date" aria-label={t('To', 'إلى')} value={custom.to} min={custom.from} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
          </>}
        </div>
      </div>
      {rangeKey === 'custom' && !range && <p role="alert" className="lz-banner">{t('Choose a valid date range.', 'اختر فترة صحيحة.')}</p>}
      {banner && <p role="alert" className="lz-banner">{banner}</p>}
      {error && <p role="alert" className="lz-banner">{error}</p>}
      {loading && !report && <p role="status">{t('Loading…', 'جارٍ التحميل…')}</p>}
      {report && <div className="lz-cards" aria-busy={loading}>
        {cards.map((c) => (
          <button key={c.key} type="button" className="lz-card" onClick={() => setDrill(c.key)}>
            <h3><span>{isAr ? c.ar : c.en}</span>{pill(c)}</h3>
            <span className={`lz-actual ${c.measured ? '' : 'lz-nodata'}`}>{c.actual}</span>
            <span className="lz-standard">{c.standard}</span>
            <span className="lz-facts">{c.facts.map((f, i) => <span key={i} className={`lz-fact ${f.bad ? 'lz-bad' : ''}`}>{f.label}</span>)}</span>
          </button>
        ))}
        {range && <SalesRequestsCard from={range.from} to={range.to} isAr={isAr} timeZone={tz} />}
      </div>}
      {report?.is_manager && <section className="app-panel">
        <button type="button" className="app-secondary inline-flex items-center gap-2" aria-expanded={readiness} onClick={() => setReadiness((v) => !v)}><ShieldCheck size={16} />{t('Go-live readiness and switches', 'جاهزية التفعيل والمفاتيح')}</button>
        {readiness && <div className="mt-4"><LevelZeroReadiness isAr={isAr} onChanged={() => void load()} /></div>}
      </section>}
      {drill && report && <Modal open onClose={() => setDrill(null)} title={(() => { const c = cards.find((x) => x.key === drill); return c ? (isAr ? c.ar : c.en) : ''; })()} maxWidth="max-w-3xl">
        <div className="lz-scope lz-list" dir={isAr ? 'rtl' : 'ltr'}>{drillBody(drill)}</div>
      </Modal>}
      {review && <QualityReviewForm assignmentId={review} isAr={isAr} timeZone={tz} onClose={() => setReview(null)} onSaved={() => void load()} />}
    </section>
  );
}

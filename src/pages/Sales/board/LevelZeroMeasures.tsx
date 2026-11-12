/**
 * The service measures of the manager board: Level Zero's standard vs actual,
 * from the report inside app_sales_board_performance, for the board's period
 * and scope. Every card opens the records behind it; unresolved and late cases
 * sit next to the averages. Time when contact capture was off is
 * "No data — capture off", never 100%.
 *
 * On the standard the cards are figures that open their records in the board's
 * panel (beside the grid on a computer, a sheet on a phone): LevelZeroDrill draws them.
 */
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { HEALTH_LABELS } from '@/lib/levelZero/responses';
import {
  captureBanner, meets, minutesLabel, pctLabel,
  type LevelZeroReport, type ServiceRuleCard, type UserRef,
} from '@/lib/levelZero/report';
import { hoursLabel } from '@/lib/levelZero/serviceRules';
import { DUTY_KEYS, dutyLabel } from '@/lib/levelZero/duties';
import type { DutyKey } from '@/lib/access/types';
import { alertWords, channelWords } from './alertWords';
import LevelZeroReadiness from '../components/LevelZeroReadiness';
import { BoardItem, BoardSection, Figure, Notice, useBoardWords, type Fact } from './BoardParts';
import { latin, n as count, when as at } from './boardFormat';

export type CardKey = 'calls' | 'messages' | 'speed' | 'outside' | 'invariant' | 'overdue' | 'health' | 'quality' | 'outbox' | `rule:${string}`;
// The Phase 5 cards an enabled service rule replaces on the board (the rule card measures the same work by the rule).
const REPLACED_BY: Record<ServiceRuleCard['what'], CardKey[]> = {
  message_reply: ['messages'], new_lead_first_call: ['speed'], missed_call_callback: [], inbound_call_answer: ['calls'],
};
const BASIS_LABEL: Record<string, [string, string]> = {
  salesperson_requested: ['clock from the salesperson request', 'المهلة من طلب الموظف'], human_conversation: ['in a conversation with a person', 'في محادثة مع شخص'],
  first_message: ['clock from the first message', 'المهلة من أول رسالة'], first_message_fallback: ['first message', 'أول رسالة — الإشارة غير مضبوطة أو لم تصل'],
  tap: ['Call-button tap', 'زر الاتصال'], result_time: ['result time (no tap)', 'وقت النتيجة (بلا ضغط)'], outbound_call: ['an outbound call', 'مكالمة صادرة'],
};
const RESULT_LABEL: Record<string, [string, string]> = {
  on_time: ['On time', 'في الوقت'], late: ['Late', 'متأخر'], pending: ['Pending', 'قيد الانتظار'], missed: ['Missed', 'فائتة'], missing_evidence: ['Answered, no evidence of who', 'مُجابة بلا دليل على المجيب'],
};
export interface Card { key: CardKey; en: string; ar: string; actual: string; measured: boolean; standard: string; ok: boolean | null; facts: Array<{ label: string; bad?: boolean }> }

/** Every service card of the report, as the old board computed them; only the wording's digits changed (B6.1). */
export function serviceCards(report: LevelZeroReport, isAr: boolean): Card[] {
  const person = (u: UserRef | null | undefined) => (u ? (isAr ? u.ar : u.en) : (isAr ? 'بلا مسؤول' : 'Unassigned'));
  const n = (v: number | null | undefined) => count(v ?? 0);
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const rules = (report.service_rules ?? []).filter((r) => r.enabled);
  const dutyWords = (d: string | undefined) => (d && DUTY_KEYS.includes(d as DutyKey) ? dutyLabel(d as DutyKey, isAr) : null);
  const replaced = new Set(rules.flatMap((r) => REPLACED_BY[r.what]));
  const ruleCards: Card[] = rules.map((r) => ({
    key: `rule:${r.key}` as CardKey, en: r.label_en, ar: r.label_ar,
    actual: latin(pctLabel(r.pct_on_time, r.measured, isAr)), measured: r.measured,
    standard: latin((r.target_minutes != null
      ? t(`Standard: ${r.target_pct}% within ${r.target_minutes} min · ${hoursLabel(r.hours, false)}`, `المعيار: ${r.target_pct}% خلال ${r.target_minutes} دقيقة · ${hoursLabel(r.hours, true)}`)
      : t(`Standard: ≥ ${r.target_pct}% answered by a person · ${hoursLabel(r.hours, false)}`, `المعيار: ≥ ${r.target_pct}% يرد عليها شخص · ${hoursLabel(r.hours, true)}`))
      + (dutyWords(r.duty) ? t(` · duty: ${dutyWords(r.duty)}`, ` · المهمة: ${dutyWords(r.duty)}`) : '')),
    ok: r.meets,
    facts: [
      { label: t(`${n(r.on_time)}/${n(r.total - r.pending)} on time`, `${n(r.on_time)}/${n(r.total - r.pending)} في الوقت`) },
      { label: t(`Late ${n(r.late)}`, `متأخرة ${n(r.late)}`), bad: r.late > 0 },
      ...(r.pending ? [{ label: t(`Pending ${n(r.pending)}`, `قيد الانتظار ${n(r.pending)}`) }] : []),
      r.outside.excluded ? { label: t(`Outside its hours ${n(r.outside.total)} (excluded)`, `خارج أوقاتها ${n(r.outside.total)} (مستبعدة)`) }
        : { label: t(`In hours ${n(r.inside.on_time)}/${n(r.inside.total)} · outside ${n(r.outside.on_time ?? 0)}/${n(r.outside.total)}`, `داخل الأوقات ${n(r.inside.on_time)}/${n(r.inside.total)} · خارجها ${n(r.outside.on_time ?? 0)}/${n(r.outside.total)}`) },
      ...(r.basis?.result_time ? [{ label: t(`${n(r.basis.result_time)} measured by result time (no tap)`, `${n(r.basis.result_time)} بوقت النتيجة (بلا ضغط زر الاتصال)`), bad: true }] : []),
      ...(r.apologies_held ? [{ label: t(`Apologies held ${n(r.apologies_held)} (not sent)`, `اعتذارات محجوزة ${n(r.apologies_held)} (لم تُرسل)`) }] : []),
      ...(r.by_kind ? [{ label: t(`Ads ${n(r.by_kind.ad)}`, `إعلانات ${n(r.by_kind.ad)}`) }] : []),
      ...(r.not_measured !== undefined ? [{ label: t(`Other new leads not measured: ${n(r.not_measured)}`, `عملاء جدد آخرون غير مقيسين: ${n(r.not_measured)}`) }] : []),
      ...(r.by_person.some((p) => p.misses > 0) ? [{ label: t(`Misses: ${r.by_person.filter((p) => p.misses > 0).map((p) => `${person(p.user)} ${n(p.misses)}`).join(', ')}`,
        `التأخير: ${r.by_person.filter((p) => p.misses > 0).map((p) => `${person(p.user)} ${n(p.misses)}`).join('، ')}`), bad: true }] : []),
    ],
  }));
  return [...ruleCards, ...([
    { key: 'calls', en: 'Inbound answer rate (covered hours)', ar: 'نسبة الرد على المكالمات الواردة (أوقات التغطية)',
      actual: latin(pctLabel(report.calls.rate_pct, report.calls.measured, isAr)), measured: report.calls.measured,
      standard: t(`Standard ≥ ${report.calls.target_pct}% human-answered; callbacks do not count`, `المعيار ≥ ${report.calls.target_pct}% رد بشري؛ معاودة الاتصال لا تُحتسب`),
      ok: meets(report.calls.rate_pct, report.calls.target_pct, report.calls.measured, true),
      facts: [{ label: t(`${n(report.calls.human_answered)}/${n(report.calls.total)} answered`, `${n(report.calls.human_answered)}/${n(report.calls.total)} مُجابة`) },
        { label: t(`Missed ${n(report.calls.missed)}`, `فائتة ${n(report.calls.missed)}`), bad: report.calls.missed > 0 },
        { label: t(`Abandoned ${n(report.calls.abandoned)}`, `متروكة ${n(report.calls.abandoned)}`), bad: report.calls.abandoned > 0 },
        { label: t(`Callbacks ${n(report.calls.callbacks_done)} done / ${n(report.calls.callbacks_pending)} pending`, `معاودة ${n(report.calls.callbacks_done)} تمت / ${n(report.calls.callbacks_pending)} معلقة`), bad: report.calls.callbacks_pending > 0 },
        { label: t(`Missing evidence ${n(report.calls.missing_evidence)}`, `بلا دليل ${n(report.calls.missing_evidence)}`), bad: report.calls.missing_evidence > 0 },
        { label: t(`Outside coverage ${n(report.calls.outside_coverage)} (excluded)`, `خارج التغطية ${n(report.calls.outside_coverage)} (مستبعدة)`) }] },
    { key: 'messages', en: 'Message response', ar: 'الرد على الرسائل',
      actual: latin(pctLabel(report.messages.pct_on_time, report.messages.measured, isAr)), measured: report.messages.measured,
      standard: t(`Standard: replied within ${report.messages.target_minutes} min of the oldest message`, `المعيار: الرد خلال ${report.messages.target_minutes} دقائق من أقدم رسالة`),
      ok: meets(report.messages.pct_on_time, 100, report.messages.measured, true),
      facts: [{ label: latin(t(`Median ${minutesLabel(report.messages.median_minutes, report.messages.measured, false)}`, `الوسيط ${minutesLabel(report.messages.median_minutes, report.messages.measured, true)}`)) },
        { label: t(`Open ${n(report.messages.open)}`, `مفتوحة ${n(report.messages.open)}`) },
        { label: t(`Late, unanswered ${n(report.messages.late_open)}`, `متأخرة بلا رد ${n(report.messages.late_open)}`), bad: report.messages.late_open > 0 },
        { label: t(`Answered late ${n(report.messages.late_responded)}`, `رُد متأخراً ${n(report.messages.late_responded)}`), bad: report.messages.late_responded > 0 }] },
    { key: 'speed', en: 'Speed to lead', ar: 'سرعة التواصل مع العميل الجديد',
      actual: latin(minutesLabel(report.speed_to_lead.median_minutes, report.speed_to_lead.measured, isAr)), measured: report.speed_to_lead.measured,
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
  ] as Card[]).filter((c) => !replaced.has(c.key))];
}

const factsOf = (c: Card): Fact[] => c.facts.map((f, i) => ({ key: String(i), label: f.label, late: f.bad }));

export default function LevelZeroMeasures({ report, selected, onOpen, onReload }: {
  report: LevelZeroReport; selected: CardKey | null; onOpen: (key: CardKey, title: string) => void; onReload: () => void;
}) {
  const { isAr, t } = useBoardWords();
  const [readiness, setReadiness] = useState(false);
  const cards = serviceCards(report, isAr);
  const banner = captureBanner(report.capture, isAr);
  return (
    <BoardSection title={t('Service: standard vs actual', 'الخدمة: المعيار مقابل الفعلي')} label={t('Service measures', 'مؤشرات الخدمة')}
      meta={report.escalation_mode === 'log_only' ? t('Escalations: log only (baseline week) — recorded, nobody notified.', 'التصعيد: تسجيل فقط (أسبوع القياس) — يُسجَّل ولا يُنبَّه أحد.') : t('Escalations: live.', 'التصعيد: مفعّل.')}>
      {banner && <Notice role="alert">{latin(banner)}</Notice>}
      <div className="board__figures">
        {cards.map((c) => <Figure key={c.key} t={t} label={isAr ? c.ar : c.en} value={c.actual} measured={c.measured} note={c.standard}
          verdict={!c.measured ? 'none' : c.ok} facts={factsOf(c)} pressed={selected === c.key} onClick={() => onOpen(c.key, isAr ? c.ar : c.en)} />)}
      </div>
      {report.is_manager && <div className="board__section">
        <span className="board__wrap"><Button tone="secondary" icon={<ShieldCheck aria-hidden="true" />} aria-expanded={readiness} onClick={() => setReadiness((v) => !v)}>{t('Go-live readiness and switches', 'جاهزية التفعيل والمفاتيح')}</Button></span>
        {readiness && <div className="board__card"><LevelZeroReadiness isAr={isAr} onChanged={onReload} /></div>}
      </div>}
    </BoardSection>
  );
}

/** The records behind one service card, as the old drill listed them. */
export function LevelZeroDrill({ report, cardKey, onReview }: { report: LevelZeroReport; cardKey: CardKey; onReview: (assignmentId: string) => void }) {
  const { isAr, t } = useBoardWords();
  const navigate = useNavigate();
  const tz = report.timezone;
  const when = (iso: string | null | undefined) => at(iso, tz, isAr);
  const person = (u: UserRef | null | undefined) => (u ? (isAr ? u.ar : u.en) : t('Unassigned', 'بلا مسؤول'));
  const n = (v: number | null | undefined) => count(v ?? 0);
  const dutyWords = (d: string | undefined) => (d && DUTY_KEYS.includes(d as DutyKey) ? dutyLabel(d as DutyKey, isAr) : null);
  const open = t('Open', 'فتح');
  const Row = ({ title, sub, owner, to, action, late }: { title: string; sub: string; owner?: string; to?: string | null; action?: ReactNode; late?: boolean }) => (
    <BoardItem title={<span dir="auto">{title}</span>} reason={sub} ownerLabel={t('Owner', 'المسؤول')} owner={owner} late={late}
      actions={(action || to) ? <>{action}{to && <Button tone="secondary" icon={<ArrowUpRight aria-hidden="true" />} onClick={() => navigate(to)}>{open}</Button>}</> : undefined} />
  );
  const clientUrl = (id: string | null | undefined) => (id ? `/model/clients/${id}` : null);
  const empty = <p className="board__meta">{t('Nothing behind this figure.', 'لا توجد عناصر لهذا الرقم.')}</p>;
  const list = (rows: ReactNode[]) => (rows.length ? <ul className="board__items">{rows}</ul> : empty);
  const Table = ({ head, rows }: { head: string[]; rows: ReactNode[][] }) => (
    <div className="board__table-scroll"><table className="board__table"><thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>
  );
  const KIND: Record<string, [string, string]> = { missed: ['Missed', 'فائتة'], abandoned: ['Abandoned', 'متروكة'], missing_evidence: ['Answered, no evidence of who', 'مُجابة بلا دليل على المجيب'], open: ['Open', 'مفتوحة'], late_open: ['Late, unanswered', 'متأخرة بلا رد'], late_responded: ['Answered late', 'رُد متأخراً'] };
  const kind = (k: string) => KIND[k]?.[isAr ? 1 : 0] ?? k;
  const lateKinds = new Set(['missed', 'abandoned', 'late_open', 'late_responded', 'late']);

  if (cardKey.startsWith('rule:')) {
    const r = report.service_rules?.find((x) => `rule:${x.key}` === cardKey);
    if (!r) return empty;
    return <>
      {r.basis && <p className="board__meta">{Object.entries(r.basis).filter(([, v]) => v > 0).map(([k, v]) => `${BASIS_LABEL[k]?.[isAr ? 1 : 0] ?? k}: ${n(v)}`).join(' · ')}</p>}
      {dutyWords(r.duty) && <p className="board__meta">{t(`Responsible: whoever holds “${dutyWords(r.duty)}” (the owner first, then the least busy). A miss counts against the holder when the deadline passed.`, `المسؤول: من يتولى «${dutyWords(r.duty)}» (المالك أولاً ثم الأقل انشغالاً). التأخير يُحتسب على من يتولاها وقت انتهاء المهلة.`)}</p>}
      {!!r.by_person.length && <Table head={[t('Duty holder', 'المناوب'), t('Total', 'الإجمالي'), t('Misses', 'المتأخرة')]} rows={r.by_person.map((g) => [person(g.user), <bdi key="t">{n(g.total)}</bdi>, <bdi key="m">{n(g.misses)}</bdi>])} />}
      {list(r.items.map((i, k) => <Row key={(i.id ?? i.task_id ?? i.contact_id ?? '') + k} title={i.client_name ?? i.customer_phone ?? '—'} late={lateKinds.has(i.result)}
        owner={i.assigned !== undefined ? person(i.assigned) : undefined}
        sub={`${RESULT_LABEL[i.result]?.[isAr ? 1 : 0] ?? i.result} · ${when(i.at)}${i.due_at ? ` · ${t('due', 'المستحق')} ${when(i.due_at)}` : ''}${i.done_at ? ` · ${t('done', 'تم')} ${when(i.done_at)}` : ''}${i.basis ? ` · ${BASIS_LABEL[i.basis]?.[isAr ? 1 : 0] ?? i.basis}` : ''} · ${i.inside ? t('in hours', 'داخل الأوقات') : t('outside hours', 'خارج الأوقات')}`}
        to={i.task_id ? `/model/followups/${i.task_id}` : clientUrl(i.client_id)} />))}
      {!!r.not_measured_items?.length && <>
        <h3 className="board__panel-kicker">{t('Other new leads (not measured: not from an ad)', 'عملاء جدد آخرون (غير مقيسين: ليسوا من إعلان)')}</h3>
        <ul className="board__items">{r.not_measured_items.map((i) => <Row key={i.task_id} title={i.client_name ?? '—'} owner={person(i.assigned)} sub={`${when(i.at)}${i.source ? ` · ${i.source}` : ''}`} to={`/model/followups/${i.task_id}`} />)}</ul>
      </>}
    </>;
  }
  switch (cardKey) {
    case 'calls': return list(report.calls.items.map((i) => <Row key={i.id} title={i.client_name ?? i.customer_phone ?? '—'} late={lateKinds.has(i.kind)} sub={`${kind(i.kind)} · ${when(i.arrived_at)}${i.callback ? ` · ${t('callback', 'معاودة')}: ${i.callback}` : ''}`} to={i.task_id ? `/model/followups/${i.task_id}` : clientUrl(i.client_id)} />));
    case 'messages': return list(report.messages.items.map((i) => <Row key={i.id} title={i.client_name ?? i.customer_phone} late={lateKinds.has(i.kind)} owner={person(i.assigned)} sub={`${kind(i.kind)} · ${t('first message', 'أول رسالة')} ${when(i.first_arrival_at)} · ${t('due', 'المهلة')} ${when(i.due_at)}${i.minutes != null ? ` · ${n(i.minutes)} ${t('min', 'د')}` : ''}`} to={clientUrl(i.client_id)} />));
    case 'speed': return list(report.speed_to_lead.items.map((i) => <Row key={i.client_id} title={i.client_name ?? '—'} owner={person(i.owner)} sub={`${t('arrived', 'وصل')} ${when(i.arrived_at)} · ${i.first_contact_at ? `${t('first contact', 'أول تواصل')} ${when(i.first_contact_at)} (${n(i.minutes)} ${t('min', 'د')})` : t('not contacted yet', 'لم يُتواصل معه بعد')}`} to={clientUrl(i.client_id)} />));
    case 'outside': return list(report.outside_hours.items.map((i) => <Row key={i.kind + i.id} title={`${i.kind === 'message' ? t('Message', 'رسالة') : t('Callback', 'معاودة اتصال')} · ${i.customer_phone ?? '—'}`} sub={`${when(i.at)} · ${t('due', 'المهلة')} ${when(i.due_at)} · ${i.done_at ? `${t('done', 'تم')} ${when(i.done_at)}` : t('not done', 'لم يتم')}`} to={i.task_id ? `/model/followups/${i.task_id}` : clientUrl(i.client_id)} />));
    case 'invariant': return list(report.invariant.items.map((i) => <Row key={i.client_id} title={i.client_name ?? '—'} owner={person(i.owner)} sub={`${t('quiet since', 'بلا نشاط منذ')} ${when(i.quiet_since)}`} to={clientUrl(i.client_id)} />));
    case 'overdue': return <>
      {!!report.overdue.by_assignee.length && <Table head={[t('Assignee', 'المسؤول'), t('Overdue', 'متأخرة'), t('Oldest', 'الأقدم'), t('Escalated', 'مصعّدة')]}
        rows={report.overdue.by_assignee.map((g) => [person(g.user), <bdi key="c">{n(g.count)}</bdi>, <bdi key="o">{n(Math.round(g.oldest_minutes / 60))} {t('h', 'س')}</bdi>, <bdi key="e">{n(g.escalated)}</bdi>])} />}
      {list(report.overdue.items.map((i) => <Row key={i.task_id} late title={i.client_name ?? i.type} owner={person(i.assignee)} sub={`${i.type} · ${t('due', 'المستحق')} ${when(i.due_at)} · ${n(Math.round(i.age_minutes / 60))} ${t('h late', 'س تأخير')} · ${i.state === 'escalated' ? t('escalated', 'مصعّدة') : i.state === 'assignee_notified' ? t('assignee notified', 'نُبّه المسؤول') : t('new', 'جديدة')}${i.recorded ? ` · ${t('recorded', 'مسجلة')}` : ''}`} to={`/model/followups/${i.task_id}`} />))}
    </>;
    case 'health': return list([
      ...report.health.channels.map((h) => <Row key={h.channel_key} title={isAr ? h.label_ar : h.label_en} late={h.enabled && h.status !== 'ok'} sub={`${HEALTH_LABELS[h.status][isAr ? 1 : 0]}${h.last_ok_at ? ` · ${t('last good update', 'آخر تحديث')} ${when(h.last_ok_at)}` : ''}${h.enabled && h.status !== 'ok' ? ` · ${channelWords(h.status, isAr, false).what}` : ''}`} />),
      ...report.health.alerts.map((a) => { const w = alertWords(a.kind, isAr, a.detail); return <Row key={a.id} title={w.what} sub={`${w.todo} · ${when(a.created_at)}`} to={w.link?.to ?? null} />; }),
    ]);
    case 'quality': return list([
      ...report.quality.pending.map((p) => <Row key={p.assignment_id} title={`${p.subject_kind === 'call' ? t('Call', 'مكالمة') : t('Conversation', 'محادثة')} · ${person(p.employee)}`} owner={person(p.reviewer)}
        sub={`${when(p.subject_at)} · ${t('reviewer', 'المراجِع')}: ${person(p.reviewer)}`} action={<Button tone="secondary" onClick={() => onReview(p.assignment_id)}>{t('Review', 'مراجعة')}</Button>} />),
      ...report.quality.corrections.map((c) => <Row key={c.review_id} title={`${t('Open correction', 'تصحيح مفتوح')} · ${person(c.employee)}`} owner={person(c.employee)} sub={`${when(c.reviewed_at)} · ${c.corrections}`} />),
    ]);
    case 'outbox': return list((report.outbox?.items ?? []).map((i) => <Row key={i.id} title={`${i.kind} · ${i.template}`} sub={`${i.customer_phone} · ${when(i.created_at)}${i.scheduled_for ? ` · ${t('for', 'موعدها')} ${when(i.scheduled_for)}` : ''} · ${i.status}`} to={clientUrl(i.client_id)} />));
    default: return empty;
  }
}

/**
 * "How sales is going" (board.performance.view), for the board's period: the pipeline in unique
 * clients, the outcomes against their targets, Level Zero's service measures and one row per
 * salesperson. Every number opens the rows behind it, with the same scope, period and definition
 * (app_sales_board_drill, migration 20261103300400; Nuzul audit R01): a pipeline figure opens its
 * unique clients, a rate opens its denominator with each row's result, a salesperson's cell opens
 * that person's rows, and the previous period opens the previous period's rows. Everything comes
 * from app_sales_board_performance; this file computes no number. What was not measured reads
 * "No data". The salesperson's service misses open that person's view, where each service card
 * lists its cases.
 *
 * On the standard (L3.3): on a computer the salespeople and their stages are a grid whose every cell
 * is a button, and what a cell or a figure opens is listed beside the grid; on a phone the same
 * people are one list, late on service first (L3.2), and a list opens as a sheet.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { FilterChip, StatusChip } from '@/components/ui/standard/Chips';
import { FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { Num } from '@/components/ui/standard/Num';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { meets } from '@/lib/levelZero/report';
import { loadDrill, loadPerformance, type DrillRow, type Measure, type Outcomes, type Performance, type PipelineStage } from '@/lib/salesBoard/client';
import { bucketLabel, BUCKET_ORDER, rowStatusLabel, stageDrill, STAGE_TITLE } from '@/lib/salesBoard/labels';
import QualityReviewForm from '../components/QualityReviewForm';
import LevelZeroMeasures, { LevelZeroDrill, serviceCards, type CardKey } from './LevelZeroMeasures';
import { BoardItem, BoardSection, DetailPanel, Figure, Notice, useBoardWords, type Verdict } from './BoardParts';
import { day, latin, n, when } from './boardFormat';

interface Props { from: string; to: string; person: string | null; version: number; onPickPerson: (id: string) => void; onLoading: (v: boolean) => void; onReload: () => void }
/** One list a figure opens: its key, its label and the figure it must match, now and in the previous period. */
interface Chip { key: string; label: string; value: number | null; previous?: number | null }
interface Open { title: string; chips: Chip[]; person: string | null; note?: string; kicker?: string }
type Selection = { id: string; kind: 'drill'; open: Open } | { id: string; kind: 'service'; key: CardKey; title: string };
const rateText = (pct: number | null | undefined, done: number, total: number, isAr: boolean) => {
  if (pct === null || pct === undefined || total === 0) return isAr ? 'لا توجد بيانات' : 'No data';
  if (total < 10) return isAr ? `${n(done)} من ${n(total)}` : `${n(done)} of ${n(total)}`;
  return `${n(pct)}%`;
};
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function PerformanceZone({ from, to, person, version, onPickPerson, onLoading, onReload }: Props) {
  const { isAr, t } = useBoardWords();
  const narrow = useNarrowScreen();
  const [p, setP] = useState<Performance | null>(null);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [review, setReview] = useState<string | null>(null);
  const [allPeople, setAllPeople] = useState(false);
  const failed = (e: unknown) => setFailure((f) => ({ message: t(`The figures did not load: ${message(e)}. Nothing changed. Press “Try again”.`, `لم تُحمّل الأرقام: ${message(e)}. لم يتغير شيء. اضغط «إعادة المحاولة».`), attempt: (f?.attempt ?? 0) + 1 }));
  useEffect(() => {
    let cancelled = false;
    onLoading(true);
    void loadPerformance(from, to, person).then((r) => { if (!cancelled) { setP(r); setFailure(null); } })
      .catch((e) => { if (!cancelled) failed(e); })
      .finally(() => { if (!cancelled) onLoading(false); });
    return () => { cancelled = true; };
  }, [from, to, person, version]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSelection(null); }, [from, to, person]);
  const retry = async () => { const r = await loadPerformance(from, to, person); setP(r); setFailure(null); };
  const title = t('How sales is going', 'كيف تسير المبيعات');
  if (failure && !p) return <BoardSection title={title}><FailedState message={failure.message} attempt={failure.attempt} onRetry={retry} /></BoardSection>;
  if (!p) return <BoardSection title={title}><LoadingShapes variant="cards" label={t('Loading the figures', 'جارٍ تحميل الأرقام')} /></BoardSection>;

  const o = p.outcomes; const b = p.previous_outcomes;
  const target = (m: string) => p.targets[m] ?? null;
  const verdict = (v: boolean | null): Verdict => v;
  // The lists each outcome opens; the first is the figure on the card.
  const chips = (pick: (x: Outcomes) => Array<[key: string, label: string, value: number]>): Chip[] =>
    pick(o).map(([key, label, value], i) => ({ key, label, value, previous: pick(b)[i]?.[2] ?? null }));
  const rows: Array<{ key: string; label: string; value: string; note: string; ok: boolean | null; chips: Chip[]; drillNote?: string }> = [
    { key: 'leads_called', label: t('New leads called', 'عملاء جدد تم الاتصال بهم'), value: n(o.leads_called), note: t(`of ${n(o.new_leads)} new leads`, `من ${n(o.new_leads)} عميل جديد`), ok: null,
      chips: chips((x) => [['lead_called', t('Called', 'تم الاتصال بهم'), x.leads_called], ['new_lead', t('New leads', 'عملاء جدد'), x.new_leads]]) },
    { key: 'appointments', label: t('Appointments booked', 'مواعيد محجوزة'), value: n(o.appointments), note: outcomeNote(target('appointments'), b.appointments, isAr), ok: meets(o.appointments, target('appointments') ?? NaN, target('appointments') !== null, true),
      chips: chips((x) => [['appointment', t('Booked', 'محجوزة'), x.appointments], ['appointment:cancelled', t('Cancelled since', 'أُلغيت لاحقاً'), x.appointments_cancelled]]) },
    { key: 'visits', label: t('Visits', 'زيارات'), value: n(o.visits), note: outcomeNote(target('visits'), b.visits, isAr), ok: meets(o.visits, target('visits') ?? NaN, target('visits') !== null, true),
      chips: chips((x) => [['visit', t('Visits', 'زيارات'), x.visits]]) },
    { key: 'attendance', label: t('Visit attendance', 'حضور المواعيد'), value: rateText(o.attendance.pct, o.attendance.attended, o.attendance.decided, isAr),
      note: t(`Target ${target('attendance') ?? '—'}% · no-show ${n(o.attendance.no_show)} · awaiting ${n(o.attendance.awaiting)}`, `الهدف ${target('attendance') ?? '—'}% · لم يحضر ${n(o.attendance.no_show)} · بانتظار النتيجة ${n(o.attendance.awaiting)}`),
      ok: o.attendance.pct === null ? null : meets(o.attendance.pct, target('attendance') ?? NaN, target('attendance') !== null, true),
      drillNote: t('The rate is attended out of attended and no-show; appointments still awaiting a result are not in it.', 'النسبة: من حضر من بين من حضر ومن لم يحضر؛ المواعيد التي تنتظر نتيجة ليست منها.'),
      chips: chips((x) => [['attendance:decided', t('Attended or no-show', 'حضر أو لم يحضر'), x.attendance.decided], ['attendance:attended', t('Attended', 'حضر'), x.attendance.attended],
        ['attendance:no_show', t('No-show', 'لم يحضر'), x.attendance.no_show], ['attendance:awaiting', t('Awaiting the result', 'بانتظار النتيجة'), x.attendance.awaiting], ['attendance', t('All due', 'كل المستحقة'), x.attendance.due]]) },
    { key: 'reservations', label: t('Reservations confirmed', 'حجوزات مؤكدة'), value: n(o.reservations), note: `${outcomeNote(target('reservations'), b.reservations, isAr)} · ${t(`requested ${n(o.reservations_requested)}`, `طلبات ${n(o.reservations_requested)}`)}`, ok: meets(o.reservations, target('reservations') ?? NaN, target('reservations') !== null, true),
      chips: chips((x) => [['reservation', t('Confirmed', 'مؤكدة'), x.reservations], ['reservation_requested', t('Requested', 'طلبات'), x.reservations_requested]]) },
    { key: 'sales', label: t('Sales', 'مبيعات'), value: n(o.sales), note: outcomeNote(target('sales'), b.sales, isAr), ok: meets(o.sales, target('sales') ?? NaN, target('sales') !== null, true),
      chips: chips((x) => [['sale', t('Sales', 'مبيعات'), x.sales]]) },
    { key: 'tasks', label: t('Tasks done on their day', 'مهام أُنجزت في يومها'), value: rateText(o.tasks.pct, o.tasks.on_time, o.tasks.counted, isAr),
      note: t(`Target ${target('tasks_on_time') ?? '—'}% · late ${n(o.tasks.late)} · not done ${n(o.tasks.not_done)}`, `الهدف ${target('tasks_on_time') ?? '—'}% · متأخرة ${n(o.tasks.late)} · لم تُنجز ${n(o.tasks.not_done)}`),
      ok: o.tasks.pct === null ? null : meets(o.tasks.pct, target('tasks_on_time') ?? NaN, target('tasks_on_time') !== null, true),
      drillNote: t('The rate is done on its day out of on time, late and not done; tasks still due today are not in it.', 'النسبة: ما أُنجز في يومه من بين ما أُنجز في يومه أو متأخراً أو لم يُنجز؛ مهام اليوم التي لم يمضِ يومها ليست منها.'),
      chips: chips((x) => [['task_due:counted', t('Counted', 'المحسوبة'), x.tasks.counted], ['task_due:on_time', t('On their day', 'في يومها'), x.tasks.on_time], ['task_due:late', t('Late', 'متأخرة'), x.tasks.late],
        ['task_due:not_done', t('Not done', 'لم تُنجز'), x.tasks.not_done], ['task_due:pending', t('Still due today', 'مستحقة اليوم'), x.tasks.pending], ['task_due', t('All due', 'كل المستحقة'), x.tasks.due]]) },
    { key: 'ahead', label: t('Appointments ahead', 'مواعيد قادمة'), value: n(p.open_work.appointments_ahead), note: t('Right now', 'الآن'), ok: null,
      chips: [{ key: 'appointments_ahead', label: t('Ahead', 'قادمة'), value: p.open_work.appointments_ahead }] },
    ...(p.scope === 'all' && !p.person ? [{ key: 'unassigned', label: t('Tasks with no one assigned', 'مهام بلا مسؤول'), value: n(p.open_work.unassigned_tasks), note: t('Right now · should be zero', 'الآن · يجب أن تكون صفراً'), ok: p.open_work.unassigned_tasks === 0,
      chips: [{ key: 'unassigned_tasks', label: t('Unassigned', 'بلا مسؤول'), value: p.open_work.unassigned_tasks }] }] : []),
  ];
  const stageChips = (s: PipelineStage): Chip[] => [
    { key: stageDrill(s.key), label: t('Clients', 'العملاء'), value: s.clients },
    ...(p.pipeline.findIndex((x) => x.key === s.key) < p.pipeline.length - 1 ? [{ key: stageDrill(s.key, { moved: true }), label: t('Reached the next stage', 'وصلوا للمرحلة التالية'), value: s.moved_on }] : []),
    ...BUCKET_ORDER.filter((k) => s.where_now[k]).map((k) => ({ key: stageDrill(s.key, { now: k }), label: `${t('Now', 'الآن')}: ${bucketLabel(k, isAr)}`, value: s.where_now[k] ?? 0 })),
  ];
  const pick = (id: string, open: Open) => setSelection((cur) => (cur?.id === id && !narrow ? null : { id, kind: 'drill', open }));
  const openStage = (s: PipelineStage, moved = false) => {
    const all = stageChips(s);
    pick(`stage:${s.key}${moved ? ':moved' : ''}`, { title: STAGE_TITLE[s.key][isAr ? 1 : 0], kicker: t('Pipeline', 'مسار البيع'), person, chips: moved ? [all[1]!, ...all.filter((_, i) => i !== 1)] : all,
      note: t('One row per client: their first event of this stage in the period.', 'صف لكل عميل: أول حدث له في هذه المرحلة خلال الفترة.') });
  };
  // A salesperson's cell opens that person's rows.
  const personName = (u: PersonRowUser) => (isAr ? u.ar : u.en);
  const personOpen = (user: PersonRowUser, label: string, key: string, value: number | null) =>
    pick(`cell:${user.id}:${key}`, { title: `${label} · ${personName(user)}`, kicker: personName(user), person: user.id, chips: [{ key, label, value }] });
  const selectedId = selection?.id ?? null;
  const columns: Array<[key: string, label: string, pick: (r: Performance['people'][number]) => Measure]> = [
    ['new_lead', t('New leads', 'عملاء جدد'), (r) => r.new_leads], ['appointment', t('Appointments', 'مواعيد'), (r) => r.appointments], ['visit', t('Visits', 'زيارات'), (r) => r.visits],
    ['reservation', t('Reservations', 'حجوزات'), (r) => r.reservations], ['sale', t('Sales', 'مبيعات'), (r) => r.sales],
  ];
  const tasksLabel = t('Tasks on their day', 'مهام في يومها');
  const lateLabel = t('Late on service', 'تأخر في الخدمة');
  const openPersonView = t('Opens this person\'s view, where each service card lists its cases', 'يفتح عرض هذا الموظف، وفيه حالات كل بطاقة خدمة');
  // L3.2: on a phone the people are one list, late on service first.
  // L3.2 / MB-BW-3: on a phone, the people late on service first; the rest wait behind «كل الموظفين (N)».
  const lateFirst = [...p.people].sort((x, y) => (y.service_misses > 0 ? 1 : 0) - (x.service_misses > 0 ? 1 : 0));
  const people = narrow ? (allPeople ? lateFirst : lateFirst.filter((r) => r.service_misses > 0)) : p.people;
  const cellButton = (r: Performance['people'][number], key: string, label: string, m: Measure, pct = false) => (
    <button key={key} type="button" className="board__cell" aria-pressed={selectedId === `cell:${r.user.id}:${key}`}
      aria-label={`${label} · ${personName(r.user)}: ${m.value === null ? '—' : n(m.value)}${pct ? '%' : ''}${m.target !== null ? ` / ${n(m.target)}${pct ? '%' : ''}` : ''}`}
      onClick={() => personOpen(r.user, label, key === 'tasks' ? 'task_due:counted' : key, key === 'tasks' ? null : m.value)}>
      <Cell m={m} pct={pct} t={t} />
      {narrow && <small>{label}</small>}
    </button>
  );
  const missesButton = (r: Performance['people'][number]) => (
    <button type="button" className={`board__cell${r.service_misses > 0 ? ' board__cell--late' : ''}`} title={openPersonView}
      aria-label={`${lateLabel} · ${personName(r.user)}: ${n(r.service_misses)}`} onClick={() => onPickPerson(r.user.id)}>
      <Num>{n(r.service_misses)}</Num>
      {narrow && <small>{lateLabel}</small>}
    </button>
  );

  const grid = p.people.length > 0 && (narrow
    ? <BoardSection title={t('By salesperson', 'حسب الموظف')} label={t('By salesperson', 'حسب الموظف')}>
      <ul className="board__items">{people.map((r) => <BoardItem key={r.user.id} late={r.service_misses > 0}
        title={<button type="button" className="board__person" onClick={() => onPickPerson(r.user.id)}>{personName(r.user)}</button>}
        ownerLabel={t('Salesperson', 'الموظف')}
        facts={r.service_misses > 0 ? [{ key: 'late', late: true, label: `${lateLabel}: ${n(r.service_misses)}` }] : []}
        actions={<div className="board__metrics">
          {columns.map(([key, label, get]) => cellButton(r, key, label, get(r)))}
          {r.tasks_on_time.value === null ? null : cellButton(r, 'tasks', tasksLabel, r.tasks_on_time, true)}
          {missesButton(r)}
        </div>} />)}</ul>
      {!allPeople && people.length < p.people.length && <Button tone="secondary" fullWidth onClick={() => setAllPeople(true)}>{t(`All salespeople (${n(p.people.length)})`, `كل الموظفين (${n(p.people.length)})`)}</Button>}
    </BoardSection>
    : <BoardSection title={t('By salesperson', 'حسب الموظف')} label={t('By salesperson', 'حسب الموظف')} meta={t('Every cell opens its clients beside the grid.', 'كل خانة تعرض عملاءها بجانب الجدول.')}>
      <div className="board__grid-scroll">
        <table className="board__grid">
          <thead><tr><th scope="col">{t('Salesperson', 'الموظف')}</th>{columns.map(([key, label]) => <th key={key} scope="col">{label}</th>)}<th scope="col">{tasksLabel}</th><th scope="col">{lateLabel}</th></tr></thead>
          <tbody>{p.people.map((r) => <tr key={r.user.id}>
            <th scope="row"><button type="button" className="board__person" onClick={() => onPickPerson(r.user.id)}>{personName(r.user)}</button></th>
            {columns.map(([key, label, get]) => <td key={key}>{cellButton(r, key, label, get(r))}</td>)}
            <td>{r.tasks_on_time.value === null ? <span className="board__cell board__cell--plain">{t('No data', 'لا بيانات')}</span> : cellButton(r, 'tasks', tasksLabel, r.tasks_on_time, true)}</td>
            <td>{missesButton(r)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </BoardSection>);

  const services = serviceCards(p.report, isAr);
  const panelTitle = selection?.kind === 'drill' ? selection.open.title : selection?.kind === 'service' ? selection.title : '';
  const main = (
    <div className="board__main">
      {p.person && <Notice>{t(`Showing ${p.person.en}, against their own targets.`, `المعروض: ${p.person.ar}، مقابل أهدافه.`)}</Notice>}
      <BoardSection title={t('Pipeline, in unique clients', 'مسار البيع، بعملاء فريدين')} label={t('Pipeline in unique clients', 'مسار البيع بعملاء فريدين')}>
        <div className="board__figures">
          {p.pipeline.map((s, i) => <div key={s.key} className="board__section">
            <Figure t={t} label={STAGE_TITLE[s.key][isAr ? 1 : 0]} value={n(s.clients)} pressed={selectedId === `stage:${s.key}`} onClick={() => openStage(s)} />
            {p.show_cohort && p.pipeline[i + 1] && s.clients > 0 && <Button tone="quiet" aria-pressed={selectedId === `stage:${s.key}:moved`} onClick={() => openStage(s, true)}>
              {t(`${n(s.moved_on)} of ${n(s.clients)} reached the next stage`, `${n(s.moved_on)} من ${n(s.clients)} وصلوا للمرحلة التالية`)}</Button>}
          </div>)}
        </div>
        {!p.show_cohort && <p className="board__meta">{t('Conversion shows for periods of 28 days or more: short periods swing on one client.', 'نسب التحويل تظهر للفترات من 28 يوماً فأكثر: الفترات القصيرة تتأرجح بعميل واحد.')}</p>}
      </BoardSection>
      <BoardSection title={t('Outcomes against the targets', 'النتائج مقابل الأهداف')} label={t('Outcomes', 'النتائج')}>
        <div className="board__figures">
          {rows.map((r) => <Figure key={r.key} t={t} target label={r.label} value={r.value} note={r.note} verdict={verdict(r.ok)} pressed={selectedId === `outcome:${r.key}`}
            onClick={() => pick(`outcome:${r.key}`, { title: r.label, kicker: t('Outcomes', 'النتائج'), person, chips: r.chips, note: r.drillNote })} />)}
        </div>
      </BoardSection>
      <LevelZeroMeasures report={p.report} selected={selection?.kind === 'service' ? selection.key : null} onReload={onReload}
        onOpen={(key, cardTitle) => setSelection((cur) => (cur?.id === `service:${key}` && !narrow ? null : { id: `service:${key}`, kind: 'service', key, title: cardTitle }))} />
      {grid}
    </div>
  );
  const panel = (
    <DetailPanel open={!!selection} title={panelTitle} kicker={selection?.kind === 'drill' ? selection.open.kicker : t('Service', 'الخدمة')} onClose={() => setSelection(null)}
      closeLabel={t('Close the list', 'إغلاق القائمة')} emptyText={t('Choose a cell or a figure to see the clients behind it here.', 'اختر خانة أو رقماً لترى العملاء خلفه هنا.')}>
      {selection?.kind === 'drill' && <DrillList key={selection.id} open={selection.open} from={from} to={to} previous={p.previous} timeZone={p.timezone} />}
      {selection?.kind === 'service' && services.some((c) => c.key === selection.key) && <LevelZeroDrill report={p.report} cardKey={selection.key}
        onReview={(id) => { if (narrow) setSelection(null); setReview(id); }} />}
    </DetailPanel>
  );
  return (
    <>
      {/* UI-SI-06: on a computer the grid has the full width; the list opens beside it only once a cell or figure is chosen. */}
      {narrow ? <>{main}{panel}</> : <div className={`board__split${selection ? '' : ' board__split--full'}`}>{main}{selection && panel}</div>}
      {review && <QualityReviewForm assignmentId={review} isAr={isAr} timeZone={p.report.timezone} onClose={() => setReview(null)} onSaved={onReload} />}
    </>
  );
}
type PersonRowUser = Performance['people'][number]['user'];

function outcomeNote(target: number | null, before: number, isAr: boolean): string {
  const prev = n(before);
  if (target === null) return isAr ? `الفترة السابقة ${prev}` : `Previous period ${prev}`;
  return isAr ? `الهدف ${n(target)} · الفترة السابقة ${prev}` : `Target ${n(target)} · previous period ${prev}`;
}

/** A cell's value and its target; below target is said in words, not in red (red is only for late, B1.6). */
function Cell({ m, pct = false, t }: { m: Measure; pct?: boolean; t: (en: string, ar: string) => string }) {
  const below = m.target !== null && m.value !== null && m.value < m.target;
  const sign = pct ? '%' : '';
  return <>
    <bdi dir="ltr">{m.value === null ? '—' : n(m.value)}{sign}{m.target !== null ? <small> / {n(m.target)}{sign}</small> : null}</bdi>
    {below && <small>{t('Below target', 'دون الهدف')}</small>}
  </>;
}

/**
 * The rows behind a figure. Each chip is one of the figure's lists with the number it must match;
 * the previous period opens the previous period's rows with the same definition and scope. If a
 * list ever disagrees with its figure, the panel says so rather than hiding it.
 */
function DrillList({ open, from, to, previous, timeZone }: { open: Open; from: string; to: string; previous: { from: string; to: string }; timeZone: string }) {
  const { isAr, t } = useBoardWords();
  const navigate = useNavigate();
  const [chip, setChip] = useState(0);
  const [past, setPast] = useState(false);
  const [rows, setRows] = useState<DrillRow[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const current = open.chips[chip] ?? open.chips[0]!;
  const range = past ? previous : { from, to };
  const hasPast = open.chips.some((c) => c.previous !== undefined && c.previous !== null);
  const more = async (offset: number) => {
    setBusy(true);
    try {
      const d = await loadDrill(current.key, range.from, range.to, open.person, offset);
      setTotal(d.total); setRows((r) => (offset ? [...r, ...d.rows] : d.rows)); setFailure(null);
    } catch (e) {
      setFailure((f) => ({ message: t(`The list did not load: ${message(e)}. Press “Try again”.`, `لم تُحمّل القائمة: ${message(e)}. اضغط «إعادة المحاولة».`), attempt: (f?.attempt ?? 0) + 1 }));
      throw e;
    } finally { setBusy(false); }
  };
  useEffect(() => { setRows([]); setTotal(null); more(0).catch(() => undefined); }, [current.key, past]); // eslint-disable-line react-hooks/exhaustive-deps
  const expected = past ? current.previous : current.value;
  const figure = (c: Chip) => (past ? c.previous : c.value);
  return <>
    {open.chips.length > 1 && <div className="board__chips" role="group" aria-label={t('Lists of this figure', 'قوائم هذا الرقم')}>
      {open.chips.map((c, i) => <FilterChip key={c.key} pressed={i === chip} onChange={() => setChip(i)}>
        {c.label}{figure(c) !== null && figure(c) !== undefined ? <> <bdi>{n(Number(figure(c)))}</bdi></> : null}</FilterChip>)}
    </div>}
    {hasPast && <div className="board__chips" role="group" aria-label={t('Period of the list', 'فترة القائمة')}>
      <FilterChip pressed={!past} onChange={() => setPast(false)}>{t('This period', 'هذه الفترة')}</FilterChip>
      <FilterChip pressed={past} onChange={() => setPast(true)}>{t('Previous period', 'الفترة السابقة')}</FilterChip>
    </div>}
    <p className="board__meta">
      <bdi>{day(range.from, timeZone, isAr)}</bdi> – <bdi>{day(new Date(Date.parse(range.to) - 1000).toISOString(), timeZone, isAr)}</bdi>
      {' · '}{t('same scope and period as the figure', 'بنطاق الرقم وفترته نفسيهما')}{open.note ? ` · ${open.note}` : ''}</p>
    {failure && <FailedState message={failure.message} attempt={failure.attempt} onRetry={() => more(rows.length)} />}
    {total !== null && expected !== null && expected !== undefined && total !== Number(expected) && <Notice role="alert">
      {t(`This list has ${n(total)} rows but the figure says ${n(Number(expected))}. Reload the board; if it persists, report it.`, `هذه القائمة فيها ${n(total)} صفاً والرقم ${n(Number(expected))}. حدّث اللوحة؛ وإن تكرر فأبلغ عنه.`)}</Notice>}
    {total === null && !failure && <LoadingShapes variant="list" rows={3} label={t('Loading the list', 'جارٍ تحميل القائمة')} />}
    {total === 0 && <p className="board__meta">{t('Nothing behind this figure.', 'لا توجد عناصر لهذا الرقم.')}</p>}
    {rows.length > 0 && <ul className="board__items">{rows.map((r) => <BoardItem key={`${r.metric}${r.id}${r.client_id}`}
      title={<span dir="auto">{r.client_name ?? '—'}</span>}
      chips={r.status ? <StatusChip tone={r.status === 'late' || r.status === 'not_done' || r.status === 'no_show' ? 'danger' : 'quiet'}>{latin(rowStatusLabel(r.status, isAr))}</StatusChip> : undefined}
      late={r.status === 'late' || r.status === 'not_done'}
      ownerLabel={t('Owner', 'المسؤول')} owner={r.person ? (isAr ? r.person.ar : r.person.en) : t('Unassigned', 'بلا مسؤول')}
      facts={[{ key: 'at', label: <bdi>{when(r.at, timeZone, isAr)}</bdi> }]}
      actions={r.client_id ? <Button tone="secondary" icon={<ArrowUpRight aria-hidden="true" />} onClick={() => navigate(`/model/clients/${r.client_id}`)}>{t('Open the client', 'افتح العميل')}</Button> : undefined} />)}</ul>}
    {total !== null && rows.length < total && <Button tone="secondary" busy={busy} onClick={() => { more(rows.length).catch(() => undefined); }}>{t('Show more', 'عرض المزيد')}</Button>}
  </>;
}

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
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import { meets } from '@/lib/levelZero/report';
import { loadDrill, loadPerformance, type DrillRow, type Measure, type Outcomes, type Performance, type PipelineStage } from '@/lib/salesBoard/client';
import { bucketLabel, BUCKET_ORDER, countText, rateText, rowStatusLabel, stageDrill, STAGE_TITLE } from '@/lib/salesBoard/labels';
import LevelZeroMeasures from './LevelZeroMeasures';

interface Props { isAr: boolean; from: string; to: string; person: string | null; version: number; onPickPerson: (id: string) => void; onLoading: (v: boolean) => void; onReload: () => void }
/** One list a figure opens: its key, its label and the figure it must match, now and in the previous period. */
interface Chip { key: string; label: string; value: number | null; previous?: number | null }
interface Open { title: string; chips: Chip[]; person: string | null; note?: string }
const Pill = ({ ok, isAr }: { ok: boolean | null; isAr: boolean }) => (ok === null ? null : ok
  ? <span className="lz-pill lz-ok">{isAr ? 'ضمن الهدف' : 'Meets'}</span> : <span className="lz-pill lz-below">{isAr ? 'دون الهدف' : 'Below'}</span>);

export default function PerformanceZone({ isAr, from, to, person, version, onPickPerson, onLoading, onReload }: Props) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const [p, setP] = useState<Performance | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Open | null>(null);
  useEffect(() => {
    let cancelled = false;
    onLoading(true);
    void loadPerformance(from, to, person).then((r) => { if (!cancelled) { setP(r); setError(''); } })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (!cancelled) onLoading(false); });
    return () => { cancelled = true; };
  }, [from, to, person, version]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <p role="alert" className="lz-banner">{error}</p>;
  if (!p) return <p role="status" className="app-muted">{t('Loading…', 'جارٍ التحميل…')}</p>;
  const o = p.outcomes; const b = p.previous_outcomes; const n = (v: number) => countText(v, isAr);
  const target = (m: string) => p.targets[m] ?? null;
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
      note: t(`Target ${target('attendance') ?? '—'}% · no-show ${n(o.attendance.no_show)} · awaiting ${n(o.attendance.awaiting)}`, `الهدف ${target('attendance') ?? '—'}٪ · لم يحضر ${n(o.attendance.no_show)} · بانتظار النتيجة ${n(o.attendance.awaiting)}`),
      ok: o.attendance.pct === null ? null : meets(o.attendance.pct, target('attendance') ?? NaN, target('attendance') !== null, true),
      drillNote: t('The rate is attended out of attended and no-show; appointments still awaiting a result are not in it.', 'النسبة: من حضر من بين من حضر ومن لم يحضر؛ المواعيد التي تنتظر نتيجة ليست منها.'),
      chips: chips((x) => [['attendance:decided', t('Attended or no-show', 'حضر أو لم يحضر'), x.attendance.decided], ['attendance:attended', t('Attended', 'حضر'), x.attendance.attended],
        ['attendance:no_show', t('No-show', 'لم يحضر'), x.attendance.no_show], ['attendance:awaiting', t('Awaiting the result', 'بانتظار النتيجة'), x.attendance.awaiting], ['attendance', t('All due', 'كل المستحقة'), x.attendance.due]]) },
    { key: 'reservations', label: t('Reservations confirmed', 'حجوزات مؤكدة'), value: n(o.reservations), note: `${outcomeNote(target('reservations'), b.reservations, isAr)} · ${t(`requested ${n(o.reservations_requested)}`, `طلبات ${n(o.reservations_requested)}`)}`, ok: meets(o.reservations, target('reservations') ?? NaN, target('reservations') !== null, true),
      chips: chips((x) => [['reservation', t('Confirmed', 'مؤكدة'), x.reservations], ['reservation_requested', t('Requested', 'طلبات'), x.reservations_requested]]) },
    { key: 'sales', label: t('Sales', 'مبيعات'), value: n(o.sales), note: outcomeNote(target('sales'), b.sales, isAr), ok: meets(o.sales, target('sales') ?? NaN, target('sales') !== null, true),
      chips: chips((x) => [['sale', t('Sales', 'مبيعات'), x.sales]]) },
    { key: 'tasks', label: t('Tasks done on their day', 'مهام أُنجزت في يومها'), value: rateText(o.tasks.pct, o.tasks.on_time, o.tasks.counted, isAr),
      note: t(`Target ${target('tasks_on_time') ?? '—'}% · late ${n(o.tasks.late)} · not done ${n(o.tasks.not_done)}`, `الهدف ${target('tasks_on_time') ?? '—'}٪ · متأخرة ${n(o.tasks.late)} · لم تُنجز ${n(o.tasks.not_done)}`),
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
  const openStage = (s: PipelineStage, moved = false) => {
    const all = stageChips(s);
    setOpen({ title: STAGE_TITLE[s.key][isAr ? 1 : 0], person, chips: moved ? [all[1]!, ...all.filter((_, i) => i !== 1)] : all,
      note: t('One row per client: their first event of this stage in the period.', 'صف لكل عميل: أول حدث له في هذه المرحلة خلال الفترة.') });
  };
  // A salesperson's cell opens that person's rows.
  const personOpen = (user: PersonRowUser, label: string, key: string, value: number | null) => setOpen({ title: `${label} · ${isAr ? user.ar : user.en}`, person: user.id, chips: [{ key, label, value }] });
  return (
    <div className="grid gap-4" style={{ minWidth: 0 }}>
      {p.person && <p className="lz-mode">{t(`Showing ${p.person.en}, against their own targets.`, `المعروض: ${p.person.ar}، مقابل أهدافه.`)}</p>}
      <section className="grid gap-2" aria-label={t('Pipeline in unique clients', 'مسار البيع بعملاء فريدين')}>
        <h3 className="text-sm font-bold text-[#6b4226]">{t('Pipeline, in unique clients', 'مسار البيع، بعملاء فريدين')}</h3>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {p.pipeline.map((s, i) => <div key={s.key} className="lz-card">
            <button type="button" className="grid text-start" onClick={() => openStage(s)}>
              <span className="lz-standard">{STAGE_TITLE[s.key][isAr ? 1 : 0]}</span>
              <span className="lz-actual">{n(s.clients)}</span>
            </button>
            {p.show_cohort && p.pipeline[i + 1] && s.clients > 0 && <button type="button" className="lz-standard text-start underline-offset-2 hover:underline" onClick={() => openStage(s, true)}>
              {t(`${n(s.moved_on)} of ${n(s.clients)} reached the next stage`, `${n(s.moved_on)} من ${n(s.clients)} وصلوا للمرحلة التالية`)}</button>}
          </div>)}
        </div>
        {!p.show_cohort && <p className="text-[11px] text-charcoal/60">{t('Conversion shows for periods of 28 days or more: short periods swing on one client.', 'نسب التحويل تظهر للفترات من ٢٨ يوماً فأكثر: الفترات القصيرة تتأرجح بعميل واحد.')}</p>}
      </section>

      <section className="grid gap-2" aria-label={t('Outcomes', 'النتائج')}>
        <h3 className="text-sm font-bold text-[#6b4226]">{t('Outcomes against the targets', 'النتائج مقابل الأهداف')}</h3>
        <div className="lz-cards">
          {rows.map((r) => <button key={r.key} type="button" className="lz-card" onClick={() => setOpen({ title: r.label, person, chips: r.chips, note: r.drillNote })}>
            <h3><span>{r.label}</span><Pill ok={r.ok} isAr={isAr} /></h3>
            <span className="lz-actual">{r.value}</span>
            <span className="lz-standard">{r.note}</span>
          </button>)}
        </div>
      </section>

      <LevelZeroMeasures isAr={isAr} report={p.report} onReload={onReload} />

      {p.people.length > 0 && <section className="grid gap-2" aria-label={t('By salesperson', 'حسب الموظف')}>
        <h3 className="text-sm font-bold text-[#6b4226]">{t('By salesperson', 'حسب الموظف')}</h3>
        <div className="overflow-x-auto rounded-xl border border-[#e8d9c066] bg-white">
          <table className="lz-table min-w-[720px]">
            <thead><tr><th>{t('Salesperson', 'الموظف')}</th><th>{t('New leads', 'عملاء جدد')}</th><th>{t('Appointments', 'مواعيد')}</th><th>{t('Visits', 'زيارات')}</th><th>{t('Reservations', 'حجوزات')}</th><th>{t('Sales', 'مبيعات')}</th><th>{t('Tasks on their day', 'مهام في يومها')}</th><th>{t('Late on service', 'تأخر في الخدمة')}</th></tr></thead>
            <tbody>{p.people.map((r) => <tr key={r.user.id}>
              <td><button type="button" className="font-semibold text-[#6b4226] underline-offset-2 hover:underline" onClick={() => onPickPerson(r.user.id)}>{isAr ? r.user.ar : r.user.en}</button></td>
              {([['new_lead', t('New leads', 'عملاء جدد'), r.new_leads], ['appointment', t('Appointments', 'مواعيد'), r.appointments], ['visit', t('Visits', 'زيارات'), r.visits],
                ['reservation', t('Reservations', 'حجوزات'), r.reservations], ['sale', t('Sales', 'مبيعات'), r.sales]] as Array<[string, string, Measure]>).map(([key, label, m]) =>
                <td key={key}><button type="button" className="underline-offset-2 hover:underline" onClick={() => personOpen(r.user, label, key, m.value)}><Cell m={m} isAr={isAr} /></button></td>)}
              <td>{r.tasks_on_time.value === null ? t('No data', 'لا بيانات')
                : <button type="button" className="underline-offset-2 hover:underline" onClick={() => personOpen(r.user, t('Tasks on their day', 'مهام في يومها'), 'task_due:counted', null)}><Cell m={r.tasks_on_time} isAr={isAr} pct /></button>}</td>
              <td><button type="button" className="underline-offset-2 hover:underline" title={t('Opens this person\'s view, where each service card lists its cases', 'يفتح عرض هذا الموظف، وفيه حالات كل بطاقة خدمة')} onClick={() => onPickPerson(r.user.id)}>{n(r.service_misses)}</button></td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>}

      {open && <DrillModal open={open} isAr={isAr} from={from} to={to} previous={p.previous} timeZone={p.timezone} onClose={() => setOpen(null)} />}
    </div>
  );
}
type PersonRowUser = Performance['people'][number]['user'];

function outcomeNote(target: number | null, before: number, isAr: boolean): string {
  const prev = countText(before, isAr);
  if (target === null) return isAr ? `الفترة السابقة ${prev}` : `Previous period ${prev}`;
  return isAr ? `الهدف ${countText(target, true)} · الفترة السابقة ${prev}` : `Target ${countText(target, false)} · previous period ${prev}`;
}

function Cell({ m, isAr, pct = false }: { m: Measure; isAr: boolean; pct?: boolean }) {
  const below = m.target !== null && m.value !== null && m.value < m.target;
  const sign = pct ? (isAr ? '٪' : '%') : '';
  return <span className={below ? 'font-semibold text-red-700' : undefined}>{m.value === null ? '—' : countText(m.value, isAr)}{sign}{m.target !== null ? <small className="text-charcoal/50"> / {countText(m.target, isAr)}{sign}</small> : null}</span>;
}

/**
 * The rows behind a figure. Each chip is one of the figure's lists with the number it must match;
 * the previous period opens the previous period's rows with the same definition and scope. If a
 * list ever disagrees with its figure, the modal says so rather than hiding it.
 */
function DrillModal({ open, isAr, from, to, previous, timeZone, onClose }: { open: Open; isAr: boolean; from: string; to: string; previous: { from: string; to: string }; timeZone: string; onClose: () => void }) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const navigate = useNavigate();
  const [chip, setChip] = useState(0);
  const [past, setPast] = useState(false);
  const [rows, setRows] = useState<DrillRow[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [error, setError] = useState('');
  const current = open.chips[chip] ?? open.chips[0]!;
  const range = past ? previous : { from, to };
  const hasPast = open.chips.some((c) => c.previous !== undefined && c.previous !== null);
  const more = (offset: number) => loadDrill(current.key, range.from, range.to, open.person, offset)
    .then((d) => { setTotal(d.total); setRows((r) => (offset ? [...r, ...d.rows] : d.rows)); setError(''); })
    .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  useEffect(() => { setRows([]); setTotal(null); void more(0); }, [current.key, past]); // eslint-disable-line react-hooks/exhaustive-deps
  const when = (iso: string) => new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone, dateStyle: 'short', timeStyle: 'short' });
  const expected = past ? current.previous : current.value;
  const day = (iso: string) => new Date(iso).toLocaleDateString(isAr ? 'ar-SA' : 'en-GB', { timeZone, dateStyle: 'medium' });
  return <Modal open onClose={onClose} title={open.title} maxWidth="max-w-3xl">
    <div className="lz-scope lz-list" dir={isAr ? 'rtl' : 'ltr'}>
      {(open.chips.length > 1 || hasPast) && <div className="mb-2 flex flex-wrap items-center gap-1" role="group" aria-label={t('Lists of this figure', 'قوائم هذا الرقم')}>
        {open.chips.map((c, i) => <button key={c.key} type="button" aria-pressed={i === chip} onClick={() => setChip(i)}
          className={`rounded-lg border px-2 py-1 text-xs ${i === chip ? 'border-[#6b4226] bg-[#6b4226] text-white' : 'border-sand bg-white text-charcoal'}`}>
          {c.label}{(past ? c.previous : c.value) !== null && (past ? c.previous : c.value) !== undefined ? ` ${countText(Number(past ? c.previous : c.value), isAr)}` : ''}</button>)}
        {hasPast && <button type="button" aria-pressed={past} onClick={() => setPast((v) => !v)} className="ms-auto rounded-lg border border-sand bg-white px-2 py-1 text-xs text-copper">
          {past ? t('This period', 'هذه الفترة') : t('Previous period', 'الفترة السابقة')}</button>}
      </div>}
      <p className="mb-2 text-[11px] text-charcoal/60">{t(`${day(range.from)} – ${day(new Date(Date.parse(range.to) - 1000).toISOString())}`, `${day(range.from)} – ${day(new Date(Date.parse(range.to) - 1000).toISOString())}`)}
        {' · '}{t('same scope and period as the figure', 'بنطاق الرقم وفترته نفسيهما')}{open.note ? ` · ${open.note}` : ''}</p>
      {error && <p role="alert" className="lz-banner">{error}</p>}
      {total !== null && expected !== null && expected !== undefined && total !== Number(expected) && <p role="alert" className="lz-banner">
        {t(`This list has ${total} rows but the figure says ${expected}. Reload the board; if it persists, report it.`, `هذه القائمة فيها ${countText(total, true)} صفاً والرقم ${countText(Number(expected), true)}. حدّث اللوحة؛ وإن تكرر فأبلغ عنه.`)}</p>}
      {total === 0 && <p>{t('Nothing behind this figure.', 'لا توجد عناصر لهذا الرقم.')}</p>}
      {rows.map((r) => <div key={`${r.metric}${r.id}${r.client_id}`} className="lz-row"><span><strong>{r.client_name ?? '—'}</strong>
        <small>{when(r.at)}{r.status ? ` · ${rowStatusLabel(r.status, isAr)}` : ''}{r.person ? ` · ${isAr ? r.person.ar : r.person.en}` : ''}</small></span>
        {r.client_id && <button type="button" className="app-secondary" aria-label={t('Open', 'فتح')} onClick={() => navigate(`/model/clients/${r.client_id}`)}><ArrowUpRight size={15} /></button>}</div>)}
      {total !== null && rows.length < total && <button type="button" className="app-secondary mt-2" onClick={() => void more(rows.length)}>{t('Show more', 'عرض المزيد')}</button>}
    </div>
  </Modal>;
}

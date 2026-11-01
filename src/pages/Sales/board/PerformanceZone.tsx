/**
 * "How sales is going" (board.performance.view), for the board's period: the pipeline in unique
 * clients, the outcomes against their targets, Level Zero's service measures and one row per
 * salesperson. Every figure opens the list behind it. Everything comes from
 * app_sales_board_performance; this file computes no number. What was not measured reads "No data".
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import { meets } from '@/lib/levelZero/report';
import { loadDrill, loadPerformance, type DrillRow, type Measure, type Performance, type PipelineStage } from '@/lib/salesBoard/client';
import { bucketLabel, BUCKET_ORDER, countText, rateText, STAGE_METRIC, STAGE_TITLE } from '@/lib/salesBoard/labels';
import LevelZeroMeasures from './LevelZeroMeasures';

interface Props { isAr: boolean; from: string; to: string; person: string | null; version: number; onPickPerson: (id: string) => void; onLoading: (v: boolean) => void; onReload: () => void }
interface Open { key: string; title: string; stage?: PipelineStage }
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
  const rows: Array<{ key: string; label: string; value: string; note: string; ok: boolean | null; drill?: string }> = [
    { key: 'leads_called', label: t('New leads called', 'عملاء جدد تم الاتصال بهم'), value: n(o.leads_called), note: t(`of ${n(o.new_leads)} new leads`, `من ${n(o.new_leads)} عميل جديد`), ok: null, drill: 'lead_called' },
    { key: 'appointments', label: t('Appointments booked', 'مواعيد محجوزة'), value: n(o.appointments), note: outcomeNote(target('appointments'), b.appointments, isAr), ok: meets(o.appointments, target('appointments') ?? NaN, target('appointments') !== null, true), drill: 'appointment' },
    { key: 'visits', label: t('Visits', 'زيارات'), value: n(o.visits), note: outcomeNote(target('visits'), b.visits, isAr), ok: meets(o.visits, target('visits') ?? NaN, target('visits') !== null, true), drill: 'visit' },
    { key: 'attendance', label: t('Visit attendance', 'حضور المواعيد'), value: rateText(o.attendance.pct, o.attendance.attended, o.attendance.decided, isAr),
      note: t(`Target ${target('attendance') ?? '—'}% · no-show ${n(o.attendance.no_show)} · awaiting ${n(o.attendance.awaiting)}`, `الهدف ${target('attendance') ?? '—'}٪ · لم يحضر ${n(o.attendance.no_show)} · بانتظار النتيجة ${n(o.attendance.awaiting)}`),
      ok: o.attendance.pct === null ? null : meets(o.attendance.pct, target('attendance') ?? NaN, target('attendance') !== null, true), drill: 'attendance' },
    { key: 'reservations', label: t('Reservations confirmed', 'حجوزات مؤكدة'), value: n(o.reservations), note: `${outcomeNote(target('reservations'), b.reservations, isAr)} · ${t(`requested ${n(o.reservations_requested)}`, `طلبات ${n(o.reservations_requested)}`)}`, ok: meets(o.reservations, target('reservations') ?? NaN, target('reservations') !== null, true), drill: 'reservation' },
    { key: 'sales', label: t('Sales', 'مبيعات'), value: n(o.sales), note: outcomeNote(target('sales'), b.sales, isAr), ok: meets(o.sales, target('sales') ?? NaN, target('sales') !== null, true), drill: 'sale' },
    { key: 'tasks', label: t('Tasks done on their day', 'مهام أُنجزت في يومها'), value: rateText(o.tasks.pct, o.tasks.on_time, o.tasks.counted, isAr),
      note: t(`Target ${target('tasks_on_time') ?? '—'}% · late ${n(o.tasks.late)} · not done ${n(o.tasks.not_done)}`, `الهدف ${target('tasks_on_time') ?? '—'}٪ · متأخرة ${n(o.tasks.late)} · لم تُنجز ${n(o.tasks.not_done)}`),
      ok: o.tasks.pct === null ? null : meets(o.tasks.pct, target('tasks_on_time') ?? NaN, target('tasks_on_time') !== null, true), drill: 'task_due:not_done' },
    { key: 'ahead', label: t('Appointments ahead', 'مواعيد قادمة'), value: n(p.open_work.appointments_ahead), note: t('Right now', 'الآن'), ok: null, drill: 'appointments_ahead' },
    ...(p.scope === 'all' && !p.person ? [{ key: 'unassigned', label: t('Tasks with no one assigned', 'مهام بلا مسؤول'), value: n(p.open_work.unassigned_tasks), note: t('Right now · should be zero', 'الآن · يجب أن تكون صفراً'), ok: p.open_work.unassigned_tasks === 0, drill: 'unassigned_tasks' }] : []),
  ];
  return (
    <div className="grid gap-4" style={{ minWidth: 0 }}>
      {p.person && <p className="lz-mode">{t(`Showing ${p.person.en}, against their own targets.`, `المعروض: ${p.person.ar}، مقابل أهدافه.`)}</p>}
      <section className="grid gap-2" aria-label={t('Pipeline in unique clients', 'مسار البيع بعملاء فريدين')}>
        <h3 className="text-sm font-bold text-[#6b4226]">{t('Pipeline, in unique clients', 'مسار البيع، بعملاء فريدين')}</h3>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {p.pipeline.map((s, i) => <button key={s.key} type="button" className="lz-card" onClick={() => setOpen({ key: STAGE_METRIC[s.key], title: STAGE_TITLE[s.key][isAr ? 1 : 0], stage: s })}>
            <span className="lz-standard">{STAGE_TITLE[s.key][isAr ? 1 : 0]}</span>
            <span className="lz-actual">{n(s.clients)}</span>
            {p.show_cohort && p.pipeline[i + 1] && s.clients > 0 && <span className="lz-standard">{t(`${n(s.moved_on)} of ${n(s.clients)} reached the next stage`, `${n(s.moved_on)} من ${n(s.clients)} وصلوا للمرحلة التالية`)}</span>}
          </button>)}
        </div>
        {!p.show_cohort && <p className="text-[11px] text-charcoal/60">{t('Conversion shows for periods of 28 days or more: short periods swing on one client.', 'نسب التحويل تظهر للفترات من ٢٨ يوماً فأكثر: الفترات القصيرة تتأرجح بعميل واحد.')}</p>}
      </section>

      <section className="grid gap-2" aria-label={t('Outcomes', 'النتائج')}>
        <h3 className="text-sm font-bold text-[#6b4226]">{t('Outcomes against the targets', 'النتائج مقابل الأهداف')}</h3>
        <div className="lz-cards">
          {rows.map((r) => <button key={r.key} type="button" className="lz-card" onClick={() => r.drill && setOpen({ key: r.drill, title: r.label })}>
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
              {[r.new_leads, r.appointments, r.visits, r.reservations, r.sales].map((m, i) => <td key={i}><Cell m={m} isAr={isAr} /></td>)}
              <td>{r.tasks_on_time.value === null ? t('No data', 'لا بيانات') : <Cell m={r.tasks_on_time} isAr={isAr} pct />}</td>
              <td>{n(r.service_misses)}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>}

      {open && <DrillModal open={open} isAr={isAr} from={from} to={to} person={person} timeZone={p.timezone} onClose={() => setOpen(null)} />}
    </div>
  );
}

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

function DrillModal({ open, isAr, from, to, person, timeZone, onClose }: { open: Open; isAr: boolean; from: string; to: string; person: string | null; timeZone: string; onClose: () => void }) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const navigate = useNavigate();
  const [rows, setRows] = useState<DrillRow[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [error, setError] = useState('');
  const more = (offset: number) => loadDrill(open.key, from, to, person, offset)
    .then((d) => { setTotal(d.total); setRows((r) => (offset ? [...r, ...d.rows] : d.rows)); })
    .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  useEffect(() => { void more(0); }, [open.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const when = (iso: string) => new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone, dateStyle: 'short', timeStyle: 'short' });
  const stage = open.stage;
  return <Modal open onClose={onClose} title={open.title} maxWidth="max-w-3xl">
    <div className="lz-scope lz-list" dir={isAr ? 'rtl' : 'ltr'}>
      {error && <p role="alert" className="lz-banner">{error}</p>}
      {stage && stage.clients > 0 && <p className="lz-facts mb-3">{BUCKET_ORDER.filter((k) => stage.where_now[k]).map((k) => <span key={k} className="lz-fact">{bucketLabel(k, isAr)} {countText(stage.where_now[k] ?? 0, isAr)}</span>)}</p>}
      {total === 0 && <p>{t('Nothing behind this figure.', 'لا توجد عناصر لهذا الرقم.')}</p>}
      {rows.map((r) => <div key={`${r.metric}${r.id}`} className="lz-row"><span><strong>{r.client_name ?? '—'}</strong><small>{when(r.at)}{r.person ? ` · ${isAr ? r.person.ar : r.person.en}` : ''}</small></span>
        {r.client_id && <button type="button" className="app-secondary" aria-label={t('Open', 'فتح')} onClick={() => navigate(`/model/clients/${r.client_id}`)}><ArrowUpRight size={15} /></button>}</div>)}
      {total !== null && rows.length < total && <button type="button" className="app-secondary mt-2" onClick={() => void more(rows.length)}>{t('Show more', 'عرض المزيد')}</button>}
    </div>
  </Modal>;
}

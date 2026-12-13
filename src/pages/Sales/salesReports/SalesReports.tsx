/**
 * «نتائج المبيعات وتقدم العملاء» on the home page's Sales tab. Counted from the records already in memory (load.ts),
 * never from the network. On the design standard (SPEC L3.1 counters, P4 pickers, P2 dates, P10 lists, L5 pop-up):
 * every figure still opens the records it was counted from.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '@/components/ui/standard/Button';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { LoadingShapes } from '@/components/ui/standard/States';
import { formatDate, formatFull } from '@/components/ui/standard/dates';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { searchMatches } from '@/components/ui/standard/search';
import { useAppStore } from '@/stores/appStore';
import { useModelsPending } from '@/lib/bootReadiness';
import { getSalesProcessConfig } from '@/lib/salesProcess/config';
import type { AppRecord } from '@/types';
import { useIgnoredClients } from '@/lib/sales/ignoredClients';
import { Pick } from '@/pages/Sales/Collections/collectionsStandard';
import { salesDataFromRecords } from './load';
import { computeSalesReport, eventProject, eventRep, idOf, REPORT_MODELS, valuesOf, type Filters, type SalesData } from './metrics';
import './salesReports.css';

const PAGE = 50;
/** B6.1: Latin digits in both languages. */
const nf = new Intl.NumberFormat('en-US');

export default function SalesReports() {
  const models = useAppStore(s => s.models);
  const isAr = useAppStore(s => s.language) === 'ar';
  const users = useAppStore(s => s.users);
  const records = useAppStore(s => s.records);
  // The report's rows are the ones already in memory (load.ts salesDataFromRecords):
  // no network load, recounted when one of the report models changes.
  const pending = useModelsPending(REPORT_MODELS);
  const reportIds = useMemo(() => REPORT_MODELS.map(name => models.find(m => m.name === name)?.id ?? ''), [models]);
  const reportRows = useAppStore(useShallow(s => reportIds.map(id => s.records[id])));
  // «تجاهل» clients, test numbers' clients, and their tasks, appointments, visits and reservations are never counted.
  const { ignored, failed: ignoredFailed, reload: reloadIgnored } = useIgnoredClients();
  const [revision, setRevision] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const derived = useMemo((): { data: SalesData | null; error: boolean } => {
    if (ignoredFailed) return { data: null, error: true };
    if (pending || !ignored) return { data: null, error: false };
    try {
      const all = salesDataFromRecords(models, Object.fromEntries(reportIds.map((id, i) => [id, reportRows[i]])));
      return { data: Object.fromEntries(REPORT_MODELS.map(name => [name, all[name].filter(r => !ignored.clients.has(name === 'clients' ? r.id : idOf(r.data.client_id)))])) as SalesData, error: false };
    } catch {
      return { data: null, error: true };
    }
    // `revision`: Refresh counts again from the current records.
  }, [pending, ignored, ignoredFailed, models, reportIds, reportRows, revision]);
  const { data, error } = derived;
  const loading = pending || (!ignored && !ignoredFailed);
  const [loadedAt, setLoadedAt] = useState<number>();
  useEffect(() => { if (data) setLoadedAt(Date.now()); }, [data]);
  const names = Object.fromEntries(users.map(u => [u.id, isAr ? u.name_ar || u.name_en : u.name_en || u.name_ar]));
  const projects = Object.fromEntries(Object.values(records).flat().filter(r => r.data.project_name || r.data.project_name_ar).map(r => [r.id, String(r.data.project_name_ar || r.data.project_name)]));
  // A reason is stored by its key (price) or its Arabic name; people read its name in their own language.
  const reasons = useMemo(() => Object.fromEntries(models.filter(m => m.name === 'followups' || m.name === 'clients')
    .flatMap(m => (m.schema?.sections ?? []).flatMap(s => s.fields)).filter(f => f.name === 'lost_reason' || f.name === 'client_status')
    .flatMap(f => (f.options ?? []).map(o => [o.value, isAr ? o.label_ar : o.label_en]))), [models, isAr]);
  const t = (ar: string, en: string) => isAr ? ar : en;
  const refresh = () => { setRevision(v => v + 1); };
  return <div className="sr-std" dir={isAr ? 'rtl' : 'ltr'}>
    <div className="sr-std__row sr-std__row--between">
      <span className="sr-std__meta">{loadedAt ? <><Num>{formatFull(new Date(loadedAt), new Date(), isAr ? 'ar' : 'en')}</Num> · {t('الرياض', 'Riyadh')}</> : null}</span>
      <Button tone="quiet" icon={<RefreshCw />} busy={loading} onClick={refresh}>{t('تحديث', 'Refresh')}</Button>
    </div>
    {error
      ? <FailureBanner placement="in-place" message={t('تعذر تحميل التقرير الكامل. أعد المحاولة.', 'Could not load the complete report. Please retry.')} attempt={attempt}
          onRetry={() => { setAttempt(a => a + 1); if (ignoredFailed) reloadIgnored(); refresh(); }} />
      : loading ? <LoadingShapes variant="cards" label={t('جارٍ تحميل جميع سجلات المبيعات…', 'Loading all sales records…')} />
        : data && <SalesReportPanel data={data} isAr={isAr} names={names} projects={projects} reasons={reasons} now={loadedAt} />}
  </div>;
}

export function SalesReportPanel({ data, isAr, names = {}, projects = {}, reasons = {}, now = Date.now() }: { data: SalesData; isAr: boolean; names?: Record<string, string>; projects?: Record<string, string>; reasons?: Record<string, string>; now?: number }) {
  const t = (ar: string, en: string) => isAr ? ar : en;
  const navigate = useNavigate();
  const narrow = useNarrowScreen();
  const [filters, setFilters] = useState<Filters>({ from: '', to: '', rep: '', source: '', project: '' });
  const [drill, setDrill] = useState<{ title: string; rows: AppRecord[] } | null>(null);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const invalidRange = !!filters.from && !!filters.to && filters.from > filters.to;
  const report = useMemo(() => computeSalesReport(data, filters, now), [data, filters, now]);
  const repIds = [...new Set([...data.clients.map(r => idOf(r.data.client_owner)), ...[...data.followups, ...data.visits, ...data.reservations, ...data.appointments].map(eventRep)].filter(Boolean))];
  const sourceIds = [...new Set(data.clients.flatMap(r => valuesOf(r.data.client_sources)))].sort();
  const projectIds = [...new Set(Object.values(data).flat().map(eventProject).filter(Boolean))];
  const repName = (id: string) => id ? names[id] || t('مسؤول غير معروف', 'Unknown salesperson') : t('غير معيّن', 'Unassigned');
  const fmt = (n: number) => nf.format(n);
  const open = (title: string, rows: AppRecord[]) => { setPage(0); setSearch(''); setDrill({ title, rows }); };
  /** A figure that opens the records behind it. */
  const number = (rows: AppRecord[], title: string, value?: string) => <button type="button" className="sr-std__figure" aria-label={`${title}: ${value ?? rows.length}`}
    onClick={() => open(title, rows)}><Num>{value ?? fmt(rows.length)}</Num></button>;
  const counter = (title: string, rows: AppRecord[], detail: string, value?: string) => <button type="button" className="sr-std__counter" onClick={() => open(title, rows)}>
    <span className="sr-std__counter-label">{title}</span><strong className="sr-std__counter-value"><Num>{value ?? fmt(rows.length)}</Num></strong>
    <span className="sr-std__counter-note">{detail}</span></button>;
  const section = (title: string, children: ReactNode, description?: ReactNode) => <section className="sr-std__card">
    <h3 className="sr-std__title">{title}</h3>{description && <p className="sr-std__meta">{description}</p>}{children}</section>;
  const line = (title: string, value: ReactNode) => <div key={title} className="sr-std__line"><span>{title}</span>{value}</div>;
  const resultLabel = (v: string) => ({ completed: t('مكتمل', 'Completed'), scheduled: t('مجدول', 'Scheduled'), confirmed: t('مؤكد', 'Confirmed'), rescheduled: t('أعيدت جدولته', 'Rescheduled'), cancelled: t('ملغي', 'Cancelled'), no_show: t('لم يحضر', 'No-show'), interested: t('مهتم', 'Interested'), not_interested: t('غير مهتم', 'Not interested'), considering: t('يفكر', 'Considering'), reserved: t('حجز', 'Reserved'), __unknown: t('غير مسجل', 'Not recorded') }[v] || v);
  const groupList = (groups: { key: string; rows: AppRecord[] }[], name = resultLabel) => <div className="sr-std__lines">{groups.length
    ? groups.map(g => line(name(g.key), number(g.rows, name(g.key))))
    : <p className="sr-std__meta">{t('لا توجد سجلات مطابقة.', 'No matching records.')}</p>}</div>;
  const reasonLabel = (v: string) => reasons[v] || resultLabel(v);
  const lostList = <div className="sr-std__lines">
    {!report.lostReasons.length ? <p className="sr-std__meta">{filters.from || filters.to ? t('لا عملاء خاسرون في هذه الفترة.', 'No clients were lost in this period.') : t('لا توجد سجلات مطابقة.', 'No matching records.')}</p>
      : !report.lostPeriod ? report.lostReasons.map(g => line(reasonLabel(g.key), number(g.rows, reasonLabel(g.key))))
        : <table className="sr-std__compare">
          <thead><tr><th scope="col">{t('السبب', 'Reason')}</th><th scope="col">{t('هذه الفترة', 'This period')}</th><th scope="col">{t('قبلها', 'Before')}</th></tr></thead>
          <tbody>{report.lostReasons.map(g => <tr key={g.key}><th scope="row">{reasonLabel(g.key)}</th>
            <td>{number(g.rows, reasonLabel(g.key))}</td><td>{number(g.previous ?? [], `${reasonLabel(g.key)} · ${t('الفترة السابقة', 'previous period')}`)}</td></tr>)}</tbody>
        </table>}
    {(filters.from || filters.to) && report.lostUndated.length > 0 && line(t('خاسرون بلا تاريخ، خارج الفترة', 'Lost with no date, left out'), number(report.lostUndated, t('خاسرون بلا تاريخ', 'Lost with no date')))}
  </div>;
  const lostNote = report.lostPeriod
    ? <>{t('حسب يوم الخسارة. «قبلها»:', 'By the day they were lost. “Before”:')} <Num>{formatDate(report.lostPeriod.from, new Date(now), isAr ? 'ar' : 'en')}</Num> – <Num>{formatDate(report.lostPeriod.to, new Date(now), isAr ? 'ar' : 'en')}</Num></>
    : t('حسب يوم الخسارة. اختر «من» و«إلى» للمقارنة بالفترة السابقة.', 'By the day they were lost. Choose From and To to compare with the period before.');
  const label = (r: AppRecord) => String(r.data.client_name || r.data.name || data.clients.find(c => c.id === idOf(r.data.client_id))?.data.client_name || t('سجل', 'Record'));
  const drillRows = (drill?.rows ?? []).filter(r => !search.trim() || searchMatches(search, label(r)) || r.id.includes(search.trim()));
  const pages = Math.max(1, Math.ceil(drillRows.length / PAGE));
  const percent = (part: number, whole: number) => `${fmt(Math.round(100 * part / whole))}%`;
  const riyal = (n: number) => (isAr ? `${fmt(n)} ريال` : `SAR ${fmt(n)}`);
  const stages = getSalesProcessConfig().stages;
  const allOption = (ar: string, en: string) => ({ value: '', label: t(ar, en) });

  return <div className="sr-std__stack">
    <div><h2 className="sr-std__heading">{t('نتائج المبيعات وتقدم العملاء', 'Sales outcomes & client progress')}</h2>
      <p className="sr-std__body">{t('كل رقم يفتح السجلات التي بُني عليها. التقرير يعرض السجلات المتاحة لصلاحياتك.', 'Open any figure to inspect its records. Reports cover the records visible to your account.')}</p></div>
    <section className="sr-std__card" aria-label={t('عوامل التصفية', 'Filters')}>
      <div className="sr-std__filters">
        <DatePicker label={t('من', 'From')} value={filters.from} onChange={v => setFilters(f => ({ ...f, from: v }))} allowPast optional clearable />
        <DatePicker label={t('إلى', 'To')} value={filters.to} onChange={v => setFilters(f => ({ ...f, to: v }))} allowPast optional clearable />
      </div>
      <Pick label={t('موظف المبيعات', 'Salesperson')} recentKey="sales-report-rep" value={filters.rep} onChange={v => setFilters(f => ({ ...f, rep: v }))} searchPlaceholder={t('اسم الموظف', 'Name')}
        options={[allOption('الجميع', 'All'), { value: '__unknown', label: t('غير معيّن', 'Unassigned') }, ...repIds.map(id => ({ value: id, label: repName(id) }))]} />
      <Pick label={t('مصدر العميل', 'Lead source')} recentKey="sales-report-source" value={filters.source} onChange={v => setFilters(f => ({ ...f, source: v }))}
        options={[allOption('الجميع', 'All'), { value: '__unknown', label: t('غير مسجل', 'Not recorded') }, ...sourceIds.map(id => ({ value: id, label: id }))]} />
      <Pick label={t('المشروع', 'Project')} recentKey="sales-report-project" value={filters.project} onChange={v => setFilters(f => ({ ...f, project: v }))} searchPlaceholder={t('اسم المشروع', 'Project name')}
        options={[allOption('جميع المشاريع', 'All projects'), ...projectIds.map(id => ({ value: id, label: projects[id] || id }))]} />
      <div><Button tone="quiet" onClick={() => setFilters({ from: '', to: '', rep: '', source: '', project: '' })}>{t('كل الفترات · مسح المرشحات', 'All time · Clear filters')}</Button></div>
    </section>
    <p className="sr-std__meta">{t('المراحل والعملاء ومشكلات المتابعة لقطة حالية. التواريخ تصف المواعيد والزيارات والإنجازات حسب تاريخ الحدث المسجل؛ لا تُستخدم تواريخ الاستيراد لاحتساب عملاء جدد. نسب التحويل التاريخية غير مستنتجة من المرحلة الحالية.', 'Stages, clients and follow-up gaps are a current snapshot. Dates filter appointments, visits and completions by their recorded event date; import dates do not count as new leads. Current stages do not establish historical conversion rates.')}</p>
    {invalidRange ? <p role="alert" className="sr-std__note sr-std__note--danger">{t('اختر نطاقًا صالحًا.', 'Choose a valid date range.')}</p> : <>
    <div className="sr-std__counters">
      {counter(t('عملاء نشطون', 'Active clients'), report.active, t('الوضع الحالي · دون المغلقين وغير المؤهلين', 'Current snapshot · excludes terminal stages'))}
      {counter(t('زيارات مسجلة', 'Recorded visits'), report.visits, t('حسب تاريخ الزيارة المسجل', 'By recorded visit date'))}
      {counter(t('حجوزات مؤكدة نشطة', 'Active confirmed reservations'), report.confirmed, t('مؤكدة وغير منتهية · تاريخ التأكيد', 'Confirmed, unexpired · confirmation date'))}
      {counter(t('عملاء بمتابعات متأخرة', 'Clients with overdue follow-ups'), report.overdueClients, t('العملاء الفريدون · الوضع الحالي', 'Unique clients · current snapshot'))}
    </div>
    {section(t('مراحل العملاء الحالية', 'Current client stages'), <div className="sr-std__stages">
      {stages.map(stage => { const rows = report.stages.find(g => g.key === stage.value)?.rows ?? []; const name = isAr ? stage.label_ar : stage.label_en;
        return <div key={stage.value} className="sr-std__stage"><span className="sr-std__meta">{name}</span>{number(rows, name)}</div>; })}
      {report.stages.filter(g => !stages.some(s => s.value === g.key)).map(g => <div key={g.key} className="sr-std__stage"><span className="sr-std__meta">{g.key}</span>{number(g.rows, g.key)}</div>)}
    </div>, t('عدد العملاء في كل مرحلة الآن؛ ليس عدد الصفقات التي انتقلت بين المراحل خلال الفترة. العميل المرتبط بمشروع قد يكون له نشاط في مشاريع أخرى.', 'Clients at each stage now, rather than transitions during the period. A client linked to a project may also have activity in other projects.'))}
    <div className="sr-std__grid">
      {section(t('المواعيد', 'Appointments'), groupList(report.appointmentResults), t('حسب تاريخ الموعد. لا يُستنتج الحضور من وجود موعد فقط.', 'By appointment date. A booking alone does not establish attendance.'))}
      {section(t('نتائج الزيارات', 'Visit outcomes'), groupList(report.visitResults), t('نتائج الزيارات المسجلة؛ لا تُنسب لموظف دون تعيين مسجل.', 'Recorded visit outcomes; staff credit requires a recorded event assignee.'))}
      {section(t('متابعة العملاء', 'Client follow-up'), <div className="sr-std__lines">
        {([[t('بلا إجراء تالٍ', 'Without a next action'), report.noAction], [t('عملاء بلا مسؤول', 'Unassigned clients'), report.unassigned], [t('متابعات متأخرة', 'Overdue follow-ups'), report.overdue], [t('متابعات مكتملة في الفترة', 'Follow-ups completed in period'), report.completed]] as Array<[string, AppRecord[]]>)
          .map(([title, rows]) => line(title, number(rows, title)))}
        {line(t('الإنجاز في الموعد', 'On-time completion'), report.measured.length ? number(report.measured, t('الإنجاز في الموعد', 'On-time completion'), percent(report.onTime.length, report.measured.length)) : <span>—</span>)}
        <p className="sr-std__meta">{t('يُقاس الالتزام فقط عند وجود تاريخ استحقاق وتاريخ إنجاز. عدد السجلات القابلة للقياس:', 'On-time rate requires both scheduled and actual completion dates. Measurable records:')} <Num>{fmt(report.measured.length)}</Num></p>
      </div>)}
      {section(t('الحجوزات والمبيعات المثبتة', 'Reservations & verified sales'), <div className="sr-std__lines">
        {([[t('مسودات طلب الحجز', 'Reservation drafts'), report.drafts], [t('حجوزات مؤكدة نشطة', 'Active confirmed reservations'), report.confirmed], [t('حجوزات ملغاة', 'Cancelled reservations'), report.cancelled], [t('حجوزات منتهية', 'Expired reservations'), report.expired], [t('وحدات بيعت بحجز موثق', 'Verified sold reservations'), report.sold]] as Array<[string, AppRecord[]]>)
          .map(([title, rows]) => line(title, number(rows, title)))}
        {line(t('قيمة المبيعات الموثقة', 'Verified sales value'), number(report.pricedSold, t('قيمة المبيعات الموثقة', 'Verified sales value'), riyal(report.soldValue)))}
        <p className="sr-std__meta">{t('القيمة من السعر المتفق عليه لحجز مباع بتاريخ بيع؛ علامة «مغلق ناجح» للعميل لا تثبت قيمة بيع. المسودات والإلغاء حسب تاريخ الحجز؛ الانتهاء حسب تاريخ الانتهاء.', 'Value uses agreed prices on sold reservations with a sale date; a Closed Won client stage does not establish sale value. Drafts/cancellations use reservation date; expiry uses expiry date.')} {report.sold.length > report.pricedSold.length && t('بعض الحجوزات المباعة بلا سعر موثق.', 'Some sold reservations have no verified price.')}</p>
      </div>)}
    </div>
    {section(t('أداء موظفي المبيعات', 'Salesperson performance'), <RepTable narrow={narrow} isAr={isAr} reps={report.reps} repName={repName} number={number} percent={percent} fmt={fmt} />,
      t('ملكية العميل الحالية لقياس عبء العمل. النتائج تُنسب للمسؤول المسجل على الحدث نفسه، دون افتراض أن مالك العميل الحالي هو منفذ نشاط سابق. المقارنة لا تقيس جودة العملاء المعيّنين.', 'Client ownership measures current workload. Outcomes use the assignee stored on each event; current ownership does not establish who performed past work. These figures do not adjust for assigned lead quality.'))}
    <div className="sr-std__grid">
      {section(t('أسباب الفرص الخاسرة', 'Lost opportunity reasons'), lostList, lostNote)}
      {section(t('العملاء غير المؤهلين والطلب غير المجاب', 'Unqualified clients & unmet demand'), <>{groupList(report.unqualifiedReasons, reasonLabel)}
        <div className="sr-std__lines">{line(t('طلب غير مجاب · بحاجة إلى خيار مناسب', 'Unmet demand · needs a suitable option'), number(report.searching, t('طلب غير مجاب', 'Unmet demand')))}</div></>)}
    </div>
    <p className="sr-std__meta">{t('سجلات بلا تاريخ حدث: زيارات', 'Records without event dates: visits')} <Num>{fmt(report.missingDates.visits)}</Num> · {t('مواعيد', 'appointments')} <Num>{fmt(report.missingDates.appointments)}</Num> · {t('إنجازات متابعة', 'follow-up completions')} <Num>{fmt(report.missingDates.completions)}</Num>. {t('تظهر في كل الفترات، وتُستبعد عند تحديد نطاق زمني. العملاء المؤرشفون مستبعدون.', 'Included in all time; excluded when a date range is selected. Retired clients are excluded.')}</p>
    </>}
    <Overlay open={drill !== null} onClose={() => setDrill(null)} title={drill ? `${drill.title} · ${fmt(drill.rows.length)}` : ''} phonePresentation="full-screen"
      secondary={{ label: t('إغلاق', 'Close'), onClick: () => setDrill(null) }}>
      {drill && <div className="sr-std__stack">
        <TextField label={t('بحث في كل النتائج', 'Search all results')} type="search" value={search} onChange={v => { setSearch(v); setPage(0); }} autoComplete="off" />
        <ul className="sr-std__drill" aria-label={drill.title}>
          {drillRows.slice(page * PAGE, (page + 1) * PAGE).map(r => <li key={r.id}><button type="button" className="sr-std__drill-row" onClick={() => {
            const name = Object.entries(data).find(([, rows]) => rows.some(row => row.id === r.id))?.[0];
            setDrill(null);
            if (name) navigate(`/model/${name}/${r.id}`);
          }}><bdi className="sr-std__drill-name">{label(r)}</bdi>
            <span className="sr-std__meta">{String(r.data.client_stage || r.data.visit_result || r.data.reservation_status || r.data.appointment_status || r.data.followup_status || '')}</span></button></li>)}
        </ul>
        {!drillRows.length && <p className="sr-std__body">{t('لا توجد نتائج.', 'No results.')}</p>}
        {pages > 1 && <div className="sr-std__row sr-std__row--between">
          <Button tone="secondary" disabled={!page} onClick={() => setPage(p => p - 1)}>{t('السابق', 'Previous')}</Button>
          <span className="sr-std__meta"><Num>{`${fmt(page + 1)} / ${fmt(pages)}`}</Num></span>
          <Button tone="secondary" disabled={page + 1 >= pages} onClick={() => setPage(p => p + 1)}>{t('التالي', 'Next')}</Button>
        </div>}
      </div>}
    </Overlay>
  </div>;
}

type RepRow = ReturnType<typeof computeSalesReport>['reps'][number];
function RepTable({ narrow, isAr, reps, repName, number, percent, fmt }: {
  narrow: boolean; isAr: boolean; reps: RepRow[]; repName: (id: string) => string; number: (rows: AppRecord[], title: string, value?: string) => ReactNode;
  percent: (part: number, whole: number) => string; fmt: (n: number) => string;
}) {
  const t = (ar: string, en: string) => isAr ? ar : en;
  const heads = [t('الموظف', 'Salesperson'), t('العملاء المعيّنون حاليًا', 'Currently assigned clients'), t('زيارات', 'Visits'), t('حجوزات مؤكدة', 'Confirmed reservations'), t('مبيعات موثقة', 'Verified sales'), t('الإنجاز في الموعد', 'On-time completion')];
  if (!reps.length) return <p className="sr-std__meta">{t('لا توجد سجلات مطابقة.', 'No matching records.')}</p>;
  const onTime = (r: RepRow) => (r.measured.length ? number(r.measured, repName(r.id), `${percent(r.onTime.length, r.measured.length)} (${fmt(r.measured.length)})`) : <span>—</span>);
  if (narrow) {
    return <ul className="sr-std__rep-cards">{reps.map(r => <li key={r.id || '__unknown'} className="sr-std__rep-card">
      <h4 className="sr-std__rep-name">{repName(r.id)}</h4>
      <dl className="sr-std__rep-facts">{([[heads[1], r.clients], [heads[2], r.visits], [heads[3], r.confirmed], [heads[4], r.sold]] as Array<[string, AppRecord[]]>).map(([h, rows]) =>
        <div key={h}><dt>{h}</dt><dd>{number(rows, `${repName(r.id)} · ${h}`)}</dd></div>)}
        <div><dt>{heads[5]}</dt><dd>{onTime(r)}</dd></div></dl>
    </li>)}</ul>;
  }
  return <div className="sr-std__table-box"><table className="sr-std__table">
    <thead><tr>{heads.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
    <tbody>{reps.map(r => <tr key={r.id || '__unknown'}><th scope="row">{repName(r.id)}</th>
      {[r.clients, r.visits, r.confirmed, r.sold].map((rows, i) => <td key={i}>{number(rows, `${repName(r.id)} · ${heads[i + 1]}`)}</td>)}
      <td>{onTime(r)}</td></tr>)}</tbody>
  </table></div>;
}

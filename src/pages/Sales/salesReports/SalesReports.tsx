import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, RefreshCw, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '@/stores/appStore';
import { useModelsPending } from '@/lib/bootReadiness';
import { getSalesProcessConfig } from '@/lib/salesProcess/config';
import type { AppRecord } from '@/types';
import { useIgnoredClients } from '@/lib/sales/ignoredClients';
import { salesDataFromRecords } from './load';
import { computeSalesReport, eventProject, eventRep, idOf, REPORT_MODELS, valuesOf, type Filters, type SalesData } from './metrics';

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
  const { ignored, failed: ignoredFailed } = useIgnoredClients();
  const [revision, setRevision] = useState(0);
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
  return <div className="space-y-4"><div className="flex items-center justify-between gap-3 text-sm text-charcoal/60"><span>{loadedAt && new Date(loadedAt).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone: 'Asia/Riyadh' })} · {isAr ? 'الرياض' : 'Riyadh'}</span><button className="flex items-center gap-2 border rounded-xl px-3 py-2" disabled={loading} onClick={() => setRevision(v => v + 1)}><RefreshCw size={15} className={loading ? 'animate-spin' : ''}/>{isAr ? 'تحديث' : 'Refresh'}</button></div>
    {error ? <p role="alert" className="p-4 rounded-xl bg-amber-50 text-amber-800">{isAr ? 'تعذر تحميل التقرير الكامل. أعد المحاولة.' : 'Could not load the complete report. Please retry.'}</p> : loading ? <p role="status" className="py-12 text-center text-charcoal/60">{isAr ? 'جارٍ تحميل جميع سجلات المبيعات…' : 'Loading all sales records…'}</p> : data && <SalesReportPanel data={data} isAr={isAr} names={names} projects={projects} now={loadedAt}/>}
  </div>;
}

export function SalesReportPanel({ data, isAr, names = {}, projects = {}, now = Date.now() }: { data: SalesData; isAr: boolean; names?: Record<string, string>; projects?: Record<string, string>; now?: number }) {
  const t = (ar: string, en: string) => isAr ? ar : en;
  const navigate = useNavigate();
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
  const nf = new Intl.NumberFormat(isAr ? 'ar-SA' : 'en-GB');
  const open = (title: string, rows: AppRecord[]) => { setPage(0); setSearch(''); setDrill({ title, rows }); };
  const number = (rows: AppRecord[], title: string, value?: string) => <button className="font-bold text-copper hover:underline inline-flex items-center gap-1" aria-label={`${title}: ${value ?? rows.length}`} onClick={() => open(title, rows)}>{value ?? nf.format(rows.length)}<ArrowUpRight size={13}/></button>;
  const card = (title: string, rows: AppRecord[], detail: string, value?: string) => <button onClick={() => open(title, rows)} className="text-start rounded-2xl border border-sand/40 bg-white p-5 space-y-2 hover:border-copper"><p className="text-sm text-charcoal/70">{title}</p><p className="text-3xl font-bold text-chocolate">{value ?? nf.format(rows.length)}</p><p className="text-xs text-charcoal/50">{detail}</p></button>;
  const section = (title: string, children: ReactNode, description?: string) => <section className="rounded-2xl border border-sand/40 bg-white p-4 sm:p-6 space-y-4"><h4 className="text-lg font-bold text-chocolate">{title}</h4>{description && <p className="text-xs text-charcoal/60 leading-relaxed">{description}</p>}{children}</section>;
  const resultLabel = (v: string) => ({ completed: t('مكتمل', 'Completed'), scheduled: t('مجدول', 'Scheduled'), confirmed: t('مؤكد', 'Confirmed'), rescheduled: t('أعيدت جدولته', 'Rescheduled'), cancelled: t('ملغي', 'Cancelled'), no_show: t('لم يحضر', 'No-show'), interested: t('مهتم', 'Interested'), not_interested: t('غير مهتم', 'Not interested'), considering: t('يفكر', 'Considering'), reserved: t('حجز', 'Reserved'), __unknown: t('غير مسجل', 'Not recorded') }[v] || v);
  const groupList = (groups: { key: string; rows: AppRecord[] }[]) => <div className="space-y-3">{groups.length ? groups.map(g => <div key={g.key} className="flex items-center justify-between gap-4 border-b border-sand/20 pb-2 text-sm"><span>{resultLabel(g.key)}</span>{number(g.rows, resultLabel(g.key))}</div>) : <p className="text-sm text-charcoal/50">{t('لا توجد سجلات مطابقة.', 'No matching records.')}</p>}</div>;
  const label = (r: AppRecord) => String(r.data.client_name || r.data.name || data.clients.find(c => c.id === idOf(r.data.client_id))?.data.client_name || t('سجل', 'Record'));
  const drillRows = (drill?.rows ?? []).filter(r => !search || label(r).toLocaleLowerCase().includes(search.toLocaleLowerCase()) || r.id.includes(search));
  return <div className="space-y-5">
    <div><h3 className="text-xl font-bold text-chocolate">{t('نتائج المبيعات وتقدم العملاء', 'Sales outcomes & client progress')}</h3><p className="mt-2 text-sm text-charcoal/60">{t('كل رقم يفتح السجلات التي بُني عليها. التقرير يعرض السجلات المتاحة لصلاحياتك.', 'Open any figure to inspect its records. Reports cover the records visible to your account.')}</p></div>
    <div className="flex flex-wrap gap-3 text-sm">
      <label>{t('من', 'From')}<input aria-label={t('من', 'From')} className="block border border-sand rounded-lg px-3 py-2 bg-white" type="date" value={filters.from} onChange={e => setFilters(f => ({ ...f, from: e.target.value }))}/></label>
      <label>{t('إلى', 'To')}<input aria-label={t('إلى', 'To')} className="block border border-sand rounded-lg px-3 py-2 bg-white" type="date" value={filters.to} onChange={e => setFilters(f => ({ ...f, to: e.target.value }))}/></label>
      <label>{t('موظف المبيعات', 'Salesperson')}<select aria-label={t('موظف المبيعات', 'Salesperson')} className="block border border-sand rounded-lg px-3 py-2 bg-white max-w-60" value={filters.rep} onChange={e => setFilters(f => ({ ...f, rep: e.target.value }))}><option value="">{t('الجميع', 'All')}</option><option value="__unknown">{t('غير معيّن', 'Unassigned')}</option>{repIds.map(id => <option key={id} value={id}>{repName(id)}</option>)}</select></label>
      <label>{t('مصدر العميل', 'Lead source')}<select aria-label={t('مصدر العميل', 'Lead source')} className="block border border-sand rounded-lg px-3 py-2 bg-white max-w-60" value={filters.source} onChange={e => setFilters(f => ({ ...f, source: e.target.value }))}><option value="">{t('الجميع', 'All')}</option><option value="__unknown">{t('غير مسجل', 'Not recorded')}</option>{sourceIds.map(id => <option key={id} value={id}>{id}</option>)}</select></label>
      <label>{t('المشروع', 'Project')}<select aria-label={t('المشروع', 'Project')} className="block border border-sand rounded-lg px-3 py-2 bg-white max-w-60" value={filters.project} onChange={e => setFilters(f => ({ ...f, project: e.target.value }))}><option value="">{t('جميع المشاريع', 'All projects')}</option>{projectIds.map(id => <option key={id} value={id}>{projects[id] || id}</option>)}</select></label>
      <button className="self-end border rounded-lg px-3 py-2" onClick={() => setFilters({ from: '', to: '', rep: '', source: '', project: '' })}>{t('كل الفترات · مسح المرشحات', 'All time · Clear filters')}</button>
    </div>
    <p className="text-xs text-charcoal/60 leading-relaxed">{t('المراحل والعملاء ومشكلات المتابعة لقطة حالية. التواريخ تصف المواعيد والزيارات والإنجازات حسب تاريخ الحدث المسجل؛ لا تُستخدم تواريخ الاستيراد لاحتساب عملاء جدد. نسب التحويل التاريخية غير مستنتجة من المرحلة الحالية.', 'Stages, clients and follow-up gaps are a current snapshot. Dates filter appointments, visits and completions by their recorded event date; import dates do not count as new leads. Current stages do not establish historical conversion rates.')}</p>
    {invalidRange ? <p role="alert" className="p-4 bg-amber-50 rounded-xl">{t('اختر نطاقًا صالحًا.', 'Choose a valid date range.')}</p> : <>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {card(t('عملاء نشطون', 'Active clients'), report.active, t('الوضع الحالي · دون المغلقين وغير المؤهلين', 'Current snapshot · excludes terminal stages'))}
      {card(t('زيارات مسجلة', 'Recorded visits'), report.visits, t('حسب تاريخ الزيارة المسجل', 'By recorded visit date'))}
      {card(t('حجوزات مؤكدة نشطة', 'Active confirmed reservations'), report.confirmed, t('مؤكدة وغير منتهية · تاريخ التأكيد', 'Confirmed, unexpired · confirmation date'))}
      {card(t('عملاء بمتابعات متأخرة', 'Clients with overdue follow-ups'), report.overdueClients, t('العملاء الفريدون · الوضع الحالي', 'Unique clients · current snapshot'))}
    </div>
    {section(t('مراحل العملاء الحالية', 'Current client stages'), <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">{getSalesProcessConfig().stages.map(stage => { const rows = report.stages.find(g => g.key === stage.value)?.rows ?? []; const name = isAr ? stage.label_ar : stage.label_en; return <div key={stage.value} className="border border-sand/30 rounded-xl p-3 space-y-2"><div className="text-xs text-charcoal/70">{name}</div>{number(rows, name)}</div>; })}{report.stages.filter(g => !getSalesProcessConfig().stages.some(s => s.value === g.key)).map(g => <div key={g.key}>{g.key} {number(g.rows, g.key)}</div>)}</div>, t('عدد العملاء في كل مرحلة الآن؛ ليس عدد الصفقات التي انتقلت بين المراحل خلال الفترة. العميل المرتبط بمشروع قد يكون له نشاط في مشاريع أخرى.', 'Clients at each stage now, rather than transitions during the period. A client linked to a project may also have activity in other projects.'))}
    <div className="grid lg:grid-cols-2 gap-5">
      {section(t('المواعيد', 'Appointments'), groupList(report.appointmentResults), t('حسب تاريخ الموعد. لا يُستنتج الحضور من وجود موعد فقط.', 'By appointment date. A booking alone does not establish attendance.'))}
      {section(t('نتائج الزيارات', 'Visit outcomes'), groupList(report.visitResults), t('نتائج الزيارات المسجلة؛ لا تُنسب لموظف دون تعيين مسجل.', 'Recorded visit outcomes; staff credit requires a recorded event assignee.'))}
      {section(t('متابعة العملاء', 'Client follow-up'), <div className="space-y-3">{[[t('بلا إجراء تالٍ', 'Without a next action'), report.noAction], [t('عملاء بلا مسؤول', 'Unassigned clients'), report.unassigned], [t('متابعات متأخرة', 'Overdue follow-ups'), report.overdue], [t('متابعات مكتملة في الفترة', 'Follow-ups completed in period'), report.completed]].map(([title, rows]) => <div key={String(title)} className="flex justify-between gap-3 text-sm"><span>{String(title)}</span>{number(rows as AppRecord[], String(title))}</div>)}<div className="flex justify-between text-sm"><span>{t('الإنجاز في الموعد', 'On-time completion')}</span>{report.measured.length ? number(report.measured, t('الإنجاز في الموعد', 'On-time completion'), `${nf.format(Math.round(100 * report.onTime.length / report.measured.length))}%`) : '—'}</div><p className="text-xs text-charcoal/50">{t('يُقاس الالتزام فقط عند وجود تاريخ استحقاق وتاريخ إنجاز. عدد السجلات القابلة للقياس:', 'On-time rate requires both scheduled and actual completion dates. Measurable records:')} {nf.format(report.measured.length)}</p></div>)}
      {section(t('الحجوزات والمبيعات المثبتة', 'Reservations & verified sales'), <div className="space-y-3">{[[t('مسودات طلب الحجز', 'Reservation drafts'), report.drafts], [t('حجوزات مؤكدة نشطة', 'Active confirmed reservations'), report.confirmed], [t('حجوزات ملغاة', 'Cancelled reservations'), report.cancelled], [t('حجوزات منتهية', 'Expired reservations'), report.expired], [t('وحدات بيعت بحجز موثق', 'Verified sold reservations'), report.sold]].map(([title, rows]) => <div key={String(title)} className="flex justify-between gap-3 text-sm"><span>{String(title)}</span>{number(rows as AppRecord[], String(title))}</div>)}<div className="flex justify-between text-sm"><span>{t('قيمة المبيعات الموثقة', 'Verified sales value')}</span>{number(report.pricedSold, t('قيمة المبيعات الموثقة', 'Verified sales value'), `${nf.format(report.soldValue)} ${t('ر.س', 'SAR')}`)}</div><p className="text-xs text-charcoal/50">{t('القيمة من السعر المتفق عليه لحجز مباع بتاريخ بيع؛ علامة «مغلق ناجح» للعميل لا تثبت قيمة بيع. المسودات والإلغاء حسب تاريخ الحجز؛ الانتهاء حسب تاريخ الانتهاء.', 'Value uses agreed prices on sold reservations with a sale date; a Closed Won client stage does not establish sale value. Drafts/cancellations use reservation date; expiry uses expiry date.')} {report.sold.length > report.pricedSold.length && t('بعض الحجوزات المباعة بلا سعر موثق.', 'Some sold reservations have no verified price.')}</p></div>)}
    </div>
    {section(t('أداء موظفي المبيعات', 'Salesperson performance'), <div className="overflow-x-auto"><table className="w-full text-sm text-start"><thead><tr>{[t('الموظف', 'Salesperson'), t('العملاء المعيّنون حاليًا', 'Currently assigned clients'), t('زيارات', 'Visits'), t('حجوزات مؤكدة', 'Confirmed reservations'), t('مبيعات موثقة', 'Verified sales'), t('الإنجاز في الموعد', 'On-time completion')].map(s => <th className="text-start p-3 border-b whitespace-nowrap font-medium text-charcoal/60" key={s}>{s}</th>)}</tr></thead><tbody>{report.reps.map(r => <tr key={r.id || '__unknown'} className="border-b border-sand/20"><td className="p-3 whitespace-nowrap">{repName(r.id)}</td>{[r.clients, r.visits, r.confirmed, r.sold].map((rows, i) => <td className="p-3" key={i}>{number(rows, repName(r.id))}</td>)}<td className="p-3 whitespace-nowrap">{r.measured.length ? number(r.measured, repName(r.id), `${nf.format(Math.round(100 * r.onTime.length / r.measured.length))}% (${nf.format(r.measured.length)})`) : '—'}</td></tr>)}</tbody></table>{!report.reps.length && <p className="py-4 text-charcoal/50">{t('لا توجد سجلات مطابقة.', 'No matching records.')}</p>}</div>, t('ملكية العميل الحالية لقياس عبء العمل. النتائج تُنسب للمسؤول المسجل على الحدث نفسه، دون افتراض أن مالك العميل الحالي هو منفذ نشاط سابق. المقارنة لا تقيس جودة العملاء المعيّنين.', 'Client ownership measures current workload. Outcomes use the assignee stored on each event; current ownership does not establish who performed past work. These figures do not adjust for assigned lead quality.'))}
    <div className="grid lg:grid-cols-2 gap-5">{section(t('أسباب الفرص الخاسرة', 'Lost opportunity reasons'), groupList(report.lostReasons), t('عميل واحد لكل سبب مسجل؛ دون تكرار أسباب المتابعات.', 'One client per stored reason; follow-up reasons are not counted again.'))}{section(t('العملاء غير المؤهلين والطلب غير المجاب', 'Unqualified clients & unmet demand'), <>{groupList(report.unqualifiedReasons)}<div className="flex justify-between text-sm pt-3"><span>{t('طلب غير مجاب · بحاجة إلى خيار مناسب', 'Unmet demand · needs a suitable option')}</span>{number(report.searching, t('طلب غير مجاب', 'Unmet demand'))}</div></>)}</div>
    <p className="text-xs text-charcoal/50">{t('سجلات بلا تاريخ حدث: زيارات', 'Records without event dates: visits')} {nf.format(report.missingDates.visits)} · {t('مواعيد', 'appointments')} {nf.format(report.missingDates.appointments)} · {t('إنجازات متابعة', 'follow-up completions')} {nf.format(report.missingDates.completions)}. {t('تظهر في كل الفترات، وتُستبعد عند تحديد نطاق زمني. العملاء المؤرشفون مستبعدون.', 'Included in all time; excluded when a date range is selected. Retired clients are excluded.')}</p>
    </>}
    {drill && <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-3" onClick={() => setDrill(null)}><div role="dialog" aria-modal="true" aria-label={drill.title} className="bg-white rounded-2xl w-full max-w-3xl max-h-[85vh] overflow-auto p-5 space-y-4" onClick={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape') setDrill(null); }}><div className="flex items-center justify-between gap-3"><h4 className="font-bold text-chocolate">{drill.title} · {nf.format(drill.rows.length)}</h4><button autoFocus aria-label={t('إغلاق', 'Close')} onClick={() => setDrill(null)}><X size={22}/></button></div><input aria-label={t('بحث في كل النتائج', 'Search all results')} placeholder={t('بحث في كل النتائج', 'Search all results')} className="w-full border rounded-lg px-3 py-2" value={search} onChange={e => { setSearch(e.target.value); setPage(0); }}/><div className="space-y-2">{drillRows.slice(page * 50, (page + 1) * 50).map(r => <button key={r.id} className="w-full flex justify-between gap-3 text-start p-3 border border-sand/30 rounded-xl" onClick={() => { const name = Object.entries(data).find(([, rows]) => rows.some(row => row.id === r.id))?.[0]; if (name) navigate(`/model/${name}/${r.id}`); }}><span>{label(r)}<small className="block text-xs text-charcoal/50">{String(r.data.client_stage || r.data.visit_result || r.data.reservation_status || r.data.appointment_status || r.data.followup_status || '')}</small></span><ArrowUpRight size={16}/></button>)}{!drillRows.length && <p>{t('لا توجد نتائج.', 'No results.')}</p>}</div><div className="flex justify-between items-center text-sm"><button disabled={!page} onClick={() => setPage(p => p - 1)}>{t('السابق', 'Previous')}</button><span>{nf.format(page + 1)} / {nf.format(Math.max(1, Math.ceil(drillRows.length / 50)))}</span><button disabled={(page + 1) * 50 >= drillRows.length} onClick={() => setPage(p => p + 1)}>{t('التالي', 'Next')}</button></div></div></div>}
  </div>;
}

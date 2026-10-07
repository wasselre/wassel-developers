import { metricDef, unansweredBreakdown, type Call } from './callMetrics';
import { numberText } from './labels';
import type { Drilldown } from './CallDrilldown';

const LABELS = {
  abandoned: ['متروكة في الانتظار / بعد التوجيه', 'Left waiting / after routing', 'انقطاع المتصل بعد التوجيه أو انتهاء مهلة الرد. المكالمات خارج ساعات العمل تُعد في صف خارج الدوام فقط.', 'Caller hangup after routing or answer timeout. Calls outside working hours appear only in the outside-hours row.'],
  dropped: ['انقطاع داخل القائمة الآلية', 'Disconnected in automated menu', 'انقطع الاتصال داخل القائمة الآلية قبل التوجيه لموظف. المكالمات خارج ساعات العمل تُعد في صف خارج الدوام فقط.', 'Disconnected inside the automated menu before agent routing. Calls outside working hours appear only in the outside-hours row.'],
  out_of_hours: ['خارج ساعات العمل', 'Outside working hours', 'غير المجابة التي بدأت قبل ٨ صباحًا أو من ٤ عصرًا بتوقيت الرياض، حسب الوقت الفعلي؛ لا يعتمد على تصنيف مقسم.', 'Unanswered calls starting before 8 AM or at/after 4 PM Riyadh time, using actual timestamps independently of Maqsam labels.'],
  other: ['سبب غير محدد / بلا معالجة', 'Unspecified reason / no handling', 'لا يوجد سبب انتظار أو قائمة آلية مثبت. يشمل المكالمات أثناء ٨ صباحًا–٤ عصرًا حتى لو صنّفها مقسم خارج الدوام. وقت غير متاح لا يُعتبر خارج الدوام.', 'No supported waiting/menu reason. Includes calls during 8 AM–4 PM even if Maqsam labels them outside hours. Missing timestamps do not establish outside hours.'],
} as const;

export default function UnansweredCard({ calls, previous, previousContext, context, isAr, available, detailsAvailable, onDrill }: {
  calls: Call[]; previous?: Call[]; previousContext: string; context: string; isAr: boolean;
  available: boolean; detailsAvailable: boolean; onDrill: (selection: Drilldown) => void;
}) {
  const { total, reasons } = unansweredBreakdown(calls);
  const title = isAr ? 'غير المجابة' : 'Unanswered';
  const explanation = isAr ? 'الواردة ذات وقت معالجة مسجل يساوي صفرًا أو خالٍ في المصدر، بما فيها خارج الدوام.' : 'Inbound calls with handling time recorded as zero or null in the source, including outside hours.';
  const shareHelp = isAr ? 'النسبة من إجمالي المكالمات الواردة غير المجابة في الفترة والفلاتر المختارة.' : 'Percentage of all unanswered inbound calls in the selected period and filters.';
  const allShareHelp = isAr ? 'النسبة من كل المكالمات الواردة والصادرة في الفترة والفلاتر المختارة.' : 'Percentage of all calls, including inbound and outbound, in the selected period and filters.';
  const totalDrill = (rows: Call[], label: string) => onDrill({ title, context: label, result: unansweredBreakdown(rows).total, explanation });
  return <article data-testid="unanswered-card" className="card p-5 min-[450px]:col-span-2 space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h3 className="text-sm font-medium text-charcoal/65 mb-3">{title}</h3>{available ? <button data-testid="metric-unansweredInbound" onClick={() => totalDrill(calls, context)} aria-label={`${title}: ${numberText(total.value, 'count', isAr)}`} className="text-3xl sm:text-4xl font-bold text-chocolate hover:text-copper underline decoration-dotted decoration-sand underline-offset-8">{numberText(total.value, 'count', isAr)}</button> : <span className="text-3xl text-charcoal/40">—</span>}</div>
      <p className="text-xs text-charcoal/50 max-w-60 leading-relaxed">{isAr ? 'مكالمات واردة غير مجابة · كل الأوقات' : 'Unanswered inbound calls · all hours'}</p>
    </div>
    {available && detailsAvailable ? <div className="space-y-3">
      <div className="grid grid-cols-[minmax(0,1fr)_2.5rem_4rem_4rem] gap-x-2 text-xs text-charcoal/45"><span>{isAr ? 'سبب عدم الإجابة' : 'Unanswered reason'}</span><span className="text-end">{isAr ? 'المكالمات' : 'Calls'}</span><span className="text-end">{isAr ? '% غير المجابة' : '% unanswered'}</span><span className="text-end">{isAr ? '% كل المكالمات' : '% all calls'}</span></div>
      {reasons.map(({ reason, count, share, allShare }) => {
        const [ar, en, arHelp, enHelp] = LABELS[reason], label = isAr ? ar : en, help = isAr ? arHelp : enHelp;
        return <div key={reason} className="border-t border-sand/30 pt-3 space-y-2">
          <div className="grid grid-cols-[minmax(0,1fr)_2.5rem_4rem_4rem] items-center gap-x-2 text-sm">
            <span title={help} className="text-charcoal/70 leading-relaxed">{label}</span>
            <button data-testid={`unanswered-${reason}-count`} aria-label={`${label}: ${numberText(count.value, 'count', isAr)} ${isAr ? 'مكالمة' : 'calls'}`} onClick={() => onDrill({ title: label, context, result: count, explanation: help })} className="text-end font-bold text-copper underline decoration-dotted underline-offset-4">{numberText(count.value, 'count', isAr)}</button>
            <button data-testid={`unanswered-${reason}-share`} aria-label={`${label} · ${isAr ? 'من غير المجابة' : 'of unanswered'}: ${numberText(share.value, 'percent', isAr)}`} onClick={() => onDrill({ title: label, context, result: share, metric: { ...metricDef('unansweredInbound'), unit: 'percent', arHelp: shareHelp, enHelp: shareHelp }, explanation: `${help} ${shareHelp}` })} className="text-end font-bold text-copper underline decoration-dotted underline-offset-4">{numberText(share.value, 'percent', isAr)}</button>
            <button data-testid={`unanswered-${reason}-all-share`} aria-label={`${label} · ${isAr ? 'من كل المكالمات' : 'of all calls'}: ${numberText(allShare.value, 'percent', isAr)}`} onClick={() => onDrill({ title: label, context, result: allShare, metric: { ...metricDef('unansweredInbound'), unit: 'percent', arHelp: allShareHelp, enHelp: allShareHelp }, explanation: `${help} ${allShareHelp}` })} className="text-end font-bold text-copper underline decoration-dotted underline-offset-4">{numberText(allShare.value, 'percent', isAr)}</button>
          </div>
          <div aria-hidden="true" className="h-1.5 rounded-full bg-cream overflow-hidden"><div className="h-full rounded-full bg-copper/60" style={{ width: `${share.value ?? 0}%` }}/></div>
        </div>;
      })}
      <p className="text-xs text-charcoal/45 leading-relaxed">{isAr ? 'ساعات العمل: ٨ صباحًا–٤ عصرًا بتوقيت الرياض، حسب بداية المكالمة. تُحسب كل مكالمة في سبب واحد. النسب من غير المجابة ومن كل المكالمات المختارة.' : 'Working hours: 8 AM–4 PM Riyadh, based on call start. Each call appears in one reason only. Shares use unanswered calls and all selected calls.'}</p>
    </div> : <p className="text-sm text-charcoal/50">{!available ? (isAr ? 'وقت المعالجة غير متاح لصلاحياتك.' : 'Handling-time fields are unavailable under your permissions.') : (isAr ? 'تفاصيل الأسباب غير متاحة لصلاحياتك.' : 'Detailed reasons are unavailable under your permissions.')}</p>}
    {available && previous && <div className="pt-3 border-t border-sand/40 flex flex-wrap gap-2 items-center text-xs text-charcoal/50"><span>{isAr ? 'الفترة السابقة' : 'Previous period'}</span><button onClick={() => totalDrill(previous, previousContext)} className="font-bold text-copper underline decoration-dotted">{numberText(unansweredBreakdown(previous).total.value, 'count', isAr)}</button></div>}
  </article>;
}

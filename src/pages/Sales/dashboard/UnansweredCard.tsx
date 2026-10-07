import { metricDef, unansweredBreakdown, type Call } from './callMetrics';
import { numberText } from './labels';
import type { Drilldown } from './CallDrilldown';

const LABELS = {
  abandoned: ['متروكة في الانتظار / بعد التوجيه', 'Left waiting / after routing', 'انقطاع المتصل بعد التوجيه أو انتهاء مهلة الرد؛ لا تميّز الحالة بينهما.', 'Caller hangup after routing or answer timeout; the recorded state does not distinguish them.'],
  dropped: ['انقطاع داخل القائمة الآلية', 'Disconnected in automated menu', 'انقطع الاتصال داخل القائمة الآلية قبل التوجيه لموظف.', 'Disconnected inside the automated menu before routing to an agent.'],
  out_of_hours: ['خارج الدوام حسب مقسم', 'Outside hours · Maqsam', 'المكالمات التي صنّفها مقسم خارج الدوام، حسب الحالة المسجلة.', 'Calls Maqsam labelled outside hours, using the recorded outcome.'],
  other: ['أسباب أخرى مسجلة', 'Other recorded reasons', 'حالات واردة غير مجابة أخرى؛ تعرض السجلات الحالة الفعلية لكل مكالمة.', 'Other unsuccessful inbound outcomes; supporting records show each call’s actual outcome.'],
} as const;

export default function UnansweredCard({ calls, previous, previousContext, context, isAr, detailsAvailable, onDrill }: {
  calls: Call[]; previous?: Call[]; previousContext: string; context: string; isAr: boolean;
  detailsAvailable: boolean; onDrill: (selection: Drilldown) => void;
}) {
  const { total, reasons } = unansweredBreakdown(calls);
  const title = isAr ? 'غير المجابة' : 'Unanswered';
  const explanation = isAr ? 'كل المكالمات الواردة التي انتهت دون إجابة، بما فيها خارج الدوام.' : 'All inbound calls that ended unanswered, including outside hours.';
  const shareHelp = isAr ? 'النسبة من إجمالي المكالمات الواردة غير المجابة في الفترة والفلاتر المختارة.' : 'Percentage of all unanswered inbound calls in the selected period and filters.';
  const totalDrill = (rows: Call[], label: string) => onDrill({ title, context: label, result: unansweredBreakdown(rows).total, explanation });
  return <article data-testid="unanswered-card" className="card p-5 min-[450px]:col-span-2 space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h3 className="text-sm font-medium text-charcoal/65 mb-3">{title}</h3><button data-testid="metric-unansweredInbound" onClick={() => totalDrill(calls, context)} aria-label={`${title}: ${numberText(total.value, 'count', isAr)}`} className="text-3xl sm:text-4xl font-bold text-chocolate hover:text-copper underline decoration-dotted decoration-sand underline-offset-8">{numberText(total.value, 'count', isAr)}</button></div>
      <p className="text-xs text-charcoal/50 max-w-60 leading-relaxed">{isAr ? 'مكالمات واردة غير مجابة · كل الأوقات' : 'Unanswered inbound calls · all hours'}</p>
    </div>
    {detailsAvailable ? <div className="space-y-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-4 text-xs text-charcoal/45"><span>{isAr ? 'السبب المسجل' : 'Recorded reason'}</span><span>{isAr ? 'المكالمات' : 'Calls'}</span><span>{isAr ? 'النسبة' : 'Share'}</span></div>
      {reasons.map(({ reason, count, share }) => {
        const [ar, en, arHelp, enHelp] = LABELS[reason], label = isAr ? ar : en, help = isAr ? arHelp : enHelp;
        return <div key={reason} className="border-t border-sand/30 pt-3 space-y-2">
          <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 text-sm">
            <span title={help} className="text-charcoal/70 leading-relaxed">{label}</span>
            <button data-testid={`unanswered-${reason}-count`} aria-label={`${label}: ${numberText(count.value, 'count', isAr)} ${isAr ? 'مكالمة' : 'calls'}`} onClick={() => onDrill({ title: label, context, result: count, explanation: help })} className="font-bold text-copper underline decoration-dotted underline-offset-4">{numberText(count.value, 'count', isAr)}</button>
            <button data-testid={`unanswered-${reason}-share`} aria-label={`${label}: ${numberText(share.value, 'percent', isAr)}`} onClick={() => onDrill({ title: label, context, result: share, metric: { ...metricDef('unansweredInbound'), unit: 'percent', arHelp: shareHelp, enHelp: shareHelp }, explanation: `${help} ${shareHelp}` })} className="font-bold text-copper underline decoration-dotted underline-offset-4">{numberText(share.value, 'percent', isAr)}</button>
          </div>
          <div aria-hidden="true" className="h-1.5 rounded-full bg-cream overflow-hidden"><div className="h-full rounded-full bg-copper/60" style={{ width: `${share.value ?? 0}%` }}/></div>
        </div>;
      })}
      <p className="text-xs text-charcoal/45 leading-relaxed">{shareHelp} {isAr ? 'انقطاع القائمة لا يثبت رفضها؛ حالة الانتظار تجمع انقطاع المتصل وانتهاء مهلة الرد.' : 'Menu disconnection does not establish refusal; the waiting outcome combines caller hangups and answer timeouts.'}</p>
    </div> : <p className="text-sm text-charcoal/50">{isAr ? 'تفاصيل الأسباب غير متاحة لصلاحياتك.' : 'Detailed reasons are unavailable under your permissions.'}</p>}
    {previous && <div className="pt-3 border-t border-sand/40 flex flex-wrap gap-2 items-center text-xs text-charcoal/50"><span>{isAr ? 'الفترة السابقة' : 'Previous period'}</span><button onClick={() => totalDrill(previous, previousContext)} className="font-bold text-copper underline decoration-dotted">{numberText(unansweredBreakdown(previous).total.value, 'count', isAr)}</button></div>}
  </article>;
}

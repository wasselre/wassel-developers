import { answeredBreakdown, metricDef, unansweredBreakdown, type Call } from './callMetrics';
import { numberText } from './labels';
import type { Drilldown } from './CallDrilldown';
import { INBOUND_SHARE_HELP } from './OutcomeCardHeader';

const PERIODS = {
  working_hours: ['أثناء ساعات العمل', 'During working hours'],
  outside_hours: ['خارج ساعات العمل', 'Outside working hours'],
  unknown: ['وقت غير متاح', 'Start time unavailable'],
} as const;
const REASONS = {
  after_ringing: ['بعد الرنين أثناء ساعات العمل', 'After ringing during working hours', 'الواردة غير المجابة ذات وقت رنين مسجل أكبر من صفر، التي بدأت خلال ساعات العمل المحددة في إعدادات التغطية. لا يميّز التوقيت بين انقطاع المتصل وانتهاء مهلة الرد.', 'Unanswered inbound calls with positive recorded ringing, starting during the working hours set in Coverage settings. Timing does not distinguish caller hangup from answer timeout.'],
  dropped: ['انقطاع داخل القائمة الآلية', 'Disconnected in automated menu', 'انقطع الاتصال داخل القائمة الآلية قبل التوجيه لموظف. المكالمات خارج ساعات العمل تُعد في صف خارج الدوام فقط.', 'Disconnected inside the automated menu before agent routing. Calls outside working hours appear only in the outside-hours row.'],
  out_of_hours: ['خارج ساعات العمل', 'Outside working hours', 'كل الواردة غير المجابة التي بدأت خارج ساعات العمل المحددة، بما فيها المكالمات التي رنّت والمنقطعة داخل القائمة الآلية. حسب الوقت الفعلي دون تصنيف مقسم، ولا تتكرر في الصفوف الأخرى.', 'All unanswered inbound calls starting outside configured working hours, including calls that rang and automated-menu disconnections. Uses actual timestamps independently of Maqsam labels; counted only in this row.'],
  other: ['سبب غير محدد / بلا معالجة', 'Unspecified reason / no handling', 'غير المجابة التي لا يثبت توقيتها رنينًا أثناء ساعات العمل أو اتصالًا خارج ساعات العمل، ولا تحمل سبب انقطاع داخل القائمة الآلية. يشمل الانتظار دون رنين مثبت والوقت غير المتاح.', 'Unanswered calls without confirmed ringing during working hours, confirmed outside-hours timing, or a recorded automated-menu disconnection. Includes waiting without confirmed ringing and unavailable start times.'],
} as const;

export default function OutcomeBreakdown({ outcome, calls, context, isAr, detailsAvailable, ringingAvailable, onDrill }: {
  outcome: 'answered' | 'unanswered'; calls: Call[]; context: string; isAr: boolean;
  detailsAvailable: boolean; ringingAvailable: boolean; onDrill: (selection: Drilldown) => void;
}) {
  const isAnswered = outcome === 'answered', id = isAnswered ? 'answeredInbound' : 'unansweredInbound';
  const title = isAnswered ? (isAr ? 'المجابة' : 'Answered') : (isAr ? 'غير المجابة' : 'Unanswered');
  const shareHelp = {
    ar: `النسبة من إجمالي المكالمات الواردة ${isAnswered ? 'المجابة' : 'غير المجابة'} في الفترة والفلاتر المختارة.`,
    en: `Percentage of all ${isAnswered ? 'answered' : 'unanswered'} inbound calls in the selected period and filters.`,
  };
  const hoursHelp = isAr ? 'ساعات العمل: ورديات التغطية في إعدادات مساحة المبيعات ناقص الإجازات، حسب بداية المكالمة الفعلية.' : 'Working hours: the Sales coverage shifts minus closures (Settings → Workspaces), based on actual call start.';
  if (!isAnswered && (!detailsAvailable || !ringingAvailable)) return <p className="text-sm text-charcoal/50">{isAr ? 'تفاصيل الأسباب غير متاحة لصلاحياتك.' : 'Detailed reasons are unavailable under your permissions.'}</p>;
  const rows = isAnswered
    ? answeredBreakdown(calls).periods.map(({ period, ...values }) => ({ key: period, label: PERIODS[period][isAr ? 0 : 1], help: hoursHelp, ...values }))
    : unansweredBreakdown(calls).reasons.map(({ reason, ...values }) => ({ key: reason, label: REASONS[reason][isAr ? 0 : 1], help: REASONS[reason][isAr ? 2 : 3], ...values }));
  const buttonClass = 'font-bold text-copper underline decoration-dotted underline-offset-4 hover:text-chocolate';
  return <table data-testid={`${outcome}-breakdown-table`} className="w-full table-fixed text-sm">
    <colgroup><col/><col className="w-12"/><col className="w-16"/><col className="w-16"/></colgroup>
    <thead><tr className="text-xs text-charcoal/45"><th scope="col" className="text-start pb-3 font-normal">{isAnswered ? (isAr ? 'بداية المكالمة' : 'Call-start window') : (isAr ? 'سبب عدم الإجابة' : 'Unanswered reason')}</th><th scope="col" className="text-end pb-3 font-normal">{isAr ? 'المكالمات' : 'Calls'}</th><th scope="col" className="text-end pb-3 font-normal">{isAnswered ? (isAr ? '% المجابة' : '% answered') : (isAr ? '% غير المجابة' : '% unanswered')}</th><th scope="col" className="text-end pb-3 font-normal">{isAr ? '% كل الواردة' : '% all inbound'}</th></tr></thead>
    {rows.map(({ key, label, help, count, share, allShare }) => <tbody key={key} data-testid={`${outcome}-table-${key}`}>
      <tr className="border-t border-sand/30">
        <th scope="row" className="text-start font-normal text-charcoal/70 leading-relaxed py-3 pe-2">{label}</th>
        <td className="text-end py-3"><button data-testid={`${outcome}-table-${key}-count`} aria-label={`${label}: ${numberText(count.value, 'count', isAr)}`} className={buttonClass} onClick={() => onDrill({ title: `${title} · ${label}`, context, result: count, explanation: help })}>{numberText(count.value, 'count', isAr)}</button></td>
        <td className="text-end py-3"><button data-testid={`${outcome}-table-${key}-share`} aria-label={`${label} · ${isAr ? `من ${title}` : `of ${outcome}`}: ${numberText(share.value, 'percent', isAr)}`} className={buttonClass} onClick={() => onDrill({ title: `${title} · ${label}`, context, result: share, metric: { ...metricDef(id), unit: 'percent', arHelp: `${help} ${shareHelp.ar}`, enHelp: `${help} ${shareHelp.en}` } })}>{numberText(share.value, 'percent', isAr)}</button></td>
        <td className="text-end py-3"><button data-testid={`${outcome}-table-${key}-all-share`} aria-label={`${label} · ${isAr ? 'من كل الواردة' : 'of all inbound'}: ${numberText(allShare.value, 'percent', isAr)}`} className={buttonClass} onClick={() => onDrill({ title: `${title} · ${label}`, context, result: allShare, metric: { ...metricDef(id), unit: 'percent', arHelp: `${help} ${INBOUND_SHARE_HELP.ar}`, enHelp: `${help} ${INBOUND_SHARE_HELP.en}` } })}>{numberText(allShare.value, 'percent', isAr)}</button></td>
      </tr>
      <tr aria-hidden="true"><td colSpan={4} className="pb-3"><div className="h-1.5 rounded-full bg-cream overflow-hidden"><div className="h-full rounded-full bg-copper/60" style={{ width: `${share.value ?? 0}%` }}/></div></td></tr>
    </tbody>)}
  </table>;
}

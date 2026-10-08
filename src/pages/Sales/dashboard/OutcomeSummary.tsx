import { metricDef, outcomeSummary, type Call, type MetricResult } from './callMetrics';
import { numberText } from './labels';
import type { Drilldown } from './CallDrilldown';
import OutcomeCardHeader, { INBOUND_SHARE_HELP, OutcomeRateGroup, type OutcomeRate } from './OutcomeCardHeader';
import OutcomeBreakdown from './OutcomeBreakdown';

export type OutcomeSummaryProps = {
  calls: Call[]; previous?: Call[]; previousContext: string; context: string; isAr: boolean;
  available: boolean; ringingAvailable: boolean; detailsAvailable?: boolean; onDrill: (selection: Drilldown) => void;
};

export default function OutcomeSummary({ outcome, calls, previous, previousContext, context, isAr, available, ringingAvailable, detailsAvailable = true, onDrill }: OutcomeSummaryProps & { outcome: 'answered' | 'unanswered' }) {
  const summary = outcomeSummary(calls, outcome), isAnswered = outcome === 'answered';
  const id = isAnswered ? 'answeredInbound' : 'unansweredInbound';
  const title = isAnswered ? (isAr ? 'المجابة' : 'Answered') : (isAr ? 'غير المجابة' : 'Unanswered');
  const outsideTitle = isAr ? 'خارج ساعات العمل' : 'Outside working hours';
  const evidence = isAnswered
    ? { ar: 'الواردة ذات وقت معالجة مسجل أكبر من صفر.', en: 'Inbound calls with positive recorded handling time.' }
    : { ar: 'الواردة ذات وقت معالجة مسجل يساوي صفرًا أو خالٍ في المصدر.', en: 'Inbound calls with handling time recorded as zero or null in the source.' };
  const clock = { ar: 'ساعات العمل من ٨ صباحًا إلى ما قبل ٤ عصرًا بتوقيت الرياض، حسب بداية المكالمة. خارج ساعات العمل: قبل ٨ صباحًا أو من ٤ عصرًا. الوقت غير المتاح يدخل في الإجمالي فقط. لا يعتمد على تصنيف مقسم.', en: 'Working hours are 8 AM inclusive to 4 PM exclusive Riyadh, based on call start. Outside hours: before 8 AM or at/after 4 PM. Missing start times enter only the overall total. Provider labels do not determine hours.' };
  const explanation = `${isAr ? evidence.ar : evidence.en} ${isAr ? clock.ar : clock.en}`;
  const makeRate = (key: string, ar: string, en: string, result: MetricResult, ringing = false, outside = false): OutcomeRate => {
    const cohort = outside ? { ar: 'الواردة خارج ساعات العمل', en: 'inbound calls outside working hours' } : { ar: 'الواردة أثناء ساعات العمل', en: 'inbound calls during working hours' };
    const denominator = ringing ? { ar: `${cohort.ar} ذات رنين مسجل أكبر من صفر أو معالجة أكبر من صفر`, en: `${cohort.en} with positive recorded ringing or handling time` } : cohort;
    const ringingEvidence = ringing && !isAnswered ? { ar: ' يتطلب رنينًا مسجلًا أكبر من صفر.', en: ' Requires positive recorded ringing.' } : { ar: '', en: '' };
    return { id: key, result, available: !ringing || ringingAvailable, metric: { ...metricDef(id), unit: 'percent', ar, en, arHelp: `${evidence.ar}${ringingEvidence.ar} ÷ ${denominator.ar} × ١٠٠. ${clock.ar}`, enHelp: `${evidence.en}${ringingEvidence.en} ÷ all ${denominator.en} × 100. ${clock.en}` } };
  };
  const rates: OutcomeRate[] = [
    { id: `${id}-total-share`, result: summary.totalShare, available: true, metric: { ...metricDef(id), unit: 'percent', ar: isAnswered ? 'معدل الإجابة من كل الواردة' : 'معدل عدم الإجابة من كل الواردة', en: isAnswered ? 'Answer rate of all inbound calls' : 'Unanswered rate of all inbound calls', arHelp: `${evidence.ar} ${INBOUND_SHARE_HELP.ar}`, enHelp: `${evidence.en} ${INBOUND_SHARE_HELP.en}` } },
    makeRate(isAnswered ? 'metric-answerRate' : 'metric-unansweredRate', isAnswered ? 'إجمالي معدل الرد أثناء ساعات العمل' : 'إجمالي معدل عدم الإجابة أثناء ساعات العمل', isAnswered ? 'Total response rate during working hours' : 'Total unanswered rate during working hours', summary.workingHours.rate),
    makeRate(isAnswered ? 'metric-agentAnswerRate' : 'metric-agentUnansweredRate', isAnswered ? 'معدل الإجابة بعد الرنين أثناء ساعات العمل' : 'معدل عدم الإجابة بعد الرنين أثناء ساعات العمل', isAnswered ? 'Answer rate after ringing during working hours' : 'Unanswered rate after ringing during working hours', summary.workingHours.afterRingingRate, true),
  ];
  const outsideRates = [
    makeRate(isAnswered ? 'metric-outsideAnswerRate' : 'metric-outsideUnansweredRate', isAnswered ? 'إجمالي معدل الرد خارج ساعات العمل' : 'إجمالي معدل عدم الإجابة خارج ساعات العمل', isAnswered ? 'Total response rate outside working hours' : 'Total unanswered rate outside working hours', summary.outsideHours.rate, false, true),
    makeRate(isAnswered ? 'metric-outsideAgentAnswerRate' : 'metric-outsideAgentUnansweredRate', isAnswered ? 'معدل الإجابة بعد الرنين خارج ساعات العمل' : 'معدل عدم الإجابة بعد الرنين خارج ساعات العمل', isAnswered ? 'Answer rate after ringing outside working hours' : 'Unanswered rate after ringing outside working hours', summary.outsideHours.afterRingingRate, true, true),
  ];
  return <article data-testid={`${outcome}-card`} className="card p-5 flex flex-col gap-6 min-w-0">
    <OutcomeCardHeader title={title} countId={`metric-${id}`} total={summary.total} rates={rates} context={context} explanation={explanation} isAr={isAr} available={available} onDrill={onDrill}/>
    {available && <div className="flex-1 pt-5 border-t border-sand/40"><OutcomeBreakdown outcome={outcome} calls={calls} context={context} isAr={isAr} detailsAvailable={detailsAvailable} ringingAvailable={ringingAvailable} onDrill={onDrill}/></div>}
    <div data-testid={`${outcome}-outside-hours`} className="pt-5 border-t border-sand/40 space-y-4"><h4 className="text-sm font-semibold text-chocolate">{outsideTitle}</h4><OutcomeRateGroup title={`${title} · ${outsideTitle}`} countId={`${outcome}-outside_hours-count`} total={summary.outsideHours.total} rates={outsideRates} context={context} explanation={explanation} isAr={isAr} available={available} onDrill={onDrill}/></div>
    {!available && <p className="text-sm text-charcoal/50">{isAr ? 'وقت المعالجة غير متاح لصلاحياتك.' : 'Handling-time fields are unavailable under your permissions.'}</p>}
    {available && previous && <div className="pt-3 border-t border-sand/40 flex flex-wrap gap-2 items-center text-xs text-charcoal/50"><span>{isAr ? 'الفترة السابقة' : 'Previous period'}</span><button onClick={() => onDrill({ title, context: previousContext, result: outcomeSummary(previous, outcome).total, explanation })} className="font-bold text-copper underline decoration-dotted">{numberText(outcomeSummary(previous, outcome).total.value, 'count', isAr)}</button></div>}
  </article>;
}

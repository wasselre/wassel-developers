import { agentUnansweredRate, answeredBreakdown, evaluate, metricDef, type Call } from './callMetrics';
import { numberText } from './labels';
import type { Drilldown } from './CallDrilldown';
import OutcomeCardHeader, { INBOUND_SHARE_HELP } from './OutcomeCardHeader';

const LABELS = {
  working_hours: ['أثناء ساعات العمل', 'During working hours'],
  outside_hours: ['خارج ساعات العمل', 'Outside working hours'],
  unknown: ['وقت غير متاح', 'Start time unavailable'],
} as const;

export default function AnsweredCard({ calls, previous, previousContext, context, isAr, available, ringingAvailable, onDrill }: {
  calls: Call[]; previous?: Call[]; previousContext: string; context: string; isAr: boolean;
  available: boolean; ringingAvailable: boolean; onDrill: (selection: Drilldown) => void;
}) {
  const { total, totalShare, periods } = answeredBreakdown(calls);
  const title = isAr ? 'المجابة' : 'Answered';
  const explanation = isAr ? 'المكالمات الواردة ذات وقت معالجة مسجل أكبر من صفر، حسب البيانات الخام.' : 'Inbound calls with positive recorded handling time, using raw timing data.';
  const hoursHelp = isAr ? 'ساعات العمل: ٨ صباحًا–٤ عصرًا بتوقيت الرياض، حسب بداية المكالمة الفعلية.' : 'Working hours: 8 AM–4 PM Riyadh, based on actual call start.';
  const shareHelp = isAr ? 'النسبة من إجمالي المكالمات الواردة المجابة في الفترة والفلاتر المختارة.' : 'Percentage of all answered inbound calls in the selected period and filters.';
  const allShareHelp = isAr ? INBOUND_SHARE_HELP.ar : INBOUND_SHARE_HELP.en;
  const rates = [
    { key: 'answerRate', metric: metricDef('answerRate'), result: evaluate('answerRate', calls), enabled: true },
    { key: 'agentAnswerRate', metric: metricDef('agentAnswerRate'), result: evaluate('agentAnswerRate', calls), enabled: ringingAvailable },
    { key: 'agentUnansweredRate', metric: {
      ...metricDef('agentAnswerRate'),
      ar: 'غير المجابة بعد رنين الموظف', en: 'Unanswered after agent ringing',
      arHelp: 'الواردة ذات رنين أكبر من صفر ومعالجة مسجلة صفرًا أو خالية ÷ الواردة التي رنّت أو تمت معالجتها، أثناء ٨ صباحًا–٤ عصرًا بتوقيت الرياض. حسب التوقيت الخام دون تصنيف مقسم. لا يميّز انقطاع المتصل عن انتهاء مهلة الرد.',
      enHelp: 'Inbound calls with positive ringing and zero/null recorded handling ÷ inbound calls with positive ringing or handling, during 8 AM–4 PM Riyadh. Uses raw timing independently of provider labels; caller hangup and answer timeout cannot be distinguished.',
    }, result: agentUnansweredRate(calls), enabled: ringingAvailable },
  ];
  return <article data-testid="answered-card" className="card p-5 space-y-4 min-w-0">
    <OutcomeCardHeader title={title} id="answeredInbound" total={total} totalShare={totalShare} context={context} explanation={explanation} isAr={isAr} available={available} onDrill={onDrill}/>
    {available ? <>
      <div className="space-y-3">
        <div className="grid grid-cols-[minmax(0,1fr)_2.5rem_4rem_4rem] gap-x-2 text-xs text-charcoal/45"><span>{isAr ? 'بداية المكالمة' : 'Call-start window'}</span><span className="text-end">{isAr ? 'المكالمات' : 'Calls'}</span><span className="text-end">{isAr ? '% المجابة' : '% answered'}</span><span className="text-end">{isAr ? '% كل الواردة' : '% all inbound'}</span></div>
        {periods.map(({ period, count, share, allShare }) => {
          const label = LABELS[period][isAr ? 0 : 1];
          return <div key={period} className="border-t border-sand/30 pt-3 space-y-2">
            <div className="grid grid-cols-[minmax(0,1fr)_2.5rem_4rem_4rem] items-center gap-x-2 text-sm">
              <span className="text-charcoal/70 leading-relaxed">{label}</span>
              <button data-testid={`answered-${period}-count`} aria-label={`${label}: ${numberText(count.value, 'count', isAr)}`} onClick={() => onDrill({ title: `${title} · ${label}`, context, result: count, explanation: `${explanation} ${hoursHelp}` })} className="text-end font-bold text-copper underline decoration-dotted underline-offset-4">{numberText(count.value, 'count', isAr)}</button>
              <button data-testid={`answered-${period}-share`} aria-label={`${label} · ${isAr ? 'من المجابة' : 'of answered'}: ${numberText(share.value, 'percent', isAr)}`} onClick={() => onDrill({ title: `${title} · ${label}`, context, result: share, metric: { ...metricDef('answeredInbound'), unit: 'percent', arHelp: shareHelp, enHelp: shareHelp }, explanation: `${hoursHelp} ${shareHelp}` })} className="text-end font-bold text-copper underline decoration-dotted underline-offset-4">{numberText(share.value, 'percent', isAr)}</button>
              <button data-testid={`answered-${period}-all-share`} aria-label={`${label} · ${isAr ? 'من كل الواردة' : 'of all inbound calls'}: ${numberText(allShare.value, 'percent', isAr)}`} onClick={() => onDrill({ title: `${title} · ${label}`, context, result: allShare, metric: { ...metricDef('answeredInbound'), unit: 'percent', arHelp: allShareHelp, enHelp: allShareHelp }, explanation: `${hoursHelp} ${allShareHelp}` })} className="text-end font-bold text-copper underline decoration-dotted underline-offset-4">{numberText(allShare.value, 'percent', isAr)}</button>
            </div>
            <div aria-hidden="true" className="h-1.5 rounded-full bg-cream overflow-hidden"><div className="h-full rounded-full bg-copper/60" style={{ width: `${share.value ?? 0}%` }}/></div>
          </div>;
        })}
      </div>
      <div data-testid="answer-rate-columns" className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-sand/40">
        {rates.map(({ key, metric, result, enabled }) => {
          const label = isAr ? metric.ar : metric.en;
          return <div key={key} className="space-y-2"><h4 className="text-xs text-charcoal/65">{label}</h4>{enabled ? <button data-testid={`metric-${key}`} aria-label={`${label}: ${numberText(result.value, 'percent', isAr)}`} onClick={() => onDrill({ title: label, context, metric, result })} className="text-xl font-bold text-copper underline decoration-dotted underline-offset-4">{numberText(result.value, 'percent', isAr)}</button> : <span className="text-xl text-charcoal/40">—</span>}<p className="text-xs text-charcoal/45 leading-relaxed">{enabled ? (isAr ? metric.arHelp : metric.enHelp) : (isAr ? 'وقت الرنين غير متاح لصلاحياتك.' : 'Ringing-time fields are unavailable under your permissions.')}</p></div>;
        })}
      </div>
      <p className="text-xs text-charcoal/45 leading-relaxed">{hoursHelp}</p>
    </> : <p className="text-sm text-charcoal/50">{isAr ? 'وقت المعالجة غير متاح لصلاحياتك.' : 'Handling-time fields are unavailable under your permissions.'}</p>}
    {available && previous && <div className="pt-3 border-t border-sand/40 flex flex-wrap gap-2 items-center text-xs text-charcoal/50"><span>{isAr ? 'الفترة السابقة' : 'Previous period'}</span><button onClick={() => onDrill({ title, context: previousContext, result: answeredBreakdown(previous).total, explanation })} className="font-bold text-copper underline decoration-dotted">{numberText(answeredBreakdown(previous).total.value, 'count', isAr)}</button></div>}
  </article>;
}

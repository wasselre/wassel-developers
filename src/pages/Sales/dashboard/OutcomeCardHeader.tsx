import { type MetricDef, type MetricResult } from './callMetrics';
import { numberText } from './labels';
import type { Drilldown } from './CallDrilldown';

export const INBOUND_SHARE_HELP = {
  ar: 'النسبة من إجمالي المكالمات الواردة في الفترة والفلاتر المختارة.',
  en: 'Percentage of all inbound calls in the selected period and filters.',
};
export type OutcomeRate = { id: string; metric: MetricDef; result: MetricResult; available: boolean };
type GroupProps = {
  title: string; countId: string; total: MetricResult; context: string; explanation: string;
  isAr: boolean; available: boolean; rates: OutcomeRate[]; onDrill: (selection: Drilldown) => void;
};

/** Count and rates sit in one adjacent group in both desktop and mobile layouts. */
export function OutcomeRateGroup({ title, countId, total, context, explanation, isAr, available, rates, onDrill }: GroupProps) {
  const numberClass = 'font-bold text-chocolate hover:text-copper underline decoration-dotted decoration-sand underline-offset-8';
  return <div className={`grid grid-cols-2 gap-x-4 gap-y-5 ${rates.length === 3 ? 'sm:grid-cols-4' : 'sm:grid-cols-3'}`}>
    <div className="min-w-0 flex flex-col items-start justify-between gap-3"><p className="text-xs text-charcoal/55">{isAr ? 'عدد المكالمات' : 'Call count'}</p>{available ? <button data-testid={countId} aria-label={`${title}: ${numberText(total.value, 'count', isAr)}`} className={`text-3xl sm:text-4xl ${numberClass}`} onClick={() => onDrill({ title, context, result: total, explanation })}>{numberText(total.value, 'count', isAr)}</button> : <span className="text-3xl text-charcoal/40">—</span>}</div>
    {rates.map(({ id, metric, result, available: enabled }) => {
      const label = isAr ? metric.ar : metric.en;
      return <div key={id} className="min-w-0 flex flex-col items-start justify-between gap-3"><p className="text-xs leading-relaxed text-charcoal/55">{label}</p>{available && enabled ? <button data-testid={id} aria-label={`${label}: ${numberText(result.value, 'percent', isAr)}`} className={`text-xl sm:text-2xl ${numberClass}`} onClick={() => onDrill({ title: label, context, metric, result })}>{numberText(result.value, 'percent', isAr)}</button> : <span className="text-2xl text-charcoal/40">—</span>}</div>;
    })}
  </div>;
}

export default function OutcomeCardHeader(props: GroupProps) {
  return <div className="space-y-4"><h3 className="text-lg font-bold text-chocolate">{props.title}</h3><OutcomeRateGroup {...props}/></div>;
}

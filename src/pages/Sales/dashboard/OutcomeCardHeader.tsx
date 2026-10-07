import { metricDef, type MetricId, type MetricResult } from './callMetrics';
import { numberText } from './labels';
import type { Drilldown } from './CallDrilldown';

export const INBOUND_SHARE_HELP = {
  ar: 'النسبة من إجمالي المكالمات الواردة في الفترة والفلاتر المختارة.',
  en: 'Percentage of all inbound calls in the selected period and filters.',
};

export default function OutcomeCardHeader({ title, id, total, totalShare, context, explanation, isAr, available, onDrill }: {
  title: string; id: MetricId; total: MetricResult; totalShare: MetricResult; context: string;
  explanation: string; isAr: boolean; available: boolean; onDrill: (selection: Drilldown) => void;
}) {
  const shareHelp = isAr ? INBOUND_SHARE_HELP.ar : INBOUND_SHARE_HELP.en;
  const numberClass = 'text-3xl sm:text-4xl font-bold text-chocolate hover:text-copper underline decoration-dotted decoration-sand underline-offset-8';
  return <div className="flex items-start justify-between gap-4">
    <div><h3 className="text-sm font-medium text-charcoal/65 mb-3">{title}</h3>{available ? <button data-testid={`metric-${id}`} aria-label={`${title}: ${numberText(total.value, 'count', isAr)}`} className={numberClass} onClick={() => onDrill({ title, context, result: total, explanation })}>{numberText(total.value, 'count', isAr)}</button> : <span className="text-3xl text-charcoal/40">—</span>}</div>
    <div className="text-end"><p className="text-xs text-charcoal/55 mb-3" title={shareHelp}>{isAr ? 'من كل الواردة' : 'Of all inbound calls'}</p>{available ? <button data-testid={`${id}-total-share`} aria-label={`${title} · ${isAr ? 'من كل الواردة' : 'of all inbound calls'}: ${numberText(totalShare.value, 'percent', isAr)}`} className={numberClass} onClick={() => onDrill({ title, context, result: totalShare, metric: { ...metricDef(id), unit: 'percent', arHelp: INBOUND_SHARE_HELP.ar, enHelp: INBOUND_SHARE_HELP.en }, explanation: `${explanation} ${shareHelp}` })}>{numberText(totalShare.value, 'percent', isAr)}</button> : <span className="text-3xl text-charcoal/40">—</span>}</div>
  </div>;
}

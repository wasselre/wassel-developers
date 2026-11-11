import { StatusChip } from './Chips';
import { Num } from './Num';
import { standardDirection, useStandardLanguage } from './language';
import './StageBar.css';

export type StageKey = 'new' | 'interested' | 'appointment' | 'visit' | 'booking' | 'financing' | 'transfer' | 'closed';

const STAGES: StageKey[] = ['new', 'interested', 'appointment', 'visit', 'booking'];
const LABELS = {
  ar: { new: 'جديد', interested: 'مهتم', appointment: 'موعد', visit: 'زيارة', booking: 'حجز', financing: 'تمويل', transfer: 'الإفراغ', closed: 'مغلق', progress: 'مرحلة العميل' },
  en: { new: 'New', interested: 'Interested', appointment: 'Appointment', visit: 'Visit', booking: 'Booking', financing: 'Financing', transfer: 'Transfer', closed: 'Closed', progress: 'Client stage' },
} as const;

export function StageBar({ stage, className = '' }: { stage: StageKey; className?: string }) {
  const language = useStandardLanguage();
  const labels = LABELS[language];
  if (!STAGES.includes(stage)) {
    return <StatusChip tone={stage === 'transfer' ? 'success' : stage === 'financing' ? 'sand' : 'quiet'} className={className}>{labels[stage]}</StatusChip>;
  }
  const current = STAGES.indexOf(stage);
  return (
    <ol className={`standard-stage-bar ${className}`.trim()} aria-label={labels.progress} dir={standardDirection(language)}>
      {STAGES.map((key, index) => (
        <li key={key} className={`standard-stage-bar__step${index < current ? ' standard-stage-bar__step--done' : ''}${index === current ? ' standard-stage-bar__step--current' : ''}`} aria-current={index === current ? 'step' : undefined}>
          <span className="standard-stage-bar__marker" aria-hidden="true"><Num>{index + 1}</Num></span>
          <span className="standard-stage-bar__label">{labels[key]}</span>
        </li>
      ))}
    </ol>
  );
}

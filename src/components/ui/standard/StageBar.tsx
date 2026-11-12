import { CLIENT_STAGE_VALUES, type ClientStageValue } from '@/lib/salesProcess/arabicEnums.generated';
import { StatusChip, type StatusTone } from './Chips';
import { Num } from './Num';
import { standardDirection, useStandardLanguage, type StandardLanguage } from './language';
import './StageBar.css';

export type StageStep = 'new' | 'interested' | 'appointment' | 'visit' | 'booking';
export type StageKey = StageStep | 'financing' | 'transfer' | 'closed';

const STEPS: StageStep[] = ['new', 'interested', 'appointment', 'visit', 'booking'];
const LABELS = {
  ar: { new: 'جديد', interested: 'مهتم', appointment: 'موعد', visit: 'زيارة', booking: 'حجز', financing: 'تمويل', transfer: 'الإفراغ', closed: 'مغلق', progress: 'مرحلة العميل' },
  en: { new: 'New', interested: 'Interested', appointment: 'Appointment', visit: 'Visit', booking: 'Booking', financing: 'Financing', transfer: 'Transfer', closed: 'Closed', progress: 'Client stage' },
} as const;

export type StageView =
  | { kind: 'step'; step: StageStep }
  | { kind: 'chip'; tone: StatusTone; label: string };

type ChipStage = { tone: StatusTone; en: string };

/** Every stored client_stage (arabicEnums.generated.ts) on the five steps, or as a chip after or outside them (G4). */
const CLIENT_STAGES: Record<ClientStageValue, StageStep | ChipStage> = {
  'جديد': 'new',
  'مهتم': 'interested',
  'الاتصال لحجز موعد': 'interested',
  'موعد زيارة': 'appointment',
  'زيارة': 'visit',
  'متابعة بعد الزيارة': 'visit',
  'عرض سعر': 'visit',
  'طلب حجز': 'booking',
  'حجز': 'booking',
  'تمويل': { tone: 'sand', en: 'Financing' },
  // A stage in progress, not "done": sand, not green (B1.6).
  'الإفراغ': { tone: 'sand', en: 'Transfer' },
  'مغلق ناجح': { tone: 'success', en: 'Closed (won)' },
  'خاسر': { tone: 'quiet', en: 'Lost' },
  'غير مؤهل': { tone: 'quiet', en: 'Not qualified' },
  'يريد إيجار': { tone: 'quiet', en: 'Wants to rent' },
  'طلب غير مجاب': { tone: 'quiet', en: 'Unanswered request' },
};

const KEY_CHIPS: Record<Exclude<StageKey, StageStep>, StatusTone> = { financing: 'sand', transfer: 'sand', closed: 'success' };

function isClientStage(value: string): value is ClientStageValue {
  return (CLIENT_STAGE_VALUES as readonly string[]).includes(value);
}

/** The stored stage (or a StageKey) as a step on the bar, or a chip; anything unknown is a quiet chip with its own text. */
export function stageFromClientStage(value: string, language: StandardLanguage = 'ar'): StageView {
  const stored = value.trim();
  if ((STEPS as string[]).includes(stored)) return { kind: 'step', step: stored as StageStep };
  if (stored in KEY_CHIPS) {
    const key = stored as keyof typeof KEY_CHIPS;
    return { kind: 'chip', tone: KEY_CHIPS[key], label: LABELS[language][key] };
  }
  if (isClientStage(stored)) {
    const mapped = CLIENT_STAGES[stored];
    if (typeof mapped === 'string') return { kind: 'step', step: mapped };
    return { kind: 'chip', tone: mapped.tone, label: language === 'ar' ? stored : mapped.en };
  }
  return { kind: 'chip', tone: 'quiet', label: stored };
}

/** P12: the five-step bar for a stored client stage, or a chip once the client is past or outside it. */
export function StageBar({ stage, className = '' }: { stage: StageKey | ClientStageValue | string; className?: string }) {
  const language = useStandardLanguage();
  const labels = LABELS[language];
  const view = stageFromClientStage(stage, language);
  if (view.kind === 'chip') {
    return <StatusChip tone={view.tone} className={className}>{view.label}</StatusChip>;
  }
  const current = STEPS.indexOf(view.step);
  return (
    <ol className={`standard-stage-bar ${className}`.trim()} aria-label={labels.progress} dir={standardDirection(language)}>
      {STEPS.map((key, index) => (
        <li key={key} className={`standard-stage-bar__step${index < current ? ' standard-stage-bar__step--done' : ''}${index === current ? ' standard-stage-bar__step--current' : ''}`} aria-current={index === current ? 'step' : undefined}>
          <span className="standard-stage-bar__marker" aria-hidden="true"><Num>{index + 1}</Num></span>
          <span className="standard-stage-bar__label">{labels[key]}</span>
        </li>
      ))}
    </ol>
  );
}

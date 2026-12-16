import type { ReactNode } from 'react';
import { CLIENT_STAGE_VALUES, type ClientStageValue } from '@/lib/salesProcess/arabicEnums.generated';
import { StatusChip, type StatusTone } from './Chips';
import { Num } from './Num';
import { standardDirection, useStandardLanguage, type StandardLanguage } from './language';
import './StageBar.css';

export type StageStep = 'new' | 'interested' | 'appointment' | 'visit' | 'booking';
export type StageKey = StageStep | 'financing' | 'transfer' | 'closed';

const STEPS: StageStep[] = ['new', 'interested', 'appointment', 'visit', 'booking'];
/** The five steps in order, for another drawing of the same stages (StageTicks). */
export const STAGE_STEPS: readonly StageStep[] = STEPS;
const LABELS = {
  ar: { new: 'جديد', interested: 'مهتم', appointment: 'موعد', visit: 'زيارة', booking: 'حجز', financing: 'تمويل', transfer: 'الإفراغ', closed: 'مغلق', progress: 'مرحلة العميل' },
  en: { new: 'New', interested: 'Interested', appointment: 'Appointment', visit: 'Visit', booking: 'Booking', financing: 'Financing', transfer: 'Transfer', closed: 'Closed', progress: 'Client stage' },
} as const;

/** A step's words in the page's language («زيارة» / "Visit"). */
export function stageStepLabel(step: StageStep, language: StandardLanguage): string {
  return LABELS[language][step];
}

export type StageView =
  /** `caption` is the stored stage when it says more than the step ("طلب حجز" on حجز), shown under the current step. */
  | { kind: 'step'; step: StageStep; caption?: string }
  | { kind: 'chip'; tone: StatusTone; label: string };

type ChipStage = { tone: StatusTone; en: string };
/** A stored stage more specific than its step: it keeps its own words as a caption, so a request is never shown as done. */
type CaptionedStep = { step: StageStep; en: string };

/** Every stored client_stage (arabicEnums.generated.ts) on the five steps, or as a chip after or outside them (G4). */
const CLIENT_STAGES: Record<ClientStageValue, StageStep | CaptionedStep | ChipStage> = {
  'جديد': 'new',
  'مهتم': 'interested',
  'الاتصال لحجز موعد': { step: 'interested', en: 'Call to book an appointment' },
  'موعد زيارة': { step: 'appointment', en: 'Visit appointment' },
  'زيارة': 'visit',
  'متابعة بعد الزيارة': { step: 'visit', en: 'Follow-up after the visit' },
  'عرض سعر': { step: 'visit', en: 'Price quote' },
  'طلب حجز': { step: 'booking', en: 'Booking request' },
  'حجز': 'booking',
  'تمويل': { tone: 'sand', en: 'Financing' },
  // A stage in progress, not "done": sand, not green (B1.6).
  'الإفراغ': { tone: 'sand', en: 'Transfer' },
  'مغلق ناجح': { tone: 'success', en: 'Closed (won)' },
  'خاسر': { tone: 'quiet', en: 'Lost' },
  'غير مؤهل': { tone: 'quiet', en: 'Not qualified' },
  'يريد إيجار': { tone: 'quiet', en: 'Wants to rent' },
  // Still waiting for us, not a dead lead: sand, not quiet.
  'طلب غير مجاب': { tone: 'sand', en: 'Unanswered request' },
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
    if ('step' in mapped) return { kind: 'step', step: mapped.step, caption: language === 'ar' ? stored : mapped.en };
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
    <>
    <ol className={`standard-stage-bar ${className}`.trim()} aria-label={labels.progress} dir={standardDirection(language)}>
      {STEPS.map((key, index) => (
        <li key={key} className={`standard-stage-bar__step${index < current ? ' standard-stage-bar__step--done' : ''}${index === current ? ' standard-stage-bar__step--current' : ''}`} aria-current={index === current ? 'step' : undefined}>
          <span className="standard-stage-bar__marker" aria-hidden="true"><Num>{index + 1}</Num></span>
          <span className="standard-stage-bar__label">{labels[key]}</span>
          {index === current && view.caption && <span className="standard-stage-bar__caption">{view.caption}</span>}
        </li>
      ))}
    </ol>
    {/* On a phone the caption gets its own line under the bar, so it never squeezes into one step (client page F3). */}
    {view.caption && <p className="standard-stage-caption-line" dir={standardDirection(language)}>{view.caption}</p>}
    </>
  );
}

/**
 * P12 for a record with its own fixed steps (a management agreement: draft → Legal review → active → ended): the same
 * bar and look as the client stage, with the record's words. `current` is the step's index; `caption` says more about it.
 */
export function StepBar({ steps, current, caption, label, className = '' }: { steps: readonly string[]; current: number; caption?: string; label: string; className?: string }) {
  const language = useStandardLanguage();
  return (
    <>
    <ol className={`standard-stage-bar ${className}`.trim()} aria-label={label} dir={standardDirection(language)} style={{ ['--standard-stage-steps' as string]: steps.length }}>
      {steps.map((name, index) => (
        <li key={name} className={`standard-stage-bar__step${index < current ? ' standard-stage-bar__step--done' : ''}${index === current ? ' standard-stage-bar__step--current' : ''}`} aria-current={index === current ? 'step' : undefined}>
          <span className="standard-stage-bar__marker" aria-hidden="true"><Num>{index + 1}</Num></span>
          <span className="standard-stage-bar__label">{name}</span>
          {index === current && caption && <span className="standard-stage-bar__caption">{caption}</span>}
        </li>
      ))}
    </ol>
    {caption && <p className="standard-stage-caption-line" dir={standardDirection(language)}>{caption}</p>}
    </>
  );
}

export interface StageStripStep {
  key: string;
  name: string;
  /** What is true at this step now ("Ejar 12345", "Moved in 3 May"), shown under its name. */
  status?: ReactNode;
  /** The step's own control. Pass the one main button on the current step; buttons of other steps disabled with their reason (W7). */
  action?: ReactNode;
  /** What a step that cannot act yet waits for, in grey (P1.5): "Waits for the Ejar number". */
  waiting?: string;
}

/**
 * P12 with the work in it, for a record whose fixed stages each carry a control (a lease: draft → approved → active →
 * move-out → settlement; a repair). Every stage is always shown: done stages ticked, the current one framed with its
 * action, later ones grey with what they wait for. Statuses and permissions stay the caller's; this only lays them out.
 * Each stage is a row (name, status, control); side by side only when there is room for every control's words.
 * Every stage draws its `action`, whatever its state: a done stage may still hold a check of a command whose reply was
 * lost (the lease's «التحقق من الإجراء السابق»).
 *
 * `compact` (P13.S4.6, owner approved 7 Dec 2026): the stages are ONE box, a row per stage divided by a line, the current
 * row marked at its start edge, never a stack of full-width stage boxes. A later stage's action stays listed, greyed by
 * its caller with its reason, and `waiting` stays visible text (P13.S7.2). Without it the layout is today's.
 */
export function StageStrip({ steps, current, label, compact = false, className = '' }: { steps: readonly StageStripStep[]; current: number; label: string; compact?: boolean; className?: string }) {
  const language = useStandardLanguage();
  return (
    <div className={`standard-stage-strip-frame${compact ? ' standard-stage-strip-frame--compact' : ''} ${className}`.trim()} dir={standardDirection(language)}>
    <ol className="standard-stage-strip" aria-label={label} style={{ ['--standard-stage-steps' as string]: steps.length }}>
      {steps.map((step, index) => {
        const state = index < current ? 'done' : index === current ? 'current' : 'later';
        return (
          <li key={step.key} className={`standard-stage-strip__step standard-stage-strip__step--${state}`} aria-current={state === 'current' ? 'step' : undefined}>
            <div className="standard-stage-strip__head">
              <span className="standard-stage-strip__marker" aria-hidden="true">{state === 'done' ? '✓' : <Num>{index + 1}</Num>}</span>
              <span className="standard-stage-strip__name">{step.name}</span>
            </div>
            {step.status && <div className="standard-stage-strip__status">{step.status}</div>}
            {step.action && <div className="standard-stage-strip__action">{step.action}</div>}
            {step.waiting && <p className="standard-stage-strip__waiting">{step.waiting}</p>}
          </li>
        );
      })}
    </ol>
    </div>
  );
}

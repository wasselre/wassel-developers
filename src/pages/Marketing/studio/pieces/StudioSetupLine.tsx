/**
 * What is still missing before the first card or design, as one compact line (P13.S4.5, P13.S7.3): how many steps are
 * ready, the first one missing as a link, and a button that opens the whole list. It draws nothing once all are done.
 */
import { useId, useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Circle } from 'lucide-react';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { StandardLink } from '@/components/ui/standard/Link';
import { Num } from '@/components/ui/standard/Num';
import '@/components/ui/standard/tokens.css';
import './pieces.css';

export interface SetupStep {
  done: boolean;
  /** The step as an action: «اعتمد ملف كتابة واحداً». */
  text: string;
  /** Where it is done; without it the step is plain text. */
  to?: string;
}

const TEXT = {
  ar: { ready: 'جاهز', of: 'من', all: 'كل الخطوات', done: 'تم', missing: 'ناقص' },
  en: { ready: 'ready', of: 'of', all: 'All steps', done: 'Done', missing: 'Missing' },
} as const;

/** How many steps are done, and the first that is not; null when nothing is missing. */
export function setupProgress(steps: readonly SetupStep[]): { ready: number; total: number; next: SetupStep } | null {
  const next = steps.find((step) => !step.done);
  return next ? { ready: steps.filter((step) => step.done).length, total: steps.length, next } : null;
}

function StepText({ step, arrow }: { step: SetupStep; arrow?: ReactNode }) {
  return step.to ? <StandardLink tap to={step.to}>{step.text}{arrow}</StandardLink> : <span>{step.text}</span>;
}

export function StudioSetupLine({ label, steps, className = '' }: { label: string; steps: SetupStep[]; className?: string }) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const id = useId();
  const [open, setOpen] = useState(false);
  const progress = setupProgress(steps);
  if (!progress) return null;
  const { ready, total, next } = progress;
  const Forward = language === 'ar' ? ChevronLeft : ChevronRight;
  return (
    <section className={`st-setup ${className}`.trim()} aria-label={label} dir={standardDirection(language)}>
      <div className="st-setup__line">
        <span className="st-setup__label">{label}</span>
        <span className="st-setup__count">
          {language === 'ar' ? <>{text.ready} <Num>{ready}</Num> {text.of} <Num>{total}</Num></> : <><Num>{ready}</Num> {text.of} <Num>{total}</Num> {text.ready}</>}
        </span>
        {/* With the list open the step is in it, so the line doesn't say it twice (P13.S2). */}
        {!open && <span className="st-setup__next"><StepText step={next} arrow={<Forward aria-hidden="true" />} /></span>}
        {total > 1 && (
          <button type="button" className="st-setup__toggle" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
            {text.all}<ChevronDown aria-hidden="true" />
          </button>
        )}
      </div>
      {open && (
        <ul id={id} className="st-setup__list">
          {steps.map((step) => (
            <li key={step.text} data-done={step.done || undefined}>
              <span className="st-setup__mark" aria-hidden="true">{step.done ? <Check /> : <Circle />}</span>
              <StepText step={step} />
              <span className="st-setup__state">{step.done ? text.done : text.missing}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

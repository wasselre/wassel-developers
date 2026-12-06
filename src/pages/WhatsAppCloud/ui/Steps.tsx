// A numbered step bar for a guided task (template creator, new broadcast): finished steps can be reopened, the current
// one is marked, later ones wait. Idea from 21st.dev "Stepper" by @sudharshanpanidev (MIT), rebuilt with the B1 tokens.
import { Check } from 'lucide-react';
import '@/components/ui/standard/tokens.css';
import './waui.css';

export interface StepItem { key: string; label: string }

export function Steps({ steps, current, onSelect, ar, reachable }: {
  steps: StepItem[]; current: string; onSelect: (key: string) => void; ar: boolean;
  /** The furthest step the person may jump to (defaults to the current one). */
  reachable?: string;
}) {
  const at = Math.max(0, steps.findIndex((step) => step.key === current));
  const limit = Math.max(at, steps.findIndex((step) => step.key === (reachable ?? current)));
  const here = steps[at];
  return (
    <nav className="wa-steps" aria-label={ar ? 'الخطوات' : 'Steps'}>
      <p className="wa-steps__count" aria-hidden="true">{ar ? `الخطوة ${at + 1} من ${steps.length}` : `Step ${at + 1} of ${steps.length}`}{here ? ` · ${here.label}` : ''}</p>
      <ol className="wa-steps__list">
        {steps.map((step, index) => {
          const state = index < at ? 'done' : index === at ? 'current' : 'later';
          return (
            <li key={step.key} className={`wa-steps__item wa-steps__item--${state}`}>
              <button type="button" className="wa-steps__button" aria-current={state === 'current' ? 'step' : undefined} disabled={index > limit}
                aria-label={`${ar ? `الخطوة ${index + 1}` : `Step ${index + 1}`}: ${step.label}`} onClick={() => onSelect(step.key)}>
                <span className="wa-steps__dot" aria-hidden="true">{state === 'done' ? <Check /> : index + 1}</span>
                <span className="wa-steps__label" aria-hidden="true">{step.label}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

import { Check } from 'lucide-react';
import { StatusChip } from './Chips';
import { STAGE_STEPS, stageFromClientStage, stageStepLabel, type StageStep } from './StageBar';
import { standardDirection, useStandardLanguage } from './language';
import './tokens.css';
import './StageTicks.css';

/**
 * The client's five steps (P12.1) with green ticks (owner, Chats round 4, after the c-stepper-13 / c-stepper-15
 * references): a finished step turns green with a tick and a green line to the next, the current step is ringed in
 * earth, and the current step turns red with "!" when something on it is late (`problem`, said in words under it,
 * P11.2). Later steps stay plain. Green and red only for done and late (B1.6). A stage beyond or outside the five
 * (تمويل، الإفراغ، مغلق…) shows as its chip instead (P12.2).
 *
 * `vertical` lists the steps with a line of detail each (a phone sheet); otherwise one compact row (a side panel).
 */
export interface StageTicksProps {
  /** The stored client_stage («زيارة», «طلب حجز»…). */
  stage: string;
  /** What is late on the current step, in words («المهمة متأخرة يومين»); leave out when nothing is. */
  problem?: string | null;
  /** One line under a step, by step (the vertical form only). */
  details?: Partial<Record<StageStep, string>>;
  vertical?: boolean;
}

export function StageTicks({ stage, problem = null, details = {}, vertical = false }: StageTicksProps) {
  const language = useStandardLanguage();
  const view = stageFromClientStage(stage, language);
  const label = language === 'ar' ? 'مرحلة العميل' : 'Client stage';
  if (view.kind === 'chip') return <StatusChip tone={view.tone}>{view.label}</StatusChip>;
  const current = STAGE_STEPS.indexOf(view.step);
  const stateOf = (index: number) => (index < current ? 'done' : index === current ? (problem ? 'problem' : 'current') : 'later');
  const words = (step: StageStep, index: number) => {
    const state = stateOf(index);
    const suffix = state === 'done' ? (language === 'ar' ? ' (تمت)' : ' (done)') : state === 'current' ? (language === 'ar' ? ' (الحالية)' : ' (current)') : state === 'problem' ? (language === 'ar' ? ' (الحالية، متأخرة)' : ' (current, late)') : '';
    return `${stageStepLabel(step, language)}${suffix}`;
  };
  const dot = (index: number) => {
    const state = stateOf(index);
    return (
      <span className={`standard-stage-ticks__dot standard-stage-ticks__dot--${state}`} aria-hidden="true">
        {state === 'done' ? <Check /> : state === 'problem' ? '!' : index + 1}
      </span>
    );
  };
  if (vertical) {
    return (
      <ol className="standard-stage-ticks standard-stage-ticks--vertical" aria-label={label} dir={standardDirection(language)}>
        {STAGE_STEPS.map((step, index) => (
          <li key={step} className={`standard-stage-ticks__step standard-stage-ticks__step--${stateOf(index)}`}>
            {dot(index)}
            <span className="standard-stage-ticks__copy">
              <span className="standard-stage-ticks__name"><span className="standard-visually-hidden">{words(step, index)}</span><span aria-hidden="true">{stageStepLabel(step, language)}</span></span>
              {(index === current && problem) ? <span className="standard-stage-ticks__detail standard-stage-ticks__detail--problem">{problem}</span>
                : details[step] ? <span className="standard-stage-ticks__detail">{details[step]}</span> : null}
            </span>
          </li>
        ))}
      </ol>
    );
  }
  return (
    <div className="standard-stage-ticks" dir={standardDirection(language)}>
      <ol className="standard-stage-ticks__row" aria-label={label}>
        {STAGE_STEPS.map((step, index) => (
          <li key={step} className={`standard-stage-ticks__step standard-stage-ticks__step--${stateOf(index)}`}>
            {dot(index)}
            <span className="standard-stage-ticks__name"><span className="standard-visually-hidden">{words(step, index)}</span><span aria-hidden="true">{stageStepLabel(step, language)}</span></span>
          </li>
        ))}
      </ol>
      {problem && <p className="standard-stage-ticks__problem">{problem}</p>}
    </div>
  );
}

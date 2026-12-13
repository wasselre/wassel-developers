/**
 * The request's stages in one strip: every stage by name, the open one marked and holding its own action, with the reason
 * beside a greyed one (P13.S4.6, P13.S1.7). What belongs to that action, such as what approval starts, goes under it,
 * and the open task (who, when, which round, whether it is held) is one slim row at the bottom.
 */
import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { Num } from '@/components/ui/standard/Num';
import { useStudio } from '../../StudioWorkspace';

export interface RequestStage { key: string; label: string; state: 'done' | 'open' | 'later' }

export function RequestStages({ stages, actions, reasonId, reasons, children, task }: {
  stages: RequestStage[];
  /** The open stage's buttons. */
  actions?: ReactNode;
  /** Why its main button is greyed. */
  reasonId?: string;
  reasons?: ReadonlyArray<{ text: string; danger?: boolean }>;
  children?: ReactNode;
  /** The open task's own row. */
  task?: ReactNode;
}) {
  const s = useStudio();
  return (
    <section className="rp-stages" aria-label={s.text('مراحل المحتوى', 'Content stages')}>
      <div className="rp-stages__row">
        <ol className="rp-stages__list">
          {stages.map((stage, i) => (
            <li key={stage.key} data-state={stage.state} aria-current={stage.state === 'open' ? 'step' : undefined}>
              <span className="rp-stages__mark" aria-hidden="true">{stage.state === 'done' ? <Check /> : <Num>{i + 1}</Num>}</span>
              <span className="rp-stages__name">{stage.label}</span>
              {stage.state === 'done' && <span className="standard-visually-hidden">{s.text('مكتملة', 'Done')}</span>}
            </li>
          ))}
        </ol>
        {actions && <div className="rp-stages__act">{actions}</div>}
      </div>
      {/* Always there, so a reason that comes and goes while typing never adds a block to the page. */}
      <div id={reasonId}>{reasons?.map((r) => <p key={r.text} className="rp-stages__reason" data-danger={r.danger || undefined} role={r.danger ? 'alert' : 'status'}><bdi>{r.text}</bdi></p>)}</div>
      {children}
      {task && <div className="rp-task" role="group" aria-label={s.text('المهمة الحالية', 'Current task')}>{task}</div>}
    </section>
  );
}

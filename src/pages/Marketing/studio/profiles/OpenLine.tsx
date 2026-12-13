/** One line that opens to its content in place, across the row, such as the writer's full instructions. */
import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export function OpenLine({ icon, title, startOpen = false, children }: { icon?: ReactNode; title: string; startOpen?: boolean; children: ReactNode }) {
  const id = useId();
  const [pressed, setPressed] = useState<boolean | null>(null);
  // Once needed open it stays open until the person closes it, so typing the missing words never folds it away.
  const [needed, setNeeded] = useState(startOpen);
  if (startOpen && !needed) setNeeded(true);
  const open = pressed ?? needed;
  return (
    <section className="st-card wp-open" data-open={open || undefined}>
      <button type="button" className="wp-open__line" aria-expanded={open} aria-controls={id} onClick={() => setPressed(!open)}>
        {icon && <span className="wp-open__icon" aria-hidden="true">{icon}</span>}
        <span className="wp-open__title">{title}</span>
        <ChevronDown className="wp-open__arrow" aria-hidden="true" />
      </button>
      <div id={id} className="wp-open__body" hidden={!open}>{children}</div>
    </section>
  );
}

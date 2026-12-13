import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { useStandardLanguage } from '@/components/ui/standard/language';
import '@/components/ui/standard/tokens.css';
import './connections.css';

/**
 * Connections' accounts as compact rows in one quiet box: name and facts, status in its own column, then the button
 * with its visible reason. One line on a wide box, stacked in a narrow one (the box's own width decides).
 * Layout only: every word, button and reason comes from the block that uses it.
 */
/** Folds a block's lists with the platform cards' own Details button; `name` says whose details, for a screen reader. */
export function DetailsToggle({ name, open, controls, onToggle }: { name: string; open: boolean; controls: string; onToggle: () => void }) {
  const ar = useStandardLanguage() === 'ar';
  const label = ar ? 'التفاصيل' : 'Details';
  return <div className="connections-actions"><Button type="button" tone="quiet" className="platform-card__toggle" aria-expanded={open} aria-controls={open ? controls : undefined}
    aria-label={`${label}: ${name}`} icon={<ChevronDown aria-hidden="true" />} onClick={onToggle}>{label}</Button></div>;
}

export function AccountList({ label, children }: { label: string; children: ReactNode }) {
  return <div className="connections-rows"><ul className="connections-rows__list" aria-label={label}>{children}</ul></div>;
}

export function AccountRow({ name, heading: Name = 'p', status, action, below, chosen = false, children }: {
  name: ReactNode;
  heading?: 'p' | 'h3' | 'h4';
  status?: { label: string; tone: StatusTone };
  action?: ReactNode;
  /** Full width under the row: a failure that belongs to it. */
  below?: ReactNode;
  chosen?: boolean;
  /** The facts, each line a <p>. */
  children?: ReactNode;
}) {
  return <li className="connections-row" data-chosen={chosen || undefined}>
    <Name className="connections-row__name">{name}</Name>
    {status && <div className="connections-row__status"><StatusChip tone={status.tone}>{status.label}</StatusChip></div>}
    <div className="connections-row__facts">{children}</div>
    {action && <div className="connections-row__action">{action}</div>}
    {below && <div className="connections-row__below">{below}</div>}
  </li>;
}

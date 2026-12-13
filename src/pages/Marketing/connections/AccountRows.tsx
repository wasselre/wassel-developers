import type { ReactNode } from 'react';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import '@/components/ui/standard/tokens.css';
import './connections.css';

/**
 * Connections' accounts as compact rows in one quiet box: name and facts, status in its own column, then the button
 * with its visible reason. One line on a wide box, stacked in a narrow one (the box's own width decides).
 * Layout only: every word, button and reason comes from the block that uses it.
 */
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

import type { ReactNode } from 'react';
import './tokens.css';
import './RecordLayout.css';

/**
 * P13.K1 (owner approved 7 Dec 2026), a record page: one thing (a client, a unit, a lease, an agreement) under its header
 * row (TaskPage or PageTop). From top to bottom: what applies now (`above`: a notice, a pending action), the key-figure
 * boxes (`figures`), then MAIN, about two thirds (the next step with its stages, the main list or schedule), beside SIDE,
 * about one third (details, people, papers, history, short secondary lists).
 *
 * The record measures its own width, not the window's, so the app's side menu or a narrow frame never squeezes its side
 * column: two columns from 900 px of record (a 1366 px computer gives it about 1020 px beside the open side menu), one
 * column below, MAIN first (P13.S9.1). A table in either column fits its card: its cells give up the full-width list's
 * minimums (DataList's 720 px floor) and its first column keeps 8rem, so a three- or four-column table needs no
 * sideways scroll in a third or two thirds of the page.
 *
 * Moved unchanged from Property management's agreement record (`pm-record`, 8 Dec 2026) so every workspace's record
 * pages share it (owner decision of 14 Dec 2026 on the design-fit study).
 */
export interface RecordLayoutProps {
  /** What applies now, above the boxes: each child stands on its own line, the record's 16 px apart. */
  above?: ReactNode;
  /** The record's key-figure boxes (`KeyFigures`, P13.S3). */
  figures?: ReactNode;
  /** About two thirds: the next step, then the main list or schedule. */
  main: ReactNode;
  /** About one third: details, people, papers, history, short lists. */
  side: ReactNode;
  className?: string;
}

export function RecordLayout({ above, figures, main, side, className = '' }: RecordLayoutProps) {
  return (
    <div className={`standard-record ${className}`.trim()}>
      {above}
      {figures}
      <div className="standard-record__columns">
        <div className="standard-record__main">{main}</div>
        <div className="standard-record__side">{side}</div>
      </div>
    </div>
  );
}

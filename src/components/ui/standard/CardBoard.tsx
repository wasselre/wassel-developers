import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { boardPacker, STANDARD_BOARD } from './cardBoardPack';
import './tokens.css';
import './CardBoard.css';

/**
 * A board of cards: a record's or a section's cards side by side, packed with no empty areas between them (owner,
 * 8 Dec 2026). Moved from Property management's record board (`PmCard`, `pm-standard--board`) on 14 Dec 2026, so Sales
 * and every other workspace draw their boards the same way; PM keeps its own names over the same packer.
 *
 * The board decides its columns from its own width, not the window's, so the app's side menu or a narrow page never
 * squeezes a side card: twelve columns from 900 px of board (a small card is then at least 288 px), six from 700 px
 * where only medium cards share a row, and one below, where the cards are a plain list in page order with 16 px between
 * them. Reading and tab order are always the page's order; nothing is reordered.
 */
export function CardBoard({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`standard-card-board ${className}`.trim()}>
      <div className="standard-card-board__grid">{children}</div>
    </div>
  );
}

/**
 * A card's width on a board, from 900 px of board: small 4 of 12 columns, medium 6, wide 8, full 12; from 700 px medium
 * takes half a row and the others the whole row; below that every card takes the whole row. Without a size a card takes
 * the whole row.
 */
export type BoardCardSize = 'small' | 'medium' | 'wide' | 'full';

const packer = boardPacker(STANDARD_BOARD);

export interface BoardCardProps {
  /** The card's heading (an h2: the page's title is the h1). */
  title: string;
  /** The card's own buttons, beside its heading. */
  actions?: ReactNode;
  size?: BoardCardSize;
  /** Spans two rows on a wide board that is not packed, so small side cards stack beside it. */
  tall?: boolean;
  className?: string;
  children: ReactNode;
}

/** One card of a board: a white box with its heading and buttons in one row, then its content. */
export function BoardCard({ title, actions, size, tall, className = '', children }: BoardCardProps) {
  const id = useId();
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => packer.join(ref.current), []);
  return (
    <section ref={ref} className={`standard-board-card ${className}`.trim()} data-board-size={size} data-board-tall={tall ? '' : undefined} aria-labelledby={id}>
      <div className="standard-board-card__head"><h2 id={id}>{title}</h2>{actions}</div>
      {children}
    </section>
  );
}

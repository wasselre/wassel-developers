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
 *
 * Put a full-width card before cards of uneven height, not after them (the next step first, as a record page does): a
 * full-width card that follows a shorter and a taller card makes the cards before it stack, so no empty area is left
 * beside the shorter one (RV-QC-BOARD-1).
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
  /** The card's heading. */
  title: string;
  /**
   * The heading's level (B2.4): 2 when the board's cards are the page's sections under its h1, as on a record page;
   * 3 when the board sits under a section heading of the page's own.
   */
  level?: 2 | 3;
  /** The card's explanation behind an ⓘ (`HelpButton`), right after its heading (P13.S7.1). */
  help?: ReactNode;
  /** The card's own buttons, at the end of its heading's row. */
  actions?: ReactNode;
  size?: BoardCardSize;
  /** Spans two rows on a wide board that is not packed, so small side cards stack beside it. */
  tall?: boolean;
  className?: string;
  children: ReactNode;
}

/** One card of a board: a white box with its heading and buttons in one row, then its content. */
export function BoardCard({ title, level = 2, help, actions, size, tall, className = '', children }: BoardCardProps) {
  const Heading = level === 3 ? 'h3' : 'h2';
  const id = useId();
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => packer.join(ref.current), []);
  return (
    <section ref={ref} className={`standard-board-card ${className}`.trim()} data-board-size={size} data-board-tall={tall ? '' : undefined} aria-labelledby={id}>
      <div className="standard-board-card__head">
        <div className="standard-board-card__title"><Heading id={id}>{title}</Heading>{help}</div>
        {actions}
      </div>
      {children}
    </section>
  );
}

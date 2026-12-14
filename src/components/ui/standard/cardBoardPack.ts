/**
 * A card board's cards pack with no empty areas between them (owner, 8 Dec 2026: "In a lot of pages, there are these
 * empty areas between boxes. It should be fixed."). Moved from Property management's record board (pmBoardPack.ts) into
 * the standard on 14 Dec 2026, so Sales and every other workspace pack their boards the same way (CardBoard.tsx).
 *
 * The board keeps its twelve columns (six on a narrower board), but its rows are 4 px tall. The packer places every
 * card itself, in page order:
 * - each card goes in the highest place its width (small, medium, wide or full) fits, never above the card before it,
 *   so reading and tab order stay the page's order and nothing moves in the document;
 * - when a lower column beside that place would be left empty, a card that may narrow (small, medium or wide; never
 *   under four of twelve columns, or half of six) goes down into it at that column's width instead;
 * - free columns beside a card that no card can use (a strip narrower than a small card, or the space beside the last
 *   card or beside one that a full-width card follows) become part of that card's width;
 * - a card is never stretched taller than its content, so an empty card stays one quiet line (P13.S4.5) and no card
 *   holds empty space inside it (UI-BP-1);
 * - a full-width card starts under the tallest card above it. When a shorter card beside that one would leave an empty
 *   area above it, that shorter card goes full width instead, so the cards stack (RV-QC-BOARD-1: a lease's small Lease
 *   card beside its taller wide Follow-up log, then full-width Promises).
 * Each card spans the rows its own height and the board's 16 px gap need, so 16 to 19 px stay under it.
 *
 * Only a board's grid is packed, and only while it has more than one column: one column (a phone, a narrow board) is a
 * plain list with 16 px between cards. Which element is the grid, and the attribute and variable names the packer
 * writes, are a board's own (`BoardNames`): the standard board's are `STANDARD_BOARD` (CardBoard.css); Property
 * management's record board keeps its own (pmBoardPack.ts, standardPm.css).
 */

/** A packed row's height, and the space kept under each card (the board's gap). */
export const PACK_ROW = 4;
export const PACK_GAP = 16;

/** How many 4 px rows a card of this height spans so that at least 16 px stay under it. */
export function packRows(height: number): number {
  if (!(height > 0)) return 1;
  return Math.ceil((height + PACK_GAP) / PACK_ROW);
}

/** A card's columns on a board of this many columns: its own width, and the narrowest it may go into a lower column. */
export interface PackItem { width: number; narrowest: number }
/** Where a card goes: its first column and row (0-based), and how many it spans. */
export interface Placement { column: number; span: number; row: number; rows: number }

/** The narrowest a card may become: a small card's width on twelve columns (four), half the board on six (three). */
export function narrowestSpan(columns: number): number {
  return columns >= 12 ? 4 : Math.max(1, Math.ceil(columns / 2));
}

/**
 * The board's columns for a card of this size (the same widths as CardBoard.css and standardPm.css give each size), and the
 * narrowest it may go. A full-width card, or any child that is not a sized card, never narrows.
 */
export function itemFor(size: string | undefined, columns: number): PackItem {
  const own = columns >= 12
    ? ({ small: 4, medium: 6, wide: 8 } as Record<string, number>)[size ?? '']
    : columns >= 6 ? ({ medium: 3 } as Record<string, number>)[size ?? ''] : undefined;
  const width = Math.min(columns, own ?? columns);
  const sized = size === 'small' || size === 'medium' || size === 'wide';
  return { width, narrowest: sized ? Math.min(width, narrowestSpan(columns)) : width };
}

/**
 * Places a board's cards in page order (see the module comment). `rowsAt(index, span)` gives a card's rows at that many
 * columns; `previous` is the last packing's places, so a card that could go to two equally high places keeps its side.
 * Exported for the unit test.
 */
export function placeCards(columns: number, items: readonly PackItem[], rowsAt: (index: number, span: number) => number,
  previous: readonly (Placement | undefined)[] = []): Placement[] {
  let current: readonly PackItem[] = items;
  // Each round only turns more cards full width, so this ends within one round per card.
  for (let round = 0; round < items.length; round += 1) {
    const { placed, stack } = placeOnce(columns, current, rowsAt, previous);
    if (!stack.length) return placed;
    current = current.map((item, index) => (stack.includes(index) ? { width: columns, narrowest: columns } : item));
  }
  return placeOnce(columns, current, rowsAt, previous).placed;
}

/**
 * One packing of the cards as given. `stack` names the cards that leave an empty area above a full-width card (the
 * shorter cards beside a taller one since the last full-width card); placeCards packs again with those full width.
 */
function placeOnce(columns: number, items: readonly PackItem[], rowsAt: (index: number, span: number) => number,
  previous: readonly (Placement | undefined)[]): { placed: Placement[]; stack: number[] } {
  const floors: number[] = new Array(columns).fill(0);
  const floor = (at: number) => floors[at] ?? 0;
  const placed: Placement[] = [];
  const least = narrowestSpan(columns);
  let earliest = 0;
  const topAt = (column: number, span: number) => {
    let top = earliest;
    for (let at = column; at < column + span; at += 1) top = Math.max(top, floor(at));
    return top;
  };
  // The highest place for this span: the card's last column on a tie, else the start side (column 0).
  const highest = (span: number, from: number, to: number, kept?: Placement) => {
    let best = { column: from, top: Infinity };
    for (let column = from; column + span <= to; column += 1) {
      const top = topAt(column, span);
      if (top < best.top || (top === best.top && kept?.column === column && kept.span === span)) best = { column, top };
    }
    return best;
  };
  // The first card since the last full-width one: only those cards may stack.
  let band = 0;
  for (const [index, item] of items.entries()) {
    const width = Math.min(item.width, columns);
    const kept = previous[index];
    if (Math.min(item.narrowest, columns) >= columns) {
      // A full-width card starts under the tallest card above it. A card in this band whose bottom is two rows (8 px)
      // or more above that leaves an empty area over more than 24 px, which nothing else can fill: it stacks instead.
      const top = topAt(0, columns);
      const stack = new Set<number>();
      for (let at = 0; at < columns; at += 1) {
        if (top - floor(at) < 2) continue;
        for (let other = placed.length - 1; other >= band; other -= 1) {
          const place = placed[other];
          if (place && at >= place.column && at < place.column + place.span && place.row + place.rows === floor(at)) {
            if (place.span < columns) stack.add(other);
            break;
          }
        }
      }
      if (stack.size) return { placed, stack: [...stack].sort((a, b) => a - b) };
      band = index + 1;
    }
    let span = width;
    let { column, top } = highest(width, 0, columns, kept);
    // A lower run of columns that this place would leave empty: a card that may narrow goes down into it.
    // "Lower" is at least two rows (8 px) under the place, the least that would leave more than 24 px under a card.
    if (item.narrowest < width) {
      const regular = top;
      let run = 0;
      for (let at = 0; at <= columns; at += 1) {
        if (at < columns && Math.max(earliest, floor(at)) <= regular - 2) { run += 1; continue; }
        if (run >= item.narrowest) {
          const narrowed = Math.min(width, run);
          const lower = highest(narrowed, at - run, at, kept);
          if (lower.top < top) { column = lower.column; top = lower.top; span = narrowed; }
        }
        run = 0;
      }
    }
    // Free columns beside it that nothing will use join its width: a strip narrower than the narrowest card, or any
    // free columns beside the last card or beside a card that a full-width card follows.
    const next = items[index + 1];
    const nextIsFull = next !== undefined && Math.min(next.narrowest, columns) >= columns;
    const unusable = (free: number) => free > 0 && (free < least || next === undefined || nextIsFull);
    let before = 0;
    while (column - before - 1 >= 0 && floor(column - before - 1) <= top) before += 1;
    let after = 0;
    while (column + span + after < columns && floor(column + span + after) <= top) after += 1;
    if (unusable(before)) { column -= before; span += before; }
    if (unusable(after)) span += after;
    const rows = Math.max(1, rowsAt(index, span));
    for (let at = column; at < column + span; at += 1) floors[at] = top + rows;
    earliest = top;
    placed.push({ column, span, row: top, rows });
  }
  return { placed, stack: [] };
}

/** What a board's packer reads and writes: its grid, its cards' size attribute, its marks and its place variables. */
export interface BoardNames {
  /** The selector a card's parent must match to be packed: the board's grid. */
  grid: string;
  /** The `dataset` key of a card's size (`boardSize` for `data-board-size`). */
  size: string;
  /** The `dataset` key the grid carries while packed. */
  packed: string;
  /** The `dataset` key each placed card carries. */
  placed: string;
  /** The custom properties of a card's place: its column, span, row and rows. */
  vars: readonly [column: string, span: string, row: string, rows: string];
}

/** The standard card board's names (CardBoard.tsx, CardBoard.css). */
export const STANDARD_BOARD: BoardNames = {
  grid: '.standard-card-board > .standard-card-board__grid',
  size: 'boardSize',
  packed: 'boardPacked',
  placed: 'boardPlaced',
  vars: ['--board-col', '--board-span', '--board-row', '--board-rows'],
};

interface Board {
  cards: number;
  resize: ResizeObserver;
  mutate: MutationObserver;
  frame: number;
  /** The last packing, so an unchanged board is not written again. */
  last: string;
  /** Packings in a row that changed something; a board that keeps changing stops repacking until it settles. */
  streak: number;
  calm: number;
}

/**
 * The columns the board's own width gives. Placed cards are set aside while counting: a card still placed in column 9 adds
 * columns of its own to a board that has just become one column (a tablet turned upright), and the board would then keep
 * its old places, with cards 34 px wide. Exported for the unit test.
 */
export function boardColumns(grid: HTMLElement, names: BoardNames = STANDARD_BOARD): number {
  const packed = grid.dataset[names.packed] !== undefined;
  delete grid.dataset[names.packed];
  const template = getComputedStyle(grid).gridTemplateColumns;
  if (packed) grid.dataset[names.packed] = '';
  return template && template !== 'none' ? template.trim().split(/\s+/).length : 1;
}

function shown(child: Element): child is HTMLElement {
  return child instanceof HTMLElement && !child.hidden && getComputedStyle(child).display !== 'none';
}

/** A board's packer: `join` is called by each card as it mounts and returns the release for unmount. */
export interface BoardPacker {
  join: (card: HTMLElement | null) => () => void;
}

/** One packer per kind of board; each keeps its own boards, so two kinds on one page never touch each other's cards. */
export function boardPacker(names: BoardNames): BoardPacker {
  const boards = new WeakMap<HTMLElement, Board>();
  const lastPlace = new WeakMap<HTMLElement, Placement>();
  const [columnVar, spanVar, rowVar, rowsVar] = names.vars;

  const setPlace = (card: HTMLElement, place: Placement) => {
    card.style.setProperty(columnVar, String(place.column + 1));
    card.style.setProperty(spanVar, String(place.span));
    card.style.setProperty(rowVar, String(place.row + 1));
    card.style.setProperty(rowsVar, String(place.rows));
    card.dataset[names.placed] = '';
  };

  const unpack = (grid: HTMLElement) => {
    delete grid.dataset[names.packed];
    for (const child of Array.from(grid.children) as HTMLElement[]) {
      for (const name of names.vars) child.style.removeProperty(name);
      delete child.dataset[names.placed];
      lastPlace.delete(child);
    }
  };

  const pack = (grid: HTMLElement, board?: Board) => {
    const count = boardColumns(grid, names);
    if (count < 2) { unpack(grid); if (board) board.last = ''; return; }
    const cards = Array.from(grid.children).filter(shown);
    const items = cards.map((card) => itemFor(card.dataset[names.size], count));
    grid.dataset[names.packed] = '';
    // A card's height at a width: it is measured at that many columns, starting at its first row and not stretched
    // (align-self: start), so its own content decides it.
    const measured = new Map<string, number>();
    const rowsAt = (index: number, span: number) => {
      const key = `${index}:${span}`;
      const known = measured.get(key);
      if (known !== undefined) return known;
      const card = cards[index];
      if (!card) return 1;
      setPlace(card, { column: 0, span, row: 0, rows: 1 });
      const rows = packRows(card.getBoundingClientRect().height);
      measured.set(key, rows);
      return rows;
    };
    const places = placeCards(count, items, rowsAt, cards.map((card) => lastPlace.get(card)));
    cards.forEach((card, index) => {
      const place = places[index];
      if (!place) return;
      setPlace(card, place);
      lastPlace.set(card, place);
    });
    if (!board) return;
    const written = `${count}|${places.map((place) => `${place.column},${place.span},${place.row},${place.rows}`).join(';')}`;
    board.streak = written === board.last ? 0 : board.streak + 1;
    board.last = written;
  };

  const schedule = (grid: HTMLElement) => {
    const board = boards.get(grid);
    if (!board || board.frame) return;
    board.frame = requestAnimationFrame(() => {
      board.frame = 0;
      // A board whose packing keeps changing (a card whose height depends on the place it gets) stops for a moment and
      // keeps its last packing; it is packed again once it has been quiet.
      if (board.streak > 6) {
        clearTimeout(board.calm);
        board.calm = window.setTimeout(() => { board.streak = 0; schedule(grid); }, 500);
        return;
      }
      pack(grid, board);
    });
  };

  const watch = (grid: HTMLElement, board: Board) => {
    board.resize.disconnect();
    board.resize.observe(grid);
    for (const child of Array.from(grid.children)) board.resize.observe(child);
  };

  /**
   * Called by each card as it mounts: when the card sits on a board's grid, the grid is packed while any card is on it.
   * Returns the release for unmount.
   */
  const join = (card: HTMLElement | null): (() => void) => {
    const grid = card?.parentElement;
    if (!grid || !grid.matches(names.grid) || typeof ResizeObserver === 'undefined') return () => undefined;
    let board = boards.get(grid);
    if (!board) {
      const created: Board = {
        cards: 0,
        frame: 0,
        last: '',
        streak: 0,
        calm: 0,
        resize: new ResizeObserver(() => schedule(grid)),
        // A card coming or going is placed at once (RV-B2), so it never shows a frame unplaced.
        mutate: new MutationObserver(() => { watch(grid, created); pack(grid, created); }),
      };
      board = created;
      boards.set(grid, board);
      board.mutate.observe(grid, { childList: true });
      watch(grid, board);
    }
    board.cards += 1;
    pack(grid, board);
    const joined = board;
    return () => {
      joined.cards -= 1;
      if (joined.cards > 0) { schedule(grid); return; }
      joined.resize.disconnect();
      joined.mutate.disconnect();
      if (joined.frame) cancelAnimationFrame(joined.frame);
      clearTimeout(joined.calm);
      boards.delete(grid);
      unpack(grid);
    };
  };

  return { join };
}

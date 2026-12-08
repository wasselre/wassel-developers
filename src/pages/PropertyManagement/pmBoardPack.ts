/**
 * A record board's cards pack with no holes under the short ones (owner, 8 Dec 2026: "In a lot of pages, there are these
 * empty areas between boxes"). The board keeps its twelve columns and each card its width (PmCardSize), but its rows are
 * 4 px tall and each card spans as many as its own height and 16 px need. Cards are still placed in page order, each in
 * the first place it fits, so a card fills the hole under a short card beside a tall one. Reading and tab order stay the
 * page's order; nothing is moved in the document.
 *
 * A wider card that comes next can only start where its whole width is free, so the shorter of two stacks beside it
 * would end above it with a hole. The last card of that stack then reaches down to it (`data-pm-fill`), so the stacks'
 * bottoms line up and 16 px stay between every card and the one under it.
 *
 * Only the board's grid (`.pm-standard--board > .standard-screen-state > .standard-screen-state__content`) is packed,
 * and only while it has more than one column: one column (a phone, a narrow board) is a plain list with 16 px between
 * cards. The CSS for `[data-pm-packed]` is in standardPm.css.
 */

/** A packed row's height, and the space kept under each card (the board's gap). */
export const PACK_ROW = 4;
export const PACK_GAP = 16;

/** How many 4 px rows a card of this height spans so that at least 16 px stay under it. */
export function packRows(height: number): number {
  if (!(height > 0)) return 1;
  return Math.ceil((height + PACK_GAP) / PACK_ROW);
}

const BOARD_GRID = '.pm-standard--board > .standard-screen-state > .standard-screen-state__content';

interface Board { cards: number; resize: ResizeObserver; mutate: MutationObserver; frame: number }
const boards = new WeakMap<HTMLElement, Board>();

function columns(grid: HTMLElement): number {
  const template = getComputedStyle(grid).gridTemplateColumns;
  return template && template !== 'none' ? template.trim().split(/\s+/).length : 1;
}

function unpack(grid: HTMLElement) {
  delete grid.dataset.pmPacked;
  for (const child of Array.from(grid.children) as HTMLElement[]) {
    child.style.removeProperty('--pm-rows');
    delete child.dataset.pmFill;
  }
}

/**
 * For each card, the rows it should span to reach the card under it, when it ends more than 16 px (and a row) above it;
 * the boxes are measured with every card at its own height. Exported for the unit test.
 */
export function fillRows(boxes: readonly { top: number; bottom: number; left: number; right: number }[]): (number | null)[] {
  return boxes.map((box, index) => {
    if (box.bottom <= box.top) return null;
    let under: number | null = null;
    boxes.forEach((other, at) => {
      if (at === index || other.bottom <= other.top) return;
      const shared = Math.min(box.right, other.right) - Math.max(box.left, other.left);
      if (shared > 1 && other.top >= box.bottom - 0.5 && (under === null || other.top < under)) under = other.top;
    });
    if (under === null || under - box.bottom - PACK_GAP < PACK_ROW) return null;
    return Math.round((under - box.top) / PACK_ROW);
  });
}

function pack(grid: HTMLElement) {
  if (columns(grid) < 2) { unpack(grid); return; }
  const cards = Array.from(grid.children) as HTMLElement[];
  for (const card of cards) delete card.dataset.pmFill;
  // Each card's own height: it starts at its first row and is not stretched (align-self: start), so spanning more rows
  // does not change it.
  for (const card of cards) card.style.setProperty('--pm-rows', String(packRows(card.getBoundingClientRect().height)));
  grid.dataset.pmPacked = '';
  const fills = fillRows(cards.map((card) => card.getBoundingClientRect()));
  cards.forEach((card, index) => {
    const rows = fills[index];
    if (rows === null || rows === undefined) return;
    card.style.setProperty('--pm-rows', String(rows));
    card.dataset.pmFill = '';
  });
}

function schedule(grid: HTMLElement) {
  const board = boards.get(grid);
  if (!board || board.frame) return;
  board.frame = requestAnimationFrame(() => {
    board.frame = 0;
    pack(grid);
  });
}

function watch(grid: HTMLElement, board: Board) {
  board.resize.disconnect();
  board.resize.observe(grid);
  for (const child of Array.from(grid.children)) board.resize.observe(child);
}

/**
 * Called by each PmCard as it mounts: when the card sits on a board's grid, the grid is packed while any card is on it.
 * Returns the release for unmount.
 */
export function joinBoard(card: HTMLElement | null): () => void {
  const grid = card?.parentElement;
  if (!grid || !grid.matches(BOARD_GRID) || typeof ResizeObserver === 'undefined') return () => undefined;
  let board = boards.get(grid);
  if (!board) {
    const created: Board = {
      cards: 0,
      frame: 0,
      resize: new ResizeObserver(() => schedule(grid)),
      mutate: new MutationObserver(() => { watch(grid, created); schedule(grid); }),
    };
    board = created;
    boards.set(grid, board);
    board.mutate.observe(grid, { childList: true });
    watch(grid, board);
  }
  board.cards += 1;
  pack(grid);
  const joined = board;
  return () => {
    joined.cards -= 1;
    if (joined.cards > 0) { schedule(grid); return; }
    joined.resize.disconnect();
    joined.mutate.disconnect();
    if (joined.frame) cancelAnimationFrame(joined.frame);
    boards.delete(grid);
    unpack(grid);
  };
}

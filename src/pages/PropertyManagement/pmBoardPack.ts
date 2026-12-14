/**
 * Property management's record board packs its cards with the standard card board's packer
 * (`src/components/ui/standard/cardBoardPack.ts`, moved there from this file on 14 Dec 2026), under the record board's
 * own names, so its pages, standardPm.css and pm-board.mjs are unchanged: the grid is
 * `.pm-standard--board > .standard-screen-state > .standard-screen-state__content`, a card's size is `data-pm-size`,
 * and its place is `--pm-col`, `--pm-span`, `--pm-row` and `--pm-rows` under `data-pm-packed` / `data-pm-placed`.
 */
import { boardColumns, boardPacker, type BoardNames } from '@/components/ui/standard/cardBoardPack';

export { itemFor, narrowestSpan, PACK_GAP, PACK_ROW, packRows, placeCards, type PackItem, type Placement } from '@/components/ui/standard/cardBoardPack';

const PM_BOARD: BoardNames = {
  grid: '.pm-standard--board > .standard-screen-state > .standard-screen-state__content',
  size: 'pmSize',
  packed: 'pmPacked',
  placed: 'pmPlaced',
  vars: ['--pm-col', '--pm-span', '--pm-row', '--pm-rows'],
};

/** The columns the record board's own width gives (cardBoardPack.ts `boardColumns`). Exported for the unit test. */
export function columns(grid: HTMLElement): number {
  return boardColumns(grid, PM_BOARD);
}

/** Called by each PmCard as it mounts (cardBoardPack.ts `boardPacker`). Returns the release for unmount. */
export const joinBoard = boardPacker(PM_BOARD).join;

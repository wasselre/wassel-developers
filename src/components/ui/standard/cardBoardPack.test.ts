import { afterEach, describe, expect, it, vi } from 'vitest';
import { boardColumns, boardPacker, STANDARD_BOARD, type BoardNames } from './cardBoardPack';

/** The packer's own algorithm is tested in pmBoardPack.test.ts; here only what a board's names change. */
interface FakeElement {
  dataset: Record<string, string | undefined>;
  style: { values: Map<string, string>; setProperty: (name: string, value: string) => void; removeProperty: (name: string) => void };
  hidden: boolean;
  parentElement?: FakeElement;
  children: FakeElement[];
  matches: (selector: string) => boolean;
  getBoundingClientRect: () => { height: number };
}

function element(selector = ''): FakeElement {
  const values = new Map<string, string>();
  return {
    dataset: {},
    style: { values, setProperty: (name, value) => { values.set(name, value); }, removeProperty: (name) => { values.delete(name); } },
    hidden: false,
    children: [],
    matches: (wanted) => wanted === selector,
    getBoundingClientRect: () => ({ height: 100 }),
  };
}

function board(names: BoardNames, columns: number, cards: number) {
  const grid = element(names.grid);
  for (let i = 0; i < cards; i += 1) { const card = element(); card.parentElement = grid; grid.children.push(card); }
  class Element {}
  class HTMLElementStub {}
  vi.stubGlobal('Element', Element);
  vi.stubGlobal('HTMLElement', HTMLElementStub);
  for (const node of [grid, ...grid.children]) Object.setPrototypeOf(node, HTMLElementStub.prototype);
  Object.setPrototypeOf(HTMLElementStub.prototype, Element.prototype);
  vi.stubGlobal('getComputedStyle', (node: FakeElement) => ({
    display: 'block',
    gridTemplateColumns: node === grid ? Array.from({ length: columns }, () => '80px').join(' ') : 'none',
  }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  return grid;
}

afterEach(() => vi.unstubAllGlobals());

describe('cardBoardPack: a board\'s own names', () => {
  it('places the standard board\'s cards under data-board-* and --board-*', () => {
    const grid = board(STANDARD_BOARD, 12, 2);
    const release = boardPacker(STANDARD_BOARD).join(grid.children[0] as unknown as HTMLElement);
    expect(grid.dataset.boardPacked).toBe('');
    expect(grid.children[0]!.dataset.boardPlaced).toBe('');
    expect(grid.children[0]!.style.values.get('--board-col')).toBe('1');
    expect(grid.children[0]!.style.values.get('--board-span')).toBe('12');
    expect(grid.children[1]!.style.values.get('--board-row')).toBe(String(1 + Math.ceil((100 + 16) / 4)));
    expect([...grid.children[0]!.style.values.keys()].some((name) => name.startsWith('--pm-'))).toBe(false);
    release();
    expect(grid.dataset.boardPacked).toBeUndefined();
    expect(grid.children[0]!.style.values.size).toBe(0);
  });

  it('leaves a one-column board a plain list, and a card outside a board alone', () => {
    const grid = board(STANDARD_BOARD, 1, 2);
    boardPacker(STANDARD_BOARD).join(grid.children[0] as unknown as HTMLElement);
    expect(grid.dataset.boardPacked).toBeUndefined();
    expect(grid.children[0]!.style.values.size).toBe(0);
    const loose = element();
    loose.parentElement = element('.somewhere-else');
    expect(() => boardPacker(STANDARD_BOARD).join(loose as unknown as HTMLElement)()).not.toThrow();
  });

  it('counts columns without its own placed cards, by its own mark', () => {
    const grid = { dataset: { boardPacked: '' } } as unknown as HTMLElement;
    vi.stubGlobal('getComputedStyle', (node: HTMLElement) => ({ gridTemplateColumns: node.dataset.boardPacked !== undefined ? '34px 0px 378px' : '428px' }));
    expect(boardColumns(grid)).toBe(1);
    expect(grid.dataset.boardPacked).toBe('');
  });

  it('never packs a grid of another kind of board', () => {
    const other: BoardNames = { ...STANDARD_BOARD, grid: '.other-board' };
    const grid = board(STANDARD_BOARD, 12, 1);
    boardPacker(other).join(grid.children[0] as unknown as HTMLElement);
    expect(grid.dataset.boardPacked).toBeUndefined();
  });
});

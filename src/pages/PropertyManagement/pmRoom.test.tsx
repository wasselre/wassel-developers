import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PmRoom, usePmCards } from './pmRoom';

vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));

let width = 0, resized: () => void = () => undefined, shown: ReactTestRenderer;
function Lists() { return <p>{`${usePmCards() ? 'cards' : 'table'} ${usePmCards(960) ? 'cards' : 'table'}`}</p>; }
const words = () => shown.root.findByType('p').props.children as string;
const open = () => act(() => { shown = create(<PmRoom><Lists /></PmRoom>, { createNodeMock: () => ({ getBoundingClientRect: () => ({ width }) }) }); });

beforeEach(() => vi.stubGlobal('ResizeObserver', class { constructor(run: () => void) { resized = run; } observe() {} disconnect() {} }));
afterEach(() => { act(() => shown.unmount()); vi.unstubAllGlobals(); });

it('a tablet beside the side menu shows cards, and a computer keeps its tables', () => {
  width = 476; open();
  expect(words()).toBe('cards cards');
  act(() => { width = 1020; resized(); });
  expect(words()).toBe('table table');
});

it('each list names the room its own table needs', () => {
  width = 940; open();
  expect(words()).toBe('table cards');
});

it('a page drawn alone follows the window only', () => {
  act(() => { shown = create(<Lists />); });
  expect(words()).toBe('table table');
});

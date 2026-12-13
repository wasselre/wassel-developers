import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from './Button';
import { ShortList } from './ShortList';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

let renderer: ReactTestRenderer | null = null;
afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
});

const focusable = Array.from({ length: 9 }, () => ({ tabIndex: 0, focus: vi.fn() }));
const rows = (n: number) => Array.from({ length: n }, (_, index) => ({ id: `r${index + 1}`, name: `ورقة ${index + 1}` }));
const base = { label: 'الأوراق', itemKey: (row: { id: string }) => row.id, renderItem: (row: { name: string }) => <span>{row.name}</span> };
const count = (html: string) => (html.match(/standard-short-list__row"/g) ?? []).length;

describe('ShortList (P13.S4.3)', () => {
  it('shows the first five rows, then «عرض المزيد» opens the rest in place', () => {
    act(() => { renderer = create(<ShortList {...base} items={rows(8)} />); });
    const rowsShown = () => renderer!.root.findAll((node) => node.type === 'li').length;
    expect(rowsShown()).toBe(5);
    const more = renderer!.root.findByType(Button);
    expect(more.props.children).toBe('عرض المزيد');
    act(() => more.props.onClick());
    expect(rowsShown()).toBe(8);
    expect(renderer!.root.findAllByType(Button)).toHaveLength(0);
  });

  it('once opened shows every row, also one added later, and the button stays away', () => {
    act(() => { renderer = create(<ShortList {...base} items={rows(8)} />, { createNodeMock: () => ({ children: focusable }) }); });
    act(() => renderer!.root.findByType(Button).props.onClick());
    // The focus goes to the first row the press opened, the sixth.
    expect(focusable.map((row) => row.focus.mock.calls.length)).toEqual([0, 0, 0, 0, 0, 1, 0, 0, 0]);
    act(() => renderer!.update(<ShortList {...base} items={rows(9)} />));
    const list = renderer!.root.findAllByType('li');
    expect(list).toHaveLength(9);
    expect(list[8]!.findByType('span').props.children).toBe('ورقة 9');
    expect(renderer!.root.findAllByType(Button)).toHaveLength(0);
    // Adding a row moves nobody's focus.
    expect(focusable.reduce((sum, row) => sum + row.focus.mock.calls.length, 0)).toBe(1);
  });

  it('takes ten rows for a home page card, and shows no «عرض المزيد» when everything fits', () => {
    expect(count(renderToStaticMarkup(<ShortList {...base} items={rows(12)} limit={10} />))).toBe(10);
    const html = renderToStaticMarkup(<ShortList {...base} items={rows(5)} />);
    expect(count(html)).toBe(5);
    expect(html).not.toContain('عرض المزيد');
  });

  it('opens the full list with «عرض الكل (n)» when the card loaded only the first rows; the total shows once', () => {
    const html = renderToStaticMarkup(<ShortList {...base} items={rows(5)} total={23} all={{ href: '/property-management/papers' }} />);
    expect(count(html)).toBe(5);
    expect(html).toMatch(/href="\/property-management\/papers"[^>]*>عرض الكل \(<bdi[^>]*>23<\/bdi>\)<\/a>/);
    expect(html).not.toContain('عرض المزيد');
    expect(html.match(/23/g)).toHaveLength(1);
    // Everything loaded and shown: no link.
    expect(renderToStaticMarkup(<ShortList {...base} items={rows(3)} all={{ href: '/x' }} />)).not.toContain('عرض الكل');
  });

  it('draws the empty line it is given when there is nothing', () => {
    expect(renderToStaticMarkup(<ShortList {...base} items={[]} empty={<p>لا توجد أوراق</p>} />)).toBe('<p>لا توجد أوراق</p>');
  });
});

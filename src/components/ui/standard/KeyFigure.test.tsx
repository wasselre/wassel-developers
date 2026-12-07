import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KeyFigure, KeyFigures, keyFigureKind, withOpen, type KeyFigureItem } from './KeyFigure';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

let renderer: ReactTestRenderer | null = null;
afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
});

const items: KeyFigureItem[] = [
  { key: 'all', label: 'الكل', value: 62 },
  { key: 'late', label: 'المتأخر (ريال)', value: '74,400', hint: 'منذ 1 أكتوبر', tone: 'danger' },
  { key: 'due', label: 'التجديد التالي', value: '22 ديسمبر' },
];

describe('KeyFigure (P13.S3)', () => {
  it('draws label, value and hint in reading order, numbers kept in order', () => {
    const html = renderToStaticMarkup(<KeyFigure label="الكل" value={62} hint="كل العقود" />);
    expect(html.indexOf('standard-key-figure__label')).toBeLessThan(html.indexOf('standard-key-figure__value'));
    expect(html.indexOf('standard-key-figure__value')).toBeLessThan(html.indexOf('standard-key-figure__hint'));
    expect(html).toContain('<bdi dir="auto">62</bdi>');
    expect(html).toContain('كل العقود');
  });

  it('draws digits given as text with Num, so a sign and separators keep their order', () => {
    const html = renderToStaticMarkup(<KeyFigure label="الرصيد (ريال)" value="-1,250" />);
    expect(html).toContain('<bdi dir="auto">-1,250</bdi>');
    expect(renderToStaticMarkup(<KeyFigure label="التجديد التالي" value="22 ديسمبر" />)).not.toContain('<bdi');
  });

  it('shows a cut label, text value or hint whole on hover (P13.S5.7)', () => {
    const html = renderToStaticMarkup(<KeyFigure label="Owed in the books (SAR)" value="30 November" hint="Pending settlements: September" />);
    expect(html).toContain('class="standard-key-figure__label" title="Owed in the books (SAR)"');
    expect(html).toContain('title="30 November"');
    expect(html).toContain('class="standard-key-figure__hint" title="Pending settlements: September"');
    // A number is drawn whole (24 px, its own line), so it needs no hover text.
    expect(renderToStaticMarkup(<KeyFigure label="الكل" value={62} />)).not.toContain('title="62"');
  });

  it('shows a quiet dash, never a false zero, while the figure is not known (P13.S3.5)', () => {
    const html = renderToStaticMarkup(<KeyFigure label="المتأخر" value={undefined} tone="danger" />);
    expect(html).toContain('standard-key-figure__value--unknown');
    expect(html).not.toContain('standard-key-figure__value--danger');
    expect(html).toContain('<span aria-hidden="true">—</span>');
    expect(html).toContain('لم يُعرف بعد');
    expect(html).not.toContain('>0<');
  });

  it('is a plain box when it does not filter: no button, no pressed state', () => {
    const html = renderToStaticMarkup(<KeyFigure label="الكل" value={62} />);
    expect(html).not.toContain('<button');
    expect(html).not.toContain('aria-pressed');
    expect(html).not.toContain('standard-key-figure__hint');
  });

  it('is a real pressed-state button when it filters (P13.S3.4)', () => {
    const onSelect = vi.fn();
    const html = renderToStaticMarkup(<KeyFigure label="المتأخر (ريال)" value="74,400" selected onSelect={onSelect} />);
    expect(html).toMatch(/^<button type="button" class="standard-key-figure standard-key-figure--filter" aria-pressed="true">/);
  });

  it('shows a date or a short status as the value, and colours a danger value', () => {
    const html = renderToStaticMarkup(<KeyFigures label="أرقام" items={items} />);
    expect(html).toContain('22 ديسمبر');
    expect(html).toContain('standard-key-figure__value standard-key-figure__value--danger');
  });
});

describe('KeyFigures', () => {
  it('names the group and lays out up to four boxes per row', () => {
    const html = renderToStaticMarkup(<KeyFigures label="أرقام التحصيل" items={items} />);
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="أرقام التحصيل"');
    // Four columns on a computer whatever the count (P13.S3.2): no per-count override, so one box never stretches.
    expect(html).not.toContain('--standard-key-figures-columns');
    expect(renderToStaticMarkup(<KeyFigures label="أرقام" items={[items[0]!]} />)).not.toContain('--standard-key-figures-columns');
    expect(renderToStaticMarkup(<KeyFigures label="أرقام" items={[]} />)).toBe('');
  });

  it('as the list filter, presses the selected box and reports the chosen key', () => {
    const onSelect = vi.fn();
    act(() => { renderer = create(<KeyFigures label="أرقام" items={items} selected="late" onSelect={onSelect} />); });
    const buttons = renderer!.root.findAllByType('button');
    expect(buttons.map((button) => button.props['aria-pressed'])).toEqual([false, true, false]);
    act(() => buttons[2]!.props.onClick());
    expect(onSelect).toHaveBeenCalledWith('due');
  });

  it('draws plain boxes when no onSelect is given, even with a selected key', () => {
    const html = renderToStaticMarkup(<KeyFigures label="أرقام" items={items} selected="late" />);
    expect(html).not.toContain('<button');
    expect(html).not.toContain('aria-pressed');
  });

  it('draws a date or a short status at the text size, numbers and amounts at the figure size', () => {
    expect(keyFigureKind(62)).toBe('figure');
    expect(keyFigureKind('74,400')).toBe('figure');
    expect(keyFigureKind('+50')).toBe('figure');
    expect(keyFigureKind('22 ديسمبر')).toBe('text');
    expect(keyFigureKind('On track')).toBe('text');
    expect(keyFigureKind('22 ديسمبر', 'figure')).toBe('figure');
    expect(keyFigureKind(12, 'text')).toBe('text');
    const html = renderToStaticMarkup(<KeyFigures label="أرقام" items={items} />);
    expect(html.match(/standard-key-figure__value--text/g)).toHaveLength(1);
    // Only a box with a hint is marked, which keeps a text value to one line so the box stays within 88 px.
    expect(html.match(/standard-key-figure--hinted/g)).toHaveLength(1);
  });

  it('opens its list as a link with a chevron, never pressed, when it counts something else (gap G1)', () => {
    const onOpen = vi.fn();
    act(() => { renderer = create(<KeyFigure label="الشاغرة" value={152} href="/units?vacant" onOpen={onOpen} openLabel="عرض الوحدات الشاغرة" />); });
    const link = renderer!.root.findByType('a');
    expect(link.props.href).toBe('/units?vacant');
    expect(link.props['aria-pressed']).toBeUndefined();
    expect(link.props.className).toContain('standard-key-figure--open');
    expect(renderer!.root.findAll((n) => typeof n.props.className === 'string' && n.props.className.includes('standard-key-figure__chevron')).length).toBeGreaterThan(0);
    const prevented = vi.fn();
    act(() => link.props.onClick({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, preventDefault: prevented }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(prevented).toHaveBeenCalled();
    // A modifier or middle click keeps the link's own behaviour (a new tab): neither intercepted nor prevented.
    const kept = vi.fn();
    for (const click of [{ button: 0, metaKey: true }, { button: 0, ctrlKey: true }, { button: 0, shiftKey: true }, { button: 1 }]) {
      act(() => link.props.onClick({ metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...click, preventDefault: kept }));
    }
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(kept).not.toHaveBeenCalled();
  });

  it('is a plain button, never pressed, when it opens without an address', () => {
    const html = renderToStaticMarkup(<KeyFigure label="الوحدات" value={270} onOpen={() => {}} openLabel="عرض كل الوحدات" />);
    expect(html).toMatch(/^<button type="button" class="standard-key-figure standard-key-figure--open">/);
    expect(html).not.toContain('aria-pressed');
    expect(html).toContain('standard-key-figure__chevron');
    expect(html).toContain('aria-hidden="true"');
    // A figure still unknown keeps its quiet dash inside an opening box.
    expect(renderToStaticMarkup(<KeyFigure label="الوحدات" value={undefined} onOpen={() => {}} />)).toContain('standard-key-figure__value--unknown');
  });

  it('opens its list only when the person may open it (withOpen)', () => {
    const box = { key: 'late', label: 'المتأخر (ريال)', value: '4,500' };
    expect(withOpen(box, null)).toEqual(box);
    const onOpen = () => {};
    expect(withOpen(box, { href: '/rent', onOpen, openLabel: 'فتح التحصيل' })).toEqual({ ...box, href: '/rent', onOpen, openLabel: 'فتح التحصيل' });
  });

  it('refuses a box asked both to filter and to open, alone or in a filtering group', () => {
    const both = { label: 'الشاغرة', value: 3, onSelect: () => {}, onOpen: () => {} } as unknown as Parameters<typeof KeyFigure>[0];
    expect(() => renderToStaticMarkup(<KeyFigure {...both} />)).toThrow(/exclusive/);
    expect(() => renderToStaticMarkup(<KeyFigures label="أرقام" items={[{ key: 'v', label: 'الشاغرة', value: 3, onOpen: () => {} }]} onSelect={() => {}} />)).toThrow(/exclusive/);
  });

  it('opens with a button when it has no address, and a box that opens is never a filter or pressed', () => {
    const onOpen = vi.fn();
    const onSelect = vi.fn();
    act(() => { renderer = create(<KeyFigures label="أرقام" items={[{ key: 'units', label: 'الوحدات', value: 270, onOpen }, { key: 'all', label: 'الكل', value: 31 }]} />); });
    const buttons = renderer!.root.findAllByType('button');
    expect(buttons[0]!.props.className).toContain('standard-key-figure--open');
    expect(buttons[0]!.props['aria-pressed']).toBeUndefined();
    act(() => buttons[0]!.props.onClick());
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });
});

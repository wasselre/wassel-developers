import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataList, type DataColumn, type DataRow } from './DataList';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

let renderer: ReactTestRenderer | null = null;
const columns: DataColumn[] = [
  { key: 'name', label: 'العميل', kind: 'text', primary: true, phone: 'title' },
  { key: 'budget', label: 'الميزانية', kind: 'money', phone: 'number' },
  { key: 'visits', label: 'الزيارات', kind: 'number', phone: 'fact' },
  { key: 'date', label: 'الموعد', kind: 'date', phone: 'fact' },
  { key: 'status', label: 'الحالة', kind: 'status', phone: 'chip' },
];
const rows: DataRow[] = [
  { id: 'ordinary', name: 'سارة', budget: 900000, visits: 1, date: '2026-11-16', status: { label: 'مهتم', tone: 'sand' } },
  { id: 'late', name: 'خالد', budget: 1340000, visits: 2, date: '2026-11-17', status: { label: 'لم يُرد', tone: 'danger', late: 7200000 } },
];

beforeEach(() => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

describe('DataList', () => {
  it('renders a real computer table with identifying column first and late first', () => {
    const html = renderToStaticMarkup(<DataList rows={rows} columns={columns} lateReason={(row) => row.id === 'late' ? 'تأخر الرد على الموعد' : undefined} />);
    expect(html).toContain('<table');
    expect(html.indexOf('خالد')).toBeLessThan(html.indexOf('سارة'));
    expect(html).toContain('standard-data-list__identifying');
    expect(html).toContain('تأخر الرد على الموعد');
    expect(html).toContain('متأخرة ساعتين');
    expect(html).not.toContain('aria-sort="ascending"');
  });

  it('sorts numeric columns and selects rows with their actions', () => {
    const onSelectionChange = vi.fn();
    const action = vi.fn();
    act(() => { renderer = create(<DataList rows={rows} columns={columns} onSelectionChange={onSelectionChange} selectionActions={[{ key: 'assign', label: 'إسناد', onClick: action }]} />); });
    const sort = renderer!.root.findByProps({ 'aria-label': 'ترتيب حسب الميزانية' });
    act(() => sort.props.onClick());
    expect(renderer!.root.findByProps({ 'aria-sort': 'ascending' })).toBeTruthy();
    const select = renderer!.root.findAllByProps({ type: 'checkbox' })[0]!;
    act(() => select.props.onChange({ target: { checked: true } }));
    expect(onSelectionChange).toHaveBeenCalledWith(['ordinary']);
    const assign = renderer!.root.findByProps({ className: 'standard-data-list__selection-actions' }).findAllByType('button')[0]!;
    act(() => assign.props.onClick({ preventDefault() {} }));
    expect(action).toHaveBeenCalledWith([rows[0]]);
  });

  it('renders phone cards, not a table, with title number facts and chip', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    const html = renderToStaticMarkup(<DataList rows={rows} columns={columns} />);
    expect(html).not.toContain('<table');
    expect(html).toContain('<article');
    expect(html).toContain('standard-data-list__card-title');
    expect(html).toContain('standard-data-list__card-number');
    expect(html).toContain('standard-data-list__card-fact');
    expect(html).toContain('standard-status-chip');
    expect(html).toContain('<button');
  });

  it('limits long lists to 50, shows their total and offers more', () => {
    const many = Array.from({ length: 55 }, (_, index) => ({ ...rows[0]!, id: String(index), name: `عميل ${index}` }));
    const html = renderToStaticMarkup(<DataList rows={many} columns={columns} />);
    expect(html.match(/<tr>/g)).toHaveLength(51);
    expect(html).toContain('عرض المزيد');
    expect(html).toContain('55');
  });

  it('shows ticks and the selection bar only when there are actions for a selection (BW-7)', () => {
    const plain = renderToStaticMarkup(<DataList rows={rows} columns={columns} />);
    expect(plain).not.toContain('type="checkbox"');
    const selectable = renderToStaticMarkup(<DataList rows={rows} columns={columns} selectionActions={[{ key: 'assign', label: 'إسناد', onClick: () => undefined }]} />);
    expect(selectable.match(/type="checkbox"/g)).toHaveLength(2);
  });

  it('reads nested record data through value() for display, sorting and names (BW-8)', () => {
    type Record = DataRow & { data: { client_name: string; budget: number } };
    const nested: Record[] = [
      { id: 'a', data: { client_name: 'نورة', budget: 2_000_000 } },
      { id: 'b', data: { client_name: 'فهد', budget: 500_000 } },
    ];
    const nestedColumns: DataColumn<Record>[] = [
      { key: 'name', label: 'العميل', kind: 'text', primary: true, value: (row) => row.data.client_name },
      { key: 'budget', label: 'الميزانية', kind: 'money', value: (row) => row.data.budget },
    ];
    act(() => { renderer = create(<DataList rows={nested} columns={nestedColumns} />); });
    expect(renderer!.root.findByProps({ 'aria-label': 'فتح نورة' })).toBeTruthy();
    act(() => renderer!.root.findByProps({ 'aria-label': 'ترتيب حسب الميزانية' }).props.onClick());
    const names = renderer!.root.findAll((node) => node.props.className === 'standard-data-list__row-open').map((node) => node.props['aria-label']);
    expect(names).toEqual(['فتح فهد', 'فتح نورة']);
  });

  it('sorts date columns, marks sortable headers and leaves late rows first (BW-9, UI-B3-14)', () => {
    const html = renderToStaticMarkup(<DataList rows={rows} columns={columns} />);
    expect(html.match(/aria-sort="none"/g)).toHaveLength(3);
    expect(html).toContain('standard-data-list__sort-idle');
    const dated = [
      { ...rows[0]!, id: 'one', name: 'متأخر', date: '2026-11-20' },
      { ...rows[0]!, id: 'two', name: 'الأول', date: '2026-11-18' },
      { ...rows[0]!, id: 'three', name: 'الأخير', date: '2026-11-25' },
    ];
    act(() => { renderer = create(<DataList rows={dated} columns={columns} lateReason={(row) => row.id === 'one' ? 'متأخر' : undefined} />); });
    act(() => renderer!.root.findByProps({ 'aria-label': 'ترتيب حسب الموعد' }).props.onClick());
    act(() => renderer!.root.findByProps({ 'aria-label': 'ترتيب حسب الموعد' }).props.onClick());
    const order = renderer!.root.findAll((node) => node.props.className === 'standard-data-list__row-open').map((node) => node.props['aria-label']);
    expect(order).toEqual(['فتح متأخر', 'فتح الأخير', 'فتح الأول']);
  });

  it('drops selected rows that leave the list and counts only what the action receives (R1-02)', () => {
    const onSelectionChange = vi.fn();
    const action = vi.fn();
    const actions = [{ key: 'assign', label: 'إسناد', onClick: action }];
    act(() => { renderer = create(<DataList rows={rows} columns={columns} onSelectionChange={onSelectionChange} selectionActions={actions} />); });
    act(() => renderer!.root.findAllByProps({ type: 'checkbox' })[0]!.props.onChange({ target: { checked: true } }));
    expect(onSelectionChange).toHaveBeenLastCalledWith(['ordinary']);
    act(() => renderer!.update(<DataList rows={[rows[1]!]} columns={columns} onSelectionChange={onSelectionChange} selectionActions={actions} />));
    expect(onSelectionChange).toHaveBeenLastCalledWith([]);
    expect(renderer!.root.findAll((node) => node.props.className?.startsWith?.('standard-data-list__selection '))).toHaveLength(0);
  });

  it('keeps the loaded rows on updates and starts over only when resetKey changes (R1-05, BW-4)', () => {
    const many = (count: number) => Array.from({ length: count }, (_, index) => ({ ...rows[0]!, id: String(index), name: `عميل ${index}` }));
    const rowCount = () => renderer!.root.findAllByType('tr').length - 1;
    act(() => { renderer = create(<DataList rows={many(120)} columns={columns} resetKey="all" />); });
    act(() => renderer!.root.findAll((node) => node.type === 'button' && node.props['data-tone'] === 'secondary')[0]!.props.onClick({ preventDefault() {} }));
    expect(rowCount()).toBe(100);
    act(() => renderer!.update(<DataList rows={many(121)} columns={columns} resetKey="all" />));
    expect(rowCount()).toBe(100);
    act(() => renderer!.update(<DataList rows={many(121)} columns={columns} resetKey="late" />));
    expect(rowCount()).toBe(50);
  });

  it('owns the empty state with caller text and action, and stays quiet while filtered (BW-5, UI-B3-12)', () => {
    const empty = renderToStaticMarkup(<DataList rows={[]} columns={columns} empty={{ text: 'سيظهر عملاؤك هنا عندما يُسند إليك أول عميل.', action: { label: 'إضافة عميل', onClick: () => undefined } }} />);
    expect(empty).toContain('سيظهر عملاؤك هنا');
    expect(empty).toContain('إضافة عميل');
    expect(empty).not.toContain('صفوف');
    expect(renderToStaticMarkup(<DataList rows={[]} columns={columns} filtered />)).toBe('');
    expect(renderToStaticMarkup(<DataList rows={[]} columns={columns} />)).not.toContain('صفوف');
  });

  it('draws row actions outside the open button: a row under each phone card, a column on a computer (K1)', () => {
    const onClick = vi.fn();
    const rowActions = (row: DataRow) => [
      { key: 'call', label: `اتصال ${row.name}`, text: '050 000 1234', href: 'tel:0500001234', next: true },
      { key: 'whatsapp', label: 'واتساب', onClick, opensDialog: true },
    ];
    const computer = renderToStaticMarkup(<DataList rows={rows} columns={columns} rowActions={rowActions} rowActionsLabel="إجراءات" />);
    expect(computer).toContain('<th scope="col" class="standard-data-list__actions-cell">إجراءات</th>');
    expect(computer.match(/class="standard-data-list__row-actions" role="group" aria-label="إجراءات /g)).toHaveLength(2);
    expect(computer).toContain('href="tel:0500001234"');
    // Never inside the open button.
    expect(computer).not.toMatch(/standard-data-list__row-open"[^>]*>(?:(?!<\/button>).)*standard-data-list__action/);

    vi.stubGlobal('window', { matchMedia: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    act(() => { renderer = create(<DataList rows={rows} columns={columns} rowActions={rowActions} />); });
    const card = renderer!.root.findAll((node) => node.type === 'article')[0]!;
    const open = card.findByProps({ className: 'standard-data-list__card-open' });
    expect(open.findAll((node) => node.props.className?.startsWith?.('standard-data-list__action'))).toHaveLength(0);
    const actions = card.findByProps({ className: 'standard-data-list__card-actions' });
    expect(actions.findByType('a').props['aria-label']).toBe('اتصال سارة');
    act(() => actions.findByType('button').props.onClick());
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('describes the open button by its late reason and stage instead of a bare name (UI-6)', () => {
    act(() => { renderer = create(<DataList rows={rows} columns={columns} lateReason={(row) => row.id === 'late' ? 'تأخر الرد على الموعد' : undefined} />); });
    const open = renderer!.root.findByProps({ 'aria-label': 'فتح خالد' });
    const ids = String(open.props['aria-describedby']).split(' ');
    expect(ids).toHaveLength(2);
    type Node = { children: Array<Node | string> };
    const words = (node: Node): string => node.children.map((child) => (typeof child === 'string' ? child : words(child))).join('');
    const text = (id: string) => words(renderer!.root.findByProps({ id }) as unknown as Node);
    expect(text(ids[0]!)).toContain('تأخر الرد على الموعد');
    expect(text(ids[1]!)).toContain('لم يُرد');
    expect(renderer!.root.findByProps({ 'aria-label': 'فتح سارة' }).props['aria-describedby'].split(' ')).toHaveLength(1);
  });

  it('draws finished rows quieter, but a late one stays late', () => {
    const html = renderToStaticMarkup(<DataList rows={rows} columns={columns} quietRow={() => true} lateReason={(row) => row.id === 'late' ? 'متأخر' : undefined} />);
    expect(html).toContain('<tr class="standard-data-list__row--late">');
    expect(html).toContain('<tr class="standard-data-list__row--quiet">');
  });

  it('takes the loaded count from the caller and reports more loaded or a reset (BW-6)', () => {
    const many = Array.from({ length: 120 }, (_, index) => ({ ...rows[0]!, id: String(index), name: `عميل ${index}` }));
    const onLimitChange = vi.fn();
    const rowCount = () => renderer!.root.findAllByType('tr').length - 1;
    act(() => { renderer = create(<DataList rows={many} columns={columns} limit={100} onLimitChange={onLimitChange} resetKey="all" />); });
    expect(rowCount()).toBe(100);
    expect(onLimitChange).not.toHaveBeenCalled();
    act(() => renderer!.root.findAll((node) => node.type === 'button' && node.props['data-tone'] === 'secondary')[0]!.props.onClick({ preventDefault() {} }));
    expect(onLimitChange).toHaveBeenLastCalledWith(120);
    act(() => renderer!.update(<DataList rows={many} columns={columns} limit={120} onLimitChange={onLimitChange} resetKey="late" />));
    expect(onLimitChange).toHaveBeenLastCalledWith(50);
  });
});

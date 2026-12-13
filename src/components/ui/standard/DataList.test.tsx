import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataList, type DataColumn, type DataRow } from './DataList';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

let renderer: ReactTestRenderer | null = null;
const opens = () => undefined;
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
  it('draws the phone cards in a wide window when the page itself is too narrow for the table (cards)', () => {
    expect(renderToStaticMarkup(<DataList rows={rows} columns={columns} />)).toContain('<table');
    const html = renderToStaticMarkup(<DataList rows={rows} columns={columns} cards rowActions={() => [{ key: 'call', label: 'اتصال', onClick: opens }]} />);
    expect(html).not.toContain('<table');
    expect(html.match(/<article/g)).toHaveLength(2);
    expect(html.match(/standard-data-list__card-actions/g)).toHaveLength(2);
  });

  it('keeps comparison inactive with its reason until two rows are selected', () => {
    const compare = vi.fn();
    const action = { key: 'compare', label: 'Compare', onClick: compare, disabledReason: (picked: DataRow[]) => picked.length < 2 ? 'Select at least two units.' : undefined };
    act(() => { renderer = create(<DataList rows={rows} columns={columns} selectedKeys={['ordinary']} selectionActions={[action]} />); });
    const button = () => renderer!.root.findAllByType('button').find((node) => node.props['data-tone'] === 'secondary')!;
    expect(button().props['aria-disabled']).toBe(true);
    act(() => button().props.onClick({ preventDefault: vi.fn(), stopPropagation: vi.fn() }));
    expect(compare).not.toHaveBeenCalled();
    act(() => renderer!.update(<DataList rows={rows} columns={columns} selectedKeys={['ordinary', 'late']} selectionActions={[action]} />));
    act(() => button().props.onClick({ preventDefault: vi.fn(), stopPropagation: vi.fn() }));
    expect(compare).toHaveBeenCalledTimes(1);
    expect(compare.mock.calls[0]![0]).toHaveLength(2);
  });

  it('prevents a row action while it is busy and runs it once after the acknowledgement', () => {
    const save = vi.fn();
    const view = (busy: boolean) => <DataList rows={rows.slice(0, 1)} columns={columns} rowActions={() => [{ key: 'save', label: 'Save', busy, onClick: save }]} />;
    act(() => { renderer = create(view(true)); });
    const button = () => renderer!.root.findAllByType('button').find((node) => node.props['data-tone'] === 'secondary')!;
    expect(button().props['aria-busy']).toBe(true);
    act(() => button().props.onClick({ preventDefault: vi.fn(), stopPropagation: vi.fn() }));
    expect(save).not.toHaveBeenCalled();
    act(() => renderer!.update(view(false)));
    act(() => button().props.onClick({ preventDefault: vi.fn(), stopPropagation: vi.fn() }));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('keeps unknown amounts after real zero and priced rows in either numeric sort direction', () => {
    const sample = [{ id: 'missing', name: 'Missing price', budget: null }, { id: 'zero', name: 'Real zero', budget: 0 }, { id: 'priced', name: 'Priced unit', budget: 10 }];
    act(() => { renderer = create(<DataList rows={sample} columns={columns.slice(0, 2)} />); });
    const sort = () => renderer!.root.findByProps({ 'aria-label': 'ترتيب حسب الميزانية' });
    act(() => sort().props.onClick());
    const ascending = JSON.stringify(renderer!.toJSON());
    expect(ascending.indexOf('Real zero')).toBeLessThan(ascending.indexOf('Priced unit'));
    expect(ascending.indexOf('Priced unit')).toBeLessThan(ascending.indexOf('Missing price'));
    act(() => sort().props.onClick());
    const descending = JSON.stringify(renderer!.toJSON());
    expect(descending.indexOf('Priced unit')).toBeLessThan(descending.indexOf('Real zero'));
    expect(descending.indexOf('Real zero')).toBeLessThan(descending.indexOf('Missing price'));
  });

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
    const html = renderToStaticMarkup(<DataList rows={rows} columns={columns} onOpen={opens} />);
    expect(html).not.toContain('<table');
    expect(html).toContain('<article');
    expect(html).toContain('standard-data-list__card-title');
    expect(html).toContain('standard-data-list__card-number');
    expect(html).toContain('standard-data-list__card-fact');
    expect(html).toContain('standard-status-chip');
    expect(html).toContain('<button');
  });

  it('draws a compact phone card: name and key value on one line, the status, its lateness and every fact on the next (P13.S9.4)', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    act(() => { renderer = create(<DataList rows={rows} columns={columns} onOpen={opens} lateReason={(row) => row.id === 'late' ? 'تأخر الرد على الموعد' : undefined} />); });
    const card = renderer!.root.findAll((node) => node.type === 'article' && node.props['data-standard-row'] === 'late')[0]!;
    const open = card.findByProps({ className: 'standard-data-list__card-open' });
    const parts = (node: typeof open) => node.children.filter((child): child is typeof open => typeof child !== 'string').map((child) => String(child.props.className));
    // The open button holds two lines, in this order.
    expect(parts(open)).toEqual(['standard-data-list__card-head', 'standard-data-list__card-line']);
    const [head] = open.findAll((node) => node.props.className === 'standard-data-list__card-head');
    expect(parts(head)).toEqual(['standard-data-list__card-title', 'standard-data-list__card-number']);
    const [line] = open.findAll((node) => node.props.className === 'standard-data-list__card-line');
    expect(parts(line)).toEqual(['standard-data-list__card-chip', 'standard-data-list__late-reason', 'standard-data-list__card-facts']);
    // Nothing is dropped: every phone fact is there, each with its label.
    const facts = line.findAll((node) => node.props.className === 'standard-data-list__card-fact');
    const label = (fact: typeof open) => (fact.children[0] as typeof open).children.join('');
    expect(facts.map(label)).toEqual(['الزيارات', 'الموعد']);
    expect(facts.every((fact) => (fact.children[1] as typeof open).type === 'strong')).toBe(true);
    expect(card.findAll((node) => node.props.className === 'standard-data-list__late-reason')[0]!.children.join('')).toBe('تأخر الرد على الموعد');
  });

  it('leaves out an empty second line, and keeps one fact per line when the page asks for it', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    const bare = renderToStaticMarkup(<DataList rows={rows} columns={[columns[0]!, columns[1]!]} onOpen={opens} />);
    expect(bare).toContain('standard-data-list__card-head');
    expect(bare).not.toContain('standard-data-list__card-line');
    const single = renderToStaticMarkup(<DataList rows={rows} columns={columns} onOpen={opens} phoneFactColumns={1} />);
    expect(single).toContain('standard-data-list__card-facts standard-data-list__card-facts--single');
  });

  it('limits long lists to 50, shows their total and offers more', () => {
    const many = Array.from({ length: 55 }, (_, index) => ({ ...rows[0]!, id: String(index), name: `عميل ${index}` }));
    const html = renderToStaticMarkup(<DataList rows={many} columns={columns} />);
    expect(html.match(/<tr(?: [^>]*)?>/g)).toHaveLength(51);
    expect(html).toContain('عرض المزيد');
    expect(html).toContain('55');
  });

  it('shows ticks and the selection bar only when there are actions for a selection (BW-7)', () => {
    const plain = renderToStaticMarkup(<DataList rows={rows} columns={columns} />);
    expect(plain).not.toContain('type="checkbox"');
    const selectable = renderToStaticMarkup(<DataList rows={rows} columns={columns} selectionActions={[{ key: 'assign', label: 'إسناد', onClick: () => undefined }]} />);
    expect(selectable.match(/type="checkbox"/g)).toHaveLength(2);
  });

  it.each([['the table', false], ['the phone card', true]])('greys the tick of a row that cannot be chosen, in %s, and still lets a ticked one go', (_, narrow) => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: narrow, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    const onSelectionChange = vi.fn(), action = { key: 'choose', label: 'اختيار', onClick: () => undefined };
    const list = (selectedKeys: string[]) => <DataList rows={rows} columns={columns} selectedKeys={selectedKeys} onSelectionChange={onSelectionChange} selectionActions={[action]} selectDisabledReason={(row) => (row.id === 'late' ? 'مباعة' : undefined)} />;
    const box = () => renderer!.root.findAll((node) => node.props.type === 'checkbox').find((node) => node.props['aria-describedby'])!;
    act(() => { renderer = create(list([])); });
    expect(renderer!.root.findAll((node) => node.props.type === 'checkbox')).toHaveLength(2);
    expect(box().props.disabled).toBe(true);
    expect(renderer!.root.findByProps({ id: box().props['aria-describedby'] }).children).toEqual(['مباعة']);
    // Not by any path: the change itself is refused, whatever asked for it.
    act(() => box().props.onChange({ target: { checked: true } }));
    expect(onSelectionChange).not.toHaveBeenCalled();
    act(() => renderer!.update(list(['late'])));
    expect(box().props.disabled).toBe(false);
    act(() => box().props.onChange({ target: { checked: false } }));
    expect(onSelectionChange).toHaveBeenLastCalledWith([]);
    act(() => renderer!.update(list([])));
    expect(box().props.disabled).toBe(true);
  });

  it('draws the same list when no row has a reason', () => {
    const action = { key: 'choose', label: 'اختيار', onClick: () => undefined };
    const html = (reason?: () => undefined) => renderToStaticMarkup(<DataList rows={rows} columns={columns} selectionActions={[action]} selectDisabledReason={reason} />);
    expect(html(() => undefined)).toBe(html());
    expect(html()).not.toContain('disabled');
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
    act(() => { renderer = create(<DataList rows={nested} columns={nestedColumns} onOpen={opens} />); });
    expect(renderer!.root.findByProps({ 'aria-label': 'فتح نورة' })).toBeTruthy();
    act(() => renderer!.root.findByProps({ 'aria-label': 'ترتيب حسب الميزانية' }).props.onClick());
    const names = renderer!.root.findAll((node) => node.props.className === 'standard-data-list__row-open').map((node) => node.props['aria-label']);
    expect(names).toEqual(['فتح فهد', 'فتح نورة']);
  });

  it('sorts date columns, marks sortable headers and leaves late rows first (BW-9, UI-B3-14)', () => {
    const html = renderToStaticMarkup(<DataList rows={rows} columns={columns} onOpen={opens} />);
    expect(html.match(/aria-sort="none"/g)).toHaveLength(3);
    expect(html).toContain('standard-data-list__sort-idle');
    const dated = [
      { ...rows[0]!, id: 'one', name: 'متأخر', date: '2026-11-20' },
      { ...rows[0]!, id: 'two', name: 'الأول', date: '2026-11-18' },
      { ...rows[0]!, id: 'three', name: 'الأخير', date: '2026-11-25' },
    ];
    act(() => { renderer = create(<DataList rows={dated} columns={columns} onOpen={opens} lateReason={(row) => row.id === 'one' ? 'متأخر' : undefined} />); });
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
    const computer = renderToStaticMarkup(<DataList rows={rows} columns={columns} onOpen={opens} rowActions={rowActions} rowActionsLabel="إجراءات" />);
    expect(computer).toContain('<th scope="col" class="standard-data-list__actions-cell">إجراءات</th>');
    expect(computer.match(/class="standard-data-list__row-actions" role="group" aria-label="إجراءات /g)).toHaveLength(2);
    expect(computer).toContain('href="tel:0500001234"');
    // Never inside the open button.
    expect(computer).not.toMatch(/standard-data-list__row-open"[^>]*>(?:(?!<\/button>).)*standard-data-list__action/);

    vi.stubGlobal('window', { matchMedia: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    act(() => { renderer = create(<DataList rows={rows} columns={columns} onOpen={opens} rowActions={rowActions} />); });
    const card = renderer!.root.findAll((node) => node.type === 'article')[0]!;
    const open = card.findByProps({ className: 'standard-data-list__card-open' });
    expect(open.findAll((node) => node.props.className?.startsWith?.('standard-data-list__action'))).toHaveLength(0);
    const actions = card.findByProps({ className: 'standard-data-list__card-actions' });
    expect(actions.findByType('a').props['aria-label']).toBe('اتصال سارة');
    act(() => actions.findByType('button').props.onClick());
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('describes the open button by its late reason and stage instead of a bare name (UI-6)', () => {
    act(() => { renderer = create(<DataList rows={rows} columns={columns} onOpen={opens} lateReason={(row) => row.id === 'late' ? 'تأخر الرد على الموعد' : undefined} />); });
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
    expect(html).toContain('<tr data-standard-row="late" class="standard-data-list__row--late">');
    expect(html).toContain('<tr data-standard-row="ordinary" class="standard-data-list__row--quiet">');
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

  it('draws a row with nothing to open as plain content, with no open button, and keeps its row actions (item 7)', () => {
    const remind = vi.fn();
    const rowActions = () => [{ key: 'remind', label: 'تذكير', onClick: remind }];
    for (const narrow of [false, true]) {
      vi.stubGlobal('window', { matchMedia: () => ({ matches: narrow, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
      act(() => { renderer = create(<DataList rows={rows} columns={columns} rowActions={rowActions} />); });
      expect(renderer!.root.findAll((node) => typeof node.props['aria-label'] === 'string' && node.props['aria-label'].startsWith('فتح'))).toHaveLength(0);
      const plain = renderer!.root.findAll((node) => node.type === 'div' && String(node.props.className).includes('standard-data-list__static'));
      expect(plain).toHaveLength(2);
      const label = (node: { children: unknown[] }): string => node.children.map((child) => (typeof child === 'string' ? child : label(child as { children: unknown[] }))).join('');
      expect(label(plain[0] as unknown as { children: unknown[] }) + label(plain[1] as unknown as { children: unknown[] })).toContain('سارة');
      const reminders = renderer!.root.findAll((node) => node.type === 'button' && label(node as unknown as { children: unknown[] }) === 'تذكير');
      expect(reminders).toHaveLength(2);
      act(() => reminders[0]!.props.onClick());
      act(() => renderer!.unmount());
      renderer = null;
    }
    expect(remind).toHaveBeenCalledTimes(2);
  });

  it('loads more by itself near the end, unless autoMore is off: then only «عرض المزيد» loads more (other content follows)', () => {
    const many = Array.from({ length: 120 }, (_, index) => ({ ...rows[0]!, id: String(index), name: `عميل ${index}` }));
    const observed: unknown[] = [];
    vi.stubGlobal('IntersectionObserver', class { constructor(_: unknown, options: unknown) { observed.push(options); } observe() {} disconnect() {} });
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    const nodeMock = () => ({ closest: () => null });
    act(() => { renderer = create(<DataList rows={many} columns={columns} />, { createNodeMock: nodeMock }); });
    expect(observed).toHaveLength(1);
    act(() => renderer!.unmount());
    observed.length = 0;
    act(() => { renderer = create(<DataList rows={many} columns={columns} autoMore={false} />, { createNodeMock: nodeMock }); });
    expect(observed).toHaveLength(0);
    expect(renderer!.root.findAll((node) => node.type === 'button' && node.props['data-tone'] === 'secondary')).toHaveLength(1);
  });

  it('still opens through onOpen, and through getHref only for rows that have a link', () => {
    const onOpen = vi.fn();
    act(() => { renderer = create(<DataList rows={rows} columns={columns} onOpen={onOpen} />); });
    act(() => renderer!.root.findByProps({ 'aria-label': 'فتح سارة' }).props.onClick());
    expect(onOpen).toHaveBeenCalledWith(rows[0]);
    act(() => renderer!.unmount());
    act(() => { renderer = create(<DataList rows={rows} columns={columns} getHref={(row) => (row.id === 'late' ? '/clients/late' : '')} />); });
    expect(renderer!.root.findByProps({ 'aria-label': 'فتح خالد' }).props.href).toBe('/clients/late');
    expect(renderer!.root.findAllByProps({ 'aria-label': 'فتح سارة' })).toHaveLength(0);
  });

  it('openCue (P13.S5.8, opt-in): a hidden chevron on rows that open, on the computer row and the phone card, never by default', () => {
    const plain = renderToStaticMarkup(<DataList rows={rows} columns={columns} onOpen={opens} />);
    expect(plain).not.toContain('standard-data-list__cue');
    const html = renderToStaticMarkup(<DataList rows={rows} columns={columns} onOpen={opens} openCue />);
    expect(html).toContain('standard-data-list--cue');
    expect(html.match(/<svg[^>]*standard-data-list__cue/g)).toHaveLength(2);
    expect(html).toMatch(/class="standard-data-list__cue-cell" aria-hidden="true"/);
    // A row with nothing to open gets no chevron.
    const linked = renderToStaticMarkup(<DataList rows={rows} columns={columns} getHref={(row) => (row.id === 'late' ? '/late' : '')} openCue />);
    expect(linked.match(/<svg[^>]*standard-data-list__cue/g)).toHaveLength(1);
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    const phone = renderToStaticMarkup(<DataList rows={rows} columns={columns} onOpen={opens} openCue />);
    expect(phone).toContain('standard-data-list--phone standard-data-list--cue');
    expect(phone.match(/<svg[^>]*standard-data-list__cue/g)).toHaveLength(2);
  });

  it('openCue: a click on the chevron cell opens the row through its own open control', () => {
    const onOpen = vi.fn();
    const click = vi.fn();
    act(() => { renderer = create(<DataList rows={rows} columns={columns} onOpen={onOpen} openCue />); });
    const cell = renderer!.root.findAll((node) => node.type === 'td' && node.props.className === 'standard-data-list__cue-cell' && typeof node.props.onClick === 'function')[0]!;
    const fakeRow = { querySelector: () => ({ click }) };
    act(() => cell.props.onClick({ currentTarget: { closest: () => fakeRow } }));
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('lateReasonLine={false} hides only the visible reason line: the red edge, late first and the description stay (P13.S5.2)', () => {
    const late = (row: DataRow) => (row.id === 'late' ? 'تأخر الرد على الموعد' : undefined);
    const html = renderToStaticMarkup(<DataList rows={rows} columns={columns} onOpen={opens} lateReason={late} lateReasonLine={false} />);
    expect(html).toContain('standard-data-list__row--late');
    expect(html.indexOf('خالد')).toBeLessThan(html.indexOf('سارة'));
    expect(html).toContain('class="standard-data-list__late-reason standard-visually-hidden"');
    expect(html).toContain('تأخر الرد على الموعد');
    act(() => { renderer = create(<DataList rows={rows} columns={columns} onOpen={opens} lateReason={late} lateReasonLine={false} />); });
    const ids = String(renderer!.root.findByProps({ 'aria-label': 'فتح خالد' }).props['aria-describedby']).split(' ');
    const described = renderer!.root.findAll((node) => typeof node.props.id === 'string' && ids.includes(node.props.id)).map((node) => node.props.children);
    expect(described).toContain('تأخر الرد على الموعد');
    // Default: the line is drawn as before.
    expect(renderToStaticMarkup(<DataList rows={rows} columns={columns} lateReason={late} />)).toContain('class="standard-data-list__late-reason"');
  });

  it('totalShownElsewhere hides «المجموع» until a search or filter narrows the rows (P13.S5.6)', () => {
    expect(renderToStaticMarkup(<DataList rows={rows} columns={columns} />)).toContain('المجموع');
    const elsewhere = renderToStaticMarkup(<DataList rows={rows} columns={columns} totalShownElsewhere />);
    expect(elsewhere).not.toContain('المجموع');
    expect(elsewhere).not.toContain('standard-data-list__total');
    expect(renderToStaticMarkup(<DataList rows={rows} columns={columns} totalShownElsewhere filtered />)).toContain('المجموع');
    // «يُعرض n» still shows on a long list, where it says how many are loaded.
    const many = Array.from({ length: 60 }, (_, index) => ({ id: String(index), name: `عميل ${index}` }));
    const long = renderToStaticMarkup(<DataList rows={many} columns={columns} totalShownElsewhere />);
    expect(long).not.toContain('المجموع');
    expect(long).toContain('يُعرض');
  });
});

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
});

import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PickerTrigger } from './PickerPanel';
import { SearchPicker, type SearchOption } from './SearchPicker';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

let renderer: ReactTestRenderer | null = null;
const options: SearchOption[] = Array.from({ length: 55 }, (_, index) => ({ value: `${index}`, label: `مشروع ${index}` }));

beforeEach(() => {
  vi.stubGlobal('window', {
    ...globalThis,
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('SearchPicker', () => {
  it('never displays an unresolved raw value and accepts valueLabel', () => {
    const id = '9b1c2d3e-0000-4000-8000-00000000abcd';
    const fallback = renderToStaticMarkup(<SearchPicker label="العميل" options={[]} value={id} onChange={() => undefined} recentKey="missing" />);
    expect(fallback).toContain('الاختيار غير متاح');
    expect(fallback).not.toContain(id);
    const named = renderToStaticMarkup(<SearchPicker label="العميل" options={[]} value={id} valueLabel="سارة القحطاني" onChange={() => undefined} recentKey="named" />);
    expect(named).toContain('سارة القحطاني');
    expect(named).not.toContain(id);
  });

  it('caps visible rows at 50 with a count and puts combobox semantics on the input', async () => {
    await act(async () => { renderer = create(<SearchPicker label="المشروع" options={options} value="" onChange={() => undefined} recentKey="limit" />); });
    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
    expect(renderer!.root.findAllByProps({ role: 'option' })).toHaveLength(50);
    expect(JSON.stringify(renderer!.toJSON())).toContain('يُعرض 50');
    const input = renderer!.root.findByProps({ role: 'combobox' });
    expect(input.type).toBe('input');
    expect(input.props['aria-expanded']).toBe('true');
    expect(renderer!.root.findAllByProps({ role: 'group' }).length).toBeGreaterThan(0);
    expect(renderer!.root.findAllByType('button').every((button) => button.props.role !== 'combobox')).toBe(true);
  });

  it('deduplicates stored recent choices and their ordinary rows', async () => {
    const storage = new Map([['standard-search:recent', JSON.stringify(['1', '1', '2'])]]);
    Object.assign(window, { localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) } });
    await act(async () => { renderer = create(<SearchPicker label="المشروع" options={options.slice(0, 3)} value="" onChange={() => undefined} recentKey="recent" />); });
    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
    const markup = JSON.stringify(renderer!.toJSON());
    expect(markup.match(/مشروع 1/g) ?? []).toHaveLength(1);
    expect(markup.match(/مشروع 2/g) ?? []).toHaveLength(1);
    expect(renderer!.root.findAllByProps({ role: 'option' })).toHaveLength(3);
  });

  it('chooses the created option returned by onCreate', async () => {
    const created = { value: 'new-id', label: 'مشروع جديد' };
    const onChange = vi.fn();
    await act(async () => { renderer = create(<SearchPicker label="المشروع" options={[]} value="" onChange={onChange} recentKey="create" onCreate={async () => created} />); });
    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
    const input = () => renderer!.root.findByProps({ role: 'combobox' });
    await act(async () => { input().props.onChange({ target: { value: 'مشروع جديد' } }); });
    await act(async () => { input().props.onKeyDown({ key: 'Enter', preventDefault() {} }); await Promise.resolve(); });
    expect(onChange).toHaveBeenCalledWith('new-id', created);
  });

  it('supports server search and reports its failures in the panel', async () => {
    vi.useFakeTimers();
    Object.assign(window, { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
    const onSearch = vi.fn(async () => { throw new Error('private details'); });
    await act(async () => { renderer = create(<SearchPicker label="المشروع" options={[]} value="" onChange={() => undefined} recentKey="server" onSearch={onSearch} />); });
    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
    await act(async () => { vi.advanceTimersByTime(200); await Promise.resolve(); });
    expect(onSearch).toHaveBeenCalledWith('');
    expect(renderer!.root.findByProps({ className: 'standard-failure-banner' }).props.role).toBe('alert');
    expect(JSON.stringify(renderer!.toJSON())).not.toContain('private details');
  });

  it('keeps creation failures and the typed text inside the panel', async () => {
    await act(async () => {
      renderer = create(<SearchPicker label="المشروع" options={[]} value="" onChange={() => undefined} recentKey="failure" onCreate={async () => { throw new Error('private details'); }} />);
    });
    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
    const input = () => renderer!.root.findByProps({ role: 'combobox' });
    await act(async () => { input().props.onChange({ target: { value: 'مشروع جديد' } }); });
    await act(async () => { input().props.onKeyDown({ key: 'Enter', preventDefault() {} }); await Promise.resolve(); });
    expect(renderer!.root.findByProps({ className: 'standard-failure-banner' }).props.role).toBe('alert');
    expect(input().props.value).toBe('مشروع جديد');
    expect(JSON.stringify(renderer!.toJSON())).not.toContain('private details');
  });
});

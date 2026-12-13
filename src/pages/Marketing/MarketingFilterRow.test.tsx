import { act, useState } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '@/stores/appStore';
import { ListControls } from '@/components/ui/standard/ListControls';
import { MarketingFilterRow, type MarketingFilter } from './MarketingFilterRow';

vi.mock('@/components/ui/standard/SearchPicker', () => ({ SearchPicker: ({ label, value }: { label: string; value: string }) => <button type="button" data-box={label}>{value}</button> }));
vi.mock('@/components/ui/standard/Overlay', () => ({ Overlay: ({ open, children }: { open: boolean; children: React.ReactNode }) => (open ? <div data-sheet="">{children}</div> : null) }));
vi.mock('@/components/ui/standard/SelectField', () => ({ SelectField: ({ label }: { label: string }) => <span data-select={label} /> }));

let view: ReactTestRenderer | null = null;
const draw = async (element: JSX.Element) => { await act(async () => { view = create(element); }); return view!.root; };
const text = (node: ReactTestInstance): string => node.children.map((child) => (typeof child === 'string' ? child : text(child))).join('');
const button = (root: ReactTestInstance, name: string) => root.findAllByType('button').find((node) => text(node) === name);
const options = [{ value: 'all', label: 'All' }, { value: 'on', label: 'On' }];
const filter = (key: string, value = 'all', onChange: (value: string) => void = () => undefined): MarketingFilter => ({ key, label: key, value, options, onChange });
beforeEach(() => { useAppStore.setState({ language: 'en' }); });
afterEach(async () => { await act(async () => view?.unmount()); view = null; useAppStore.setState({ language: 'ar' }); });

describe('the marketing filter row', () => {
  it('clears everything in one step, also on a page that keeps its filters in one object', async () => {
    let held = {};
    function Page() {
      const [f, setF] = useState({ q: 'villa', a: 'on', b: 'on', c: 'on' });
      held = f;
      const set = (key: 'a' | 'b' | 'c') => filter(key, f[key], (value) => setF({ ...f, [key]: value }));
      return <MarketingFilterRow label="Filter" search={{ value: f.q, onChange: (q) => setF({ ...f, q }), label: 'Search', placeholder: '' }} filters={[set('a'), set('b')]} more={[set('c')]} resultCount={3}
        onClear={() => setF({ q: '', a: 'all', b: 'all', c: 'all' })} />;
    }
    const root = await draw(<Page />);
    await act(async () => { button(root, 'Clear all')!.props.onClick(); });
    expect(held).toEqual({ q: '', a: 'all', b: 'all', c: 'all' });
    expect(button(root, 'Clear all')).toBeUndefined();
  });

  it('offers a fourth filter and «more» without a search too', async () => {
    const root = await draw(<MarketingFilterRow label="Filter" filters={['a', 'b', 'c', 'd'].map((key) => filter(key))} more={[filter('e')]} onClear={() => undefined} />);
    expect(root.findAll((node) => Boolean(node.props['data-box']) && typeof node.type === 'string')).toHaveLength(3);
    await act(async () => { button(root, 'More filters')!.props.onClick(); });
    expect(root.findAll((node) => Boolean(node.props['data-select']) && typeof node.type === 'string').map((node) => node.props['data-select'])).toEqual(['d', 'e']);
  });

  it('is tabbed in the order it is seen: the search, the boxes, the rest, then clear', async () => {
    const root = await draw(<MarketingFilterRow label="Filter" search={{ value: '', onChange: () => undefined, label: 'Search', placeholder: '' }} filters={[filter('a', 'on'), filter('b', 'on')]} more={[filter('c')]} resultCount={2} onClear={() => undefined} />);
    const stops = root.findAll((node) => node.type === 'input' || node.type === 'button').map((node) => (node.type === 'input' ? 'search' : node.props['data-box'] ?? text(node)));
    expect(stops).toEqual(['search', 'a', 'b', 'More filters', 'Clear all']);
  });

  it('leaves the count out where the list has none', async () => {
    const root = await draw(<MarketingFilterRow label="Filter" filters={[filter('a')]} onClear={() => undefined} />);
    expect(text(root)).not.toContain('Results');
  });
});

describe('a page’s own boxes inside ListControls', () => {
  it('come right after the search, before «More»', async () => {
    const root = await draw(<ListControls search="" onSearchChange={() => undefined} quickFilters={[]} activeFilters={[]} onActiveFiltersChange={() => undefined} resultCount={1} onClearFilters={() => undefined}
      afterSearch={<button type="button">My box</button>} moreFilters={<span />} />);
    const stops = root.findAll((node) => node.type === 'input' || node.type === 'button').map((node) => (node.type === 'input' ? 'search' : text(node)));
    expect(stops.slice(0, 3)).toEqual(['search', 'My box', 'More filters']);
  });
});

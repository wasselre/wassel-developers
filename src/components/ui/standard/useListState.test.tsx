import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useListState } from './useListState';

let renderer: ReactTestRenderer | null = null;
let state: ReturnType<typeof useListState> | null = null;

function List() {
  state = useListState('clients', { view: 'all' });
  return null;
}

function AdvisorList() {
  state = useListState('clients', { view: 'all', extras: ['advisor'] });
  return null;
}

function stubLocation(search: string) {
  const location = { pathname: '/clients', search, hash: '#top', href: `https://app.invalid/clients${search}#top` };
  const history = {
    state: { idx: 2 },
    replaceState: vi.fn((_state: unknown, _title: string, next: string) => {
      const url = new URL(next, 'https://app.invalid');
      location.search = url.search;
      location.href = url.href;
    }),
  };
  vi.stubGlobal('window', { location, history, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  return { location, history };
}

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

describe('useListState', () => {
  it('restores view, search and filters from the query string', () => {
    stubLocation('?other=1&clients-view=late&clients-q=%D8%B3%D8%A7%D8%B1%D8%A9&clients-f=visit,booked');
    act(() => { renderer = create(<List />); });
    expect(state).toMatchObject({ view: 'late', search: 'سارة', filters: ['visit', 'booked'], filtered: true });
  });

  it('writes changes with replaceState, keeping other parameters, the hash and router state', () => {
    const { location, history } = stubLocation('?other=1');
    act(() => { renderer = create(<List />); });
    act(() => state!.setView('mine'));
    act(() => state!.setFilters(['late']));
    act(() => state!.setSearch('خالد'));
    const params = new URLSearchParams(location.search);
    expect(params.get('other')).toBe('1');
    expect(params.get('clients-view')).toBe('mine');
    expect(params.get('clients-f')).toBe('late');
    expect(params.get('clients-q')).toBe('خالد');
    expect(history.replaceState).toHaveBeenLastCalledWith({ idx: 2 }, '', expect.stringContaining('#top'));
    act(() => state!.clear());
    expect(new URLSearchParams(location.search).get('clients-q')).toBeNull();
    expect(state!.filtered).toBe(false);
    expect(state!.view).toBe('mine');
  });

  it('keeps named extra filters in the URL, in the reset key, the filtered flag and clear (BW-13)', () => {
    const { location } = stubLocation('?clients-x-advisor=noura');
    act(() => { renderer = create(<AdvisorList />); });
    expect(state!.extras).toEqual({ advisor: 'noura' });
    expect(state!.filtered).toBe(true);
    const before = state!.resetKey;
    act(() => state!.setExtra('advisor', 'abdullah'));
    expect(new URLSearchParams(location.search).get('clients-x-advisor')).toBe('abdullah');
    expect(state!.resetKey).not.toBe(before);
    act(() => state!.clear());
    expect(state!.extras).toEqual({ advisor: '' });
    expect(new URLSearchParams(location.search).get('clients-x-advisor')).toBeNull();
    expect(state!.filtered).toBe(false);
  });

  it('keeps the loaded count and the sort, and gives the query a return address needs (BW-6, BW-7)', () => {
    const { location } = stubLocation('?other=1&clients-n=120&clients-sort=budget.descending');
    function Paged() {
      state = useListState('clients', { view: 'all', pageSize: 50 });
      return null;
    }
    act(() => { renderer = create(<Paged />); });
    expect(state).toMatchObject({ limit: 120, sort: { key: 'budget', direction: 'descending' } });
    act(() => state!.setView('late'));
    expect(Object.fromEntries(new URLSearchParams(state!.query))).toEqual({ other: '1', 'clients-view': 'late', 'clients-n': '120', 'clients-sort': 'budget.descending' });
    act(() => state!.setLimit(50));
    act(() => state!.setSort(undefined));
    const params = new URLSearchParams(location.search);
    expect(params.get('clients-n')).toBeNull();
    expect(params.get('clients-sort')).toBeNull();
    expect(state!.query).toBe('?other=1&clients-view=late');
  });
});

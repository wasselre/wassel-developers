import { useCallback, useEffect, useState } from 'react';

export interface ListSort {
  key: string;
  direction: 'ascending' | 'descending';
}

export interface ListState {
  view: string;
  search: string;
  filters: string[];
  /** Filters from other controls (a person, a project), by name; '' when not set. */
  extras: Record<string, string>;
  /** How many rows are loaded (DataList's limit); the page size when nothing more was loaded (BW-6). */
  limit: number;
  /** The table's sort, or none (BW-6). */
  sort?: ListSort;
}

export interface ListStateDefaults {
  view?: string;
  search?: string;
  filters?: string[];
  /** The names of the extra filters kept in the URL as `<urlKey>-x-<name>` (BW-13). */
  extras?: string[];
  /** DataList's page size: the loaded count is kept in the URL only once it is more than this. */
  pageSize?: number;
}

const extraParam = (urlKey: string, name: string) => `${urlKey}-x-${name}`;

function readSort(raw: string | null): ListSort | undefined {
  if (!raw) return undefined;
  const at = raw.lastIndexOf('.');
  const key = at > 0 ? raw.slice(0, at) : '';
  const direction = raw.slice(at + 1);
  return key && (direction === 'ascending' || direction === 'descending') ? { key, direction } : undefined;
}

function read(urlKey: string, defaults: ListState): ListState {
  if (typeof window === 'undefined') return defaults;
  const params = new URLSearchParams(window.location.search);
  const filters = params.get(`${urlKey}-f`);
  const limit = Number(params.get(`${urlKey}-n`));
  return {
    view: params.get(`${urlKey}-view`) ?? defaults.view,
    search: params.get(`${urlKey}-q`) ?? defaults.search,
    filters: filters ? filters.split(',').filter(Boolean) : defaults.filters,
    extras: Object.fromEntries(Object.keys(defaults.extras).map((name) => [name, params.get(extraParam(urlKey, name)) ?? ''])),
    limit: Number.isInteger(limit) && limit > defaults.limit ? limit : defaults.limit,
    sort: readSort(params.get(`${urlKey}-sort`)),
  };
}

/** The query string (with its "?", or '') that this state writes, keeping every other parameter. */
function queryFor(urlKey: string, state: ListState, defaults: ListState): string {
  if (typeof window === 'undefined') return '';
  const params = new URLSearchParams(window.location.search);
  const set = (name: string, value: string, fallback: string) => {
    if (value && value !== fallback) params.set(name, value);
    else params.delete(name);
  };
  set(`${urlKey}-view`, state.view, defaults.view);
  set(`${urlKey}-q`, state.search, defaults.search);
  set(`${urlKey}-f`, state.filters.join(','), defaults.filters.join(','));
  for (const name of Object.keys(defaults.extras)) set(extraParam(urlKey, name), state.extras[name] ?? '', '');
  set(`${urlKey}-n`, state.limit > defaults.limit ? String(state.limit) : '', '');
  set(`${urlKey}-sort`, state.sort ? `${state.sort.key}.${state.sort.direction}` : '', '');
  const query = params.toString();
  return query ? `?${query}` : '';
}

function write(urlKey: string, state: ListState, defaults: ListState) {
  if (typeof window === 'undefined') return;
  const next = `${window.location.pathname}${queryFor(urlKey, state, defaults)}${window.location.hash}`;
  if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.replaceState(window.history.state, '', next);
  }
}

/**
 * F5 / BW-4: the list's saved view, search, quick filters, named extra filters, loaded count and sort live in the
 * query string (replaceState, so typing adds no history), and back to the list brings them back. `urlKey` keeps two
 * lists on one page apart.
 */
export function useListState(urlKey: string, defaults: ListStateDefaults = {}) {
  const base: ListState = {
    view: defaults.view ?? '',
    search: defaults.search ?? '',
    filters: defaults.filters ?? [],
    extras: Object.fromEntries((defaults.extras ?? []).map((name) => [name, ''])),
    limit: defaults.pageSize ?? 0,
  };
  const baseKey = JSON.stringify(base);
  const [state, setState] = useState<ListState>(() => read(urlKey, base));

  useEffect(() => {
    const restore = () => setState(read(urlKey, JSON.parse(baseKey) as ListState));
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [baseKey, urlKey]);

  useEffect(() => {
    write(urlKey, state, JSON.parse(baseKey) as ListState);
  }, [baseKey, state, urlKey]);

  const setView = useCallback((view: string) => setState((current) => ({ ...current, view })), []);
  const setSearch = useCallback((search: string) => setState((current) => ({ ...current, search })), []);
  const setFilters = useCallback((filters: string[]) => setState((current) => ({ ...current, filters })), []);
  const setExtra = useCallback((name: string, value: string) => setState((current) => ({
    ...current,
    extras: { ...current.extras, [name]: value },
  })), []);
  const setLimit = useCallback((limit: number) => setState((current) => (current.limit === limit ? current : { ...current, limit })), []);
  const setSort = useCallback((sort: ListSort | undefined) => setState((current) => ({ ...current, sort })), []);
  const clear = useCallback(() => setState((current) => ({
    ...current,
    search: '',
    filters: [],
    extras: Object.fromEntries(Object.keys(current.extras).map((name) => [name, ''])),
  })), []);
  const extras = Object.entries(state.extras).sort(([left], [right]) => left.localeCompare(right));

  return {
    ...state,
    setView,
    setSearch,
    setFilters,
    setExtra,
    setLimit,
    setSort,
    clear,
    /**
     * The query string this state writes (with its "?"), for a return address that keeps the list as it is (BW-7).
     * It is computed from the state, so it is already current while the URL write is still pending.
     */
    query: queryFor(urlKey, state, base),
    /** Changes with the view, search, filters and extras: pass it to DataList's resetKey. */
    resetKey: `${state.view}|${state.search}|${state.filters.join(',')}|${extras.map(([name, value]) => `${name}=${value}`).join('&')}`,
    filtered: state.search.trim().length > 0 || state.filters.length > 0 || extras.some(([, value]) => value !== ''),
  };
}

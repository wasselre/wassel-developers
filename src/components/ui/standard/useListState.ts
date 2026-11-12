import { useCallback, useEffect, useState } from 'react';

export interface ListState {
  view: string;
  search: string;
  filters: string[];
}

function read(urlKey: string, defaults: ListState): ListState {
  if (typeof window === 'undefined') return defaults;
  const params = new URLSearchParams(window.location.search);
  const filters = params.get(`${urlKey}-f`);
  return {
    view: params.get(`${urlKey}-view`) ?? defaults.view,
    search: params.get(`${urlKey}-q`) ?? defaults.search,
    filters: filters ? filters.split(',').filter(Boolean) : defaults.filters,
  };
}

function write(urlKey: string, state: ListState, defaults: ListState) {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  const set = (name: string, value: string, fallback: string) => {
    if (value && value !== fallback) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  };
  set(`${urlKey}-view`, state.view, defaults.view);
  set(`${urlKey}-q`, state.search, defaults.search);
  set(`${urlKey}-f`, state.filters.join(','), defaults.filters.join(','));
  const next = `${url.pathname}${url.search}${url.hash}`;
  if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.replaceState(window.history.state, '', next);
  }
}

/**
 * F5 / BW-4: the list's saved view, search and quick filters live in the query string (replaceState, so typing adds no
 * history), and back to the list brings them back. `urlKey` keeps two lists on one page apart.
 */
export function useListState(urlKey: string, defaults: Partial<ListState> = {}) {
  const base: ListState = { view: defaults.view ?? '', search: defaults.search ?? '', filters: defaults.filters ?? [] };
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
  const clear = useCallback(() => setState((current) => ({ ...current, search: '', filters: [] })), []);

  return {
    ...state,
    setView,
    setSearch,
    setFilters,
    clear,
    /** Changes with the view, search and filters: pass it to DataList's resetKey. */
    resetKey: `${state.view}|${state.search}|${state.filters.join(',')}`,
    filtered: state.search.trim().length > 0 || state.filters.length > 0,
  };
}

import { useCallback, useEffect, useState } from 'react';

export interface ListState {
  view: string;
  search: string;
  filters: string[];
  /** Filters from other controls (a person, a project), by name; '' when not set. */
  extras: Record<string, string>;
}

export interface ListStateDefaults {
  view?: string;
  search?: string;
  filters?: string[];
  /** The names of the extra filters kept in the URL as `<urlKey>-x-<name>` (BW-13). */
  extras?: string[];
}

const extraParam = (urlKey: string, name: string) => `${urlKey}-x-${name}`;

function read(urlKey: string, defaults: ListState): ListState {
  if (typeof window === 'undefined') return defaults;
  const params = new URLSearchParams(window.location.search);
  const filters = params.get(`${urlKey}-f`);
  return {
    view: params.get(`${urlKey}-view`) ?? defaults.view,
    search: params.get(`${urlKey}-q`) ?? defaults.search,
    filters: filters ? filters.split(',').filter(Boolean) : defaults.filters,
    extras: Object.fromEntries(Object.keys(defaults.extras).map((name) => [name, params.get(extraParam(urlKey, name)) ?? ''])),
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
  for (const name of Object.keys(defaults.extras)) set(extraParam(urlKey, name), state.extras[name] ?? '', '');
  const next = `${url.pathname}${url.search}${url.hash}`;
  if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.replaceState(window.history.state, '', next);
  }
}

/**
 * F5 / BW-4: the list's saved view, search, quick filters and named extra filters live in the query string
 * (replaceState, so typing adds no history), and back to the list brings them back. `urlKey` keeps two lists on one
 * page apart.
 */
export function useListState(urlKey: string, defaults: ListStateDefaults = {}) {
  const base: ListState = {
    view: defaults.view ?? '',
    search: defaults.search ?? '',
    filters: defaults.filters ?? [],
    extras: Object.fromEntries((defaults.extras ?? []).map((name) => [name, ''])),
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
    clear,
    /** Changes with the view, search, filters and extras: pass it to DataList's resetKey. */
    resetKey: `${state.view}|${state.search}|${state.filters.join(',')}|${extras.map(([name, value]) => `${name}=${value}`).join('&')}`,
    filtered: state.search.trim().length > 0 || state.filters.length > 0 || extras.some(([, value]) => value !== ''),
  };
}

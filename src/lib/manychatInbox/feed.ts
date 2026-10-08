// An in-flight batch belongs to one filter/session. Disposed feeds cannot
// publish late replies after a search or filter change.
export function createContactFeed<T>(fetchPage: (offset: number) => Promise<T[]>, key: (row: T) => string, publish: (state: ContactFeedState<T>) => void) {
  let state: ContactFeedState<T> = { rows: [], loading: false, more: true, error: false };
  let disposed = false;
  const emit = () => { if (!disposed) publish({ ...state }); };
  const load = async (head: boolean) => {
    if (disposed || state.loading || (!head && !state.more)) return;
    state = { ...state, loading: true }; emit();
    try {
      const rows = await fetchPage(head ? 0 : state.rows.length);
      if (disposed) return;
      const incoming = new Set(rows.map(key));
      const retained = state.rows.filter(row => !incoming.has(key(row)));
      const merged = new Map(state.rows.map(row => [key(row), row]));
      for (const row of rows) merged.set(key(row), row);
      state = { rows: head ? [...rows, ...retained] : [...merged.values()], loading: false, more: head && retained.length ? state.more : rows.length === 60, error: false };
    } catch { if (!disposed) state = { ...state, loading: false, error: true }; }
    emit();
  };
  return {
    refresh: () => load(true), loadMore: () => load(false),
    remove: (id: string) => { state = { ...state, rows: state.rows.filter(row => key(row) !== id) }; emit(); },
    dispose: () => { disposed = true; },
  };
}
export interface ContactFeedState<T> { rows: T[]; loading: boolean; more: boolean; error: boolean }

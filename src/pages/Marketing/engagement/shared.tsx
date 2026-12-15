import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { engagementApi, type EngagementApi, type EngagementMe } from '@/lib/marketingEngagement/api';

/** The API the pages use; the preview and the tests give their own. */
const ApiContext = createContext<EngagementApi>(engagementApi);
export const EngagementApiProvider = ApiContext.Provider;
export const useEngagementApi = () => useContext(ApiContext);

export interface Read<T> {
  data: T | null;
  error: unknown;
  loading: boolean;
  reload: () => Promise<void>;
  set: (next: T) => void;
}

/** One read with its loading, failure and retry; a later answer always wins over an earlier one. */
export function useRead<T>(load: () => Promise<T>, key: string, enabled = true): Read<T> {
  const [state, setState] = useState<{ key: string; data: T | null; error: unknown; loading: boolean }>({ key, data: null, error: null, loading: enabled });
  const ticket = useRef(0);
  const latest = useRef(load);
  latest.current = load;
  const reload = useCallback(async () => {
    const mine = ++ticket.current;
    setState((s) => ({ ...s, key, loading: true, error: null }));
    try {
      const data = await latest.current();
      if (mine === ticket.current) setState({ key, data, error: null, loading: false });
    } catch (error) {
      console.error('[marketing] engagement', error);
      if (mine === ticket.current) setState((s) => ({ ...s, key, error, loading: false }));
    }
  }, [key]);
  useEffect(() => {
    if (enabled) void reload();
    return () => { ticket.current += 1; };
  }, [reload, enabled]);
  const set = useCallback((data: T) => setState((s) => ({ ...s, data })), []);
  // Data of an earlier key is never shown as this key's.
  const data = state.key === key ? state.data : null;
  return { data, error: state.key === key ? state.error : null, loading: enabled && (state.loading || state.key !== key), reload, set };
}

/** What this person may do in Engagement, the company's switches and its connected accounts. */
export function useEngagementMe(): Read<EngagementMe> {
  const api = useEngagementApi();
  return useRead(() => api.me(), 'me');
}

export const NO_ME: EngagementMe = {
  inbox_scope: 'none', company_client_id: '', sales_names: false,
  can: { inbox: false, reply: false, moderate: false, assign: false, close: false, to_sales: false, analysis: false, analysis_run: false, settings: false },
  settings: { analysis_enabled: false, analysis_on_arrival: false },
  topics: [],
  accounts: [],
};

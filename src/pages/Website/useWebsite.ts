/** The Website workspace's state: one read of app_site_admin('get'), shared by every tab. */
import { useCallback, useEffect, useState } from 'react';
import type { WebsiteApi, WebsiteState } from '@/lib/website/client';

export interface WebsiteHandle {
  state: WebsiteState | null;
  error: string;
  reload: () => Promise<void>;
  /** Replaces part of the state after a save, so every tab shows it at once. */
  patch: (update: (s: WebsiteState) => WebsiteState) => void;
}

export function useWebsite(api: WebsiteApi): WebsiteHandle {
  const [state, setState] = useState<WebsiteState | null>(null);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    setError('');
    try { setState(await api.get()); }
    catch (e) {
      console.error('[website] could not read the website settings', e);
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [api]);
  useEffect(() => { void reload(); }, [reload]);
  const patch = useCallback((update: (s: WebsiteState) => WebsiteState) => setState((s) => (s ? update(s) : s)), []);
  return { state, error, reload, patch };
}

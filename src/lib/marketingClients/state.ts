/**
 * Which Marketing client the person is working on. The chosen client is the address's `?client=`, which the
 * Marketing shell carries to every section link as it carries `?project=`; no `?client=` means «كل العملاء» (every
 * client the person sees). A section reads it with `useMarketingClient()` and narrows its reads with `withClient`.
 * The database still decides what the person may see: the choice only narrows it.
 */
import { useCallback, useEffect, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import { marketingClientsApi, type MarketingClient, type MarketingClientsMe } from './api';

interface ClientsState {
  me: MarketingClientsMe | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: unknown;
  load: (force?: boolean) => Promise<void>;
  reset: () => void;
}

let ticket = 0;

/** The person's clients, read once per sign-in and again after a change made here. */
export const useMarketingClientsStore = create<ClientsState>((set, get) => ({
  me: null,
  status: 'idle',
  error: null,
  load: async (force = false) => {
    if (!force && (get().status === 'loading' || get().status === 'ready')) return;
    const mine = ++ticket;
    set({ status: 'loading', error: null });
    try {
      const me = await marketingClientsApi.me();
      if (mine === ticket) set({ me, status: 'ready' });
    } catch (error) {
      console.error('[marketing] clients', error);
      if (mine === ticket) set({ status: 'error', error });
    }
  },
  reset: () => { ticket += 1; set({ me: null, status: 'idle', error: null }); },
}));

// Another person on this device never sees the last person's clients.
supabase?.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT' || event === 'SIGNED_IN' || event === 'USER_UPDATED') useMarketingClientsStore.getState().reset();
});

export function useMarketingClients() {
  const state = useMarketingClientsStore();
  useEffect(() => { void state.load(); }, [state.load]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

export interface MarketingClientChoice {
  /** The chosen client's id, or null for «كل العملاء». */
  clientId: string | null;
  client: MarketingClient | null;
  /** Clients the person sees, the company itself first. */
  clients: MarketingClient[];
  /** The picker shows: this person sees more than one client in use. */
  shown: boolean;
  setClient: (id: string | null) => void;
  ready: boolean;
}

export function useMarketingClient(): MarketingClientChoice {
  const { me, status } = useMarketingClients();
  const location = useLocation();
  const navigate = useNavigate();
  const asked = new URLSearchParams(location.search).get('client');
  const clients = useMemo(() => me?.clients ?? [], [me]);
  // A client the person does not see (an old link, another person's address) is not chosen: every client shows.
  const client = asked ? clients.find((c) => c.id === asked) ?? null : null;
  const setClient = useCallback((id: string | null) => {
    const params = new URLSearchParams(location.search);
    if (id) params.set('client', id); else params.delete('client');
    const search = params.toString();
    navigate({ pathname: location.pathname, search: search ? `?${search}` : '', hash: location.hash }, { replace: true });
  }, [location.pathname, location.search, location.hash, navigate]);
  return { clientId: client?.id ?? null, client, clients, shown: Boolean(me?.has_agency_clients), setClient, ready: status === 'ready' };
}

/** Narrows a root-table read (one with mkt_client_id) to the chosen client; «كل العملاء» leaves it as it is. */
export function withClient<Q extends { eq: (column: string, value: string) => Q }>(query: Q, clientId: string | null): Q {
  return clientId ? query.eq('mkt_client_id', clientId) : query;
}

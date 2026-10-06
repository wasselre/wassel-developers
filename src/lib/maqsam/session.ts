import { maqsamApi, validSessionUrl, type AgentStatus } from './client';
import { useMaqsamDialer } from './store';
import { useAppStore } from '@/stores/appStore';
import { appSessionStorage } from '@/lib/isolation/storage';

export function rememberReceiver(actor: string, enabled: boolean): void {
  try { if (enabled) appSessionStorage.setItem(`maqsam-receiver:${actor}`, 'on'); else appSessionStorage.removeItem(`maqsam-receiver:${actor}`); } catch { /* Phone still works without browser storage. */ }
}
export function receiverRemembered(actor: string): boolean {
  try { return appSessionStorage.getItem(`maqsam-receiver:${actor}`) === 'on'; } catch { return false; }
}

export async function openMaqsamDialer(phone?: string): Promise<void> {
  const state = useMaqsamDialer.getState();
  if (state.loading) return;
  const actor = useAppStore.getState().currentUserId;
  if (!actor) return;
  const generation = state.generation;
  const current = () => useAppStore.getState().currentUserId === actor && useMaqsamDialer.getState().generation === generation;
  if (state.url) {
    // Preserve the connected dialer; reauthentication/navigation can interrupt a call.
    state.set({ minimized: false, ...(phone ? { phone } : {}) });
    if (!phone && !state.receiving) {
      state.set({ loading: true });
      try {
        const status = await maqsamApi<AgentStatus>('session');
        if (!current()) return;
        if (!status.incomingEnabled) throw new Error('Incoming calls are disabled for your Maqsam agent.');
        state.set({ receiving: true, status, error: '' }); rememberReceiver(actor, true);
      } catch (e) { if (current()) state.set({ error: e instanceof Error ? e.message : 'Phone unavailable.' }); }
      finally { if (current()) state.set({ loading: false }); }
    }
    return;
  }
  state.set({ loading: true, phone: phone ?? null, receiving: !phone, error: '', minimized: false, frameLoaded: false, status: null });
  try {
    const data = await maqsamApi<{ url: string; status: AgentStatus }>('session', phone ? { phone } : {});
    if (!current()) return;
    if (!validSessionUrl(data.url)) throw new Error('The dialer address is invalid.');
    state.set({ url: data.url, status: data.status });
    if (!phone) rememberReceiver(actor, true);
  } catch (e) { if (current()) { state.set({ error: e instanceof Error ? e.message : 'Maqsam is unavailable.' }); if (!phone) rememberReceiver(actor, false); } }
  finally { if (current()) state.set({ loading: false }); }
}

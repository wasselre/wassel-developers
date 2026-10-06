import { create } from 'zustand';
import type { AgentStatus } from './client';
interface DialerState {
  url: string | null; phone: string | null; loading: boolean; error: string; minimized: boolean;
  receiving: boolean; frameLoaded: boolean; status: AgentStatus | null; generation: number;
  reset: () => void;
  set: (value: Partial<Omit<DialerState,'set'>>) => void;
}
// Session URLs contain one-minute login tokens. Never persist this store.
const empty = { url: null, phone: null, loading: false, error: '', minimized: false, receiving: false, frameLoaded: false, status: null };
export const useMaqsamDialer = create<DialerState>(set => ({ ...empty, generation: 0, reset: () => set(s => ({ ...empty, generation: s.generation+1 })), set }));

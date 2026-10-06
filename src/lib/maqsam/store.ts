import { create } from 'zustand';
interface DialerState {
  url: string | null; phone: string | null; loading: boolean; error: string; minimized: boolean;
  set: (value: Partial<Omit<DialerState,'set'>>) => void;
}
// Session URLs contain one-minute login tokens. Never persist this store.
export const useMaqsamDialer = create<DialerState>(set => ({ url: null, phone: null, loading: false, error: '', minimized: false, set }));

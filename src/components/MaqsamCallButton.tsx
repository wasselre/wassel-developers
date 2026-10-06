import { Phone, Loader2 } from 'lucide-react';
import { maqsamApi, validSessionUrl } from '@/lib/maqsam/client';
import { useMaqsamDialer } from '@/lib/maqsam/store';
import { useAppStore } from '@/stores/appStore';
import './maqsam.css';

export default function MaqsamCallButton({ phone, isAr, className = 'alk-button', compact = false }: { phone: string | null | undefined; isAr: boolean; className?: string; compact?: boolean }) {
  const loading = useMaqsamDialer(s => s.loading);
  const open = async () => {
    const state = useMaqsamDialer.getState();
    if (state.loading) return;
    if (state.url) { state.set({ minimized: false }); return; }
    state.set({ loading: true, phone: phone ?? null, error: '', minimized: false });
    const actor = useAppStore.getState().currentUserId;
    try {
      const data = await maqsamApi<{ url: string }>('session', { phone });
      if (useAppStore.getState().currentUserId !== actor) return;
      if (!validSessionUrl(data.url)) throw new Error('The dialer address is invalid.');
      state.set({ url: data.url });
    } catch (e) { if (useAppStore.getState().currentUserId === actor) state.set({ error: e instanceof Error ? e.message : 'Maqsam is unavailable.' }); }
    finally { if (useAppStore.getState().currentUserId === actor) state.set({ loading: false }); }
  };
  return <button type="button" disabled={!phone || loading} onClick={e => { e.stopPropagation(); void open(); }}
    title={isAr ? 'اتصال عبر مقسم' : 'Call with Maqsam'} aria-label={isAr ? 'اتصال عبر مقسم' : 'Call with Maqsam'} className={`maqsam-call-button ${className}`}>
    {loading ? <Loader2 size={16} className="animate-spin"/> : <Phone size={16}/>}{!compact && (isAr ? 'اتصال عبر مقسم' : 'Call with Maqsam')}
  </button>;
}

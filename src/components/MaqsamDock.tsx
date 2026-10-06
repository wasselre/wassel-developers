import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Phone, Minus, X, Maximize2, RefreshCw, ExternalLink } from 'lucide-react';
import binding from '../../config/maqsam.json';
import { useAppStore } from '@/stores/appStore';
import { useMaqsamDialer } from '@/lib/maqsam/store';
import { syncCalls } from '@/lib/maqsam/client';
import './maqsam.css';

/** Mounted above routes: navigation/minimizing keeps the dialer and microphone session alive. */
export default function MaqsamDock() {
  const isAr = useAppStore(s => s.language === 'ar');
  const state = useMaqsamDialer(); const [syncError, setSyncError] = useState(''); const [syncing, setSyncing] = useState(false);
  const syncLock = useRef(false);
  const sync = async () => {
    if (!state.phone || syncLock.current) return;
    syncLock.current = true; setSyncing(true);
    try {
      const result = await syncCalls(state.phone);
      setSyncError(result.errors.length ? (isAr ? 'تعذر تحديث بعض المكالمات. أعد المحاولة.' : 'Some calls could not sync. Retry.') : '');
    } catch (e) { setSyncError(e instanceof Error ? e.message : 'Sync failed.'); }
    finally { syncLock.current = false; setSyncing(false); }
  };
  useEffect(() => {
    if (!state.url || !state.phone) return;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void sync(); }, 30_000);
    return () => clearInterval(timer);
  }, [state.url, state.phone]);
  useEffect(() => {
    const unsubscribe = useAppStore.subscribe((next, prev) => {
      if (prev.currentUserId !== next.currentUserId) useMaqsamDialer.getState().set({ url: null, phone: null, error: '', loading: false });
    });
    return unsubscribe;
  }, []);
  if (!state.url && !state.error && !state.loading) return null;
  const close = () => {
    if (state.url && !window.confirm(isAr ? 'هل انتهت المكالمة؟ إغلاق لوحة الاتصال قد يقطع المكالمة الجارية.' : 'Has the call ended? Closing the dialer may disconnect an active call.')) return;
    if (state.url) void sync();
    state.set({ url: null, error: '', phone: null, minimized: false });
  };
  return createPortal(<aside className={`maqsam-dock ${state.minimized ? 'is-minimized' : ''}`} aria-label={isAr ? 'لوحة اتصال مقسم' : 'Maqsam dialer'} dir={isAr ? 'rtl' : 'ltr'}>
    <header><div><Phone size={17}/><strong>{isAr ? 'مقسم' : 'Maqsam'}</strong><span dir="ltr">{state.phone}</span></div><div>
      <button type="button" aria-label={state.minimized ? 'Expand dialer' : 'Minimize dialer'} onClick={() => state.set({ minimized: !state.minimized })}>{state.minimized ? <Maximize2 size={16}/> : <Minus size={16}/>}</button>
      <button type="button" aria-label="Close dialer" disabled={state.loading} onClick={close}><X size={16}/></button>
    </div></header>
    <div className="maqsam-dock-body" style={state.minimized ? { display: 'none' } : undefined}>
      {state.loading && <p role="status">{isAr ? 'جارٍ فتح لوحة الاتصال…' : 'Opening dialer…'}</p>}
      {state.error && <p className="maqsam-error" role="alert">{state.error}</p>}
      {state.url && <><iframe title={isAr ? 'هاتف مقسم' : 'Maqsam phone'} src={state.url} allow="microphone" referrerPolicy="no-referrer"/>
        <p className="maqsam-hint">{isAr ? 'تقدر تصغّر اللوحة وتكمل شغلك أثناء المكالمة. تظهر التسجيلات بعد انتهاء المكالمة ومزامنتها.' : 'Minimize the dialer and keep working during the call. Recordings appear after the call ends and syncs.'}</p>
        <div className="maqsam-dock-actions"><button type="button" disabled={syncing} onClick={() => void sync()}><RefreshCw size={14}/>{isAr ? 'تحديث المكالمات' : 'Sync calls'}</button>
        <a href={`${binding.portalOrigin}/phone/dialer`} target="_blank" rel="noopener noreferrer"><ExternalLink size={14}/>{isAr ? 'فتح الهاتف بنافذة مستقلة' : 'Open dialer separately'}</a></div>
        {syncError && <p role="alert" className="maqsam-error">{syncError}</p>}</>}
    </div>
  </aside>, document.body);
}

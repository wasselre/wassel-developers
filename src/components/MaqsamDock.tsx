import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Phone, Minus, X, Maximize2, RefreshCw, ExternalLink, Volume2, Copy } from 'lucide-react';
import { maqsam as binding } from '../../config/runtimeBindings.js';
import { useAppStore } from '@/stores/appStore';
import { useMaqsamDialer } from '@/lib/maqsam/store';
import { maqsamApi, maqsamEnabled, syncAgentCalls, syncCalls, type AgentStatus } from '@/lib/maqsam/client';
import { openMaqsamDialer, receiverRemembered, rememberReceiver } from '@/lib/maqsam/session';
import { startPoll } from '@/lib/poll';
import MaqsamReceiver from './MaqsamReceiver';
import './maqsam.css';

/** One mounted provider phone for incoming rings, answers and outbound calls across routes. */
export default function MaqsamDock() {
  const isAr = useAppStore(s => s.language === 'ar');
  const actor = useAppStore(s => s.currentUserId);
  const state = useMaqsamDialer();
  const [syncError, setSyncError] = useState(''); const [syncing, setSyncing] = useState(false);
  const [online, setOnline] = useState(navigator.onLine); const [soundMessage, setSoundMessage] = useState('');
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const syncLock = useRef(false);
  const statusLock = useRef(false);
  const audio = useRef<AudioContext | null>(null);
  const sync = async () => {
    const current = useMaqsamDialer.getState();
    if (!current.url || syncLock.current) return;
    const generation = current.generation;
    syncLock.current = true; setSyncing(true);
    try {
      const result = current.receiving ? await syncAgentCalls() : current.phone ? await syncCalls(current.phone) : null;
      if (useMaqsamDialer.getState().generation === generation) setSyncError(result?.errors.length ? (isAr ? 'تعذر تحديث بعض المكالمات. أعد المحاولة.' : 'Some calls could not sync. Retry.') : '');
    } catch (e) { if (useMaqsamDialer.getState().generation === generation) setSyncError(e instanceof Error ? e.message : 'Sync failed.'); }
    finally { syncLock.current = false; setSyncing(false); }
  };
  const checkStatus = async () => {
    const current = useMaqsamDialer.getState(); const generation = current.generation;
    if (!current.url || !navigator.onLine || statusLock.current) return;
    statusLock.current = true;
    try {
      const status = await maqsamApi<AgentStatus>('session');
      if (useMaqsamDialer.getState().generation === generation) current.set({ status, error: '' });
    } catch (e) {
      if (useMaqsamDialer.getState().generation === generation) current.set({ status: null, error: e instanceof Error ? e.message : 'Phone status unavailable.' });
    } finally { statusLock.current = false; }
  };
  useEffect(() => {
    if (actor && maqsamEnabled() && receiverRemembered(actor)) void openMaqsamDialer();
  }, [actor]);
  useEffect(() => {
    const unsubscribe = useAppStore.subscribe((next, prev) => {
      if (prev.currentUserId !== next.currentUserId) {
        if (prev.currentUserId) rememberReceiver(prev.currentUserId, false);
        useMaqsamDialer.getState().reset(); setSyncError(''); setSoundMessage(''); setConfirmDisconnect(false);
      }
    });
    const network = () => { setOnline(navigator.onLine); if (navigator.onLine) void checkStatus(); };
    window.addEventListener('online', network); window.addEventListener('offline', network);
    return () => { unsubscribe(); window.removeEventListener('online', network); window.removeEventListener('offline', network); if (audio.current?.state !== 'closed') void audio.current?.close().catch(() => {}); };
  }, []);
  useEffect(() => {
    if (!state.url) return;
    // No realtime covers the provider's agent status or call history. Both keep
    // their period while visible, stop while hidden and, on return, run at once
    // only if a tick came due meanwhile (so tab switching never adds requests).
    const statusPoll = startPoll(() => navigator.onLine ? checkStatus() : undefined, { intervalMs: 20_000, catchUpOnly: true });
    const syncPoll = startPoll(() => navigator.onLine ? sync() : undefined, { intervalMs: 30_000, catchUpOnly: true });
    statusPoll.refresh();
    const unload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', unload);
    return () => { statusPoll.stop(); syncPoll.stop(); window.removeEventListener('beforeunload', unload); };
  }, [state.url]);
  const close = () => {
    if (state.url) void sync();
    if (actor) rememberReceiver(actor, false);
    state.reset(); setSyncError(''); setSoundMessage(''); setConfirmDisconnect(false);
  };
  const testSound = async () => {
    try {
      if (audio.current?.state !== 'closed') await audio.current?.close(); const context = new AudioContext(); audio.current = context; await context.resume();
      if (context.state !== 'running') throw new Error('Audio blocked');
      const oscillator = context.createOscillator(); const gain = context.createGain();
      oscillator.frequency.value = 440; gain.gain.value = .08; oscillator.connect(gain); gain.connect(context.destination);
      oscillator.start(); oscillator.stop(context.currentTime+.5);
      oscillator.onended = () => { if (context.state !== 'closed') void context.close().catch(() => {}); if (audio.current === context) audio.current = null; };
      setSoundMessage(isAr ? 'تم تشغيل صوت الاختبار. إذا لم تسمعه، راجع سماعة الجهاز والصوت في المتصفح.' : 'Test sound played. If you did not hear it, check your speakers and browser sound settings.');
    } catch { setSoundMessage(isAr ? 'الصوت محظور. اسمح بالصوت في المتصفح ثم أعد الاختبار.' : 'Audio blocked. Allow browser sound and test again.'); }
  };
  if (!actor || (!maqsamEnabled() && !state.error && !state.loading)) return null;
  if (!state.url && !state.error && !state.loading) return createPortal(<div className="maqsam-receiver-launcher" dir={isAr?'rtl':'ltr'}><MaqsamReceiver/></div>, document.body);
  const providerState = state.status?.state.toLowerCase();
  const statusLabel = !online ? (isAr ? 'انقطع الإنترنت' : 'Internet disconnected') : state.error ? (isAr ? 'تعذر التحقق من الهاتف؛ افتح اللوحة' : 'Phone status unavailable; expand panel') : !state.frameLoaded ? (isAr ? 'جارٍ فتح الهاتف' : 'Opening phone') : state.receiving && !state.status?.incomingEnabled ? (isAr ? 'راجع صلاحية الاستقبال' : 'Check incoming permission') : providerState === 'available' ? (isAr ? 'مقسم: متاح' : 'Maqsam: Available') : providerState === 'busy' ? (isAr ? 'مقسم: مشغول' : 'Maqsam: Busy') : (isAr ? 'اختر «متاح» في مقسم' : 'Select Available in Maqsam');
  return createPortal(<aside className={`maqsam-dock ${state.minimized ? 'is-minimized' : ''}`} aria-label={isAr ? 'لوحة اتصال مقسم' : 'Maqsam dialer'} dir={isAr ? 'rtl' : 'ltr'}>
    <header><div><Phone size={17}/><strong>{isAr ? 'مقسم' : 'Maqsam'}</strong><span>{state.receiving ? (isAr ? 'استقبال المكالمات' : 'Receiving mode') : state.phone}</span></div><div>
      <button type="button" aria-label={state.minimized ? 'Expand dialer' : 'Minimize dialer'} onClick={() => state.set({ minimized: !state.minimized })}>{state.minimized ? <Maximize2 size={16}/> : <Minus size={16}/>}</button>
      <button type="button" aria-label="Disconnect phone" disabled={state.loading} onClick={() => { if (state.url) setConfirmDisconnect(true); else close(); }}><X size={16}/></button>
    </div></header>
    {state.url && <p className={`maqsam-presence ${!online || state.error ? 'has-error' : ''}`} role="status">{statusLabel}</p>}
    {confirmDisconnect && <div className="maqsam-disconnect" role="dialog" aria-modal="false" aria-label={isAr?'فصل هاتف مقسم':'Disconnect Maqsam phone'} onKeyDown={e=>{if(e.key==='Escape')setConfirmDisconnect(false);}}>
      <p>{isAr?'فصل الهاتف يوقف استقبال المكالمات هنا وقد يقطع مكالمة جارية. هل تريد المتابعة؟':'Disconnecting stops incoming calls here and may end an active call. Continue?'}</p>
      <div><button type="button" autoFocus className="maqsam-secondary" onClick={()=>setConfirmDisconnect(false)}>{isAr?'إبقاء الهاتف متصلاً':'Keep phone connected'}</button><button type="button" className="maqsam-secondary" onClick={close}>{isAr?'فصل الهاتف':'Disconnect'}</button></div>
    </div>}
    <div className="maqsam-dock-body" style={state.minimized ? { display: 'none' } : undefined}>
      {state.loading && <p role="status">{isAr ? 'جارٍ فتح لوحة الاتصال…' : 'Opening dialer…'}</p>}
      {state.error && <p className="maqsam-error" role="alert">{state.error}</p>}
      {!state.url && !state.loading && <MaqsamReceiver/>}
      {state.url && <>
        {state.phone && <div className="maqsam-destination"><span dir="ltr">{state.phone}</span><button type="button" onClick={() => { void navigator.clipboard.writeText(state.phone!).then(()=>setSoundMessage(isAr?'تم نسخ الرقم. الصقه في هاتف مقسم المتصل.':'Number copied. Paste it in the connected Maqsam phone.')).catch(()=>setSoundMessage(isAr?'تعذر النسخ؛ انسخ الرقم يدوياً.':'Copy failed; select the number manually.')); }}><Copy size={12}/>{isAr?'نسخ الرقم':'Copy number'}</button>{state.receiving && <p>{isAr?'اتصل من الهاتف المتصل أدناه للحفاظ على استقبال المكالمات.':'Dial in the connected phone below to preserve incoming calls.'}</p>}</div>}
        <iframe title={isAr ? 'هاتف مقسم' : 'Maqsam phone'} src={state.url} allow="microphone; autoplay" referrerPolicy="no-referrer" onLoad={() => { state.set({ frameLoaded: true }); void checkStatus(); }}/>
        <p className="maqsam-hint">{state.receiving ? (isAr ? 'اسمح بالميكروفون والصوت واختر «متاح» في مقسم. المكالمات الموجّهة لك ترن وتُجاب من هذا الهاتف. أبقِ التطبيق مفتوحاً؛ التصغير لا يفصل الهاتف.' : 'Allow microphone and sound, then select Available in Maqsam. Calls routed to you ring and are answered in this phone. Keep the app open; minimizing preserves it.') : (isAr ? 'تقدر تصغّر اللوحة وتكمل شغلك أثناء المكالمة.' : 'Minimize the phone and keep working during the call.')}</p>
        <div className="maqsam-dock-actions"><button type="button" onClick={() => void testSound()}><Volume2 size={14}/>{isAr ? 'اختبار الصوت' : 'Test sound'}</button><button type="button" onClick={() => void checkStatus()}><RefreshCw size={14}/>{isAr?'تحديث الحالة':'Check status'}</button></div>
        {soundMessage && <p className="maqsam-hint" role="status">{soundMessage}</p>}
        <div className="maqsam-dock-actions"><button type="button" disabled={syncing} onClick={() => void sync()}><RefreshCw size={14}/>{isAr ? 'تحديث المكالمات' : 'Sync calls'}</button>
        <a href={`${binding.portalOrigin}/phone/dialer`} target="_blank" rel="noopener noreferrer"><ExternalLink size={14}/>{isAr ? 'فتح هاتف مقسم مستقلاً' : 'Open Maqsam phone separately'}</a></div>
        {syncError && <p role="alert" className="maqsam-error">{syncError}</p>}
      </>}
    </div>
  </aside>, document.body);
}

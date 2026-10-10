import {useEffect,useState} from 'react';
import {createPortal} from 'react-dom';
import {PhoneIncoming,Minus,Maximize2,X,RefreshCw,ExternalLink} from 'lucide-react';
import {useAppStore} from '@/stores/appStore';
import {voiceEnabled} from '@/lib/maqsamVoice/client';
import {openVoicePhone,refreshVoiceStatus,useVoicePhone} from '@/lib/maqsamVoice/store';
import {externalPhoneIsCurrent,prefersExternalPhone,prepareExternalPhone,useExternalPhone} from '@/lib/maqsamVoice/external';
import binding from '../../config/maqsam-voice.json';
const messages:Record<string,string>={
 'Voice receiving is not activated':'استقبال المكالمات داخل التطبيق غير مفعّل بعد',
 'Your Maqsam receiving phone is not configured':'لم يتم إعداد هاتف الاستقبال لحسابك بعد',
 'Your Maqsam agent is inactive':'حسابك في مقسم غير نشط',
 'Incoming calls are disabled for your Maqsam agent':'استقبال المكالمات غير مفعّل لحسابك في مقسم',
 'Wait 20 seconds before reconnecting the phone':'انتظر ٢٠ ثانية قبل إعادة فتح الهاتف',
 'Receiving phone login expired':'انتهت صلاحية رابط الدخول؛ جهّز رابطاً جديداً',
};
function ExternalPhoneDialog(){
 const user=useAppStore(s=>s.currentUserId),isAr=useAppStore(s=>s.language==='ar'),state=useExternalPhone();
 useEffect(()=>{if(!state.url)return;const expire=()=>{if(!externalPhoneIsCurrent())state.set({url:null,expiresAt:0,error:'Receiving phone login expired'});};const timer=setTimeout(expire,Math.max(0,state.expiresAt-Date.now()));document.addEventListener('visibilitychange',expire);return()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',expire);};},[state.url,state.expiresAt]);
 if(!user||state.owner!==user)return null;
 return createPortal(<aside aria-label={isAr?'فتح هاتف الاستقبال في المتصفح':'Open receiving phone in browser'} dir={isAr?'rtl':'ltr'} className="fixed bottom-3 inset-x-3 sm:inset-x-auto sm:left-5 sm:w-[390px] z-[110] rounded-2xl border border-copper/25 bg-white shadow-2xl p-4" style={{bottom:'max(12px, env(safe-area-inset-bottom, 0px))'}}>
  <div className="flex justify-between items-center gap-3"><h3 className="font-semibold text-copper">{isAr?'هاتف الاستقبال في المتصفح':'Receiving phone in browser'}</h3><button type="button" aria-label={isAr?'إغلاق رابط الهاتف':'Close phone login'} onClick={()=>state.reset()}><X size={18}/></button></div>
  <p className="mt-3 text-sm">{isAr?'سيفتح هاتف مقسم في نافذة منفصلة. اسمح بالميكروفون واختر «متاح» هناك.':'Maqsam opens in a separate window. Allow the microphone and select Available there.'}</p>
  {state.loading&&<p role="status" className="mt-3">{isAr?'جارٍ تجهيز الدخول الآمن…':'Preparing secure login…'}</p>}
  {state.error&&<><p role="status" className="mt-3">{isAr?(messages[state.error]??'تعذر تجهيز الدخول؛ أعد المحاولة'):state.error}</p><button type="button" className="border rounded-lg px-3 py-2 mt-3" onClick={()=>void prepareExternalPhone()}>{isAr?'تجهيز رابط جديد':'Prepare a new login'}</button></>}
  {state.url&&<a href={state.url} target="_blank" rel="noopener noreferrer" className="mt-3 rounded-xl bg-copper text-white px-4 py-2 inline-flex gap-2 items-center" onClick={e=>{if(!externalPhoneIsCurrent()){e.preventDefault();state.set({url:null,expiresAt:0,error:'Receiving phone login expired'});return;}const generation=state.generation;setTimeout(()=>{if(useExternalPhone.getState().generation===generation)state.reset();},0);}}><ExternalLink size={17}/>{isAr?'فتح هاتف الاستقبال الآن':'Open receiving phone now'}</a>}
 </aside>,document.body);
}
export function MaqsamVoiceControl(){
 const user=useAppStore(s=>s.currentUserId),isAr=useAppStore(s=>s.language==='ar'),state=useVoicePhone(),external=useExternalPhone(),browser=prefersExternalPhone();
 if(!user||!voiceEnabled())return null;
 return <section className="mt-6 rounded-2xl border border-copper/20 bg-white p-5" dir={isAr?'rtl':'ltr'}><h3 className="font-semibold text-copper">{isAr?'هاتف استقبال المكالمات':'Incoming call phone'}</h3>
  {browser&&<p className="mt-2 text-sm text-charcoal/70">{isAr?'على iPhone وiPad يفتح هاتف مقسم في المتصفح لتجنب مشكلة تسجيل الدخول داخل التطبيق.':'On iPhone and iPad, Maqsam opens in the browser to avoid the embedded login problem.'}</p>}
  <button type="button" onClick={()=>void openVoicePhone()} disabled={state.loading||external.loading} className="mt-3 rounded-xl bg-copper text-white px-4 py-2 inline-flex gap-2 items-center"><PhoneIncoming size={17}/>{state.loading||external.loading?(isAr?'جارٍ فتح الهاتف…':'Opening phone…'):browser?(isAr?'فتح هاتف الاستقبال في المتصفح':'Open receiving phone in browser'):(isAr?'فتح هاتف الاستقبال':'Open receiving phone')}</button>
  {state.owner===user&&state.error&&<p role="status" className="mt-3 text-sm">{isAr?(messages[state.error]??'تعذر فتح هاتف الاستقبال؛ أعد المحاولة'):state.error}</p>}
 </section>;
}
export default function MaqsamVoicePhone(){return <><ExternalPhoneDialog/><ReceivingPhonePanel/></>;}
function ReceivingPhonePanel(){
 const user=useAppStore(s=>s.currentUserId),isAr=useAppStore(s=>s.language==='ar'),state=useVoicePhone();
 const [confirm,setConfirm]=useState(false),[online,setOnline]=useState(navigator.onLine);
 useEffect(()=>{useVoicePhone.getState().reset();useExternalPhone.getState().reset();setConfirm(false);if(user&&voiceEnabled())void refreshVoiceStatus();return()=>{useVoicePhone.getState().reset();useExternalPhone.getState().reset();};},[user]);
 useEffect(()=>{const update=()=>setOnline(navigator.onLine);window.addEventListener('online',update);window.addEventListener('offline',update);return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update);};},[]);
 useEffect(()=>{if(!state.url)return;const refresh=()=>{if(navigator.onLine&&document.visibilityState==='visible')void refreshVoiceStatus();};const timer=setInterval(refresh,20000);document.addEventListener('visibilitychange',refresh);const unload=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',unload);return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('beforeunload',unload);};},[state.url]);
 if(!voiceEnabled()||!user||state.owner!==user)return null;
 const close=()=>{state.reset();setConfirm(false);void refreshVoiceStatus();};
 const label=!online?(isAr?'انقطع الإنترنت':'Internet disconnected'):state.status?.state.toLowerCase()==='available'?(isAr?'مقسم: متاح':'Maqsam: Available'):state.status?.state.toLowerCase()==='busy'?(isAr?'مقسم: مشغول':'Maqsam: Busy'):(isAr?'اختر «متاح» في الهاتف':'Select Available in the phone');
 if(!state.url&&!state.loading&&!state.error&&state.status?.active&&state.status.incomingEnabled)return createPortal(<button type="button" onClick={()=>void openVoicePhone()} className="fixed bottom-5 left-4 z-[94] rounded-full bg-copper text-white shadow-lg px-4 py-3 inline-flex items-center gap-2"><PhoneIncoming size={19}/>{isAr?'هاتف الاستقبال':'Receiving phone'}</button>,document.body);
 if(!state.url&&!state.loading&&!state.error)return null;
 if(!state.opened)return null;
 // An unconfigured server does not put an error panel on every page. Profile retains the setup result.
 if(!state.url&&!state.loading&&['Voice receiving is not activated','Your Maqsam receiving phone is not configured'].includes(state.error))return null;
 return createPortal(<aside aria-label={isAr?'هاتف استقبال مقسم':'Maqsam receiving phone'} dir={isAr?'rtl':'ltr'} className="fixed bottom-3 inset-x-3 sm:inset-x-auto sm:left-5 sm:w-[390px] z-[100] rounded-2xl border border-copper/25 bg-white shadow-2xl overflow-y-auto" style={{bottom:'max(12px, env(safe-area-inset-bottom, 0px))',maxHeight:'calc(100dvh - 24px - env(safe-area-inset-bottom, 0px))'}}>
  <header className="flex items-center justify-between p-3 bg-copper text-white"><div className="flex items-center gap-2"><PhoneIncoming size={19}/><strong>{isAr?'هاتف الاستقبال':'Receiving phone'}</strong></div><div className="flex gap-2"><button type="button" aria-label={state.minimized?'Expand receiving phone':'Minimize receiving phone'} onClick={()=>state.set({minimized:!state.minimized})}>{state.minimized?<Maximize2 size={18}/>:<Minus size={18}/>}</button><button type="button" aria-label="Disconnect receiving phone" disabled={state.loading} onClick={()=>state.url?setConfirm(true):close()}><X size={18}/></button></div></header>
  {state.url&&<p role="status" className="px-4 py-2 text-sm">{label}</p>}
  {confirm&&<div role="dialog" aria-modal="false" aria-label={isAr?'فصل الهاتف':'Disconnect phone'} className="p-4 border-t" onKeyDown={e=>{if(e.key==='Escape')setConfirm(false);}}><p>{isAr?'فصل الهاتف قد ينهي المكالمة الجارية. هل تريد فصله؟':'Disconnecting may end your current call. Disconnect the phone?'}</p><div className="flex gap-3 mt-3"><button type="button" autoFocus className="border rounded-lg px-3 py-2" onClick={()=>setConfirm(false)}>{isAr?'إبقاء الهاتف':'Keep phone'}</button><button type="button" className="border rounded-lg px-3 py-2" onClick={close}>{isAr?'فصل':'Disconnect'}</button></div></div>}
  <div {...(state.minimized?{inert:''}:{})} aria-hidden={state.minimized||undefined} style={{maxHeight:state.minimized?0:'min(76dvh, 650px)',overflowY:state.minimized?'hidden':'auto'}}>
   {state.loading&&<p role="status" className="p-4">{isAr?'جارٍ فتح الهاتف…':'Opening phone…'}</p>}
   {state.error&&<div className="p-4"><p role="alert">{isAr?(messages[state.error]??'تعذر الاتصال بمقسم؛ أعد المحاولة'):state.error}</p>{!state.url&&<button type="button" onClick={()=>void openVoicePhone()} className="border rounded-lg p-2 mt-3">{isAr?'إعادة المحاولة':'Retry'}</button>}</div>}
   {state.url&&<iframe title={isAr?'هاتف مقسم':'Maqsam phone'} src={state.url} allow="microphone; autoplay" referrerPolicy="no-referrer" className="w-full border-0" style={{height:480}}/>}
   {state.url&&<div className="p-4"><p className="text-sm text-charcoal/70">{isAr?'اسمح بالميكروفون واختر «متاح». أجب من الهاتف أعلاه وأبقِ التطبيق مفتوحاً.':'Allow the microphone and select Available. Answer in the phone above and keep this app open.'}</p><div className="mt-3 flex flex-wrap gap-3 text-sm"><button type="button" onClick={()=>void refreshVoiceStatus()} className="inline-flex gap-2 items-center"><RefreshCw size={15}/>{isAr?'تحديث الحالة':'Check status'}</button><a href={`${binding.portalOrigin}/phone/dialer`} target="_blank" rel="noopener noreferrer" className="inline-flex gap-2 items-center"><ExternalLink size={15}/>{isAr?'فتح مقسم مستقلاً':'Open Maqsam separately'}</a></div></div>}
  </div>
 </aside>,document.body);
}

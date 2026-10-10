import {useEffect,useRef,useState} from 'react';
import {PhoneIncoming,Volume2,VolumeX,ExternalLink} from 'lucide-react';
import {useAppStore} from '@/stores/appStore';
import {supabase} from '@/lib/supabase';
import {incomingEnabled,incomingPreview,loadCalls,loadSettings,liveCalls,maqsamPhoneUrl,type IncomingCall} from '@/lib/maqsamIncoming/client';
import {armRingtone,resetRingtone,soundReady,startRingtone,stopRingtone} from '@/lib/maqsamIncoming/ringtone';
import {healDevice} from '@/lib/maqsamIncoming/device';
import {openVoicePhone,useVoicePhone} from '@/lib/maqsamVoice/store';
import {voiceEnabled} from '@/lib/maqsamVoice/client';

export default function MaqsamIncomingAlerts(){
 const user=useAppStore(s=>s.currentUserId),isAr=useAppStore(s=>s.language==='ar');
 const voice=useVoicePhone(s=>s.owner===user?s.status:null);
 const [calls,setCalls]=useState<IncomingCall[]>([]),[eligible,setEligible]=useState(false),[connected,setConnected]=useState(true),[armed,setArmed]=useState(false),[message,setMessage]=useState(''),[muted,setMuted]=useState<Set<string>>(()=>new Set());
 const now=Date.now();const visibleCalls=liveCalls(calls,now),ringing=visibleCalls.filter(c=>!muted.has(c.provider_id));
 const key=ringing.map(c=>c.provider_id).sort().join(',');
 const eligibleRef=useRef(false);
 useEffect(()=>{
  setCalls([]);setEligible(false);eligibleRef.current=false;setArmed(false);setMuted(new Set());void resetRingtone();
  if(!incomingEnabled()||!user)return;
  let alive=true,busy=false,healed=false;
  const refresh=async()=>{
   if(busy)return;busy=true;
   try{
    const settings=await loadSettings();const canRing=!!settings?.enabled&&settings.recipient_id===user;
    const rows=canRing?await loadCalls(user):[];
    if(alive){eligibleRef.current=canRing;setEligible(canRing);setCalls(liveCalls(rows));setConnected(true);if(canRing&&!healed){healed=true;void healDevice().catch(()=>{if(alive)setMessage(isAr?'أعد تفعيل إشعارات هذا الجهاز':'Re-enable this device’s notifications');});}}
   }catch{if(alive){setConnected(false);setCalls([]);}}finally{busy=false;}
  };
  const refreshIfVisible=()=>{if(document.visibilityState==='visible')void refresh();else stopRingtone();};
  void refresh();const timer=setInterval(refreshIfVisible,2000);
  document.addEventListener('visibilitychange',refreshIfVisible);window.addEventListener('online',refreshIfVisible);
  const workerMessage=(e:MessageEvent)=>{if(e.data?.type==='maqsam-call-refresh')refreshIfVisible();};
  navigator.serviceWorker?.addEventListener('message',workerMessage);
  const channel=!incomingPreview()?supabase?.channel(`maqsam-incoming-${user}`).on('postgres_changes',{event:'*',schema:'public',table:'alk_maqsam_incoming_calls',filter:`recipient_id=eq.${user}`},()=>void refresh()).subscribe():null;
  return()=>{alive=false;clearInterval(timer);document.removeEventListener('visibilitychange',refreshIfVisible);window.removeEventListener('online',refreshIfVisible);navigator.serviceWorker?.removeEventListener('message',workerMessage);if(channel)void supabase?.removeChannel(channel);void resetRingtone();};
 },[user]);
 useEffect(()=>{
  const updateSound=()=>{stopRingtone();if(key&&eligibleRef.current&&document.visibilityState==='visible'){setArmed(soundReady());if(soundReady())startRingtone();}};
  const ready=()=>{setArmed(soundReady());if(key)updateSound();};
  updateSound();document.addEventListener('visibilitychange',updateSound);window.addEventListener('maqsam-sound-ready',ready);return()=>{stopRingtone();document.removeEventListener('visibilitychange',updateSound);window.removeEventListener('maqsam-sound-ready',ready);};
 },[key,eligible]);
 if(!incomingEnabled()||!user||!eligible)return null;
 const enableSound=async()=>{try{await armRingtone();setArmed(true);setMessage('');}catch{setMessage(isAr?'اسمح بالصوت ثم أعد المحاولة':'Allow sound, then retry');}};
 return <div className="fixed bottom-5 inset-x-4 sm:inset-x-auto sm:right-6 sm:w-96 z-[95]" dir={isAr?'rtl':'ltr'}>
  {!connected&&<p role="alert" className="bg-white border rounded-xl p-3">{isAr?'تعذر الاتصال بتنبيهات المكالمات':'Call alert connection unavailable'}</p>}
  {visibleCalls.map(c=><section key={c.provider_id} role="alert" aria-label={isAr?'مكالمة واردة':'Incoming call'} className="bg-white shadow-xl rounded-2xl border border-copper/30 p-5 mb-3">
   <div className="flex items-center gap-3"><PhoneIncoming size={26} className="text-copper"/><div><h2 className="font-semibold text-copper">{isAr?'مكالمة واردة من مقسم':'Incoming Maqsam call'}</h2><p dir="ltr" className="text-lg">{c.caller_phone||(isAr?'رقم غير متاح':'Number unavailable')}</p></div></div>
   <div className="flex flex-wrap gap-2 mt-4">{voiceEnabled()&&voice?.active&&voice.incomingEnabled?<button type="button" onClick={()=>{stopRingtone();setMuted(old=>new Set(old).add(c.provider_id));void openVoicePhone();}} className="rounded-xl bg-copper text-white px-4 py-2 inline-flex items-center gap-2"><PhoneIncoming size={16}/>{isAr?'فتح هاتف الاستقبال':'Open receiving phone'}</button>:<a href={maqsamPhoneUrl} target="_blank" rel="noopener noreferrer" className="rounded-xl bg-copper text-white px-4 py-2 inline-flex items-center gap-2"><ExternalLink size={16}/>{isAr?'فتح مقسم':'Open Maqsam'}</a>}<button type="button" onClick={()=>setMuted(old=>{const next=new Set(old);if(next.has(c.provider_id))next.delete(c.provider_id);else next.add(c.provider_id);return next;})} className="rounded-xl border px-4 py-2 inline-flex items-center gap-2"><VolumeX size={16}/>{muted.has(c.provider_id)?(isAr?'إعادة الصوت':'Resume sound'):(isAr?'كتم هذه المكالمة':'Silence this call')}</button></div>
  </section>)}
  {!armed&&<button type="button" onClick={()=>void enableSound()} className="bg-white rounded-xl border shadow px-4 py-3 inline-flex items-center gap-2"><Volume2 size={17}/>{isAr?'تفعيل صوت المكالمات':'Enable call sound'}</button>}
  {message&&<p role="status" className="bg-white p-2 rounded-xl">{message}</p>}
 </div>;
}

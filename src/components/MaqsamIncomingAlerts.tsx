import {useEffect,useRef,useState} from 'react';
import {PhoneIncoming,VolumeX,ExternalLink} from 'lucide-react';
import {useAppStore} from '@/stores/appStore';
import {supabase} from '@/lib/supabase';
import {startPoll} from '@/lib/poll';
import {incomingEnabled,incomingPreview,loadCalls,loadSettings,liveCalls,SETTINGS_SAVED_EVENT,type IncomingCall,type IncomingSettings} from '@/lib/maqsamIncoming/client';
import {armRingtone,resetRingtone,soundReady,startRingtone,stopRingtone} from '@/lib/maqsamIncoming/ringtone';
import {healDevice} from '@/lib/maqsamIncoming/device';
import {openVoicePhone,useVoicePhone} from '@/lib/maqsamVoice/store';
import {voiceEnabled} from '@/lib/maqsamVoice/client';
import {openMaqsamDialer} from '@/lib/maqsam/session';

// Realtime (filtered to this recipient) delivers a ring at once; this poll is only a safety net.
const SAFETY_POLL_MS=30_000;
// Routing changes rarely: it is reread on a realtime, push or local save signal, or after this long.
const SETTINGS_MAX_AGE_MS=5*60_000;
// The synthetic dev preview has no realtime, so it keeps the old cadence and always rereads settings.
const PREVIEW_POLL_MS=2_000;

export default function MaqsamIncomingAlerts(){
 const user=useAppStore(s=>s.currentUserId),isAr=useAppStore(s=>s.language==='ar');
 const voice=useVoicePhone(s=>s.owner===user?s.status:null);
 const [calls,setCalls]=useState<IncomingCall[]>([]),[eligible,setEligible]=useState(false),[connected,setConnected]=useState(true),[armed,setArmed]=useState(false),[message,setMessage]=useState(''),[muted,setMuted]=useState<Set<string>>(()=>new Set());
 const [clock,setClock]=useState(0);
 const now=Date.now();const visibleCalls=liveCalls(calls,now),ringing=visibleCalls.filter(c=>!muted.has(c.provider_id));
 const key=ringing.map(c=>c.provider_id).sort().join(',');
 const nextExpiry=Math.min(...visibleCalls.map(c=>Date.parse(c.expires_at)));
 const eligibleRef=useRef(false);
 useEffect(()=>{
  setCalls([]);setEligible(false);eligibleRef.current=false;setArmed(false);setMuted(new Set());void resetRingtone();
  if(!incomingEnabled()||!user)return;
  const previewing=incomingPreview(),settingsMaxAge=previewing?0:SETTINGS_MAX_AGE_MS;
  let alive=true,healed=false,signalled=false,settings:IncomingSettings|null=null,settingsAt=-Infinity;
  const refresh=async()=>{
   // A signal can mean routing just moved to this user, so it rereads the settings alongside the calls: one round trip.
   const fresh=signalled;signalled=false;
   try{
    const pending=fresh?loadCalls(user):null;void pending?.catch(()=>{});
    if(fresh||Date.now()-settingsAt>=settingsMaxAge){settings=await loadSettings();settingsAt=Date.now();}
    const canRing=!!settings?.enabled&&settings.recipient_id===user;
    const rows=canRing?await (pending??loadCalls(user)):[];
    if(alive){eligibleRef.current=canRing;setEligible(canRing);setCalls(liveCalls(rows));setConnected(true);if(canRing&&!healed){healed=true;void healDevice().catch(()=>{if(alive)setMessage(isAr?'أعد تفعيل إشعارات هذا الجهاز':'Re-enable this device’s notifications');});}}
   }catch{settingsAt=-Infinity;if(alive){setConnected(false);setCalls([]);}}
  };
  const poll=startPoll(refresh,{intervalMs:previewing?PREVIEW_POLL_MS:SAFETY_POLL_MS,refreshOn:['online'],onHidden:stopRingtone});
  const signal=()=>{signalled=true;poll.refresh();};
  poll.refresh();
  const workerMessage=(e:MessageEvent)=>{if(e.data?.type!=='maqsam-call-refresh')return;if(document.visibilityState==='visible')signal();else stopRingtone();};
  navigator.serviceWorker?.addEventListener('message',workerMessage);window.addEventListener(SETTINGS_SAVED_EVENT,signal);
  const channel=!previewing?supabase?.channel(`maqsam-incoming-${user}`).on('postgres_changes',{event:'*',schema:'public',table:'app_maqsam_incoming_calls',filter:`recipient_id=eq.${user}`},signal).subscribe():null;
  return()=>{alive=false;poll.stop();navigator.serviceWorker?.removeEventListener('message',workerMessage);window.removeEventListener(SETTINGS_SAVED_EVENT,signal);if(channel)void supabase?.removeChannel(channel);void resetRingtone();};
 },[user]);
 // Polling is slow now, so a call leaves the screen (and stops ringing) the moment its ring window ends.
 useEffect(()=>{
  if(!Number.isFinite(nextExpiry))return;
  const timer=setTimeout(()=>setClock(Date.now()),Math.max(0,nextExpiry-Date.now())+50);
  return()=>clearTimeout(timer);
 },[nextExpiry,clock]);
 useEffect(()=>{
  const updateSound=()=>{stopRingtone();if(key&&eligibleRef.current&&document.visibilityState==='visible'){setArmed(soundReady());if(soundReady())startRingtone();}};
  const ready=()=>{setArmed(soundReady());if(key)updateSound();};
  updateSound();document.addEventListener('visibilitychange',updateSound);window.addEventListener('maqsam-sound-ready',ready);return()=>{stopRingtone();document.removeEventListener('visibilitychange',updateSound);window.removeEventListener('maqsam-sound-ready',ready);};
 },[key,eligible]);
 // Browsers play sound only after a user gesture: the ringtone unlocks silently on the first
 // click or key press anywhere, instead of an «تفعيل صوت المكالمات» button (owner, 2026-10-18).
 useEffect(()=>{
  if(!eligible||armed)return;
  const unlock=()=>{void armRingtone({silent:true}).then(()=>setArmed(true)).catch(()=>{});};
  document.addEventListener('pointerdown',unlock,true);document.addEventListener('keydown',unlock,true);
  return()=>{document.removeEventListener('pointerdown',unlock,true);document.removeEventListener('keydown',unlock,true);};
 },[eligible,armed]);
 if(!incomingEnabled()||!user||!eligible)return null;
 return <div className="float-corner-alerts z-[95]" dir={isAr?'rtl':'ltr'}>
  {!connected&&<p role="alert" className="bg-white border rounded-xl p-3">{isAr?'تعذر الاتصال بتنبيهات المكالمات':'Call alert connection unavailable'}</p>}
  {visibleCalls.map(c=><section key={c.provider_id} role="alert" aria-label={isAr?'مكالمة واردة':'Incoming call'} className="bg-white shadow-xl rounded-2xl border border-copper/30 p-5 mb-3">
   <div className="flex items-center gap-3"><PhoneIncoming size={26} className="text-copper"/><div><h2 className="font-semibold text-copper">{isAr?'مكالمة واردة من مقسم':'Incoming Maqsam call'}</h2><p dir="ltr" className="text-lg">{c.caller_phone||(isAr?'رقم غير متاح':'Number unavailable')}</p></div></div>
   <div className="flex flex-wrap gap-2 mt-4">{voiceEnabled()&&voice?.active&&voice.incomingEnabled?<button type="button" onClick={()=>{stopRingtone();setMuted(old=>new Set(old).add(c.provider_id));void openVoicePhone();}} className="rounded-xl bg-copper text-white px-4 py-2 inline-flex items-center gap-2"><PhoneIncoming size={16}/>{isAr?'فتح هاتف الاستقبال':'Open receiving phone'}</button>:<button type="button" onClick={()=>void openMaqsamDialer()} className="rounded-xl bg-copper text-white px-4 py-2 inline-flex items-center gap-2"><ExternalLink size={16}/>{isAr?'فتح مقسم':'Open Maqsam'}</button>}<button type="button" onClick={()=>setMuted(old=>{const next=new Set(old);if(next.has(c.provider_id))next.delete(c.provider_id);else next.add(c.provider_id);return next;})} className="rounded-xl border px-4 py-2 inline-flex items-center gap-2"><VolumeX size={16}/>{muted.has(c.provider_id)?(isAr?'إعادة الصوت':'Resume sound'):(isAr?'كتم هذه المكالمة':'Silence this call')}</button></div>
  </section>)}
  {message&&<p role="status" className="bg-white p-2 rounded-xl">{message}</p>}
 </div>;
}

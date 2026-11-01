import {useEffect,useState} from 'react';
import {PhoneIncoming,Volume2,Smartphone} from 'lucide-react';
import {useAppStore} from '@/stores/appStore';
import {useHas} from '@/lib/access/useAccess';
import {incomingEnabled,loadSettings,saveSettings,type IncomingSettings} from '@/lib/maqsamIncoming/client';
import {armRingtone} from '@/lib/maqsamIncoming/ringtone';
import {deviceState,enableDevice,prepareDevice,testDevice} from '@/lib/maqsamIncoming/device';
export default function MaqsamIncomingSettings(){
 const isAr=useAppStore(s=>s.language==='ar'),user=useAppStore(s=>s.currentUserId),users=useAppStore(s=>s.users);
 const canManage=useHas('sales','calls.settings');
 const [settings,setSettings]=useState<IncomingSettings|null>(null),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 useEffect(()=>{setMessage('');if(!incomingEnabled()||!user)return;let alive=true;void Promise.all([loadSettings(),prepareDevice()]).then(([s,r])=>{if(alive){setSettings(s);setReady(r);}}).catch(()=>{if(alive)setMessage(isAr?'تنبيهات المكالمات غير جاهزة بعد':'Call alerts are not ready yet');});return()=>{alive=false;};},[user,isAr]);
 if(!incomingEnabled()||!user)return null;
 const run=async(action:()=>Promise<void>)=>{setBusy(true);setMessage('');try{await action();}catch(e){setMessage(e instanceof Error?e.message:(isAr?'تعذر إكمال العملية':'Could not complete action'));}finally{setBusy(false);}};
 const enable=()=>run(async()=>{const push=enableDevice();const sound=armRingtone();await Promise.all([push,sound]);setMessage(isAr?'تم تسجيل هذا الجهاز. اختبر التنبيه والهاتف مقفل.':'This device is registered. Test the alert with your phone locked.');});
 const test=()=>run(async()=>{const result=await testDevice();const accepted=Number(result.acceptedByPushService??0);setMessage(accepted>0?(isAr?'قبلت خدمة الإشعارات الاختبار. تأكد بنفسك من وصوله وصوته على الهاتف.':'The push service accepted the test. Confirm receipt and sound on your phone.'):(isAr?'لم تقبل خدمة الإشعارات الاختبار؛ أعد المحاولة.':'The push service has not accepted the test; retry.'));});
 const state=deviceState();
 return <section className="rounded-2xl border border-copper/20 bg-white p-5 mt-5" aria-label={isAr?'تنبيهات المكالمات الواردة':'Incoming call alerts'}>
  <h3 className="font-semibold text-copper flex gap-2 items-center"><PhoneIncoming size={19}/>{isAr?'تنبيهات المكالمات الواردة':'Incoming call alerts'}</h3>
  <p className="text-sm text-charcoal/60 mt-2">{isAr?'يرن الصوت عندما يكون التطبيق مفتوحاً. والهاتف المقفل يستقبل إشعاراً حسب إعدادات الهاتف؛ لا يضمن تنبيه ويب رنين مكالمة مستمراً.':'Sound rings while the app is open. A locked phone receives a notification according to its settings; a web alert cannot guarantee a continuous call ringtone.'}</p>
  {state==='needs-install'&&<p className="text-sm mt-3">{isAr?'على iPhone: أضف التطبيق إلى الشاشة الرئيسية وافتحه من الأيقونة، ثم فعّل الإشعارات (iOS 16.4 أو أحدث).':'On iPhone: add the app to your Home Screen, open its icon, then enable notifications (iOS 16.4 or later).'}</p>}
  {state==='denied'&&<p className="text-sm mt-3">{isAr?'فعّل الإشعارات في إعدادات الهاتف لهذا التطبيق.':'Allow this app’s notifications in your phone settings.'}</p>}
  <div className="flex flex-wrap gap-2 mt-4"><button type="button" disabled={busy||!ready||state==='needs-install'||state==='unsupported'||state==='denied'} onClick={()=>void enable()} className="rounded-xl bg-copper text-white px-4 py-2 disabled:opacity-40 inline-flex gap-2 items-center"><Smartphone size={16}/>{isAr?'تفعيل هذا الجهاز':'Enable this device'}</button><button type="button" disabled={busy} onClick={()=>void run(async()=>{await armRingtone();setMessage(isAr?'هذا اختبار صوت داخل التطبيق فقط':'This tests sound inside the app only');})} className="rounded-xl border px-4 py-2 inline-flex gap-2 items-center"><Volume2 size={16}/>{isAr?'اختبار الرنين':'Test ringing'}</button><button type="button" disabled={busy||!ready} onClick={()=>void test()} className="rounded-xl border px-4 py-2 disabled:opacity-40">{isAr?'اختبار إشعار الهاتف':'Test phone notification'}</button></div>
  {canManage&&settings&&<div className="border-t mt-5 pt-4"><label className="text-sm block">{isAr?'مستقبل تنبيهات المكالمات':'Call alert recipient'}<select className="border rounded-xl p-2 w-full mt-2" disabled={busy} value={settings.recipient_id??''} onChange={e=>setSettings({...settings,recipient_id:e.target.value||null,enabled:false})}><option value="">{isAr?'لم يُحدد بعد':'Not chosen yet'}</option>{users.filter(u=>u.is_active&&u.auth_uid).map(u=><option key={u.id} value={u.id}>{(isAr?u.name_ar:u.name_en)||u.email}</option>)}</select></label><label className="flex items-center gap-2 text-sm mt-3"><input type="checkbox" disabled={busy||!settings.recipient_id} checked={settings.enabled} onChange={e=>setSettings({...settings,enabled:e.target.checked})}/>{isAr?'تفعيل التنبيه للمستقبل المحدد':'Enable alerts for the selected recipient'}</label><button type="button" disabled={busy} onClick={()=>void run(async()=>{await saveSettings(settings);setMessage(isAr?'تم حفظ الإعدادات':'Settings saved');})} className="border rounded-xl px-4 py-2 mt-3">{isAr?'حفظ':'Save'}</button></div>}
  {message&&<p role="status" className="text-sm mt-3">{message}</p>}
 </section>;
}

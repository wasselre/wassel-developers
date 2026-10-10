import {createRoot} from 'react-dom/client';
import {useEffect,useState} from 'react';
import {useAppStore} from '@/stores/appStore';
import {installIncomingPreview,type IncomingCall,type IncomingSettings} from '@/lib/maqsamIncoming/client';
import MaqsamIncomingAlerts from '@/components/MaqsamIncomingAlerts';
import MaqsamIncomingSettings from '@/components/MaqsamIncomingSettings';
import MaqsamVoicePhone,{MaqsamVoiceControl} from '@/components/MaqsamVoicePhone';
import {installVoicePreview} from '@/lib/maqsamVoice/client';
import {prepareExternalPhone} from '@/lib/maqsamVoice/external';
import type {User,Profile} from '@/types';
import '@/index.css';
if(!import.meta.env.DEV)throw new Error('Synthetic preview only');
const user='00000000-0000-4000-8000-000000000001',profile='00000000-0000-4000-8000-000000000003';
useAppStore.setState({language:'ar',currentUserId:user,users:[{id:user,auth_uid:'00000000-0000-4000-8000-000000000002',name_ar:'مستخدم تجريبي',name_en:'Synthetic user',is_active:true,profile_id:profile} as User],profiles:[{id:profile,is_admin:true} as Profile]});
let settings:IncomingSettings={enabled:true,recipient_id:user};let calls:IncomingCall[]=[];
installIncomingPreview({settings:async()=>({...settings}),save:async value=>{settings={...value};},calls:async id=>calls.filter(c=>c.recipient_id===id),device:async action=>action==='test'?{acceptedByPushService:0,failed:0}:{publicKey:'synthetic-preview-only',configured:false}});
const voiceStatus={email:'synthetic@example.test',active:true,incomingEnabled:true,state:'Available'};
installVoicePreview(async action=>action==='voice-status'?voiceStatus:{url:`${location.origin}/maqsam-incoming-preview.html?voice=1`,status:voiceStatus,expiresIn:new URLSearchParams(location.search).has('expire_phone')?6:60});
function SyntheticVoice(){const [answered,setAnswered]=useState(false);return <div dir="rtl" className="p-5 bg-white"><h2 className="text-xl font-bold text-copper">هاتف تجريبي فقط</h2><p className="my-3">لا اتصال بمقسم ولا صوت مكالمة حقيقية</p><p dir="ltr">+966 50 000 0001</p><p className="my-4">{answered?'مكالمة تجريبية جارية':'مكالمة واردة تجريبية'}</p><button className="rounded-xl bg-copper text-white p-3" onClick={()=>setAnswered(!answered)}>{answered?'إنهاء تجريبي':'إجابة تجريبية'}</button><p className="mt-5">SIMULATED PHONE · UI ONLY</p></div>;}
function Preview(){
 const [language,setLanguage]=useState('ar');
 useEffect(()=>{if(new URLSearchParams(location.search).has('browser_phone'))void prepareExternalPhone();},[]);
 const ring=(mode='ringing')=>{calls=[{provider_id:'synthetic-incoming-001',recipient_id:mode==='other'?'another-user':user,caller_phone:'+966500000001',state:'ringing',started_at:new Date().toISOString(),expires_at:new Date(Date.now()+(mode==='expired'?-1000:90000)).toISOString()}];};
 return <main dir={language==='ar'?'rtl':'ltr'} className="max-w-3xl mx-auto p-6 pb-72"><h1 className="text-2xl font-bold text-copper">{language==='ar'?'معاينة تنبيهات المكالمات':'Incoming call alerts preview'}</h1><p className="mt-2">{language==='ar'?'بيانات تجريبية فقط — لا اتصال بمقسم ولا إشعارات هاتف حقيقية':'Synthetic data only — no Maqsam connection or real phone notifications'}</p><div className="flex flex-wrap gap-2 mt-5">{[['Incoming call','ringing'],['Expired call','expired'],['Another recipient','other']].map(([label,mode])=><button className="border rounded-lg p-2" key={mode} onClick={()=>ring(mode)}>{label}</button>)}<button className="border rounded-lg p-2" onClick={()=>{calls=calls.map(c=>({...c,state:'active'}));}}>Answered in Maqsam</button><button className="border rounded-lg p-2" onClick={()=>{calls=calls.map(c=>({...c,state:'ended'}));}}>Call ended</button><button className="border rounded-lg p-2" onClick={()=>{const next=language==='ar'?'en':'ar';setLanguage(next);useAppStore.setState({language:next});}}>AR / EN</button></div><MaqsamIncomingSettings/><MaqsamVoiceControl/><MaqsamIncomingAlerts/><MaqsamVoicePhone/></main>;
}
createRoot(document.getElementById('root')!).render(new URLSearchParams(location.search).has('voice')?<SyntheticVoice/>:<Preview/>);

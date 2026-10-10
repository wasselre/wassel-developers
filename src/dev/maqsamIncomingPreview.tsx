import {createRoot} from 'react-dom/client';
import {useState} from 'react';
import {useAppStore} from '@/stores/appStore';
import {installIncomingPreview,type IncomingCall,type IncomingSettings} from '@/lib/maqsamIncoming/client';
import MaqsamIncomingAlerts from '@/components/MaqsamIncomingAlerts';
import MaqsamIncomingSettings from '@/components/MaqsamIncomingSettings';
import type {User,Profile} from '@/types';
import '@/index.css';
if(!import.meta.env.DEV)throw new Error('Synthetic preview only');
const user='00000000-0000-4000-8000-000000000001',profile='00000000-0000-4000-8000-000000000003';
useAppStore.setState({language:'ar',currentUserId:user,users:[{id:user,auth_uid:'00000000-0000-4000-8000-000000000002',name_ar:'مستخدم تجريبي',name_en:'Synthetic user',is_active:true,profile_id:profile} as User],profiles:[{id:profile,is_admin:true} as Profile]});
let settings:IncomingSettings={enabled:true,recipient_id:user};let calls:IncomingCall[]=[];
installIncomingPreview({settings:async()=>({...settings}),save:async value=>{settings={...value};},calls:async id=>calls.filter(c=>c.recipient_id===id),device:async action=>action==='test'?{acceptedByPushService:0,failed:0}:{publicKey:'synthetic-preview-only',configured:false}});
function Preview(){
 const [language,setLanguage]=useState('ar');
 const ring=(mode='ringing')=>{calls=[{provider_id:'synthetic-incoming-001',recipient_id:mode==='other'?'another-user':user,caller_phone:'+966500000001',state:'ringing',started_at:new Date().toISOString(),expires_at:new Date(Date.now()+(mode==='expired'?-1000:90000)).toISOString()}];};
 return <main dir={language==='ar'?'rtl':'ltr'} className="max-w-3xl mx-auto p-6 pb-72"><h1 className="text-2xl font-bold text-copper">{language==='ar'?'معاينة تنبيهات المكالمات':'Incoming call alerts preview'}</h1><p className="mt-2">{language==='ar'?'بيانات تجريبية فقط — لا اتصال بمقسم ولا إشعارات هاتف حقيقية':'Synthetic data only — no Maqsam connection or real phone notifications'}</p><div className="flex flex-wrap gap-2 mt-5">{[['Incoming call','ringing'],['Expired call','expired'],['Another recipient','other']].map(([label,mode])=><button className="border rounded-lg p-2" key={mode} onClick={()=>ring(mode)}>{label}</button>)}<button className="border rounded-lg p-2" onClick={()=>{calls=calls.map(c=>({...c,state:'active'}));}}>Answered in Maqsam</button><button className="border rounded-lg p-2" onClick={()=>{calls=calls.map(c=>({...c,state:'ended'}));}}>Call ended</button><button className="border rounded-lg p-2" onClick={()=>{const next=language==='ar'?'en':'ar';setLanguage(next);useAppStore.setState({language:next});}}>AR / EN</button></div><MaqsamIncomingSettings/><MaqsamIncomingAlerts/></main>;
}
createRoot(document.getElementById('root')!).render(<Preview/>);

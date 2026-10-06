import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useAppStore } from '@/stores/appStore';
import MaqsamCallButton from '@/components/MaqsamCallButton';
import MaqsamDock from '@/components/MaqsamDock';
import MaqsamRecording from '@/components/MaqsamRecording';
import MaqsamSettings from '@/components/MaqsamSettings';
import MaqsamWorkspacePanel from '@/components/MaqsamWorkspacePanel';
import { installMaqsamPreview } from '@/lib/maqsam/client';
import type { User } from '@/types';
import '@/index.css';
import '@/pages/Sales/sales.css';
import '@/lib/i18n';
if (!import.meta.env.DEV) throw new Error('Synthetic preview is development-only.');
const id='00000000-0000-4000-8000-000000000001';
useAppStore.setState({language:'ar',currentUserId:id,users:[{id,name_ar:'مستشار تجريبي',name_en:'Synthetic advisor',is_active:true} as User]});
let mappings=[{user_id:id,email:'advisor@example.test',enabled:true}];
const inactive = new URLSearchParams(window.location.search).has('inactive');
if (!inactive) installMaqsamPreview(async(path,body)=>{
  if (path==='session') {
    const status={email:'advisor@example.test',incomingEnabled:true,outgoingEnabled:true,state:sessionStorage.getItem('maqsam-preview-agent-state')??'Available'};
    return body ? {url:`${window.location.origin}/maqsam-preview.html?dialer=1`,expiresIn:60,status} : status;
  }
  if (path.startsWith('recording')) {
    if (path.includes('pending')) return {state:'pending'};
    if (path.includes('error')) return {state:'error'};
    return {state:'ready',url:`https://bcarvwvdwybriatohjoz.supabase.co/storage/v1/object/sign/maqsam-recordings/${id}.mp3?token=synthetic`,expiresIn:300};
  }
  if(path==='sync-calls') return {ingested:3,complete:true,errors:[],pendingRecordings:1,recordingFailures:0};
  if(path==='settings') {
    if(body) {const b=body as {userId:string;email:string;enabled:boolean};mappings=[{user_id:b.userId,email:b.email,enabled:b.enabled}];}
    return {context:{user_id:id,is_manager:true,email:'advisor@example.test'},mappings,
      agents:[{email:'advisor@example.test',name:'مستشار تجريبي',active:true,outgoingEnabled:true,incomingEnabled:true},{email:'inactive@example.test',name:'حساب غير نشط · نموذج',active:false,outgoingEnabled:false,incomingEnabled:false}],
      sync:{last_success_at:new Date().toISOString(),last_error:null,page:1}};
  }
  throw new Error('Unknown synthetic endpoint');
});
function SyntheticPhone() {
  const [call,setCall]=useState<'idle'|'ringing'|'answered'>('idle');
  const context=useRef<AudioContext|null>(null);const timer=useRef<ReturnType<typeof setInterval>|null>(null);
  const stop=()=>{if(timer.current)clearInterval(timer.current);timer.current=null;void context.current?.close();context.current=null;};
  useEffect(()=>{sessionStorage.setItem('maqsam-preview-agent-state','Available');return()=>{stop();sessionStorage.removeItem('maqsam-preview-agent-state');};},[]);
  const ring=async()=>{
    stop();context.current=new AudioContext();await context.current.resume();
    const tone=()=>{const audio=context.current;if(!audio||audio.state!=='running')return;const osc=audio.createOscillator();const gain=audio.createGain();gain.gain.value=.04;osc.frequency.value=480;osc.connect(gain);gain.connect(audio.destination);osc.start();osc.stop(audio.currentTime+.3);};
    tone();timer.current=setInterval(tone,1200);setCall('ringing');sessionStorage.setItem('maqsam-preview-agent-state','Available');
  };
  return <div className="alk-sales" style={{padding:24,textAlign:'center',background:'#f7f5fa',minHeight:'100vh'}}><h2>مقسم · هاتف تجريبي</h2><p>معاينة فقط — لا توجد مكالمة حقيقية</p><p style={{fontSize:20,margin:'20px 0'}}>SYNTHETIC · {call==='ringing'?'Incoming call':call==='answered'?'Call answered':'Available'}</p><p dir="ltr" style={{fontSize:26,margin:'20px 0'}}>+966 50 000 0001</p>
    <div style={{width:90,height:90,margin:'24px auto',borderRadius:'50%',background:call==='ringing'?'#b66b3e':'#4c3c70',color:'white',display:'grid',placeItems:'center',fontSize:32}}>☎</div>
    {call==='idle'?<button className="alk-button" onClick={()=>void ring()}>Simulate incoming call</button>:call==='ringing'?<div className="flex justify-center gap-3"><button className="alk-button" onClick={()=>{stop();setCall('answered');sessionStorage.setItem('maqsam-preview-agent-state','Busy');}}>Answer</button><button className="alk-secondary" onClick={()=>{stop();setCall('idle');}}>Decline</button></div>:<button className="alk-secondary" onClick={()=>{stop();setCall('idle');sessionStorage.setItem('maqsam-preview-agent-state','Available');}}>Hang up</button>}
    <p style={{marginTop:18,fontSize:12}}>Real ringing and answering are provided by Maqsam after activation.</p></div>;
}
function Preview(){
  const [page,setPage]=useState('client'); const [language,setLanguage]=useState<'ar'|'en'>('ar'); const isAr=language==='ar';
  if(new URLSearchParams(window.location.search).has('dialer')) return <SyntheticPhone/>;
  if(inactive) return <main className="alk-sales" dir={isAr?'rtl':'ltr'} style={{maxWidth:1080,margin:'auto',padding:24}}><p className="alk-eyebrow">{isAr?'معاينة الواجهة · الربط غير مفعّل':'UI PREVIEW · INTEGRATION OFF'}</p><h1>{isAr?'المبيعات':'Sales'}</h1><button className="alk-secondary" onClick={()=>{const l=isAr?'en':'ar';setLanguage(l);useAppStore.setState({language:l});}}>{isAr?'English':'العربية'}</button><MaqsamWorkspacePanel/><MaqsamSettings/><MaqsamCallButton phone="+966500000001" isAr={isAr}/><MaqsamDock/></main>;
  return <main className="alk-sales" dir={isAr?'rtl':'ltr'} style={{maxWidth:1080,margin:'auto',padding:24,color:'#2b2435'}}><p className="alk-eyebrow">ALKHOYOOL · {isAr?'معاينة ببيانات تجريبية':'SYNTHETIC PREVIEW'}</p><h1 style={{fontSize:28,fontWeight:800,margin:'12px 0'}}>{isAr?'مكالماتك، ضمن شغلك':'Your calls, alongside your work'}</h1><div className="flex flex-wrap gap-2 mb-6"><button className="alk-button" onClick={()=>setPage('client')}>{isAr?'ملف العميل':'Client'}</button><button className="alk-secondary" onClick={()=>setPage('settings')}>{isAr?'إعدادات مقسم':'Maqsam settings'}</button><button className="alk-secondary" onClick={()=>{const l=isAr?'en':'ar';setLanguage(l);useAppStore.setState({language:l});}}>{isAr?'English':'العربية'}</button></div>
    {page==='settings'?<MaqsamSettings/>:<><section className="alk-panel"><div className="flex flex-wrap items-center justify-between gap-4"><div><h2>{isAr?'عبدالله · عميل تجريبي':'Abdullah · Synthetic client'}</h2><p className="maqsam-status" dir="ltr">+966 50 000 0001</p><p>{isAr?'متابعة عرض السعر · مساكن لافندر':'Offer follow-up · Lavender Residences'}</p></div><MaqsamCallButton phone="+966500000001" isAr={isAr}/></div></section><section className="alk-panel" style={{marginTop:20}}><h3>{isAr?'سجل المكالمات':'Call history'}</h3><div className="flex flex-wrap gap-2 my-3"><span className="alk-chip">{isAr?'مقسم':'Maqsam'}</span><span className="alk-chip">{isAr?'مكالمة صادرة · مكتملة':'Outbound · Completed'}</span><span className="alk-chip">03:42</span></div><p style={{marginBottom:12}}>{isAr?'العميل مهتم بشقة من ثلاث غرف، وينتظر تحديث عرض السعر. هذا ملخص تجريبي.':'Client is interested in a three-bedroom apartment and awaits an updated offer. Synthetic summary.'}</p><MaqsamRecording id={id} isAr={isAr}/></section><section className="alk-panel" style={{marginTop:20}}><h3>{isAr?'تسجيلات تحت المتابعة':'Recordings to follow up'}</h3><div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(250px,1fr))',gap:12,marginTop:12}}><MaqsamRecording id="pending" isAr={isAr}/><MaqsamRecording id="error" isAr={isAr}/></div></section></>}
    <MaqsamDock/>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Preview/>);

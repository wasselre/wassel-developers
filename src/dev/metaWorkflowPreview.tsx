import React from 'react';
import {createRoot} from 'react-dom/client';
import {MetaWorkflowPanel,type WorkflowApi} from '../pages/Marketing/StudioMetaWorkflow';
import {workflowSteps,validateSettings,type WorkflowView,type WorkflowPlan} from '../lib/metaConnection/workflow';
import '../pages/Marketing/studio.css';
// A DEV-only component exercise. Synthetic data; no requests or account actions.
if(!import.meta.env.DEV)throw Error('This fixture is development-only.');
const campaignId='00000000-0000-0000-0000-000000000001',contentId='00000000-0000-0000-0000-000000000002';
let view:WorkflowView={plan:null,steps:[],advertisingEnabled:false};
const snapshot=()=>structuredClone(view);
const api:WorkflowApi={
 preview:async id=>`data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="${id==='feed'?1080:1920}" viewBox="0 0 1080 ${id==='feed'?1080:1920}"><rect width="1080" height="1920" fill="#4c3c70"/><text x="540" y="500" text-anchor="middle" fill="white" font-family="Arial" font-size="85">DEV QA</text><text x="540" y="600" text-anchor="middle" fill="#ddd" font-family="Arial" font-size="35">${id==='feed'?'1080 x 1080':'1080 x 1920'}</text></svg>`)}`,
 load:async()=>snapshot(),options:async()=>({forms:[],cities:[],formsError:'Synthetic fixture — no external requests.'}),
 prepare:async(_id,settings,ids)=>{
  validateSettings(settings,'traffic');if(!ids.includes(contentId))throw Error('Select the approved content.');
  const file=(variant:'feed'|'vertical')=>({fileId:variant,assetId:variant,bucket:'synthetic',path:variant,kind:'image' as const,mime:'image/png',bytes:250000,width:1080,height:variant==='feed'?1080:1920,sha256:'synthetic',warnings:[variant==='feed'?'Review feed legibility.':'Review top/bottom safe areas.']});
  const plan:WorkflowPlan={campaignId,campaignName:'Paused QA',metaCampaignId:'123',objective:'traffic',settings,content:[{id:contentId,title:'التصميم المعتمد للحملة',revision:1,caption:'محتوى تجريبي معتمد لفحص واجهة الإعلانات.',approval:{round:1},media:{feed:[file('feed')],vertical:[file('vertical')]}}]};
  view={plan,steps:workflowSteps(plan).map(x=>({...x,state:'pending'})),advertisingEnabled:false};return snapshot();
 },
 run:async(_id,key)=>{await new Promise(r=>setTimeout(r,120));const step=view.steps.find(x=>x.key===key)!;if(step.depends.some(x=>view.steps.find(s=>s.key===x)?.state!=='created'))throw Error('Dependency pending.');step.state='created';step.providerId=String(1000+view.steps.indexOf(step));return snapshot();},
};
function Preview(){const [ar,setAr]=React.useState(true);return <main className="alk-marketing" dir={ar?'rtl':'ltr'} style={{maxWidth:1050,margin:'30px auto',padding:24,fontFamily:'Arial',background:'#f5f2ee'}}><div className="alk-header"><div><span className="alk-eyebrow">ALKHOYOOL · DEV QA</span><h1>{ar?'الإعلانات المدفوعة':'Paid advertising'}</h1><p>{ar?'بيانات تجريبية — لا اتصال بالحساب':'Synthetic data — no account requests'}</p></div><button className="alk-btn" onClick={()=>setAr(!ar)}>العربية / English</button></div><MetaWorkflowPanel campaignId={campaignId} objective="traffic" dailyBudget={100} destination="website" url="https://www.instagram.com/alkhoyool_ar/" items={[{id:contentId,title:'التصميم المعتمد للحملة',approved:true},{id:'draft',title:'تصميم ينتظر الاعتماد',approved:false}]} ar={ar} api={api}/></main>;}
createRoot(document.getElementById('root')!).render(<Preview/>);

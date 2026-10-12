import { useMemo,useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ReportingSections } from '@/pages/Sales/SalesReportingDashboard';
import { CallsSection } from '@/pages/Sales/dashboard/SalesDashboard';
import { readCall } from '@/pages/Sales/dashboard/callMetrics';
import { ReportPanel } from '@/pages/Sales/whatsappReports/WhatsAppReports';
import type { Evidence,Report,ReportApi } from '@/lib/whatsappReports/types';
import type { AppRecord } from '@/types';
import '@/index.css';
if(!import.meta.env.DEV)throw Error('Synthetic preview is development-only');
const sample:Report={from:'2026-10-01',to:'2026-10-07',generated_at:'2026-10-07T12:00:00Z',
  history:{first_at:'2024-07-21T08:28:34Z',last_at:'2026-10-07T10:19:21Z',last_import_at:'2026-10-07T15:00:00Z',cutoff:'2026-10-07T15:00:00Z',complete:true},
  clients:{total:65,new:18,returning:47,broadcast:41,organic:24,organic_new:9,organic_returning:15},
  topics:[{topic:'projects',clients:40},{topic:'availability',clients:28},{topic:'sales',clients:25},{topic:'price',clients:21},{topic:'visit',clients:14},{topic:'finance',clients:9},{topic:'maintenance',clients:3},{topic:'other',clients:8}],
  projects:[{project:'الخيول 58',clients:24},{project:'الخيول 70',clients:16},{project:'سكينة',clients:10},{project:'أبتاون لايت',clients:7}],
  requests:{clients:25,answered:12,waiting:13,average_seconds:600,median_seconds:480}};
function Preview(){
  const [ar,setAr]=useState(false),[scenario,setScenario]=useState('normal');
  const api=useMemo<ReportApi>(()=>({
    report:async query=>{
      if(scenario==='error')throw Error('REPORT_UNAVAILABLE');
      if(scenario==='not-installed')throw Error('REPORT_NOT_INSTALLED');
      return {...sample,...query,history:{...sample.history,complete:scenario!=='incomplete'},
        ...(scenario==='empty'?{clients:{total:0,new:0,returning:0,broadcast:0,organic:0,organic_new:0,organic_returning:0},topics:[],projects:[],
          requests:{clients:0,answered:0,waiting:0,average_seconds:null,median_seconds:null}}:{})};
    },
    evidence:async(_query,filter,offset)=>{
      let total=filter.cohort?(filter.cohort==='replied'?12:13):filter.topic?sample.topics.find(t=>t.topic===filter.topic)?.clients??0:filter.project?sample.projects.find(p=>p.project===filter.project)?.clients??0:filter.clients&&filter.clients!=='all'?sample.clients[filter.clients]:65;
      if(scenario==='empty')total=0;
      if(scenario==='changed')total++;
      const request=filter.cohort||filter.topic==='sales';
      const rows:Evidence[]=Array.from({length:Math.max(0,Math.min(50,total-offset))},(_,i)=>({
        contact_id:String(i+offset+1),display_name:`${ar?'عميل تجريبي':'Sample contact'} ${i+offset+1}`,
        phone:null,source_message_id:`sample-${i+offset}`,occurred_at:'2026-10-07T10:00:00Z',
        direction:'in',kind:'text',author:null,text:request?'التحدث مع المبيعات':ar?'كم سعر الوحدة في مشروع الخيول 58؟':'What is the price of a unit in Alkhoyool 58?',source_error:null,
        ...(filter.cohort?{first_inbound_at:'2026-10-07T10:00:00Z',reply_at:filter.cohort==='replied'?'2026-10-07T10:10:00Z':null,
          reply_author:filter.cohort==='replied'?'Sample salesperson':null,reply_text:filter.cohort==='replied'?(ar?'أهلًا، معك موظف المبيعات، كيف أقدر أساعدك؟':'Hello, this is your salesperson. How can I help?'):null,delay_seconds:filter.cohort==='replied'?600:null}:{})}));
      return {total,rows};
    }
  }),[scenario,ar]);
  const records:AppRecord[]=Array.from({length:15},(_,i)=>({id:`sample-call-${i}`,model_id:'sample',created_at:'2026-10-07T10:00:00Z',updated_at:'2026-10-07T10:00:00Z',data:{call_time:'2026-10-07T10:00:00Z',direction:'inbound',maqsam_handling_seconds:i<6?90:0,maqsam_ringing_seconds:5,maqsam_waiting_seconds:15,maqsam_state:i<6?'serviced':'abandoned',customer_phone:'966500000000',maqsam_agents:'Sample agent'}}));
  return <BrowserRouter><main dir={ar?'rtl':'ltr'} className="max-w-[1440px] mx-auto p-3 sm:p-6"><div className="flex flex-wrap gap-3 items-center bg-amber-50 text-sm p-3 rounded-xl"><strong>Synthetic preview · no customer data or database writes</strong><button className="border px-3 py-1 rounded-lg" onClick={()=>setAr(v=>!v)}>{ar?'English':'العربية'}</button><label>Test scenario <select aria-label="Test scenario" value={scenario} onChange={e=>setScenario(e.target.value)} className="border rounded-lg p-1"><option value="normal">Normal</option><option value="empty">Empty</option><option value="incomplete">Incomplete</option><option value="error">Error</option><option value="not-installed">Not installed</option><option value="changed">History changed</option></select></label></div><ReportingSections isAr={ar} calls={<CallsSection calls={records.map(r=>readCall(r))} loadedAt={Date.parse('2026-10-07T12:00:00Z')} isAr={ar} userId="synthetic-whatsapp-report" visibleFields={new Set(Object.keys(records[0]!.data))}/>} whatsapp={<ReportPanel isAr={ar} api={api}/>} /></main></BrowserRouter>;
}
// Vite can reevaluate this entry while editing the preview; retain its React root.
const previewRoot:ReturnType<typeof createRoot>=import.meta.hot?.data.previewRoot??createRoot(document.getElementById('root')!);
previewRoot.render(<Preview/>);
import.meta.hot?.dispose(data=>{data.previewRoot=previewRoot;});

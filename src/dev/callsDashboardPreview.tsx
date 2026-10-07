import { useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { CallsSection } from '@/pages/Sales/dashboard/SalesDashboard';
import { readCall, visibleCallRecord } from '@/pages/Sales/dashboard/callMetrics';
import type { AppRecord } from '@/types';
import '@/index.css';

if (!import.meta.env.DEV) throw new Error('Synthetic preview is development-only');
const groups = [['serviced',284,true],['abandoned',261,true],['dropped',115,true],['out_of_hours',67,true],['serviced',19,false],['abandoned',178,false],['dropped',74,false],['out_of_hours',143,false]] as const;
let sequence=0;
const record=(state:string,within:boolean,direction='inbound',i=0):AppRecord=>({
  id:`00000000-0000-4000-8000-${String(++sequence).padStart(12,'0')}`,
  model_id:'synthetic-calls',
  created_at:'2026-10-07T12:00:00Z',updated_at:'2026-10-07T12:00:00Z',
  data:{maqsam_call_id:`preview-${sequence}`,call_time:`2026-10-06T${within?'10':'14'}:${String(i%60).padStart(2,'0')}:00Z`,direction,maqsam_state:state,status:['serviced','completed'].includes(state)?'completed':['abandoned','out_of_hours'].includes(state)?'missed':'no_answer',
    maqsam_caller:`+96650000${String(sequence%683).padStart(4,'0')}`,maqsam_callee:`+96650000${String(sequence%683).padStart(4,'0')}`,
    maqsam_agents:i%3===0?'Sample Agent · sample@example.invalid':'',
    maqsam_waiting_seconds:state==='abandoned'?(within&&i<77?60:25):state==='serviced'?20:null,
    maqsam_handling_seconds:state==='serviced'&&within&&i===0?0:['serviced','completed'].includes(state)?90:null,
    maqsam_ringing_seconds:state==='abandoned'&&i<(within?23:3)?0:['serviced','completed','abandoned','no_answer','busy'].includes(state)?4:0,duration_seconds:120,
    maqsam_recording_status:['serviced','completed'].includes(state)?'ready':'unavailable',
    sentiment:i%5===0?'positive':'',ai_summary:'Synthetic preview call; no customer data.',transcription_text:'Synthetic call only.'},
});
const records=groups.flatMap(([state,n,within])=>Array.from({length:n},(_,i)=>record(state,within,'inbound',i)));
for(const [state,n] of [['completed',68],['no_answer',56],['busy',27],['failed',1]]as const) for(let i=0;i<n;i++)records.push(record(state,true,'outbound',i));
const allFields=new Set(Object.keys(records[0]!.data));
function Preview(){
  const [ar,setAr]=useState(false),[hideTiming,setHideTiming]=useState(false),[hideReasons,setHideReasons]=useState(false);
  const fields=new Set([...allFields].filter(k=>(!hideTiming||!['maqsam_waiting_seconds','maqsam_handling_seconds'].includes(k))&&(!hideReasons||k!=='maqsam_state')));
  const calls=records.map(r=>readCall(visibleCallRecord(r,fields)));
  return <BrowserRouter><main dir={ar?'rtl':'ltr'} className="max-w-[1440px] mx-auto p-3 sm:p-6 space-y-5">
    <div className="flex flex-wrap gap-3 items-center bg-amber-50 p-3 rounded-xl text-sm"><strong>Synthetic preview · no database writes or provider requests</strong><button className="rounded-lg border px-3 py-1" onClick={()=>setAr(a=>!a)}>{ar?'English':'العربية'}</button><button className="rounded-lg border px-3 py-1" onClick={()=>setHideTiming(h=>!h)}>{hideTiming?'Show timing fields':'Hide timing fields'}</button><button className="rounded-lg border px-3 py-1" onClick={()=>setHideReasons(h=>!h)}>{hideReasons?'Show detailed outcomes':'Hide detailed outcomes'}</button></div>
    <h1 className="text-2xl font-bold text-chocolate">{ar?'لوحة المبيعات وخدمة العملاء':'Sales & Customer Service Dashboard'}</h1>
    <section className="rounded-2xl border border-sand/50 bg-cream/30 p-3 sm:p-6 space-y-5"><h2 className="font-bold text-xl text-chocolate">{ar?'المكالمات':'Calls'}</h2><CallsSection calls={calls} loadedAt={Date.parse('2026-10-07T12:00:00Z')} isAr={ar} userId="synthetic-hours-preview" visibleFields={fields}/></section>
  </main></BrowserRouter>;
}
const previewRoot:Root=import.meta.hot?.data.root??createRoot(document.getElementById('root')!);
if(import.meta.hot)import.meta.hot.data.root=previewRoot;
previewRoot.render(<Preview/>);

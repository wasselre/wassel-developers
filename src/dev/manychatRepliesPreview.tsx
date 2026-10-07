import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import ManyChatReplyComposer from '@/pages/Chats/components/ManyChatReplyComposer';
import type { ReplyIntent, ReplyReceipt } from '@/lib/manychatReplies/client';
import '@/index.css';
if(!import.meta.env.DEV)throw new Error('Reply preview is development-only.');
function Preview(){
  const [ar,setAr]=useState(true),[contact,setContact]=useState('101'),[scenario,setScenario]=useState('normal');
  const [recorded,setRecorded]=useState<ReplyReceipt[]>([]),[requests,setRequests]=useState(0);
  const api=useMemo(()=>{
    const rows:ReplyReceipt[]=[];
    if(scenario==='uncertain')rows.push({request_id:'10000000-0000-4000-8000-000000000001',contact_id:'101',text_content:'رد تجريبي سابق · Sample previous reply',state:'uncertain',error_code:'acknowledgement_unknown',source_event_id:null,source_message_id:null,created_at:new Date().toISOString()});
    return {
      replyContext:async(id:string)=>({accountId:'1569714',contactId:id,phone:id==='101'?'966500000001':'966500000002',windowUntil:Date.now()/1000+(scenario==='closed'?-1:3600),windowOpen:scenario!=='closed',enabled:scenario!=='disabled',workerReady:scenario!=='offline'}),
      recentReplies:async(id:string)=>rows.filter(row=>row.contact_id===id),
      enqueueReply:async(intent:ReplyIntent)=>{
        if(scenario==='slow')await new Promise(resolve=>window.setTimeout(resolve,1500));
        let row=rows.find(row=>row.request_id===intent.requestId);
        if(!row){row={request_id:intent.requestId,contact_id:intent.contactId,text_content:intent.text,state:'queued',error_code:null,source_event_id:null,source_message_id:null,created_at:new Date().toISOString()};rows.unshift(row);setRequests(value=>value+1);
          const queued=row;window.setTimeout(()=>{
            if(scenario==='blocked'){queued.state='blocked';queued.error_code='window_closed';}
            else{queued.state='confirmed';queued.source_event_id='sample-'+queued.request_id;queued.source_message_id='wamid.sample-'+queued.request_id;}
          },1200);
        }
        if(scenario==='lost')throw new Error('queue_unavailable');
        return {requestId:intent.requestId,state:row.state};
      },
    };
  },[scenario]);
  return <div className="h-dvh flex flex-col bg-cream" dir={ar?'rtl':'ltr'}>
    <header className="p-3 flex flex-wrap gap-4 items-center text-xs bg-white border-b border-sand/30">
      <img src="/assets/alkhoyool-logo-full.png" className="h-9" alt="Alkhoyool"/><span>LOCAL PREVIEW · SYNTHETIC ONLY</span>
      <span role="status" aria-label="Sample send requests">{ar?'طلبات إرسال تجريبية':'Sample send requests'}: {requests}</span>
      <button type="button" onClick={()=>setAr(v=>!v)} className="ms-auto underline">العربية / English</button>
      <select aria-label="Test scenario" value={scenario} onChange={event=>{setScenario(event.target.value);setRecorded([]);setRequests(0);}} className="rounded border p-1">
        <option value="normal">Normal reply</option><option value="slow">Slow queue acknowledgement</option><option value="blocked">Blocked after queue</option><option value="lost">Lost queue acknowledgement</option><option value="closed">Closed reply window</option><option value="offline">Worker offline</option><option value="disabled">Not activated</option><option value="uncertain">Uncertain send</option>
      </select>
    </header>
    <div className="flex flex-col md:flex-row flex-1 min-h-0 p-3 md:p-6 gap-3 md:gap-4">
      <aside className="md:w-56 shrink-0 rounded-xl bg-white p-3 flex md:flex-col gap-2">
        {['101','102'].map(id=><button type="button" key={id} onClick={()=>setContact(id)} aria-pressed={contact===id} className={`flex-1 md:flex-none w-full p-3 rounded-lg text-sm ${contact===id?'bg-copper text-white':'bg-sand/10'}`}>{ar?(id==='101'?'عميل تجريبي أ':'عميل تجريبي ب'):(id==='101'?'Sample contact A':'Sample contact B')}</button>)}
      </aside>
      <main className="flex-1 min-w-0 min-h-0 flex flex-col rounded-xl bg-white overflow-hidden">
        <div className="p-4 border-b border-sand/20"><strong>{ar?'واتساب الرقم الموحد':'Unified number WhatsApp'}</strong><p className="text-xs mt-1 text-charcoal/50">{ar?'المحادثة التجريبية':'Sample conversation'} {contact}</p></div>
        <div className="flex-1 overflow-y-auto p-4 space-y-3"><div className="max-w-[85%] bg-sand/10 rounded-xl p-3 text-sm">{ar?'أرغب بمعرفة تفاصيل المشروع.':'I would like the project details.'}</div>
          {recorded.filter(row=>row.contact_id===contact).map(row=><div key={row.request_id} className="ms-auto max-w-[85%] bg-copper/10 rounded-xl p-3 text-sm whitespace-pre-wrap break-words" dir="auto">{row.text_content}<p className="text-xs text-charcoal/70 mt-1">{ar?'رسالة تجريبية مؤكدة':'Confirmed sample message'}</p></div>)}
        </div>
        <ManyChatReplyComposer key={scenario} accountId="1569714" contactId={contact} isAr={ar} api={api}
          mirroredEventIds={recorded.filter(row=>row.contact_id===contact).map(row=>row.source_event_id!).filter(Boolean)}
          onRecorded={row=>setRecorded(previous=>previous.some(item=>item.request_id===row.request_id)?previous:[...previous,row])}/>
      </main>
    </div>
  </div>;
}
const root=createRoot(document.getElementById('root')!);
root.render(<React.StrictMode><Preview/></React.StrictMode>);
if(import.meta.hot)import.meta.hot.dispose(()=>root.unmount());

import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import ManyChatReplyComposer from '@/pages/Chats/components/ManyChatReplyComposer';
import type { ReplyIntent, ReplyReceipt } from '@/lib/manychatReplies/client';
import '@/index.css';
if(!import.meta.env.DEV)throw new Error('Reply preview is development-only.');
function Preview(){
  const [ar,setAr]=useState(true),[contact,setContact]=useState('101'),[scenario,setScenario]=useState('normal');
  const [recorded,setRecorded]=useState<ReplyReceipt[]>([]);
  const api=useMemo(()=>{
    const rows:ReplyReceipt[]=[];
    if(scenario==='uncertain')rows.push({request_id:'10000000-0000-4000-8000-000000000001',contact_id:'101',text_content:'رد تجريبي سابق · Sample previous reply',state:'uncertain',error_code:'acknowledgement_unknown',source_event_id:null,source_message_id:null,created_at:new Date().toISOString()});
    return {
      replyContext:async(id:string)=>({accountId:'1569714',contactId:id,phone:id==='101'?'966500000001':'966500000002',windowUntil:Date.now()/1000+(scenario==='closed'?-1:3600),windowOpen:scenario!=='closed',enabled:scenario!=='disabled',workerReady:scenario!=='offline'}),
      recentReplies:async(id:string)=>rows.filter(row=>row.contact_id===id),
      enqueueReply:async(intent:ReplyIntent)=>{
        let row=rows.find(row=>row.request_id===intent.requestId);
        if(!row){row={request_id:intent.requestId,contact_id:intent.contactId,text_content:intent.text,state:'queued',error_code:null,source_event_id:null,source_message_id:null,created_at:new Date().toISOString()};rows.unshift(row);
          const queued=row;window.setTimeout(()=>{queued.state='confirmed';queued.source_event_id='sample-'+queued.request_id;queued.source_message_id='wamid.sample-'+queued.request_id;},1200);
        }
        if(scenario==='lost')throw new Error('queue_unavailable');
        return {requestId:intent.requestId,state:row.state};
      },
    };
  },[scenario]);
  return <div className="h-screen flex flex-col bg-cream" dir={ar?'rtl':'ltr'}>
    <header className="p-3 flex flex-wrap gap-4 items-center text-xs bg-white border-b border-sand/30">
      <img src="/assets/alkhoyool-logo-full.png" className="h-9" alt="Alkhoyool"/><span>LOCAL PREVIEW · SYNTHETIC ONLY</span>
      <button onClick={()=>setAr(v=>!v)} className="ms-auto underline">العربية / English</button>
      <select aria-label="Test scenario" value={scenario} onChange={event=>{setScenario(event.target.value);setRecorded([]);}} className="rounded border p-1">
        <option value="normal">Normal reply</option><option value="lost">Lost queue acknowledgement</option><option value="closed">Closed reply window</option><option value="offline">Worker offline</option><option value="disabled">Not activated</option><option value="uncertain">Uncertain send</option>
      </select>
    </header>
    <div className="flex flex-1 min-h-0 p-3 md:p-6 gap-4">
      <aside className="w-28 md:w-56 shrink-0 rounded-xl bg-white p-3 space-y-2">
        {['101','102'].map(id=><button key={id} onClick={()=>setContact(id)} className={`w-full p-3 rounded-lg text-sm ${contact===id?'bg-primary text-white':'bg-sand/10'}`}>{ar?(id==='101'?'عميل تجريبي أ':'عميل تجريبي ب'):(id==='101'?'Sample contact A':'Sample contact B')}</button>)}
      </aside>
      <main className="flex-1 min-w-0 flex flex-col rounded-xl bg-white overflow-hidden">
        <div className="p-4 border-b border-sand/20"><strong>{ar?'واتساب الرقم الموحد':'Unified number WhatsApp'}</strong><p className="text-xs mt-1 text-charcoal/50">{ar?'المحادثة التجريبية':'Sample conversation'} {contact}</p></div>
        <div className="flex-1 overflow-y-auto p-4 space-y-3"><div className="max-w-[85%] bg-sand/10 rounded-xl p-3 text-sm">{ar?'أرغب بمعرفة تفاصيل المشروع.':'I would like the project details.'}</div>
          {recorded.filter(row=>row.contact_id===contact).map(row=><div key={row.request_id} className="ms-auto max-w-[85%] bg-primary/10 rounded-xl p-3 text-sm whitespace-pre-wrap" dir="auto">{row.text_content}<p className="text-xs text-charcoal/50 mt-1">{ar?'رسالة تجريبية مؤكدة':'Confirmed sample message'}</p></div>)}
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

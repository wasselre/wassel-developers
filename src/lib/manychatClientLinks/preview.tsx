import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@/index.css';
import ClientUnifiedHistory from '@/pages/Clients/components/ClientUnifiedHistory';
import WhatsAppSourceTabs from '@/pages/Chats/components/WhatsAppSourceTabs';
import type { MirrorContact, MirrorItem } from '@/lib/manychatMirror/client';
import type { clientHistoryApi } from './client';

const clientIds = ['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003'];
const contacts: MirrorContact[] = [0,1].map(i=>({account_id:'1569714',contact_id:String(100+i),display_name:`Sample contact ${i?'B':'A'}`,phone:null,whatsapp_id:`96650000000${i}`,profile:{tags:[{name:'Synthetic tag'}],fields:[{caption:'Interest',value:'Synthetic project'}]},history_complete:true,last_activity_at:'2026-10-07T12:00:00Z'}));
const items: MirrorItem[] = Array.from({length:65},(_,i)=>({contact_id:'100',channel:'whatsapp',source_key:String(i).padStart(64,'0'),item_kind:'message',direction:i%2?'out':'in',sort_id:i+1,part_index:0,occurred_at:new Date(Date.UTC(2026,9,7,8,i)).toISOString(),text_content:i%2?'Thank you. Your visit is confirmed.':'Can I arrange a project visit?',payload:{kind:'text'}}));
items.push({...items[0]!,contact_id:'101',source_key:'f'.repeat(64),text_content:'Conversation B belongs only to client B.'});
function fixtureApi(index:number): ReturnType<typeof clientHistoryApi> {
  const contact=contacts[index];
  return {
    listMirrorContacts:async (offset=0,search='')=>contact&&offset===0&&`${contact.display_name} ${contact.whatsapp_id}`.toLowerCase().includes(search.toLowerCase())?[contact]:[],
    readMirrorSync:async()=>({state:'ready',last_successful_at:'2026-10-07T12:00:00Z',conversations_discovered:contact?1:0,conversations_completed:contact?1:0,unique_messages:0}),
    readMirrorItems:async (id,cursor)=>{
      if(id!==contact?.contact_id) throw new Error('Unlinked fixture contact');
      const rows=items.filter(m=>m.contact_id===id&&(!cursor||m.sort_id<cursor.sortId)).sort((a,b)=>b.sort_id-a.sort_id);
      const page=rows.slice(0,60),last=page[page.length-1];
      return {items:page,next:rows.length>60&&last?{sortId:last.sort_id,partIndex:last.part_index,sourceKey:last.source_key}:undefined};
    },
  };
}
function Preview(){
  const [index,setIndex]=useState(0),[ar,setAr]=useState(false),[unified,setUnified]=useState(true);
  const api=useMemo(()=>fixtureApi(index),[index]);
  return <div className="min-h-screen bg-cream p-4 md:p-8" dir={ar?'rtl':'ltr'}>
    <header className="flex flex-wrap gap-4 items-center"><img src="/assets/alkhoyool-logo-full.png" alt="Alkhoyool" className="h-12"/><span className="text-xs">LOCAL PREVIEW · SYNTHETIC DATA</span><button className="ms-auto underline" onClick={()=>setAr(v=>!v)}>العربية / English</button></header>
    <div className="flex flex-wrap gap-3 mt-6">{clientIds.map((id,i)=><button key={id} className={`px-4 py-2 rounded-xl ${index===i?'bg-copper text-white':'bg-white'}`} onClick={()=>setIndex(i)}>{i===2?'Unmatched client':`Client ${i?'B':'A'}`}</button>)}</div>
    <h1 className="text-2xl font-bold mt-6 mb-1">{ar?'ملف العميل':'Client profile'} · {index===2?'Unmatched':index?'B':'A'}</h1>
    <p className="text-sm text-charcoal/60 mb-4">{ar?'الأنشطة ← واتساب':'Activity → WhatsApp'}</p>
    <div className="card"><WhatsAppSourceTabs unified={unified} isAr={ar} onChange={setUnified}/>
      {unified?<ClientUnifiedHistory clientId={clientIds[index]!} isAr={ar} api={api}/>:<div className="p-12 text-center text-charcoal/60">{ar?'لا توجد محادثات للرقم الحالي · نموذج':'No current-number conversations · Sample'}</div>}
    </div>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Preview/>);

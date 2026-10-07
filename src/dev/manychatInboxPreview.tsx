import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import ManyChatMirror from '@/pages/Chats/components/ManyChatMirror';
import { SEED_MODELS } from '@/data/seedModels';
import { useAppStore } from '@/stores/appStore';
import type { InboxApi, InboxContext, InboxContact } from '@/lib/manychatInbox/client';
import type { AppRecord } from '@/types';
import type { MirrorItem } from '@/lib/manychatMirror/client';
import '@/index.css';
import '@/lib/i18n';
if (!import.meta.env.DEV) throw new Error('Synthetic development preview only');
const model = SEED_MODELS.find(m => m.name === 'clients')!;
const record = (suffix: string, name: string, phone: string): AppRecord => ({ id:'10000000-0000-4000-8000-00000000000'+suffix, model_id:model.id, data:{client_name:name,phone_number:phone,client_code:'DEMO-'+suffix,preferred_unit_type:['شقة'],budget:{min:700000,max:950000},preferred_bedrooms:{min:3,max:4},preferred_area:{min:150,max:200},notes:'Synthetic client — no real data.'}, created_at:'2026-10-01T08:00:00Z', updated_at:'2026-10-01T08:00:00Z' });
const clients=[record('1','نورة — عميل تجريبي','966500000001'),record('2','خالد — عميل تجريبي','966500000002')];
useAppStore.setState({ models:SEED_MODELS, records:{[model.id]:clients}, language:'ar',currentUserId:'preview-admin',users:[{id:'preview-admin',name_ar:'معاينة',name_en:'Preview',email:'preview@example.test',profile_id:'preview-profile',role_assignments:[],is_active:true,created_at:'2026-10-01T08:00:00Z',updated_at:'2026-10-01T08:00:00Z'}],profiles:[{id:'preview-profile',label_ar:'معاينة',label_en:'Preview',model_permissions:[],is_system:false,is_admin:true,created_at:'2026-10-01T08:00:00Z',updated_at:'2026-10-01T08:00:00Z'}] });
function Preview() {
  const [ar,setAr]=useState(true),[requests,setRequests]=useState(0),[fail,setFail]=useState(false);
  const state=useMemo(() => {
    const contacts:InboxContact[]=['1','2','3'].map((id,i)=>({account_id:'1569714',contact_id:id,display_name:i===2?'رقم غير مرتبط':clients[i]!.data.client_name as string,phone:'96650000000'+id,whatsapp_id:'96650000000'+id,profile:{tags:[{name:'مهتم'}],fields:[{caption:'المشروع',value:'مشروع تجريبي'}]},last_activity_at:'2026-10-07T13:00:00Z',history_complete:true,inbox_state:'open',client_id:i<2?clients[i]!.id:null,client_name:i<2?clients[i]!.data.client_name as string:null}));
    const contexts=new Map(contacts.map(c=>[c.contact_id,{contactId:c.contact_id,state:'open',revision:0,client:clients.find(r=>r.id===c.client_id)??null} as InboxContext]));
    const items:MirrorItem[]=contacts.map(c=>({contact_id:c.contact_id,channel:'whatsapp',source_key:c.contact_id.repeat(64),item_kind:'message',direction:'in',sort_id:10,part_index:0,occurred_at:'2026-10-07T13:00:00Z',text_content:'مرحبًا، أريد معرفة الوحدات المتاحة. · Synthetic message',payload:{}}));
    return {contacts,contexts,items};
  },[]);
  const api=useMemo(()=>({listMirrorContacts:async()=>state.contacts,readMirrorSync:async()=>({state:'ready' as const,last_successful_at:'2026-10-07T13:00:00Z',conversations_discovered:3,conversations_completed:3,unique_messages:3}),readMirrorItems:async(id:string)=>({items:state.items.filter(i=>i.contact_id===id)})}),[state]);
  const inbox=useMemo<InboxApi>(()=>({
    list:async(_offset,search,status,kind)=>state.contacts.map(c=>({...c,inbox_state:state.contexts.get(c.contact_id)!.state,client_id:state.contexts.get(c.contact_id)!.client?.id??null,client_name:state.contexts.get(c.contact_id)!.client?.data.client_name as string??null})).filter(c=>(status==='all'||c.inbox_state===status)&&(kind==='all'||kind==='clients'&&c.client_id!==null||kind==='other'&&c.client_id===null)&&(!search||c.display_name.includes(search)||c.phone?.includes(search))),
    context:async id=>({...state.contexts.get(id)!}),
    setState:async(id,next,revision)=>{setRequests(n=>n+1);if(fail)throw new Error('inbox_unavailable');const context=state.contexts.get(id)!;if(revision!==context.revision)throw new Error('inbox_conflict');context.state=next;context.revision++;return {...context};},
    link:async(id,client,expected)=>{setRequests(n=>n+1);if(fail)throw new Error('inbox_unavailable');const context=state.contexts.get(id)!;if((context.client?.id??null)!==expected)throw new Error('inbox_conflict');context.client=clients.find(r=>r.id===client)??null;return {...context};},
  }),[state,fail]);
  const reply=useMemo(()=>({replyContext:async(id:string)=>({accountId:'1569714',contactId:id,phone:'96650000000'+id,windowOpen:true,windowUntil:Date.now()/1000+86400,enabled:false,workerReady:false}),recentReplies:async()=>[],enqueueReply:async()=>{throw new Error('disabled');}}),[]);
  return <BrowserRouter><div className="h-dvh p-2 md:p-5 flex flex-col bg-cream gap-3"><div className="flex flex-wrap gap-4 items-center text-sm"><strong>معاينة تجريبية · Synthetic preview</strong><button type="button" onClick={()=>{setAr(v=>!v);useAppStore.setState({language:ar?'en':'ar'});}}>{ar?'English':'عربي'}</button><label><input type="checkbox" checked={fail} onChange={e=>setFail(e.target.checked)}/> Fail next save</label><span>Changes: {requests}</span><button type="button" onClick={()=>{state.contexts.get('1')!.state='open';state.items.push({...state.items[0]!,source_key:'f'.repeat(64),sort_id:20,text_content:'New incoming customer message — synthetic'});}}>Incoming message</button></div><div className="bg-white rounded-2xl border border-sand/30 flex-1 min-h-0 flex overflow-hidden"><ManyChatMirror isAr={ar} api={api} inbox={inbox} replyApi={reply}/></div></div></BrowserRouter>;
}
const root=createRoot(document.getElementById('root')!);root.render(<React.StrictMode><Preview/></React.StrictMode>);
if(import.meta.hot)import.meta.hot.dispose(()=>root.unmount());

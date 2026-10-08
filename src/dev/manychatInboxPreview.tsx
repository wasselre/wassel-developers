import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import ManyChatMirror from '@/pages/Chats/components/ManyChatMirror';
import { SEED_MODELS } from '@/data/seedModels';
import { useAppStore } from '@/stores/appStore';
import type { InboxApi, InboxContext, InboxContact } from '@/lib/manychatInbox/client';
import type { AppRecord } from '@/types';
import type { MirrorCursor, MirrorItem } from '@/lib/manychatMirror/client';
import type { ReplyIntent, ReplyReceipt } from '@/lib/manychatReplies/client';
import '@/index.css';
import '@/lib/i18n';
if (!import.meta.env.DEV) throw new Error('Synthetic development preview only');
const model = SEED_MODELS.find(m => m.name === 'clients')!;
const record = (suffix: string, name: string, phone: string): AppRecord => ({ id:'10000000-0000-4000-8000-00000000000'+suffix, model_id:model.id, data:{client_name:name,phone_number:phone,client_code:'DEMO-'+suffix,preferred_unit_type:['شقة'],budget:{min:700000,max:950000},preferred_bedrooms:{min:3,max:4},preferred_area:{min:150,max:200},notes:'Synthetic client — no real data.'}, created_at:'2026-10-01T08:00:00Z', updated_at:'2026-10-01T08:00:00Z' });
const clients=[record('1','نورة — عميل تجريبي','966500000001'),record('2','خالد — عميل تجريبي','966500000002')];
if (window.location.pathname === '/manychat-inbox-preview.html') useAppStore.setState({ models:SEED_MODELS, records:{[model.id]:clients}, language:'ar',currentUserId:'preview-admin',users:[{id:'preview-admin',name_ar:'معاينة',name_en:'Preview',email:'preview@example.test',profile_id:'preview-profile',role_assignments:[],is_active:true,created_at:'2026-10-01T08:00:00Z',updated_at:'2026-10-01T08:00:00Z'}],profiles:[{id:'preview-profile',label_ar:'معاينة',label_en:'Preview',model_permissions:[],is_system:false,is_admin:true,created_at:'2026-10-01T08:00:00Z',updated_at:'2026-10-01T08:00:00Z'}] });
export function Preview({ bare = false }: { bare?: boolean } = {}) {
  const [ar,setAr]=useState(true),[requests,setRequests]=useState(0),[fail,setFail]=useState(false);
  const [windowClosed,setWindowClosed]=useState(false),[sends,setSends]=useState(0),[embedded,setEmbedded]=useState(true);
  const state=useMemo(() => {
    const contacts:InboxContact[]=Array.from({length:135},(_,i)=>{
      const id=String(i+1), at=new Date(Date.UTC(2026,9,8,6)-i*3600000).toISOString();
      return {account_id:'1569714',contact_id:id,display_name:i<2?clients[i]!.data.client_name as string:`جهة اتصال تجريبية ${i+1}`,phone:'9665'+String(i+1).padStart(8,'0'),whatsapp_id:'9665'+String(i+1).padStart(8,'0'),profile:{tags:[{name:'مهتم'}],fields:[{caption:'المشروع',value:'مشروع تجريبي'}]},last_activity_at:at,history_complete:true,inbox_state:'open',client_id:i<2?clients[i]!.id:null,client_name:i<2?clients[i]!.data.client_name as string:null,last_message:{text:i===0?'ممتاز، هل يمكن ترتيب زيارة للشقة غدًا؟':i===1?'سأرسل لك التفاصيل الآن.':`أرغب بمعرفة تفاصيل المشروع — محادثة ${i+1}`,at,direction:i%2?'out':'in',kind:'text'}};
    });
    const contexts=new Map(contacts.map(c=>[c.contact_id,{contactId:c.contact_id,state:'open',revision:0,client:clients.find(r=>r.id===c.client_id)??null} as InboxContext]));
    const items:MirrorItem[]=contacts.flatMap(c=>Array.from({length:125},(_,i)=>({contact_id:c.contact_id,channel:'whatsapp',source_key:(Number(c.contact_id)*1000+i).toString(16).padStart(64,'0'),item_kind:'message' as const,direction:(i===124?c.last_message!.direction:i%2?'out':'in') as 'out'|'in',sort_id:i+1,part_index:0,occurred_at:new Date(new Date(c.last_message!.at).getTime()-(124-i)*3*3600000).toISOString(),text_content:i===124?c.last_message!.text:i%2?`بالتأكيد، هذه تفاصيل المشروع والوحدات المتاحة. (${i+1})`:`مرحبًا، أريد معرفة الوحدات المتاحة وترتيب زيارة. (${i+1})`,payload:{}})));
    return {contacts,contexts,items,replies:new Map<string,ReplyReceipt[]>()};
  },[]);
  const api=useMemo(()=>({listMirrorContacts:async(offset=0)=>state.contacts.slice(offset,offset+60),readMirrorSync:async()=>({state:'ready' as const,last_successful_at:'2026-10-08T06:00:00Z',conversations_discovered:135,conversations_completed:135,unique_messages:16875}),readMirrorItems:async(id:string,cursor?:MirrorCursor)=>{
    const rows=state.items.filter(i=>i.contact_id===id&&(!cursor||i.sort_id<cursor.sortId)).sort((a,b)=>b.sort_id-a.sort_id).slice(0,61), items=rows.slice(0,60), last=items[items.length-1];
    return {items,next:rows.length>60&&last?{sortId:last.sort_id,partIndex:last.part_index,sourceKey:last.source_key}:undefined};
  }}),[state]);
  const inbox=useMemo<InboxApi>(()=>({
    list:async(offset,search,status,kind)=>state.contacts.map(c=>({...c,inbox_state:state.contexts.get(c.contact_id)!.state,client_id:state.contexts.get(c.contact_id)!.client?.id??null,client_name:state.contexts.get(c.contact_id)!.client?.data.client_name as string??null})).filter(c=>(status==='all'||c.inbox_state===status)&&(kind==='all'||kind==='clients'&&c.client_id!==null||kind==='other'&&c.client_id===null)&&(!search||c.display_name.includes(search)||c.phone?.includes(search)||c.last_message?.text.includes(search))).slice(offset,offset+60),
    context:async id=>({...state.contexts.get(id)!}),
    setState:async(id,next,revision)=>{setRequests(n=>n+1);if(fail)throw new Error('inbox_unavailable');const context=state.contexts.get(id)!;if(revision!==context.revision)throw new Error('inbox_conflict');context.state=next;context.revision++;return {...context};},
  }),[state,fail]);
  const reply=useMemo(()=>({replyContext:async(id:string)=>({accountId:'1569714',contactId:id,phone:state.contacts.find(c=>c.contact_id===id)!.phone!,windowOpen:!windowClosed,windowUntil:Date.now()/1000+86400,enabled:true,workerReady:true}),recentReplies:async(id:string)=>state.replies.get(id)??[],enqueueReply:async(intent:ReplyIntent)=>{
    if(windowClosed)throw new Error('window_closed');setSends(n=>n+1);
    state.replies.set(intent.contactId,[{request_id:intent.requestId,contact_id:intent.contactId,text_content:intent.text,state:'queued',error_code:null,source_event_id:null,source_message_id:null,created_at:new Date().toISOString()}]);
    return {requestId:intent.requestId,state:'queued' as const};
  }}),[state,windowClosed]);
  const incoming = () => {
    const sortId=Math.max(...state.items.filter(i=>i.contact_id==='1').map(i=>i.sort_id))+1, at=new Date(Date.UTC(2026,9,8,6)+(sortId-125)*60000).toISOString(), text='رسالة جديدة: هل يناسبكم موعد الزيارة غدًا؟';
    state.contexts.get('1')!.state='open';state.items.push({...state.items[0]!,source_key:sortId.toString(16).padStart(64,'f'),sort_id:sortId,occurred_at:at,text_content:text,direction:'in'});
    state.contacts[0]!.last_message={text,at,direction:'in',kind:'text'};state.contacts[0]!.last_activity_at=at;setRequests(n=>n+1);
  };
  if (bare) return <ManyChatMirror isAr={ar} api={api} inbox={inbox} replyApi={reply}/>;
  return <BrowserRouter><div className="h-dvh p-2 md:p-5 flex flex-col bg-cream gap-3"><div className="flex flex-wrap gap-x-4 gap-y-2 items-center text-xs shrink-0"><strong>معاينة تجريبية · No real messages</strong><button type="button" onClick={()=>{setAr(v=>!v);useAppStore.setState({language:ar?'en':'ar'});}}>{ar?'English':'عربي'}</button><label><input type="checkbox" checked={fail} onChange={e=>setFail(e.target.checked)}/> Fail next save</label><label><input type="checkbox" checked={windowClosed} onChange={e=>setWindowClosed(e.target.checked)}/> Reply window closed</label><label><input type="checkbox" checked={embedded} onChange={e=>setEmbedded(e.target.checked)}/> Sales workspace height</label><span>Changes: {requests} · Reply requests: {sends}</span><button type="button" onClick={incoming}>Incoming message</button></div><div className={`bg-white rounded-2xl border border-sand/30 min-h-0 flex overflow-hidden ${embedded?'h-[calc(100dvh-8rem)] shrink-0':'flex-1'}`}><ManyChatMirror isAr={ar} api={api} inbox={inbox} replyApi={reply}/></div></div></BrowserRouter>;
}
if (window.location.pathname === '/manychat-inbox-preview.html') {
  const root=createRoot(document.getElementById('root')!);root.render(<React.StrictMode><Preview/></React.StrictMode>);
  if(import.meta.hot)import.meta.hot.dispose(()=>root.unmount());
}

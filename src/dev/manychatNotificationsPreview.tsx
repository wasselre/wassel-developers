import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import ManyChatMirror from '@/pages/Chats/components/ManyChatMirror';
import WhatsAppOwnerBell from '@/components/WhatsAppOwnerBell';
import { useAppStore } from '@/stores/appStore';
import { SEED_MODELS } from '@/data/seedModels';
import type { InboxApi, InboxContact } from '@/lib/manychatInbox/client';
import type { MirrorItem } from '@/lib/manychatMirror/client';
import type { replyApi as ReplyApi } from '@/lib/manychatReplies/client';
import { createNotificationFeed, type NotificationSnapshot } from '@/lib/manychatNotifications/feed';
import { publishNotifications } from '@/lib/manychatNotifications/store';
import '@/index.css';
import '@/lib/i18n';
if (!import.meta.env.DEV) throw new Error('Synthetic development preview only');
useAppStore.setState({models:SEED_MODELS,records:{},language:'ar',currentUserId:'preview-admin'});
const key=(id:number)=>id.toString(16).padStart(64,'0');
const replies: typeof ReplyApi = {
 replyContext:async contactId=>({accountId:'1569714',contactId,phone:'966500000001',windowUntil:null,windowOpen:false,enabled:false,workerReady:false}),
 recentReplies:async()=>[],enqueueReply:async()=>{throw new Error('synthetic_send_disabled');},
};
function Preview() {
 const [ar,setAr]=useState(true),[reads,setReads]=useState(0),[alerts,setAlerts]=useState<string[]>([]);
 const fixture=useMemo(()=>{
  let cursor=0;
  const events:NotificationSnapshot['events']=[];
  const contacts:InboxContact[]=Array.from({length:135},(_,i)=>({account_id:'1569714',contact_id:String(i+1),display_name:`جهة اتصال تجريبية ${i+1}`,
   phone:'9665'+String(i+1).padStart(8,'0'),whatsapp_id:null,profile:{},history_complete:true,last_activity_at:new Date(Date.now()-i*3600000).toISOString(),
   inbox_state:'open',client_id:null,client_name:null,unread_count:i===0?120:i===102?1:0,
   last_message:{text:i===0?'هل يمكن ترتيب زيارة للشقة غدًا؟':'أرغب بمعرفة تفاصيل المشروع',at:new Date(Date.now()-i*3600000).toISOString(),direction:'in',kind:'text'}}));
  const items:MirrorItem[]=contacts.map(c=>({contact_id:c.contact_id,channel:'whatsapp',source_key:key(Number(c.contact_id)),item_kind:'message',direction:'in',sort_id:Number(c.contact_id),part_index:0,occurred_at:c.last_activity_at!,text_content:c.last_message!.text,payload:{kind:'text'}}));
  const snapshot=(from:string|null):NotificationSnapshot=>({cursor:String(cursor),events:from===null?[]:events.filter(e=>Number(e.id)>Number(from)),
   count:contacts.filter(c=>c.unread_count!>0&&c.last_message?.direction==='in').length,
   rows:contacts.filter(c=>c.unread_count!>0&&c.last_message?.direction==='in').map(c=>({contact_id:c.contact_id,name:c.display_name,preview:c.last_message!.text,kind:'text',occurred_at:c.last_message!.at,unread_count:c.unread_count!})),device_push_enabled:false});
  const feed=createNotificationFeed({snapshot:async from=>snapshot(from)},publishNotifications,incoming=>setAlerts(old=>[...old,...incoming.map(e=>`${e.name} — ${e.preview}`)]));
  void feed.refresh();
  const inbox:InboxApi={
   list:async(offset,search,state)=>contacts.filter(c=>(state==='all'||c.inbox_state===state)&&(!search||c.display_name.includes(search)))
    .sort((a,b)=>b.last_message!.at.localeCompare(a.last_message!.at)).slice(offset,offset+60).map(c=>({...c})),
   contact:async id=>({...contacts.find(c=>c.contact_id===id)!}),
   context:async id=>({contactId:id,state:contacts.find(c=>c.contact_id===id)!.inbox_state,revision:0,client:null}),
   setState:async(id,state)=>{contacts.find(c=>c.contact_id===id)!.inbox_state=state;return {contactId:id,state,revision:1,client:null};},
   markRead:async(id,keys)=>{
    const c=contacts.find(c=>c.contact_id===id)!;
    if(items.filter(item=>item.contact_id===id&&item.direction==='in').every(item=>keys.includes(item.source_key))) c.unread_count=0;
    setReads(n=>n+1);await feed.refresh();return {contactId:id,unread_count:c.unread_count!};
   },
  };
  const api={listMirrorContacts:async(offset=0)=>contacts.slice(offset,offset+60),readMirrorSync:async()=>({state:'ready' as const,last_successful_at:new Date().toISOString(),conversations_discovered:135,conversations_completed:135,unique_messages:135}),
   readMirrorItems:async(id:string)=>({items:items.filter(i=>i.contact_id===id).map(i=>({...i}))})};
  return {contacts,items,feed,inbox,api,receive:async()=>{
   cursor++;const c=contacts[102]!,at=new Date(Date.now()+cursor*1000).toISOString(),text=`رسالة جديدة تجريبية ${cursor}`;
   c.unread_count!++;c.last_message={text,at,direction:'in',kind:'text'};
   items.push({contact_id:c.contact_id,channel:'whatsapp',source_key:key(1000+cursor),item_kind:'message',direction:'in',sort_id:1000+cursor,part_index:0,occurred_at:at,text_content:text,payload:{kind:'text'}});
   events.push({id:String(cursor),contact_id:c.contact_id,name:c.display_name,preview:text,occurred_at:at});await feed.refresh();
  }};
 },[]);
 return <div className="p-3 bg-cream-light min-h-screen" dir={ar?'rtl':'ltr'}>
  <div className="flex items-center gap-3 mb-2 text-xs"><strong>معاينة ببيانات تجريبية</strong><button className="pill" onClick={()=>{setAr(v=>!v);useAppStore.setState({language:ar?'en':'ar'});}}>AR / EN</button><button className="pill" onClick={()=>void fixture.receive()}>{ar?'محاكاة رسالة واردة':'Simulate incoming message'}</button><WhatsAppOwnerBell/><span>Read requests: {reads} · Alerts: {alerts.length}</span></div>
  {alerts.map((text,index)=><div role="status" className="bg-copper/10 text-sm p-2 my-1 rounded" key={index}>{text}</div>)}
  <div className="h-[calc(100vh-6rem)] flex flex-col border border-sand/30 rounded-2xl overflow-hidden bg-white"><ManyChatMirror isAr={ar} api={fixture.api} inbox={fixture.inbox} replyApi={replies}/></div>
 </div>;
}
const previewRoot = import.meta.hot?.data.root ?? createRoot(document.getElementById('root')!);
if (import.meta.hot) import.meta.hot.data.root = previewRoot;
previewRoot.render(<BrowserRouter><Preview/></BrowserRouter>);

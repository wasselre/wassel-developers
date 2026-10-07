import { useEffect, useRef, useState } from 'react';
import { Send, RefreshCw } from 'lucide-react';
import { activeReply, replyApi, validateReplyIntent, MANYCHAT_REPLY_ACCOUNT } from '@/lib/manychatReplies/client';
import type { ReplyContext, ReplyIntent, ReplyReceipt, ReplyState } from '@/lib/manychatReplies/client';
export interface ManyChatReplyComposerProps {
  accountId: string; contactId: string; isAr: boolean; onRecorded?: (receipt: ReplyReceipt) => void;
  mirroredEventIds?: readonly string[];
  api?: typeof replyApi;
}
const stateLabel = (state: ReplyState, ar: boolean) => ({
  queued: ar ? 'في انتظار الإرسال' : 'Queued', preparing: ar ? 'جارٍ تجهيز الرد' : 'Preparing reply',
  attempting: ar ? 'جارٍ الإرسال' : 'Sending', confirmed: ar ? 'أُرسلت وسُجلت في المحادثة' : 'Sent and recorded in conversation',
  blocked: ar ? 'لم تُرسل' : 'Not sent', uncertain: ar ? 'حالة الإرسال غير مؤكدة — جارٍ المراجعة' : 'Send status uncertain — review required',
})[state];
const errorLabel = (code: string | null, ar: boolean) => {
  if(code==='window_closed')return ar ? 'انتهت مهلة الرد. يلزم أن يرسل العميل رسالة جديدة أولًا.' : 'The reply window has closed. The customer must message you again first.';
  if(code==='queue_expired')return ar ? 'انتهت مهلة الطلب قبل إرساله.' : 'The request expired before sending.';
  if(code==='recipient_changed')return ar ? 'تغير رقم العميل. راجع المحادثة قبل الإرسال.' : 'The recipient changed. Review the conversation before sending.';
  if(code==='capability_disabled')return ar ? 'الردود غير مفعّلة بعد.' : 'Replies have not been activated yet.';
  if(code==='worker_offline')return ar ? 'الإرسال غير متاح حاليًا. حاول لاحقًا.' : 'Sending is currently unavailable. Try later.';
  if(code==='request_conflict'||code==='pending_reply')return ar ? 'يوجد رد قيد المعالجة لهذه المحادثة.' : 'This conversation already has a reply in progress.';
  return ar ? 'تعذر تأكيد الطلب. تحقق من حالته قبل إنشاء رد آخر.' : 'The request could not be confirmed. Check its status before creating another reply.';
};
export default function ManyChatReplyComposer(props: ManyChatReplyComposerProps) {
  // Each source contact owns its draft and request identity. Switching cannot
  // redirect a pending request or put the previous customer's draft here.
  return props.accountId === MANYCHAT_REPLY_ACCOUNT ? <Composer key={props.contactId} {...props} /> : null;
}
function Composer({ contactId, isAr, onRecorded, mirroredEventIds = [], api = replyApi }: ManyChatReplyComposerProps) {
  const [context,setContext] = useState<ReplyContext | null>(null), [rows,setRows] = useState<ReplyReceipt[]>([]);
  const [text,setText] = useState(''), [intent,setIntent] = useState<ReplyIntent | null>(null);
  const [busy,setBusy] = useState(false), [loading,setLoading] = useState(true), [error,setError] = useState<string | null>(null);
  const alive = useRef(true), recorded = useRef(new Set<string>()), callback = useRef(onRecorded);
  callback.current=onRecorded;
  const refresh = useRef<() => Promise<void>>(async()=>{});
  useEffect(()=>{
    alive.current=true;let active=true,inFlight=false;
    const load=async()=>{
      if(inFlight)return;inFlight=true;
      try{
        const [nextContext,nextRows]=await Promise.all([api.replyContext(contactId),api.recentReplies(contactId)]);
        if(!active)return;setContext(nextContext);setRows(nextRows);setError(null);
        for(const row of nextRows)if(row.state==='confirmed'&&!recorded.current.has(row.request_id)){recorded.current.add(row.request_id);callback.current?.(row);}
      }catch{if(active)setError('queue_unavailable');}
      finally{inFlight=false;if(active)setLoading(false);}
    };
    refresh.current=load;void load();const timer=window.setInterval(()=>{if(!document.hidden)void load();},3000);
    return()=>{active=false;alive.current=false;window.clearInterval(timer);};
  },[api,contactId]);
  useEffect(()=>{
    if(!intent)return;const row=rows.find(row=>row.request_id===intent.requestId);
    if(row&&['confirmed','blocked'].includes(row.state)){setIntent(null);if(row.state==='confirmed')setText(current=>current===intent.text?'':current);}
  },[rows,intent]);
  const pending=rows.find(row=>activeReply(row.state));
  const locked=busy||Boolean(pending)||Boolean(intent);
  const open=context?.windowOpen===true;
  const available=Boolean(context?.enabled&&context.workerReady&&open);
  const submit=async()=>{
    if(busy||pending||!available||!text.trim())return;
    const next=intent||validateReplyIntent({requestId:crypto.randomUUID(),contactId,text});
    setIntent(next);setBusy(true);setError(null);
    try{await api.enqueueReply(next);if(alive.current)await refresh.current();}
    catch(cause){if(alive.current){const code=cause instanceof Error?cause.message:'queue_unavailable';setError(code);if(code!=='queue_unavailable')setIntent(null);}}
    finally{if(alive.current)setBusy(false);}
  };
  return <section className="border-t border-sand/20 p-3 shrink-0" dir={isAr?'rtl':'ltr'} aria-label={isAr?'الرد على محادثة الرقم الموحد':'Reply to unified number conversation'}>
    {rows.length>0&&<div className="max-h-36 overflow-y-auto space-y-2 mb-3">{rows.filter(row=>row.state!=='confirmed'||!row.source_event_id||!mirroredEventIds.includes(row.source_event_id)).slice(0,3).map(row=><div key={row.request_id} data-reply-state={row.state} className="text-xs rounded-lg bg-sand/10 p-2">
      <p className="whitespace-pre-wrap break-words" dir="auto">{row.text_content}</p><p role="status" className={`mt-1 ${row.state==='uncertain'?'text-amber-800':'text-charcoal/60'}`}>{stateLabel(row.state,isAr)}</p>
      {row.state==='blocked'&&<p>{errorLabel(row.error_code,isAr)}</p>}
    </div>)}</div>}
    <div className="flex items-end gap-2">
      <textarea aria-label={isAr?'نص الرد':'Reply text'} placeholder={isAr?'اكتب ردًا…':'Write a reply…'} value={text} onChange={event=>setText(event.target.value)} maxLength={4096} readOnly={locked} rows={2} className="flex-1 min-w-0 rounded-xl border border-sand/30 p-3 text-sm resize-none" dir="auto" />
      <button type="button" onClick={()=>void submit()} disabled={locked||loading||!available||!text.trim()} aria-label={isAr?'إرسال الرد':'Send reply'} className="p-3 rounded-xl bg-primary text-white disabled:opacity-40"><Send size={18}/></button>
    </div>
    <div className="mt-2 text-xs text-charcoal/50 flex flex-wrap items-center gap-3">
      <span dir="ltr">{context?.phone?`+${context.phone}`:''}</span>
      <span>{loading?isAr?'جارٍ التحقق من الإرسال':'Checking sending availability':!context?.enabled?errorLabel('capability_disabled',isAr):!context.workerReady?errorLabel('worker_offline',isAr):!open?errorLabel('window_closed',isAr):isAr?'رد عادي على واتساب':'Normal WhatsApp reply'}</span>
      <span className="ms-auto">{text.length}/4096</span>
    </div>
    {error&&<p role="alert" className="text-xs text-amber-800 mt-2">{errorLabel(error,isAr)}</p>}
    {intent&&!pending&&!busy&&<div className="flex gap-3 mt-2 text-xs"><button onClick={()=>void refresh.current()} className="text-primary flex items-center gap-1"><RefreshCw size={12}/>{isAr?'تحقق من حالة الطلب':'Check request status'}</button><button onClick={()=>void submit()} disabled={!available} className="text-primary">{isAr?'أعد تسجيل الطلب نفسه':'Retry the same request'}</button></div>}
  </section>;
}

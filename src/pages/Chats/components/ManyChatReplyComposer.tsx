import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Send, RefreshCw, Loader2, CheckCheck, AlertCircle, Clock3 } from 'lucide-react';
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
  const [accepted,setAccepted] = useState<ReplyReceipt | null>(null);
  const [busy,setBusy] = useState(false), [loading,setLoading] = useState(true), [error,setError] = useState<string | null>(null);
  const alive = useRef(true), recorded = useRef(new Set<string>()), callback = useRef(onRecorded);
  const textarea = useRef<HTMLTextAreaElement>(null), submitting = useRef(false), wasLocked = useRef(false);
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
    if(row&&['confirmed','blocked'].includes(row.state)){
      setIntent(null);setAccepted(null);
      setText(current=>row.state==='blocked'?(current||intent.text):(current===intent.text?'':current));
    }
  },[rows,intent]);
  useEffect(()=>{
    if(!textarea.current)return;
    textarea.current.style.height='auto';
    textarea.current.style.height=`${Math.min(Math.max(textarea.current.scrollHeight,40),144)}px`;
  },[text]);
  // Acknowledged queue status is visible immediately, even if a concurrent
  // status read still sees the previous snapshot. Only source evidence is Sent.
  const visibleRows=accepted&&!rows.some(row=>row.request_id===accepted.request_id)?[accepted,...rows]:rows;
  const pending=visibleRows.find(row=>activeReply(row.state));
  const locked=busy||Boolean(pending)||Boolean(intent);
  useEffect(()=>{
    if(wasLocked.current&&!locked)textarea.current?.focus();
    wasLocked.current=locked;
  },[locked]);
  const open=context?.windowOpen===true;
  const available=Boolean(context?.enabled&&context.workerReady&&open);
  const canSend=!locked&&!loading&&available&&Boolean(text.trim());
  const submit=async()=>{
    if(submitting.current||busy||pending||!available||!(intent?.text||text).trim())return;
    const next=intent||validateReplyIntent({requestId:crypto.randomUUID(),contactId,text});
    submitting.current=true;
    setIntent(next);setBusy(true);setError(null);
    try{
      const acknowledgement=await api.enqueueReply(next);
      if(alive.current){
        setAccepted({request_id:next.requestId,contact_id:contactId,text_content:next.text,state:acknowledgement.state,
          error_code:null,source_event_id:null,source_message_id:null,created_at:new Date().toISOString()});
        setText(current=>current===next.text?'':current);
        await refresh.current();
      }
    }
    catch(cause){if(alive.current){const code=cause instanceof Error?cause.message:'queue_unavailable';setError(code);if(code!=='queue_unavailable')setIntent(null);}}
    finally{submitting.current=false;if(alive.current)setBusy(false);}
  };
  const onKeyDown=(event:KeyboardEvent<HTMLTextAreaElement>)=>{
    if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)&&!event.nativeEvent.isComposing){
      event.preventDefault();if(canSend)void submit();
    }
  };
  const availability=loading?(isAr?'جارٍ التحقق من الإرسال':'Checking sending availability'):
    !context?.enabled?errorLabel('capability_disabled',isAr):!context.workerReady?errorLabel('worker_offline',isAr):
    !open?errorLabel('window_closed',isAr):isAr?'يمكنك الرد على العميل':'Ready to reply';
  return <section className="border-t border-sand/30 bg-white p-2 md:px-3 shrink-0" dir={isAr?'rtl':'ltr'} aria-label={isAr?'الرد على محادثة الرقم الموحد':'Reply to unified number conversation'}>
    {visibleRows.length>0&&<div className="max-h-24 overflow-y-auto space-y-2 mb-2">{visibleRows.filter(row=>row.state!=='confirmed'||!row.source_event_id||!mirroredEventIds.includes(row.source_event_id)).slice(0,3).map(row=><div key={row.request_id} data-reply-state={row.state} className={`text-xs rounded-xl border p-2 ${row.state==='uncertain'||row.state==='blocked'?'border-amber-200 bg-amber-50':'border-sand/30 bg-cream'}`}>
      <p className="max-h-12 overflow-y-auto whitespace-pre-wrap break-words" dir="auto">{row.text_content}</p><p role="status" className={`mt-1 flex items-center gap-1.5 ${row.state==='uncertain'||row.state==='blocked'?'text-amber-800':'text-copper'}`}>
        {row.state==='confirmed'?<CheckCheck size={14}/>:row.state==='uncertain'||row.state==='blocked'?<AlertCircle size={14}/>:<Clock3 size={14}/>}{stateLabel(row.state,isAr)}</p>
      {row.state==='blocked'&&<p>{errorLabel(row.error_code,isAr)}</p>}
    </div>)}</div>}
    <div className="flex items-end gap-2">
      <div className="flex-1 min-w-0 rounded-xl border border-sand/50 bg-cream/40 focus-within:border-copper/50 focus-within:ring-2 focus-within:ring-copper/10"><textarea ref={textarea} aria-label={isAr?'نص الرد':'Reply text'} aria-describedby={`reply-help-${contactId}`} placeholder={isAr?'اكتب ردًا…':'Write a reply…'} value={text} onChange={event=>setText(event.target.value)} onKeyDown={onKeyDown} maxLength={4096} readOnly={locked} rows={1} className="block w-full min-w-0 border-0 bg-transparent px-2 py-2 text-sm leading-relaxed text-charcoal placeholder:text-charcoal/50 resize-none focus:outline-none" dir="auto" /></div>
        <button type="button" onClick={()=>{if(canSend)void submit();}} disabled={!canSend} aria-label={isAr?'إرسال الرد':'Send reply'} aria-keyshortcuts="Control+Enter Meta+Enter" className="shrink-0 w-10 h-10 inline-flex items-center justify-center rounded-full bg-copper text-white font-bold text-sm hover:bg-terracotta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper focus-visible:ring-offset-2 disabled:bg-charcoal/15 disabled:text-charcoal/60 disabled:cursor-not-allowed transition-colors">
          {busy||pending&&pending.state!=='uncertain'?<Loader2 size={16} className="animate-spin"/>:<Send size={16} className={isAr?'rotate-180':''}/>}
          <span className="sr-only">{busy?isAr?'جارٍ تسجيل الرد…':'Queuing…':pending&&pending.state!=='uncertain'?isAr?'قيد الإرسال…':'In progress…':isAr?'إرسال':'Send'}</span>
        </button>
    </div>
    {busy&&<p role="status" className="mt-2 text-xs text-copper">{isAr?'جارٍ تسجيل طلب الإرسال…':'Registering your send request…'}</p>}
    <div className="mt-1 text-xs text-charcoal/70 flex items-start justify-between gap-3">
      <span>{availability}</span><span id={`reply-help-${contactId}`} className="hidden lg:block text-[11px] text-charcoal/60 ms-auto">{isAr?'Enter لسطر جديد · Ctrl / ⌘ + Enter للإرسال':'Enter for a new line · Ctrl / ⌘ + Enter to send'}</span><span className="shrink-0 text-[11px] tabular-nums" dir="ltr">{text.length}/4096</span>
    </div>
    {error&&<p role="alert" className="text-xs text-amber-800 mt-2">{errorLabel(error,isAr)}</p>}
    {intent&&!pending&&!busy&&<div className="flex flex-wrap gap-2 mt-2 text-xs"><button type="button" onClick={()=>void refresh.current()} className="text-copper min-h-10 px-3 border border-sand/40 rounded-lg flex items-center gap-1"><RefreshCw size={12}/>{isAr?'تحقق من حالة الطلب':'Check request status'}</button><button type="button" onClick={()=>void submit()} disabled={!available} className="text-copper min-h-10 px-3 border border-sand/40 rounded-lg disabled:opacity-40">{isAr?'أعد تسجيل الطلب نفسه':'Retry the same request'}</button></div>}
  </section>;
}

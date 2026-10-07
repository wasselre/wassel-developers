import { useEffect, useRef, useState } from 'react';
import { listMirrorContacts, readMirrorItems, readMirrorSync, mergeMirrorItems } from '@/lib/manychatMirror/client';
import type { MirrorContact, MirrorCursor, MirrorItem, MirrorSync } from '@/lib/manychatMirror/client';
import { mirrorMedia, mirrorChoices } from '@/lib/manychatMirror/content';
import ManyChatReplyComposer from './ManyChatReplyComposer';
import ManyChatClientPanel from './ManyChatClientPanel';
import { inboxApi as liveInboxApi, type InboxApi, type InboxContact, type InboxFilter, type InboxKind } from '@/lib/manychatInbox/client';
import type { replyApi as ReplyApi } from '@/lib/manychatReplies/client';

const formatTime = (value: string | null, isAr: boolean) => value ? new Date(value).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone: 'Asia/Riyadh', calendar: 'gregory' }) : '—';
const valueText = (value: unknown) => value == null ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value);
const defaultApi = { listMirrorContacts, readMirrorItems, readMirrorSync };
function MessageContent({ item, isAr }: { item: MirrorItem; isAr: boolean }) {
  const media = mirrorMedia(item.payload), choices = mirrorChoices(item.payload);
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [media?.url]);
  const label = media?.title || (media?.type === 'image' ? isAr ? 'صورة' : 'Image' : media?.type === 'video' ? isAr ? 'فيديو' : 'Video' : media?.type === 'audio' ? isAr ? 'رسالة صوتية' : 'Audio message' : isAr ? 'ملف مرفق' : 'Attached file');
  return <>
    {item.text_content && <div className="whitespace-pre-wrap break-words text-sm" dir="auto">{item.text_content}</div>}
    {media && <a href={media.url} target="_blank" rel="noopener noreferrer" className="block mt-2 text-sm text-primary underline break-words">
      {media.type === 'image' && !imageFailed && <img src={media.url} referrerPolicy="no-referrer" loading="lazy" alt={label} onError={() => setImageFailed(true)} className="max-h-72 rounded-lg object-contain mb-2" />}
      {label}{media.thumbnail ? ` · ${isAr ? 'معاينة' : 'Preview'}` : ''}
    </a>}
    {choices.length > 0 && <div className="flex flex-wrap gap-1 mt-2">{choices.map((caption, index) => <span key={index} className="px-2 py-1 rounded border border-sand/30 text-xs">{caption}</span>)}</div>}
    {!item.text_content && !media && <div className="text-sm">{isAr ? 'مرفق أو محتوى تفاعلي' : 'Attachment or interactive content'}{item.payload.kind ? ` · ${item.payload.kind}` : ''}</div>}
  </>;
}
export default function ManyChatMirror({ isAr, api = defaultApi, inbox, replyApi }: { isAr: boolean; api?: typeof defaultApi; inbox?: InboxApi | null; replyApi?: typeof ReplyApi }) {
  const inboxApi = inbox === undefined ? api === defaultApi ? liveInboxApi : null : inbox;
  const [stateFilter, setStateFilter] = useState<InboxFilter>('open');
  const [kindFilter, setKindFilter] = useState<InboxKind>('all');
  const refreshContacts = useRef<() => Promise<void>>(async () => {});
  const [contacts, setContacts] = useState<MirrorContact[]>([]);
  const [sync, setSync] = useState<MirrorSync | null>(null);
  const [selected, setSelected] = useState<MirrorContact | null>(null);
  const historyViewport = useRef<HTMLDivElement | null>(null);
  const refreshSelectedHistory = useRef<() => Promise<void>>(async () => {});
  const [items, setItems] = useState<MirrorItem[]>([]);
  const [cursor, setCursor] = useState<MirrorCursor>();
  const [historyPages, setHistoryPages] = useState<(MirrorCursor | undefined)[]>([undefined]);
  const [historyPage, setHistoryPage] = useState(0);
  const pageCursor = historyPages[historyPage];
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [events, setEvents] = useState(false);
  const [error, setError] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [moreContacts, setMoreContacts] = useState(false);
  const [offset, setOffset] = useState(0);
  const [details, setDetails] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(query); setOffset(0); }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    let active = true, busy = false;
    setContacts([]); setMoreContacts(false); setLoadingContacts(true);
    const refresh = async () => {
      if (busy) return; busy = true;
      try {
        const [rows, state] = await Promise.all([inboxApi ? inboxApi.list(offset, search.slice(0, 100), stateFilter, kindFilter) : api.listMirrorContacts(offset, search), api.readMirrorSync()]);
        if (!active) return;
        setContacts(rows);
        setSync(state); setError(false);
        setMoreContacts(rows.length === 60);
        setSelected(current => current ? rows.find(row => row.contact_id === current.contact_id) || current : current);
      } catch { if (active) setError(true); }
      finally { busy = false; if (active) setLoadingContacts(false); }
    };
    refreshContacts.current = refresh;
    void refresh(); const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 15000);
    return () => { active = false; refreshContacts.current = async () => {}; window.clearInterval(timer); };
  }, [api, inboxApi, search, offset, stateFilter, kindFilter]);
  useEffect(() => { setHistoryPages([undefined]); setHistoryPage(0); setDetails(false); }, [selected?.contact_id]);
  useEffect(() => {
    setItems([]); setCursor(undefined); setHistoryError(false); setLoading(Boolean(selected));
    if (!selected) { refreshSelectedHistory.current = async () => {}; return; }
    let active = true, first = true, busy = false;
    const refresh = async () => {
      if (busy) return; busy = true;
      try {
        const result = await api.readMirrorItems(selected.contact_id, pageCursor);
        if (!active) return;
        const viewport = historyViewport.current;
        const followLatest = first || (viewport && viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 80);
        setItems(mergeMirrorItems([], result.items)); setCursor(result.next); first = false;
        if (followLatest) requestAnimationFrame(() => { if (active && historyViewport.current) historyViewport.current.scrollTop = historyViewport.current.scrollHeight; });
        setHistoryError(false);
      } catch { if (active) setHistoryError(true); }
      finally { busy = false; if (active) setLoading(false); }
    };
    refreshSelectedHistory.current = refresh;
    void refresh(); const timer = window.setInterval(() => { if (!document.hidden && historyPage === 0) void refresh(); }, 15000);
    return () => { active = false; refreshSelectedHistory.current = async () => {}; window.clearInterval(timer); };
  }, [selected?.contact_id, api, pageCursor, historyPage]);
  const older = () => {
    if (!selected || !cursor || loading) return;
    setHistoryPages(previous => [...previous.slice(0, historyPage + 1), cursor]);
    setHistoryPage(previous => previous + 1);
  };
  const visible = contacts;
  return <div className="flex flex-1 min-h-0 flex-col" dir={isAr ? 'rtl' : 'ltr'}>
    <div className="border-b border-sand/20 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-sm">
      <div><strong>{isAr ? 'واتساب الرقم الموحد' : 'Unified number WhatsApp'}</strong><span className="mx-2 text-gray-500">{sync ? `${sync.conversations_discovered.toLocaleString()} ${isAr ? 'محادثة' : 'conversations'}` : isAr ? 'سجل المحادثات' : 'Conversation history'}</span></div>
      <span className="text-xs text-gray-500">{sync?.last_successful_at ? `${isAr ? 'آخر مزامنة' : 'Last sync'}: ${formatTime(sync.last_successful_at, isAr)}` : isAr ? 'لم تُفعّل المزامنة بعد' : 'Sync has not been activated'}</span>
    </div>
    {error && <div role="alert" className="px-4 py-3 bg-amber-50 text-amber-900 text-sm">{isAr ? 'تعذر تحميل سجل ManyChat. قد لا تكون المزامنة مفعلة بعد.' : 'ManyChat history is unavailable. Sync may not be activated yet.'}</div>}
    {sync && sync.state !== 'ready' && <div className="px-4 py-2 bg-sand/10 text-xs">{sync.state === 'syncing' ? isAr ? 'جارٍ حفظ آخر تحديثات المحادثات' : 'Saving the latest conversation updates' : `${isAr ? 'المحادثات المحفوظة' : 'Archived conversations'}: ${sync.conversations_completed.toLocaleString()} / ${sync.conversations_discovered.toLocaleString()}`}</div>}
    <div className="flex flex-1 min-h-0">
      <aside className={`w-full md:w-80 shrink-0 border-e border-sand/20 flex-col ${selected ? 'hidden md:flex' : 'flex'}`}>
        <input aria-label={isAr ? 'بحث في جميع المحادثات' : 'Search all conversations'} placeholder={isAr ? 'ابحث بالاسم أو الرقم' : 'Search name or phone'} value={query} onChange={e => setQuery(e.target.value)} className="m-3 p-2 border border-sand/30 rounded-lg text-sm" />
        {inboxApi && <div className="px-3 pb-3 space-y-2 border-b border-sand/20">
          <div role="group" aria-label={isAr ? 'نوع المحادثة' : 'Conversation type'} className="flex gap-1">{(['all','clients','other'] as const).map(kind => <button type="button" key={kind} aria-pressed={kindFilter === kind} onClick={() => { setKindFilter(kind); setOffset(0); }} className={`flex-1 min-h-10 rounded-lg text-xs ${kindFilter === kind ? 'bg-copper text-white' : 'bg-cream text-charcoal/70'}`}>{kind === 'all' ? isAr ? 'الكل' : 'All' : kind === 'clients' ? isAr ? 'العملاء' : 'Clients' : isAr ? 'أخرى' : 'Other'}</button>)}</div>
          <div role="group" aria-label={isAr ? 'حالة المحادثة' : 'Conversation state'} className="flex gap-1">{(['open','closed','all'] as const).map(state => <button type="button" key={state} aria-pressed={stateFilter === state} onClick={() => { setStateFilter(state); setOffset(0); }} className={`flex-1 min-h-10 rounded-lg text-xs ${stateFilter === state ? 'bg-copper/15 text-copper font-bold' : 'text-charcoal/60 hover:bg-cream'}`}>{state === 'open' ? isAr ? 'مفتوحة' : 'Open' : state === 'closed' ? isAr ? 'مغلقة' : 'Closed' : isAr ? 'كل الحالات' : 'All states'}</button>)}</div>
        </div>}
        <div className="overflow-y-auto flex-1">
          {visible.map(c => <button key={c.contact_id} onClick={() => setSelected(c)} className={`w-full text-start px-4 py-3 border-b border-sand/10 ${selected?.contact_id === c.contact_id ? 'bg-sand/20' : 'hover:bg-sand/10'}`}>
            <div className="font-medium truncate">{(c as Partial<InboxContact>).client_name || c.display_name || c.whatsapp_id || c.contact_id}</div>
            <div className="text-xs text-gray-500 mt-1">{c.phone || c.whatsapp_id}</div>
            <div className="text-[11px] text-gray-400 mt-1">{formatTime(c.last_activity_at, isAr)}</div>
            {(c as Partial<InboxContact>).inbox_state === 'closed' && <span className="text-[11px] rounded-full bg-charcoal/5 text-charcoal/60 px-2">{isAr ? 'مغلقة' : 'Closed'}</span>}
          </button>)}
          {loadingContacts && <p role="status" className="p-5 text-sm text-gray-500">{isAr ? 'جارٍ تحميل المحادثات' : 'Loading conversations'}</p>}
          {!visible.length && !error && !loadingContacts && <p className="p-5 text-sm text-gray-500">{search || inboxApi ? isAr ? 'لا توجد محادثات تطابق الفلاتر' : 'No conversations match these filters' : isAr ? 'لا توجد محادثات محفوظة هنا بعد' : 'No conversations have been archived here yet'}</p>}
        </div>
        <div className="flex items-center justify-between gap-2 p-3 border-t border-sand/20 text-xs shrink-0">
          <button disabled={loadingContacts || offset === 0} onClick={() => setOffset(previous => Math.max(0, previous - 60))} className="text-primary disabled:opacity-30">{isAr ? 'السابق' : 'Previous'}</button>
          <span>{isAr ? 'صفحة' : 'Page'} {Math.floor(offset / 60) + 1}</span>
          <button disabled={loadingContacts || !moreContacts} onClick={() => setOffset(previous => previous + 60)} className="text-primary disabled:opacity-30">{isAr ? 'التالي' : 'Next'}</button>
        </div>
      </aside>
      <main data-manychat-contact={selected?.contact_id} className={`flex-1 min-w-0 flex-col ${selected ? 'flex' : 'hidden md:flex'}`}>
        {selected ? <>
          {inboxApi ? <ManyChatClientPanel key={selected.contact_id} contact={selected} isAr={isAr} api={inboxApi} onUpdated={() => void refreshContacts.current()} onBack={() => setSelected(null)}/> : <><div className="p-3 border-b border-sand/20 flex justify-between gap-2 items-center">
            <div className="min-w-0"><button onClick={() => setSelected(null)} className="md:hidden text-sm me-3">{isAr ? 'رجوع' : 'Back'}</button><strong className="break-words">{selected.display_name}</strong></div>
            <button onClick={() => setDetails(v => !v)} className="text-xs shrink-0 text-primary">{isAr ? 'بيانات العميل' : 'Contact details'}</button>
          </div>
          {details && <div className="px-4 py-3 border-b border-sand/20 max-h-60 overflow-auto text-xs">
            <p dir="ltr">{selected.phone || selected.whatsapp_id}</p>
            <div className="flex flex-wrap gap-1 my-2">{selected.profile.tags?.map((tag, i) => <span key={i} className="px-2 py-1 rounded bg-sand/20">{tag.tag_name || tag.title || tag.name}</span>)}</div>
            <dl className="space-y-1">{selected.profile.fields?.map((field, i) => <div key={i} className="flex gap-3"><dt className="text-gray-500">{field.field?.caption || field.caption || field.title || field.name}</dt><dd className="break-words">{valueText(field.value ?? field.field_value)}</dd></div>)}</dl>
          </div>}</>}
          <div ref={historyViewport} className="flex-1 min-h-0 overflow-auto px-4 py-3 space-y-3">
            <label className="block text-xs text-gray-500"><input type="checkbox" checked={events} onChange={e => setEvents(e.target.checked)} className="me-2" />{isAr ? 'إظهار أحداث النظام' : 'Show system activity'}</label>
            <div className="flex flex-wrap justify-center gap-4 text-xs">
              {cursor && <button disabled={loading} onClick={older} className="text-primary">{isAr ? 'الرسائل الأقدم' : 'Older messages'}</button>}
              {historyPage > 0 && <><button disabled={loading} onClick={() => setHistoryPage(previous => previous - 1)} className="text-primary">{isAr ? 'الرسائل الأحدث' : 'Newer messages'}</button><button disabled={loading} onClick={() => { setHistoryPages([undefined]); setHistoryPage(0); }} className="text-primary">{isAr ? 'آخر الرسائل' : 'Latest messages'}</button></>}
              <span className="text-gray-400">{isAr ? 'صفحة' : 'Page'} {historyPage + 1}</span>
            </div>
            {loading && <p role="status" className="text-sm text-gray-500">{isAr ? 'جارٍ تحميل الرسائل' : 'Loading messages'}</p>}
            {historyError && <p role="alert" className="text-sm text-red-700">{isAr ? 'تعذر تحميل الرسائل. ستتم إعادة المحاولة.' : 'Messages could not be loaded. Retrying shortly.'}</p>}
            {items.filter(item => events || item.item_kind === 'message').map(item => item.item_kind === 'system' ? <div key={item.source_key} className="text-center text-[11px] text-gray-400">{item.payload.sourceEventType} · {formatTime(item.occurred_at, isAr)}</div> :
              <div key={item.source_key} className={`flex ${item.direction === 'out' ? 'justify-end' : 'justify-start'}`}><div className={`max-w-[88%] md:max-w-[75%] rounded-2xl px-4 py-3 ${item.direction === 'out' ? 'bg-sand/20' : 'bg-gray-50 border border-gray-100'}`}>
                <MessageContent key={`${item.channel}:${item.source_key}`} item={item} isAr={isAr} />
                {item.payload.authorLabel && <div className="text-[10px] mt-2 text-gray-500">{item.payload.authorLabel}</div>}
                <div className="text-[10px] mt-2 text-gray-400" dir="ltr">{formatTime(item.occurred_at, isAr)} · {item.channel}</div>
              </div></div>)}
          </div>
          <ManyChatReplyComposer accountId={selected.account_id} contactId={selected.contact_id} isAr={isAr}
            api={replyApi}
            mirroredEventIds={items.flatMap(item => typeof item.payload.sourceEventId === 'string' ? [item.payload.sourceEventId] : [])}
            onRecorded={() => { void refreshSelectedHistory.current(); }} />
        </> : <div className="m-auto text-gray-400 text-sm">{isAr ? 'اختر محادثة لعرض سجلها' : 'Select a conversation to view its history'}</div>}
      </main>
    </div>
  </div>;
}

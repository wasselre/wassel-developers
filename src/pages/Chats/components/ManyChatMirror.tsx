import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, Loader2, MessageCircle, RefreshCw, Search } from 'lucide-react';
import { listMirrorContacts, readMirrorItems, readMirrorSync, mergeMirrorItems } from '@/lib/manychatMirror/client';
import type { MirrorContact, MirrorCursor, MirrorItem, MirrorSync } from '@/lib/manychatMirror/client';
import { mirrorMedia, mirrorChoices } from '@/lib/manychatMirror/content';
import ManyChatReplyComposer from './ManyChatReplyComposer';
import ManyChatClientPanel from './ManyChatClientPanel';
import { inboxApi as liveInboxApi, type InboxApi, type InboxContact, type InboxFilter, type InboxKind } from '@/lib/manychatInbox/client';
import type { replyApi as ReplyApi } from '@/lib/manychatReplies/client';
import { createContactFeed } from '@/lib/manychatInbox/feed';
import { chatClock, chatDay, chatListTime, lastMessageText } from '@/lib/manychatInbox/presentation';
import { useSearchParams } from 'react-router-dom';
import { loadedIncomingKeys } from '@/lib/manychatNotifications/client';
import { refreshNotifications, useManyChatNotifications } from '@/lib/manychatNotifications/store';

const formatTime = (value: string | null, isAr: boolean) => value ? new Date(value).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone: 'Asia/Riyadh', calendar: 'gregory' }) : '—';
const valueText = (value: unknown) => value == null ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value);
const defaultApi = { listMirrorContacts, readMirrorItems, readMirrorSync };
function MessageContent({ item, isAr }: { item: MirrorItem; isAr: boolean }) {
  const media = mirrorMedia(item.payload), choices = mirrorChoices(item.payload);
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [media?.url]);
  const label = media?.title || (media?.type === 'image' ? isAr ? 'صورة' : 'Image' : media?.type === 'video' ? isAr ? 'فيديو' : 'Video' : media?.type === 'audio' ? isAr ? 'رسالة صوتية' : 'Audio message' : isAr ? 'ملف مرفق' : 'Attached file');
  return <>
    {item.text_content && <div className="whitespace-pre-wrap break-words text-sm leading-relaxed" dir="auto">{item.text_content}</div>}
    {media && <a href={media.url} target="_blank" rel="noopener noreferrer" className="block mt-2 text-sm text-primary underline break-words">
      {media.type === 'image' && !imageFailed && <img src={media.url} referrerPolicy="no-referrer" loading="lazy" alt={label} onError={() => setImageFailed(true)} className="max-h-72 rounded-lg object-contain mb-2" />}
      {label}{media.thumbnail ? ` · ${isAr ? 'معاينة' : 'Preview'}` : ''}
    </a>}
    {choices.length > 0 && <div className="flex flex-wrap gap-1 mt-2">{choices.map((caption, index) => <span key={index} className="min-w-0 max-w-full [overflow-wrap:anywhere] px-2 py-1 rounded border border-sand/30 text-xs">{caption}</span>)}</div>}
    {!item.text_content && !media && <div className="text-sm">{isAr ? 'مرفق أو محتوى تفاعلي' : 'Attachment or interactive content'}{item.payload.kind ? ` · ${item.payload.kind}` : ''}</div>}
  </>;
}
export default function ManyChatMirror({ isAr, api = defaultApi, inbox, replyApi }: { isAr: boolean; api?: typeof defaultApi; inbox?: InboxApi | null; replyApi?: typeof ReplyApi }) {
  const inboxApi = inbox === undefined ? api === defaultApi ? liveInboxApi : null : inbox;
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedContact = searchParams.get('contact');
  const notifications = useManyChatNotifications();
  const [contactError, setContactError] = useState(false);
  const [stateFilter, setStateFilter] = useState<InboxFilter>('open');
  const [kindFilter, setKindFilter] = useState<InboxKind>('all');
  const refreshContacts = useRef<() => Promise<void>>(async () => {});
  const loadMoreContacts = useRef<() => Promise<void>>(async () => {});
  const removeContact = useRef<(id: string) => void>(() => {});
  const contactViewport = useRef<HTMLDivElement>(null);
  const contactSentinel = useRef<HTMLDivElement>(null);
  const [contacts, setContacts] = useState<MirrorContact[]>([]);
  const [sync, setSync] = useState<MirrorSync | null>(null);
  const [selected, setSelected] = useState<MirrorContact | null>(null);
  const historyViewport = useRef<HTMLDivElement | null>(null);
  const historyContent = useRef<HTMLDivElement | null>(null);
  const pinned = useRef(true);
  const lastScrollTop = useRef(0);
  const prependHeight = useRef<number | null>(null);
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  const refreshSelectedHistory = useRef<() => Promise<void>>(async () => {});
  const [items, setItems] = useState<MirrorItem[]>([]);
  const [cursor, setCursor] = useState<MirrorCursor>();
  const loadOlderHistory = useRef<() => Promise<void>>(async () => {});
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [events, setEvents] = useState(false);
  const [error, setError] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [moreContacts, setMoreContacts] = useState(false);
  const [details, setDetails] = useState(false);
  const selectContact = (contact: MirrorContact | null) => {
    setSelected(contact); setContactError(false);
    const params = new URLSearchParams(searchParams);
    if (contact) params.set('contact',contact.contact_id); else params.delete('contact');
    setSearchParams(params);
  };
  useEffect(() => {
    if (!requestedContact) { setSelected(null); return; }
    if (!/^\d+$/.test(requestedContact) || !inboxApi?.contact) return;
    let active = true;
    void inboxApi.contact(requestedContact).then(contact => { if (active) { setSelected(contact); setContactError(false); } })
      .catch(() => { if (active) setContactError(true); });
    return () => { active = false; };
  }, [requestedContact,inboxApi]);
  useEffect(() => { if (inboxApi) { void refreshContacts.current(); void refreshSelectedHistory.current(); } }, [notifications.cursor,inboxApi]);
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query), 300);
    return () => window.clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    let active = true;
    setContacts([]); setMoreContacts(false); setLoadingContacts(true);
    const feed = createContactFeed<MirrorContact>(offset => inboxApi ? inboxApi.list(offset, search.slice(0, 100), stateFilter, kindFilter) : api.listMirrorContacts(offset, search), row => row.contact_id, state => {
      setContacts(state.rows); setMoreContacts(state.more); setLoadingContacts(state.loading); setError(state.error);
      setSelected(current => current ? state.rows.find(row => row.contact_id === current.contact_id) || current : current);
    });
    const refresh = async () => {
      await Promise.all([feed.refresh(), api.readMirrorSync().then(state => { if (active) setSync(state); }).catch(() => {})]);
    };
    refreshContacts.current = refresh;
    loadMoreContacts.current = feed.loadMore;
    removeContact.current = feed.remove;
    if (contactViewport.current) contactViewport.current.scrollTop = 0;
    void refresh(); const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 15000);
    return () => { active = false; feed.dispose(); refreshContacts.current = async () => {}; loadMoreContacts.current = async () => {}; removeContact.current = () => {}; window.clearInterval(timer); };
  }, [api, inboxApi, search, stateFilter, kindFilter]);
  useEffect(() => {
    const root = contactViewport.current, target = contactSentinel.current;
    if (!root || !target || !moreContacts || loadingContacts || error) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) void loadMoreContacts.current(); }, { root, rootMargin: '160px' });
    observer.observe(target); return () => observer.disconnect();
  }, [moreContacts, loadingContacts, error, contacts.length, selected?.contact_id]);
  useEffect(() => { setDetails(false); }, [selected?.contact_id]);
  useEffect(() => {
    setItems([]); setCursor(undefined); setHistoryError(false); setLoading(Boolean(selected)); setLoadingOlder(false); setAwayFromLatest(false);
    pinned.current = true; prependHeight.current = null; lastScrollTop.current = 0;
    if (!selected) { refreshSelectedHistory.current = async () => {}; loadOlderHistory.current = async () => {}; return; }
    let active = true, first = true, busy = false, oldest: MirrorCursor | undefined;
    const refresh = async () => {
      if (busy) return; busy = true;
      try {
        const result = await api.readMirrorItems(selected.contact_id);
        if (!active) return;
        setItems(previous => mergeMirrorItems(previous, result.items));
        if (first) { oldest = result.next; setCursor(oldest); first = false; }
        setHistoryError(false);
      } catch { if (active) setHistoryError(true); }
      finally { busy = false; if (active) setLoading(false); }
    };
    const older = async () => {
      if (busy || !oldest) return; busy = true; setLoadingOlder(true);
      try {
        const result = await api.readMirrorItems(selected.contact_id, oldest);
        if (!active) return;
        const viewport = historyViewport.current;
        prependHeight.current = viewport ? viewport.scrollHeight - viewport.scrollTop : null;
        pinned.current = false; setAwayFromLatest(true);
        setItems(previous => mergeMirrorItems(previous, result.items));
        oldest = result.next; setCursor(oldest); setHistoryError(false);
      } catch { if (active) setHistoryError(true); }
      finally { busy = false; if (active) setLoadingOlder(false); }
    };
    refreshSelectedHistory.current = refresh;
    loadOlderHistory.current = older;
    void refresh(); const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 15000);
    return () => { active = false; refreshSelectedHistory.current = async () => {}; loadOlderHistory.current = async () => {}; window.clearInterval(timer); };
  }, [selected?.contact_id, api]);
  useEffect(() => {
    if (!selected || loading || historyError || awayFromLatest || !inboxApi?.markRead) return;
    let active = true;
    const contact = selected.contact_id, keys = loadedIncomingKeys(items);
    if (!keys.length) return;
    const read = () => {
      if (document.hidden || !document.hasFocus()) return;
      void inboxApi.markRead!(contact,keys).then(result => {
        if (!active) return;
        setContacts(rows => rows.map(row => row.contact_id === contact ? { ...row, unread_count: result.unread_count } : row));
        refreshNotifications();
      }).catch(() => {});
    };
    read(); document.addEventListener('visibilitychange',read); window.addEventListener('focus',read);
    return () => { active = false; document.removeEventListener('visibilitychange',read); window.removeEventListener('focus',read); };
  }, [selected?.contact_id,items,loading,historyError,awayFromLatest,inboxApi]);
  useLayoutEffect(() => {
    const viewport = historyViewport.current;
    if (!viewport || loading) return;
    if (prependHeight.current !== null) { viewport.scrollTop = viewport.scrollHeight - prependHeight.current; prependHeight.current = null; }
    else if (pinned.current) viewport.scrollTop = viewport.scrollHeight;
    lastScrollTop.current = viewport.scrollTop;
  }, [items, loading, events]);
  useEffect(() => {
    const viewport = historyViewport.current, content = historyContent.current;
    if (!viewport || !content) return;
    const observer = new ResizeObserver(() => { if (pinned.current && prependHeight.current === null) { viewport.scrollTop = viewport.scrollHeight; lastScrollTop.current = viewport.scrollTop; } });
    observer.observe(viewport); observer.observe(content); return () => observer.disconnect();
  }, [selected?.contact_id]);
  const scrollHistory = () => {
    const viewport = historyViewport.current;
    if (!viewport) return;
    if (viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 60) { pinned.current = true; setAwayFromLatest(false); }
    else if (viewport.scrollTop < lastScrollTop.current - 1) { pinned.current = false; setAwayFromLatest(true); }
    lastScrollTop.current = viewport.scrollTop;
    if (!pinned.current && viewport.scrollTop < 40) void loadOlderHistory.current();
  };
  const visibleItems = items.filter(item => events || item.item_kind === 'message');
  const visible = contacts;
  return <div className={`flex flex-1 min-h-0 flex-col ${selected ? 'fixed inset-0 z-40 h-(--app-height) bg-white md:static md:z-auto md:h-auto' : ''}`} dir={isAr ? 'rtl' : 'ltr'}>
    <div className="border-b border-sand/20 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-sm shrink-0">
      <div className="flex items-center gap-2"><MessageCircle size={16} className="text-copper"/><strong>{isAr ? 'الرقم الموحد' : 'Unified number'}</strong><span className="text-xs text-charcoal/45">{sync ? sync.conversations_discovered.toLocaleString() : ''}</span></div>
      <div className="flex items-center gap-3">{selected && <label className="text-[11px] text-charcoal/50 flex items-center gap-1.5"><input type="checkbox" checked={events} onChange={e => setEvents(e.target.checked)}/>{isAr ? 'أحداث النظام' : 'System activity'}</label>}<span className="hidden sm:inline text-[10px] text-charcoal/45" title={sync?.last_successful_at ? formatTime(sync.last_successful_at, isAr) : undefined}>{sync?.last_successful_at ? `${isAr ? 'آخر مزامنة' : 'Last sync'} ${chatListTime(sync.last_successful_at, isAr)}` : isAr ? 'لم تُفعّل المزامنة بعد' : 'Sync has not been activated'}</span><button type="button" aria-label={isAr ? 'تحديث المحادثات' : 'Refresh conversations'} onClick={() => { void refreshContacts.current(); void refreshSelectedHistory.current(); }} className="p-1.5 rounded-lg text-charcoal/50 hover:bg-cream"><RefreshCw size={14} className={loadingContacts ? 'animate-spin' : ''}/></button></div>
    </div>
    {error && <div role="alert" className="px-4 py-2 bg-amber-50 text-amber-900 text-xs">{isAr ? 'تعذر تحميل المحادثات. يمكنك إعادة المحاولة.' : 'Conversations could not be loaded. You can try again.'}</div>}
    {contactError && <div role="alert" className="px-4 py-2 bg-amber-50 text-amber-900 text-xs">{isAr ? 'تعذر فتح المحادثة المطلوبة.' : 'The requested conversation could not be opened.'}</div>}
    {sync && sync.state !== 'ready' && <div className="px-4 py-2 bg-sand/10 text-xs">{sync.state === 'syncing' ? isAr ? 'جارٍ تحديث المحادثات' : 'Updating conversations' : `${isAr ? 'المحادثات المتاحة' : 'Available conversations'}: ${sync.conversations_completed.toLocaleString()} / ${sync.conversations_discovered.toLocaleString()}`}</div>}
    <div className="flex flex-1 min-h-0">
      <aside className={`w-full md:w-[360px] shrink-0 border-e border-sand/20 flex-col ${selected ? 'hidden md:flex' : 'flex'}`}>
        <div className="px-3 py-2 shrink-0"><div className="relative"><Search size={14} className="absolute start-2.5 top-1/2 -translate-y-1/2 text-charcoal/40"/><input aria-label={isAr ? 'بحث في جميع المحادثات' : 'Search all conversations'} placeholder={isAr ? 'ابحث بالاسم أو الرقم أو الرسالة' : 'Search name, phone or message'} value={query} onChange={e => setQuery(e.target.value)} className="w-full py-1.5 ps-8 pe-2 bg-cream/60 border-0 rounded-lg text-sm focus:ring-2 focus:ring-copper/30" /></div></div>
        {inboxApi && <div className="px-3 pb-2 space-y-1.5 border-b border-sand/10 shrink-0">
          <div role="group" aria-label={isAr ? 'نوع المحادثة' : 'Conversation type'} className="flex gap-1">{(['all','clients','other'] as const).map(kind => <button type="button" key={kind} aria-pressed={kindFilter === kind} onClick={() => setKindFilter(kind)} className={`flex-1 py-1.5 rounded-lg text-xs font-semibold ${kindFilter === kind ? 'bg-copper text-white' : 'bg-cream/60 text-charcoal/60 hover:bg-cream'}`}>{kind === 'all' ? isAr ? 'الكل' : 'All' : kind === 'clients' ? isAr ? 'العملاء' : 'Clients' : isAr ? 'أخرى' : 'Other'}</button>)}</div>
          <div role="group" aria-label={isAr ? 'حالة المحادثة' : 'Conversation state'} className="flex gap-1">{(['open','closed','all'] as const).map(state => <button type="button" key={state} aria-pressed={stateFilter === state} onClick={() => setStateFilter(state)} className={`py-1 px-2.5 rounded-full text-[11px] font-medium whitespace-nowrap ${stateFilter === state ? 'bg-copper/15 text-copper font-semibold' : 'text-charcoal/50 hover:bg-cream'}`}>{state === 'open' ? isAr ? 'مفتوحة' : 'Open' : state === 'closed' ? isAr ? 'مغلقة' : 'Closed' : isAr ? 'الكل' : 'All'}</button>)}</div>
        </div>}
        <div ref={contactViewport} aria-label={isAr ? 'قائمة المحادثات' : 'Conversation list'} className="overflow-y-auto flex-1 min-h-0">
          {visible.map(c => {
            const name = (c as Partial<InboxContact>).client_name || c.display_name || c.whatsapp_id || c.contact_id;
            const message = (c as Partial<InboxContact>).last_message;
            const unread = (c as Partial<InboxContact>).unread_count ?? 0;
            return <button type="button" key={c.contact_id} aria-current={selected?.contact_id === c.contact_id ? 'true' : undefined} onClick={() => selectContact(c)} className={`w-full text-start px-3 py-2.5 flex items-start gap-2.5 border-b border-sand/10 transition-colors ${selected?.contact_id === c.contact_id ? 'bg-copper/10' : unread > 0 ? 'bg-cream/40 hover:bg-cream' : 'hover:bg-cream/50'}`}>
              <span aria-hidden="true" className={`w-10 h-10 rounded-full text-white flex items-center justify-center shrink-0 text-sm font-semibold ${unread > 0 ? 'bg-copper' : 'bg-charcoal/30'}`}>{name.trim().charAt(0).toUpperCase() || '#'}</span>
              <span className="flex-1 min-w-0"><span className="flex items-baseline gap-2"><span className={`text-sm truncate ${unread > 0 ? 'font-bold text-chocolate' : 'font-semibold text-charcoal'}`}>{name}</span><time dateTime={message?.at} title={message?.at ? formatTime(message.at, isAr) : undefined} className="ms-auto text-[10px] text-charcoal/50 shrink-0" dir="auto">{chatListTime(message?.at, isAr)}</time></span>
                <span className="flex items-center gap-1.5 mt-0.5"><span title={lastMessageText(message, isAr)} className={`text-xs truncate flex-1 ${unread > 0 ? 'text-charcoal font-medium' : 'text-charcoal/55'}`} dir="auto">{lastMessageText(message, isAr)}</span>{unread > 0 && <span aria-label={isAr ? `${unread} رسائل غير مقروءة` : `${unread} unread messages`} className="inline-flex items-center justify-center min-w-[18px] h-[18px] rounded-full bg-copper text-white text-[10px] font-bold px-1.5 shrink-0">{unread > 99 ? '99+' : unread}</span>}</span>
                {(c as Partial<InboxContact>).inbox_state === 'closed' && <span className="text-[9px] rounded-full bg-charcoal/5 text-charcoal/50 px-1.5">{isAr ? 'مغلقة' : 'Closed'}</span>}
              </span>
            </button>;
          })}
          <div ref={contactSentinel} aria-hidden="true" className="h-px"/>
          {loadingContacts && <p role="status" className="p-3 flex justify-center items-center gap-2 text-xs text-charcoal/50"><Loader2 size={14} className="animate-spin"/>{isAr ? 'جارٍ تحميل المحادثات' : 'Loading conversations'}</p>}
          {error && <button type="button" onClick={() => void (contacts.length ? loadMoreContacts.current() : refreshContacts.current())} className="block mx-auto text-xs text-copper py-3">{isAr ? 'إعادة المحاولة' : 'Try again'}</button>}
          {!visible.length && !error && !loadingContacts && <p className="p-5 text-sm text-gray-500">{search || inboxApi ? isAr ? 'لا توجد محادثات تطابق الفلاتر' : 'No conversations match these filters' : isAr ? 'لا توجد محادثات محفوظة هنا بعد' : 'No conversations have been archived here yet'}</p>}
        </div>
      </aside>
      <main data-manychat-contact={selected?.contact_id} className={`flex-1 min-w-0 min-h-0 flex-col ${selected ? 'flex' : 'hidden md:flex'}`}>
        {selected ? <>
          {inboxApi ? <ManyChatClientPanel key={selected.contact_id} contact={selected} isAr={isAr} api={inboxApi} onUpdated={() => { const remove = removeContact.current; void inboxApi.context(selected.contact_id).then(context => { if (stateFilter !== 'all' && context.state !== stateFilter) remove(selected.contact_id); }).catch(() => {}); void refreshContacts.current(); }} onBack={() => selectContact(null)}/> : <><div className="p-3 border-b border-sand/20 flex justify-between gap-2 items-center">
            <div className="min-w-0"><button onClick={() => selectContact(null)} className="md:hidden text-sm me-3">{isAr ? 'رجوع' : 'Back'}</button><strong className="break-words">{selected.display_name}</strong></div>
            <button onClick={() => setDetails(v => !v)} className="text-xs shrink-0 text-primary">{isAr ? 'بيانات العميل' : 'Contact details'}</button>
          </div>
          {details && <div className="px-4 py-3 border-b border-sand/20 max-h-60 overflow-auto text-xs">
            <p dir="ltr">{selected.phone || selected.whatsapp_id}</p>
            <div className="flex flex-wrap gap-1 my-2">{selected.profile.tags?.map((tag, i) => <span key={i} className="px-2 py-1 rounded bg-sand/20">{tag.tag_name || tag.title || tag.name}</span>)}</div>
            <dl className="space-y-1">{selected.profile.fields?.map((field, i) => <div key={i} className="flex gap-3"><dt className="text-gray-500">{field.field?.caption || field.caption || field.title || field.name}</dt><dd className="break-words">{valueText(field.value ?? field.field_value)}</dd></div>)}</dl>
          </div>}</>}
          <div className="relative flex-1 min-h-0 flex flex-col bg-cream/25">
          <div ref={historyViewport} onScroll={scrollHistory} aria-label={isAr ? 'رسائل المحادثة' : 'Conversation messages'} className="flex-1 min-h-0 overflow-auto" style={{overflowAnchor:'none'}}>
            <div ref={historyContent} className="px-4 py-3 space-y-2">
            {cursor && <div className="flex justify-center py-1"><button type="button" disabled={loadingOlder || loading} onClick={() => void loadOlderHistory.current()} className="inline-flex items-center gap-1.5 rounded-full bg-charcoal/5 text-charcoal/55 text-[11px] py-1 px-3 disabled:opacity-50">{loadingOlder && <Loader2 size={12} className="animate-spin"/>}{isAr ? 'تحميل الرسائل الأقدم' : 'Load older messages'}</button></div>}
            {loading && <p role="status" className="text-sm text-charcoal/50 text-center py-6">{isAr ? 'جارٍ تحميل الرسائل' : 'Loading messages'}</p>}
            {historyError && <div role="alert" className="text-xs text-red-700 text-center py-2">{isAr ? 'تعذر تحميل الرسائل.' : 'Messages could not be loaded.'} <button type="button" className="underline" onClick={() => void (cursor ? loadOlderHistory.current() : refreshSelectedHistory.current())}>{isAr ? 'إعادة المحاولة' : 'Try again'}</button></div>}
            {!loading && !historyError && !visibleItems.length && <p className="text-xs text-charcoal/40 text-center py-8">{isAr ? 'لا توجد رسائل في هذه المحادثة بعد' : 'No messages in this conversation yet'}</p>}
            {visibleItems.map((item,index) => <Fragment key={`${item.channel}:${item.source_key}`}>
              {(index === 0 || chatDay(item.occurred_at,isAr) !== chatDay(visibleItems[index-1]!.occurred_at,isAr)) && <div className="text-center py-2"><span className="text-[11px] text-charcoal/50 bg-sand/20 rounded-full px-3 py-1">{chatDay(item.occurred_at,isAr)}</span></div>}
              {item.item_kind === 'system' ? <div className="text-center text-[10px] text-charcoal/40">{item.payload.sourceEventType} · {chatClock(item.occurred_at, isAr)}</div> :
              <div className={`flex ${item.direction === 'out' ? 'justify-end' : 'justify-start'}`}><div className={`max-w-[75%] sm:max-w-[65%] rounded-2xl px-3.5 py-2 shadow-sm ${item.direction === 'out' ? 'bg-copper/10 rounded-ee-sm' : 'bg-white border border-sand/15 rounded-es-sm'}`}>
                <MessageContent item={item} isAr={isAr}/>
                {item.payload.authorLabel && <div className="text-[10px] mt-1 text-charcoal/50">{item.payload.authorLabel}</div>}
                <time dateTime={item.occurred_at} title={formatTime(item.occurred_at,isAr)} className="block text-[10px] mt-1 text-end text-charcoal/45" dir="auto">{chatClock(item.occurred_at, isAr)}</time>
              </div></div>}
            </Fragment>)}
            </div>
          </div>
          {awayFromLatest && <button type="button" aria-label={isAr ? 'الانتقال إلى آخر رسالة' : 'Jump to latest message'} onClick={() => { pinned.current = true; setAwayFromLatest(false); if (historyViewport.current) { historyViewport.current.scrollTop=historyViewport.current.scrollHeight; lastScrollTop.current=historyViewport.current.scrollTop; } }} className="absolute bottom-3 end-3 p-2 rounded-full bg-white shadow-md border border-sand/25 text-copper"><ArrowDown size={16}/></button>}
          </div>
          <ManyChatReplyComposer accountId={selected.account_id} contactId={selected.contact_id} isAr={isAr}
            api={replyApi}
            mirroredEventIds={items.flatMap(item => typeof item.payload.sourceEventId === 'string' ? [item.payload.sourceEventId] : [])}
            onRecorded={() => { void refreshSelectedHistory.current(); void refreshContacts.current(); }} />
        </> : <div className="m-auto text-charcoal/35 flex flex-col items-center gap-3 text-sm"><MessageCircle size={38} strokeWidth={1.5}/><span>{isAr ? 'اختر محادثة لبدء الرد' : 'Choose a chat to reply'}</span></div>}
      </main>
    </div>
  </div>;
}

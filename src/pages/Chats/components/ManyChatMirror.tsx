import { useEffect, useRef, useState } from 'react';
import { listMirrorContacts, readMirrorItems, readMirrorSync, mergeMirrorItems } from '@/lib/manychatMirror/client';
import type { MirrorContact, MirrorCursor, MirrorItem, MirrorSync } from '@/lib/manychatMirror/client';
import { mirrorMedia, mirrorChoices } from '@/lib/manychatMirror/content';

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
export default function ManyChatMirror({ isAr, api = defaultApi }: { isAr: boolean; api?: typeof defaultApi }) {
  const [contacts, setContacts] = useState<MirrorContact[]>([]);
  const [sync, setSync] = useState<MirrorSync | null>(null);
  const [selected, setSelected] = useState<MirrorContact | null>(null);
  const activeContact = useRef<string | null>(null);
  activeContact.current = selected?.contact_id || null;
  const historyViewport = useRef<HTMLDivElement | null>(null);
  const [items, setItems] = useState<MirrorItem[]>([]);
  const [cursor, setCursor] = useState<MirrorCursor>();
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const activeSearch = useRef('');
  activeSearch.current = search;
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [events, setEvents] = useState(false);
  const [error, setError] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [moreContacts, setMoreContacts] = useState(false);
  const [offset, setOffset] = useState(0);
  const [details, setDetails] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query), 300);
    return () => window.clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    let active = true, first = true;
    setContacts([]); setOffset(0); setMoreContacts(false);
    const refresh = async () => {
      try {
        const [rows, state] = await Promise.all([api.listMirrorContacts(0, search), api.readMirrorSync()]);
        if (!active) return;
        setContacts(previous => [...new Map([...previous, ...rows].map(c => [c.contact_id, c])).values()]
          .sort((a, b) => (b.last_activity_at || '').localeCompare(a.last_activity_at || '')));
        setSync(state); setError(false);
        if (first) { setOffset(rows.length); setMoreContacts(rows.length === 60); first = false; }
        setSelected(current => current ? rows.find(row => row.contact_id === current.contact_id) || current : current);
      } catch { if (active) setError(true); }
    };
    void refresh(); const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [api, search]);
  useEffect(() => {
    setItems([]); setCursor(undefined); setHistoryError(false); setDetails(false);
    if (!selected) return;
    let active = true, first = true;
    const refresh = async () => {
      try {
        const result = await api.readMirrorItems(selected.contact_id);
        if (!active) return;
        const viewport = historyViewport.current;
        const followLatest = first || (viewport && viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 80);
        setItems(previous => mergeMirrorItems(previous, result.items));
        if (first) { setCursor(result.next); first = false; }
        if (followLatest) requestAnimationFrame(() => { if (active && historyViewport.current) historyViewport.current.scrollTop = historyViewport.current.scrollHeight; });
        setHistoryError(false);
      } catch { if (active) setHistoryError(true); }
    };
    void refresh(); const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [selected?.contact_id, api]);
  const loadContacts = async () => {
    if (loadingContacts) return;
    const term = search; setLoadingContacts(true);
    try {
      const rows = await api.listMirrorContacts(offset, term);
      if (activeSearch.current !== term) return;
      setContacts(previous => [...new Map([...previous, ...rows].map(c => [c.contact_id, c])).values()]);
      setOffset(offset + rows.length); setMoreContacts(rows.length === 60);
    } catch { if (activeSearch.current === term) setError(true); }
    finally { setLoadingContacts(false); }
  };
  const older = async () => {
    if (!selected || !cursor || loading) return;
    const id = selected.contact_id; setLoading(true);
    const previousHeight = historyViewport.current?.scrollHeight || 0;
    const previousTop = historyViewport.current?.scrollTop || 0;
    try {
      const result = await api.readMirrorItems(id, cursor);
      // Selection changes remount the detail via the parent effect; discard a
      // stale older-page response instead of mixing customer conversations.
      if (activeContact.current !== id) return;
      setItems(previous => mergeMirrorItems(previous, result.items)); setCursor(result.next);
      requestAnimationFrame(() => { if (activeContact.current === id && historyViewport.current) historyViewport.current.scrollTop = historyViewport.current.scrollHeight - previousHeight + previousTop; });
    } catch { if (activeContact.current === id) setHistoryError(true); } finally { setLoading(false); }
  };
  const visible = contacts;
  return <div className="flex flex-1 min-h-0 flex-col" dir={isAr ? 'rtl' : 'ltr'}>
    <div className="border-b border-sand/20 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-sm">
      <div><strong>ManyChat</strong><span className="mx-2 text-gray-500">{isAr ? 'سجل المحادثات' : 'Conversation history'}</span></div>
      <span className="text-xs text-gray-500">{sync?.last_successful_at ? `${isAr ? 'آخر مزامنة' : 'Last sync'}: ${formatTime(sync.last_successful_at, isAr)}` : isAr ? 'لم تُفعّل المزامنة بعد' : 'Sync has not been activated'}</span>
    </div>
    {error && <div role="alert" className="px-4 py-3 bg-amber-50 text-amber-900 text-sm">{isAr ? 'تعذر تحميل سجل ManyChat. قد لا تكون المزامنة مفعلة بعد.' : 'ManyChat history is unavailable. Sync may not be activated yet.'}</div>}
    {sync && sync.state !== 'ready' && <div className="px-4 py-2 bg-sand/10 text-xs">{sync.state === 'syncing' ? isAr ? 'جارٍ حفظ آخر تحديثات المحادثات' : 'Saving the latest conversation updates' : `${isAr ? 'المحادثات المحفوظة' : 'Archived conversations'}: ${sync.conversations_completed.toLocaleString()} / ${sync.conversations_discovered.toLocaleString()}`}</div>}
    <div className="flex flex-1 min-h-0">
      <aside className={`w-full md:w-80 shrink-0 border-e border-sand/20 flex-col ${selected ? 'hidden md:flex' : 'flex'}`}>
        <input aria-label={isAr ? 'بحث في جميع المحادثات' : 'Search all conversations'} placeholder={isAr ? 'ابحث بالاسم أو الرقم' : 'Search name or phone'} value={query} onChange={e => setQuery(e.target.value)} className="m-3 p-2 border border-sand/30 rounded-lg text-sm" />
        <div className="overflow-y-auto flex-1">
          {visible.map(c => <button key={c.contact_id} onClick={() => setSelected(c)} className={`w-full text-start px-4 py-3 border-b border-sand/10 ${selected?.contact_id === c.contact_id ? 'bg-sand/20' : 'hover:bg-sand/10'}`}>
            <div className="font-medium truncate">{c.display_name || c.whatsapp_id || c.contact_id}</div>
            <div className="text-xs text-gray-500 mt-1">{c.phone || c.whatsapp_id}</div>
            <div className="text-[11px] text-gray-400 mt-1">{formatTime(c.last_activity_at, isAr)}</div>
          </button>)}
          {moreContacts && <button disabled={loadingContacts} onClick={() => void loadContacts()} className="w-full p-3 text-sm text-primary">{isAr ? 'تحميل المزيد من المحادثات' : 'Load more conversations'}</button>}
          {!visible.length && !error && <p className="p-5 text-sm text-gray-500">{isAr ? 'لا توجد محادثات محفوظة هنا بعد' : 'No conversations have been archived here yet'}</p>}
        </div>
      </aside>
      <main data-manychat-contact={selected?.contact_id} className={`flex-1 min-w-0 flex-col ${selected ? 'flex' : 'hidden md:flex'}`}>
        {selected ? <>
          <div className="p-3 border-b border-sand/20 flex justify-between gap-2 items-center">
            <div className="min-w-0"><button onClick={() => setSelected(null)} className="md:hidden text-sm me-3">{isAr ? 'رجوع' : 'Back'}</button><strong className="break-words">{selected.display_name}</strong></div>
            <button onClick={() => setDetails(v => !v)} className="text-xs shrink-0 text-primary">{isAr ? 'بيانات العميل' : 'Contact details'}</button>
          </div>
          {details && <div className="px-4 py-3 border-b border-sand/20 max-h-60 overflow-auto text-xs">
            <p dir="ltr">{selected.phone || selected.whatsapp_id}</p>
            <div className="flex flex-wrap gap-1 my-2">{selected.profile.tags?.map((tag, i) => <span key={i} className="px-2 py-1 rounded bg-sand/20">{tag.tag_name || tag.title || tag.name}</span>)}</div>
            <dl className="space-y-1">{selected.profile.fields?.map((field, i) => <div key={i} className="flex gap-3"><dt className="text-gray-500">{field.field?.caption || field.caption || field.title || field.name}</dt><dd className="break-words">{valueText(field.value ?? field.field_value)}</dd></div>)}</dl>
          </div>}
          <div ref={historyViewport} className="flex-1 min-h-0 overflow-auto px-4 py-3 space-y-3">
            <label className="block text-xs text-gray-500"><input type="checkbox" checked={events} onChange={e => setEvents(e.target.checked)} className="me-2" />{isAr ? 'إظهار أحداث النظام' : 'Show system activity'}</label>
            {cursor && <button disabled={loading} onClick={() => void older()} className="block mx-auto text-sm text-primary">{isAr ? 'تحميل الرسائل الأقدم' : 'Load older messages'}</button>}
            {historyError && <p role="alert" className="text-sm text-red-700">{isAr ? 'تعذر تحميل الرسائل. ستتم إعادة المحاولة.' : 'Messages could not be loaded. Retrying shortly.'}</p>}
            {items.filter(item => events || item.item_kind === 'message').map(item => item.item_kind === 'system' ? <div key={item.source_key} className="text-center text-[11px] text-gray-400">{item.payload.sourceEventType} · {formatTime(item.occurred_at, isAr)}</div> :
              <div key={item.source_key} className={`flex ${item.direction === 'out' ? 'justify-end' : 'justify-start'}`}><div className={`max-w-[88%] md:max-w-[75%] rounded-2xl px-4 py-3 ${item.direction === 'out' ? 'bg-sand/20' : 'bg-gray-50 border border-gray-100'}`}>
                <MessageContent key={`${item.channel}:${item.source_key}`} item={item} isAr={isAr} />
                {item.payload.authorLabel && <div className="text-[10px] mt-2 text-gray-500">{item.payload.authorLabel}</div>}
                <div className="text-[10px] mt-2 text-gray-400" dir="ltr">{formatTime(item.occurred_at, isAr)} · {item.channel}</div>
              </div></div>)}
          </div>
          <div className="p-3 border-t border-sand/20 text-center text-xs text-gray-500">{isAr ? 'هذا السجل للعرض فقط. إرسال الردود متاح في ManyChat.' : 'Read-only history. Send replies in ManyChat.'}</div>
        </> : <div className="m-auto text-gray-400 text-sm">{isAr ? 'اختر محادثة لعرض سجلها' : 'Select a conversation to view its history'}</div>}
      </main>
    </div>
  </div>;
}

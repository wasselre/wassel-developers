import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Loader2, MessageCircle, RefreshCw } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import { clientHistory, type ClientConversation, type ClientHistoryApi } from '@/lib/manychatClientHistory/client';
import { mergeMirrorItems, readMirrorItems, type MirrorCursor, type MirrorItem } from '@/lib/manychatMirror/client';
import { MANYCHAT_CONVERSATION_ACCOUNT, manychatConversationUrl } from '@/lib/manychatConversation';
import ManyChatReplyComposer from '@/pages/Chats/components/ManyChatReplyComposer';
import { mirrorChoices, mirrorMedia } from '@/lib/manychatMirror/content';
import { chatClock, chatDay, chatListTime } from '@/lib/manychatInbox/presentation';

interface ClientManyChatModalProps {
  clientId?: string; contactId?: string; clientName?: string | null; isAr: boolean; onClose: () => void; api?: ClientHistoryApi;
}

function MessageBody({ item, isAr }: { item: MirrorItem; isAr: boolean }) {
  const media = mirrorMedia(item.payload), choices = mirrorChoices(item.payload);
  const label = media?.title || (media?.type === 'image' ? isAr ? 'صورة' : 'Image' : media?.type === 'video' ? isAr ? 'فيديو' : 'Video' : media?.type === 'audio' ? isAr ? 'رسالة صوتية' : 'Audio message' : isAr ? 'ملف مرفق' : 'Attached file');
  return <>
    {item.text_content && <div className="whitespace-pre-wrap break-words text-sm leading-relaxed" dir="auto">{item.text_content}</div>}
    {media && <a href={media.url} target="_blank" rel="noopener noreferrer" className="block mt-1 text-sm text-primary underline break-words">
      {media.type === 'image' && <img src={media.url} referrerPolicy="no-referrer" loading="lazy" alt={label} className="max-h-60 rounded-lg object-contain mb-1" />}{label}
    </a>}
    {choices.length > 0 && <div className="flex flex-wrap gap-1 mt-2">{choices.map((caption, index) => <span key={index} className="min-w-0 max-w-full [overflow-wrap:anywhere] px-2 py-1 rounded border border-sand/30 text-xs">{caption}</span>)}</div>}
    {!item.text_content && !media && !choices.length && <div className="text-sm text-charcoal/60">{isAr ? 'مرفق أو محتوى تفاعلي' : 'Attachment or interactive content'}</div>}
  </>;
}

/** A client's unified-number (ManyChat) conversations, read-only, with the Open in ManyChat footer — embeddable (the follow-up popup) or inside ClientManyChatModal. */
export function ClientManyChatThread({ clientId, contactId, clientName, isAr, api: suppliedApi, className = 'h-full' }: Omit<ClientManyChatModalProps, 'onClose'> & { className?: string }) {
  // Client launches keep the permission-checked client RPCs. Dashboard contacts
  // without a linked client use the same RLS-protected history as the inbox.
  const api = useMemo<ClientHistoryApi>(() => suppliedApi ?? (clientId ? clientHistory : {
    contacts: async () => contactId && manychatConversationUrl(MANYCHAT_CONVERSATION_ACCOUNT, contactId) ? [{
      account_id: MANYCHAT_CONVERSATION_ACCOUNT, contact_id: contactId, display_name: clientName ?? '',
      phone: null, whatsapp_id: null, last_activity_at: null, history_complete: false,
    }] : [],
    items: async (_client, contact, cursor) => readMirrorItems(contact, cursor),
  }), [suppliedApi, clientId, contactId, clientName]);
  const historyClient = clientId ?? '';
  const [contacts, setContacts] = useState<ClientConversation[] | null>(null);
  const [contactsError, setContactsError] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [items, setItems] = useState<MirrorItem[]>([]);
  const [cursor, setCursor] = useState<MirrorCursor>();
  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const viewport = useRef<HTMLDivElement>(null);
  const keepFromBottom = useRef<number | null>(null);
  const historyGeneration = useRef(0);


  useEffect(() => {
    let active = true;
    setContacts(null); setContactsError(false); setSelected(null);
    api.contacts(historyClient).then(rows => { if (active) {
      // Exact-contact launches must never silently fall back to another person.
      const visible = contactId ? rows.filter(row => row.contact_id === contactId) : rows;
      setContacts(visible); setSelected(visible[0]?.contact_id ?? null);
    } })
      .catch(() => { if (active) setContactsError(true); });
    return () => { active = false; };
  }, [api, historyClient, contactId, attempt]);

  useEffect(() => {
    historyGeneration.current += 1;
    setLoadingOlder(false); setLoading(false);
    setItems([]); setCursor(undefined); setHistoryError(false); keepFromBottom.current = null;
    if (!selected) return;
    let active = true; setLoading(true);
    api.items(historyClient, selected).then(page => { if (active) { setItems(mergeMirrorItems([], page.items)); setCursor(page.next); } })
      .catch(() => { if (active) setHistoryError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; historyGeneration.current += 1; };
  }, [api, historyClient, selected, attempt]);

  const loadOlder = async () => {
    if (!selected || !cursor || loadingOlder) return;
    const generation = historyGeneration.current;
    setLoadingOlder(true);
    try {
      const page = await api.items(historyClient, selected, cursor);
      if (generation !== historyGeneration.current) return;
      const el = viewport.current; keepFromBottom.current = el ? el.scrollHeight - el.scrollTop : null;
      setItems(previous => mergeMirrorItems(previous, page.items)); setCursor(page.next); setHistoryError(false);
    } catch { if (generation === historyGeneration.current) setHistoryError(true); }
    finally { if (generation === historyGeneration.current) setLoadingOlder(false); }
  };

  // Open on the latest message; keep the reading position when older pages arrive.
  useLayoutEffect(() => {
    const el = viewport.current; if (!el) return;
    el.scrollTop = keepFromBottom.current === null ? el.scrollHeight : el.scrollHeight - keepFromBottom.current;
    keepFromBottom.current = null;
  }, [items]);

  const messages = items.filter(item => item.item_kind === 'message');
  const selectedContact = contacts?.find(contact => contact.contact_id === selected);
  return <div className={`${className} min-h-0 flex flex-col`} dir={isAr ? 'rtl' : 'ltr'}>
      {contacts && contacts.length > 1 && <div role="tablist" aria-label={isAr ? 'المحادثات' : 'Conversations'} className="flex gap-2 overflow-x-auto px-4 py-2 border-b border-sand/20 shrink-0">
        {contacts.map(c => <button key={c.contact_id} type="button" role="tab" aria-selected={selected === c.contact_id} onClick={() => setSelected(c.contact_id)}
          className={`shrink-0 px-3 py-1.5 rounded-xl text-xs transition-colors ${selected === c.contact_id ? 'bg-copper text-white' : 'bg-sand/10 text-charcoal/60 hover:bg-sand/20'}`}>
          {c.display_name || c.phone || c.whatsapp_id}{c.last_activity_at ? ` · ${chatListTime(c.last_activity_at, isAr)}` : ''}
        </button>)}
      </div>}
      <div ref={viewport} aria-label={isAr ? 'رسائل المحادثة' : 'Conversation messages'} className="flex-1 min-h-0 overflow-auto bg-cream/25" style={{ overflowAnchor: 'none' }}>
        <div className="px-4 py-3 space-y-2">
          {contactsError && <ErrorLine isAr={isAr} onRetry={() => setAttempt(n => n + 1)} />}
          {!contacts && !contactsError && <Status text={isAr ? 'جارٍ تحميل المحادثة' : 'Loading conversation'} />}
          {contacts && !contacts.length && <div className="py-16 flex flex-col items-center gap-3 text-sm text-charcoal/45 text-center">
            <MessageCircle size={36} strokeWidth={1.5} />{isAr ? 'لا توجد محادثة على الرقم الموحد لهذا العميل' : 'This client has no conversation on the unified number'}
          </div>}
          {cursor && <div className="flex justify-center py-1"><button type="button" disabled={loadingOlder} onClick={() => void loadOlder()} className="inline-flex items-center gap-1.5 rounded-full bg-charcoal/5 text-charcoal/55 text-[11px] py-1 px-3 disabled:opacity-50">
            {loadingOlder && <Loader2 size={12} className="animate-spin" />}{isAr ? 'تحميل الرسائل الأقدم' : 'Load older messages'}</button></div>}
          {loading && <Status text={isAr ? 'جارٍ تحميل الرسائل' : 'Loading messages'} />}
          {historyError && <ErrorLine isAr={isAr} onRetry={() => cursor ? void loadOlder() : setAttempt(n => n + 1)} />}
          {selected && !loading && !historyError && !messages.length && <p className="text-xs text-charcoal/40 text-center py-8">{isAr ? 'لا توجد رسائل في هذه المحادثة بعد' : 'No messages in this conversation yet'}</p>}
          {messages.map((item, index) => <Fragment key={`${item.channel}:${item.source_key}`}>
            {(index === 0 || chatDay(item.occurred_at, isAr) !== chatDay(messages[index - 1]!.occurred_at, isAr)) && <div className="text-center py-2"><span className="text-[11px] text-charcoal/50 bg-sand/20 rounded-full px-3 py-1">{chatDay(item.occurred_at, isAr)}</span></div>}
            <div className={`flex ${item.direction === 'out' ? 'justify-end' : 'justify-start'}`}><div className={`max-w-[80%] rounded-2xl px-3.5 py-2 shadow-sm ${item.direction === 'out' ? 'bg-copper/10 rounded-ee-sm' : 'bg-white border border-sand/15 rounded-es-sm'}`}>
              <MessageBody item={item} isAr={isAr} />
              {item.payload.authorLabel && <div className="text-[10px] mt-1 text-charcoal/50">{item.payload.authorLabel}</div>}
              <time dateTime={item.occurred_at} className="block text-[10px] mt-1 text-end text-charcoal/45" dir="auto">{chatClock(item.occurred_at, isAr)}</time>
            </div></div>
          </Fragment>)}
        </div>
      </div>
      {selectedContact && <ManyChatReplyComposer accountId={selectedContact.account_id} contactId={selectedContact.contact_id} isAr={isAr} />}
    </div>;
}

/** Read-only popup of a client's unified-number (ManyChat) conversations. */
export default function ClientManyChatModal({ clientName, isAr, onClose, ...rest }: ClientManyChatModalProps) {
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    const box = dialog.current?.closest('.modal-box');
    document.body.style.overflow = 'hidden'; dialog.current?.focus();
    const trapFocus = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const nodes = Array.from(box?.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],[tabindex="0"]') ?? []).filter(node => node.getClientRects().length);
      if (!nodes.length) { event.preventDefault(); return; }
      const first = nodes[0]!, last = nodes[nodes.length - 1]!;
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', trapFocus);
    return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', trapFocus); if (previous?.isConnected) previous.focus(); };
  }, []);
  const title = `${isAr ? 'محادثة الرقم الموحد' : 'Unified number chat'}${clientName ? ` · ${clientName}` : ''}`;
  return <Modal open onClose={onClose} title={title} maxWidth="max-w-2xl w-full">
    <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className="h-[min(65dvh,calc(100dvh-10rem))] min-h-0 -m-5 flex flex-col focus:outline-none">
      <ClientManyChatThread clientName={clientName} isAr={isAr} {...rest} />
    </div>
  </Modal>;
}

const Status = ({ text }: { text: string }) => <p role="status" className="text-sm text-charcoal/50 text-center py-6">{text}</p>;
const ErrorLine = ({ isAr, onRetry }: { isAr: boolean; onRetry: () => void }) => <div role="alert" className="text-xs text-red-700 text-center py-2">
  {isAr ? 'تعذر تحميل المحادثة.' : 'The conversation could not be loaded.'} <button type="button" className="underline inline-flex items-center gap-1" onClick={onRetry}><RefreshCw size={11} />{isAr ? 'إعادة المحاولة' : 'Try again'}</button>
</div>;

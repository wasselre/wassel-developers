import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CheckCheck, RotateCcw, User, Link2, X, Loader2, ChevronDown, ChevronUp } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { buildDetailedClientPrefChips, buildGeoNameMap } from '../lib/prefChips';
import ClientPicker, { type PickedClient } from './ClientPicker';
import type { MirrorContact } from '@/lib/manychatMirror/client';
import type { InboxApi, InboxContext } from '@/lib/manychatInbox/client';
import { inboxValue } from '@/lib/manychatInbox/format';
const ClientProfile = lazy(() => import('@/pages/Clients/ClientDetailPage'));

function Dialog({ title, onClose, children, profile = false }: { title: string; onClose: () => void; children: ReactNode; profile?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  return createPortal(<div className={`fixed inset-0 ${profile ? 'z-40' : 'z-50'} bg-black/40 p-3 md:p-6 flex items-center justify-center`} onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div ref={root} role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-5xl max-h-[92dvh] flex flex-col rounded-2xl bg-white shadow-xl" onKeyDown={e => {
      if (!root.current?.contains(e.target as Node)) return;
      if (e.key === 'Escape' && !e.defaultPrevented) { e.stopPropagation(); onClose(); }
      if (e.key === 'Tab') {
        const nodes = Array.from(root.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]') ?? []).filter(node => node.getClientRects().length);
        const first = nodes[0], last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    }}>
      <div className="p-3 border-b border-sand/30 flex items-center justify-between gap-3"><h2 className="font-bold text-copper">{title}</h2><button ref={close} type="button" onClick={onClose} aria-label={title + ' · Close'} className="p-2 rounded-lg hover:bg-cream"><X size={20}/></button></div>
      <div className="p-4 overflow-auto min-h-0">{children}</div>
    </div>
  </div>, document.body);
}

export default function ManyChatClientPanel({ contact, isAr, api, onUpdated, onBack }: {
  contact: MirrorContact; isAr: boolean; api: InboxApi; onUpdated: () => void; onBack: () => void;
}) {
  const models = useAppStore(s => s.models), records = useAppStore(s => s.records);
  const [context, setContext] = useState<InboxContext | null>(null), [details, setDetails] = useState(false);
  const [modal, setModal] = useState<'profile' | 'link' | null>(null), [picked, setPicked] = useState<PickedClient | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const alive = useRef(true), mutating = useRef(false), callback = useRef(onUpdated);
  const epoch = useRef(0);
  callback.current = onUpdated;
  const load = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    alive.current = true; let active = true, reading = false;
    const refresh = async () => {
      if (reading || mutating.current) return; reading = true;
      const requestEpoch = epoch.current;
      try { const next = await api.context(contact.contact_id); if (active && requestEpoch === epoch.current) { setContext(next); setError(false); } }
      catch { if (active) setError(true); }
      finally { reading = false; }
    };
    load.current = refresh; void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 15000);
    return () => { active = false; alive.current = false; window.clearInterval(timer); };
  }, [contact.contact_id, api]);
  const client = context?.client;
  useEffect(() => {
    if (modal !== 'profile' || !client) return;
    let active = true;
    const stored = useAppStore.getState().records[client.model_id]?.some(record => record.id === client.id);
    setProfileLoading(!stored);
    if (!stored) { void useAppStore.getState().refreshRecordById(client.id).finally(() => { if (active) setProfileLoading(false); }); }
    return () => { active = false; };
  }, [modal, client?.id]);
  const clientModel = models.find(m => m.id === client?.model_id);
  const chips = useMemo(() => client ? buildDetailedClientPrefChips(client.data, clientModel ?? null, buildGeoNameMap(models, records), isAr) : [], [client, clientModel, models, records, isAr]);
  const name = typeof client?.data.client_name === 'string' ? client.data.client_name : typeof client?.data.name === 'string' ? client.data.name : contact.display_name || contact.whatsapp_id || contact.contact_id;
  const closed = context?.state === 'closed';
  const perform = async (action: () => Promise<InboxContext>) => {
    if (mutating.current) return; mutating.current = true; epoch.current++; setBusy(true); setError(false);
    let saved = false;
    try { const next = await action(); saved = true; if (alive.current) { setContext(next); setModal(null); setPicked(null); callback.current(); } }
    catch { if (alive.current) { setError(true); } }
    finally { mutating.current = false; if (alive.current) { setBusy(false); await load.current(); if (!saved && alive.current) setError(true); } }
  };
  const actionClass = 'min-h-10 px-3 rounded-lg border border-sand/40 text-copper inline-flex items-center gap-1.5 text-xs disabled:opacity-40 hover:bg-cream';
  return <>
    <header className="p-3 border-b border-sand/30 shrink-0">
      <div className="flex items-start gap-3">
        <button type="button" onClick={onBack} className="md:hidden min-h-10 text-xs text-copper">{isAr ? 'رجوع' : 'Back'}</button>
        <button type="button" disabled={!client} onClick={() => setModal('profile')} aria-label={isAr ? 'عرض ملف العميل' : 'View client profile'} className="w-10 h-10 rounded-full bg-copper/10 text-copper font-bold shrink-0 disabled:cursor-default">{name.trim().charAt(0)}</button>
        <div className="min-w-0 flex-1">
          <button type="button" disabled={!client} onClick={() => setModal('profile')} className="font-bold text-copper text-start break-words disabled:text-charcoal">{name}</button>
          <p className={`text-xs text-charcoal/60 mt-1 ${isAr ? 'text-right' : 'text-left'}`} dir="ltr">+{contact.whatsapp_id || contact.phone}</p>
          <p className="text-[11px] text-charcoal/60 mt-1">{context ? closed ? isAr ? 'مغلقة' : 'Closed' : isAr ? 'مفتوحة' : 'Open' : isAr ? 'جارٍ تحميل بيانات العميل' : 'Loading client information'}</p>
        </div>
        <button type="button" disabled={!context || busy || error} onClick={event => { if (event.detail > 1) return; if (context) void perform(() => api.setState(contact.contact_id, closed ? 'open' : 'closed', context.revision)); }} className={actionClass + (closed ? '' : ' bg-copper text-white hover:bg-terracotta')}>
          {busy ? <Loader2 size={14} className="animate-spin"/> : closed ? <RotateCcw size={14}/> : <CheckCheck size={14}/>}{closed ? isAr ? 'إعادة فتح' : 'Reopen' : isAr ? 'إنهاء المحادثة' : 'Close chat'}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 mt-2">
        {client && <button type="button" onClick={() => setModal('profile')} className={actionClass}><User size={14}/>{isAr ? 'ملف العميل' : 'Client profile'}</button>}
        <button type="button" disabled={!context || busy} onClick={() => { setPicked(null); setModal('link'); }} className={actionClass}><Link2 size={14}/>{client ? isAr ? 'تغيير الربط' : 'Change link' : isAr ? 'ربط بعميل' : 'Link client'}</button>
        <button type="button" onClick={() => setDetails(v => !v)} aria-expanded={details} className={actionClass}>{details ? <ChevronUp size={14}/> : <ChevronDown size={14}/>}{isAr ? 'بيانات العميل' : 'Client details'}</button>
        {!client && context && <span className="text-xs text-charcoal/60">{isAr ? 'لا يوجد عميل مرتبط' : 'No linked client'}</span>}
      </div>
      {chips.length > 0 && <div className="flex gap-1 overflow-x-auto md:flex-wrap mt-2">{chips.map(chip => <span key={chip.key} dir={/^\d/.test(chip.text) ? 'ltr' : 'auto'} title={chip.title ?? chip.text} className="shrink-0 rounded-lg px-2 py-1 bg-copper/10 text-copper text-[11px] max-w-60 truncate">{chip.text}</span>)}</div>}
      {error && <div role="alert" className="mt-2 text-xs text-amber-800">{isAr ? 'تعذر حفظ أو تحميل التغيير. تحقق من الحالة وحاول مجددًا.' : 'The change could not be saved or loaded. Check the current state and retry.'}<button type="button" onClick={() => void load.current()} className="underline ms-2">{isAr ? 'تحديث' : 'Refresh'}</button></div>}
    </header>
    {details && <div className="border-b border-sand/30 p-3 max-h-36 shrink-0 overflow-auto text-xs space-y-2" aria-label={isAr ? 'تفاصيل العميل والحقول' : 'Client and contact fields'}>
      {client && <><strong>{isAr ? 'بيانات العميل' : 'Client record'}</strong><dl>{clientModel?.schema.sections.flatMap(section => section.fields).filter(field => client.data[field.name] != null && client.data[field.name] !== '').map(field => <div key={field.id} className="flex flex-wrap gap-2 mt-1"><dt className="text-charcoal/60">{isAr ? field.label_ar || field.name : field.label_en || field.name}</dt><dd className="break-words">{inboxValue(client.data[field.name], isAr, field, records)}</dd></div>)}</dl></>}
      <strong>{isAr ? 'بيانات ManyChat' : 'ManyChat contact'}</strong>
      <div className="flex flex-wrap gap-1">{contact.profile.tags?.map((tag, i) => <span key={i} className="rounded-full bg-cream px-2 py-1 text-copper">{tag.tag_name || tag.title || tag.name}</span>)}</div>
      <dl>{contact.profile.fields?.map((field, i) => <div key={i} className="flex flex-wrap gap-2 mt-1"><dt className="text-charcoal/60">{field.field?.caption || field.caption || field.title || field.name}</dt><dd className="break-words">{inboxValue(field.value ?? field.field_value, isAr)}</dd></div>)}</dl>
    </div>}
    {modal === 'profile' && client && <Dialog profile title={isAr ? 'ملف العميل' : 'Client profile'} onClose={() => { setModal(null); void load.current(); }}>{profileLoading ? <p role="status">{isAr ? 'جارٍ تحميل الملف' : 'Loading profile'}</p> : <Suspense fallback={<p role="status">{isAr ? 'جارٍ تحميل الملف' : 'Loading profile'}</p>}><ClientProfile clientId={client.id} onClose={() => { setModal(null); void load.current(); }}/></Suspense>}</Dialog>}
    {modal === 'link' && context && <Dialog title={isAr ? 'ربط المحادثة بعميل' : 'Link conversation to client'} onClose={() => { if (!busy) setModal(null); }}>
      <p className="text-sm mb-3">{isAr ? 'اختر العميل ثم أكد الربط.' : 'Choose a client, then confirm the link.'}</p>
      <p className="text-xs mb-3 text-charcoal/60">{isAr ? 'رقم المحادثة: ' : 'Conversation number: '}<span dir="ltr">+{contact.whatsapp_id || contact.phone}</span></p>
      <ClientPicker onPick={setPicked}/>
      {picked && <div className="my-3 p-3 rounded-lg bg-cream text-sm"><strong>{picked.name}</strong><p dir="ltr">{picked.phone}</p></div>}
      {error && <p role="alert" className="text-sm text-amber-800">{isAr ? 'تعذر حفظ الربط. تحقق من الحالة قبل المحاولة.' : 'Link could not be saved. Check the current relationship before retrying.'}</p>}
      <div className="flex flex-wrap gap-3 mt-4"><button type="button" disabled={!picked || busy} onClick={() => { if (picked) void perform(() => api.link(contact.contact_id, picked.recordId, context.client?.id ?? null)); }} className="min-h-11 px-4 rounded-xl bg-copper text-white disabled:opacity-40">{busy ? isAr ? 'جارٍ الحفظ' : 'Saving' : isAr ? 'تأكيد الربط' : 'Confirm link'}</button>
        {client && <button type="button" disabled={busy} onClick={() => void perform(() => api.link(contact.contact_id, null, client.id))} className={actionClass}>{isAr ? 'إزالة الربط' : 'Unlink client'}</button>}
      </div>
    </Dialog>}
  </>;
}

// Disposable local QA for digital reservation signing (docs/reservation-signing.md):
// the Sales settings section, the agent's progress card and the customer's page,
// driven by an in-memory stand-in for the database and /api/reservation-link.
// DEV only, no backend; nothing is sent. The one-time code is always 123456.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { supabase } from '@/lib/supabase';
import type { AppRecord } from '@/types';
import ReservationFormSection from '@/pages/Settings/Workspaces/ReservationFormSection';
import ReservationGates, { ReservationGateActionsContext, type ReservationGateActions } from '@/pages/ProjectsInventory/ReservationGates';
import ReservationLinkPage from '@/pages/ReservationLink/ReservationLinkPage';
import { DEFAULT_RESERVATION_FORM, receiptStorage, type ReservationFormSettings, type ReservationFormVersion } from '@/lib/reservations/signing';
import type { SectionProps } from '@/pages/Settings/Workspaces/ui';
import '@/index.css';
if (!import.meta.env.DEV || supabase) throw Error('Synthetic signing QA requires DEV with no database configured');

const ME = '00000000-0000-4000-8000-000000000001';
const now = () => new Date().toISOString();
let formRow: ReservationFormVersion = { id: 'f1', version: 1, form: structuredClone(DEFAULT_RESERVATION_FORM), created_at: now(), created_by: 'QA', can_edit: true };
const formApi = {
  get: async () => structuredClone(formRow),
  save: async (form: ReservationFormSettings, base: number) => {
    if (base !== formRow.version) throw Error('The reservation form was changed by someone else; reload it before saving');
    formRow = { ...formRow, version: formRow.version + 1, form: structuredClone(form), created_at: now() }; return structuredClone(formRow);
  },
};
const snapshot = {
  reservation_number: '2026-10-19-QA000001', client_name: 'عميل تجربة', client_id_number: '1000000000', client_phone: '0551234567', client_email: 'client@example.invalid',
  project_id: '03254032-0754-4d2b-9739-d1a121eba74e', project_name: 'سما الخيول العربية', unit_type: 'دور', unit_number: '11', unit_model: 'B', unit_area: 250,
  plan_number: '003882', parcel_number: '026', agreed_price: 1000000, reservation_amount: 20000, reservation_days: 2, expires_at: new Date(Date.now() + 2 * 86400000).toISOString(),
  sales_rep_ar: 'موظف مبيعات تجريبي', bank_name: DEFAULT_RESERVATION_FORM.bank.name, bank_account_name: DEFAULT_RESERVATION_FORM.bank.account_name, bank_iban: DEFAULT_RESERVATION_FORM.bank.iban,
  form: { version: 1, title: DEFAULT_RESERVATION_FORM.title, terms: DEFAULT_RESERVATION_FORM.terms },
};
const doc = { id: 'doc1', template_json: { type: 'doc', attrs: { reservationForm: 'app-photo-v1', reservationLayout: 'v3', formVersion: 1 }, content: [] }, snapshot, file_id: null };
const HASH = 'a'.repeat(64);
type Sig = { party: 'client' | 'company'; signer_name: string; signer_title?: string | null; image: string; stamp_image?: string | null; signed_at: string; method: string; phone_masked?: string; ip?: string; user_agent?: string; document_hash: string; signed_by?: string };
const db = {
  data: { reservation_status: 'draft', unit_id: 'u1', client_id: 'c1', sales_rep: ME, reservation_amount: 20000, agreed_price: 1000000, reservation_date: now(), expires_at: snapshot.expires_at } as Record<string, unknown>,
  version: 1, signatures: [] as Sig[], events: [] as Array<{ event: string; at: string; ip?: string; user_agent?: string }>, link: null as null | { token: string; created_at: string },
  copy: null as null | { file_id: string; created_at: string }, files: [] as Array<{ id: string; name: string; mime: string }>, session: false, copyUrl: '',
};
const listeners = new Set<() => void>();
const changed = () => { db.version++; listeners.forEach((l) => l()); };
const patch = (p: Record<string, unknown>) => { db.data = { ...db.data, ...p }; changed(); };
const event = (e: string) => db.events.push({ event: e, at: now(), ip: '203.0.113.5', user_agent: navigator.userAgent });
const held = () => db.data.reservation_status === 'draft' && !!db.data.payment_evidence_file_id;

const actions: ReservationGateActions = {
  listFiles: async () => db.files,
  run: async (action, _id, payload = {}) => {
    if (action === 'mark_reservation_sent') patch({ sent_at: now(), sent_channel: payload.channel });
    else if (action === 'attach_reservation_file') patch({ [`${payload.kind}_file_id`]: payload.file_id, [`${payload.kind}_at`]: now() });
    else if (action === 'set_payment_method') patch({ payment_method: payload.payment_method });
    else if (action === 'confirm_reservation') {
      if (!db.data.sent_at || !(db.data.client_signed_at || db.data.signed_document_file_id) || !db.data.payment_evidence_file_id) throw Error('The reservation cannot be confirmed yet');
      const f = formRow.form;
      if (!f.signature_image || !f.signatory.name) throw Error('Add the company signatory and signature in Sales settings → Reservation form before confirming');
      db.signatures.push({ party: 'company', signer_name: f.signatory.name, signer_title: f.signatory.title, image: f.signature_image, stamp_image: f.stamp_image, signed_at: now(), method: 'settings', document_hash: HASH, signed_by: 'موظف مبيعات تجريبي' });
      patch({ reservation_status: 'confirmed', confirmed_at: now(), payment_confirmed_at: now(), company_signed_at: now() });
    }
  },
  staff: async <T,>(action: string, _tx: string, payload: Record<string, unknown> = {}): Promise<T> => {
    if (action === 'state') return { link: db.link ? { created_at: db.link.created_at, phone_masked: '055•••••67', last_code_at: null, verified_at: null } : null,
      signatures: db.signatures, events: db.events, document_hash: HASH, signed_copy: db.copy, held: held(),
      company_signature_ready: !!formRow.form.signature_image && !!formRow.form.signatory.name, data: db.data, document: doc } as T;
    if (action === 'create_link') {
      db.link = { token: crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, ''), created_at: now() }; event('link_created');
      if (!db.data.sent_at) patch({ sent_at: now(), sent_channel: payload.channel ?? 'link' }); else changed();
      setLink(db.link.token);
      return { token: db.link.token, phone: '966551234567', phone_masked: '055•••••67' } as T;
    }
    if (action === 'attach_signed_copy') { db.copy = { file_id: String(payload.file_id), created_at: now() }; patch({ signed_copy_file_id: payload.file_id, signed_copy_at: now() }); return { ok: true } as T; }
    if (action === 'mark_copy_sent') { patch({ signed_copy_sent_at: now(), signed_copy_sent_channel: payload.channel }); return { ok: true } as T; }
    throw Error('Unknown QA action ' + action);
  },
  sms: async () => { throw Object.assign(new Error('SMS is not switched on yet.'), { name: 'SmsDisabledError' }); },
  saveSignedCopy: async (_r, pdf) => { db.copyUrl = URL.createObjectURL(pdf); changed(); return 'signed-copy-file'; },
};
let setLink: (t: string) => void = () => undefined;
// Another client's reservation of this unit was confirmed (docs/sales/lead-to-keys.md): the link says so.
let takenByOther = false;

// The customer's API, answered in memory.
receiptStorage.upload = async () => true;
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  if (String(input) !== '/api/reservation-link') return realFetch(input, init);
  const body = JSON.parse(String(init?.body ?? '{}'));
  const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
  if (!db.link || body.token !== db.link.token) return ok({ state: 'gone' });
  const status = String(db.data.reservation_status);
  switch (body.action) {
    case 'open': return ok({ state: takenByOther ? 'unit_taken' : 'active', phone_masked: '055•••••67', title: formRow.form.title, code_channel: 'whatsapp', signed_in: db.session });
    case 'send_code': event('code_sent'); return ok({ ok: true });
    case 'verify': if (body.code !== '123456') { event('code_wrong'); return ok({ error: 'wrong', remaining: 3 }); }
      db.session = true; event('phone_verified'); if (!db.data.opened_at) patch({ opened_at: now() }); return ok({ ok: true });
  }
  if (!db.session) return ok({ error: 'session' });
  if (takenByOther && body.action !== 'copy') return ok({ error: 'unit_taken' });
  const client = db.signatures.find((s) => s.party === 'client'), company = db.signatures.find((s) => s.party === 'company');
  switch (body.action) {
    case 'view': return ok({ template_json: doc.template_json, snapshot, document_hash: HASH, status, expires_at: db.data.expires_at, held: held(), paper_signed: !!db.data.signed_document_file_id,
      client_signature: client ?? null, company_signature: company ?? null, receipt_at: db.data.payment_evidence_at ?? null, confirmed_at: db.data.confirmed_at ?? null, signed_copy: !!db.copy });
    case 'sign': if (body.document_hash !== HASH) return ok({ error: 'document_changed' });
      db.signatures.push({ party: 'client', signer_name: body.name, image: body.image, signed_at: now(), method: 'link', phone_masked: '055•••••67', ip: '203.0.113.5', user_agent: navigator.userAgent, document_hash: HASH });
      event('client_signed'); patch({ client_signed_at: now(), client_signed_name: body.name, client_signed_via: 'link' }); return ok({ ok: true });
    case 'receipt_url': return ok({ file_id: 'receipt-1', path: `rep/receipt-1`, token: 'qa' });
    case 'receipt_done': db.files.push({ id: 'receipt-1', name: 'إيصال دفع الحجز - من العميل', mime: 'image/jpeg' }); event('receipt_uploaded');
      patch({ payment_evidence_file_id: 'receipt-1', payment_evidence_at: now(), payment_evidence_via: 'link' }); return ok({ ok: true });
    case 'copy': return ok(db.copy ? { url: db.copyUrl } : { error: 'not_ready' });
  }
  return ok({ error: 'unknown' });
};

// Inspect the in-memory state from the browser console while checking the signed copy.
(window as unknown as { __qaSigning: unknown }).__qaSigning = { db, doc, form: () => formRow };
useAppStore.setState({ initialized: true, currentUserId: ME, language: 'ar' } as never);
function Preview() {
  const [tab, setTab] = useState<'settings' | 'agent' | 'customer'>('agent');
  const [token, setToken] = useState('');
  const [, force] = useState(0);
  useEffect(() => { setLink = setToken; const l = () => force((n) => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  const reservation = { id: 'tx1', model_id: 'reservations', data: db.data, version: db.version, created_at: now(), updated_at: now() } as AppRecord;
  return <div dir="rtl" className="p-4 max-w-5xl mx-auto">
    <p className="text-xs text-charcoal/60 mb-2">Disposable local QA · synthetic data · no backend · code 123456</p>
    <div className="flex gap-2 mb-4">{(['settings', 'agent', 'customer'] as const).map((t) => <button key={t} onClick={() => setTab(t)} className={`px-3 py-1.5 rounded-lg border ${tab === t ? 'bg-copper text-white' : 'bg-white'}`}>{t}</button>)}
      {db.copyUrl && <a href={db.copyUrl} download="qa-signed-copy.pdf" className="px-3 py-1.5 rounded-lg border bg-white text-copper">QA signed PDF</a>}
      <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={takenByOther} onChange={(e) => { takenByOther = e.target.checked; force((n) => n + 1); }} />unit taken by another reservation</label></div>
    {tab === 'settings' && <ReservationFormSection {...({} as SectionProps)} api={formApi} />}
    {tab === 'agent' && <div className="max-w-md text-xs"><ReservationGateActionsContext.Provider value={actions}>
      <ReservationGates reservation={reservation} isAr canAct={false} canConfirm={false} busy={false} run={actions.run} />
    </ReservationGateActionsContext.Provider>{token && <p className="mt-3">Customer link: <button className="text-copper standard-link" onClick={() => setTab('customer')}>/r/{token.slice(0, 8)}…</button></p>}</div>}
    {tab === 'customer' && (token ? <div className="border rounded-xl overflow-hidden"><MemoryRouter initialEntries={[`/r/${token}`]}><Routes><Route path="/r/:token" element={<ReservationLinkPage />} /></Routes></MemoryRouter></div>
      : <p>Create a link from the agent card first.</p>)}
  </div>;
}
createRoot(document.getElementById('root')!).render(<Preview />);

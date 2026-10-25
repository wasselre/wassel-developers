import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@/index.css';
import { useAppStore } from '@/stores/appStore';
import CallbackCorrectionTool from '@/pages/Sales/components/CallbackCorrectionTool';
import type { CallbackApi, CallbackLookup } from '@/lib/alkhoyoolSales/callbackCorrection';
import type { ProjectSendApi, SendContext } from '@/lib/projectSend/client';

if (!import.meta.env.DEV) throw new Error('Local preview only');

// Local preview with synthetic data only (no backend, nothing is saved).
const wait = (ms = 400) => new Promise((r) => setTimeout(r, ms));
const found: CallbackLookup = {
  client: { id: 'c1', name: 'فيصل · نموذج', phone: '+966500000010', stage: 'جديد', status: 'لا يوجد رد' },
  followups: [
    { id: 'f2', type: 'appointment_booking_call', result: 'no_answer', notes: null, at: '2026-10-13T09:10:00Z', by: 'u1', corrected_by: null,
      created: { tasks: [{ id: 't9', type: 'appointment_booking_call', due_at: '2026-10-13T13:00:00Z', status: 'open' }], sequences: [{ id: 's1', sequence: 'interested_silent' }] } },
    { id: 'f1', type: 'appointment_booking_call', result: 'no_answer', notes: 'لم يرد', at: '2026-10-12T08:00:00Z', by: 'u1', corrected_by: null, created: { tasks: [], sequences: [] } },
  ],
};
// 0500000011: not the salesperson's client, their own call is the latest result. 0500000012: not theirs at all.
const ownCall: CallbackLookup = { ...found, client: { ...found.client!, id: 'c2', phone: '+966500000011' }, own_call_only: true, followups: found.followups!.slice(0, 1) };
const api: CallbackApi = {
  lookup: async (phone) => {
    await wait();
    const digits = phone.replace(/\D/g, '');
    if (digits.endsWith('0000012')) throw new Error('You cannot see this client');
    if (digits.endsWith('0000011')) return ownCall;
    return digits.endsWith('0000010') || phone.includes('٠١٠') ? found : { client: null };
  },
  correct: async (_id, result) => { await wait(800); return { replayed: false, correction_id: 'g1', corrected: 'f2', from: 'no_answer', to: result,
    cancelled_tasks: ['t9'], cancelled_sequences: ['s1'], created: { tasks: [{ id: 't10', type: 'whatsapp_follow_up', due_at: '2026-10-15T07:00:00Z', status: 'open' }], sequences: [] } }; },
};

const sendCtx: SendContext = {
  line: { session: 'alkhoyool_rep_ahmed', phone: '+966511112222', label_ar: 'أحمد النعماني', label_en: 'Ahmed', ready: true },
  client: { id: 'c1', name: 'فيصل · نموذج', phone: '+966500000010', main_project_id: null, interest_project_id: 'p-sama' },
  projects: [{ project_id: 'p-sama', name: 'سما الخيول العربية', source: 'manychat', updated_at: null, file_ids: [], body_ar: 'مشروع سما الخيول العربية', body_en: 'Samma', files: [] }],
  sends: [],
};
const projectApi = {
  context: async () => { await wait(); return sendCtx; }, contextForTask: async () => { await wait(); return sendCtx; },
  messages: async () => sendCtx.projects, saveMessage: async () => sendCtx.projects,
  send: async () => { await wait(1200); return { send: { id: 'x', status: 'sent' as const }, results: [{ part: 'text' as const, outcome: 'accepted' as const }] }; },
} as ProjectSendApi;

function Preview() {
  const [open, setOpen] = useState(true);
  const [ar, setAr] = useState(true);
  return <div className="min-h-screen bg-cream p-6" dir={ar ? 'rtl' : 'ltr'}>
    <header className="mb-4 flex gap-3 text-xs"><span>LOCAL PREVIEW · SYNTHETIC DATA · try 0500000010, 0500000011 (own call only), 0500000012 (refused)</span>
      <button type="button" className="underline" onClick={() => setOpen(true)}>open</button>
      <button type="button" className="underline" onClick={() => { setAr(!ar); useAppStore.setState({ language: ar ? 'en' : 'ar' }); }}>العربية / English</button></header>
    {open && <CallbackCorrectionTool api={api} projectApi={projectApi} onClose={() => setOpen(false)} onOpenClient={() => setOpen(false)} />}
  </div>;
}
useAppStore.setState({ language: 'ar', users: [{ id: 'u1', name_ar: 'أحمد النعماني', name_en: 'Ahmed', email: 'a@x' } as never] });
createRoot(document.getElementById('root')!).render(<Preview />);

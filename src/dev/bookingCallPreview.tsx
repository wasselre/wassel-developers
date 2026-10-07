import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Link, Route, Routes, useParams } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { SEED_MODELS } from '@/data/seedModels';
import { installSalesPreviewRpc } from '@/lib/alkhoyoolSales/client';
import { clientSummaryCache } from '@/lib/clientSummary/client';
import FollowUpWorkspacePage from '@/pages/Followups/FollowUpWorkspacePage';
import type { AppRecord, Profile, User } from '@/types';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('Booking call preview is development-only.');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const stamp = new Date().toISOString();
const cacheBriefing = (revision: string) => {
  for (const n of [301, 302, 303]) {
    clientSummaryCache.set(`${id(201)}:${revision}:${id(n)}:ar`, '**نموذج توضيحي**\nالعميل يبحث عن شقة من ٣ إلى ٤ غرف بميزانية من مليون إلى مليون ونصف. الهدف من المكالمة تحديد موعد زيارة مناسب.');
    clientSummaryCache.set(`${id(201)}:${revision}:${id(n)}:en`, '**Synthetic briefing**\nThe client wants a three to four bedroom apartment with a budget of SAR 1–1.5 million. Ask about a suitable time to visit the project.');
  }
};
const model = (name: string) => SEED_MODELS.find(m => m.name === name)!;
const records: Record<string, AppRecord[]> = Object.fromEntries(SEED_MODELS.map(m => [m.id, []]));
const row = (name: string, n: number, data: Record<string, unknown>) => {
  const record = { id: id(n), model_id: model(name).id, data, version: 1, created_at: stamp, updated_at: stamp } as AppRecord;
  records[record.model_id]!.push(record);
  return record;
};
row('clients', 201, { client_name: 'عبدالله · نموذج', phone_number: '+966500000000', client_owner: id(1), client_stage: 'الاتصال لحجز موعد', client_status: 'مهتم', preferred_unit_type: ['شقة'], preferred_bedrooms: { min: 3, max: 4 }, budget: { min: 1000000, max: 1500000 }, purchase_objective: 'سكن' });
row('followups', 301, { client_id: id(201), client_phone: '+966500000000', sales_rep: id(1), followup_type: ['appointment_booking_call'], followup_status: 'open', scheduled_datetime: stamp, followup_number: 1 });
row('followups', 302, { client_id: id(201), client_phone: '+966500000000', sales_rep: id(1), followup_type: ['same_day_appointment_confirmation'], followup_status: 'open', scheduled_datetime: stamp, followup_number: 1 });
row('followups', 303, { client_id: id(201), client_phone: '+966500000000', sales_rep: id(1), followup_type: ['appointment_booking_call'], followup_status: 'completed', call_result: 'no_answer', actual_datetime: stamp, scheduled_datetime: stamp, followup_number: 1 });
const users = [{ id: id(1), email: 'preview@example.invalid', name_ar: 'معاينة', name_en: 'Preview', profile_id: id(10), role_assignments: [], is_active: true, created_at: stamp, updated_at: stamp }] as User[];
const profiles = [{ id: id(10), label_ar: 'معاينة', label_en: 'Preview', is_admin: true, is_system: false, model_permissions: [], created_at: stamp, updated_at: stamp }] as Profile[];
let lastSave = '';
let failPreferenceSave = false;
useAppStore.setState({ initialized: true, currentUserId: id(1), language: 'ar', models: SEED_MODELS, records, users, profiles,
  saveRecord: async (record, opts) => {
    const st = useAppStore.getState();
    const fresh = (st.records[record.model_id] ?? []).find(r => r.id === record.id);
    if (failPreferenceSave && record.model_id === model('clients').id) {
      throw new Error('Synthetic preference save failure');
    }
    if (opts?.expectedVersion != null && opts.expectedVersion !== fresh?.version) return { status: 'conflict', kind: 'hard_stop', message: 'Synthetic version conflict' };
    const saved = { ...record, version: (fresh?.version ?? 0) + 1 };
    if (record.model_id === model('clients').id) cacheBriefing(saved.updated_at);
    lastSave = record.model_id === model('clients').id ? 'Preferences saved in memory' : `Call result saved in memory: ${String(record.data.call_result)}`;
    useAppStore.setState({ records: { ...st.records, [record.model_id]: (st.records[record.model_id] ?? []).map(r => r.id === record.id ? saved : r) } });
    return { status: 'saved' };
  },
});
installSalesPreviewRpc(name => {
  if (name === 'alk_sales_settings') return { is_manager: true, agents: [], mappings: [], allocations: [], policy: { hot_lead_minutes: 5, whatsapp_wait_hours: 24, whatsapp_escalation_days: 5, after_visit_attempt_cap: 3, no_show_hours: 6, unknown_project: 'any_available', cancelled_tasks_count: true } };
  throw new Error('No live actions in the booking call preview.');
});
cacheBriefing(stamp);
function Workspace() {
  const { recordId } = useParams();
  return <FollowUpWorkspacePage key={recordId}/>;
}
// Keep route changes consistent with the production page's keyed mounting.
function Preview() {
  const language = useAppStore(s => s.language);
  const records = useAppStore(s => s.records);
  const [fail, setFail] = React.useState(false);
  React.useEffect(() => { document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; }, [language]);
  return <HashRouter><div className="flex flex-wrap items-center gap-4 bg-chocolate p-3 text-xs text-white">
    <span>LOCAL PREVIEW · SYNTHETIC DATA · SAVES IN MEMORY</span>
    <button onClick={() => useAppStore.setState({ language: language === 'ar' ? 'en' : 'ar' })}>العربية / English</button>
    <Link to={`/model/followups/${id(301)}`}>Booking call</Link>
    <Link to={`/model/followups/${id(302)}`}>Confirmation call</Link>
    <Link to={`/model/followups/${id(303)}`}>Completed call</Link>
    <label><input type="checkbox" checked={fail} onChange={e => { failPreferenceSave = e.target.checked; setFail(e.target.checked); }}/> Fail preference save</label>
  </div><Routes><Route path="/model/followups/:recordId" element={<Workspace/>}/><Route path="*" element={<div className="p-6">{lastSave || 'Choose Booking call above.'}</div>}/></Routes>
    <p className="p-4 text-xs text-charcoal/60" aria-live="polite">{lastSave} · Client version: {records[model('clients').id]?.[0]?.version}</p>
  </HashRouter>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview/></React.StrictMode>);

import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { SEED_MODELS } from '@/data/seedModels';
import { supabase } from '@/lib/supabase';
import { DEFAULT_SALES_PROCESS, getOutcomeConfig, getStageConfig, CLIENT_STATUS_VALUES } from '@/lib/salesProcess';
import { installSalesPreviewRpc } from '@/lib/alkhoyoolSales/client';
import OutcomePanel from '@/pages/Followups/components/OutcomePanel';
import type { AppRecord, User, Profile } from '@/types';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV || supabase) throw new Error('Synthetic preview requires DEV and an unconfigured database');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const at = new Date().toISOString();
const models = structuredClone(SEED_MODELS);
const clientModel = models.find(m => m.name === 'clients')!;
const followupModel = models.find(m => m.name === 'followups')!;
for (const f of clientModel.schema.sections.flatMap(s => s.fields)) {
  if (f.name === 'client_stage') f.options = DEFAULT_SALES_PROCESS.stages.map(s => ({ id: s.value, value: s.value, label_ar: s.label_ar, label_en: s.label_en }));
  if (f.name === 'client_status') f.options = CLIENT_STATUS_VALUES.map(v => ({ id: v, value: v, label_ar: v, label_en: v }));
}
const client = { id: id(201), model_id: clientModel.id, data: { client_name: 'عميل تجربة · Sample buyer', client_stage: 'جديد', client_status: 'جديد' }, created_at: at, updated_at: at, version: 1 } as AppRecord;
const records: Record<string, AppRecord[]> = Object.fromEntries(models.map(m => [m.id, []]));
records[clientModel.id] = [client];
const profile = { id: id(10), label_ar: 'معاينة', label_en: 'Preview', is_admin: true, is_system: false, model_permissions: [] } as unknown as Profile;
const user = { id: id(1), auth_uid: id(1), name_ar: 'موظف تجربة', name_en: 'Sample agent', email: 'sample@example.invalid', profile_id: profile.id, is_active: true, role_assignments: [] } as unknown as User;
useAppStore.setState({ initialized: true, language: 'en', models, records, users: [user], profiles: [profile], currentUserId: user.id });
installSalesPreviewRpc(name => {
  if (name === 'alk_sales_policy_read') return { hot_lead_minutes: 5 };
  if (name === 'alk_sales_settings') return { is_manager: true, agents: [], mappings: [], allocations: [], policy: { after_visit_attempt_cap: 3 } };
  throw new Error('External actions disabled in synthetic preview');
});
const scenarios = [
  { stage: 'جديد', status: 'جديد', type: 'appointment_booking_call', ar: 'جديد', en: 'New lead' },
  { stage: 'مهتم', status: 'مهتم', type: 'whatsapp_follow_up', ar: 'مهتم', en: 'Interested' },
  { stage: 'موعد زيارة', status: 'تم حجز موعد', type: 'same_day_appointment_confirmation', ar: 'تأكيد موعد', en: 'Appointment confirmation' },
  { stage: 'زيارة', status: 'زار المشروع', type: 'follow_up_call_after_visit', ar: 'بعد الزيارة', en: 'After visit' },
  { stage: 'طلب حجز', status: 'تم إنشاء طلب حجز', type: 'reservation_payment_follow_up', ar: 'طلب حجز', en: 'Requested reservation' },
  { stage: 'حجز', status: 'تم الحجز', type: 'reservation_payment_follow_up', ar: 'حجز مؤكد', en: 'Confirmed reservation' },
  { stage: 'الإفراغ', status: 'تم إصدار نموذج الإفراغ', type: 'ownership_transfer_follow_up', ar: 'إتمام البيع', en: 'Manual closing' },
];
function Preview() {
  const language = useAppStore(s => s.language);
  const activeClient = useAppStore(s => s.records[clientModel.id]![0]!);
  const isAr = language === 'ar';
  const [scenario, setScenario] = useState(0);
  const [draft, setDraft] = useState<Record<string, unknown>>({ actual_datetime: at, followup_status: 'open', whatsapp_state: 'replied', appointment_id: id(401) });
  const [saved, setSaved] = useState(false);
  const stage = getStageConfig(String(activeClient.data.client_stage));
  const pick = (n: number) => {
    setScenario(n); setSaved(false);
    setDraft({ actual_datetime: at, followup_status: 'open', whatsapp_state: 'replied', appointment_id: id(401) });
    useAppStore.setState(s => ({ records: { ...s.records, [clientModel.id]: [{ ...client, data: { ...client.data, client_stage: scenarios[n]!.stage, client_status: scenarios[n]!.status } }] } }));
  };
  const finish = (outcome: string) => {
    const recipe = getOutcomeConfig(scenarios[scenario]!.type, outcome)!;
    const target = recipe.client_update_preview?.stage;
    const currentOrder = getStageConfig(String(activeClient.data.client_stage))?.order ?? -1;
    const targetOrder = getStageConfig(target)?.order ?? -1;
    const nextStage = target && (targetOrder < 0 || targetOrder >= currentOrder) ? target : activeClient.data.client_stage;
    useAppStore.setState(s => ({ records: { ...s.records, [clientModel.id]: [{ ...activeClient, data: { ...activeClient.data, client_stage: nextStage, client_status: recipe.client_update_preview?.status ?? activeClient.data.client_status } }] } }));
    setDraft(d => ({ ...d, followup_status: 'completed', call_result: outcome })); setSaved(true);
  };
  return <main dir={isAr ? 'rtl' : 'ltr'} className="mx-auto max-w-5xl space-y-5 p-4 sm:p-8">
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-charcoal/60">
      <span>LOCAL · SYNTHETIC DATA · NO LIVE ACTIONS</span>
      <button className="text-copper font-semibold" onClick={() => useAppStore.setState({ language: isAr ? 'en' : 'ar' })}>العربية / English</button>
    </div>
    <h1 className="text-2xl font-bold text-chocolate">{isAr ? 'مسار المبيعات الجديد' : 'New sales process'}</h1>
    <div className="flex flex-wrap gap-2" aria-label="Sales stages">
      {DEFAULT_SALES_PROCESS.stages.filter(s => s.order < 10).map(s => <span key={s.value} className={`rounded-full border px-3 py-2 text-sm ${s.value === activeClient.data.client_stage ? 'border-copper bg-copper text-white' : 'border-sand bg-white text-charcoal'}`}>{s.order + 1}. {isAr ? s.label_ar : s.label_en}</span>)}
    </div>
    <div className="card p-4 space-y-2">
      <h2 className="font-bold text-chocolate">{isAr ? 'عميل تجربة' : 'Sample buyer'}</h2>
      <p data-testid="stage">{isAr ? 'المرحلة' : 'Stage'}: <strong>{isAr ? stage?.label_ar : stage?.label_en}</strong></p>
      <p data-testid="status">{isAr ? 'الحالة' : 'Status'}: {String(activeClient.data.client_status)}</p>
      {saved && <p className="text-sm text-green-700">{isAr ? 'تم تسجيل النتيجة محليًا في المعاينة' : 'Outcome recorded in the local fixture'}</p>}
    </div>
    <div className="flex flex-wrap gap-2" aria-label="Preview scenarios">{scenarios.map((s,n) => <button className={`rounded-lg border px-3 py-2 text-sm ${scenario === n ? 'border-copper text-copper' : 'border-sand'}`} key={s.en} onClick={() => pick(n)}>{isAr ? s.ar : s.en}</button>)}</div>
    <OutcomePanel key={scenario} followupModel={followupModel} typeKey={scenarios[scenario]!.type} draft={draft} patchDraft={p => setDraft(d => ({ ...d, ...p }))} readOnly={saved} clientId={client.id} phones={[]} saving={false}
      onBookAppointment={() => { setDraft(d => ({ ...d, appointment_id: id(401) })); useAppStore.setState(s => ({ records: { ...s.records, [clientModel.id]: [{ ...activeClient, data: { ...activeClient.data, client_stage: (stage?.order ?? -1) < 2 ? 'موعد زيارة' : activeClient.data.client_stage, client_status: 'تم حجز موعد' } }] } })); }} onComplete={finish}/>
    <p className="text-xs text-charcoal/50">{isAr ? 'هذه معاينة للمكونات الحقيقية ببيانات تجريبية. اختبارات قاعدة البيانات المحلية تتحقق من التنفيذ الفعلي.' : 'Real outcome component with synthetic fixture data. Embedded PostgreSQL tests verify the actual execution rules.'}</p>
  </main>;
}
const root = createRoot(document.getElementById('root')!);
root.render(<HashRouter><Preview/></HashRouter>);
import.meta.hot?.dispose(() => root.unmount());

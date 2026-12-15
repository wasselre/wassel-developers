import { useMemo, useState } from 'react';
import { UserPlus, Loader2, X } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { usePermission } from '@/hooks/usePermission';
import { saveConflictText } from '@/lib/parties/errors';
import { normalizeWhatsAppPhone } from '@/lib/whatsappSetup/config';
import { HEARD_ABOUT_FIELD } from '@/lib/clientSource';
import { HeardAboutQuestion, heardAboutMissing, saveNamedCampaign, useHeardAboutField, useSourceRule } from '@/pages/Sales/components/HeardAboutQuestion';

/** Manual capture chooses the initial action BEFORE the checked client save.
 * The Sales database owns routing and creates one initial task in that transaction.
 * Automatic first-message intake remains owned by the signed webhook.
 */
export default function LeadIntakeModal({ phone, suggestedName, lastInboundAt, onClose }: {
  phone: string; suggestedName: string; lastInboundAt: string | null; onClose: () => void;
}) {
  const { language, models, records, saveRecord, addToast } = useAppStore();
  const ar = language === 'ar';
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const model = models.find(m => m.name === 'clients');
  const canCreate = usePermission(model?.id ?? '', 'create');
  const id = useMemo(() => crypto.randomUUID(), []);
  const [name, setName] = useState(suggestedName), [project, setProject] = useState('');
  const [action, setAction] = useState('call'), [saving, setSaving] = useState(false);
  const [heardAbout, setHeardAbout] = useState('');
  const heardAboutField = useHeardAboutField(model);
  // Required when the company says so (Sales settings, clients.source_rule).
  const sourceRule = useSourceRule();
  const [heardError, setHeardError] = useState(false);
  const [heardCampaign, setHeardCampaign] = useState('');
  const projects = models.filter(m => m.name === 'all_projects').flatMap(m => records[m.id] ?? []);
  const save = async () => {
    if (!model || !canCreate || saving || !name.trim()) return;
    const heardMissing = heardAboutMissing(sourceRule, heardAboutField, heardAbout);
    setHeardError(heardMissing);
    if (heardMissing) return;
    setSaving(true);
    try {
      const canonicalPhone = normalizeWhatsAppPhone(phone);
      if (!canonicalPhone) throw new Error(t('A conversation phone is required.', 'رقم المحادثة مطلوب.'));
      const now = new Date().toISOString();
      const result = await saveRecord({ id, model_id: model.id, created_at: now, updated_at: now, data: {
        client_name: name.trim(), phone_number: canonicalPhone, creation_source: 'manual',
        intake_origin: 'whatsapp', initial_action: action, main_project_id: project || null,
        initial_whatsapp_received_at: lastInboundAt,
        ...(heardAboutField && heardAbout ? { [HEARD_ABOUT_FIELD]: heardAbout } : {}),
      } }, { expectedVersion: null });
      // A refusal says why in the person's language (a phone already captured is the duplicate wording).
      if (result.status === 'conflict') { addToast(saveConflictText(result, ar), 'error'); return; }
      void saveNamedCampaign(id, heardAbout, heardCampaign);
      addToast(result.status === 'queued'
        ? t('Saved locally; client linking and routing await sync.', 'حُفظ محلياً؛ الربط والتوزيع ينتظران المزامنة.')
        : t('Client saved. Sales routing determines the task assignment.', 'تم حفظ العميل. نظام المبيعات يحدد توزيع المهمة.'), result.status === 'queued' ? 'info' : 'success');
      onClose();
    } catch (error) { addToast(error instanceof Error ? error.message : String(error), 'error'); }
    finally { setSaving(false); }
  };
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-charcoal/40 p-4" onClick={onClose}>
    <section role="dialog" aria-modal="true" aria-label={t('Create a client from this chat', 'إنشاء عميل من هذه المحادثة')} className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-5 shadow-xl" dir={ar ? 'rtl' : 'ltr'} onClick={e => e.stopPropagation()}>
      <div className="flex items-center gap-2 mb-4"><UserPlus size={18} className="text-copper"/><h2 className="font-bold">{t('Create a client from this chat', 'إنشاء عميل من هذه المحادثة')}</h2><button aria-label={t('Close', 'إغلاق')} className="ms-auto p-2" onClick={onClose}><X size={18}/></button></div>
      {!canCreate ? <p>{t('Client creation access required.', 'لا تملك صلاحية إنشاء عميل.')}</p> : <form className="space-y-4" onSubmit={e => { e.preventDefault(); void save(); }}>
        <label className="block text-sm">{t('Client name', 'اسم العميل')}<input className="form-input mt-1" required value={name} onChange={e => setName(e.target.value)}/></label>
        <label className="block text-sm">{t('Conversation phone', 'رقم المحادثة')}<input className="form-input mt-1" type="tel" readOnly dir="ltr" value={phone}/></label>
        <label className="block text-sm">{t('Main project interest', 'المشروع الرئيسي')}<select className="form-input mt-1" value={project} onChange={e => setProject(e.target.value)}><option value="">{t('Unresolved — review needed', 'غير محدد — يحتاج مراجعة')}</option>{projects.map(r => <option key={r.id} value={r.id}>{String(r.data.project_name ?? r.id)}</option>)}</select></label>
        <HeardAboutQuestion clientsModel={model} value={heardAbout} onChange={(v) => { setHeardAbout(v); setHeardError(false); }}
          rule={sourceRule} showError={heardError} campaign={heardCampaign} onCampaign={setHeardCampaign} projectId={project || null} />
        <label className="block text-sm">{t('Initial action', 'الإجراء الأول')}<select className="form-input mt-1" value={action} onChange={e => setAction(e.target.value)}><option value="call">{t('Initial call', 'اتصال أول')}</option><option value="whatsapp">{t('Answer in WhatsApp', 'الرد عبر واتساب')}</option><option value="none">{t('Record only — no task', 'سجل فقط — بدون مهمة')}</option></select></label>
        <p className="text-xs text-charcoal/60">{t('This is manual capture. Choose the first action; Sales routes it using project interest and daily capacity. Existing phone matches are handled by the database.', 'إدخال يدوي: اختر البداية، ثم يوزع النظام المهمة حسب المشروع والطاقة اليومية. قاعدة البيانات تتحقق من الأرقام المسجلة مسبقاً.')}</p>
        <button disabled={saving} className="w-full rounded-xl px-4 py-3 bg-copper text-white flex items-center justify-center gap-2 disabled:opacity-50">{saving && <Loader2 size={16} className="animate-spin"/>}{t('Create client', 'إنشاء العميل')}</button>
      </form>}
    </section>
  </div>;
}

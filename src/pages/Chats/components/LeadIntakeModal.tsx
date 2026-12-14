import { useMemo, useState } from 'react';
import { useAppStore } from '@/stores/appStore';
import { usePermission } from '@/hooks/usePermission';
import { saveConflictText } from '@/lib/parties/errors';
import { normalizeWhatsAppPhone } from '@/lib/whatsappSetup/config';
import { HEARD_ABOUT_FIELD } from '@/lib/clientSource';
import { HeardAboutQuestion, heardAboutMissing, saveNamedCampaign, useHeardAboutField, useSourceRule } from '@/pages/Sales/components/HeardAboutQuestion';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';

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
  const form = useStandardForm();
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
  return <Overlay open onClose={onClose} title={t('Create a client from this chat', 'إنشاء عميل من هذه المحادثة')} closeBlocked={saving}
    primary={canCreate ? { label: t('Create client', 'إنشاء العميل'), busy: saving, onClick: async () => { if (form.check()) await save(); } } : undefined}
    secondary={{ label: t('Cancel', 'إلغاء'), onClick: onClose, disabledReason: saving ? t('Saving', 'جارٍ الحفظ') : undefined }}>
    {!canCreate ? <p>{t('Client creation access required.', 'لا تملك صلاحية إنشاء عميل.')}</p> : <StandardForm form={form} className="flex flex-col gap-4" onSubmit={() => { void save(); }}>
      <TextField label={t('Client name', 'اسم العميل')} value={name} onChange={setName} dir="auto" required validate={(value) => (value.trim() ? undefined : t("Enter the client's name", 'اكتب اسم العميل'))} />
      <TextField label={t('Conversation phone', 'رقم المحادثة')} type="tel" dir="ltr" value={phone} onChange={() => undefined} readOnly />
      <SearchPicker label={t('Main project interest', 'المشروع الرئيسي')} value={project} onChange={setProject} noRecent placeholder={t('Unresolved — review needed', 'غير محدد — يحتاج مراجعة')}
        options={[{ value: '', label: t('Unresolved — review needed', 'غير محدد — يحتاج مراجعة') }, ...projects.map((r) => ({ value: r.id, label: String(r.data.project_name ?? r.id) }))]} />
      <HeardAboutQuestion clientsModel={model} value={heardAbout} onChange={(v) => { setHeardAbout(v); setHeardError(false); }}
        rule={sourceRule} showError={heardError} campaign={heardCampaign} onCampaign={setHeardCampaign} projectId={project || null} />
      <div className="standard-field flex flex-col gap-2">
        <span className="text-base font-bold text-brand-shade">{t('Initial action', 'الإجراء الأول')}</span>
        <ChoiceButtons label={t('Initial action', 'الإجراء الأول')} value={action} onChange={setAction} options={[{ value: 'call', label: t('Initial call', 'اتصال أول') }, { value: 'whatsapp', label: t('Answer in WhatsApp', 'الرد عبر واتساب') }, { value: 'none', label: t('Record only — no task', 'سجل فقط — بدون مهمة') }]} />
      </div>
      <p className="text-sm text-brand-earth">{t('This is manual capture. Choose the first action; Sales routes it using project interest and daily capacity. Existing phone matches are handled by the database.', 'إدخال يدوي: اختر البداية، ثم يوزع النظام المهمة حسب المشروع والطاقة اليومية. قاعدة البيانات تتحقق من الأرقام المسجلة مسبقاً.')}</p>
    </StandardForm>}
  </Overlay>;
}

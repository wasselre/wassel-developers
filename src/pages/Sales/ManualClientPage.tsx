import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useReturnTarget } from '@/lib/navigation/useReturnTarget';
import { useAppStore } from '@/stores/appStore';
import { usePermission } from '@/hooks/usePermission';
import { saveConflictText } from '@/lib/parties/errors';
import './sales.css';
export default function ManualClientPage() {
    const { models, records, saveRecord, language, addToast } = useAppStore();
    const model = models.find(m => m.name === 'clients');
    const canCreate = usePermission(model?.id ?? '', 'create');
    const isAr = language === 'ar';
    const navigate = useNavigate();
    const backTarget = useReturnTarget('clients');
    const id = useMemo(() => crypto.randomUUID(), []);
    const projects = models.filter(m => m.name === 'all_projects').flatMap(m => records[m.id] ?? []);
    const [project, setProject] = useState('');
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [action, setAction] = useState('call');
    const [when, setWhen] = useState('');
    const [saving, setSaving] = useState(false);
    const save = async () => { if (!model || !name.trim() || phone.replace(/\D/g, '').length < 8)
        return; setSaving(true); try {
        const at = new Date().toISOString();
        const result = await saveRecord({ id, model_id: model.id, created_at: at, updated_at: at, data: { client_name: name.trim(), phone_number: phone, creation_source: 'manual', main_project_id: project || null, initial_action: action, initial_action_at: when ? new Date(when + '+03:00').toISOString() : null } }, { expectedVersion: null });
        if (result.status === 'conflict') {
            addToast(saveConflictText(result, isAr), 'error');
            return;
        }
        addToast(result.status === 'queued' ? (isAr ? 'حُفظ محلياً؛ ينتظر المزامنة' : 'Saved locally; awaiting sync') : (isAr ? 'تم إنشاء العميل' : 'Client created'), 'success');
        const visible = (useAppStore.getState().records[model.id] ?? []).some(r => r.id === id);
        navigate(visible ? `/model/clients/${id}` : '/sales-workspace/work-queue');
    }
    finally {
        setSaving(false);
    } };
    if (!model || !canCreate)
        return <p>{isAr ? 'لا تملك صلاحية إنشاء عميل.' : 'Client creation access required.'}</p>;
    return <div className="app-sales app-settings" dir={isAr ? 'rtl' : 'ltr'}><button onClick={() => navigate(backTarget)} className="app-secondary">{isAr ? 'رجوع' : 'Back'}</button><h2 className="mt-5 mb-5">{isAr ? 'عميل جديد' : 'New client'}</h2><form className="app-panel max-w-xl" onSubmit={e => { e.preventDefault(); void save(); }}><div className="grid gap-5"><label>{isAr ? 'اسم العميل' : 'Client name'}<input required value={name} onChange={e => setName(e.target.value)}/></label><label>{isAr ? 'رقم الهاتف' : 'Phone number'}<input required dir="ltr" type="tel" value={phone} onChange={e => setPhone(e.target.value)}/></label><label>{isAr ? 'المشروع الرئيسي' : 'Main project interest'}<select value={project} onChange={e => setProject(e.target.value)}><option value="">{isAr ? 'غير محدد' : 'Unresolved'}</option>{projects.map(r => <option key={r.id} value={r.id}>{String(r.data.project_name ?? r.id)}</option>)}</select></label><label>{isAr ? 'الإجراء الأول' : 'Initial action'}<select value={action} onChange={e => setAction(e.target.value)}><option value="call">{isAr ? 'اتصال أول' : 'Initial call'}</option><option value="whatsapp">{isAr ? 'الرد عبر واتساب' : 'Answer in WhatsApp'}</option><option value="scheduled_call">{isAr ? 'اتصال في موعد محدد' : 'Scheduled call'}</option><option value="none">{isAr ? 'سجل فقط — بدون مهمة' : 'Record only — no task'}</option></select></label>{action === 'scheduled_call' && <label>{isAr ? 'موعد الاتصال — الرياض' : 'Call time — Riyadh'}<input required type="datetime-local" value={when} onChange={e => setWhen(e.target.value)}/></label>}<p className="app-muted">{isAr ? 'اختر البداية المناسبة لهذا العميل. يحدد النظام مسؤول المهمة حسب المشروع والطاقة.' : 'Choose the right starting action. Routing assigns the task using project interest and capacity.'}</p><button disabled={saving} className="app-button">{saving ? (isAr ? 'جارٍ الحفظ…' : 'Saving…') : (isAr ? 'إنشاء العميل' : 'Create client')}</button></div></form></div>;
}

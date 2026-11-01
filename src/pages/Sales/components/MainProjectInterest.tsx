import { useState } from 'react';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord } from '@/types';
export default function MainProjectInterest({ client, canEdit }: {
    client: AppRecord;
    canEdit: boolean;
}) {
    const { models, records, language, saveRecord, addToast } = useAppStore();
    const isAr = language === 'ar';
    const [saving, setSaving] = useState(false);
    const projects = models.filter(m => m.name === 'all_projects').flatMap(m => records[m.id] ?? []);
    const update = async (id: string) => { setSaving(true); try {
        const result = await saveRecord({ ...client, data: { ...client.data, main_project_id: id || null } }, { expectedVersion: client.version ?? null });
        addToast(result.status === 'saved' ? (isAr ? 'تم تحديث الاهتمام الرئيسي' : 'Main project updated') : (result.status === 'queued' ? (isAr ? 'حُفظ محلياً؛ التوزيع ينتظر المزامنة' : 'Saved locally; routing awaits sync') : (isAr ? 'تعذر الحفظ؛ حدّث السجل' : 'Save failed; refresh the record')), result.status === 'saved' ? 'success' : 'info');
    }
    finally {
        setSaving(false);
    } };
    return <div className="app-project-interest"><label htmlFor={`project-${client.id}`}>{isAr ? 'المشروع الرئيسي' : 'Main project interest'}</label><select id={`project-${client.id}`} disabled={!canEdit || saving} value={String(client.data.main_project_id ?? '')} onChange={e => void update(e.target.value)}><option value="">{isAr ? 'غير محدد — يحتاج مراجعة' : 'Unresolved — review needed'}</option>{projects.map(p => <option key={p.id} value={p.id}>{String(p.data.project_name ?? p.data.name_ar ?? p.data.name_en ?? p.id)}</option>)}</select>{client.data.project_interest_state === 'ambiguous' && <small>{isAr ? 'الإشارات الحالية: ' : 'Current signals: '}{projects.filter(p => Array.isArray(client.data.project_candidates) && client.data.project_candidates.includes(p.id)).map(p => String(p.data.project_name ?? p.id)).join(' · ')}</small>}{client.data.project_interest_state === 'ambiguous' && <span className="app-chip">{isAr ? 'إشارات متعارضة — اختر صراحة' : 'Conflicting signals — explicit choice required'}</span>}{!!client.data.original_campaign_id && <small>{isAr ? 'الحملة الأصلية: ' : 'Original campaign: '}{String(client.data.original_campaign_id)}</small>}</div>;
}

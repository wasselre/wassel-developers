import { useEffect, useRef, useState } from 'react';
import { Loader2, Save } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useFieldPermissionResolver } from '@/hooks/usePermission';
import DynamicField from '@/pages/Records/components/DynamicField';
import DynamicCell from '@/pages/Records/components/DynamicCell';
import type { AppModel, AppRecord } from '@/types';
import { fieldBySlug } from '../lib/clientView';

const SLUGS = ['client_name', 'phone_number', 'client_owner', 'client_stage', 'client_status', 'notes'];
const eq = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Only the six profile essentials; keep the existing schema and save contract. */
export default function ClientBasicsForm({ client, model, isAr, canEdit }: {
  client: AppRecord; model: AppModel; isAr: boolean; canEdit: boolean;
}) {
  const saveRecord = useAppStore(s => s.saveRecord);
  const addToast = useAppStore(s => s.addToast);
  const records = useAppStore(s => s.records);
  const users = useAppStore(s => s.users);
  const permission = useFieldPermissionResolver(model.id);
  const [draft, setDraft] = useState(() => ({ ...client.data }));
  const [saving, setSaving] = useState(false);
  const base = useRef({ data: client.data, version: client.version ?? null });
  const changed = SLUGS.filter(slug => !eq(draft[slug], base.current.data[slug]));
  const dirty = changed.length > 0;
  // Adopt other profile-section saves when this editor has no pending changes.
  // A dirty editor retains its original version so concurrent changes conflict.
  useEffect(() => {
    if (!dirty) {
      base.current = { data: client.data, version: client.version ?? null };
      setDraft({ ...client.data });
    }
    // Only react to a new saved record, never to keystrokes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client.data, client.version]);

  const L = (ar: string, en: string) => isAr ? ar : en;
  const ownerField = fieldBySlug(model, 'client_owner');
  const ownerPermission = ownerField ? permission(ownerField) : 'editable';
  const save = async () => {
    if (!canEdit || saving || !dirty) return;
    const editable = changed.filter(slug => {
      const field = fieldBySlug(model, slug);
      return slug === 'client_owner' && !field ? true : !!field && permission(field) === 'editable';
    });
    const missing = editable.find(slug => {
      const f = fieldBySlug(model, slug);
      return f?.required && (draft[slug] == null || String(draft[slug]).trim() === '');
    });
    if (missing) {
      addToast(L('أكمل الحقول المطلوبة قبل الحفظ.', 'Complete the required fields before saving.'), 'error');
      return;
    }
    if (!editable.length) return;
    setSaving(true);
    try {
      const data = { ...client.data, ...Object.fromEntries(editable.map(slug => [slug, draft[slug]])) };
      const result = await saveRecord({ ...client, data, updated_at: new Date().toISOString() }, { expectedVersion: base.current.version });
      if (result.status === 'conflict') {
        addToast(L('تم تعديل العميل في مكان آخر — أعد تحميل الملف قبل الحفظ.', 'Client was edited elsewhere — reload the profile before saving.'), 'error');
        return;
      }
      const version = result.status === 'saved' && base.current.version != null ? base.current.version + 1 : base.current.version;
      base.current = { data, version };
      setDraft({ ...data });
      addToast(result.status === 'queued' ? L('حُفظ محلياً — بانتظار المزامنة.', 'Saved locally — awaiting sync.') : L('تم حفظ بيانات العميل.', 'Client details saved.'), result.status === 'queued' ? 'info' : 'success');
    } catch {
      addToast(L('تعذر حفظ بيانات العميل. حاول مجدداً.', 'Could not save client details. Try again.'), 'error');
    } finally { setSaving(false); }
  };

  return <section className="card p-5" aria-labelledby="client-basics-title">
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 id="client-basics-title" className="text-base font-bold text-chocolate">{L('بيانات العميل', 'Client details')}</h2>
      {!canEdit && <span className="text-xs text-charcoal/50">{L('عرض فقط', 'Read-only')}</span>}
    </div>
    <div className="grid gap-4 sm:grid-cols-2">
      {SLUGS.filter(slug => slug !== 'client_owner').map(slug => {
        const field = fieldBySlug(model, slug);
        if (!field || permission(field) === 'hidden') return null;
        const editable = canEdit && permission(field) === 'editable';
        return <div key={field.id} id={slug === 'notes' ? 'profile-notes' : undefined} className={slug === 'notes' ? 'sm:col-span-2' : ''}>
          <div className="mb-1 text-xs font-semibold text-charcoal/60">{slug === 'notes' ? L('ملاحظات المبيعات', 'Sales notes') : isAr ? field.label_ar : field.label_en}{field.required && <span className="ms-1 text-terracotta">*</span>}</div>
          {editable ? <fieldset disabled={saving}><DynamicField compact field={field} value={draft[slug]} onChange={value => setDraft(d => ({ ...d, [slug]: value }))} recordData={draft} modelId={model.id} recordId={client.id} /></fieldset>
            : <div className="form-input min-h-10 bg-cream/40"><DynamicCell field={field} value={client.data[slug]} allRecords={records} recordData={client.data} recordId={client.id} /></div>}
        </div>;
      })}
      {ownerPermission !== 'hidden' && <div className="sm:col-span-2">
        <label className="mb-1 block text-xs font-semibold text-charcoal/60" htmlFor={`owner-${client.id}`}>{L('مستشار المبيعات', 'Assigned salesperson')}</label>
        <select id={`owner-${client.id}`} className="form-input" disabled={!canEdit || ownerPermission !== 'editable' || saving} value={String(Array.isArray(draft.client_owner) ? draft.client_owner[0] ?? '' : draft.client_owner ?? '')}
          onChange={e => setDraft(d => ({ ...d, client_owner: e.target.value || null }))}>
          <option value="">{L('غير معيّن', 'Unassigned')}</option>
          {users.filter(u => u.is_active || u.id === client.data.client_owner).map(u => <option key={u.id} value={u.id}>{isAr ? u.name_ar : u.name_en || u.name_ar}</option>)}
        </select>
      </div>}
    </div>
    {canEdit && dirty && <div className="mt-4 flex justify-end"><button type="button" disabled={saving} onClick={() => void save()} className="inline-flex items-center gap-2 rounded-lg bg-copper px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
      {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}{L('حفظ بيانات العميل', 'Save client details')}
    </button></div>}
  </section>;
}

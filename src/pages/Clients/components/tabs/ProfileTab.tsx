import { useEffect, useState, type ReactNode } from 'react';
import type { AppModel, AppRecord } from '@/types';
import { useFieldPermissionResolver } from '@/hooks/usePermission';
import { useDisplayKeysPending } from '@/lib/recordHydration';
import DynamicCell from '@/pages/Records/components/DynamicCell';
import { fieldBySlug, type ClientView, type ClientViewCtx } from '../../lib/clientView';
import PreferredProjects from '../PreferredProjects';
import PreferencesTab from './PreferencesTab';

function SummaryRow({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex items-start justify-between gap-4 border-b border-sand/20 py-3 last:border-0">
    <dt className="shrink-0 text-sm text-charcoal/50">{label}</dt>
    <dd className="min-w-0 text-end text-sm font-semibold text-charcoal">{children}</dd>
  </div>;
}

/** Presentation only. The original full form and preference editor own edits. */
export default function ProfileTab({ client, model, view, ctx, isAr, canEdit, section, onOpenFullForm }: {
  client: AppRecord; model: AppModel; view: ClientView; ctx: ClientViewCtx;
  isAr: boolean; canEdit: boolean; section?: string; onOpenFullForm: () => void;
}) {
  const permission = useFieldPermissionResolver(model.id);
  // Notes are not part of the login read (lib/recordHydration.ts): read them now.
  const notesPending = useDisplayKeysPending(model, client.id);
  const [showPreferenceEditor, setShowPreferenceEditor] = useState(section === 'preferences');
  useEffect(() => { if (section === 'preferences') setShowPreferenceEditor(true); }, [section]);
  const L = (ar: string, en: string) => isAr ? ar : en;
  const empty = <span className="font-normal text-charcoal/40">{L('غير محدد', 'Not specified')}</span>;
  const value = (slug: string) => {
    const field = fieldBySlug(model, slug);
    const stored = client.data[slug];
    if (!field || stored == null || stored === '' || (Array.isArray(stored) && !stored.length)) return empty;
    return <DynamicCell field={field} value={stored} allRecords={ctx.records} recordData={client.data} recordId={client.id} />;
  };
  const row = (slug: string, label?: string, content?: ReactNode) => {
    const field = fieldBySlug(model, slug);
    if (!field || permission(field) === 'hidden') return null;
    return <SummaryRow key={slug} label={label ?? (isAr ? field.label_ar : field.label_en)}>{content ?? value(slug)}</SummaryRow>;
  };
  const location = [view.preferredCity, view.preferredDistrict, ...view.locationAreas].filter(Boolean).join(isAr ? '، ' : ', ');
  const notesField = fieldBySlug(model, 'notes');
  const ownerField = fieldBySlug(model, 'client_owner');
  const notes = Array.isArray(client.data.notes)
    ? [...client.data.notes].filter((n: unknown): n is { text: string; created_at?: string } => !!n && typeof n === 'object' && typeof (n as { text?: unknown }).text === 'string')
      .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''))).slice(0, 3)
    : typeof client.data.notes === 'string' && client.data.notes.trim() ? [{ text: client.data.notes }] : [];

  return <div className="grid items-start gap-4 xl:grid-cols-2">
    <section className="card p-5" aria-labelledby="client-summary-title">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
        <h2 id="client-summary-title" className="text-base font-bold text-chocolate">{L('ملخص العميل', 'Client summary')}</h2>
        <button type="button" onClick={onOpenFullForm} className="text-xs font-semibold text-copper hover:underline">{canEdit ? L('تعديل بيانات العميل', 'Edit client details') : L('عرض جميع الحقول', 'View all fields')}</button>
      </div>
      <dl>
        {row('client_name')}
        {row('phone_number')}
        {row('client_stage', undefined, view.stageLabel ?? empty)}
        {row('client_status', undefined, view.statusLabel ?? empty)}
        {(!ownerField || permission(ownerField) !== 'hidden') && <SummaryRow label={L('مستشار المبيعات', 'Assigned salesperson')}>{view.ownerName ?? empty}</SummaryRow>}
      </dl>
    </section>

    <section id="profile-preferences" className="card p-5" aria-labelledby="preference-summary-title">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
        <h2 id="preference-summary-title" className="text-base font-bold text-chocolate">{L('ملخص التفضيلات', 'Preference summary')}</h2>
        <button type="button" onClick={() => setShowPreferenceEditor(!showPreferenceEditor)} aria-expanded={showPreferenceEditor} className="text-xs font-semibold text-copper hover:underline">
          {showPreferenceEditor ? L('إخفاء الحقول الكاملة', 'Hide full fields') : canEdit ? L('تعديل التفضيلات', 'Edit preferences') : L('عرض جميع التفضيلات', 'View all preferences')}
        </button>
      </div>
      <dl>
        {row('budget')}
        {row('location', undefined, location || undefined)}
        {row('preferred_unit_type')}
        {client.data.preferred_bedrooms != null && row('preferred_bedrooms')}
        {client.data.preferred_area != null && row('preferred_area')}
        {!!client.data.preference_notes && row('preference_notes')}
      </dl>
    </section>

    {showPreferenceEditor && <div className="xl:col-span-2"><PreferencesTab client={client} clientsModel={model} isAr={isAr} canEdit={canEdit} /></div>}
    <div className="xl:col-span-2"><PreferredProjects client={client} isAr={isAr} canEdit={canEdit} openDetails={section === 'options'} /></div>
    {notesField && permission(notesField) !== 'hidden' && <section id="profile-notes" className="card p-5 xl:col-span-2">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-base font-bold text-chocolate">{L('ملاحظات المبيعات', 'Sales notes')}</h2>
        <button type="button" onClick={onOpenFullForm} className="text-xs font-semibold text-copper hover:underline">{L('فتح السجل الكامل', 'Open full record')}</button>
      </div>
      {notesPending ? <p className="text-sm text-charcoal/40" role="status" aria-busy="true">{L('جارٍ تحميل الملاحظات…', 'Loading notes…')}</p> : notes.length ? <ul className="space-y-2">{notes.map((note, i) => <li key={i} className="text-sm leading-relaxed text-charcoal/75">{note.text}</li>)}</ul> : <p className="text-sm text-charcoal/40">{L('لا توجد ملاحظات محفوظة.', 'No saved notes.')}</p>}
    </section>}
  </div>;
}

import { useEffect, useState, type ReactNode } from 'react';
import type { AppModel, AppRecord } from '@/types';
import { useFieldPermissionResolver } from '@/hooks/usePermission';
import { useDisplayKeysPending } from '@/lib/recordHydration';
import { Button } from '@/components/ui/standard/Button';
import { LoadingShapes } from '@/components/ui/standard/States';
import DynamicCell from '@/pages/Records/components/DynamicCell';
import { HEARD_ABOUT_FIELD } from '@/lib/clientSource';
import { fieldBySlug, type ClientView, type ClientViewCtx } from '../../lib/clientView';
import ClientSourceFact from '../ClientSourceFact';
import LinkedPeople from '../LinkedPeople';
import PreferredProjects from '../PreferredProjects';
import PreferencesTab from './PreferencesTab';
import { TabCard, when } from './tabParts';

function SummaryRow({ label, children }: { label: string; children: ReactNode }) {
  return <div className="client-tab__fact"><dt>{label}</dt><dd>{children}</dd></div>;
}

/**
 * The client's file (L2.5): every field one tap away. Presentation only; the original full form and the preference
 * editor own the edits. One main button per state (P1.2): «تعديل بيانات العميل», or «حفظ التفضيلات» while the
 * preference editor is open.
 */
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
  const language = isAr ? 'ar' : 'en';
  const empty = <span className="client-tab__empty-value">{L('غير محدد', 'Not specified')}</span>;
  const value = (slug: string) => {
    const field = fieldBySlug(model, slug);
    const stored = client.data[slug];
    if (!field || stored == null || stored === '' || (Array.isArray(stored) && !stored.length)) return empty;
    return <span data-foreign-part className="client-tab__foreign"><DynamicCell field={field} value={stored} allRecords={ctx.records} recordData={client.data} recordId={client.id} /></span>;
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

  return (
    <div className="client-tab client-tab--two" data-client-tab="profile">
      <TabCard
        title={L('ملخص العميل', 'Client summary')}
        titleId="client-summary-title"
        actions={(
          <Button tone={showPreferenceEditor && canEdit ? 'secondary' : 'main'} onClick={onOpenFullForm}>
            {canEdit ? L('تعديل بيانات العميل', 'Edit client details') : L('عرض جميع الحقول', 'View all fields')}
          </Button>
        )}
      >
        <dl className="client-tab__facts">
          {row('client_name')}
          {row('phone_number')}
          {row('client_stage', undefined, view.stageLabel ?? empty)}
          {row('client_status', undefined, view.statusLabel ?? empty)}
          {(!ownerField || permission(ownerField) !== 'hidden') && <SummaryRow label={L('مستشار المبيعات', 'Assigned salesperson')}>{view.ownerName ?? empty}</SummaryRow>}
          {row(HEARD_ABOUT_FIELD, L('مصدر العميل', 'Lead source'), <ClientSourceFact data={client.data} model={model} isAr={isAr} />)}
        </dl>
      </TabCard>

      <TabCard
        id="profile-preferences"
        title={L('ملخص التفضيلات', 'Preference summary')}
        titleId="preference-summary-title"
        actions={(
          <Button tone="secondary" aria-expanded={showPreferenceEditor} onClick={() => setShowPreferenceEditor(!showPreferenceEditor)}>
            {showPreferenceEditor ? L('إخفاء الحقول الكاملة', 'Hide full fields') : canEdit ? L('تعديل التفضيلات', 'Edit preferences') : L('عرض جميع التفضيلات', 'View all preferences')}
          </Button>
        )}
      >
        <dl className="client-tab__facts">
          {row('budget')}
          {row('location', undefined, location || undefined)}
          {row('preferred_unit_type')}
          {client.data.preferred_bedrooms != null && row('preferred_bedrooms')}
          {client.data.preferred_area != null && row('preferred_area')}
          {!!client.data.preference_notes && row('preference_notes')}
        </dl>
      </TabCard>

      {showPreferenceEditor && <div className="client-tab__wide"><PreferencesTab client={client} clientsModel={model} isAr={isAr} canEdit={canEdit} /></div>}
      <LinkedPeople clientId={client.id} isAr={isAr} canEdit={canEdit} />
      <div className="client-tab__wide"><PreferredProjects client={client} isAr={isAr} canEdit={canEdit} openDetails={section === 'options'} /></div>
      {notesField && permission(notesField) !== 'hidden' && (
        <TabCard
          id="profile-notes"
          className="client-tab__wide"
          title={L('ملاحظات المبيعات', 'Sales notes')}
          titleId="client-notes-title"
          actions={<Button tone="quiet" onClick={onOpenFullForm}>{L('فتح السجل الكامل', 'Open full record')}</Button>}
        >
          {notesPending ? <LoadingShapes variant="list" rows={2} label={L('جارٍ تحميل الملاحظات…', 'Loading notes…')} />
            : notes.length ? (
              <ul className="client-tab__list client-tab__divided">
                {notes.map((note, i) => (
                  <li key={i}>
                    <p className="client-tab__text">{note.text}</p>
                    {'created_at' in note && note.created_at && <p className="client-tab__meta">{when(note.created_at, language)}</p>}
                  </li>
                ))}
              </ul>
            ) : <p className="client-tab__note">{L('لا توجد ملاحظات محفوظة. تظهر هنا آخر ثلاث ملاحظات عند إضافتها في السجل الكامل.', 'No saved notes. The latest three appear here once added in the full record.')}</p>}
        </TabCard>
      )}
    </div>
  );
}

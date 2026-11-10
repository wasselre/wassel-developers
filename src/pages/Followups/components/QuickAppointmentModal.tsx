// Minimal "Book an appointment" form — only the project and the date/time. The
// client, phone, sales rep and source follow-up are prefilled (hidden). Creates an
// `appointments` record via saveRecord (firing the appointment workflows the same
// as the full form), and reports the new id so the workspace can link it to the
// follow-up.

import { useMemo, useState } from 'react';
import { v4 as uuid } from 'uuid';
import { CalendarPlus, Loader2 } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import DynamicField from '@/pages/Records/components/DynamicField';
import ClientSearch, { type PickedToolClient } from '@/pages/Sales/components/ClientSearch';
import { useProjectUnitsPicker, ProjectUnitsSummaryButton } from '@/pages/Records/components/ProjectUnitsPicker';
import { useAppStore } from '@/stores/appStore';
import { bookingProjectLookupValue } from '@/lib/matching/bookingProjects';
import { withDefaultVisitTime } from '@/lib/appointments/defaultVisitTime';
import { appointmentTimeWithOffset } from '@/lib/appointments/appointmentTime';
import type { AppRecord, ModelField } from '@/types';
import { saveRefusalReason } from '@/lib/parties/errors';

// Project + units are one control (ProjectUnitsSummaryButton → the chat's
// Projects & Units browser); only the date is a plain field.
const APPT_FIELDS = ['appointment_date'] as const;

interface QuickAppointmentModalProps {
  clientId: string | null;
  phone: string | null;
  salesRep: unknown;
  /** Source follow-up to link back to. Null when booked outside a follow-up
      (e.g. straight from a chat) — no `source_followup_id` is then stamped. */
  followupId: string | null;
  onClose: () => void;
  onSaved: (appointmentId: string) => void;
  /** Opened from the Sales Workspace Tools menu, where no client is in context:
   *  show a client search first and require a client before saving. */
  pickClient?: boolean;
  /** Confirmed task choice in the catalogue's master project identity. */
  initialProjectId?: string | null;
  initialUnitIds?: string[];
  /** Kept for callers; the project is now always required. */
  requireProject?: boolean;
}

export default function QuickAppointmentModal({ clientId, phone, salesRep, followupId, onClose, onSaved, pickClient = false, initialProjectId, initialUnitIds = [] }: QuickAppointmentModalProps) {
  // Level Zero phase 4: every appointment needs its project (the database
  // refuses one without it), so the project is always required here.
  const requireProject = true;
  const { models, records, saveRecord, addToast, language } = useAppStore();
  const isAr = language === 'ar';
  const apptModel = models.find((m) => m.name === 'appointments');
  const recordId = useMemo(() => uuid(), []);
  const projectField = useMemo(
    () => apptModel?.schema.sections.flatMap((s) => s.fields).find((f) => f.name === 'project_id'),
    [apptModel],
  );
  const ourModel = models.find((m) => m.name === 'our_projects');

  const [data, setData] = useState<Record<string, unknown>>(() => {
    // No pre-filled date: a pre-filled "now" was saved unchanged as the
    // visit time (2026-10-13), so the person must pick the day. A day picked
    // without a time gets 7:00 PM (withDefaultVisitTime).
    const p: Record<string, unknown> = {
      sales_rep: salesRep,
    };
    if (followupId) p.source_followup_id = followupId;
    if (clientId) p.client_id = clientId;
    if (phone) p.phone_number = phone;
    const projectValue = bookingProjectLookupValue(initialProjectId, !!ourModel && projectField?.lookup_model_id === ourModel.id, ourModel ? records[ourModel.id] ?? [] : []);
    if (projectValue) { p.project_id = projectValue; p.units = [...initialUnitIds]; }
    return p;
  });
  const [saving, setSaving] = useState(false);
  const [picked, setPicked] = useState<PickedToolClient | null>(null);
  // Tools flow: the chosen client fills the same hidden fields the chat flow
  // prefills (client link, name, phone).
  const pickClientRecord = (c: PickedToolClient) => {
    setPicked(c);
    setData((d) => ({ ...d, client_id: c.id, client_name: c.name || undefined, phone_number: c.phone ?? undefined }));
  };

  const fields: ModelField[] = useMemo(() => {
    if (!apptModel) return [];
    const all = apptModel.schema.sections.flatMap((s) => s.fields);
    return APPT_FIELDS.map((slug) => all.find((f) => f.name === slug)).filter((f): f is ModelField => !!f);
  }, [apptModel]);

  // Project + units are chosen in the chat's Projects & Units browser (pick mode)
  // instead of the plain lookup + unit-card fields.
  const picker = useProjectUnitsPicker({
    projectLookupModelId: projectField?.lookup_model_id,
    projectValue: data.project_id,
    unitIds: Array.isArray(data.units) ? (data.units as string[]) : [],
    withUnits: true,
    onChange: ({ projectValue, unitIds }) => setData((d) => ({ ...d, project_id: projectValue, units: unitIds })),
  });

  if (!apptModel) return null;

  const setField = (slug: string, value: unknown) => setData((d) => ({
    ...d, [slug]: slug === 'appointment_date' ? withDefaultVisitTime(d.appointment_date, value) : value,
  }));

  const save = async () => {
    if (requireProject && !data.project_id) {
      addToast(isAr ? 'اختر مشروع الموعد' : 'Choose the appointment project', 'error');
      return;
    }
    if (pickClient && !picked) {
      addToast(isAr ? 'اختر العميل أولاً' : 'Pick the client first', 'error');
      return;
    }
    if (!data.appointment_date) {
      addToast(isAr ? 'اختر تاريخ ووقت الموعد' : 'Pick the appointment date and time', 'error');
      return;
    }
    // Saved with the Riyadh offset: without one the database read the picked
    // time as UTC, three hours late (2026-10-18).
    const appointmentDate = appointmentTimeWithOffset(data.appointment_date);
    if (Date.parse(String(appointmentDate)) < Date.now() - 5 * 60_000) {
      addToast(isAr ? 'وقت الموعد في الماضي — اختر وقت الزيارة' : 'The appointment time is in the past — pick the visit time', 'error');
      return;
    }
    setSaving(true);
    const now = new Date().toISOString();
    const rec: AppRecord = { id: recordId, model_id: apptModel.id, data: { ...data, appointment_date: appointmentDate }, created_at: now, updated_at: now };
    const res = await saveRecord(rec, { expectedVersion: null });
    setSaving(false);
    // Only a saved appointment exists: a queued or refused save must not be
    // reported as created (a result recorded against it would be refused).
    if (res.status !== 'saved') {
      // A refusal says why (trying again would be refused again); an offline save may be retried.
      addToast(res.status === 'conflict'
        ? (isAr ? `لم يُحفظ الموعد: ${saveRefusalReason(res, true)}` : `The appointment was not saved: ${saveRefusalReason(res, false)}`)
        : (isAr ? 'لم يُحفظ الموعد — أعد المحاولة' : 'The appointment was not saved — try again'), 'error');
      return;
    }
    onSaved(recordId);
  };

  return (
    <>
    {!picker.open && (
    <Modal open onClose={onClose} title={isAr ? 'حجز موعد' : 'Book an appointment'} maxWidth="max-w-lg">
      <div className="space-y-4">
        {pickClient && (
          <div>
            <label className="mb-1 block text-xs font-semibold text-charcoal/60">{isAr ? 'العميل' : 'Client'}</label>
            {picked ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-sand bg-cream-light px-3 py-2 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-semibold text-charcoal">{picked.name || (isAr ? 'عميل بلا اسم' : 'Unnamed client')}</span>
                  {picked.phone && <span className="shrink-0 text-xs text-charcoal/50" dir="ltr">{picked.phone}</span>}
                </span>
                <button type="button" onClick={() => setPicked(null)} className="shrink-0 text-xs font-semibold text-copper hover:underline">
                  {isAr ? 'تغيير' : 'Change'}
                </button>
              </div>
            ) : (
              <ClientSearch onPick={pickClientRecord} />
            )}
          </div>
        )}
        <div>
          <label className="mb-1 block text-xs font-semibold text-charcoal/60">{isAr ? 'المشروع والوحدات' : 'Project & units'}</label>
          <ProjectUnitsSummaryButton picker={picker} />
        </div>
        {fields.map((field) => (
          <div key={field.id}>
            <label className="mb-1 block text-xs font-semibold text-charcoal/60">
              {isAr ? field.label_ar : field.label_en}
            </label>
            <DynamicField
              field={field}
              value={data[field.name]}
              onChange={(v) => setField(field.name, v)}
              recordData={data}
              compact
              modelId={apptModel.id}
              recordId={recordId}
              onPatch={(patch) => Object.entries(patch).forEach(([k, v]) => setField(k, v))}
            />
          </div>
        ))}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-sm font-semibold text-charcoal/70 hover:bg-cream">
            {isAr ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || (requireProject && !data.project_id)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-copper px-4 py-2 text-sm font-bold text-white transition hover:bg-terracotta disabled:opacity-50"
          >
            {saving ? <Loader2 size={15} className="animate-spin" /> : <CalendarPlus size={15} />}
            {isAr ? 'حفظ الموعد' : 'Save appointment'}
          </button>
        </div>
      </div>
    </Modal>
    )}
    {picker.browser}
    </>
  );
}

// Drawn with the design standard (L5, P3, P2): a bottom sheet on a phone, a centred card on a computer, one main
// button «حفظ الموعد», the date and time from the standard picker, refusals in a banner inside the pop-up.
//
// Minimal "Book an appointment" form — only the project and the date/time. The
// client, phone, sales rep and source follow-up are prefilled (hidden). Creates an
// `appointments` record via saveRecord (firing the appointment workflows the same
// as the full form), and reports the new id so the workspace can link it to the
// follow-up.

import { useEffect, useMemo, useState } from 'react';
import { v4 as uuid } from 'uuid';
import { Building2 } from 'lucide-react';
import DynamicField from '@/pages/Records/components/DynamicField';
import type { PickedToolClient } from '@/pages/Sales/components/ClientSearch';
import { soldSentence } from '@/lib/projects/soldUnits';
import { unitsSoldNow } from '@/lib/projects/soldCheck';
import { useProjectUnitsPicker } from '@/pages/Records/components/ProjectUnitsPicker';
import { phoneFieldSlugs } from '@/lib/haberchat/normalize';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { phone as formatPhone } from '@/components/ui/standard/format';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PickerTrigger } from '@/components/ui/standard/PickerPanel';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { useAppStore } from '@/stores/appStore';
import { bookingProjectLookupValue } from '@/lib/matching/bookingProjects';
import { withDefaultVisitTime } from '@/lib/appointments/defaultVisitTime';
import { appointmentTimeWithOffset } from '@/lib/appointments/appointmentTime';
import type { AppRecord, ModelField } from '@/types';
import { saveRefusalReason } from '@/lib/parties/errors';
import '../followups.css';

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
  const { models, records, saveRecord } = useAppStore();
  const language = useStandardLanguage();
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
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const fail = (message: string) => setFailure((current) => ({ message, attempt: (current?.attempt ?? 0) + 1 }));
  // Tools flow: the clients the person can see (the store is RLS-scoped), found by name or any phone number.
  const clientsModel = models.find((m) => m.name === 'clients');
  const { clientChoices, clientOptions } = useMemo(() => {
    const choices = new Map<string, PickedToolClient>();
    const options: SearchOption[] = [];
    if (!pickClient || !clientsModel) return { clientChoices: choices, clientOptions: options };
    const slugs = phoneFieldSlugs(clientsModel);
    for (const r of records[clientsModel.id] ?? []) {
      const d = r.data as Record<string, unknown>;
      const numbers = slugs.map((slug) => d[slug]).filter((v): v is string => typeof v === 'string' && v.trim() !== '');
      const choice = { id: r.id, name: typeof d.client_name === 'string' ? d.client_name : '', phone: numbers[0] ?? null } as PickedToolClient;
      choices.set(r.id, choice);
      options.push({ value: r.id, label: choice.name || (isAr ? 'عميل بلا اسم' : 'Unnamed client'), description: choice.phone ? `\u2066${formatPhone(choice.phone)}\u2069` : undefined, keywords: numbers.join(' ') });
    }
    return { clientChoices: choices, clientOptions: options };
  }, [pickClient, clientsModel, records, isAr]);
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
    soldLocked: true,
    onChange: ({ projectValue, unitIds }) => setData((d) => ({ ...d, project_id: projectValue, units: unitIds })),
  });

  // A new appointment: a unit sold since it was chosen leaves it, and a line says which.
  const [soldNotice, setSoldNotice] = useState('');
  const soldKey = picker.soldUnits.map((unit) => unit.id).join(',');
  useEffect(() => {
    if (!soldKey) return;
    const gone = soldKey.split(',');
    setSoldNotice(soldSentence(picker.soldUnits.map((unit) => unit.label), isAr, true));
    setData((d) => ({ ...d, units: (Array.isArray(d.units) ? (d.units as string[]) : []).filter((id) => !gone.includes(id)) }));
  }, [soldKey]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Asked just before saving: the units sold meanwhile leave the appointment, and the person presses again. */
  const dropSoldUnits = async (): Promise<boolean> => {
    const chosen = Array.isArray(data.units) ? (data.units as string[]) : [];
    const sold = await unitsSoldNow(chosen);
    if (!sold.length) return false;
    setSoldNotice(soldSentence(sold.map((unit) => unit.label), isAr, true));
    setData((d) => ({ ...d, units: (Array.isArray(d.units) ? (d.units as string[]) : []).filter((id) => !sold.some((unit) => unit.id === id)) }));
    return true;
  };

  if (!apptModel) return null;

  const setField = (slug: string, value: unknown) => setData((d) => ({
    ...d, [slug]: slug === 'appointment_date' ? withDefaultVisitTime(d.appointment_date, value) : value,
  }));

  /** True when the appointment was saved; false when the pop-up stays with the reason. */
  const save = async (): Promise<boolean> => {
    if (saving) return false;
    if (requireProject && !data.project_id) return false;
    if (pickClient && !picked) return false;
    if (!data.appointment_date) return false;
    // Saved with the Riyadh offset: without one the database read the picked
    // time as UTC, three hours late (2026-10-18).
    const appointmentDate = appointmentTimeWithOffset(data.appointment_date);
    if (Date.parse(String(appointmentDate)) < Date.now() - 5 * 60_000) {
      fail(isAr ? 'وقت الموعد في الماضي — اختر وقت الزيارة' : 'The appointment time is in the past — pick the visit time');
      return false;
    }
    setSaving(true);
    try {
      if (await dropSoldUnits()) return false;
      const now = new Date().toISOString();
      const rec: AppRecord = { id: recordId, model_id: apptModel.id, data: { ...data, appointment_date: appointmentDate }, created_at: now, updated_at: now };
      const res = await saveRecord(rec, { expectedVersion: null });
      // Only a saved appointment exists: a queued or refused save must not be
      // reported as created (a result recorded against it would be refused).
      if (res.status !== 'saved') {
        // A refusal says why (trying again would be refused again); an offline save may be retried.
        fail(res.status === 'conflict'
          ? (isAr ? `لم يُحفظ الموعد: ${saveRefusalReason(res, true)}` : `The appointment was not saved: ${saveRefusalReason(res, false)}`)
          : (isAr ? 'لم يُحفظ الموعد: لا يوجد اتصال. بياناتك ما زالت هنا — أعد المحاولة.' : 'The appointment was not saved: no connection. Your entries are still here — try again.'));
        return false;
      }
      setFailure(null);
      onSaved(recordId);
      return true;
    } finally {
      setSaving(false);
    }
  };

  const saveReason = requireProject && !data.project_id ? (isAr ? 'اختر مشروع الموعد' : 'Choose the appointment project')
    : pickClient && !picked ? (isAr ? 'اختر العميل أولاً' : 'Pick the client first')
      : !data.appointment_date ? (isAr ? 'اختر تاريخ ووقت الموعد' : 'Pick the appointment date and time')
        : undefined;
  const projectValue = picker.projectName
    ? `${picker.projectName} · ${picker.unitLabels.length > 0 ? picker.unitLabels.join(isAr ? '، ' : ', ') : (isAr ? 'لم تُحدَّد وحدات' : 'No units chosen')}`
    : '';

  return (
    <>
      {/* The Projects & Units browser takes the screen while open; the pop-up comes back as it was (P3.6). */}
      <Overlay
        open={!picker.open}
        onClose={onClose}
        title={isAr ? 'حجز موعد' : 'Book an appointment'}
        primary={{ label: isAr ? 'حفظ الموعد' : 'Save appointment', busy: saving, disabledReason: saveReason, onClick: async () => { await save(); } }}
        secondary={{ label: isAr ? 'إلغاء' : 'Cancel', onClick: () => { if (!saving) onClose(); } }}
        closeBlocked={saving}
      >
        <div className="fu-stack" dir={standardDirection(language)}>
          {failure && (
            <FailureBanner
              message={failure.message}
              attempt={failure.attempt}
              onRetry={async () => { if (!await save()) throw new Error(failure.message); }}
              onClose={() => setFailure(null)}
            />
          )}
          {pickClient && (
            <SearchPicker
              label={isAr ? 'العميل' : 'Client'}
              options={clientOptions}
              value={picked?.id ?? ''}
              onChange={(value) => { const c = clientChoices.get(value); if (c) pickClientRecord(c); }}
              recentKey="quick-appointment-client"
              placeholder={isAr ? 'اكتب اسم العميل أو رقم جواله' : 'Type a client name or phone number'}
              searchPlaceholder={isAr ? 'اكتب اسم العميل أو رقم جواله' : 'Type a client name or phone number'}
            />
          )}
          <PickerTrigger
            label={isAr ? 'المشروع والوحدات' : 'Project & units'}
            value={projectValue}
            placeholder={isAr ? 'اختيار المشروع والوحدات' : 'Choose project & units'}
            open={picker.open}
            onClick={picker.openBrowser}
            icon={<Building2 />}
          />
          {soldNotice && <p className="fu-hint" role="status">{soldNotice}</p>}
          {fields.map((field) => field.type === 'datetime' ? (
            <DateTimePicker
              key={field.id}
              label={isAr ? field.label_ar : field.label_en}
              value={typeof data[field.name] === 'string' ? (data[field.name] as string) : ''}
              onChange={(value) => setField(field.name, value)}
              from="08:00"
              to="23:30"
              step={15}
              confirmLabel={isAr ? 'تأكيد وقت الموعد' : 'Confirm the appointment time'}
              // TODO(BW-3): preselect 19:00 (DEFAULT_VISIT_TIME) once a day is picked, through the shared batch's
              // DateTimePicker `defaultTime`. The current picker has no way to preselect a time.
            />
          ) : (
            <div key={field.id} className="fu-stack">
              <span className="fu-choice__label">{isAr ? field.label_ar : field.label_en}</span>
              <div data-shared-field>
              <DynamicField
                field={field}
                value={data[field.name]}
                onChange={(v) => setField(field.name, v)}
                recordData={data}
                compact
                modelId={apptModel.id}
                recordId={recordId}
                onPatch={(patch) => Object.entries(patch).forEach(([k, v]) => setField(k, v))}
              /></div>
            </div>
          ))}
        </div>
      </Overlay>
      {picker.browser}
    </>
  );
}

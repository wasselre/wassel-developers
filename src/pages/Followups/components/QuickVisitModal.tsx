// Minimal "Record a Visit" form — only the three fields a rep needs when a client
// reports they visited: date, project, and result (the visit rating). Creates a
// `visits` record via saveRecord (which fires the Visit → After-Visit workflow the
// same as the full form), linked back to this follow-up via source_followup_id.

import { useMemo, useState } from 'react';
import { v4 as uuid } from 'uuid';
import { MapPin, Loader2 } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import DynamicField from '@/pages/Records/components/DynamicField';
import ClientSearch, { type PickedToolClient } from '@/pages/Sales/components/ClientSearch';
import { useProjectUnitsPicker, ProjectUnitsSummaryButton } from '@/pages/Records/components/ProjectUnitsPicker';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord, ModelField } from '@/types';
import { riyadhNowWithOffset, withRiyadhOffset } from '@/lib/time/riyadhInput';
import { normalizePhone } from '@/lib/phone';
import { saveRefusalReason } from '@/lib/parties/errors';
import { phoneFieldSlugs, resolveClientLink } from '@/lib/haberchat/normalize';

// Project visited (+ units) is one control (ProjectUnitsSummaryButton → the
// chat's Projects & Units browser, Our Projects only); then date · result (the
// `visit_result` dropdown — Interested / Considering / Not interested / Reserved).
const VISIT_FIELDS = ['scheduled_datetime', 'visit_result'] as const;

interface QuickVisitModalProps {
  clientId: string | null;
  clientName: string | null;
  phone: string | null;
  salesRep: unknown;
  /** Source follow-up to link back to. Null when recorded outside a follow-up
      (e.g. straight from a chat) — no `source_followup_id` is then stamped. */
  followupId: string | null;
  onClose: () => void;
  onSaved?: (visitId: string) => void;
  /** Opened from the Sales Workspace Tools menu, where no client is in context:
   *  show a client search first and require a client before saving. A walk-in who
   *  is not a client yet is entered as «عميل جديد» (name + phone): the client is
   *  created with the visit (owner, 2026-10-20). */
  pickClient?: boolean;
  /** A reported visit must explicitly identify the visited project. */
  requireProject?: boolean;
}

export default function QuickVisitModal({ clientId, clientName, phone, salesRep, followupId, onClose, onSaved, pickClient = false, requireProject = false }: QuickVisitModalProps) {
  const { models, records, saveRecord, addToast, language, currentUserId } = useAppStore();
  const isAr = language === 'ar';
  const visitsModel = models.find((m) => m.name === 'visits');
  const recordId = useMemo(() => uuid(), []);

  const [data, setData] = useState<Record<string, unknown>>(() => {
    const p: Record<string, unknown> = {
      // Riyadh wall clock with its offset: a UTC time showed three hours early in the picker.
      scheduled_datetime: riyadhNowWithOffset(),
      sales_representative: salesRep ?? currentUserId ?? undefined,
    };
    if (followupId) p.source_followup_id = followupId;
    if (clientId) p.client_id = clientId;
    if (clientName) p.name = clientName;
    if (phone) p.phone = phone;
    return p;
  });
  const [saving, setSaving] = useState(false);
  const [picked, setPicked] = useState<PickedToolClient | null>(null);
  // A walk-in who is not a client yet: name + phone; the client is created on save.
  const [newClient, setNewClient] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [createdClientId, setCreatedClientId] = useState<string | null>(null);
  const clientsModel = models.find((m) => m.name === 'clients');
  const newE164 = normalizePhone(newPhone);
  // The number already belongs to a client the rep can see: the visit goes on that client.
  const existingForPhone = useMemo(() => {
    if (!newClient || !newE164 || !clientsModel) return null;
    const list = records[clientsModel.id] ?? [];
    const id = resolveClientLink(newE164, list, phoneFieldSlugs(clientsModel));
    return id ? list.find((r) => r.id === id) ?? null : null;
  }, [newClient, newE164, clientsModel, records]);
  // Tools flow: the chosen client fills the same hidden fields the chat flow
  // prefills (client link, name, phone).
  const pickClientRecord = (c: PickedToolClient) => {
    setPicked(c);
    setData((d) => ({ ...d, client_id: c.id, name: c.name || undefined, phone: c.phone ?? undefined }));
  };

  const fields: ModelField[] = useMemo(() => {
    if (!visitsModel) return [];
    const all = visitsModel.schema.sections.flatMap((s) => s.fields);
    return VISIT_FIELDS.map((slug) => all.find((f) => f.name === slug)).filter((f): f is ModelField => !!f);
  }, [visitsModel]);

  // Project + units are chosen in the chat's Projects & Units browser (pick mode)
  // instead of the plain lookup + unit-card fields.
  const projectField = useMemo(
    () => visitsModel?.schema.sections.flatMap((s) => s.fields).find((f) => f.name === 'project_id'),
    [visitsModel],
  );
  const picker = useProjectUnitsPicker({
    projectLookupModelId: projectField?.lookup_model_id,
    projectValue: data.project_id,
    unitIds: Array.isArray(data.units) ? (data.units as string[]) : [],
    withUnits: true,
    onChange: ({ projectValue, unitIds }) => setData((d) => ({ ...d, project_id: projectValue, units: unitIds })),
  });

  if (!visitsModel) return null;

  const setField = (slug: string, value: unknown) => setData((d) => ({ ...d, [slug]: value }));

  const save = async () => {
    if (requireProject && !data.project_id) {
      addToast(isAr ? 'اختر المشروع الذي تمت زيارته' : 'Choose the project that was visited', 'error');
      return;
    }
    if (pickClient && !newClient && !picked) {
      addToast(isAr ? 'اختر العميل أولاً' : 'Pick the client first', 'error');
      return;
    }
    if (pickClient && newClient && (!newName.trim() || !newE164)) {
      addToast(isAr ? 'اكتب اسم العميل ورقم جواله' : "Enter the client's name and mobile number", 'error');
      return;
    }
    setSaving(true);
    const now = new Date().toISOString();
    let visitData: Record<string, unknown> = data;
    if (pickClient && newClient && clientsModel) {
      // Existing client by phone, else the client this form already created, else a new one.
      let clientId = existingForPhone?.id ?? createdClientId;
      if (!clientId) {
        const id = crypto.randomUUID();
        const res = await saveRecord({ id, model_id: clientsModel.id, created_at: now, updated_at: now, data: {
          client_name: newName.trim(), phone_number: newE164, creation_source: 'walk_in_visit', client_sources: ['walk_in_visit'],
          // No first call: the visit itself creates the after-visit call.
          initial_action: 'none', main_project_id: data.project_id ?? null,
        } }, { expectedVersion: null });
        if (res.status !== 'saved') {
          setSaving(false);
          // A refusal says why in the person's language; the database's own sentence is never shown raw.
          addToast(res.status === 'conflict'
            ? (isAr ? `لم يُنشأ العميل: ${saveRefusalReason(res, true)}` : `The client was not created: ${saveRefusalReason(res, false)}`)
            : (isAr ? 'لم يُنشأ العميل — أعد المحاولة' : 'The client was not created — try again'), 'error');
          return;
        }
        clientId = id;
        setCreatedClientId(id);
      }
      const name = existingForPhone ? String(existingForPhone.data.client_name ?? newName.trim()) : newName.trim();
      visitData = { ...data, client_id: clientId, name, phone: newE164 };
    }
    // A picked time has no offset: it is Riyadh time (2026-10-18).
    const rec: AppRecord = { id: recordId, model_id: visitsModel.id, data: { ...visitData, scheduled_datetime: withRiyadhOffset(visitData.scheduled_datetime) }, created_at: now, updated_at: now };
    const res = await saveRecord(rec, { expectedVersion: null });
    setSaving(false);
    // Only a saved visit exists: a queued or refused save is not reported as recorded.
    if (res.status !== 'saved') {
      addToast(res.status === 'conflict'
        ? (isAr ? `لم تُحفظ الزيارة: ${saveRefusalReason(res, true)}` : `The visit was not saved: ${saveRefusalReason(res, false)}`)
        : (isAr ? 'لم تُحفظ الزيارة — أعد المحاولة' : 'The visit was not saved — try again'), 'error');
      return;
    }
    addToast(pickClient && newClient && !existingForPhone
      ? (isAr ? 'تم إنشاء العميل وتسجيل الزيارة' : 'Client created and visit recorded')
      : (isAr ? 'تم تسجيل الزيارة' : 'Visit recorded'), 'success');
    onSaved?.(recordId);
    onClose();
  };

  return (
    <>
    {!picker.open && (
    <Modal open onClose={onClose} title={isAr ? 'تسجيل زيارة' : 'Record a visit'} maxWidth="max-w-lg">
      <div className="space-y-4">
        {pickClient && (
          <div>
            <label className="mb-1 block text-xs font-semibold text-charcoal/60">{isAr ? 'العميل' : 'Client'}</label>
            <div className="mb-2 flex rounded-lg bg-cream/60 p-1 text-sm" role="tablist">
              {[false, true].map((isNew) => (
                <button key={String(isNew)} type="button" role="tab" aria-selected={newClient === isNew} onClick={() => setNewClient(isNew)}
                  className={`flex-1 rounded-md py-1.5 font-medium transition-colors ${newClient === isNew ? 'bg-white text-copper shadow-xs' : 'text-charcoal/60 hover:text-charcoal'}`}>
                  {isNew ? (isAr ? 'عميل جديد' : 'New client') : (isAr ? 'عميل موجود' : 'Existing client')}
                </button>
              ))}
            </div>
            {newClient ? (
              <div className="space-y-2">
                <input aria-label={isAr ? 'اسم العميل' : 'Client name'} placeholder={isAr ? 'اسم العميل' : 'Client name'} value={newName}
                  onChange={(e) => setNewName(e.target.value)} className="form-input w-full" disabled={!!createdClientId} />
                <input aria-label={isAr ? 'رقم الجوال' : 'Mobile number'} placeholder="05xxxxxxxx" dir="ltr" type="tel" value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)} className="form-input w-full" disabled={!!createdClientId} />
                {existingForPhone ? (
                  <p className="text-xs font-semibold text-copper">{isAr
                    ? `هذا الرقم لعميل موجود: ${String(existingForPhone.data.client_name ?? '')} — ستُسجَّل الزيارة عليه.`
                    : `This number belongs to an existing client: ${String(existingForPhone.data.client_name ?? '')} — the visit is recorded on them.`}</p>
                ) : (
                  <p className="text-xs text-charcoal/55">{isAr
                    ? 'يُنشأ العميل مع الزيارة، بلا مكالمة أولى: الزيارة نفسها تُنشئ مكالمة ما بعد الزيارة.'
                    : 'The client is created with the visit, with no first call: the visit creates the after-visit call.'}</p>
                )}
              </div>
            ) : picked ? (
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
              modelId={visitsModel.id}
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
            {saving ? <Loader2 size={15} className="animate-spin" /> : <MapPin size={15} />}
            {isAr ? 'حفظ الزيارة' : 'Save visit'}
          </button>
        </div>
      </div>
    </Modal>
    )}
    {picker.browser}
    </>
  );
}

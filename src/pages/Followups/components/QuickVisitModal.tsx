// Minimal "Record a Visit" form — only the three fields a rep needs when a client
// reports they visited: date, project, and result (the visit rating). Creates a
// `visits` record via saveRecord (which fires the Visit → After-Visit workflow the
// same as the full form), linked back to this follow-up via source_followup_id.
//
// Drawn with the design standard (L5, P3): a bottom sheet on a phone, a centred card on a computer, one main
// button «حفظ الزيارة», «إلغاء» beside it, errors under their box or in a banner inside the pop-up.

import { useMemo, useState } from 'react';
import { v4 as uuid } from 'uuid';
import { Building2 } from 'lucide-react';
import DynamicField from '@/pages/Records/components/DynamicField';
import { useProjectUnitsPicker } from '@/pages/Records/components/ProjectUnitsPicker';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord, ModelField } from '@/types';
import { riyadhNowWithOffset, withRiyadhOffset } from '@/lib/time/riyadhInput';
import { normalizePhone, splitPhone } from '@/lib/phone';
import { saveRefusalReason } from '@/lib/parties/errors';
import { blocking, saveColleagueVisit, useNumberAnswer, type BlockingClient } from '@/lib/appSales/colleagueClient';
import { COLLEAGUE_TEXT, ColleagueClientNote } from '@/pages/Sales/components/ColleagueClientNote';
import { HeardAboutQuestion, heardAboutMissing, saveNamedCampaign, useHeardAboutField, useSourceRule } from '@/pages/Sales/components/HeardAboutQuestion';
import { LinkedNumberNote } from '@/pages/Sales/components/LinkedPersonNote';
import { HEARD_ABOUT_FIELD } from '@/lib/clientSource';
import { phoneFieldSlugs, resolveClientLink } from '@/lib/haberchat/normalize';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { ChoiceCards, PhoneField, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PickerTrigger } from '@/components/ui/standard/PickerPanel';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { phone as formatPhone } from '@/components/ui/standard/format';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';

// Project visited (+ units) is one control (the chat's Projects & Units browser, Our Projects only); then
// date · result (the `visit_result` choices — Interested / Considering / Not interested / Reserved).
const VISIT_FIELDS = ['scheduled_datetime', 'visit_result'] as const;
/** Up to seven choices are buttons; more open a search picker (P4.1, P4.2). */
const MAX_BUTTONS = 7;

const TEXT = {
  ar: {
    title: 'تسجيل زيارة',
    client: 'العميل',
    existing: 'عميل موجود',
    newClient: 'عميل جديد',
    clientSearch: 'اكتب اسم العميل أو رقم جواله',
    unnamed: 'عميل بلا اسم',
    pickClient: 'اختر العميل أولاً',
    clientName: 'اسم العميل',
    clientNameError: 'اكتب اسم العميل',
    mobile: 'رقم الجوال',
    mobileError: 'اكتب رقم جوال العميل',
    existingFor: (name: string) => <>هذا الرقم لعميل موجود: <bdi>{name}</bdi> — ستُسجَّل الزيارة عليه.</>,
    createdWith: 'يُنشأ العميل مع الزيارة، بلا مكالمة أولى: الزيارة نفسها تُنشئ مكالمة ما بعد الزيارة.',
    project: 'المشروع والوحدات',
    chooseProject: 'اختيار المشروع والوحدات',
    noUnits: 'لم تُحدَّد وحدات',
    projectRequired: 'اختر المشروع الذي تمت زيارته',
    save: 'حفظ الزيارة',
    confirmTime: 'تأكيد وقت الزيارة',
    cancel: 'إلغاء',
    clientRefused: (reason: string) => `لم يُنشأ العميل: ${reason}`,
    clientQueued: 'لم يُنشأ العميل — أعد المحاولة',
    visitRefused: (reason: string) => `لم تُحفظ الزيارة: ${reason}`,
    visitQueued: 'لم تُحفظ الزيارة — أعد المحاولة',
    createdAndRecorded: 'تم إنشاء العميل وتسجيل الزيارة',
    recorded: 'تم تسجيل الزيارة',
  },
  en: {
    title: 'Record a visit',
    client: 'Client',
    existing: 'Existing client',
    newClient: 'New client',
    clientSearch: 'Type a client name or phone number',
    unnamed: 'Unnamed client',
    pickClient: 'Pick the client first',
    clientName: 'Client name',
    clientNameError: "Enter the client's name",
    mobile: 'Mobile number',
    mobileError: "Enter the client's mobile number",
    existingFor: (name: string) => <>This number belongs to an existing client: <bdi>{name}</bdi> — the visit is recorded on them.</>,
    createdWith: 'The client is created with the visit, with no first call: the visit creates the after-visit call.',
    project: 'Project & units',
    chooseProject: 'Choose project & units',
    noUnits: 'No units chosen',
    projectRequired: 'Choose the project that was visited',
    save: 'Save visit',
    confirmTime: 'Confirm visit time',
    cancel: 'Cancel',
    clientRefused: (reason: string) => `The client was not created: ${reason}`,
    clientQueued: 'The client was not created — try again',
    visitRefused: (reason: string) => `The visit was not saved: ${reason}`,
    visitQueued: 'The visit was not saved — try again',
    createdAndRecorded: 'Client created and visit recorded',
    recorded: 'Visit recorded',
  },
} as const;

/** A client chosen in the Tools flow. */
interface PickedClient {
  id: string;
  name: string;
  phone: string | null;
}

/** The number as the old box read it: at least seven digits typed after the country code (trunk 0 included). */
function walkInPhone(value: string) {
  return splitPhone(value).rest.replace(/\D/g, '').length >= 7 ? normalizePhone(value) : null;
}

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
  /** Opened from «عميل جديد» on a number that is with a colleague: the visit goes on that client and the owner is told. */
  colleague?: { client: BlockingClient; phone: string; project?: string };
}

export default function QuickVisitModal({ clientId, clientName, phone, salesRep, followupId, onClose, onSaved, pickClient = false, requireProject = false, colleague }: QuickVisitModalProps) {
  const { models, records, saveRecord, addToast, currentUserId } = useAppStore();
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const t = TEXT[language];
  const visitsModel = models.find((m) => m.name === 'visits');
  const recordId = useMemo(() => uuid(), []);
  // A walk-in client keeps one id across retries, so a retried save never makes a second client.
  const walkInId = useMemo(() => crypto.randomUUID(), []);
  const form = useStandardForm();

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
    if (colleague?.project) {
      // «عميل جديد» names an All Projects entry; a company whose visits look up Our Projects needs the entry that links to it.
      const our = models.find((m) => m.name === 'our_projects');
      const lookup = visitsModel?.schema.sections.flatMap((s) => s.fields).find((field) => field.name === 'project_id')?.lookup_model_id;
      p.project_id = our && lookup === our.id
        ? (records[our.id] ?? []).find((r) => [r.data.project].flat()[0] === colleague.project)?.id
        : colleague.project;
    }
    return p;
  });
  const [saving, setSaving] = useState(false);
  const [picked, setPicked] = useState<PickedClient | null>(null);
  const [clientError, setClientError] = useState<string>();
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  // A walk-in who is not a client yet: name + phone; the client is created on save.
  const [newClient, setNewClient] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [heardAbout, setHeardAbout] = useState('');
  // Required when the company says so (Sales settings, clients.source_rule); asked only of a new client.
  const sourceRule = useSourceRule();
  const [heardError, setHeardError] = useState(false);
  const [heardCampaign, setHeardCampaign] = useState('');
  const [createdClientId, setCreatedClientId] = useState<string | null>(null);
  const clientsModel = models.find((m) => m.name === 'clients');
  const heardAboutField = useHeardAboutField(clientsModel);
  const newE164 = walkInPhone(newPhone);
  const phoneSlugs = useMemo(() => phoneFieldSlugs(clientsModel ?? null), [clientsModel]);
  // The number already belongs to a client the rep can see: the visit goes on that client.
  const existingForPhone = useMemo(() => {
    if (!newClient || !newE164 || !clientsModel) return null;
    const list = records[clientsModel.id] ?? [];
    const id = resolveClientLink(newE164, list, phoneFieldSlugs(clientsModel));
    return id ? list.find((r) => r.id === id) ?? null : null;
  }, [newClient, newE164, clientsModel, records]);

  // A number this person can't open: with a colleague, without an owner, or retired. The server says which, and the
  // visit is logged on that client instead of making a second one.
  const lookedUp = useNumberAnswer(newPhone, pickClient && newClient && !existingForPhone && !createdClientId);
  const taken = colleague?.client ?? blocking(lookedUp);
  const takenPhone = colleague?.phone ?? newE164;

  // Tools flow: the clients the person can see (the store is RLS-scoped), found by name or any phone number.
  // The phone under each name is isolated left-to-right so «050 000 0001» never reverses in Arabic (B6.6).
  const { clientChoices, clientOptions } = useMemo(() => {
    const choices = new Map<string, PickedClient>();
    const options: SearchOption[] = [];
    if (!pickClient || !clientsModel) return { clientChoices: choices, clientOptions: options };
    for (const r of records[clientsModel.id] ?? []) {
      const d = r.data as Record<string, unknown>;
      const numbers = phoneSlugs.map((s) => d[s]).filter((v): v is string => typeof v === 'string' && v.trim() !== '');
      const choice = { id: r.id, name: typeof d.client_name === 'string' ? d.client_name : '', phone: numbers[0] ?? null };
      choices.set(r.id, choice);
      options.push({ value: r.id, label: choice.name || t.unnamed, description: choice.phone ? `\u2066${formatPhone(choice.phone)}\u2069` : undefined, keywords: numbers.join(' ') });
    }
    return { clientChoices: choices, clientOptions: options };
  }, [pickClient, clientsModel, records, phoneSlugs, t.unnamed]);

  // The chosen client fills the same hidden fields the chat flow prefills (client link, name, phone).
  const pickClientRecord = (c: PickedClient) => {
    setPicked(c);
    setClientError(undefined);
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
  const fail = (message: string) => setFailure((current) => ({ message, attempt: (current?.attempt ?? 0) + 1 }));

  /** The visit of a client who is with a colleague: one call logs it and tells the owner. */
  const saveOnColleague = async (): Promise<boolean> => {
    if (!taken || taken.state === 'retired' || !takenPhone || !data.project_id) return false;
    setSaving(true);
    try {
      const result = await saveColleagueVisit(recordId, takenPhone, {
        scheduled_datetime: withRiyadhOffset(data.scheduled_datetime), project_id: data.project_id, units: data.units, visit_result: data.visit_result,
      });
      setFailure(null);
      addToast(COLLEAGUE_TEXT[language].told[result.told ?? 'none'], 'success');
      onSaved?.(recordId);
      onClose();
      return true;
    } catch (e) {
      fail(t.visitRefused(saveRefusalReason({ message: e instanceof Error ? e.message : String(e) }, isAr)));
      return false;
    } finally {
      setSaving(false);
    }
  };

  /** True when the visit was saved; false when a box or the save stopped it (the pop-up stays). */
  const save = async (): Promise<boolean> => {
    if (saving) return false;
    if (taken) return saveOnColleague();
    if (requireProject && !data.project_id) return false;
    const missingClient = pickClient && !newClient && !picked;
    setClientError(missingClient ? t.pickClient : undefined);
    // Every box shows its error at once (the new client's name and mobile); the first is focused.
    const boxesValid = form.check();
    const heardMissing = pickClient && newClient && !existingForPhone && !createdClientId && heardAboutMissing(sourceRule, heardAboutField, heardAbout);
    setHeardError(heardMissing);
    if (missingClient || !boxesValid || heardMissing) return false;
    if (pickClient && newClient && (!newName.trim() || !newE164)) return false;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      let visitData: Record<string, unknown> = data;
      if (pickClient && newClient && clientsModel) {
        // Existing client by phone, else the client this form already created, else a new one.
        let linkedId = existingForPhone?.id ?? createdClientId;
        if (!linkedId) {
          const id = walkInId;
          const res = await saveRecord({ id, model_id: clientsModel.id, created_at: now, updated_at: now, data: {
            client_name: newName.trim(), phone_number: newE164, creation_source: 'walk_in_visit', client_sources: ['walk_in_visit'],
            // No first call: the visit itself creates the after-visit call.
            initial_action: 'none', main_project_id: data.project_id ?? null,
            // What the client said; how they were added stays the visit.
            ...(heardAboutField && heardAbout ? { [HEARD_ABOUT_FIELD]: heardAbout } : {}),
          } }, { expectedVersion: null });
          if (res.status !== 'saved') {
            // A refusal says why in the person's language; the database's own sentence is never shown raw.
            fail(res.status === 'conflict' ? t.clientRefused(saveRefusalReason(res, isAr)) : t.clientQueued);
            return false;
          }
          linkedId = id;
          setCreatedClientId(id);
          void saveNamedCampaign(id, heardAbout, heardCampaign);
        }
        const name = existingForPhone ? String(existingForPhone.data.client_name ?? newName.trim()) : newName.trim();
        visitData = { ...data, client_id: linkedId, name, phone: newE164 };
      }
      // A picked time has no offset: it is Riyadh time (2026-10-18).
      const rec: AppRecord = { id: recordId, model_id: visitsModel.id, data: { ...visitData, scheduled_datetime: withRiyadhOffset(visitData.scheduled_datetime) }, created_at: now, updated_at: now };
      const res = await saveRecord(rec, { expectedVersion: null });
      // Only a saved visit exists: a queued or refused save is not reported as recorded.
      if (res.status !== 'saved') {
        fail(res.status === 'conflict' ? t.visitRefused(saveRefusalReason(res, isAr)) : t.visitQueued);
        return false;
      }
      setFailure(null);
      // The pop-up closes, so the result is said where the person returns.
      addToast(pickClient && newClient && !existingForPhone ? t.createdAndRecorded : t.recorded, 'success');
      onSaved?.(recordId);
      onClose();
      return true;
    } finally {
      setSaving(false);
    }
  };

  const projectName = picker.projectName;
  const projectValue = projectName
    ? `${projectName} · ${picker.unitLabels.length > 0 ? picker.unitLabels.join(isAr ? '، ' : ', ') : t.noUnits}`
    : '';

  const renderField = (field: ModelField) => {
    const label = isAr ? field.label_ar : field.label_en;
    if (field.type === 'datetime') {
      return (
        <DateTimePicker
          key={field.id}
          label={label}
          value={typeof data[field.name] === 'string' ? (data[field.name] as string) : ''}
          onChange={(value) => setField(field.name, value)}
          // A reported visit has already happened, usually today.
          allowPast
          from="06:00"
          to="23:45"
          step={15}
          confirmLabel={t.confirmTime}
        />
      );
    }
    if (field.type === 'dropdown' && field.options?.length) {
      const options = field.options.map((o) => ({ value: o.value, label: isAr ? o.label_ar : o.label_en }));
      const value = typeof data[field.name] === 'string' ? (data[field.name] as string) : '';
      return options.length > MAX_BUTTONS ? (
        <SearchPicker key={field.id} label={label} options={options} value={value} onChange={(next) => setField(field.name, next)} recentKey={`quick-visit-${field.name}`} />
      ) : (
        <div key={field.id} className="flex flex-col gap-2">
          <span className="text-base font-bold text-brand-shade">{label}</span>
          <ChoiceButtons label={label} options={options} value={value} onChange={(next) => setField(field.name, next)} />
        </div>
      );
    }
    // A company that changed the field's type keeps its own box.
    return (
      <div key={field.id} className="flex flex-col gap-2">
        <span className="text-base font-bold text-brand-shade">{label}</span>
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
    );
  };

  return (
    <>
      {/* The Projects & Units browser takes the screen while open; the pop-up comes back as it was (P3.6). */}
      <Overlay
        open={!picker.open}
        onClose={onClose}
        title={t.title}
        primary={{
          label: taken?.state === 'colleague' ? COLLEAGUE_TEXT[language].notifyOwner : taken?.state === 'no_owner' ? COLLEAGUE_TEXT[language].notifyManager : t.save,
          busy: saving,
          disabledReason: taken?.state === 'retired' ? COLLEAGUE_TEXT[language].retiredNext
            : (requireProject || taken) && !data.project_id ? t.projectRequired : undefined,
          onClick: async () => { await save(); },
        }}
        secondary={{ label: t.cancel, onClick: () => { if (!saving) onClose(); } }}
        closeBlocked={saving}
      >
        <StandardForm form={form} className="flex flex-col gap-4" onSubmit={() => { void save(); }}>
          <div className="flex flex-col gap-4" dir={standardDirection(language)}>
            {failure && (
              <FailureBanner
                message={failure.message}
                attempt={failure.attempt}
                onRetry={async () => { if (!await save()) throw new Error(failure.message); }}
                onClose={() => setFailure(null)}
              />
            )}
            {colleague && <ColleagueClientNote client={colleague.client} />}
            {pickClient && (
              <div className="flex flex-col gap-3">
                <ChoiceCards
                  label={t.client}
                  options={[{ value: 'existing', label: t.existing }, { value: 'new', label: t.newClient }]}
                  value={newClient ? 'new' : 'existing'}
                  onChange={(value) => { setNewClient(value === 'new'); setClientError(undefined); }}
                />
                {newClient ? (
                  <>
                    {/* A registered client keeps their own name: nothing to type. */}
                    {!taken && (
                      <TextField
                        label={t.clientName}
                        value={newName}
                        onChange={setNewName}
                        validate={(value) => (value.trim() ? undefined : t.clientNameError)}
                        disabled={!!createdClientId}
                        required
                      />
                    )}
                    <PhoneField
                      label={t.mobile}
                      value={newPhone}
                      onChange={setNewPhone}
                      validate={(value) => (walkInPhone(value) ? undefined : t.mobileError)}
                      disabled={!!createdClientId}
                      required
                    />
                    {!taken && lookedUp?.linked && <LinkedNumberNote people={lookedUp.linked_to ?? []} />}
                    {taken ? <ColleagueClientNote client={taken} /> : (
                      <p className={`text-base ${existingForPhone ? 'font-bold text-brand-shade' : 'text-brand-earth'}`}>
                        {existingForPhone ? t.existingFor(String(existingForPhone.data.client_name ?? '')) : t.createdWith}
                      </p>
                    )}
                    {/* Asked only of a client this visit creates. */}
                    {!taken && !existingForPhone && (
                      <HeardAboutQuestion clientsModel={clientsModel} value={heardAbout} onChange={(v) => { setHeardAbout(v); setHeardError(false); }} disabled={!!createdClientId}
                        rule={sourceRule} showError={heardError} campaign={heardCampaign} onCampaign={setHeardCampaign} projectId={typeof data.project_id === 'string' ? data.project_id : null} />
                    )}
                  </>
                ) : (
                  <div className="flex flex-col gap-1">
                    <SearchPicker
                      label={t.client}
                      options={clientOptions}
                      value={picked?.id ?? ''}
                      onChange={(value) => { const c = clientChoices.get(value); if (c) pickClientRecord(c); }}
                      recentKey="quick-visit-client"
                      placeholder={t.clientSearch}
                      searchPlaceholder={t.clientSearch}
                    />
                    {clientError && <p className="standard-field__error" role="alert">{clientError}</p>}
                  </div>
                )}
              </div>
            )}
            <PickerTrigger
              label={t.project}
              value={projectValue}
              placeholder={t.chooseProject}
              open={picker.open}
              onClick={picker.openBrowser}
              icon={<Building2 />}
            />
            {fields.map(renderField)}
          </div>
        </StandardForm>
      </Overlay>
      {picker.browser}
    </>
  );
}

// Drawn with the design standard (L5, P3, P2): a bottom sheet on a phone, a centred card on a computer, one main
// button «حفظ المتابعة», refusals in a banner inside the pop-up.
//
// «متابعة جديدة» from the client page (DB-BW-5): only what a person decides — the type, when, who and a note.
// The client, its phone and the status (open) are filled in and hidden; the record's internal fields stay in the
// full record form. Saved through saveRecord, like the full form, so the follow-up workflows run the same way.
// Escape first closes an open picker (the standard pickers take it), and closing a changed form asks first (DB-BW-6).

import { useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuid } from 'uuid';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { RIYADH_TZ_OFFSET_HOURS } from '@/lib/dateFormat';
import { filterEligibleAssignees } from '@/lib/assigneeEligibility';
import { saveRefusalReason } from '@/lib/parties/errors';
import { useAutoFill } from '@/pages/Records/hooks/useAutoFill';
import { useAutoLink } from '@/pages/Records/hooks/useAutoLink';
import { findDuplicateRecord } from '@/pages/Records/utils/findDuplicateRecord';
import { useAppStore } from '@/stores/appStore';
import type { AppModel, AppRecord, ModelField, User } from '@/types';
import '../followups.css';
import './QuickFollowupModal.css';

/** The follow-up fields this form shows, by their names in the follow-ups model. */
export const QUICK_FOLLOWUP_FIELDS = { type: 'followup_type', when: 'scheduled_datetime', who: 'sales_rep', note: 'notes' } as const;

/** Working hours for the suggested time (Riyadh wall clock); the picker offers the same span. */
const DAY_START = '10:00';
const DAY_END = '21:00';
const PICKER_FROM = '08:00';
const PICKER_TO = '22:00';
/** Friday is the weekly day off; every other day is a working day. */
const DAY_OFF = 5;

const pad = (n: number) => String(n).padStart(2, '0');
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/**
 * The next working slot, as the picker's wall-clock value "YYYY-MM-DDTHH:mm" in Riyadh time: at least an hour from
 * now, on the half hour, between 10:00 and 21:00, never on a Friday. Past 21:00 (or on a Friday) it is the next
 * working day at 10:00.
 */
export function nextWorkingSlot(now: Date = new Date()): string {
  const wall = new Date(now.getTime() + RIYADH_TZ_OFFSET_HOURS * 3600_000);
  let minutes = wall.getUTCHours() * 60 + wall.getUTCMinutes() + 60;
  minutes = Math.ceil(minutes / 30) * 30;
  const day = new Date(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate()));
  if (minutes < minutesOf(DAY_START)) minutes = minutesOf(DAY_START);
  if (minutes > minutesOf(DAY_END) || day.getUTCDay() === DAY_OFF) {
    day.setUTCDate(day.getUTCDate() + 1);
    minutes = minutesOf(DAY_START);
  }
  while (day.getUTCDay() === DAY_OFF) day.setUTCDate(day.getUTCDate() + 1);
  const date = `${day.getUTCFullYear()}-${pad(day.getUTCMonth() + 1)}-${pad(day.getUTCDate())}`;
  return `${date}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** What the new follow-up starts with: the client, its phone, open, the client's owner and the next working slot. */
export function quickFollowupDefaults(input: {
  model: AppModel;
  clientSlug: string | null;
  clientId: string;
  phone: string | null;
  salesRep: string | null;
  now?: Date;
}): Record<string, unknown> {
  const fields = input.model.schema.sections.flatMap((s) => s.fields);
  const has = (name: string) => fields.some((f) => f.name === name);
  const data: Record<string, unknown> = {};
  if (input.clientSlug) data[input.clientSlug] = input.clientId;
  if (input.phone) data.phone_number = input.phone;
  // The database reads a missing status as open (COALESCE(NULLIF(data->>'followup_status', ''), 'open')); say it.
  data.followup_status = 'open';
  if (input.salesRep && has(QUICK_FOLLOWUP_FIELDS.who)) data[QUICK_FOLLOWUP_FIELDS.who] = input.salesRep;
  if (has(QUICK_FOLLOWUP_FIELDS.when)) data[QUICK_FOLLOWUP_FIELDS.when] = nextWorkingSlot(input.now);
  return data;
}

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);
}

/** The first required field of this form that is still empty, or null. */
export function missingQuickFollowupField(fields: ModelField[], data: Record<string, unknown>): ModelField | null {
  return fields.find((f) => f.required && isEmpty(data[f.name])) ?? null;
}

/** Whether the form differs from what it opened with (so closing it would lose something). */
export function quickFollowupChanged(initial: Record<string, unknown>, data: Record<string, unknown>): boolean {
  const keys = new Set([...Object.keys(initial), ...Object.keys(data)]);
  for (const key of keys) {
    const a = initial[key];
    const b = data[key];
    if (isEmpty(a) && isEmpty(b)) continue;
    if (JSON.stringify(a) !== JSON.stringify(b)) return true;
  }
  return false;
}

interface QuickFollowupModalProps {
  /** The follow-ups model's field that links to the client. */
  clientSlug: string | null;
  clientId: string;
  clientName: string | null;
  phone: string | null;
  /** The client's owner (or the person adding it): the rep it starts with. */
  salesRep: string | null;
  onClose: () => void;
  onSaved: (followupId: string, status: 'saved' | 'queued') => void;
}

const TEXT = {
  ar: {
    title: (name: string) => (name ? `متابعة جديدة · ${name}` : 'متابعة جديدة'),
    save: 'حفظ المتابعة',
    cancel: 'إلغاء',
    pick: (label: string) => `اختر ${label}`,
    nobody: 'بدون مسؤول',
    whoSearch: 'اسم الزميل أو بريده',
    confirmWhen: 'تأكيد موعد المتابعة',
    required: '* حقل مطلوب',
    askTitle: 'لم تُحفظ المتابعة بعد.',
    askBody: 'إن أغلقت الآن يضيع ما اخترته وكتبته.',
    discard: 'إغلاق دون حفظ',
    keep: 'متابعة التعديل',
    duplicate: (label: string, value: string) => `لم تُحفظ المتابعة: توجد متابعة بنفس «${label}» (${value}). افتحها من قائمة المتابعات أو غيّر القيمة.`,
    refused: (reason: string) => `لم تُحفظ المتابعة: ${reason}`,
    offline: 'لم تُحفظ المتابعة: لا يوجد اتصال. ما اخترته ما زال هنا؛ أعد المحاولة.',
  },
  en: {
    title: (name: string) => (name ? `New follow-up · ${name}` : 'New follow-up'),
    save: 'Save follow-up',
    cancel: 'Cancel',
    pick: (label: string) => `Choose ${label}`,
    nobody: 'No one',
    whoSearch: 'Name or email',
    confirmWhen: 'Confirm the follow-up time',
    required: '* Required',
    askTitle: 'The follow-up is not saved yet.',
    askBody: 'If you close now, what you chose and typed is lost.',
    discard: 'Close without saving',
    keep: 'Keep editing',
    duplicate: (label: string, value: string) => `The follow-up was not saved: one with the same “${label}” (${value}) exists. Open it from the follow-ups list or change the value.`,
    refused: (reason: string) => `The follow-up was not saved: ${reason}`,
    offline: 'The follow-up was not saved: no connection. What you chose is still here; try again.',
  },
} as const;

export default function QuickFollowupModal({ clientSlug, clientId, clientName, phone, salesRep, onClose, onSaved }: QuickFollowupModalProps) {
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const users = useAppStore((s) => s.users);
  const saveRecord = useAppStore((s) => s.saveRecord);
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const text = TEXT[language];
  const model = models.find((m) => m.name === 'followups');
  const recordId = useMemo(() => uuid(), []);
  const initial = useMemo(
    () => (model ? quickFollowupDefaults({ model, clientSlug, clientId, phone, salesRep }) : {}),
    // Worked out once, when the pop-up opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [data, setData] = useState<Record<string, unknown>>(initial);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const fail = (message: string) => setFailure((current) => ({ message, attempt: (current?.attempt ?? 0) + 1 }));
  // The question takes focus when it appears, so Enter or Space keeps editing.
  useEffect(() => {
    if (asking) keepRef.current?.focus({ preventScroll: false });
  }, [asking]);

  // The same auto-link and auto-fill the full record form runs, so the saved follow-up carries the same values.
  useAutoLink({ model, formData: data, setFormData: setData });
  useAutoFill({ model, formData: data, setFormData: setData });

  const fieldOf = (name: string) => model?.schema.sections.flatMap((s) => s.fields).find((f) => f.name === name) ?? null;
  const typeField = fieldOf(QUICK_FOLLOWUP_FIELDS.type);
  const whenField = fieldOf(QUICK_FOLLOWUP_FIELDS.when);
  const whoField = fieldOf(QUICK_FOLLOWUP_FIELDS.who);
  const noteField = fieldOf(QUICK_FOLLOWUP_FIELDS.note);
  const shown = [typeField, whenField, whoField, noteField].filter((f): f is ModelField => !!f);

  const whoOptions: SearchOption[] = useMemo(() => {
    if (!whoField) return [];
    const eligible: User[] = whoField.type === 'assignee' ? filterEligibleAssignees(whoField, users) : users.filter((u) => u.is_active);
    return [
      ...(whoField.required ? [] : [{ value: '', label: text.nobody }]),
      ...eligible.map((u) => ({ value: u.id, label: (isAr ? u.name_ar : u.name_en) || u.email, description: u.email, keywords: `${u.name_ar} ${u.name_en} ${u.email}` })),
    ];
  }, [whoField, users, isAr, text.nobody]);

  if (!model) return null;

  const labelOf = (field: ModelField) => {
    const label = (isAr ? field.label_ar : field.label_en) || field.label_en || field.label_ar || field.name;
    return field.required ? `${label} *` : label;
  };
  const plainLabel = (field: ModelField) => (isAr ? field.label_ar : field.label_en) || field.label_en || field.label_ar || field.name;
  const setField = (name: string, value: unknown) => {
    setData((d) => ({ ...d, [name]: value }));
    setAsking(false);
  };

  const changed = quickFollowupChanged(initial, data);
  /** Escape, the close button and «إلغاء»: a changed form asks first; never drops what was typed silently. */
  const requestClose = () => {
    if (saving) return;
    if (asking) {
      setAsking(false);
      return;
    }
    if (!changed) {
      onClose();
      return;
    }
    setAsking(true);
  };

  const missing = missingQuickFollowupField(shown, data);
  const saveReason = missing ? text.pick(plainLabel(missing)) : undefined;

  /** True when the follow-up was saved (or kept to sync); false when the pop-up stays with the reason. */
  const save = async (): Promise<boolean> => {
    if (saving || missing) return false;
    const duplicate = findDuplicateRecord(model, data, records[model.id] ?? []);
    if (duplicate) {
      fail(text.duplicate(plainLabel(duplicate.field), duplicate.existingValue));
      return false;
    }
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const record: AppRecord = { id: recordId, model_id: model.id, data, created_at: now, updated_at: now };
      const result = await saveRecord(record, { expectedVersion: null });
      if (result.status === 'conflict') {
        fail(text.refused(saveRefusalReason(result, isAr)));
        return false;
      }
      setFailure(null);
      // 'queued' is kept on this device and syncs later, as the full record form treats it.
      onSaved(recordId, result.status === 'queued' ? 'queued' : 'saved');
      return true;
    } catch {
      fail(text.offline);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const typeValue = Array.isArray(data[QUICK_FOLLOWUP_FIELDS.type])
    ? String((data[QUICK_FOLLOWUP_FIELDS.type] as unknown[])[0] ?? '')
    : typeof data[QUICK_FOLLOWUP_FIELDS.type] === 'string' ? (data[QUICK_FOLLOWUP_FIELDS.type] as string) : '';
  const setType = (value: string) => {
    if (!typeField) return;
    // A section selector and a multi-select hold a list; a follow-up has one type.
    setField(typeField.name, typeField.type === 'multiselect' || typeField.type === 'section_selector' ? (value ? [value] : []) : value);
  };
  const typeOptions = (typeField?.options ?? []).map((o) => ({ value: o.value, label: (isAr ? o.label_ar : o.label_en) || o.label_en || o.label_ar || o.value }));
  const whenValue = typeof data[QUICK_FOLLOWUP_FIELDS.when] === 'string' ? (data[QUICK_FOLLOWUP_FIELDS.when] as string) : '';

  return (
    <Overlay
      open
      onClose={requestClose}
      title={text.title(clientName ?? '')}
      primary={{ label: text.save, busy: saving, disabledReason: saveReason, onClick: async () => { await save(); } }}
      secondary={{ label: text.cancel, onClick: requestClose }}
      closeBlocked={saving}
    >
      <div className="fu-stack" dir={standardDirection(language)} data-quick-followup>
        {asking && (
          <div className="quick-followup__ask" role="alertdialog" aria-labelledby="quick-followup-ask" data-quick-followup-ask>
            <p id="quick-followup-ask"><strong>{text.askTitle}</strong> {text.askBody}</p>
            <div className="quick-followup__ask-actions">
              <Button tone="secondary" ref={keepRef} onClick={() => setAsking(false)}>{text.keep}</Button>
              <Button tone="danger" onClick={onClose}>{text.discard}</Button>
            </div>
          </div>
        )}
        {failure && (
          <FailureBanner
            message={failure.message}
            attempt={failure.attempt}
            onRetry={async () => { if (!await save()) throw new Error(failure.message); }}
            onClose={() => setFailure(null)}
          />
        )}
        {shown.some((f) => f.required) && <p className="quick-followup__required">{text.required}</p>}
        {typeField && (typeOptions.length > 0 && typeOptions.length <= 7 ? (
          <ChoiceButtons label={labelOf(typeField)} options={typeOptions} value={typeValue} onChange={setType} />
        ) : (
          <SearchPicker
            label={labelOf(typeField)}
            options={typeOptions}
            value={typeValue}
            onChange={setType}
            recentKey="quick-followup-type"
            placeholder={text.pick(plainLabel(typeField))}
            searchPlaceholder={text.pick(plainLabel(typeField))}
          />
        ))}
        {whenField && (
          <DateTimePicker
            label={labelOf(whenField)}
            value={whenValue}
            onChange={(value) => setField(whenField.name, value)}
            from={PICKER_FROM}
            to={PICKER_TO}
            step={15}
            defaultTime={whenValue.slice(11, 16) || DAY_START}
            confirmLabel={text.confirmWhen}
          />
        )}
        {whoField && (
          <SearchPicker
            label={labelOf(whoField)}
            options={whoOptions}
            value={typeof data[whoField.name] === 'string' ? (data[whoField.name] as string) : ''}
            onChange={(value) => setField(whoField.name, value || undefined)}
            recentKey={`record-assignee-${whoField.id}`}
            placeholder={text.pick(plainLabel(whoField))}
            searchPlaceholder={text.whoSearch}
          />
        )}
        {noteField && (
          <TextField
            label={plainLabel(noteField)}
            required={!!noteField.required}
            textarea
            rows={3}
            value={typeof data[noteField.name] === 'string' ? (data[noteField.name] as string) : ''}
            onChange={(value) => setField(noteField.name, value)}
          />
        )}
      </div>
    </Overlay>
  );
}

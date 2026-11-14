// Drawn with the design standard (L5, P3, P2): a bottom sheet on a phone, a centred card on a computer, one main
// button «حفظ المتابعة», refusals in a banner inside the pop-up.
//
// «متابعة جديدة» from the client page (DB-BW-5): only what a person decides — the type, when and who. There is no
// note box: the follow-ups record type has no note field (only outcome_notes, which holds the result; owner
// question OD-4). The client, its phone and the status (open) are filled in and hidden; the record's internal
// fields stay in the full record form. The suggested time is the next Sales coverage window (D2-BW-1), saved with
// the Riyadh offset (D2-RV-1). Saved through saveRecord, like the full form, so the follow-up workflows run the same way.
// Escape first closes an open picker (the standard pickers take it), and closing a changed form asks first (DB-BW-6).

import { useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuid } from 'uuid';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { RIYADH_TZ_OFFSET_HOURS } from '@/lib/dateFormat';
import { supabase } from '@/lib/supabase';
import { riyadhInputValue, withRiyadhOffset } from '@/lib/time/riyadhInput';
import { saveRefusalReason } from '@/lib/parties/errors';
import { useAutoFill } from '@/pages/Records/hooks/useAutoFill';
import { useAutoLink } from '@/pages/Records/hooks/useAutoLink';
import { findDuplicateRecord } from '@/pages/Records/utils/findDuplicateRecord';
import { useAppStore } from '@/stores/appStore';
import type { AppModel, AppRecord, ModelField } from '@/types';
import '../followups.css';
import './QuickFollowupModal.css';

/** The follow-up fields this form shows, by their names in the follow-ups model. */
export const QUICK_FOLLOWUP_FIELDS = { type: 'followup_type', when: 'scheduled_datetime' } as const;
/**
 * The rep is not chosen here (DG-BW-1): sales routing (the duty roster and the service rules) sets `sales_rep` on the
 * server whatever the form sends, so the form says so and sends none. Whether a person's choice should win is owner
 * decision OD-5.
 */
const ROUTED_FIELD = 'sales_rep';

/**
 * The fallback hours, used only when the company has no Sales coverage configured (or it cannot be read): 10:00–21:00
 * Riyadh, not Friday. The picker then offers the same span.
 */
const DAY_START = '10:00';
const DAY_END = '21:00';
const DAY_OFF = 5;
const STEP = 15;
/** How far ahead the coverage is read, and how long the form waits for it before using the fallback. */
const COVERAGE_DAYS = 14;
const COVERAGE_WAIT_MS = 6000;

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

/** A coverage window as instants (ms). */
export interface CoverageWindow { start: number; end: number }
/** Reads the Sales coverage windows between two instants; null when none are configured or they cannot be read. */
export type LoadCoverage = (from: Date, to: Date) => Promise<CoverageWindow[] | null>;

let previewCoverage: LoadCoverage | null = null;
/** Previews answer the coverage read in the page (never the network). */
export function installCoveragePreview(fn: LoadCoverage) {
  if (!import.meta.env.DEV && import.meta.env.MODE !== 'test') throw new Error('Preview fixtures are development-only');
  previewCoverage = fn;
}

/** The Sales coverage (Settings → Workspaces → «التغطية والدوام»), read as SalesDashboard does. */
export const loadSalesCoverage: LoadCoverage = async (from, to) => {
  if (previewCoverage) return previewCoverage(from, to);
  if (!supabase) return null;
  const res = await supabase.rpc('app_coverage_windows', { p_kind: 'sales', p_coverages: ['sales'], p_from: from.toISOString(), p_to: to.toISOString() });
  const data = res.data as { configured?: boolean; windows?: Array<{ starts_at: string; ends_at: string }> } | null;
  if (res.error || !data?.configured) return null;
  const windows = (data.windows ?? [])
    .map((w) => ({ start: Date.parse(w.starts_at), end: Date.parse(w.ends_at) }))
    .filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end) && w.end > w.start);
  return windows.length ? windows : null;
};

/** An instant as the picker's Riyadh wall-clock value "YYYY-MM-DDTHH:mm". */
function riyadhWall(ms: number): string {
  return new Date(ms + RIYADH_TZ_OFFSET_HOURS * 3600_000).toISOString().slice(0, 16);
}

/**
 * The first coverage window at least an hour from now, at a half hour (Riyadh's offset is whole hours, so instants
 * rounded to the half hour are Riyadh half hours). Null when no window has room.
 */
export function coverageSlot(now: Date, windows: CoverageWindow[]): string | null {
  const earliest = now.getTime() + 3600_000;
  for (const w of [...windows].sort((a, b) => a.start - b.start)) {
    const at = Math.ceil(Math.max(w.start, earliest) / 1800_000) * 1800_000;
    if (at < w.end) return riyadhWall(at);
  }
  return null;
}

/** The picker offers the whole day, as the full record form does: a call promised outside Sales hours is still kept
 * (D2-BW-4). Only the suggested time follows the coverage. */
export const PICKER_SPAN = { from: '00:00', to: '23:45' } as const;

/** The start of the Riyadh day an instant falls in. */
export function riyadhDayStart(now: Date): Date {
  return new Date(Date.parse(`${riyadhWall(now.getTime()).slice(0, 10)}T00:00:00+03:00`));
}

/**
 * Whether a picked Riyadh wall-clock time falls outside every coverage window. `range` is what was read: inside it,
 * a time in no window is outside (also earlier today, before the first window, DG-UI-2); beyond it nothing is known.
 * No windows: never.
 */
export function outsideCoverage(value: string, windows: CoverageWindow[] | null, range?: { from: number; to: number }): boolean {
  if (!windows?.length || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
  const at = Date.parse(`${value}:00+03:00`);
  const from = range?.from ?? Math.min(...windows.map((w) => w.start));
  const to = range?.to ?? Math.max(...windows.map((w) => w.end));
  if (at < from || at >= to) return false;
  return !windows.some((w) => at >= w.start && at < w.end);
}

/** An option label that is a raw key ("no_show_recovery_call") reads as words instead. */
export function optionLabel(option: { value: string; label_ar?: string; label_en?: string }, isAr: boolean): string {
  const key = /^[a-z0-9]+(?:_[a-z0-9]+)+$/;
  const own = (isAr ? option.label_ar : option.label_en)?.trim();
  if (own && !key.test(own)) return own;
  const other = (isAr ? option.label_en : option.label_ar)?.trim();
  if (other && !key.test(other) && (isAr || !/[\u0600-\u06FF]/.test(other))) return other;
  const raw = own || option.value;
  if (!key.test(raw)) return raw;
  const words = raw.split('_').join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The coverage's earliest start to its latest end (the fallback hours without one). */
export function coverageSpan(windows: CoverageWindow[] | null): { from: string; to: string } {
  if (!windows?.length) return { from: DAY_START, to: DAY_END };
  let from = 24 * 60;
  let to = 0;
  for (const w of windows) {
    const start = riyadhWall(w.start);
    const end = riyadhWall(w.end - STEP * 60_000);
    // A window over midnight offers the whole day.
    if (start.slice(0, 10) !== end.slice(0, 10)) return { from: '00:00', to: '23:45' };
    from = Math.min(from, minutesOf(start.slice(11)));
    to = Math.max(to, minutesOf(end.slice(11)));
  }
  const clock = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  return { from: clock(from), to: clock(to) };
}

/** What the new follow-up starts with: the client, its phone and open (the time follows; routing sets the rep). */
export function quickFollowupDefaults(input: {
  model: AppModel;
  clientSlug: string | null;
  clientId: string;
  phone: string | null;
}): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  if (input.clientSlug) data[input.clientSlug] = input.clientId;
  if (input.phone) data.phone_number = input.phone;
  // The database reads a missing status as open (COALESCE(NULLIF(data->>'followup_status', ''), 'open')); say it.
  data.followup_status = 'open';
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
  onClose: () => void;
  onSaved: (followupId: string, status: 'saved' | 'queued') => void;
  /** Where the Sales coverage comes from; the preview passes sample hours. */
  loadCoverage?: LoadCoverage;
}

const TEXT = {
  ar: {
    title: (name: string) => (name ? `متابعة جديدة · ${name}` : 'متابعة جديدة'),
    save: 'حفظ المتابعة',
    cancel: 'إلغاء',
    pick: (label: string) => `اختر ${label}`,
    routed: 'مستشار المبيعات: تُسند حسب توزيع المبيعات.',
    confirmWhen: 'تأكيد موعد المتابعة',
    required: '* حقل مطلوب',
    askTitle: 'لم تُحفظ المتابعة بعد.',
    askBody: 'إن أغلقت الآن يضيع ما اخترته.',
    outside: 'هذا الوقت خارج ساعات دوام المبيعات؛ ستُحفظ المتابعة كما اخترتها.',
    discard: 'إغلاق دون حفظ',
    keep: 'أكمل التعديل',
    timing: 'جارٍ حساب أقرب موعد في الدوام',
    duplicate: (label: string, value: string) => `لم تُحفظ المتابعة: توجد متابعة بنفس «${label}» (${value}). افتحها من قائمة المتابعات أو غيّر القيمة.`,
    refused: (reason: string) => `لم تُحفظ المتابعة: ${reason}`,
    offline: 'لم تُحفظ المتابعة: لا يوجد اتصال. ما اخترته ما زال هنا؛ أعد المحاولة.',
  },
  en: {
    title: (name: string) => (name ? `New follow-up · ${name}` : 'New follow-up'),
    save: 'Save follow-up',
    cancel: 'Cancel',
    pick: (label: string) => `Choose ${label}`,
    routed: 'Sales rep: assigned by sales routing.',
    confirmWhen: 'Confirm the follow-up time',
    required: '* Required',
    askTitle: 'The follow-up is not saved yet.',
    askBody: 'If you close now, what you chose is lost.',
    outside: 'This time is outside Sales working hours; the follow-up is saved as you chose it.',
    discard: 'Close without saving',
    keep: 'Keep editing',
    timing: 'Working out the next time in working hours',
    duplicate: (label: string, value: string) => `The follow-up was not saved: one with the same “${label}” (${value}) exists. Open it from the follow-ups list or change the value.`,
    refused: (reason: string) => `The follow-up was not saved: ${reason}`,
    offline: 'The follow-up was not saved: no connection. What you chose is still here; try again.',
  },
} as const;

export default function QuickFollowupModal({ clientSlug, clientId, clientName, phone, onClose, onSaved, loadCoverage = loadSalesCoverage }: QuickFollowupModalProps) {
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const saveRecord = useAppStore((s) => s.saveRecord);
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const text = TEXT[language];
  const model = models.find((m) => m.name === 'followups');
  const recordId = useMemo(() => uuid(), []);
  // What the form opened with; the suggested time joins it once worked out, so it alone never counts as a change.
  const [initial, setInitial] = useState<Record<string, unknown>>(
    () => (model ? quickFollowupDefaults({ model, clientSlug, clientId, phone }) : {}),
  );
  const [data, setData] = useState<Record<string, unknown>>(initial);
  // undefined while the coverage is read; null when none is configured (the fallback hours apply).
  const [coverage, setCoverage] = useState<CoverageWindow[] | null | undefined>(undefined);
  const [coverageRange, setCoverageRange] = useState<{ from: number; to: number } | undefined>(undefined);
  const timeTouched = useRef(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  // D2-BW-1: the suggested time is the next Sales coverage window, worked out again when the rep changes, unless the
  // person has already set the time. (The coverage read is the workspace's Sales hours; there is no per-person read.)
  useEffect(() => {
    let live = true;
    const now = new Date();
    const timeout = new Promise<null>((resolve) => { window.setTimeout(() => resolve(null), COVERAGE_WAIT_MS); });
    // Read from the start of today, so a time earlier today is known to be inside or outside the hours (DG-UI-2).
    const from = riyadhDayStart(now);
    const to = new Date(now.getTime() + COVERAGE_DAYS * 86_400_000);
    void Promise.race([loadCoverage(from, to).catch(() => null), timeout]).then((windows) => {
      if (!live) return;
      setCoverage(windows);
      setCoverageRange({ from: from.getTime(), to: to.getTime() });
      if (timeTouched.current) return;
      const slot = (windows && coverageSlot(now, windows)) || nextWorkingSlot(now);
      setData((d) => ({ ...d, [QUICK_FOLLOWUP_FIELDS.when]: slot }));
      setInitial((d) => ({ ...d, [QUICK_FOLLOWUP_FIELDS.when]: slot }));
    });
    return () => { live = false; };
  }, [loadCoverage]);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const fail = (message: string) => setFailure((current) => ({ message, attempt: (current?.attempt ?? 0) + 1 }));
  // The question takes focus when it appears, so Enter or Space keeps editing; when it goes, focus returns to the
  // control that had it (D2-BW-3), only if nothing else took focus meanwhile (lesson 1).
  const wasAsking = useRef(false);
  useEffect(() => {
    if (asking) keepRef.current?.focus({ preventScroll: false });
    else if (wasAsking.current) {
      const back = returnFocus.current;
      window.requestAnimationFrame(() => {
        const active = document.activeElement;
        if ((!active || active === document.body || !active.isConnected) && back?.isConnected) back.focus({ preventScroll: true });
      });
    }
    wasAsking.current = asking;
  }, [asking]);

  // The same auto-link and auto-fill the full record form runs, so the saved follow-up carries the same values.
  useAutoLink({ model, formData: data, setFormData: setData });
  useAutoFill({ model, formData: data, setFormData: setData });

  const fieldOf = (name: string) => model?.schema.sections.flatMap((s) => s.fields).find((f) => f.name === name) ?? null;
  const typeField = fieldOf(QUICK_FOLLOWUP_FIELDS.type);
  const whenField = fieldOf(QUICK_FOLLOWUP_FIELDS.when);
  const routedField = fieldOf(ROUTED_FIELD);
  const shown = [typeField, whenField].filter((f): f is ModelField => !!f);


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
    const active = document.activeElement;
    returnFocus.current = active instanceof HTMLElement && active !== document.body ? active : null;
    setAsking(true);
  };

  const missing = missingQuickFollowupField(shown, data);
  const saveReason = coverage === undefined && whenField ? text.timing : missing ? text.pick(plainLabel(missing)) : undefined;
  const span = PICKER_SPAN;

  /** True when the follow-up was saved (or kept to sync); false when the pop-up stays with the reason. */
  const save = async (): Promise<boolean> => {
    if (saving || missing || (coverage === undefined && whenField)) return false;
    const duplicate = findDuplicateRecord(model, data, records[model.id] ?? []);
    if (duplicate) {
      fail(text.duplicate(plainLabel(duplicate.field), duplicate.existingValue));
      return false;
    }
    setSaving(true);
    try {
      const now = new Date().toISOString();
      // D2-RV-1: saved with the Riyadh offset, as the visit and the engine's own follow-ups are.
      const when = data[QUICK_FOLLOWUP_FIELDS.when];
      const saved: Record<string, unknown> = when ? { ...data, [QUICK_FOLLOWUP_FIELDS.when]: withRiyadhOffset(when) } : { ...data };
      // DG-BW-1: routing sets the rep; the form sends none (an auto-fill must not either).
      delete saved[ROUTED_FIELD];
      const record: AppRecord = { id: recordId, model_id: model.id, data: saved, created_at: now, updated_at: now };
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
  const typeOptions = (typeField?.options ?? []).map((o) => ({ value: o.value, label: optionLabel(o, isAr) }));
  const whenValue = riyadhInputValue(data[QUICK_FOLLOWUP_FIELDS.when]);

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
          // D2-UI-3: a visible label above the choices, as «تسجيل زيارة» shows its own.
          <div className="quick-followup__choice">
            <span className="quick-followup__label" aria-hidden="true">{labelOf(typeField)}</span>
            <ChoiceButtons label={labelOf(typeField)} options={typeOptions} value={typeValue} onChange={setType} />
          </div>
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
            onChange={(value) => { timeTouched.current = true; setField(whenField.name, value); }}
            from={span.from}
            to={span.to}
            step={STEP}
            defaultTime={whenValue.slice(11, 16) || coverageSpan(coverage ?? null).from}
            confirmLabel={text.confirmWhen}
          />
        )}
        {whenField && outsideCoverage(whenValue, coverage ?? null, coverageRange) && (
          <p className="quick-followup__hint" role="status" data-quick-followup-outside>{text.outside}</p>
        )}
        {routedField && (
          <p className="quick-followup__hint" data-quick-followup-routed>{text.routed}</p>
        )}
      </div>
    </Overlay>
  );
}

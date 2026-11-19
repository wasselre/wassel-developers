/**
 * Workspace Settings adapters onto the standard kit, so the owned sections keep their native-shaped
 * call sites (`value`, `onChange={(e) => … e.target.value …}`, `<option>` children) while rendering the
 * kit's ChoiceButtons (seven choices or fewer), SearchPicker (more), DatePicker, TimePicker and
 * DateTimePicker. No browser select, date or time input is rendered.
 */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { ChoiceButtons, type ChoiceOption } from '@/components/ui/standard/ChoiceButtons';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { TimePicker } from '@/components/ui/standard/TimePicker';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import type { TimeSlot } from '@/components/ui/standard/TimeChoices';
import { useStandardLanguage } from '@/components/ui/standard/language';
import './workspaceStandard.css';

/**
 * A plain, localized sentence for a failed settings load or save. Database and network text is never shown:
 * a refusal for permission, a value the database refuses, a lost connection and anything else each get one sentence.
 */
export function settingsFailureMessage(reason: unknown, isAr: boolean, kind: 'load' | 'save'): string {
  const raw = `${(reason as { code?: unknown })?.code ?? ''} ${reason instanceof Error ? reason.message : String(reason ?? '')}`.toLowerCase();
  if (/42501|permission|not allowed|forbidden|denied|\b403\b/.test(raw)) {
    return isAr ? 'ليست لديك صلاحية تغيير هذا. اطلب ذلك من مدير مساحة العمل.' : 'You do not have permission to change this. Ask a workspace manager.';
  }
  if (kind === 'save' && /23514|23505|23502|22007|22008|check constraint|violates|invalid|duplicate|out of range/.test(raw)) {
    return isAr ? 'لم يُحفظ: بعض القيم لا تتوافق. راجع التواريخ والأوقات (من وإلى معاً أو بدون) ثم احفظ مرة أخرى. ما أدخلته ما زال هنا.'
      : 'Not saved: some values do not fit together. Check the dates and times (both From and To, or neither), then save again. What you entered is still here.';
  }
  if (/failed to fetch|network|timeout|timed out|load failed|offline/.test(raw)) {
    return kind === 'save'
      ? (isAr ? 'تعذّر الوصول إلى الخادم. ما أدخلته ما زال هنا؛ احفظ مرة أخرى.' : 'Could not reach the server. What you entered is still here; save again.')
      : (isAr ? 'تعذّر الوصول إلى الخادم.' : 'Could not reach the server.');
  }
  return kind === 'save'
    ? (isAr ? 'تعذّر الحفظ. ما أدخلته ما زال هنا؛ حاول مرة أخرى.' : 'Could not save. What you entered is still here; try again.')
    : (isAr ? 'تعذّر تحميل التغطية.' : 'Could not load coverage.');
}

/** The event shape the sections already read: only `target.value`. */
export interface ValueEvent { target: { value: string } }
const asEvent = (value: string): ValueEvent => ({ target: { value } });

const CHOICE_LIMIT = 7;

interface ParsedOption { value: string; label: string; group?: string; disabled?: boolean }

function textOf(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
  return '';
}

function parseOptions(children: ReactNode, group?: string, out: ParsedOption[] = []): ParsedOption[] {
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    const el = child as ReactElement<{ value?: string | number; label?: string; disabled?: boolean; children?: ReactNode }>;
    if (el.type === 'option') {
      const label = textOf(el.props.children);
      out.push({
        value: el.props.value === undefined ? label : String(el.props.value),
        label,
        group,
        disabled: el.props.disabled,
      });
    } else if (el.type === 'optgroup') {
      parseOptions(el.props.children, el.props.label, out);
    } else {
      // Fragments and wrappers: read their options too.
      parseOptions(el.props.children, group, out);
    }
  });
  return out;
}

export interface WsSelectProps {
  /** Names the field (visible above short choices; inside the box of a long list). */
  label: string;
  value: string | number | null | undefined;
  onChange: (event: ValueEvent) => void;
  disabled?: boolean;
  /** Hide the visible caption for short choices where a column heading already names it (table cells). */
  hideLabel?: boolean;
  children: ReactNode;
}

/** Short lists become visible choices; long lists a searchable picker. An unlisted stored value stays shown and selected. */
export function WsSelect({ label, value, onChange, disabled = false, hideLabel = false, children }: WsSelectProps) {
  const isAr = useStandardLanguage() === 'ar';
  const current = value == null ? '' : String(value);
  const options = parseOptions(children);
  if (current !== '' && !options.some((o) => o.value === current)) {
    options.push({ value: current, label: `${current} (${isAr ? 'القيمة الحالية' : 'current value'})` });
  }

  if (options.length <= CHOICE_LIMIT) {
    const choices: ChoiceOption[] = options.map((o) => ({
      value: o.value,
      label: o.group ? `${o.label} · ${o.group}` : o.label,
      disabled: disabled || o.disabled,
    }));
    return (
      <div className="ws-standard-field" data-ws-select="choices">
        {!hideLabel && <span className="ws-standard-field__label" aria-hidden="true">{label}</span>}
        <ChoiceButtons label={label} options={choices} value={current} onChange={(v) => { if (v !== current) onChange(asEvent(v)); }} />
      </div>
    );
  }

  const searchable: SearchOption[] = options
    .filter((o) => !o.disabled || o.value === current)
    .map((o) => ({ value: o.value, label: o.label || '—', description: o.group }));
  return (
    <div className="ws-standard-field" data-ws-select="search">
      <SearchPicker
        label={label}
        options={searchable}
        value={current}
        valueLabel={options.find((o) => o.value === current)?.label}
        disabled={disabled}
        noRecent
        onChange={(v) => { if (v !== current) onChange(asEvent(v)); }}
      />
    </div>
  );
}

/** Every minute of the day, so any stored minute (23:57 included) stays selectable. */
const ALL_MINUTES: TimeSlot[] = Array.from({ length: 1440 }, (_, m) => ({
  time: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`,
}));

/** Accepts HH:MM or HH:MM:SS for display; the section's own helpers still decide what is stored. */
const toHhmm = (value: string | null | undefined) => {
  const m = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(value ?? '');
  return m && Number(m[1]) <= 23 ? `${m[1]}:${m[2]}` : '';
};

function ClearButton({ label, onClear, disabled }: { label: string; onClear: () => void; disabled?: boolean }) {
  const isAr = useStandardLanguage() === 'ar';
  return (
    <button type="button" className="ws-standard-clear" disabled={disabled} onClick={onClear}
      aria-label={`${isAr ? 'مسح' : 'Clear'}: ${label}`}>
      <X aria-hidden="true" />
    </button>
  );
}

export interface WsTimeProps {
  label: string;
  value: string | null | undefined;
  onChange: (event: ValueEvent) => void;
  disabled?: boolean;
  placeholder?: string;
  /** Offers clearing back to '' (the sections map '' to null or the default). */
  clearable?: boolean;
}

export function WsTime({ label, value, onChange, disabled = false, placeholder, clearable = false }: WsTimeProps) {
  const shown = toHhmm(value);
  return (
    <div className="ws-standard-field ws-standard-field--inline">
      <TimePicker label={label} value={shown} onChange={(v) => onChange(asEvent(v))} disabled={disabled}
        placeholder={placeholder} from="00:00" to="23:59" step={1} slots={ALL_MINUTES} allowPast />
      {clearable && shown && <ClearButton label={label} disabled={disabled} onClear={() => onChange(asEvent(''))} />}
    </div>
  );
}

export interface WsDateProps {
  label: string;
  value: string | null | undefined;
  onChange: (event: ValueEvent) => void;
  disabled?: boolean;
  min?: string;
  max?: string;
  clearable?: boolean;
}

export function WsDate({ label, value, onChange, disabled = false, min, max, clearable = false }: WsDateProps) {
  return (
    <div className="ws-standard-field">
      <DatePicker label={label} value={value ?? ''} onChange={(v) => onChange(asEvent(v))} disabled={disabled}
        min={min} max={max} allowPast past={false} clearable={clearable} />
    </div>
  );
}

/** `YYYY-MM-DDTHH:MM` in and out, the shape the absence form already keeps. */
export function WsDateTime({ label, value, onChange, disabled = false }: { label: string; value: string; onChange: (event: ValueEvent) => void; disabled?: boolean }) {
  const [date = '', time = ''] = (value ?? '').split('T');
  return (
    <div className="ws-standard-field">
      <DateTimePicker label={label} dateValue={date} timeValue={toHhmm(time)} disabled={disabled}
        onChange={(d, t) => onChange(asEvent(d && t ? `${d}T${t}` : d ? `${d}T${toHhmm(time) || '00:00'}` : ''))}
        from="00:00" to="23:59" step={1} slots={ALL_MINUTES} allowPast />
    </div>
  );
}

/**
 * Files' one-value chooser on the standard pieces (SPEC P4, P4.1). It replaces
 * the browser dropdowns the library, bulk edit, bulk link, post-upload and
 * sharing panels used to draw:
 *   - up to seven choices are all visible at once as the standard ChoiceButtons;
 *   - longer lists open the standard SearchPicker (search, keyboard, RTL, tap size).
 * People and records are never kept as "recent choices". A disabled field keeps
 * showing its current value and cannot be changed.
 */
import { useId } from 'react';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';

export interface FilesPickOption {
  value: string;
  label: string;
  description?: string;
}

export interface FilesPickProps {
  /** Spoken and, unless labelledBy is given, shown name of the field. */
  label: string;
  value: string;
  options: FilesPickOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  /** id of a visible label already on the screen; the picker then shows only its value. */
  labelledBy?: string;
  /** Lists of people or records: never remembered as recent choices. */
  sensitive?: boolean;
}

/** SPEC P4.1: at most this many choices are laid out as buttons; more open a search. */
export const FILES_PICK_VISIBLE_MAX = 7;

export default function FilesPick({
  label, value, options, onChange, disabled, placeholder, labelledBy, sensitive,
}: FilesPickProps) {
  const ownLabelId = useId();
  const pickerOptions: SearchOption[] = options.map((o) => ({
    value: o.value,
    label: o.label || o.value,
    description: o.description,
  }));

  if (pickerOptions.length > 0 && pickerOptions.length <= FILES_PICK_VISIBLE_MAX) {
    return (
      <div className="min-w-0 flex-1" data-files-pick="buttons">
        {!labelledBy && (
          <span id={ownLabelId} className="block mb-1 text-xs font-bold text-charcoal/60">{label}</span>
        )}
        <ChoiceButtons
          label={label}
          value={value}
          onChange={(next) => { if (!disabled && next !== value) onChange(next); }}
          options={pickerOptions.map((o) => ({
            value: o.value,
            label: o.label,
            disabled: disabled && o.value !== value,
          }))}
        />
      </div>
    );
  }

  const current = pickerOptions.find((o) => o.value === value);
  return (
    <div className="min-w-0 flex-1" data-files-pick="search">
      <SearchPicker
        label={label}
        labelledBy={labelledBy}
        options={pickerOptions}
        value={value}
        valueLabel={current?.label}
        placeholder={placeholder}
        disabled={disabled}
        noRecent={sensitive ?? true}
        onChange={(next) => onChange(next)}
      />
    </div>
  );
}

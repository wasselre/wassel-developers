/**
 * Files' one-value chooser on the standard picker (SPEC P4). It replaces the
 * browser dropdowns the library, bulk edit, bulk link, post-upload and
 * sharing panels used to draw. The shared SearchPicker does the work: search,
 * keyboard, RTL and the 44px tap target; this adapter only maps Files' plain
 * value/label lists onto it and keeps people out of "recent choices".
 */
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

export default function FilesPick({
  label, value, options, onChange, disabled, placeholder, labelledBy, sensitive,
}: FilesPickProps) {
  const pickerOptions: SearchOption[] = options.map((o) => ({
    value: o.value,
    label: o.label || o.value,
    description: o.description,
  }));
  const current = pickerOptions.find((o) => o.value === value);
  return (
    <div className="min-w-0 flex-1" data-files-pick>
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

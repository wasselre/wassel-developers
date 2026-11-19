import { ChoiceButtons } from './ChoiceButtons';
import { SearchPicker } from './SearchPicker';
import { Button } from './Button';
import { X } from 'lucide-react';
import { useStandardLanguage } from './language';
import './tokens.css';
import './SelectField.css';

export interface SelectFieldOption {
  value: string;
  label: string;
  group?: string;
  disabled?: boolean;
}

/** Ordered multiple choices preserve selection order; long lists use the same searchable picker. */
export function MultiSelectField({ label, value, options, onChange, disabled = false }: Omit<SelectFieldProps, 'value' | 'onChange'> & { value: string[]; onChange: (value: string[]) => void }) {
  const ar = useStandardLanguage() === 'ar';
  const selected = value.map((key) => options.find((option) => option.value === key) ?? { value: key, label: key });
  return <div className="standard-select-field standard-select-field--multiple">
    {options.length <= 7 && <span className="standard-select-field__label">{label}</span>}
    {options.length <= 7 ? <ChoiceButtons multiple label={label} value={value} options={options.map((option) => ({ value: option.value, label: option.label, disabled: disabled || option.disabled }))} onChange={(next) => { if (!disabled) onChange(next); }} />
      : <SearchPicker label={label} value="" placeholder={ar ? 'إضافة اختيار' : 'Add a choice'} noRecent disabled={disabled || !options.some((option) => !option.disabled && !value.includes(option.value))}
        options={options.filter((option) => !option.disabled && !value.includes(option.value)).map((option) => ({ value: option.value, label: option.label, description: option.group }))}
        onChange={(next) => { if (!disabled && !value.includes(next) && options.some((option) => option.value === next && !option.disabled)) onChange([...value, next]); }} />}
    {selected.length > 0 && <ol className="standard-select-field__selected" aria-label={ar ? 'الاختيارات بالترتيب' : 'Choices in order'}>
      {selected.map((option, index) => <li key={option.value}><span>{index + 1}. {option.label}</span><Button tone="quiet" icon={<X />} aria-label={`${ar ? 'إزالة' : 'Remove'} ${option.label}`} disabled={disabled || option.disabled} onClick={() => onChange(value.filter((key) => key !== option.value))}>{ar ? 'إزالة' : 'Remove'}</Button></li>)}
    </ol>}
  </div>;
}
export interface SelectFieldProps {
  label: string;
  value: string | number | null | undefined;
  options: readonly SelectFieldOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  hideLabel?: boolean;
}
/** P4: visible choices through seven, searchable picker above seven. Existing values stay visible. */
export function SelectField({ label, value, options: given, onChange, disabled = false, hideLabel = false }: SelectFieldProps) {
  const ar = useStandardLanguage() === 'ar';
  const current = value == null ? '' : String(value);
  const options = current !== '' && !given.some((option) => option.value === current)
    ? [...given, { value: current, label: `${current} (${ar ? 'القيمة الحالية' : 'current value'})` }] : given;
  const choose = (next: string) => { if (!disabled && next !== current && options.some((option) => option.value === next && !option.disabled)) onChange(next); };
  return <div className="standard-select-field" data-select-kind={options.length <= 7 ? 'choices' : 'search'}>
    {options.length <= 7 ? <>
      {!hideLabel && <span className="standard-select-field__label" aria-hidden="true">{label}</span>}
      <ChoiceButtons label={label} value={current} options={options.map((option) => ({ value: option.value, label: option.group ? `${option.label} · ${option.group}` : option.label, disabled: disabled || option.disabled }))} onChange={choose} />
    </> : <SearchPicker label={label} value={current} valueLabel={options.find((option) => option.value === current)?.label}
      options={options.filter((option) => !option.disabled || option.value === current).map((option) => ({ value: option.value, label: option.label || '—', description: option.group }))}
      disabled={disabled} noRecent onChange={choose} />}
  </div>;
}

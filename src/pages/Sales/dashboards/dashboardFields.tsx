import { Button, IconButton } from '@/components/ui/standard/Button';
import { ChoiceButtons, type ChoiceOption } from '@/components/ui/standard/ChoiceButtons';
import { ChoiceCards } from '@/components/ui/standard/Field';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { X } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';

/** Existing scalar enums: cards for two/three, buttons through seven, searchable choices above seven. */
export function DashboardChoice({ label, options, value, onChange }: { label: string; options: ChoiceOption[]; value: string; onChange: (value: string) => void }) {
  if (options.length > 7) return <SearchPicker label={label} options={options} value={value} onChange={onChange} noRecent />;
  if (options.length === 2 || options.length === 3) return <ChoiceCards label={label} options={options} value={value} onChange={onChange} />;
  return <div className="dashboard-field"><span className="dashboard-field__label">{label}</span><ChoiceButtons label={label} options={options} value={value} onChange={onChange} /></div>;
}

/** Existing multi-value filters. Large directories stay searchable; no choice is written to device recents. */
export function DashboardMultiChoice({ label, options, value, onChange, emptyLabel }: {
  label: string; options: ChoiceOption[]; value: string[]; onChange: (value: string[]) => void; emptyLabel?: string;
}) {
  const ar = useAppStore((state) => state.language) === 'ar';
  const selected = options.filter((option) => value.includes(option.value));
  return <div className="dashboard-field">
    <span className="dashboard-field__label">{label}</span>
    {emptyLabel && <Button tone="quiet" aria-pressed={value.length === 0} onClick={() => onChange([])}>{emptyLabel}</Button>}
    {options.length <= 7
      ? <ChoiceButtons label={label} options={options} multiple value={value} onChange={onChange} />
      : <>
        <SearchPicker label={label} options={options.filter((option) => !value.includes(option.value))} value="" noRecent
          placeholder={ar ? 'إضافة اختيار' : 'Add a choice'} onChange={(id) => onChange([...value, id])} />
        <div className="dashboard-selected">{selected.map((option) => <span key={option.value}>{option.label}
          <IconButton label={`${ar ? 'إزالة' : 'Remove'} ${option.label}`} icon={<X />} onClick={() => onChange(value.filter((id) => id !== option.value))} /></span>)}</div>
      </>}
    {value.some((id) => !options.some((option) => option.value === id)) && <div className="dashboard-selected">
      {value.filter((id) => !options.some((option) => option.value === id)).map((id, index) => <span key={id}>
        {ar ? 'اختيار محفوظ غير متاح' : 'A saved choice is unavailable'}
        <IconButton label={`${ar ? 'إزالة الاختيار غير المتاح' : 'Remove unavailable choice'} ${index + 1}`} icon={<X />} onClick={() => onChange(value.filter((other) => other !== id))} />
      </span>)}
    </div>}
  </div>;
}

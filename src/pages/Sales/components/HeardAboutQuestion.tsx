import type { AppModel } from '@/types';
import { useFieldPermissionResolver } from '@/hooks/usePermission';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { HEARD_ABOUT_FIELD } from '@/lib/clientSource';

const TEXT = {
  ar: { optional: 'اختياري', clear: 'بلا إجابة' },
  en: { optional: 'Optional', clear: 'No answer' },
} as const;
/** Up to seven choices are buttons; a company that added more answers gets the search picker (P4.1, P4.2). */
const MAX_BUTTONS = 7;

/** The question's field, when the company has it and this person may fill it; undefined hides the question. */
export function useHeardAboutField(clientsModel: AppModel | null | undefined) {
  const permission = useFieldPermissionResolver(clientsModel?.id ?? '');
  const field = clientsModel?.schema.sections.flatMap((section) => section.fields).find((item) => item.name === HEARD_ABOUT_FIELD);
  return field?.options?.length && permission(field) === 'editable' ? field : undefined;
}

/**
 * «كيف عرفت عنا؟» on the three ways to add a client. Optional: no star, no error, and pressing the chosen answer again
 * takes it off. It is kept apart from how the client was added, which each form saves by itself.
 */
export function HeardAboutQuestion({ clientsModel, value, onChange, disabled = false }: {
  clientsModel: AppModel | null | undefined; value: string; onChange: (value: string) => void; disabled?: boolean;
}) {
  const field = useHeardAboutField(clientsModel);
  const language = useStandardLanguage();
  if (!field) return null;
  const isAr = language === 'ar';
  const label = isAr ? field.label_ar : field.label_en;
  const options = (field.options ?? []).map((option) => ({ value: option.value, label: isAr ? option.label_ar : option.label_en, disabled }));
  if (options.length > MAX_BUTTONS) {
    return (
      <SearchPicker label={label} options={[{ value: '', label: TEXT[language].clear }, ...options]} value={value} onChange={onChange}
        placeholder={TEXT[language].optional} recentKey="client-heard-about" disabled={disabled} />
    );
  }
  return (
    <div className="standard-field flex flex-col gap-2" data-heard-about="">
      <span className="text-base font-bold text-brand-shade">{label} <span className="text-sm font-medium text-brand-earth">({TEXT[language].optional})</span></span>
      <ChoiceButtons label={label} options={options} value={value} onChange={(next) => onChange(next === value ? '' : next)} />
    </div>
  );
}

import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { monthText } from './planFormat';
import { usePlanLanguage } from './planShared';

export default function MonthPicker({ months, value, onChange }: { months: string[]; value: string; onChange: (month: string) => void }) {
  const { isAr, t } = usePlanLanguage();
  const label = t('Usage month', 'شهر الاستخدام');
  const options = months.map((month) => ({ value: month, label: monthText(month, isAr), keywords: `${month} ${monthText(month, false)} ${monthText(month, true)}` }));
  if (options.length <= 7) return <ChoiceButtons label={label} options={options} value={value} onChange={onChange} />;
  return <SearchPicker label={label} options={options} value={value} onChange={onChange} noRecent
    searchPlaceholder={t('Search months', 'ابحث في الأشهر')} />;
}

import { useMemo, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import { monthText, westernDigits } from './planFormat';
import { PlanButton, PlanEmpty, TextField, usePlanLanguage } from './planShared';

export default function MonthPicker({ months, value, onChange }: { months: string[]; value: string; onChange: (month: string) => void }) {
  const { isAr, t } = usePlanLanguage();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const visible = useMemo(() => {
    const needle = westernDigits(query.trim().toLocaleLowerCase());
    if (!needle) return months;
    return months.filter((month) => `${month} ${monthText(month, false)} ${monthText(month, true)}`.toLocaleLowerCase().includes(needle));
  }, [months, query]);
  const close = () => { setOpen(false); setQuery(''); };

  return <>
    <PlanButton tone="secondary" label={t(`Usage month: ${monthText(value, false)}`, `شهر الاستخدام: ${monthText(value, true)}`)} onClick={() => setOpen(true)}>
      <CalendarDays size={20} aria-hidden="true" className="text-brand-copper" />
      {monthText(value, isAr)}
    </PlanButton>
    <Modal open={open} onClose={close} title={t('Choose a month', 'اختر الشهر')}>
      <div className="mb-4">
        <TextField label={t('Search months', 'ابحث في الأشهر')} value={query} onChange={setQuery} type="search" inputMode="search" autoFocus />
      </div>
      {!visible.length ? <PlanEmpty action={<PlanButton onClick={() => setQuery('')}>{t('Clear search', 'مسح البحث')}</PlanButton>}>{t('No months match this search. Clear it to see the last 12 months.', 'لا توجد أشهر تطابق البحث. امسحه لعرض آخر 12 شهراً.')}</PlanEmpty> :
        <div role="listbox" aria-label={t('Months', 'الأشهر')} className="grid gap-2">
          {visible.map((month) => <button key={month} type="button" role="option" aria-selected={month === value} onClick={() => { onChange(month); close(); }}
            className={`min-h-11 rounded-xl border px-4 py-2 text-start text-base font-bold ${month === value ? 'border-brand-copper bg-brand-shade text-brand-cream' : 'border-brand-earth/20 bg-white text-brand-earth'}`}>
            {monthText(month, isAr)}
          </button>)}
        </div>}
    </Modal>
  </>;
}

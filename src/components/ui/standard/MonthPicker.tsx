/** A month is YYYY-MM, never a day or a timestamp. Uses the standard trigger, panel, fields and buttons. */
import { useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, IconButton } from './Button';
import { TextField } from './Field';
import { PickerPanel, PickerTrigger } from './PickerPanel';
import { latinDigits } from './format';
import { standardDirection, useStandardLanguage } from './language';
interface Props { label: string; value: string; onChange: (value: string) => void; min?: string; max?: string; disabled?: boolean }
const validMonth = (value: string) => /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value);
export function MonthPicker({ label, value, onChange, min, max, disabled }: Props) {
  const language = useStandardLanguage(), ar = language === 'ar', box = useRef<HTMLDivElement>(null), [open, setOpen] = useState(false), [year, setYear] = useState(value.slice(0, 4) || String(new Date().getFullYear()));
  const validYear = /^(?!0000)\d{4}$/.test(year), monthLabel = (month: number) => new Intl.DateTimeFormat(ar ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB-u-nu-latn', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, month - 1, 1)));
  const shown = validMonth(value) ? `${monthLabel(Number(value.slice(5)))} ${value.slice(0, 4)}` : '', eligible = (month: number) => { const next = `${year}-${String(month).padStart(2, '0')}`; return validYear && (!min || !validMonth(min) || next >= min) && (!max || !validMonth(max) || next <= max); };
  const PreviousIcon = ar ? ChevronRight : ChevronLeft, NextIcon = ar ? ChevronLeft : ChevronRight;
  return <div ref={box} className="standard-picker" dir={standardDirection(language)}><PickerTrigger label={label} value={shown} placeholder={ar ? 'اختر الشهر' : 'Choose a month'} open={open} disabled={disabled} icon={<CalendarDays />} onClick={() => { if (!disabled) { setYear(validMonth(value) ? value.slice(0, 4) : String(new Date().getFullYear())); setOpen(true); } }} />
    <PickerPanel open={open && !disabled} onClose={() => setOpen(false)} title={label} containerRef={box}><div className="standard-date-choices"><div style={{ display: 'flex', alignItems: 'center', gap: 'var(--standard-space-8)' }}><IconButton label={ar ? 'السنة السابقة' : 'Previous year'} icon={<PreviousIcon />} disabled={!validYear || Number(year) <= 1} onClick={() => setYear(String(Number(year) - 1).padStart(4, '0'))} /><TextField label={ar ? 'السنة' : 'Year'} value={year} onChange={(value) => setYear(latinDigits(value))} inputMode="numeric" onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); } }} maxLength={4} dir="ltr" required validate={(value) => /^(?!0000)\d{4}$/.test(value) ? undefined : ar ? 'أدخل سنة من أربعة أرقام.' : 'Enter a four-digit year.'} /><IconButton label={ar ? 'السنة التالية' : 'Next year'} icon={<NextIcon />} disabled={!validYear || Number(year) >= 9999} onClick={() => setYear(String(Number(year) + 1).padStart(4, '0'))} /></div>
      <div role="group" aria-label={ar ? 'أشهر السنة' : 'Months of the year'} style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 'var(--standard-space-8)' }}>{Array.from({ length: 12 }, (_, index) => index + 1).map((month) => <Button key={month} data-picker-initial-focus={value === `${year}-${String(month).padStart(2, '0')}` || undefined} tone="quiet" disabled={!eligible(month)} aria-pressed={value === `${year}-${String(month).padStart(2, '0')}`} onClick={() => { if (eligible(month)) { onChange(`${year}-${String(month).padStart(2, '0')}`); setOpen(false); } }}>{monthLabel(month)}</Button>)}</div>
    </div></PickerPanel>
  </div>;
}

import { useId, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import { useAppStore } from '@/stores/appStore';
import { setupSecondaryButtonClass } from './ui';

export interface SetupChoice { id: string; label: string }

export default function ChoicePicker({ label, value, choices, onChange, searchLabel, disabled = false }: {
  label: string;
  value: string;
  choices: SetupChoice[];
  onChange: (id: string) => void;
  searchLabel: string;
  disabled?: boolean;
}) {
  const id = useId();
  const isAr = useAppStore((state) => state.language === 'ar');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const selected = choices.find((choice) => choice.id === value);
  const filtered = choices.filter((choice) => choice.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const choose = (choice: string) => { onChange(choice); setOpen(false); setQuery(''); };

  if (choices.length <= 7) return <fieldset disabled={disabled}>
    <legend className="mb-2 text-base font-medium text-[#6B4226]">{label}</legend>
    <div className="flex flex-wrap gap-2">{choices.map((choice) => <button key={choice.id} type="button" aria-pressed={value === choice.id} onClick={() => choose(choice.id)}
      className={`min-h-11 rounded-full border px-4 py-2 text-base font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B8734F] ${value === choice.id ? 'border-[#302820] bg-[#302820] text-[#F8F5E9]' : 'border-[rgba(107,66,38,0.25)] bg-white text-[#6B4226]'}`}>
      {choice.label}
    </button>)}</div>
  </fieldset>;

  return <div className="relative">
    <span id={`${id}-label`} className="mb-2 block text-base font-medium text-[#6B4226]">{label}</span>
    <button type="button" aria-labelledby={`${id}-label ${id}-value`} aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)} className={`${setupSecondaryButtonClass} w-full justify-between text-start`}>
      <span id={`${id}-value`}>{selected?.label ?? '—'}</span>{open ? <ChevronUp size={20} aria-hidden="true" /> : <ChevronDown size={20} aria-hidden="true" />}
    </button>
    <Modal open={open} onClose={() => setOpen(false)}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-xl font-bold text-[#302820]">{label}</h2>
        <button type="button" className="flex min-h-11 min-w-11 items-center justify-center rounded-xl text-[#6B4226] hover:bg-[#F8F5E9] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B8734F]" aria-label={isAr ? 'إغلاق الاختيار' : 'Close choices'} onClick={() => setOpen(false)}><X size={20} aria-hidden="true" /></button>
      </div>
      <label htmlFor={`${id}-search`} className="sr-only">{searchLabel}</label>
      <div className="relative"><Search size={20} className="pointer-events-none absolute start-3 top-3 text-[#6B4226]" aria-hidden="true" />
        <input id={`${id}-search`} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={searchLabel} className="min-h-11 w-full rounded-xl border border-[rgba(107,66,38,0.25)] bg-white px-10 text-base text-[#302820] outline-none focus:border-[#B8734F] focus:ring-2 focus:ring-[rgba(184,115,79,0.25)]" />
      </div>
      <div className="mt-2 max-h-64 overflow-y-auto">{filtered.map((choice) => <button key={choice.id} type="button" onClick={() => choose(choice.id)} className="flex min-h-11 w-full items-center justify-between rounded-lg px-3 text-start text-base text-[#302820] hover:bg-[#F8F5E9] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B8734F]">
        {choice.label}{value === choice.id && <Check size={20} className="text-[#B8734F]" aria-hidden="true" />}
      </button>)}</div>
      {!filtered.length && <div className="mt-3"><p className="text-base text-[#6B4226]">{isAr ? 'لا توجد نتائج لهذا البحث.' : 'No choices match this search.'}</p><button type="button" className={`${setupSecondaryButtonClass} mt-3`} onClick={() => setQuery('')}>{isAr ? 'مسح البحث' : 'Clear search'}</button></div>}
    </Modal>
  </div>;
}

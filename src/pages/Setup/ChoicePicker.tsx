import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { recentChoices } from '@/lib/setup/choices';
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
  const [recent, setRecent] = useState<string[]>(value ? [value] : []);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const selected = choices.find((choice) => choice.id === value);
  const filtered = recentChoices(choices.filter((choice) => choice.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())), recent);
  const close = () => { dialog.current?.close(); setOpen(false); setQuery(''); };
  const choose = (choice: string) => { onChange(choice); setRecent((current) => [choice, ...current.filter((id) => id !== choice)]); close(); };

  useEffect(() => {
    if (!open || !dialog.current) return;
    const element = dialog.current;
    if (!element.open) element.showModal();
    search.current?.focus();
    return () => { if (element.open) element.close(); trigger.current?.focus(); };
  }, [open]);

  if (choices.length <= 7) return <fieldset disabled={disabled}>
    <legend className="mb-2 text-base font-medium text-[#6B4226]">{label}</legend>
    <div className="flex flex-wrap gap-2">{recentChoices(choices, recent).map((choice) => <button key={choice.id} type="button" aria-pressed={value === choice.id} onClick={() => choose(choice.id)}
      className={`min-h-11 rounded-full border px-4 py-2 text-base font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B8734F] ${value === choice.id ? 'border-[#302820] bg-[#302820] text-[#F8F5E9]' : 'border-[rgba(107,66,38,0.25)] bg-white text-[#6B4226]'}`}>
      {choice.label}
    </button>)}</div>
  </fieldset>;

  return <div>
    <span id={`${id}-label`} className="mb-2 block text-base font-medium text-[#6B4226]">{label}</span>
    <button ref={trigger} type="button" aria-labelledby={`${id}-label ${id}-value`} aria-expanded={open} disabled={disabled} onClick={() => setOpen(true)} className={`${setupSecondaryButtonClass} w-full justify-between text-start`}>
      <span id={`${id}-value`}>{selected?.label ?? '—'}</span><ChevronDown size={20} aria-hidden="true" />
    </button>
    <dialog ref={dialog} role="dialog" aria-modal="true" aria-labelledby={`${id}-dialog-title`} onCancel={(event) => { event.preventDefault(); close(); }} onClick={(event) => { if (event.target === dialog.current) close(); }}
      className="m-0 h-full max-h-none w-full max-w-none overflow-y-auto bg-white p-4 text-[#302820] backdrop:bg-[rgba(48,40,32,0.45)] sm:m-auto sm:h-auto sm:max-h-[80vh] sm:w-full sm:max-w-lg sm:rounded-2xl sm:p-6">
      <div className="mb-4 flex items-center justify-between gap-3"><h2 id={`${id}-dialog-title`} className="text-xl font-bold text-[#302820]">{label}</h2>
        <button type="button" className="flex min-h-11 min-w-11 items-center justify-center rounded-xl text-[#6B4226] hover:bg-[#F8F5E9] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B8734F]" aria-label={isAr ? 'إغلاق الاختيار' : 'Close choices'} onClick={close}><X size={20} aria-hidden="true" /></button>
      </div>
      <label htmlFor={`${id}-search`} className="sr-only">{searchLabel}</label>
      <div className="relative"><Search size={20} className="pointer-events-none absolute start-3 top-3 text-[#6B4226]" aria-hidden="true" />
        <input ref={search} id={`${id}-search`} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={searchLabel} className="min-h-11 w-full rounded-xl border border-[rgba(107,66,38,0.25)] bg-white px-10 text-base text-[#302820] outline-none focus:border-[#B8734F] focus:ring-2 focus:ring-[rgba(184,115,79,0.25)]" />
      </div>
      <div className="mt-2">{filtered.map((choice) => <button key={choice.id} type="button" onClick={() => choose(choice.id)} className="flex min-h-11 w-full items-center justify-between rounded-lg px-3 text-start text-base text-[#302820] hover:bg-[#F8F5E9] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B8734F]">
        {choice.label}{value === choice.id && <Check size={20} className="text-[#B8734F]" aria-hidden="true" />}
      </button>)}</div>
      {!filtered.length && <div className="mt-3"><p className="text-base text-[#6B4226]">{isAr ? 'لا توجد نتائج لهذا البحث.' : 'No choices match this search.'}</p><button type="button" className={`${setupSecondaryButtonClass} mt-3`} onClick={() => { setQuery(''); search.current?.focus(); }}>{isAr ? 'مسح البحث' : 'Clear search'}</button></div>}
    </dialog>
  </div>;
}

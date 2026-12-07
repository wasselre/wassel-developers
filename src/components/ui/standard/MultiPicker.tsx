import { useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Search, X } from 'lucide-react';
import { Button, IconButton } from './Button';
import { PickerPanel, PickerTrigger } from './PickerPanel';
import { standardDirection, useStandardLanguage } from './language';
import { normalizeArabicSearch as normalizeSearch } from './search';
import './tokens.css';
import './SearchPicker.css';
import './MultiPicker.css';

export interface MultiPickerOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface MultiPickerProps {
  id?: string;
  label: string;
  value: readonly string[];
  options: readonly MultiPickerOption[];
  onChange: (value: string[]) => void;
  /** Adds a choice that is not in the list yet, from inside the list («Add “gym”»); it is chosen at once. */
  onCreate?: (label: string) => MultiPickerOption;
  placeholder?: string;
  disabled?: boolean;
  error?: string;
}

/**
 * One box that holds several choices (owner decision 6 Dec 2026: a choice is picked from a list, never typed then
 * added). The box shows what is chosen; the list opens under it on a computer and as a sheet on a phone (P4.3), with
 * a search when it is long or can grow, ticks that switch at once, and «Done». A choice the list lacks is added from
 * the list itself when the field allows it.
 */
export function MultiPicker({ id: suppliedId, label, value, options, onChange, onCreate, placeholder, disabled = false, error }: MultiPickerProps) {
  const language = useStandardLanguage();
  const ar = language === 'ar';
  const containerRef = useRef<HTMLDivElement>(null);
  const autoId = useId();
  const id = suppliedId ?? autoId;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchable = Boolean(onCreate) || options.length > 7;
  const chosen = value.map((key) => options.find((option) => option.value === key)?.label ?? key);
  const shown = useMemo(() => {
    const needle = normalizeSearch(query);
    return needle ? options.filter((option) => normalizeSearch(option.label).includes(needle)) : options;
  }, [options, query]);
  const typed = query.trim();
  const exact = options.some((option) => normalizeSearch(option.label) === normalizeSearch(typed));
  const toggle = (key: string) => {
    if (disabled) return;
    onChange(value.includes(key) ? value.filter((item) => item !== key) : [...value, key]);
  };
  const create = () => {
    if (!onCreate || !typed || exact) return;
    const made = onCreate(typed);
    if (!value.includes(made.value)) onChange([...value, made.value]);
    setQuery('');
  };
  const summary = chosen.join(ar ? '، ' : ', ');
  return (
    <div ref={containerRef} id={id} className={`standard-picker standard-search-picker standard-multi-picker${error ? ' standard-multi-picker--error' : ''}`} dir={standardDirection(language)}>
      <PickerTrigger
        label={label}
        value={summary}
        placeholder={placeholder ?? (ar ? 'اختر من القائمة' : 'Choose from the list')}
        open={open}
        onClick={() => { setOpen(!open); setQuery(''); }}
        icon={<ChevronDown />}
        disabled={disabled}
        onClear={value.length && !disabled ? () => onChange([]) : undefined}
        clearLabel={ar ? `مسح ${label}` : `Clear ${label}`}
        valueNode={<span className="standard-multi-picker__chips">{chosen.slice(0, 2).map((name, index) => <span key={index} className="standard-multi-picker__chip"><bdi>{name}</bdi></span>)}{chosen.length > 2 && <span className="standard-multi-picker__chip standard-multi-picker__chip--more">+{chosen.length - 2}</span>}</span>}
      />
      {error && <p className="standard-field__error" role="alert">{error}</p>}
      <PickerPanel open={open} onClose={() => setOpen(false)} title={label} containerRef={containerRef} className="standard-search-picker__panel"
        primary={{ label: ar ? 'تم' : 'Done', onClick: () => setOpen(false) }}>
        <div className="standard-search-picker__content">
          {searchable && (
            <div className="standard-search-picker__search">
              <Search className="standard-search-picker__search-icon" aria-hidden="true" />
              <input type="text" value={query} aria-label={ar ? `ابحث في ${label}` : `Search ${label}`} autoComplete="off" data-picker-initial-focus
                placeholder={onCreate ? (ar ? 'ابحث أو اكتب اختياراً جديداً' : 'Search or type a new choice') : (ar ? 'ابحث في القائمة' : 'Search the list')}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); if (shown.length === 1 && !shown[0]!.disabled) { toggle(shown[0]!.value); setQuery(''); } else create(); } }} />
              {query && <IconButton label={ar ? 'مسح البحث' : 'Clear search'} icon={<X />} className="standard-search-picker__clear" onClick={() => setQuery('')} />}
            </div>
          )}
          <p className="standard-search-picker__count" aria-live="polite">{ar ? `المختار: ${value.length}` : `Chosen: ${value.length}`}</p>
          <div className="standard-search-picker__results" role="listbox" aria-multiselectable="true" aria-label={label}>
            {shown.map((option) => {
              const on = value.includes(option.value);
              return (
                <button key={option.value} type="button" role="option" aria-selected={on} disabled={disabled || option.disabled}
                  className="standard-search-picker__option standard-multi-picker__option" onClick={() => toggle(option.value)}>
                  <span className="standard-search-picker__option-text"><span>{option.label}</span>{option.description && <small>{option.description}</small>}</span>
                  <span className={`standard-multi-picker__box${on ? ' standard-multi-picker__box--on' : ''}`} aria-hidden="true">{on && <Check />}</span>
                </button>
              );
            })}
          </div>
          {!shown.length && !(onCreate && typed) && <p className="standard-search-picker__empty">{typed ? (ar ? `لا نتائج لـ «${typed}».` : `No results for “${typed}”.`) : (ar ? 'لا خيارات بعد.' : 'Nothing to choose from yet.')}</p>}
          {onCreate && typed && !exact && (
            <Button tone="quiet" icon={<Plus />} className="standard-search-picker__create" onClick={create}>{ar ? `إضافة «${typed}»` : `Add “${typed}”`}</Button>
          )}
        </div>
      </PickerPanel>
    </div>
  );
}

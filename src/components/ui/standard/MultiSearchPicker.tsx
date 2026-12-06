// P4.2 for several choices: one box shows the chosen ones as removable chips; "Add" opens the shared picker panel
// with a search box, where each tap ticks or unticks a choice and the panel stays open until "Done".
// Layout idea from 21st.dev "Combobox — multiple chips" by @crysta1221 (MIT), rebuilt on PickerPanel and the B1 tokens.
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, Plus, Search, X } from 'lucide-react';
import { IconButton } from './Button';
import { standardDirection, useStandardLanguage } from './language';
import { PickerPanel } from './PickerPanel';
import { searchMatches } from './search';
import type { SearchOption } from './SearchPicker';
import './tokens.css';
import './SearchPicker.css';
import './MultiSearchPicker.css';

export interface MultiSearchPickerProps {
  label: string;
  options: SearchOption[];
  value: string[];
  onChange: (value: string[]) => void;
  /** Shown in the box while nothing is chosen ("Nobody chosen: the Sales supervisor is told"). */
  emptyText?: string;
  addLabel?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  /** One line under the box that says what the choice changes (L7.2). */
  hint?: string;
}

const ROW_LIMIT = 50;

export function MultiSearchPicker({ label, options, value, onChange, emptyText, addLabel, searchPlaceholder, disabled = false, hint }: MultiSearchPickerProps) {
  const language = useStandardLanguage();
  const ar = language === 'ar';
  const id = useId();
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;
  const listboxId = `${id}-listbox`;
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const chosen = useMemo(() => value.map((key) => options.find((option) => option.value === key) ?? { value: key, label: ar ? 'غير متاح' : 'Unavailable' }), [value, options, ar]);
  const filtered = options.filter((option) => searchMatches(query, option.label, option.description, option.keywords));
  const visible = filtered.slice(0, ROW_LIMIT);
  const toggle = (option: SearchOption) => {
    if (disabled || option.disabled) return;
    onChange(value.includes(option.value) ? value.filter((key) => key !== option.value) : [...value, option.value]);
  };
  const keydown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!visible.length) return;
    if (event.key === 'ArrowDown') setActive((n) => Math.min(visible.length - 1, n + 1));
    else if (event.key === 'ArrowUp') setActive((n) => Math.max(0, n - 1));
    else if (event.key === 'Enter') { const option = visible[active]; if (option) toggle(option); }
    else return;
    event.preventDefault();
  };
  const count = ar ? `المختارون: ${value.length} من ${options.length}` : `Chosen: ${value.length} of ${options.length}`;

  return (
    <div ref={containerRef} className="standard-picker standard-multi-picker" dir={standardDirection(language)}>
      <span id={labelId} className="standard-multi-picker__label">{label}</span>
      <div className={`standard-multi-picker__box${open ? ' standard-multi-picker__box--open' : ''}`} data-picker-trigger aria-describedby={hint ? hintId : undefined}>
        {chosen.length > 0 ? (
          <ul className="standard-multi-picker__chips" aria-labelledby={labelId}>
            {chosen.map((option) => (
              <li key={option.value} className="standard-multi-picker__chip">
                <bdi>{option.label}</bdi>
                <IconButton className="standard-multi-picker__remove" label={ar ? `إزالة ${option.label}` : `Remove ${option.label}`} icon={<X />} disabled={disabled}
                  onClick={() => onChange(value.filter((key) => key !== option.value))} />
              </li>
            ))}
          </ul>
        ) : emptyText ? <p className="standard-multi-picker__empty">{emptyText}</p> : null}
        <button type="button" className="standard-multi-picker__add" disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? listboxId : undefined}
          aria-describedby={labelId} onClick={() => { setQuery(''); setActive(0); setOpen((now) => !now); }}>
          <Plus aria-hidden="true" />{addLabel ?? (ar ? 'إضافة' : 'Add')}
        </button>
      </div>
      {hint && <p id={hintId} className="standard-multi-picker__hint">{hint}</p>}
      <PickerPanel open={open} onClose={() => setOpen(false)} title={label} containerRef={containerRef} phonePresentation="full-screen"
        className="standard-search-picker__panel" primary={{ label: ar ? 'تم' : 'Done', onClick: () => setOpen(false) }}>
        <div className="standard-search-picker__content">
          <div className="standard-search-picker__search">
            <Search className="standard-search-picker__search-icon" aria-hidden="true" />
            <input type="text" value={query} role="combobox" aria-label={ar ? `ابحث في ${label}` : `Search ${label}`} aria-autocomplete="list" aria-expanded="true"
              aria-controls={listboxId} aria-activedescendant={visible[active] ? `${id}-option-${active}` : undefined}
              placeholder={searchPlaceholder ?? (ar ? 'ابحث بالاسم' : 'Search by name')} autoComplete="off" data-overlay-initial-focus data-picker-initial-focus
              onChange={(event) => { setQuery(event.target.value); setActive(0); }} onKeyDown={keydown} />
            {query && <IconButton label={ar ? 'مسح البحث' : 'Clear search'} icon={<X />} className="standard-search-picker__clear" onClick={() => setQuery('')} />}
          </div>
          <p className="standard-search-picker__count" aria-live="polite">{count}</p>
          <div className="standard-search-picker__results" id={listboxId} role="listbox" aria-multiselectable="true" aria-label={label}>
            {visible.map((option, index) => {
              const on = value.includes(option.value);
              return (
                <button key={option.value} id={`${id}-option-${index}`} type="button" role="option" aria-selected={on} tabIndex={-1} disabled={option.disabled}
                  data-active={index === active || undefined} className="standard-search-picker__option standard-multi-picker__option"
                  onMouseEnter={() => setActive(index)} onClick={() => toggle(option)}>
                  <span className={`standard-multi-picker__tick${on ? ' standard-multi-picker__tick--on' : ''}`} aria-hidden="true">{on && <Check />}</span>
                  <span className="standard-search-picker__option-text"><span>{option.label}</span>{option.description && <small>{option.description}</small>}</span>
                </button>
              );
            })}
          </div>
          {!filtered.length && <p className="standard-search-picker__empty">{ar ? `لا نتائج لـ «${query.trim()}». جرّب كلمة أخرى.` : `No results for “${query.trim()}”. Try another search.`}</p>}
        </div>
      </PickerPanel>
    </div>
  );
}

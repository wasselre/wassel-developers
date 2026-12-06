import { useEffect, useId, useRef, useState } from 'react';
import { UserRound } from 'lucide-react';
import { TextField, type TextFieldProps } from './Field';
import { useStandardLanguage } from './language';
import './tokens.css';
import './SuggestField.css';

export interface Suggestion {
  id: string;
  label: string;
  description?: string;
}

/**
 * A text box that offers matching records while the person types (a phone number, a name, an email), so someone already
 * on file is picked rather than typed again. Typing stays free: with no match, or when nothing is picked, the box keeps
 * what was typed. The list sits under the box (a panel beside a field, B4.2); arrows move, Enter picks, Escape closes.
 */
export function SuggestField({ suggestions, onPick, searching = false, minLength = 2, ...field }: TextFieldProps & {
  suggestions: readonly Suggestion[];
  onPick: (id: string) => void;
  searching?: boolean;
  minLength?: number;
}) {
  const ar = useStandardLanguage() === 'ar';
  const listId = useId();
  const input = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(-1);
  const typed = field.value.trim().length >= minLength;
  const open = focused && typed && !dismissed && (suggestions.length > 0 || searching);
  useEffect(() => { setActive(-1); setDismissed(false); }, [field.value]);
  // The box is the shared TextField; the combobox roles are set on its input here (A2: a real input with its label).
  useEffect(() => {
    const element = input.current;
    if (!element) return;
    element.setAttribute('role', 'combobox');
    element.setAttribute('aria-autocomplete', 'list');
    element.setAttribute('aria-expanded', String(open));
    element.setAttribute('aria-controls', listId);
    if (open && active >= 0) element.setAttribute('aria-activedescendant', `${listId}-${active}`);
    else element.removeAttribute('aria-activedescendant');
  }, [open, active, listId]);
  const pick = (index: number) => {
    const row = suggestions[index];
    if (!row) return;
    setDismissed(true);
    onPick(row.id);
  };
  return (
    <div className="standard-suggest-field">
      <TextField
        {...field}
        autoComplete="off"
        inputRef={(element) => { input.current = element; }}
        onFocus={(event) => { setFocused(true); field.onFocus?.(event); }}
        onBlur={(event) => { window.setTimeout(() => setFocused(false), 150); field.onBlur?.(event); }}
        onKeyDown={(event) => {
          if (open && event.key === 'ArrowDown') { event.preventDefault(); setActive((index) => Math.min(index + 1, suggestions.length - 1)); return; }
          if (open && event.key === 'ArrowUp') { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); return; }
          if (open && event.key === 'Enter' && active >= 0) { event.preventDefault(); pick(active); return; }
          if (open && event.key === 'Escape') { event.preventDefault(); setDismissed(true); return; }
          field.onKeyDown?.(event);
        }}
      />
      {open && (
        <div className="standard-suggest-field__panel">
          <p className="standard-suggest-field__head">{searching && !suggestions.length ? (ar ? 'جارٍ البحث في الأشخاص…' : 'Searching People…') : (ar ? 'موجود في الأشخاص — اختره بدل كتابته من جديد' : 'Already in People — pick them instead of typing again')}</p>
          <div id={listId} role="listbox" aria-label={ar ? 'اقتراحات' : 'Suggestions'} className="standard-suggest-field__list">
            {suggestions.map((row, index) => (
              <button type="button" tabIndex={-1} key={row.id} id={`${listId}-${index}`} role="option" aria-selected={index === active} data-active={index === active || undefined}
                className="standard-suggest-field__option" onMouseDown={(event) => event.preventDefault()} onClick={() => pick(index)} onMouseEnter={() => setActive(index)}>
                <UserRound aria-hidden="true" />
                <span className="standard-suggest-field__text"><span>{row.label}</span>{row.description && <small><bdi>{row.description}</bdi></small>}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

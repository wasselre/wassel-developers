import { useEffect, useRef } from 'react';
import { Search, X } from 'lucide-react';
import { IconButton } from './Button';
import { TextField } from './Field';
import { useStandardLanguage } from './language';
import './tokens.css';
import './ListControls.css';

export interface SearchBoxProps {
  /** The search's name for screen readers («بحث في المحادثات»); the box shows the placeholder. */
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
  /**
   * A key that puts the cursor in the search from anywhere on the page («/», as most search boxes do), shown in the empty
   * box as a small key on a computer. Typing in another box never triggers it.
   */
  shortcut?: string;
}

/**
 * The list search on its own (P13.S5.6), for a page whose search does not sit in a ListControls row, such as the chats
 * list's header: the same magnifying glass, the earth «مسح البحث» in place of the browser's blue one (UI-B3-17) and
 * focus on its own border only (owner finding of 6 Dec). Its look is ListControls.css's, so the two never differ.
 */
export function SearchBox({ label, placeholder, value, onChange, className = '', shortcut }: SearchBoxProps) {
  const ar = useStandardLanguage() === 'ar';
  const searching = value.length > 0;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!shortcut) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== shortcut || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      const input = box.current?.querySelector('input');
      if (!input || input.getClientRects().length === 0) return;
      event.preventDefault();
      input.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [shortcut]);
  return (
    <div ref={box} className={`standard-list-controls__search${searching ? ' standard-list-controls__search--filled' : ''}${className ? ` ${className}` : ''}`}>
      <Search aria-hidden="true" />
      <TextField
        label={label}
        hideLabel
        value={value}
        onChange={onChange}
        type="search"
        placeholder={placeholder ?? (ar ? 'بحث' : 'Search')}
        autoComplete="off"
        suffix={searching ? (
          <IconButton
            label={ar ? 'مسح البحث' : 'Clear search'}
            icon={<X />}
            className="standard-list-controls__clear-search"
            // RV-CH-1: the clear button leaves with the text, so focus goes back to the search instead of the page.
            onClick={() => { onChange(''); box.current?.querySelector('input')?.focus(); }}
          />
        ) : shortcut ? (
          <kbd className="standard-list-controls__key" aria-hidden="true" title={ar ? `اضغط ${shortcut} للبحث` : `Press ${shortcut} to search`}>{shortcut}</kbd>
        ) : undefined}
      />
    </div>
  );
}

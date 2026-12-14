import { useRef } from 'react';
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
}

/**
 * The list search on its own (P13.S5.6), for a page whose search does not sit in a ListControls row, such as the chats
 * list's header: the same magnifying glass, the earth «مسح البحث» in place of the browser's blue one (UI-B3-17) and
 * focus on its own border only (owner finding of 6 Dec). Its look is ListControls.css's, so the two never differ.
 */
export function SearchBox({ label, placeholder, value, onChange, className = '' }: SearchBoxProps) {
  const ar = useStandardLanguage() === 'ar';
  const searching = value.length > 0;
  const box = useRef<HTMLDivElement>(null);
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
        ) : undefined}
      />
    </div>
  );
}

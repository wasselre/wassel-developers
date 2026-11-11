import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, Clock3, Search, X } from 'lucide-react';
import { Button, IconButton } from './Button';
import { PickerPanel, PickerTrigger } from './PickerPanel';
import { searchMatches } from './search';
import './tokens.css';
import './SearchPicker.css';

export interface SearchOption {
  value: string;
  label: string;
  description?: string;
  keywords?: string;
}

export interface SearchPickerProps {
  label: string;
  options: SearchOption[];
  value: string;
  onChange: (value: string, option: SearchOption) => void;
  recentKey: string;
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  onCreate?: (query: string) => void | Promise<void>;
}

interface OptionRow {
  id: string;
  option: SearchOption;
  recent: boolean;
}

function readRecent(recentKey: string) {
  try {
    const stored = window.localStorage.getItem(`standard-search:${recentKey}`);
    const parsed: unknown = stored ? JSON.parse(stored) : [];
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string').slice(0, 5)
      : [];
  } catch {
    return [];
  }
}

export function SearchPicker({
  label,
  options,
  value,
  onChange,
  recentKey,
  placeholder = 'اختر من القائمة',
  searchPlaceholder = 'ابحث في القائمة',
  disabled = false,
  onCreate,
}: SearchPickerProps) {
  const id = useId();
  const listboxId = `${id}-listbox`;
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState<string[]>([]);
  const [activeId, setActiveId] = useState('');
  const [creating, setCreating] = useState(false);
  const selected = options.find((option) => option.value === value);
  const filtered = options.filter((option) => searchMatches(query, option.label, option.description, option.keywords));
  const recentOptions = query.trim() ? [] : recent.flatMap((recentValue) => {
    const option = options.find((candidate) => candidate.value === recentValue);
    return option ? [option] : [];
  });
  const rows: OptionRow[] = [
    ...recentOptions.map((option, index) => ({ id: `${id}-recent-${index}`, option, recent: true })),
    ...filtered.map((option, index) => ({ id: `${id}-all-${index}`, option, recent: false })),
  ];
  const activeRow = rows.find((row) => row.id === activeId) ?? rows[0];

  const openPicker = () => {
    setQuery('');
    setRecent(readRecent(recentKey));
    setActiveId('');
    setOpen(true);
  };
  const remember = (optionValue: string) => {
    const next = [optionValue, ...recent.filter((item) => item !== optionValue)].slice(0, 5);
    setRecent(next);
    try {
      window.localStorage.setItem(`standard-search:${recentKey}`, JSON.stringify(next));
    } catch {
      return;
    }
  };
  const choose = (option: SearchOption) => {
    onChange(option.value, option);
    remember(option.value);
    setOpen(false);
  };
  const create = async () => {
    const name = query.trim();
    if (!onCreate || !name || creating) return;
    setCreating(true);
    try {
      await onCreate(name);
      setOpen(false);
    } finally {
      setCreating(false);
    }
  };
  const searchKeydown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!rows.length) {
      if (event.key === 'Enter' && query.trim() && onCreate) {
        event.preventDefault();
        void create();
      }
      return;
    }
    const currentIndex = Math.max(0, rows.findIndex((row) => row.id === activeRow?.id));
    let next = currentIndex;
    if (event.key === 'ArrowDown') next = Math.min(rows.length - 1, currentIndex + 1);
    else if (event.key === 'ArrowUp') next = Math.max(0, currentIndex - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = rows.length - 1;
    else if (event.key === 'Enter') {
      event.preventDefault();
      if (activeRow) choose(activeRow.option);
      return;
    } else return;
    event.preventDefault();
    setActiveId(rows[next]?.id ?? '');
  };
  const renderRow = (row: OptionRow) => (
    <button
      key={row.id}
      id={row.id}
      type="button"
      role="option"
      aria-selected={value === row.option.value}
      data-active={activeRow?.id === row.id || undefined}
      tabIndex={-1}
      className="standard-search-picker__option"
      onMouseEnter={() => setActiveId(row.id)}
      onClick={() => choose(row.option)}
    >
      {row.recent && <Clock3 aria-hidden="true" />}
      <span className="standard-search-picker__option-text">
        <span>{row.option.label}</span>
        {row.option.description && <small>{row.option.description}</small>}
      </span>
      {value === row.option.value && <Check aria-hidden="true" />}
    </button>
  );

  const content = (
    <div className="standard-search-picker__content">
      <div className="standard-search-picker__search">
        <Search className="standard-search-picker__search-icon" aria-hidden="true" />
        <input
          type="text"
          value={query}
          aria-label={`ابحث في ${label}`}
          aria-autocomplete="list"
          aria-controls={listboxId}
          aria-activedescendant={activeRow?.id}
          placeholder={searchPlaceholder}
          autoComplete="off"
          data-overlay-initial-focus
          data-picker-initial-focus
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveId('');
          }}
          onKeyDown={searchKeydown}
        />
        {query && <IconButton label="مسح البحث" icon={<X />} className="standard-search-picker__clear" onClick={() => setQuery('')} />}
      </div>
      <div className="standard-search-picker__results" id={listboxId} role="listbox" aria-label={label}>
        {recentOptions.length > 0 && (
          <div role="presentation">
            <h3>آخر ما اخترت</h3>
            {rows.filter((row) => row.recent).map(renderRow)}
          </div>
        )}
        <div role="presentation">
          <h3>{query.trim() ? `النتائج: ${filtered.length}` : 'كل الخيارات'}</h3>
          {rows.filter((row) => !row.recent).map(renderRow)}
        </div>
        {!filtered.length && <p className="standard-search-picker__empty">لا نتائج لـ «{query.trim()}». جرّب كلمة أخرى.</p>}
      </div>
      {onCreate && query.trim() && (
        <Button tone="quiet" busy={creating} className="standard-search-picker__create" onClick={() => create()}>
          إضافة «{query.trim()}»
        </Button>
      )}
    </div>
  );

  return (
    <div ref={containerRef} className="standard-picker standard-search-picker">
      <PickerTrigger
        label={label}
        value={selected?.label ?? value}
        placeholder={placeholder}
        open={open}
        onClick={() => { if (open) setOpen(false); else openPicker(); }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown') return;
          event.preventDefault();
          if (!open) openPicker();
        }}
        icon={<ChevronDown />}
        disabled={disabled}
        role="combobox"
        ariaControls={listboxId}
      />
      <PickerPanel
        open={open}
        onClose={() => setOpen(false)}
        title={label}
        containerRef={containerRef}
        phonePresentation="full-screen"
        className="standard-search-picker__panel"
      >
        {content}
      </PickerPanel>
    </div>
  );
}

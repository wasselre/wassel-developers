import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, Clock3, Plus, Search, X } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { Button, IconButton } from './Button';
import { purgeLegacyRecentChoices, readRecentChoices, recentStorageKey, rememberRecentChoice } from './drafts';
import { FailureBanner } from './FailureBanner';
import { standardDirection, useStandardLanguage } from './language';
import { PickerPanel, PickerTrigger } from './PickerPanel';
import { normalizeArabicSearch, searchMatches } from './search';
import type { QuickAddConfig } from './QuickAdd';
import './QuickAdd.css';
import { userFacingMessage } from './UserFacingError';
import './tokens.css';
import './SearchPicker.css';

export interface SearchOption {
  value: string;
  label: string;
  description?: string;
  keywords?: string;
  /** Visible but not selectable; used when the original choice has a permission or eligibility restriction. */
  disabled?: boolean;
}

export interface SearchPickerProps {
  label: string;
  options: SearchOption[];
  value: string;
  onChange: (value: string, option: SearchOption) => void;
  /**
   * Turns on "Recent choices" under this key, kept per company and per signed-in person and wiped at sign-out.
   * Leave it out (or set noRecent) where the choices themselves are sensitive.
   */
  recentKey?: string;
  /** Never shows or stores recent choices, even when recentKey is set. */
  noRecent?: boolean;
  valueLabel?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  onSearch?: (query: string) => void | Promise<void>;
  onCreate?: (query: string) => SearchOption | Promise<SearchOption>;
  /**
   * Rule A: when the record is not in the list, «إضافة … جديد «النص»» opens a short form in this panel; the saved record
   * is selected. The button follows the record type's create permission (`allowed`); without it the panel says who can
   * add (`deniedReason`). The server refuses the save on its own.
   */
  /** Shows the required asterisk after the label. */
  required?: boolean;
  quickAdd?: QuickAddConfig;
  /**
   * Opens the list, with focus in its search box, as soon as the picker appears: for a pop-up whose only job is to
   * find one record. It opens once; closing it leaves the picker closed until the person opens it again.
   */
  autoOpen?: boolean;
  /** The id of a visible heading that names this field: the box then shows only its value (PickerTrigger). */
  labelledBy?: string;
  /** Show the label to screen readers only: a list's filter beside its search box, whose label is hidden the same way,
   *  so both boxes are one height and line up. Say what is chosen in the value itself («كل الأنواع», not «الكل»). */
  hideLabel?: boolean;
  /** Draw the open card fixed to the screen (PickerPanel), for a box inside a column that scrolls and would cut the
   *  card's bottom off: the chat header's main project box, above the composer (GO 64, 21 Dec 2026). */
  fixedToScreen?: boolean;
}

interface OptionRow {
  id: string;
  option: SearchOption;
  recent: boolean;
}

interface SearchFailure {
  attempt: number;
  message: string;
}

const ROW_LIMIT = 50;

export function SearchPicker({
  label,
  options,
  value,
  onChange,
  recentKey,
  noRecent = false,
  valueLabel,
  placeholder,
  searchPlaceholder,
  disabled = false,
  onSearch,
  onCreate,
  quickAdd,
  required = false,
  autoOpen = false,
  labelledBy,
  hideLabel = false,
  fixedToScreen = false,
}: SearchPickerProps) {
  const language = useStandardLanguage();
  // Keyed on the signed-in auth user, as drafts are: nothing is kept for a signed-out device or shown to another person.
  const userId = useAppStore((state) => state.authUid);
  const recentStorage = noRecent || !recentKey ? null : recentStorageKey(userId, recentKey);
  const id = useId();
  const listboxId = `${id}-listbox`;
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState<string[]>([]);
  const [activeId, setActiveId] = useState('');
  // Where the pointer last really moved. Home/End and the arrows scroll the list under a resting pointer, and the
  // browser then reports the row now under it as entered: only a pointer that moved may take the highlight, so Enter
  // always chooses the row the keys highlighted.
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  const [creating, setCreating] = useState(false);
  const [adding, setAdding] = useState(false);
  const quickAddButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  // What was typed in the short form, kept while the panel is closed (L4.4); cleared on save, back or cancel.
  const quickDraft = useRef<unknown>(undefined);
  const [createdOptions, setCreatedOptions] = useState<SearchOption[]>([]);
  const [createFailure, setCreateFailure] = useState<SearchFailure | null>(null);
  const [searchFailure, setSearchFailure] = useState<SearchFailure | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchVersion, setSearchVersion] = useState(0);
  const failureCount = useRef(0);
  const searchRequest = useRef(0);
  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;
  const serverSearch = Boolean(onSearch);

  const availableOptions = [...options, ...createdOptions].filter((option, index, all) =>
    all.findIndex((candidate) => candidate.value === option.value) === index);
  const selected = availableOptions.find((option) => option.value === value);
  const filtered = availableOptions.filter((option) => searchMatches(query, option.label, option.description, option.keywords));
  const recentOptions = query.trim() ? [] : recent.flatMap((recentValue) => {
    const option = availableOptions.find((candidate) => candidate.value === recentValue);
    return option ? [option] : [];
  });
  const recentValues = new Set(recentOptions.map((option) => option.value));
  const remaining = query.trim() ? filtered : filtered.filter((option) => !recentValues.has(option.value));
  const visible = remaining.slice(0, Math.max(0, ROW_LIMIT - recentOptions.length));
  const total = recentOptions.length + remaining.length;
  const rows: OptionRow[] = [
    ...recentOptions.map((option, index) => ({ id: `${id}-recent-${index}`, option, recent: true })),
    ...visible.map((option, index) => ({ id: `${id}-all-${index}`, option, recent: false })),
  ];
  const selectableRows = rows.filter((row) => !row.option.disabled);
  const activeRow = selectableRows.find((row) => row.id === activeId) ?? selectableRows[0];
  // No add button for text that is already an option: compared as search compares it (hamza and alef forms, taa
  // marbuta, diacritics, digits, letter case, repeated spaces), so «افق الملقا» does not add a second «أفق الملقا».
  const typed = normalizeArabicSearch(query);
  const canCreate = Boolean(onCreate && typed)
    && !availableOptions.some((option) => normalizeArabicSearch(option.label) === typed);
  const createButton = useRef<HTMLButtonElement>(null);
  // Rule A: offered for any typed text, also under close results, because similar is not the same record.
  const quickAddOffered = Boolean(quickAdd && query.trim() && !searching);

  useEffect(() => {
    if (!open || !serverSearch) {
      setSearching(false);
      return;
    }
    const request = ++searchRequest.current;
    setSearching(true);
    setSearchFailure(null);
    const timer = window.setTimeout(() => {
      Promise.resolve(onSearchRef.current?.(query)).then(() => {
        if (searchRequest.current === request) setSearching(false);
      }, (reason) => {
        if (searchRequest.current !== request) return;
        setSearching(false);
        setSearchFailure({
          attempt: ++failureCount.current,
          message: userFacingMessage(reason, language === 'ar'
            ? 'تعذر البحث. بياناتك ما زالت هنا.'
            : 'Search failed. Your data is still here.'),
        });
      });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [language, open, query, searchVersion, serverSearch]);

  useEffect(() => {
    purgeLegacyRecentChoices();
  }, []);

  const autoOpened = useRef(false);
  useEffect(() => {
    if (!autoOpen || disabled || autoOpened.current) return;
    autoOpened.current = true;
    openPicker();
  });

  useEffect(() => {
    const active = activeRow?.id;
    if (!active || typeof document === 'undefined') return;
    document.getElementById(active)?.scrollIntoView({ block: 'nearest' });
  }, [activeRow?.id]);

  const openPicker = () => {
    // An unfinished short form comes back as it was left (its draft is kept in quickDraft).
    if (!adding) setQuery('');
    setRecent(readRecentChoices(recentStorage));
    setActiveId('');
    setCreateFailure(null);
    setSearchFailure(null);
    setOpen(true);
  };
  const remember = (optionValue: string) => {
    if (!recentStorage) return;
    setRecent(rememberRecentChoice(recentStorage, recent, optionValue));
  };
  const choose = (option: SearchOption) => {
    if (disabled || option.disabled || !availableOptions.some((current) => current.value === option.value && !current.disabled)) return;
    onChange(option.value, option);
    remember(option.value);
    setOpen(false);
  };
  const create = async () => {
    const name = query.trim();
    if (!onCreate || !name || creating) return;
    setCreating(true);
    setCreateFailure(null);
    try {
      const created = await onCreate(name);
      if (!created || !created.value || !created.label.trim()) throw new Error('A created option needs a value and label.');
      setCreatedOptions((current) => [...current.filter((option) => option.value !== created.value), created]);
      onChange(created.value, created);
      remember(created.value);
      setOpen(false);
    } catch (reason) {
      setCreateFailure({
        attempt: ++failureCount.current,
        message: userFacingMessage(reason, language === 'ar'
          ? 'لم تتم الإضافة. النص ما زال هنا، ويمكنك إعادة المحاولة.'
          : 'Could not add the item. Your text is still here; you can try again.'),
      });
      throw reason;
    } finally {
      setCreating(false);
    }
  };
  const finishQuickAdd = (created: SearchOption) => {
    if (!created?.value || !created.label?.trim()) return;
    setCreatedOptions((current) => [...current.filter((option) => option.value !== created.value), created]);
    onChange(created.value, created);
    remember(created.value);
    quickDraft.current = undefined;
    setAdding(false);
    setOpen(false);
  };
  const backFromQuickAdd = () => {
    quickDraft.current = undefined;
    setAdding(false);
    window.setTimeout(() => searchInput.current?.focus(), 0);
  };
  const searchKeydown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!selectableRows.length) {
      // Nothing to choose: Enter moves to the add line (the person still presses it) and never sends the form around.
      if (event.key === 'Enter' && quickAddOffered) {
        event.preventDefault();
        quickAddButton.current?.focus();
        return;
      }
      // Adding an option changes the field for everyone in the company, so Enter only moves to the add button:
      // the person still taps it (Records BW-2).
      if (event.key === 'Enter' && canCreate) {
        event.preventDefault();
        createButton.current?.focus();
      }
      return;
    }
    const currentIndex = Math.max(0, selectableRows.findIndex((row) => row.id === activeRow?.id));
    let next = currentIndex;
    if (event.key === 'ArrowDown') next = Math.min(selectableRows.length - 1, currentIndex + 1);
    else if (event.key === 'ArrowUp') next = Math.max(0, currentIndex - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = selectableRows.length - 1;
    else if (event.key === 'Enter') {
      event.preventDefault();
      if (activeRow) choose(activeRow.option);
      return;
    } else return;
    event.preventDefault();
    setActiveId(selectableRows[next]?.id ?? '');
  };
  const renderRow = (row: OptionRow) => (
    <button
      key={row.id}
      id={row.id}
      type="button"
      role="option"
      aria-selected={value === row.option.value}
      disabled={row.option.disabled}
      aria-disabled={row.option.disabled || undefined}
      data-active={activeRow?.id === row.id || undefined}
      tabIndex={-1}
      className="standard-search-picker__option"
      onPointerMove={(event) => {
        // A finger dragging the list scrolls it; only a mouse or pen hovering moves the highlight.
        if (event.pointerType === 'touch') return;
        const last = lastPointer.current;
        if (last && last.x === event.clientX && last.y === event.clientY) return;
        lastPointer.current = { x: event.clientX, y: event.clientY };
        if (!row.option.disabled && activeRow?.id !== row.id) setActiveId(row.id);
      }}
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

  const resultCount = language === 'ar'
    ? `النتائج: ${total}${total > ROW_LIMIT ? ` — يُعرض ${ROW_LIMIT}. اكتب أكثر لتضييقها` : ''}`
    : `Results: ${total}${total > ROW_LIMIT ? ` — showing ${ROW_LIMIT}; type more to narrow them down` : ''}`;
  const content = (
    <div className="standard-search-picker__content">
      {createFailure && (
        <FailureBanner
          message={createFailure.message}
          attempt={createFailure.attempt}
          onRetry={create}
          onClose={() => setCreateFailure(null)}
        />
      )}
      {searchFailure && (
        <FailureBanner
          message={searchFailure.message}
          attempt={searchFailure.attempt}
          onRetry={() => setSearchVersion((current) => current + 1)}
          onClose={() => setSearchFailure(null)}
        />
      )}
      <div className="standard-search-picker__search">
        <Search className="standard-search-picker__search-icon" aria-hidden="true" />
        <input
          type="text"
          value={query}
          role="combobox"
          aria-label={language === 'ar' ? `ابحث في ${label}` : `Search ${label}`}
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls={listboxId}
          aria-activedescendant={activeRow?.id}
          placeholder={searchPlaceholder ?? (language === 'ar' ? 'ابحث في القائمة' : 'Search the list')}
          autoComplete="off"
          ref={searchInput}
          data-overlay-initial-focus
          data-picker-initial-focus
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveId('');
          }}
          onKeyDown={searchKeydown}
        />
        {query && <IconButton label={language === 'ar' ? 'مسح البحث' : 'Clear search'} icon={<X />} className="standard-search-picker__clear" onClick={() => setQuery('')} />}
      </div>
      <p className="standard-search-picker__count">{searching ? (language === 'ar' ? 'جارٍ البحث…' : 'Searching…') : resultCount}</p>
      <div className="standard-search-picker__results" id={listboxId} role="listbox" aria-label={label}>
        {recentOptions.length > 0 && (
          <div role="group" aria-labelledby={`${id}-recent-heading`}>
            <h3 id={`${id}-recent-heading`}>{language === 'ar' ? 'آخر ما اخترت' : 'Recent choices'}</h3>
            {rows.filter((row) => row.recent).map(renderRow)}
          </div>
        )}
        {visible.length > 0 && (
          <div role="group" aria-labelledby={`${id}-all-heading`}>
            <h3 id={`${id}-all-heading`}>{query.trim() ? (language === 'ar' ? 'النتائج' : 'Matches') : (language === 'ar' ? 'كل الخيارات' : 'All choices')}</h3>
            {rows.filter((row) => !row.recent).map(renderRow)}
          </div>
        )}
      </div>
      {!filtered.length && !searching && (
        <p className="standard-search-picker__empty">{quickAddOffered && quickAdd?.allowed
          ? (language === 'ar' ? `لا نتائج لـ «${query.trim()}».` : `No results for “${query.trim()}”.`)
          : (language === 'ar' ? `لا نتائج لـ «${query.trim()}». جرّب كلمة أخرى.` : `No results for “${query.trim()}”. Try another search.`)}</p>
      )}
      {canCreate && (
        <Button
          ref={createButton}
          tone="quiet"
          busy={creating}
          className="standard-search-picker__create"
          onClick={async () => {
            try {
              await create();
            } catch {
              return;
            }
          }}
        >
          {language === 'ar' ? `إضافة «${query.trim()}»` : `Add “${query.trim()}”`}
        </Button>
      )}
      {quickAddOffered && quickAdd && (quickAdd.allowed ? (
        <Button
          ref={quickAddButton}
          tone="quiet"
          icon={<Plus />}
          className="standard-search-picker__quick-add"
          disabled={disabled}
          onClick={() => setAdding(true)}
        >
          {language === 'ar' ? `${quickAdd.addLabel} «${query.trim()}»` : `${quickAdd.addLabel} “${query.trim()}”`}
        </Button>
      ) : quickAdd.deniedReason ? (
        <p className="standard-search-picker__quick-add-denied">{quickAdd.deniedReason}</p>
      ) : null)}
    </div>
  );
  const quickAddContent = adding && quickAdd?.allowed ? (
    <div className="standard-search-picker__content">
      {quickAdd.form({ query: query.trim(), done: finishQuickAdd, back: backFromQuickAdd, draft: quickDraft })}
    </div>
  ) : null;

  return (
    <div ref={containerRef} className="standard-picker standard-search-picker" dir={standardDirection(language)}>
      <PickerTrigger
        label={label}
        required={required}
        value={selected?.label ?? (value ? valueLabel?.trim() || (language === 'ar' ? 'الاختيار غير متاح' : 'Selection unavailable') : '')}
        placeholder={placeholder ?? (language === 'ar' ? 'اختر من القائمة' : 'Choose from the list')}
        open={open}
        onClick={() => { if (open) setOpen(false); else openPicker(); }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown') return;
          event.preventDefault();
          if (!open) openPicker();
        }}
        icon={<ChevronDown />}
        disabled={disabled}
        labelledBy={labelledBy}
        hideLabel={hideLabel}
      />
      <PickerPanel
        open={open}
        onClose={(reason) => {
          // While the short form is open, Escape on a computer goes back to the results. Any other close keeps the short
          // form and its draft for when the field is opened again (L4.4), so only one panel is ever open.
          if (adding && reason === 'escape') { backFromQuickAdd(); return false; }
          setOpen(false);
        }}
        title={label}
        containerRef={containerRef}
        phonePresentation="full-screen"
        fixedToScreen={fixedToScreen}
        className={`standard-search-picker__panel${fixedToScreen ? ' standard-search-picker__panel--tall' : ''}`}
      >
        {quickAddContent ?? content}
      </PickerPanel>
      {adding && !open && quickAdd?.allowed && (
        <p className="standard-search-picker__pending" role="status">
          {language === 'ar' ? 'إضافة لم تكتمل بعد: افتح الحقل لإكمالها أو إلغائها.' : 'An addition is not finished yet: open the field to complete or cancel it.'}
        </p>
      )}
    </div>
  );
}

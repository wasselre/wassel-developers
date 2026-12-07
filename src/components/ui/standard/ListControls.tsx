import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import { Button, IconButton } from './Button';
import { FilterChip } from './Chips';
import { TextField } from './Field';
import { Num } from './Num';
import { Overlay } from './Overlay';
import { standardDirection, useStandardLanguage } from './language';
import './tokens.css';
import './ListControls.css';

export interface ListView {
  key: string;
  label: string;
  count: number;
}

export interface QuickFilter {
  key: string;
  label: string;
}

/** A filter chosen anywhere (a person picker, a project sheet), shown as a removable chip (BW-6). */
export interface ActiveFilter {
  key: string;
  label: string;
  onRemove: () => void;
}

export interface ListControlsProps {
  views: ListView[];
  activeView: string;
  onViewChange: (key: string) => void;
  search: string;
  onSearchChange: (value: string) => void;
  quickFilters: QuickFilter[];
  activeFilters: string[];
  onActiveFiltersChange: (keys: string[]) => void;
  /** Filters from other controls; they count towards "مسح الكل" and the no-results state. */
  extraFilters?: ActiveFilter[];
  /** Pickers for person, project, stage… opened from "المزيد من التصفية" in a sheet. */
  moreFilters?: ReactNode;
  moreFiltersLabel?: string;
  resultCount: number;
  /** The one clear callback: the caller empties the search and every filter. */
  onClearFilters: () => void;
  searchLabel?: string;
  searchPlaceholder?: string;
}

/** True when the chip row is wider than its box, so the fade shows only when something is hidden (UI-B3-11). */
function useOverflow() {
  const ref = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setOverflowing(element.scrollWidth > element.clientWidth + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  });
  return [ref, overflowing] as const;
}

export function ListControls({
  views,
  activeView,
  onViewChange,
  search,
  onSearchChange,
  quickFilters,
  activeFilters,
  onActiveFiltersChange,
  extraFilters = [],
  moreFilters,
  moreFiltersLabel,
  resultCount,
  onClearFilters,
  searchLabel,
  searchPlaceholder,
}: ListControlsProps) {
  const language = useStandardLanguage();
  const direction = standardDirection(language);
  const [moreOpen, setMoreOpen] = useState(false);
  const hasQuick = quickFilters.length > 0 || Boolean(moreFilters);
  const [quickRef, overflowing] = useOverflow();
  const chips: ActiveFilter[] = [
    ...quickFilters.filter((filter) => activeFilters.includes(filter.key)).map((filter) => ({
      key: filter.key,
      label: filter.label,
      onRemove: () => onActiveFiltersChange(activeFilters.filter((key) => key !== filter.key)),
    })),
    ...extraFilters,
  ];
  const searching = search.trim().length > 0;
  const filtered = searching || chips.length > 0;
  const moreLabel = moreFiltersLabel ?? (language === 'ar' ? 'المزيد من التصفية' : 'More filters');

  return (
    <div className="standard-list-controls" dir={direction}>
      {views.length > 0 && (
        <div className="standard-list-controls__views" role="group" aria-label={language === 'ar' ? 'العروض المحفوظة' : 'Saved views'}>
          {views.map((view) => (
            <button
              key={view.key}
              type="button"
              className="standard-list-controls__view"
              aria-pressed={activeView === view.key}
              onClick={() => onViewChange(view.key)}
            >
              <span>{view.label}</span>
              <Num className="standard-list-controls__view-count">{view.count}</Num>
            </button>
          ))}
        </div>
      )}
      <div className={`standard-list-controls__search${searching ? ' standard-list-controls__search--filled' : ''}`}>
        <Search aria-hidden="true" />
        <TextField
          label={searchLabel ?? (language === 'ar' ? 'بحث في القائمة' : 'Search the list')}
          value={search}
          onChange={(value) => onSearchChange(value)}
          type="search"
          placeholder={searchPlaceholder ?? (language === 'ar' ? 'الاسم أو الرقم' : 'Name or number')}
          autoComplete="off"
          suffix={searching ? (
            <IconButton
              label={language === 'ar' ? 'مسح البحث' : 'Clear search'}
              icon={<X />}
              className="standard-list-controls__clear-search"
              onClick={() => onSearchChange('')}
            />
          ) : undefined}
        />
      </div>
      <div className="standard-list-controls__quick-heading">
        {/* No chips and no More filters: no «Quick filters» label over an empty row (7 Dec 2026). */}
        {hasQuick ? <span>{language === 'ar' ? 'تصفية سريعة' : 'Quick filters'}</span> : <span />}
        <span className="standard-list-controls__count" role="status" aria-live="polite">
          {language === 'ar' ? 'النتائج:' : 'Results:'} <Num>{resultCount}</Num>
        </span>
      </div>
      {hasQuick && <div className={`standard-list-controls__quick-mask${overflowing ? ' standard-list-controls__quick-mask--overflow' : ''}`} data-overflow={overflowing || undefined}>
        <div ref={quickRef} className="standard-list-controls__quick">
          {quickFilters.map((filter) => (
            <FilterChip
              key={filter.key}
              pressed={activeFilters.includes(filter.key)}
              onChange={(pressed) => onActiveFiltersChange(pressed
                ? [...activeFilters, filter.key]
                : activeFilters.filter((key) => key !== filter.key))}
            >
              {filter.label}
            </FilterChip>
          ))}
          {moreFilters && (
            <button type="button" className="standard-list-controls__more" aria-haspopup="dialog" onClick={() => setMoreOpen(true)}>
              <SlidersHorizontal aria-hidden="true" />
              <span>{moreLabel}</span>
            </button>
          )}
        </div>
      </div>}
      {chips.length > 0 && (
        <div className="standard-list-controls__active" role="group" aria-label={language === 'ar' ? 'عوامل التصفية النشطة' : 'Active filters'}>
          {chips.map((filter) => (
            <span key={filter.key} className="standard-list-controls__active-chip">
              <span>{filter.label}</span>
              <IconButton
                label={language === 'ar' ? `إزالة تصفية ${filter.label}` : `Remove ${filter.label} filter`}
                icon={<X />}
                onClick={filter.onRemove}
              />
            </span>
          ))}
          {chips.length >= 2 && <Button tone="quiet" onClick={onClearFilters}>{language === 'ar' ? 'مسح الكل' : 'Clear all'}</Button>}
        </div>
      )}
      {resultCount === 0 && filtered && (
        <div className="standard-list-controls__empty" role="status">
          <p>{language === 'ar'
            ? `لا نتائج${searching ? ` لـ «${search.trim()}»` : ''}. امسح عوامل التصفية أو جرّب بحثاً آخر.`
            : `No results${searching ? ` for “${search.trim()}”` : ''}. Clear the filters or try another search.`}</p>
          <Button tone="secondary" onClick={onClearFilters}>{language === 'ar' ? 'مسح عوامل التصفية' : 'Clear filters'}</Button>
        </div>
      )}
      {moreFilters && (
        <Overlay
          open={moreOpen}
          onClose={() => setMoreOpen(false)}
          title={moreLabel}
          // UI-5 / P8.2: the sheet covers the list, so its closing button carries the live result count.
          primary={{ label: language === 'ar' ? `عرض النتائج (${resultCount})` : `Show results (${resultCount})`, onClick: () => setMoreOpen(false) }}
        >
          {moreFilters}
        </Overlay>
      )}
    </div>
  );
}

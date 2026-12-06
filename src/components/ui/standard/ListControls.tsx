import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react';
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
  /** Leave out when the count is not known yet (the read does not hold those rows); the tab then shows a dash. */
  count?: number;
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
  /** P6.1: how many views a phone shows before "المزيد" opens the rest in a sheet (default 3). */
  phoneViews?: number;
}

/**
 * P6.1: the views a phone shows in the row and the ones "المزيد" holds. The chosen view is always in the row: when it
 * is one of the rest, it takes the row's last place, so the person always sees which view is on.
 */
export function phoneViewSplit(views: ListView[], activeView: string, shown = 3): { row: ListView[]; more: ListView[] } {
  if (views.length <= shown + 1) return { row: views, more: [] };
  const row = views.slice(0, shown);
  const active = views.find((view) => view.key === activeView);
  if (active && !row.includes(active)) row[shown - 1] = active;
  return { row, more: views.filter((view) => !row.includes(view)) };
}

const NARROW = '(max-width: 767px)';
/** useNarrowScreen, tolerant of a page or test with no matchMedia (the list must render anywhere it did before P6.1). */
function usePhoneWidth() {
  const supported = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function';
  const [narrow, setNarrow] = useState(() => supported() && window.matchMedia(NARROW).matches);
  useEffect(() => {
    if (!supported()) return;
    const query = window.matchMedia(NARROW);
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return narrow;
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
  phoneViews = 3,
}: ListControlsProps) {
  const language = useStandardLanguage();
  const direction = standardDirection(language);
  const [moreOpen, setMoreOpen] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const phone = usePhoneWidth();
  const split = phone ? phoneViewSplit(views, activeView, phoneViews) : { row: views, more: [] };
  const moreViewsLabel = language === 'ar' ? 'المزيد' : 'More';
  const hasQuick = quickFilters.length > 0 || !!moreFilters;
  const viewButton = (view: ListView, onPick: () => void) => (
    <button
      key={view.key}
      type="button"
      className={`standard-list-controls__view${view.count === 0 ? ' standard-list-controls__view--zero' : ''}`}
      aria-pressed={activeView === view.key}
      onClick={onPick}
    >
      <span>{view.label}</span>
      {view.count === undefined
        ? <span className="standard-list-controls__view-count" aria-label={language === 'ar' ? 'العدد غير مقروء' : 'Count not read'}>—</span>
        : <Num className="standard-list-controls__view-count">{view.count}</Num>}
    </button>
  );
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
          {split.row.map((view) => viewButton(view, () => onViewChange(view.key)))}
          {split.more.length > 0 && (
            <button type="button" className="standard-list-controls__view standard-list-controls__view--more" aria-haspopup="dialog" onClick={() => setViewsOpen(true)}>
              <span>{moreViewsLabel}</span>
              <ChevronDown aria-hidden="true" />
            </button>
          )}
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
      {/* W6/P8.2: no "Quick filters" heading (and no empty chip row) when the list has no filters; the count stays. */}
      <div className="standard-list-controls__quick-heading">
        {hasQuick && <span>{language === 'ar' ? 'تصفية سريعة' : 'Quick filters'}</span>}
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
      {split.more.length > 0 && (
        <Overlay open={viewsOpen} onClose={() => setViewsOpen(false)} title={language === 'ar' ? 'العروض الأخرى' : 'Other views'}>
          <div className="standard-list-controls__views standard-list-controls__views--sheet" role="group" aria-label={language === 'ar' ? 'العروض الأخرى' : 'Other views'}>
            {split.more.map((view) => viewButton(view, () => { onViewChange(view.key); setViewsOpen(false); }))}
          </div>
        </Overlay>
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

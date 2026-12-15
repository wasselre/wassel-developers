import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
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
  /**
   * Leave out when the count is not known (the read does not hold those rows): the chip then shows no number, never a
   * false zero. A text count says a capped or partial number as it is ("+50").
   */
  count?: number | string;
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
  /** Leave out for a list with no views, such as one whose key-figure boxes are its filter (P13.S3.4). */
  views?: ListView[];
  activeView?: string;
  onViewChange?: (key: string) => void;
  search: string;
  onSearchChange: (value: string) => void;
  quickFilters: QuickFilter[];
  activeFilters: string[];
  onActiveFiltersChange: (keys: string[]) => void;
  /** Filters from other controls; they count towards "مسح الكل" and the no-results state. */
  extraFilters?: ActiveFilter[];
  /**
   * P13.S3.4: how many filters are on outside this row that show as pressed with their own figure, such as a key-figure
   * box above the list. They count towards «مسح الكل» and the no-results state, but draw no chip here, so no filter is
   * offered twice; the pressed box is the way to undo it, and `onClearFilters` must clear it too. A pressed box whose
   * figure is the row count never brings the count out by itself: the box already says how many (P13.S2.2), so the
   * count waits for a search, a chip or a sheet filter to narrow the list further.
   */
  outsideFiltersOn?: number;
  /**
   * Whether the pressed box's figure is the number of rows it leaves (default true). Pass false while a box whose figure
   * is an amount («المتأخر (ر.س)») is pressed: nothing else then says how many rows match, so the count shows.
   */
  outsideFigureIsCount?: boolean;
  /**
   * P13.S5.6: set when the page already shows the list's total elsewhere, in a «الكل» box, a view's count or the title.
   * The count then shows only while a search, a chip or a sheet filter is on, so the total never shows twice. Leave it
   * out on a list whose total shows nowhere else: the count then stays in view (P13.S8.1).
   */
  totalShownElsewhere?: boolean;
  /** Pickers for person, project, stage… opened from "المزيد من التصفية" in a sheet. */
  moreFilters?: ReactNode;
  moreFiltersLabel?: string;
  resultCount: number;
  /**
   * A page's own filter boxes, drawn right after the search and before the rest of the row, so Tab passes them in the order
   * the eye does. Left out, nothing changes.
   */
  afterSearch?: ReactNode;
  /** The one clear callback: the caller empties the search and every filter. "مسح الكل" also returns to the default view. */
  onClearFilters: () => void;
  searchLabel?: string;
  searchPlaceholder?: string;
  /** P6.1: how many views a phone shows before "المزيد" opens the rest in a sheet (default 3). */
  phoneViews?: number;
  /** The search, then the filters in full rows under it, at any window width: for a page too narrow to share the line. */
  stacked?: boolean;
  /**
   * UI-P13M-7: on a computer, fold views into «المزيد» when that keeps the filter row on one line, always keeping the
   * chosen view and the home view in the row. Off by default: a list's views are its small visible switch (P13,
   * coordinator 8 Dec 2026), so each stays in the row and the row wraps as before; a page whose views crowd its row
   * (Collections) opts in.
   */
  fitViews?: boolean;
  /**
   * The view the list starts on, which "مسح الكل" returns to. Default: the view the list first opened with on this
   * page in this visit (see `openedView`), else the first view. That fits a list that starts on its last view («الكل»)
   * when it is first opened from the menu; a list that may first be opened from a link to another view, and starts
   * on neither its first view nor that one, should name it.
   */
  defaultView?: string;
  /**
   * What the views are, for a screen reader: the row's group and the «المزيد» sheet (default «العروض المحفوظة» and
   * «العروض الأخرى»). A list whose views are its stages names them so («مراحل الصفقات», UI-DL-3).
   */
  viewsLabel?: string;
  moreViewsLabel?: string;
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

/**
 * The view a list opened with, read when its views first include the chosen one; `null` until then. When the page
 * was opened from a link that chose that view (a query value equal to it), the list did not start there, so the first
 * view stands in.
 */
export function openedView(views: ListView[], activeView: string, query: string): string | null {
  if (!views.some((view) => view.key === activeView)) return null;
  const fromLink = Array.from(new URLSearchParams(query).values()).includes(activeView);
  return fromLink ? views[0]!.key : activeView;
}

/**
 * The view each list first opened with in this visit, by page and view set, so a list drawn again (after a record
 * opened over it and closed, or after a reload of its section) keeps its real start although the address now holds
 * the view the person chose (BW-1).
 */
const openedViews = new Map<string, string>();
/** Forgets every remembered starting view (tests). */
export function forgetOpenedViews() { openedViews.clear(); }

function useOpenedView(views: ListView[], activeView: string): string | null {
  const [opened, setOpened] = useState<string | null>(null);
  if (opened !== null) return opened;
  const location = typeof window !== 'undefined' ? window.location : undefined;
  const key = `${location?.pathname ?? ''}|${views.map((view) => view.key).join(',')}`;
  const now = views.length ? openedViews.get(key) ?? openedView(views, activeView, location?.search ?? '') : null;
  if (now !== null) {
    openedViews.set(key, now);
    // Kept from the first render that has it (React's "information from previous renders" pattern).
    setOpened(now);
  }
  return now;
}

const NO_VIEWS: ListView[] = [];

/**
 * How many filters are on, for "مسح الكل" (P8.4: shown from two): every pressed quick chip, every filter chosen in the
 * sheet, and a view other than the starting one (`defaultView` here; the component passes its starting view).
 */
export function filtersOn({ views = NO_VIEWS, activeView = '', defaultView, activeFilters, quickFilters, extraFilters = [] }: Pick<ListControlsProps,
  'views' | 'activeView' | 'defaultView' | 'activeFilters' | 'quickFilters' | 'extraFilters'>): number {
  const home = defaultView ?? views[0]?.key;
  const viewOn = views.length > 0 && home !== undefined && activeView !== home && views.some((view) => view.key === activeView);
  const quickOn = quickFilters.filter((filter) => activeFilters.includes(filter.key)).length;
  return quickOn + extraFilters.length + (viewOn ? 1 : 0);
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

/** The filter row may wrap to this many lines on a phone; past that it becomes one line that swipes sideways (P8.3). */
const PHONE_LINES = 3;

/**
 * Phone: the row wraps (owner decision 2026-12-06, one filter row), unless it would take more than three lines, when it
 * falls back to one sideways line with a fade at its end, shown only while something is hidden (UI-B3-11).
 */
function usePhoneRowLayout(phone: boolean, content: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const width = useRef(0);

  useLayoutEffect(() => {
    const row = ref.current;
    if (!row) return;
    if (!phone) {
      setScroll(false);
      setOverflowing(false);
      return;
    }
    const measure = () => {
      const chip = row.querySelector<HTMLElement>('.standard-filter-chip, .standard-list-controls__view');
      const line = chip ? chip.offsetHeight : 44;
      const gap = 8;
      // Measure the wrapped height with the row wrapping, whatever it shows now.
      row.classList.remove('standard-list-controls__filters--scroll');
      const tooTall = row.scrollHeight > PHONE_LINES * line + (PHONE_LINES - 1) * gap + 2;
      row.classList.toggle('standard-list-controls__filters--scroll', tooTall);
      setScroll(tooTall);
      setOverflowing(tooTall && row.scrollWidth > row.clientWidth + 1);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      // Only a new width can change how many lines the row takes; its own height changes when the measure toggles.
      if (Math.abs(row.clientWidth - width.current) < 1) return;
      width.current = row.clientWidth;
      measure();
    });
    width.current = row.clientWidth;
    observer.observe(row);
    return () => observer.disconnect();
  }, [phone, content]);

  return [ref, scroll, overflowing] as const;
}

const noViewChange = () => undefined;

/**
 * UI-P13M-7 (P13.S5.6, owner rule 12): on a computer the filter row is one line. While it wraps, the views step down
 * into «المزيد», the chosen view kept in the row as on a phone: all, then all but two (More never holds a single view),
 * then one fewer each step, down to `least`, the views the row always holds (computerViewKeep). Returns the next number
 * of views to show, or null when there is no step left. When even those leave the row wrapping, the row keeps the most
 * views that take its fewest lines (ViewFit).
 */
export function computerViewStep(viewCount: number, shown: number, least = 1): number | null {
  if (viewCount < 3) return null;
  const next = shown >= viewCount - 1 ? viewCount - 2 : shown - 1;
  return next >= Math.max(1, least) ? next : null;
}

/**
 * The views a computer's row always holds (UI-P13M-7): the chosen view, and the list's home view, whose count is the
 * whole list while it is filtered (UI-PROP-3, P13.S2.2) and which keeps going back one click (BW-3). Until train 19
 * the last fold left the chosen view alone, and the units list at 1366 hid «كل الوحدات» and its count in «المزيد»
 * (property.mjs, GitHub run 48103334750).
 */
export function computerViewKeep(views: ListView[], activeView: string, home: string | undefined): ListView[] {
  return [activeView, home]
    .map((key) => views.find((view) => view.key === key))
    .filter((view, index, all): view is ListView => view !== undefined && all.indexOf(view) === index);
}

/**
 * The computer's split (UI-P13M-7): the first `shown` views, never fewer than the views kept (computerViewKeep), each
 * kept view taking the row's last place not already holding a kept view. More never holds a single view.
 */
export function computerViewSplit(views: ListView[], activeView: string, home: string | undefined, shown: number): { row: ListView[]; more: ListView[] } {
  const keep = computerViewKeep(views, activeView, home);
  const size = Math.max(shown, keep.length);
  if (views.length - size < 2) return { row: views, more: [] };
  const row = views.slice(0, size);
  for (const view of keep) {
    if (row.includes(view)) continue;
    for (let at = row.length - 1; at >= 0; at -= 1) {
      if (!keep.includes(row[at]!)) { row[at] = view; break; }
    }
  }
  return { row, more: views.filter((view) => !row.includes(view)) };
}

/** The row's own items, whose centres say how many lines it takes (the quiet count takes no space and is left out). */
const ROW_ITEMS = [
  '.standard-list-controls__filters-label', '.standard-list-controls__view', '.standard-filter-chip',
  '.standard-list-controls__more', '.standard-list-controls__active-chip', '.standard-list-controls__clear-all',
  '.standard-list-controls__count:not(.standard-list-controls__count--quiet)',
].join(', ');

/** How many lines the row takes: an item whose centre is more than 12 px below the one before it starts a line. */
function rowLines(row: HTMLElement): number {
  const centres = [...row.querySelectorAll<HTMLElement>(ROW_ITEMS)]
    .map((item) => item.getBoundingClientRect())
    .filter((box) => box.width > 0 && box.height > 0)
    .map((box) => box.top + box.height / 2)
    .sort((a, b) => a - b);
  return centres.reduce((lines, centre, index) => (index > 0 && centre - centres[index - 1]! > 12 ? lines + 1 : lines), centres.length ? 1 : 0);
}

/**
 * The computer's views fold. `shown`: how many views the row holds. `narrow`: the search beside the row has given up
 * its extra width (RV-QC19-1, 14 Dec 2026: the collections list at 858 px in Arabic had no room for the chosen view
 * beside «الكل» and «المزيد», and every view came back on two lines); it is the last step, after the views' last
 * fold. `settled`: no step is left; measuring waits for the next refit. `best`, during a pass that has not reached
 * one line: the most views seen at the fewest lines, which the row keeps when no step makes it one line. A refit
 * starts from every view and the full search; a pass that starts from the current fold (filtering made the row wrap)
 * never shows more views than it had (UI-LVF-1).
 */
type ViewFit = { shown: number; narrow: boolean; settled: boolean; best: { shown: number; narrow: boolean; lines: number } | null };
const FULL_FIT: ViewFit = { shown: Number.POSITIVE_INFINITY, narrow: false, settled: false, best: null };

export function ListControls({
  views = NO_VIEWS,
  activeView = '',
  onViewChange = noViewChange,
  search,
  onSearchChange,
  quickFilters,
  activeFilters,
  onActiveFiltersChange,
  extraFilters = [],
  outsideFiltersOn = 0,
  outsideFigureIsCount = true,
  totalShownElsewhere = false,
  moreFilters,
  moreFiltersLabel,
  resultCount,
  afterSearch,
  onClearFilters,
  searchLabel,
  searchPlaceholder,
  phoneViews = 3,
  fitViews = false,
  stacked = false,
  defaultView,
  viewsLabel,
  moreViewsLabel,
}: ListControlsProps) {
  const language = useStandardLanguage();
  const ar = language === 'ar';
  const direction = standardDirection(language);
  const rowLabelId = useId();
  const [moreOpen, setMoreOpen] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const phone = usePhoneWidth();
  // On a computer every view shows until the row would wrap (see computerViewStep and ViewFit).
  const [viewFit, setViewFit] = useState<ViewFit>(FULL_FIT);
  const opened = useOpenedView(views, activeView);
  const home = defaultView ?? opened ?? views[0]?.key;
  // A computer folds only on a page that asks (fitViews); otherwise every view stays in its row.
  const fit = fitViews && !phone;
  const split = phone ? phoneViewSplit(views, activeView, phoneViews)
    : fit ? computerViewSplit(views, activeView, home, viewFit.shown) : { row: views, more: [] };
  const hasQuick = quickFilters.length > 0 || !!moreFilters;
  const hasRow = views.length > 0 || hasQuick || extraFilters.length > 0;
  const searching = search.trim().length > 0;
  const quickOn = quickFilters.filter((filter) => activeFilters.includes(filter.key));
  // A search, chip or sheet filter in this row narrows the list. With a pressed box outside the row, the list is
  // filtered too: both bring «مسح الكل» and the no-results message. A view alone is neither (DataList says it is empty).
  const narrowed = searching || quickOn.length > 0 || extraFilters.length > 0;
  const filtered = narrowed || outsideFiltersOn > 0;
  // P13.S5.6 / P13.S2.2: the count is drawn unless the same figure already shows, in the page's total
  // (`totalShownElsewhere`) or on a pressed box that counts rows, and nothing in this row narrows the list further.
  const countShown = narrowed || (outsideFiltersOn > 0 ? !outsideFigureIsCount : !totalShownElsewhere);
  const showClearAll = filtersOn({ views, activeView, defaultView: home, activeFilters, quickFilters, extraFilters }) + outsideFiltersOn >= 2;
  const moreLabel = moreFiltersLabel ?? (ar ? 'المزيد من التصفية' : 'More filters');
  const [rowRef, scrolling, overflowing] = usePhoneRowLayout(phone, [
    split.row.map((view) => `${view.key}:${view.count ?? ''}`).join(','),
    quickFilters.map((filter) => filter.label).join(','),
    extraFilters.map((filter) => filter.label).join(','),
    phone ? '' : `${showClearAll}:${resultCount}`, language,
  ].join('|'));

  // Computer, with fitViews: measured again from every view (a refit) when the row's own parts change (the views, the chosen view
  // (BW-1), the chips, the language), when its room or its fonts change, and when the last filter is cleared (BW-2).
  // Not while filtering: typing, a pressed chip or the counts a search changes never refit, so a search may step a
  // view down but never brings one back, and the row never gains a line from views while the person types (UI-LVF-1).
  // Each render steps one view down while the row still takes more than one line.
  const viewFitKey = [
    views.map((view) => `${view.key}:${view.label}`).join(','), activeView,
    quickFilters.map((filter) => `${filter.key}:${filter.label}`).join(','), moreFilters ? moreLabel : '', language, stacked,
  ].join('|');
  const viewCounts = views.map((view) => view.count ?? '').join(',');
  const refitViews = () => setViewFit(FULL_FIT);
  // The first render already measures from every view: the refits start with the next change.
  const fitMounted = useRef(false);
  useLayoutEffect(() => {
    if (fitMounted.current && fit) refitViews();
  }, [fit, viewFitKey]);
  useLayoutEffect(() => {
    if (fitMounted.current && fit && !filtered) refitViews();
  }, [viewCounts, filtered]);
  useLayoutEffect(() => { fitMounted.current = true; }, []);
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!fit || !row || viewFit.settled) return;
    // A step measured this render's fold; a refit asked for in the same commit wins over it (RV-LVF optional).
    const step = (next: ViewFit) => setViewFit((current) => (current === viewFit ? next : current));
    const lines = rowLines(row);
    if (lines <= 1) {
      if (viewFit.best) step({ ...viewFit, best: null });
      return;
    }
    const shown = Math.min(viewFit.shown, views.length);
    const best = !viewFit.best || lines < viewFit.best.lines ? { shown, narrow: viewFit.narrow, lines } : viewFit.best;
    const next = computerViewStep(views.length, shown, computerViewKeep(views, activeView, home).length);
    if (next !== null) step({ shown: next, narrow: viewFit.narrow, settled: false, best });
    // The views' last fold still wraps: the search beside the row narrows to its least width (not under a stacked
    // search, which has the page's width to itself).
    else if (!viewFit.narrow && !stacked) step({ shown, narrow: true, settled: false, best });
    else step({ shown: best.shown >= views.length ? Number.POSITIVE_INFINITY : best.shown, narrow: best.narrow, settled: true, best: null });
  });
  // The room is the whole bar's: the row's own share of it changes when the search narrows, which is not a new room.
  useEffect(() => {
    const bar = rowRef.current?.parentElement?.parentElement;
    if (!fit || !bar) return;
    let width = bar.getBoundingClientRect().width;
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      const next = bar.getBoundingClientRect().width;
      if (Math.abs(next - width) < 1) return;
      width = next;
      refitViews();
    });
    observer?.observe(bar);
    let live = true;
    if (typeof document !== 'undefined') void document.fonts?.ready.then(() => { if (live) refitViews(); });
    return () => {
      live = false;
      observer?.disconnect();
    };
  }, [fit, hasRow]);

  const clearAll = () => {
    onClearFilters();
    if (home !== undefined && activeView !== home && views.some((view) => view.key === home)) onViewChange(home);
  };

  const viewButton = (view: ListView, onPick: () => void) => (
    <button
      key={view.key}
      type="button"
      className={`standard-list-controls__view${view.count === 0 ? ' standard-list-controls__view--zero' : ''}`}
      aria-pressed={activeView === view.key}
      data-view-key={view.key}
      onClick={onPick}
    >
      <span>{view.label}</span>
      {view.count !== undefined && <Num className="standard-list-controls__view-count">{view.count}</Num>}
    </button>
  );

  // P13.S5.6 (owner, 7 Dec 2026): the count never repeats a figure the page already shows (see `countShown`). Out of
  // sight, it stays as the screen reader's status, read when a view or box changes, and takes no space.
  const count = (
    <span className={`standard-list-controls__count${countShown ? '' : ' standard-list-controls__count--quiet'}`} role="status" aria-live="polite">
      {ar ? 'النتائج:' : 'Results:'} <Num>{resultCount}</Num>
    </span>
  );
  // «مسح الكل» and the count close the row on a computer. On a phone they keep a line of their own under it, so neither
  // scrolls out of sight when a long row becomes one sideways line.
  const summary = (
    <>
      {showClearAll && (
        <Button tone="secondary" className="standard-list-controls__clear-all" onClick={clearAll}>{ar ? 'مسح الكل' : 'Clear all'}</Button>
      )}
      {count}
    </>
  );

  return (
    <div className={`standard-list-controls${stacked ? ' standard-list-controls--stacked' : ''}`} dir={direction}>
      {/* P13.S5.6: on a computer the search, the filter row and the count are one row (__bar); on a phone they stack. */}
      <div className={`standard-list-controls__bar${fit && viewFit.narrow ? ' standard-list-controls__bar--narrow-search' : ''}`}>
        <div className={`standard-list-controls__search${searching ? ' standard-list-controls__search--filled' : ''}`}>
          <Search aria-hidden="true" />
          <TextField
            label={searchLabel ?? (ar ? 'بحث في القائمة' : 'Search the list')}
            hideLabel
            value={search}
            onChange={(value) => onSearchChange(value)}
            type="search"
            placeholder={searchPlaceholder ?? (ar ? 'الاسم أو الرقم' : 'Name or number')}
            autoComplete="off"
            suffix={searching ? (
              <IconButton
                label={ar ? 'مسح البحث' : 'Clear search'}
                icon={<X />}
                className="standard-list-controls__clear-search"
                onClick={() => onSearchChange('')}
              />
            ) : undefined}
          />
        </div>
        {afterSearch}
        {/* Owner rule 12 (2026-12-06): one filter row. Views, quick chips, the sheet's filters, «مسح الكل» and the count share
            it, so no filter is offered twice (a pressed chip is itself the way to remove it). */}
        {hasRow ? (
          <div className={`standard-list-controls__filters-mask${overflowing ? ' standard-list-controls__filters-mask--overflow' : ''}`}>
            <div
              ref={rowRef}
              className={`standard-list-controls__filters${scrolling ? ' standard-list-controls__filters--scroll' : ''}`}
              role="group"
              aria-labelledby={rowLabelId}
            >
              <span id={rowLabelId} className="standard-list-controls__filters-label">{ar ? 'تصفية' : 'Filter'}</span>
              {views.length > 0 && (
                <div className="standard-list-controls__views" role="group" aria-label={viewsLabel ?? (ar ? 'العروض المحفوظة' : 'Saved views')}>
                  {split.row.map((view) => viewButton(view, () => onViewChange(view.key)))}
                  {split.more.length > 0 && (
                    <button type="button" className="standard-list-controls__view standard-list-controls__view--more" aria-haspopup="dialog" onClick={() => setViewsOpen(true)}>
                      <span>{ar ? 'المزيد' : 'More'}</span>
                      <ChevronDown aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
              {views.length > 0 && hasQuick && <span className="standard-list-controls__separator" aria-hidden="true" />}
              {hasQuick && (
                <div className="standard-list-controls__quick" role="group" aria-label={ar ? 'تصفية سريعة' : 'Quick filters'}>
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
              )}
              {extraFilters.length > 0 && (
                <div className="standard-list-controls__active" role="group" aria-label={ar ? 'عوامل التصفية النشطة' : 'Active filters'}>
                  {extraFilters.map((filter) => (
                    <span key={filter.key} className="standard-list-controls__active-chip">
                      <span>{filter.label}</span>
                      <IconButton
                        label={ar ? `إزالة تصفية ${filter.label}` : `Remove ${filter.label} filter`}
                        icon={<X />}
                        onClick={filter.onRemove}
                      />
                    </span>
                  ))}
                </div>
              )}
              {!phone && summary}
            </div>
          </div>
        ) : null}
        {!hasRow && (
          <div className={`standard-list-controls__count-line${countShown ? '' : ' standard-list-controls__count-line--quiet'}`}>{count}</div>
        )}
      </div>
      {hasRow && phone && (
        <div className={`standard-list-controls__summary${showClearAll || countShown ? '' : ' standard-list-controls__summary--quiet'}`}>{summary}</div>
      )}
      {resultCount === 0 && filtered && (
        <div className="standard-list-controls__empty" role="status">
          <p>{!narrowed
            // Only a pressed box outside the row: nothing was searched, so the message names the choice, not a search.
            ? (ar ? 'لا نتائج لهذا الاختيار.' : 'Nothing matches this choice.')
            : ar
              ? `لا نتائج${searching ? ` لـ «${search.trim()}»` : ''}. امسح عوامل التصفية أو جرّب بحثاً آخر.`
              : `No results${searching ? ` for “${search.trim()}”` : ''}. Clear the filters or try another search.`}</p>
          <Button tone="secondary" onClick={onClearFilters}>{ar ? 'مسح عوامل التصفية' : 'Clear filters'}</Button>
        </div>
      )}
      {split.more.length > 0 && (
        // `replace`: inside an open sheet (a results sheet, say) «المزيد» opens as a layer of it, with a way back, instead
        // of a second sheet the shared Overlay refuses; on a page it is the usual sheet.
        <Overlay replace open={viewsOpen} onClose={() => setViewsOpen(false)} title={moreViewsLabel ?? (ar ? 'العروض الأخرى' : 'Other views')}>
          <div className="standard-list-controls__views standard-list-controls__views--sheet" role="group" aria-label={moreViewsLabel ?? (ar ? 'العروض الأخرى' : 'Other views')}>
            {split.more.map((view) => viewButton(view, () => {
              onViewChange(view.key);
              setViewsOpen(false);
              // UI-DL-1: the chosen view takes a place in the row; once the sheet has given focus back, it moves to that
              // view, so a keyboard user goes on from what they picked instead of the page's start.
              setTimeout(() => setTimeout(() => {
                rowRef.current?.querySelector<HTMLElement>(`[data-view-key="${CSS.escape(view.key)}"]`)?.focus();
              }, 0), 0);
            }))}
          </div>
        </Overlay>
      )}
      {moreFilters && (
        <Overlay
          replace
          open={moreOpen}
          onClose={() => setMoreOpen(false)}
          title={moreLabel}
          // UI-5 / P8.2: the sheet covers the list, so its closing button carries the live result count.
          primary={{ label: ar ? `عرض النتائج (${resultCount})` : `Show results (${resultCount})`, onClick: () => setMoreOpen(false) }}
        >
          {moreFilters}
        </Overlay>
      )}
    </div>
  );
}

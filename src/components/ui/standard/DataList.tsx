import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './Button';
import { StatusChip, type StatusTone } from './Chips';
import { Tick } from './Field';
import { Num } from './Num';
import { formatDate } from './dates';
import { money, number } from './format';
import { standardDirection, useStandardLanguage } from './language';
import { useNarrowScreen } from './responsive';
import { useKeptBoxScroll } from './useBackWithState';
import { EmptyState, type StateAction } from './States';
import './tokens.css';
import './DataList.css';
import './DataListOpen.css';

export interface DataStatus {
  label: string;
  tone?: StatusTone;
  late?: number;
}

export interface DataRow {
  id: string;
  [key: string]: unknown;
}

export interface DataColumn<T extends DataRow = DataRow> {
  key: string;
  label: string;
  kind: 'text' | 'number' | 'money' | 'date' | 'status';
  primary?: boolean;
  phone?: 'title' | 'number' | 'fact' | 'chip' | false;
  /** Reads the value for display, sorting and names, for rows whose data is nested ({id, data: {...}}). */
  value?: (row: T) => unknown;
  /** Display only; sorting and names still use value(). */
  render?: (row: T) => ReactNode;
}

export interface DataSort {
  key: string;
  direction: 'ascending' | 'descending';
}

export interface DataSelectionAction<T extends DataRow = DataRow> {
  key: string;
  label: string;
  tone?: 'secondary' | 'quiet';
  onClick: (rows: T[]) => void;
  disabledReason?: (rows: T[]) => string | undefined;
}

/**
 * One action on a row, drawn outside the row's open button (K1): a link (a tel: number, a page) or a button.
 * `label` is its accessible name; `text` is what shows when that differs (a phone number for «اتصال»).
 */
export interface DataRowAction {
  key: string;
  label: string;
  text?: ReactNode;
  icon?: ReactNode;
  href?: string;
  onClick?: () => void;
  opensDialog?: boolean;
  busy?: boolean;
  disabledReason?: string;
  /** The row's next step: drawn with a border, the rest quiet. Never a main button (P1.2). */
  next?: boolean;
}

export interface DataListProps<T extends DataRow = DataRow> {
  rows: T[];
  columns: DataColumn<T>[];
  onOpen?: (row: T) => void;
  getHref?: (row: T) => string;
  selectedKeys?: string[];
  onSelectionChange?: (keys: string[]) => void;
  selectionActions?: DataSelectionAction<T>[];
  /**
   * Why a row can't be ticked (a sold unit). Its tick box is grey and a screen reader hears the reason; a row that is
   * already ticked can still be unticked. Only for a list whose columns show the same word, in the table and on the
   * phone's card: nobody meets a grey box without a word beside it.
   */
  selectDisabledReason?: (row: T) => string | undefined;
  lateReason?: (row: T) => string | undefined;
  total?: number;
  pageSize?: number;
  sort?: DataSort;
  onSortChange?: (sort: DataSort) => void;
  /** S1 / W6: what will appear here and the first action, when the list is empty with no search or filter on. */
  empty?: { text: string; action?: StateAction };
  /**
   * F5 on a computer: the table's own scroll area keeps its place on the history entry under this key and comes back
   * with Back (RV-D87-1). Give a key unique on the page; without one the area is not kept.
   */
  keepPlace?: string;
  /** True while a search or filter is on: ListControls then owns the "no results" message and DataList stays quiet. */
  filtered?: boolean;
  /** The loaded count goes back to the first page only when this changes (view, search, filters), not on every update. */
  resetKey?: string;
  /** How many rows are loaded, kept by the caller (useListState) so back brings it back (BW-6); otherwise kept here. */
  limit?: number;
  onLimitChange?: (limit: number) => void;
  /** Actions per row, outside the open button: a row of buttons under each phone card, an actions column on a computer. */
  rowActions?: (row: T) => DataRowAction[];
  /** The actions column's heading. */
  rowActionsLabel?: string;
  /** A finished row (closed, lost) is drawn quieter, behind the rows still being worked. */
  quietRow?: (row: T) => boolean;
  /** Full-width facts for rows containing longer controls, such as role and team assignments. */
  phoneFactColumns?: 1 | 2;
  /** Load the next rows by themselves as the end comes into view (default). False when other content follows the list
   *  on the same page, so that content stays reachable: more rows then come only from «عرض المزيد». */
  autoMore?: boolean;
  /**
   * P13.S5.8, opt-in: a chevron at the inline end of every row that opens (`onOpen` or a `getHref` link), on the
   * computer row and the phone card, flipped in Arabic. It is a cue only (aria-hidden): the row's own open control
   * names and opens it; a click on the chevron's cell opens the row as well.
   */
  openCue?: boolean;
  /**
   * P13.S5.2: false hides only the visible reason line under a late row's name, for a page that shows the reasons as
   * tags in their own column. `lateReason` stays the one source: the red edge, late rows first and the open control's
   * screen-reader description keep coming from it. Default true.
   */
  lateReasonLine?: boolean;
  /**
   * P13.S5.6, the same rule as ListControls: set when the page already shows the list's total (a «الكل» box, a view's
   * count, the title). The «المجموع» line then shows only while a search or filter narrows the rows (`filtered`).
   */
  totalShownElsewhere?: boolean;
  /** Draws the phone's cards at any screen width, for a place too narrow for the table, such as a tablet beside the side menu. */
  cards?: boolean;
}

function sortable(column: { kind: DataColumn['kind'] }) {
  return column.kind === 'number' || column.kind === 'money' || column.kind === 'date';
}

function statusValue(value: unknown): DataStatus | null {
  if (typeof value === 'string') return { label: value };
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<DataStatus>;
  return typeof candidate.label === 'string' ? { label: candidate.label, tone: candidate.tone, late: candidate.late } : null;
}

export function DataList<T extends DataRow>({
  rows,
  columns,
  onOpen,
  getHref,
  selectedKeys,
  onSelectionChange,
  selectionActions = [],
  selectDisabledReason,
  lateReason,
  total = rows.length,
  pageSize = 50,
  sort,
  onSortChange,
  empty,
  filtered = false,
  resetKey = '',
  limit: limitProp,
  onLimitChange,
  rowActions,
  rowActionsLabel,
  quietRow,
  phoneFactColumns = 2,
  autoMore = true,
  openCue = false,
  lateReasonLine = true,
  totalShownElsewhere = false,
  cards = false,
  keepPlace,
}: DataListProps<T>) {
  const language = useStandardLanguage();
  const phone = useNarrowScreen(), narrow = phone || cards;
  // The table's own scroll area keeps its place with Back once the rows are drawn (phones scroll the page instead).
  const keptBox = useKeptBoxScroll(narrow ? undefined : keepPlace, rows.length > 0);
  const idPrefix = useId();
  const [internalLimit, setInternalLimit] = useState(pageSize);
  const limit = Math.max(limitProp ?? internalLimit, pageSize);
  const setLimit = (next: number) => {
    if (limitProp === undefined) setInternalLimit(next);
    onLimitChange?.(next);
  };
  const [internalSort, setInternalSort] = useState<DataSort>();
  const [internalSelection, setInternalSelection] = useState<string[]>([]);
  const sentinel = useRef<HTMLDivElement>(null);
  const actualSort = sort ?? internalSort;
  const selection = selectedKeys ?? internalSelection;
  const selectionSet = new Set(selection);
  const rowKey = (row: T) => row.id;
  const valueOf = (row: T, column: DataColumn<T>) => (column.value ? column.value(row) : row[column.key]);
  const selectable = selectionActions.length > 0;
  const identifying = columns.find((column) => column.primary) ?? columns[0];
  const tableColumns = identifying ? [identifying, ...columns.filter((column) => column !== identifying)] : columns;
  const titleColumn = columns.find((column) => column.phone === 'title') ?? identifying;
  const numberColumn = columns.find((column) => column.phone === 'number');
  const factColumns = columns.filter((column) => column.phone === 'fact').slice(0, 3);
  const chipColumn = columns.find((column) => column.phone === 'chip') ?? columns.find((column) => column.kind === 'status');

  const orderedRows = useMemo(() => rows.map((row, index) => ({ row, index, late: lateReason?.(row) })).sort((left, right) => {
    const lateDifference = Number(Boolean(right.late)) - Number(Boolean(left.late));
    if (lateDifference) return lateDifference;
    if (actualSort) {
      const column = columns.find((candidate) => candidate.key === actualSort.key);
      if (column && (column.kind === 'number' || column.kind === 'money')) {
        const leftRaw = valueOf(left.row, column), rightRaw = valueOf(right.row, column);
        const leftValue = Number(leftRaw), rightValue = Number(rightRaw);
        const leftMissing = leftRaw == null || leftRaw === '' || !Number.isFinite(leftValue);
        const rightMissing = rightRaw == null || rightRaw === '' || !Number.isFinite(rightValue);
        // An unknown amount is not a real zero. Keep missing values last in either direction.
        if (leftMissing !== rightMissing) return leftMissing ? 1 : -1;
        const difference = leftMissing ? 0 : leftValue - rightValue;
        if (difference) return actualSort.direction === 'ascending' ? difference : -difference;
      }
      if (column?.kind === 'date') {
        // ISO dates sort as text; an empty date goes last either way.
        const leftValue = String(valueOf(left.row, column) ?? '');
        const rightValue = String(valueOf(right.row, column) ?? '');
        if (leftValue !== rightValue) {
          if (!leftValue) return 1;
          if (!rightValue) return -1;
          const difference = leftValue < rightValue ? -1 : 1;
          return actualSort.direction === 'ascending' ? difference : -difference;
        }
      }
    }
    return left.index - right.index;
  }), [actualSort, columns, lateReason, rows]);

  const visibleRows = orderedRows.slice(0, limit);
  const hasMore = visibleRows.length < orderedRows.length;
  // R1-05 / BW-4: realtime updates and re-renders keep the rows already loaded; a new view, search or filter starts over.
  // Compared with the last key rather than skipping the first run, so a count restored from the URL survives a remount.
  const lastReset = useRef(`${pageSize}|${resetKey}`);
  useEffect(() => {
    const key = `${pageSize}|${resetKey}`;
    if (lastReset.current === key) return;
    lastReset.current = key;
    setLimit(pageSize);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageSize, resetKey]);
  const loadMore = () => setLimit(Math.min(limit + pageSize, Math.max(rows.length, pageSize)));
  useEffect(() => {
    if (!autoMore || !hasMore || !sentinel.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore();
    }, { root: narrow ? null : sentinel.current.closest('.standard-data-list__table-scroll'), rootMargin: '120px' });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoMore, hasMore, limit, narrow, pageSize, rows.length]);

  const updateSelection = (next: string[]) => {
    if (selectedKeys === undefined) setInternalSelection(next);
    onSelectionChange?.(next);
  };
  const toggle = (row: T, checked: boolean) => {
    if (checked && selectDisabledReason?.(row)) return;
    const key = rowKey(row);
    updateSelection(checked ? [...selection.filter((selected) => selected !== key), key] : selection.filter((selected) => selected !== key));
  };
  const selectedRows = rows.filter((row) => selectionSet.has(rowKey(row)));
  // R1-02: a selected row that leaves the list (filtered out, deleted) leaves the selection too.
  const rowKeys = rows.map(rowKey).join('\u0000');
  useEffect(() => {
    const present = new Set(rows.map(rowKey));
    const pruned = selection.filter((key) => present.has(key));
    if (pruned.length !== selection.length) updateSelection(pruned);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowKeys]);
  const selecting = selectable && selectedRows.length > 0;
  // While rows are selected on a phone, the selection bar takes the bottom main button's place (P10.4).
  useLayoutEffect(() => {
    if (!selecting || !narrow || typeof document === 'undefined') return;
    const root = document.documentElement;
    root.setAttribute('data-standard-selection', '');
    return () => root.removeAttribute('data-standard-selection');
  }, [narrow, selecting]);

  const renderValue = (row: T, column: DataColumn<T>): ReactNode => {
    if (column.render) return column.render(row);
    const value = valueOf(row, column);
    if (value === null || value === undefined || value === '') return <span>—</span>;
    if (column.kind === 'status') {
      const status = statusValue(value);
      return status ? <StatusChip tone={status.tone} late={status.late}>{status.label}</StatusChip> : <span>—</span>;
    }
    if (column.kind === 'money') return <Num>{money(Number(value), language)}</Num>;
    if (column.kind === 'number') return <Num>{number(Number(value))}</Num>;
    if (column.kind === 'date' && typeof value === 'string') {
      try {
        return <Num>{formatDate(value.slice(0, 10), new Date(), language)}</Num>;
      } catch {
        return <Num>{value}</Num>;
      }
    }
    return <Num>{String(value)}</Num>;
  };
  const textOf = (row: T, column?: DataColumn<T>) => {
    if (!column) return '';
    const value = valueOf(row, column);
    const status = statusValue(value);
    return status?.label ?? String(value ?? '');
  };
  // UI-6: the open button is named by the row's name and described by its late reason and stage, so a screen reader
  // hears why a row is first, not only «فتح …».
  // A row with nothing to open (no onOpen, and no link from getHref) is plain content: no «فتح …» button that does
  // nothing. Its row actions stay as they are.
  const openControl = (row: T, className: string, children: ReactNode, describedBy?: string) => {
    const href = getHref?.(row) || '';
    if (!href && !onOpen) return <div className={`${className} standard-data-list__static`}>{children}</div>;
    const label = language === 'ar' ? `فتح ${textOf(row, titleColumn)}` : `Open ${textOf(row, titleColumn)}`;
    if (href) return <a className={className} data-row-key={rowKey(row)} href={href} aria-label={label} aria-describedby={describedBy} onClick={() => onOpen?.(row)}>{children}</a>;
    return <button type="button" className={className} data-row-key={rowKey(row)} aria-label={label} aria-describedby={describedBy} onClick={() => onOpen?.(row)}>{children}</button>;
  };
  const ids = (index: number) => ({ late: `${idPrefix}-${index}-late`, chip: `${idPrefix}-${index}-chip` });
  const describedBy = (index: number, late: string | undefined, row: T) => {
    const { late: lateId, chip } = ids(index);
    // On a computer the chip is its own cell, which has an id only when it is not the open button's cell.
    const hasChip = chipColumn && (narrow || chipColumn !== identifying) && textOf(row, chipColumn);
    return [late && lateId, hasChip && chip].filter(Boolean).join(' ') || undefined;
  };
  const actionsOf = (row: T) => rowActions?.(row) ?? [];
  const hasActions = Boolean(rowActions) && rows.some((row) => actionsOf(row).length > 0);
  const actionsLabel = rowActionsLabel ?? (language === 'ar' ? 'إجراءات' : 'Actions');
  const renderActions = (row: T, className: string) => {
    const actions = actionsOf(row);
    if (!actions.length) return null;
    const name = textOf(row, titleColumn);
    return (
      <div className={className} role="group" aria-label={language === 'ar' ? `إجراءات ${name}` : `Actions for ${name}`}>
        {actions.map((action) => {
          // On a computer only the next step keeps its words; the others are icons named by their label, as the old row.
          const iconOnly = !narrow && Boolean(action.icon) && !action.next;
          const classes = `standard-data-list__action${action.next ? ' standard-data-list__action--next' : ''}${iconOnly ? ' standard-data-list__action--icon' : ''}`;
          const content = (
            <>
              {action.icon && <span className="standard-data-list__action-icon" aria-hidden="true">{action.icon}</span>}
              {!iconOnly && <span>{action.text ?? action.label}</span>}
            </>
          );
          const named = iconOnly || action.text !== undefined ? action.label : undefined;
          const title = iconOnly ? action.label : undefined;
          if (action.href === undefined && (action.busy !== undefined || action.disabledReason !== undefined)) return <Button key={action.key} tone="secondary" busy={action.busy} disabledReason={action.disabledReason} aria-label={named} title={title} aria-haspopup={action.opensDialog ? 'dialog' : undefined} onClick={() => action.onClick?.()}>{content}</Button>;
          return action.href !== undefined
            ? <a key={action.key} className={classes} href={action.href} aria-label={named} title={title} onClick={() => action.onClick?.()}>{content}</a>
            : (
              <button key={action.key} type="button" className={classes} aria-label={named} title={title} aria-haspopup={action.opensDialog ? 'dialog' : undefined} onClick={() => action.onClick?.()}>
                {content}
              </button>
            );
        })}
      </div>
    );
  };
  const rowTick = (row: T) => selectable && (
    <Tick
      className="standard-data-list__tick"
      label={language === 'ar' ? `اختيار ${textOf(row, titleColumn)}` : `Select ${textOf(row, titleColumn)}`}
      description={selectDisabledReason?.(row)}
      checked={selectionSet.has(rowKey(row))}
      disabled={!selectionSet.has(rowKey(row)) && Boolean(selectDisabledReason?.(row))}
      onChange={(checked) => toggle(row, checked)}
    />
  );
  const sortControl = (column: DataColumn<T>) => {
    if (!sortable(column)) return column.label;
    const active = actualSort?.key === column.key;
    const direction = active ? actualSort.direction : 'ascending';
    return (
      <button
        type="button"
        className="standard-data-list__sort"
        aria-label={language === 'ar' ? `ترتيب حسب ${column.label}` : `Sort by ${column.label}`}
        onClick={() => {
          const next: DataSort = { key: column.key, direction: active && direction === 'ascending' ? 'descending' : 'ascending' };
          if (sort === undefined) setInternalSort(next);
          onSortChange?.(next);
        }}
      >
        <span>{column.label}</span>
        {active
          ? (direction === 'ascending' ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" />)
          : <ArrowUpDown className="standard-data-list__sort-idle" aria-hidden="true" />}
      </button>
    );
  };

  const selectionBar = selecting && (
    <div className={`standard-data-list__selection standard-data-list__selection--${narrow ? 'phone' : 'computer'}`} role="region" aria-label={language === 'ar' ? 'إجراءات المحدد' : 'Selection actions'}>
      <span role="status" aria-live="polite">{language === 'ar' ? 'تم اختيار' : 'Selected'} <Num>{selectedRows.length}</Num></span>
      <div className="standard-data-list__selection-actions">
        {selectionActions.map((action) => (
          <Button key={action.key} data-selection-action={action.key} tone={action.tone ?? 'secondary'} disabledReason={action.disabledReason?.(selectedRows)} onClick={() => action.onClick(selectedRows)}>{action.label}</Button>
        ))}
        <Button tone="quiet" onClick={() => updateSelection([])}>{language === 'ar' ? 'إلغاء الاختيار' : 'Clear selection'}</Button>
      </div>
    </div>
  );
  const totalShown = !totalShownElsewhere || filtered;
  const showingShown = orderedRows.length > pageSize;
  const totalLine = totalShown || showingShown ? (
    <div className="standard-data-list__total">
      {totalShown && <span>{language === 'ar' ? 'المجموع' : 'Total'}: <Num>{total}</Num></span>}
      {showingShown && <span>{language === 'ar' ? 'يُعرض' : 'Showing'} <Num>{visibleRows.length}</Num></span>}
    </div>
  ) : null;
  const opens = (row: T) => Boolean(onOpen || getHref?.(row));
  const Chevron = standardDirection(language) === 'rtl' ? ChevronLeft : ChevronRight;
  const cue = <Chevron className="standard-data-list__cue" aria-hidden="true" />;
  const lateClass = `standard-data-list__late-reason${lateReasonLine ? '' : ' standard-visually-hidden'}`;

  if (!rows.length) {
    // One component owns the empty state: ListControls when a search or filter is on, otherwise this empty state.
    if (filtered) return null;
    return (
      <EmptyState
        message={empty?.text ?? (language === 'ar' ? 'ستظهر العناصر هنا عند إضافتها.' : 'Items will appear here once they are added.')}
        action={empty?.action}
      />
    );
  }

  if (narrow) {
    return (
      <div className={`standard-data-list standard-data-list--phone${openCue ? ' standard-data-list--cue' : ''}`} dir={standardDirection(language)}>
        {selectionBar}
        <div className="standard-data-list__cards">
          {visibleRows.map(({ row, late }, index) => (
            <article key={rowKey(row)} data-standard-row={rowKey(row)} className={`standard-data-list__card${late ? ' standard-data-list__card--late' : ''}${!late && quietRow?.(row) ? ' standard-data-list__card--quiet' : ''}${selectable ? ' standard-data-list__card--selectable' : ''}`}>
              {rowTick(row)}
              {/* P13.S9.4: a compact card. The first line holds the name and its key value, the second the status tag
                  (with the lateness that explains it) and the facts, which wrap to a third line rather than being cut
                  or dropped; anything more belongs in the opened record. */}
              {openControl(row, 'standard-data-list__card-open', <>
                {(titleColumn || numberColumn) && (
                  <span className="standard-data-list__card-head">
                    {titleColumn && <span className="standard-data-list__card-title">{renderValue(row, titleColumn)}</span>}
                    {numberColumn && <span className="standard-data-list__card-number">{renderValue(row, numberColumn)}</span>}
                  </span>
                )}
                {/* The second line only when it shows something: a lateness read aloud alone (no tag, no facts, its
                    words hidden) stays for the open button's description without an empty line (RV-PC-2). */}
                {chipColumn || (late && lateReasonLine) || factColumns.length > 0 ? (
                  <span className="standard-data-list__card-line">
                    {chipColumn && <span id={ids(index).chip} className="standard-data-list__card-chip">{renderValue(row, chipColumn)}</span>}
                    {late && <span id={ids(index).late} className={lateClass}>{late}</span>}
                    {factColumns.length > 0 && (
                      <span className={`standard-data-list__card-facts${phoneFactColumns === 1 ? ' standard-data-list__card-facts--single' : ''}`}>
                        {factColumns.map((column) => (
                          <span key={column.key} className="standard-data-list__card-fact">
                            <span>{column.label}</span>
                            <strong>{renderValue(row, column)}</strong>
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                ) : late && <span id={ids(index).late} className={lateClass}>{late}</span>}
                {openCue && opens(row) && cue}
              </>, describedBy(index, late, row))}
              {renderActions(row, 'standard-data-list__card-actions')}
            </article>
          ))}
        </div>
        <div ref={sentinel} className="standard-data-list__sentinel" aria-hidden="true" />
        {hasMore && <Button tone="secondary" fullWidth onClick={loadMore}>{language === 'ar' ? 'عرض المزيد' : 'Show more'}</Button>}
        {totalLine}
      </div>
    );
  }

  return (
    <div className={`standard-data-list standard-data-list--computer${openCue ? ' standard-data-list--cue' : ''}`} dir={standardDirection(language)}>
      {selectionBar}
      <div className="standard-data-list__table-scroll" ref={keptBox}>
        <table className="standard-data-list__table">
          <thead>
            <tr>
              {tableColumns.map((column) => (
                <th key={column.key} scope="col" aria-sort={actualSort?.key === column.key ? actualSort.direction : sortable(column) ? 'none' : undefined} className={column === identifying ? 'standard-data-list__identifying' : undefined}>
                  {sortControl(column)}
                </th>
              ))}
              {hasActions && <th scope="col" className="standard-data-list__actions-cell">{actionsLabel}</th>}
              {openCue && <td className="standard-data-list__cue-cell" aria-hidden="true" />}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map(({ row, late }, index) => (
              <tr key={rowKey(row)} data-standard-row={rowKey(row)} className={late ? 'standard-data-list__row--late' : quietRow?.(row) ? 'standard-data-list__row--quiet' : undefined}>
                {tableColumns.map((column) => (
                  <td key={column.key} id={column === chipColumn && column !== identifying ? ids(index).chip : undefined} className={column === identifying ? 'standard-data-list__identifying' : undefined}>
                    {column === identifying ? (
                      <div className="standard-data-list__id-cell">
                        {rowTick(row)}
                        <div className="standard-data-list__id-value">
                          {openControl(row, 'standard-data-list__row-open', renderValue(row, column), describedBy(index, late, row))}
                          {late && <span id={ids(index).late} className={lateClass}>{late}</span>}
                        </div>
                      </div>
                    ) : renderValue(row, column)}
                  </td>
                ))}
                {hasActions && <td className="standard-data-list__actions-cell">{renderActions(row, 'standard-data-list__row-actions')}</td>}
                {openCue && <td className="standard-data-list__cue-cell" aria-hidden="true"
                  onClick={opens(row) ? (event) => event.currentTarget.closest('tr')?.querySelector<HTMLElement>('.standard-data-list__row-open')?.click() : undefined}>
                  {opens(row) && cue}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        <div ref={sentinel} className="standard-data-list__sentinel" aria-hidden="true" />
      </div>
      {hasMore && <Button tone="secondary" onClick={loadMore}>{language === 'ar' ? 'عرض المزيد' : 'Show more'}</Button>}
      {totalLine}
    </div>
  );
}

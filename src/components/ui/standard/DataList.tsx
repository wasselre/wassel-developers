import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { Button } from './Button';
import { StatusChip, type StatusTone } from './Chips';
import { Tick } from './Field';
import { Num } from './Num';
import { formatDate } from './dates';
import { money, number } from './format';
import { standardDirection, useStandardLanguage } from './language';
import { useNarrowScreen } from './responsive';
import { EmptyState, type StateAction } from './States';
import './tokens.css';
import './DataList.css';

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
}

export interface DataListProps<T extends DataRow = DataRow> {
  rows: T[];
  columns: DataColumn<T>[];
  onOpen?: (row: T) => void;
  getHref?: (row: T) => string;
  selectedKeys?: string[];
  onSelectionChange?: (keys: string[]) => void;
  selectionActions?: DataSelectionAction<T>[];
  lateReason?: (row: T) => string | undefined;
  total?: number;
  pageSize?: number;
  sort?: DataSort;
  onSortChange?: (sort: DataSort) => void;
  /** S1 / W6: what will appear here and the first action, when the list is empty with no search or filter on. */
  empty?: { text: string; action?: StateAction };
  /** True while a search or filter is on: ListControls then owns the "no results" message and DataList stays quiet. */
  filtered?: boolean;
  /** The loaded count goes back to the first page only when this changes (view, search, filters), not on every update. */
  resetKey?: string;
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
  lateReason,
  total = rows.length,
  pageSize = 50,
  sort,
  onSortChange,
  empty,
  filtered = false,
  resetKey = '',
}: DataListProps<T>) {
  const language = useStandardLanguage();
  const narrow = useNarrowScreen();
  const [limit, setLimit] = useState(pageSize);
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
        const leftValue = Number(valueOf(left.row, column));
        const rightValue = Number(valueOf(right.row, column));
        const difference = (Number.isFinite(leftValue) ? leftValue : 0) - (Number.isFinite(rightValue) ? rightValue : 0);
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
  const firstReset = useRef(true);
  useEffect(() => {
    if (firstReset.current) {
      firstReset.current = false;
      return;
    }
    setLimit(pageSize);
  }, [pageSize, resetKey]);
  useEffect(() => {
    if (!hasMore || !sentinel.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setLimit((current) => Math.min(current + pageSize, rows.length));
    }, { root: narrow ? null : sentinel.current.closest('.standard-data-list__table-scroll'), rootMargin: '120px' });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [hasMore, limit, narrow, pageSize, rows.length]);

  const updateSelection = (next: string[]) => {
    if (selectedKeys === undefined) setInternalSelection(next);
    onSelectionChange?.(next);
  };
  const toggle = (row: T, checked: boolean) => {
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
  const openControl = (row: T, className: string, children: ReactNode) => {
    const label = language === 'ar' ? `فتح ${textOf(row, titleColumn)}` : `Open ${textOf(row, titleColumn)}`;
    if (getHref) return <a className={className} href={getHref(row)} aria-label={label} onClick={() => onOpen?.(row)}>{children}</a>;
    return <button type="button" className={className} aria-label={label} onClick={() => onOpen?.(row)}>{children}</button>;
  };
  const rowTick = (row: T) => selectable && (
    <Tick
      className="standard-data-list__tick"
      label={language === 'ar' ? `اختيار ${textOf(row, titleColumn)}` : `Select ${textOf(row, titleColumn)}`}
      checked={selectionSet.has(rowKey(row))}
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
          <Button key={action.key} tone={action.tone ?? 'secondary'} onClick={() => action.onClick(selectedRows)}>{action.label}</Button>
        ))}
        <Button tone="quiet" onClick={() => updateSelection([])}>{language === 'ar' ? 'إلغاء الاختيار' : 'Clear selection'}</Button>
      </div>
    </div>
  );
  const totalLine = (
    <div className="standard-data-list__total">
      <span>{language === 'ar' ? 'المجموع' : 'Total'}: <Num>{total}</Num></span>
      {orderedRows.length > pageSize && <span>{language === 'ar' ? 'يُعرض' : 'Showing'} <Num>{visibleRows.length}</Num></span>}
    </div>
  );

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
      <div className="standard-data-list standard-data-list--phone" dir={standardDirection(language)}>
        {selectionBar}
        <div className="standard-data-list__cards">
          {visibleRows.map(({ row, late }) => (
            <article key={rowKey(row)} className={`standard-data-list__card${late ? ' standard-data-list__card--late' : ''}${selectable ? ' standard-data-list__card--selectable' : ''}`}>
              {rowTick(row)}
              {openControl(row, 'standard-data-list__card-open', <>
                {titleColumn && <span className="standard-data-list__card-title">{renderValue(row, titleColumn)}</span>}
                {numberColumn && <span className="standard-data-list__card-number">{renderValue(row, numberColumn)}</span>}
                {factColumns.length > 0 && (
                  <span className="standard-data-list__card-facts">
                    {factColumns.map((column) => (
                      <span key={column.key} className="standard-data-list__card-fact">
                        <span>{column.label}</span>
                        <strong>{renderValue(row, column)}</strong>
                      </span>
                    ))}
                  </span>
                )}
                {chipColumn && <span className="standard-data-list__card-chip">{renderValue(row, chipColumn)}</span>}
                {late && <span className="standard-data-list__late-reason">{late}</span>}
              </>)}
            </article>
          ))}
        </div>
        <div ref={sentinel} className="standard-data-list__sentinel" aria-hidden="true" />
        {hasMore && <Button tone="secondary" fullWidth onClick={() => setLimit((current) => current + pageSize)}>{language === 'ar' ? 'عرض المزيد' : 'Show more'}</Button>}
        {totalLine}
      </div>
    );
  }

  return (
    <div className="standard-data-list standard-data-list--computer" dir={standardDirection(language)}>
      {selectionBar}
      <div className="standard-data-list__table-scroll">
        <table className="standard-data-list__table">
          <thead>
            <tr>
              {tableColumns.map((column) => (
                <th key={column.key} scope="col" aria-sort={actualSort?.key === column.key ? actualSort.direction : sortable(column) ? 'none' : undefined} className={column === identifying ? 'standard-data-list__identifying' : undefined}>
                  {sortControl(column)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map(({ row, late }) => (
              <tr key={rowKey(row)} className={late ? 'standard-data-list__row--late' : undefined}>
                {tableColumns.map((column) => (
                  <td key={column.key} className={column === identifying ? 'standard-data-list__identifying' : undefined}>
                    {column === identifying ? (
                      <div className="standard-data-list__id-cell">
                        {rowTick(row)}
                        <div className="standard-data-list__id-value">
                          {openControl(row, 'standard-data-list__row-open', renderValue(row, column))}
                          {late && <span className="standard-data-list__late-reason">{late}</span>}
                        </div>
                      </div>
                    ) : renderValue(row, column)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div ref={sentinel} className="standard-data-list__sentinel" aria-hidden="true" />
      </div>
      {hasMore && <Button tone="secondary" onClick={() => setLimit((current) => current + pageSize)}>{language === 'ar' ? 'عرض المزيد' : 'Show more'}</Button>}
      {totalLine}
    </div>
  );
}

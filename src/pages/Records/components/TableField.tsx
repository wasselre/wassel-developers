import { withRiyal } from '@/components/ui/standard/format';
import { useMemo, useState } from 'react';
import { v4 as uuid } from 'uuid';
import { Plus, Trash2, ImagePlus } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import '../records.css';
import type { ModelField, TableColumn } from '@/types';
import { evaluateFormula, isFormulaErrorValue } from '@/lib/formulaEngine';
import { shortenGoogleMapsUrl } from '@/lib/urlUtils';
import { formatNumberWithCommas, parseFormattedNumber } from './RangeField';
import IconPickerModal from './IconPickerModal';
import AutoGrowTextarea from './AutoGrowTextarea';
import { resolveSlugToLibraryUrl } from '@/data/iconLibrary';

type Row = Record<string, unknown>;

export default function TableField({
  field,
  value,
  onChange,
}: {
  field: ModelField;
  value: unknown;
  onChange: (next: Row[]) => void;
}) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const narrow = useNarrowScreen();
  const columns: TableColumn[] = field.table_columns ?? [];
  const rows: Row[] = useMemo(() => (Array.isArray(value) ? (value as Row[]) : []), [value]);
  const maxRows = field.table_max_rows ?? 0;
  const atLimit = maxRows > 0 && rows.length >= maxRows;

  if (columns.length === 0) {
    return (
      <p className="records-subtable records-subtable__empty">
        {isAr
          ? 'لم يتم إعداد أعمدة لهذا الجدول بعد. افتح الباني لإضافة الأعمدة.'
          : 'No columns configured for this table yet. Open the Builder to add columns.'}
      </p>
    );
  }

  const addRow = () => {
    // `_row_id` is the row's PERMANENT identity (bilingual W1 element paths:
    // `field[id=<uuid>].col`). Never derived from position — reordering or
    // deleting neighbours must not re-attach another row's translations.
    const blank: Row = { _row_id: uuid() };
    for (const col of columns) blank[col.name] = '';
    onChange([...rows, blank]);
  };

  const deleteRow = (idx: number) => {
    onChange(rows.filter((_, i) => i !== idx));
  };

  const updateCell = (idx: number, slug: string, cellValue: unknown) => {
    onChange(rows.map((r, i) => (i === idx ? { ...r, [slug]: cellValue } : r)));
  };

  const foot = (
    <div className="records-subtable__foot">
      <Button tone="quiet" type="button" icon={<Plus />} onClick={addRow} disabled={atLimit}
        disabledReason={atLimit ? (isAr ? 'وصل الجدول إلى أقصى عدد من الصفوف' : 'The table has its most rows') : undefined}>
        {isAr ? 'إضافة صف' : 'Add row'}
      </Button>
      <span>
        {rows.length}
        {maxRows > 0 ? ` / ${maxRows}` : ''} {isAr ? 'صف' : rows.length === 1 && maxRows === 0 ? 'row' : 'rows'}
      </span>
    </div>
  );

  // UI-REC-2: on a phone each row is a card of stacked fields, with its delete inside the card (no sideways table).
  if (narrow) {
    return (
      <div className="records-subtable">
        {rows.length === 0 && (
          <p className="records-subtable__empty">{isAr ? 'لا توجد صفوف — اضغط «إضافة صف»' : 'No rows — press «Add row»'}</p>
        )}
        {rows.map((row, idx) => (
          <div key={typeof row._row_id === 'string' ? row._row_id : idx} className="records-row-card" role="group" aria-label={`${isAr ? 'صف' : 'Row'} ${idx + 1}`}>
            <div className="records-tools" style={{ justifyContent: 'space-between' }}>
              <span className="records-card__label">{isAr ? `صف ${idx + 1}` : `Row ${idx + 1}`}</span>
              <IconButton label={isAr ? `حذف الصف ${idx + 1}` : `Delete row ${idx + 1}`} icon={<Trash2 />} onClick={() => deleteRow(idx)} />
            </div>
            {columns.map((col) => {
              const colLabel = (isAr ? col.label_ar : col.label_en) || col.name;
              const labelled = col.type === 'date' || col.type === 'dropdown';
              return (
                <div key={col.id} className="records-row-card__field">
                  {!labelled && (
                    <span className="records-label" aria-hidden="true">
                      {colLabel}{col.required && <span className="records-label__required"> *</span>}
                    </span>
                  )}
                  <CellInput column={col} value={row[col.name]} row={row} onChange={(v) => updateCell(idx, col.name, v)} isAr={isAr} label={colLabel} />
                </div>
              );
            })}
          </div>
        ))}
        {foot}
      </div>
    );
  }

  return (
    <div className="records-subtable">
      <div className="records-subtable__scroll">
        <table>
          <thead>
            <tr>
              {columns.map((col) => (
                <th key={col.id}>
                  {isAr ? col.label_ar : col.label_en}
                  {col.required && <span className="records-label__required" aria-hidden="true"> *</span>}
                </th>
              ))}
              <th><span className="sr-only">{isAr ? 'حذف الصف' : 'Delete row'}</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={columns.length + 1} className="records-subtable__empty">
                  {isAr ? 'لا توجد صفوف — اضغط «إضافة صف»' : 'No rows — press «Add row»'}
                </td>
              </tr>
            )}
            {rows.map((row, idx) => (
              <tr key={typeof row._row_id === 'string' ? row._row_id : idx} role="group" aria-label={`${isAr ? 'صف' : 'Row'} ${idx + 1}`}>
                {columns.map((col) => (
                  <td key={col.id}>
                    <CellInput
                      column={col}
                      value={row[col.name]}
                      row={row}
                      onChange={(v) => updateCell(idx, col.name, v)}
                      isAr={isAr}
                      label={(isAr ? col.label_ar : col.label_en) || col.name}
                    />
                  </td>
                ))}
                <td>
                  <IconButton
                    label={isAr ? `حذف الصف ${idx + 1}` : `Delete row ${idx + 1}`}
                    icon={<Trash2 />}
                    onClick={() => deleteRow(idx)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {foot}
    </div>
  );
}

function CellInput({
  column,
  value,
  row,
  onChange,
  isAr,
  label,
}: {
  column: TableColumn;
  value: unknown;
  row: Row;
  onChange: (v: unknown) => void;
  isAr: boolean;
  label: string;
}) {
  const commonClass = 'records-subtable__cell';
  switch (column.type) {
    case 'textarea':
      return (
        <AutoGrowTextarea
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value)}
          rows={1}
          className={commonClass}
          aria-label={label}
        />
      );
    case 'number':
    case 'currency':
      return <NumericCellInput value={value} onChange={onChange} isAr={isAr} className={commonClass} label={label} />;
    case 'date':
      return (
        <DatePicker
          label={label}
          value={typeof value === 'string' ? value : ''}
          onChange={(next) => onChange(next)}
          allowPast
          clearable
        />
      );
    case 'url':
      return (
        <input
          type="url"
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value)}
          onBlur={(e) => {
            const shortened = shortenGoogleMapsUrl(e.target.value);
            if (shortened !== e.target.value) onChange(shortened);
          }}
          className={commonClass}
          dir="ltr"
          aria-label={label}
        />
      );
    case 'dropdown':
      return (
        <SearchPicker
          label={label}
          options={[
            { value: NO_CHOICE, label: '—' },
            ...(column.options ?? []).map((o) => ({ value: o.value, label: (isAr ? o.label_ar : o.label_en) || o.value })),
          ]}
          value={typeof value === 'string' ? value : ''}
          onChange={(next) => onChange(next === NO_CHOICE ? '' : next)}
          recentKey={`record-table-${column.id}`}
        />
      );
    case 'formula':
      return <FormulaCell column={column} row={row} isAr={isAr} />;
    case 'image_icon':
      return <ImageIconCell value={value} onChange={onChange} isAr={isAr} />;
    default:
      return (
        <input
          type="text"
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value)}
          className={commonClass}
          aria-label={label}
        />
      );
  }
}

/** The «—» choice of a dropdown cell; saved as an empty cell, as the old empty option was. */
const NO_CHOICE = '__none';

/**
 * Numeric cell input that displays values with locale-aware thousands separators
 * (e.g. 1,000,000 / 1،000،000) while still storing a raw number.
 * Uses a draft string while focused so commas don't fight typing.
 */
function NumericCellInput({
  value,
  onChange,
  isAr,
  className,
  label,
}: {
  value: unknown;
  onChange: (v: unknown) => void;
  isAr: boolean;
  className: string;
  label: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const numeric = typeof value === 'number'
    ? value
    : (value === null || value === undefined || value === '' ? undefined : Number(value));
  const display = draft !== null
    ? draft
    : (numeric === undefined || Number.isNaN(numeric) ? '' : formatNumberWithCommas(numeric, isAr));
  return (
    <input
      type="text"
      inputMode="decimal"
      value={display}
      onChange={(e) => {
        setDraft(e.target.value);
        const parsed = parseFormattedNumber(e.target.value);
        onChange(parsed === undefined ? null : parsed);
      }}
      onBlur={() => setDraft(null)}
      className={className}
      dir="ltr"
      aria-label={label}
    />
  );
}

/**
 * Cell renderer for `image_icon` columns (project_details features /
 * landmarks). The stored value is a public URL; the cell shows a thumb
 * plus an "edit" affordance, and clicking the cell opens the modal
 * picker (Library or Generate tabs).
 */
function ImageIconCell({
  value,
  onChange,
  isAr,
}: {
  value: unknown;
  onChange: (v: unknown) => void;
  isAr: boolean;
}) {
  const [open, setOpen] = useState(false);
  // Existing data may still hold legacy slug values (`"building"`, `"metro"`)
  // from before the column type flipped. Resolve them to the library URL on
  // read so the cell renders the right image regardless of stored shape.
  // The first time the row is saved with a new pick, the URL gets persisted
  // and the slug is gone for good.
  const raw = typeof value === 'string' ? value : '';
  const url = raw ? (resolveSlugToLibraryUrl(raw) ?? raw) : '';
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="records-icon-cell"
        title={isAr ? 'تغيير الأيقونة' : 'Change icon'}
      >
        {url ? (
          <img src={url} alt="" />
        ) : (
          <ImagePlus size={16} aria-hidden="true" />
        )}
        <span>
          {url ? (isAr ? 'تغيير' : 'Change') : isAr ? 'اختيار أيقونة' : 'Pick icon'}
        </span>
      </button>
      <IconPickerModal
        open={open}
        onClose={() => setOpen(false)}
        selected={url || undefined}
        onSelect={(next) => onChange(next)}
      />
    </>
  );
}

/**
 * Read-only cell that renders a per-row formula. References inside `{...}`
 * resolve against the row's other columns (e.g. `{max_price} - {min_price}`).
 * Falls through error sentinels (#DIV0, #REF, …) untouched so the user can
 * see why a cell isn't computing.
 */
function FormulaCell({
  column,
  row,
  isAr,
}: {
  column: TableColumn;
  row: Row;
  isAr: boolean;
}) {
  const expression = column.formula_expression?.trim();
  if (!expression) {
    return <span className="records-hint">{isAr ? '— لا توجد صيغة —' : '— no formula —'}</span>;
  }
  const result = evaluateFormula(expression, row);
  // Latin digits in both languages (B6.1).
  const text = formatTableFormulaValue(result, column, isAr ? 'ar-SA-u-nu-latn' : 'en-US');
  const isError = isFormulaErrorValue(result);
  return (
    <span
      className={isError ? 'records-subtable__formula--error' : undefined}
      title={isError ? expression : undefined}
    >
      {text}
    </span>
  );
}

function formatTableFormulaValue(
  value: ReturnType<typeof evaluateFormula>,
  column: TableColumn,
  locale: string,
): string {
  if (isFormulaErrorValue(value)) return value;
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return String(value);
  const outputType = column.formula_output_type ?? 'number';
  if (outputType === 'text') return String(value);
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return String(value);
  const decimals = clampDecimals(column.formula_decimals);
  const useGrouping = column.formula_thousands_separator !== false;
  if (outputType === 'percentage') {
    const body = (num * 100).toLocaleString(locale, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping,
    });
    return `${body}%`;
  }
  const body = num.toLocaleString(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping,
  });
  if (outputType === 'currency') {
    const code = (column.formula_currency ?? 'SAR').trim() || 'SAR';
    if (code.toUpperCase() === 'SAR') {
      return withRiyal(body, locale.startsWith('ar') ? 'ar' : 'en');
    }
    return `${body} ${code}`;
  }
  return body;
}

function clampDecimals(d: number | undefined): number {
  if (d === undefined || d === null || !Number.isFinite(d)) return 2;
  const r = Math.round(d);
  return Math.max(0, Math.min(6, r));
}

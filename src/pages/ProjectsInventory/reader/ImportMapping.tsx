import { useMemo, useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField } from '@/components/ui/standard/Field';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { latinDigits } from '@/components/ui/standard/format';
import { mappingFor, sheetRows, statusValues, type Grid, type SheetMapping } from '@/lib/reader/sheet';
import { Choices } from './Choices';
import type { ReaderText } from './readerText';

type Column = keyof SheetMapping['columns'];
const FIELD_OF: Record<Column, string> = {
  unit_code: 'code', building: 'building', floor: 'floor', unit_model: 'model', unit_kind: 'kind', bedrooms: 'bedrooms',
  bathrooms: 'bathrooms', area: 'area', price_before_tax: 'priceBeforeTax', price_with_tax: 'priceWithTax', status: 'status',
};
const ORDER: Column[] = ['unit_code', 'building', 'floor', 'unit_model', 'unit_kind', 'area', 'bedrooms', 'bathrooms', 'price_before_tax', 'price_with_tax', 'status'];

/**
 * Importing a spreadsheet without the AI: the person checks the guessed column for every fact, the
 * header row and the status words, and sees how many rows will be read before the table fills.
 */
export function ImportMapping({ request, t, onDone }: {
  request: { fileName: string; sheets: Record<string, Grid>; guess: SheetMapping } | null;
  t: ReaderText;
  onDone: (mapping: SheetMapping | null) => void;
}) {
  const [mapping, setMapping] = useState<SheetMapping | null>(request?.guess ?? null);
  const [headerText, setHeaderText] = useState(String((request?.guess.header_row ?? 0) + 1));
  const current = mapping ?? request?.guess ?? null;
  const rowsFound = useMemo(() => (request && current ? sheetRows(request.fileName, request.sheets, current).length : 0), [request, current]);
  if (!request || !current) return null;
  const header = (request.sheets[current.sheet]?.[current.header_row] ?? []).map((c) => String(c ?? '').trim());
  const width = Math.max(0, ...(request.sheets[current.sheet] ?? []).slice(0, 30).map((r) => r.length));
  const options = [{ value: '', label: t.importNoColumn }, ...Array.from({ length: width }, (_, j) => ({ value: String(j), label: t.importColumn(j + 1, header[j] ?? '') }))];
  const setColumn = (key: Column, value: string): void => {
    const columns = { ...current.columns, [key]: value === '' ? null : Number(value) };
    const next = { ...current, columns };
    if (key === 'status') next.status_values = statusValues(request.sheets, current.sheet, current.header_row, columns.status);
    setMapping(next);
  };
  const reguess = (sheet: string, headerRow: number): void => setMapping(mappingFor(request.sheets, sheet, headerRow));
  const ready = current.columns.area !== null || current.columns.price_before_tax !== null || current.columns.price_with_tax !== null || current.columns.bedrooms !== null;
  return (
    <Overlay
      open
      onClose={() => onDone(null)}
      title={`${t.importTitle} · ${request.fileName}`}
      size="wide"
      primary={{ label: t.importRead, onClick: () => onDone(current), disabledReason: ready && rowsFound > 0 ? undefined : t.importNeedsColumns }}
      secondary={{ label: t.cancel, onClick: () => onDone(null), initialFocus: true }}
    >
      <div className="reader">
        <p className="reader__lead">{t.importLead}</p>
        {Object.keys(request.sheets).length > 1 && (
          <Choices label={t.importSheet} options={Object.keys(request.sheets).map((n) => ({ value: n, label: n }))} value={current.sheet}
            onChange={(v) => { setHeaderText('1'); reguess(v, 0); }} />
        )}
        <TextField id="reader-import-header" label={t.importHeaderRow} value={headerText} inputMode="numeric" dir="ltr"
          onChange={(v) => {
            setHeaderText(v);
            const n = Number(latinDigits(v).trim());
            if (Number.isInteger(n) && n >= 1 && n <= (request.sheets[current.sheet]?.length ?? 0)) reguess(current.sheet, n - 1);
          }} />
        <div className="reader__fields">
          {ORDER.map((key) => (
            <SearchPicker key={key} label={t.fields[FIELD_OF[key]]!} options={options} noRecent
              value={current.columns[key] === null ? '' : String(current.columns[key])} onChange={(v) => setColumn(key, v)} />
          ))}
        </div>
        {current.columns.area !== null && (
          <Choices label={t.importAreaUnit} options={[{ value: 'm2', label: t.importM2 }, { value: 'sqft', label: t.importSqft }]} value={current.area_unit}
            onChange={(v) => setMapping({ ...current, area_unit: v === 'sqft' ? 'sqft' : 'm2' })} />
        )}
        {current.status_values.map((sv, i) => (
          <Choices key={sv.printed} label={t.importStatusOf(sv.printed)}
            options={[{ value: 'available', label: t.status.available! }, { value: 'reserved', label: t.status.reserved! }, { value: 'sold', label: t.status.sold! }, { value: 'unknown', label: t.importStatusUnknown }]}
            value={sv.meaning}
            onChange={(v) => setMapping({ ...current, status_values: current.status_values.map((x, j) => (j === i ? { ...x, meaning: v as typeof x.meaning } : x)) })} />
        ))}
        <p className="reader__note" role="status">{t.importRows(rowsFound)}</p>
      </div>
    </Overlay>
  );
}

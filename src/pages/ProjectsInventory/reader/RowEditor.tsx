import { useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField } from '@/components/ui/standard/Field';
import { Choices } from './Choices';
import { StatusChip } from '@/components/ui/standard/Chips';
import { Num } from '@/components/ui/standard/Num';
import { latinDigits } from '@/components/ui/standard/format';
import { APP_UNIT_TYPES, blockingFlags } from '@/lib/reader/apply';
import type { ReaderRow, RowField, RowValues } from '@/lib/reader/rows';
import { Evidence } from './Evidence';
import type { ReaderText } from './readerText';

const TEXT_FIELDS: RowField[] = ['code', 'building', 'floor', 'model'];
const NUMBER_FIELDS: RowField[] = ['area', 'bedrooms', 'bathrooms', 'priceBeforeTax', 'priceWithTax'];

const asText = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
function asNumber(text: string): number | null {
  const s = latinDigits(text).replace(/[,\s]/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * One row of the review table, opened: every value can be changed, each shows whether it was read
 * or calculated, every decision still open is listed under its value, and the spot it was read from
 * is beside it. Saving here changes only the table; nothing reaches the units until the reading is saved.
 */
export function RowEditor({ row, pictures, t, onClose, onSave }: {
  row: ReaderRow | null;
  pictures: Map<string, Blob>;
  t: ReaderText;
  onClose: () => void;
  onSave: (key: string, edits: Partial<RowValues>, include: boolean, decided: RowField[]) => void;
}) {
  // Filled once when a row opens (the screen keys this editor by row): a reading's progress gives the open row a
  // new object every page, and must not wipe what the person is typing (release review, recheck 1).
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    (row ? Object.fromEntries(Object.entries({ ...row.values, ...row.edits }).map(([k, val]) => [k, asText(val)])) : {}));
  const [include, setInclude] = useState(row?.include ?? true);
  // Fields where two sources disagreed and the person picked one of their values.
  const [decided, setDecided] = useState<RowField[]>(() => row?.decided ?? []);
  if (!row) return null;
  const pick = (field: RowField, value: string): void => {
    setDraft({ ...draft, [field]: value });
    if (!decided.includes(field)) setDecided([...decided, field]);
  };
  const disputed = (Object.keys(row.alternatives ?? {}) as RowField[]).filter((f) => (row.alternatives?.[f]?.length ?? 0) > 1);
  const source = row.sources.row;
  const picture = source && source.page ? pictures.get(`${source.fileName}:${source.page}`) ?? null : null;
  const flags = blockingFlags({ ...row, edits: editsFrom(draft, row), decided });
  const fieldProblem = (field: RowField): string | undefined => {
    const map: Partial<Record<RowField, string>> = { area: 'missing_area', bedrooms: 'missing_bedrooms', kind: 'missing_kind', floor: 'floor_not_in_list', code: 'code_matches_two_units' };
    const key = map[field];
    if (field === 'priceBeforeTax' && flags.includes('missing_price')) return t.flags.missing_price;
    if (field === 'kind' && flags.includes('kind_not_in_list')) return t.flags.kind_not_in_list;
    return key && flags.includes(key) ? t.flags[key] : undefined;
  };
  const note = (field: RowField): string | undefined =>
    row.calculated.includes(field) && !(field in row.edits) ? `${t.calculated} · ${t.calculatedHint[field] ?? ''}` : undefined;
  const otherFlags = flags.filter((f) => !['missing_area', 'missing_price', 'missing_bedrooms', 'missing_kind', 'kind_not_in_list', 'floor_not_in_list', 'code_matches_two_units'].includes(f));
  return (
    <Overlay
      open={!!row}
      onClose={onClose}
      title={t.editRow}
      size="wide"
      primary={{ label: t.apply, onClick: () => { onSave(row.key, editsFrom(draft, row), include, decided); onClose(); } }}
      secondary={{ label: t.cancel, onClick: onClose, initialFocus: true }}
    >
      <div className="reader">
        {otherFlags.length > 0 && (
          <ul className="reader__flags" aria-label={t.rowState.decide}>
            {otherFlags.map((f) => <li key={f}><StatusChip tone="danger">{t.flags[f] ?? t.flagOther}</StatusChip></li>)}
          </ul>
        )}
        {disputed.map((field) => (
          <Choices
            key={field}
            label={`${t.fields[field]} · ${t.pickOne}`}
            options={row.alternatives![field]!.map((a) => ({ value: String(a.value), label: `${a.value} · ${a.source ? `${a.source.fileName}${a.source.page ? ` · ${t.pageShort} ${a.source.page}` : ''}` : t.noSpot}` }))}
            value={decided.includes(field) ? draft[field] ?? '' : ''}
            onChange={(v) => pick(field, v)}
          />
        ))}
        {Object.keys(row.changes).length > 0 && (
          <dl className="reader__changes" aria-label={t.willUpdate}>
            <p className="reader__note" style={{ margin: 0 }}>{t.willUpdate}</p>
            {Object.entries(row.changes).map(([field, change]) => (
              <div key={field}>
                <dt>{t.fields[field]}</dt>
                <dd><Num>{asText(change?.from) || '—'}</Num> ← <Num>{asText(change?.to)}</Num>{field === 'status' && <span className="reader__calc">{t.statusNotApplied}</span>}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="reader__fields">
          {TEXT_FIELDS.map((field) => (
            <div key={field}>
              <TextField id={`reader-${field}`} label={t.fields[field]!} value={draft[field] ?? ''} onChange={(v) => setDraft({ ...draft, [field]: v })} dir="auto" error={fieldProblem(field)} />
              {note(field) && <p className="reader__field-note">{note(field)}</p>}
            </div>
          ))}
          {NUMBER_FIELDS.map((field) => (
            <div key={field}>
              <TextField id={`reader-${field}`} label={t.fields[field]!} value={draft[field] ?? ''} onChange={(v) => setDraft({ ...draft, [field]: v })} inputMode="decimal" dir="ltr" error={fieldProblem(field)} />
              {note(field) && <p className="reader__field-note">{note(field)}</p>}
            </div>
          ))}
        </div>
        <Choices label={t.fields.kind!} options={APP_UNIT_TYPES.map((k) => ({ value: k, label: k }))} value={draft.kind ?? ''} onChange={(v) => setDraft({ ...draft, kind: v })} />
        {fieldProblem('kind') && <p className="reader__field-problem">{fieldProblem('kind')}</p>}
        <Choices
          label={t.fields.status!}
          options={[{ value: '', label: t.noStatus }, ...(['available', 'reserved', 'sold'] as const).map((s) => ({ value: s, label: t.status[s]! }))]}
          value={draft.status ?? ''}
          onChange={(v) => setDraft({ ...draft, status: v })}
        />
        <Choices
          label={t.include}
          options={[{ value: 'yes', label: t.include }, { value: 'no', label: t.exclude }]}
          value={include ? 'yes' : 'no'}
          onChange={(v) => setInclude(v === 'yes')}
        />
        <h3 className="reader__note" style={{ margin: 0 }}>{t.source}</h3>
        {source ? <Evidence source={source} picture={picture} t={t} /> : <p className="reader__note">{t.noSpot}</p>}
      </div>
    </Overlay>
  );
}

/** The person's changes: only fields that differ from what was read count as edits. */
function editsFrom(draft: Record<string, string>, row: ReaderRow): Partial<RowValues> {
  const edits: Partial<RowValues> = { ...row.edits };
  const set = <K extends RowField>(field: K, value: RowValues[K]): void => {
    if (value === row.values[field]) delete edits[field];
    else edits[field] = value;
  };
  for (const field of [...TEXT_FIELDS, 'kind'] as const) set(field, (draft[field] ?? '').trim() || null);
  for (const field of NUMBER_FIELDS) set(field, asNumber(draft[field] ?? '') as never);
  const status = draft.status === 'available' || draft.status === 'reserved' || draft.status === 'sold' ? draft.status : null;
  set('status', status);
  return edits;
}

import { useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField, Tick } from '@/components/ui/standard/Field';
import { Choices } from './Choices';
import { StatusChip } from '@/components/ui/standard/Chips';
import { Num } from '@/components/ui/standard/Num';
import { latinDigits, money, number } from '@/components/ui/standard/format';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { APP_UNIT_TYPES, blockingFlags, DISAGREEMENT_FIELDS } from '@/lib/reader/apply';
import type { ReaderRow, RowField, RowValues } from '@/lib/reader/rows';
import { Evidence } from './Evidence';
import type { ReaderText } from './readerText';

const TEXT_FIELDS: RowField[] = ['code', 'building', 'floor', 'model'];
const NUMBER_FIELDS: RowField[] = ['area', 'bedrooms', 'bathrooms', 'priceBeforeTax', 'priceWithTax'];

const asText = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
/** Text kept in its own direction inside a mixed Arabic / Latin label (FSI … PDI). */
const iso = (s: string): string => `\u2068${s}\u2069`;
/** A long file name cut in the middle, so its end ("…نسخة 2.xlsx") still tells two files apart (UI review r2). */
const shortName = (name: string): string => (name.length > 24 ? `${name.slice(0, 12)}…${name.slice(-10)}` : name);

/** Every source of a disputed field, with its full file name, for the quiet line under the choice. */
const fullSources = (row: ReaderRow, field: RowField, t: ReaderText): string =>
  [...new Set((row.alternatives?.[field] ?? []).map((a) => (a.source ? `${iso(a.source.fileName)}${a.source.page ? ` ${t.pageShort} ${a.source.page}` : ''}` : '')).filter(Boolean))].join(' · ');

/** The values two or more sources gave a field, one option per value (sources giving the same value share it),
 *  each shown in the field's own form: money with the riyal symbol, area in m² (UI review 202b67a07). */
function optionsFor(row: ReaderRow, field: RowField, t: ReaderText, language: StandardLanguage): { value: string; label: string }[] {
  const shown = (v: string | number): string => (field === 'priceBeforeTax' || field === 'priceWithTax') && Number.isFinite(Number(v))
    ? money(Number(v), language) : field === 'status' ? (t.status[String(v)] ?? String(v)) : field === 'area' && Number.isFinite(Number(v)) ? `${number(Number(v))} ${language === 'ar' ? 'م²' : 'm²'}` : String(v);
  const list = row.alternatives?.[field] ?? [];
  // A flag raised without the other value (older readings, some layouts): the person can still confirm the value read.
  if (!list.length) {
    const kept = row.values[field];
    return kept === null || kept === undefined ? [] : [{ value: String(kept), label: `${iso(shown(kept as string | number))} · ${t.keepThis}` }];
  }
  const byValue = new Map<string, string[]>();
  // Two values from the same page (the printed area and the AI's reading of it) say which is which (UI recheck, 1).
  const place = (a: (typeof list)[number]): string => `${a.source?.fileName}|${a.source?.page}`;
  const shared = (a: (typeof list)[number]): boolean => list.filter((b) => place(b) === place(a)).length > 1;
  for (const a of list) {
    const how = a.source && shared(a) ? (a.source.route === 'text' ? ` · ${t.printedOnPage}` : a.source.route === 'ai' ? ` · ${t.readByAi}` : '') : '';
    const where = a.source ? `${shortName(a.source.fileName)}${a.source.page ? ` ${t.pageShort} ${a.source.page}` : ''}${how}` : t.noSpot;
    const key = String(a.value);
    byValue.set(key, [...(byValue.get(key) ?? []), where]);
  }
  return [...byValue].map(([value, where]) => ({ value, label: `${iso(shown(value))} · ${iso(where.join(language === 'ar' ? '، ' : ', '))}` }));
}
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
export function RowEditor({ row, pictures, t, language, onClose, onSave }: {
  row: ReaderRow | null;
  pictures: Map<string, Blob>;
  t: ReaderText;
  language: StandardLanguage;
  onClose: () => void;
  onSave: (key: string, edits: Partial<RowValues>, include: boolean, decided: RowField[], pickedFrom: ReaderRow['alternatives']) => void;
}) {
  // Filled once when a row opens (the screen keys this editor by row): a reading's progress gives the open row a
  // new object every page, and must not wipe what the person is typing (release review, recheck 1).
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    (row ? Object.fromEntries(Object.entries({ ...row.values, ...row.edits }).map(([k, val]) => [k, asText(val)])) : {}));
  const [include, setInclude] = useState(row?.include ?? true);
  // Fields where two sources disagreed and the person picked one of their values.
  const [decided, setDecided] = useState<RowField[]>(() => row?.decided ?? []);
  // The values the person chose between, so a pick is not applied to a list a running reading changed since (r4, 4).
  const [pickedFrom, setPickedFrom] = useState<ReaderRow['alternatives']>(() => row?.alternatives);
  // The list a pick or a typed value was made on: recorded at that moment, not when the editor opened (r5, S1).
  const markList = (field: RowField): void => setPickedFrom({ ...(pickedFrom ?? {}), [field]: row?.alternatives?.[field] });
  if (!row) return null;
  const pick = (field: RowField, value: string): void => {
    markList(field);
    setDraft({ ...draft, [field]: value });
    if (!decided.includes(field)) setDecided([...decided, field]);
  };
  const disputed = (Object.keys(row.alternatives ?? {}) as RowField[]).filter((f) => new Set((row.alternatives?.[f] ?? []).map((a) => String(a.value))).size > 1);
  // Fields of a disagreement flag that came without the other value: offered as "keep this value".
  const keepOnly = row.flags.flatMap((f) => (DISAGREEMENT_FIELDS[f] ?? []).some((x) => disputed.includes(x)) ? [] : (DISAGREEMENT_FIELDS[f] ?? []))
    .filter((field) => row.values[field] !== null && row.values[field] !== undefined
      // A worked-out top floor is the one calculated value a person confirms (UI recheck of c67f3ec74, 1).
      && (!row.calculated.includes(field) || (field === 'floor' && row.flags.includes('top_floor_worked_out'))));
  const workedFloor = (field: RowField): boolean => field === 'floor' && row.calculated.includes('floor') && row.flags.includes('top_floor_worked_out');
  // The choice under a field says what the flag would say: its chip is not shown twice (UI review, "say it once").
  // The flag's own words name the decision, so the field's name is not said twice and the reason stays visible.
  const reasonFor = (field: RowField): string => t.flags[row.flags.find((f) => (DISAGREEMENT_FIELDS[f] ?? []).includes(field)) ?? ''] ?? t.fields[field] ?? '';
  // The full names under a choice only when the options had to cut one (UI review r3: say it once).
  const anyCut = (field: RowField): boolean => (row.alternatives?.[field] ?? []).some((a) => (a.source?.fileName.length ?? 0) > 24);
  const choice = (field: RowField) => {
    if (disputed.includes(field)) return (
      <>
        <Choices label={`${reasonFor(field)} · ${t.pickOne}`} options={optionsFor(row, field, t, language)} value={decided.includes(field) ? draft[field] ?? '' : ''} onChange={(v) => pick(field, v)} />
        {anyCut(field) && <p className="reader__field-note">{fullSources(row, field, t)}</p>}
      </>
    );
    // One value read and a flag without the other value: a tick confirms it, and unticking undoes it (UI review r2).
    if (keepOnly.includes(field)) return (
      <Tick
        id={`reader-keep-${field}`}
        label={`${workedFloor(field) ? t.keepWorkedFloor : t.keepThis}: ${optionsFor(row, field, t, language)[0]?.label.split(' · ')[0] ?? ''}`}
        description={reasonFor(field)}
        // Ticked only while the box still holds the value read: typing another value is a decision of its own (r4, 3).
        checked={decided.includes(field) && (NUMBER_FIELDS.includes(field) ? asNumber(draft[field] ?? '') === row.values[field] : (draft[field] ?? '') === asText(row.values[field]))}
        onChange={(on: boolean) => {
          // Keeping the value read puts it back in the box, so what is ticked is what is saved (UI review r3).
          markList(field);
          if (on) setDraft({ ...draft, [field]: asText(row.values[field]) });
          setDecided(on ? [...decided.filter((f) => f !== field), field] : decided.filter((f) => f !== field));
        }}
      />
    );
    return null;
  };
  // Kind and status are choice groups already: when sources disagree, the same group names each option's source and a
  // choice in it is the decision, so there is one control per value (UI review of the known gaps, F1).
  const withSources = (field: RowField, options: { value: string; label: string }[]): { value: string; label: string }[] => {
    if (!disputed.includes(field)) return options;
    const from = new Map(optionsFor(row, field, t, language).map((o) => [o.value, o.label.split(' · ').slice(1).join(' · ')]));
    return options.map((o) => (from.has(o.value) ? { ...o, label: `${o.label} · ${from.get(o.value)}` } : o));
  };
  // Until the person decides, no option looks chosen and the label asks for a pick; after, it shows the pick (UI r2, 1, 4).
  // Kinds the sources gave that are not in the app's list. One fits in the group (7 options at most); with two or more,
  // every source's value is offered as its own pick under the group, so none is hidden (UI review r3).
  const outsideKinds = [...new Set((row.alternatives?.kind ?? []).map((a) => String(a.value)).filter((v) => !(APP_UNIT_TYPES as readonly string[]).includes(v)))];
  const manyOutside = disputed.includes('kind') && outsideKinds.length > 1;
  const undecided = (field: RowField): boolean => disputed.includes(field) && !decided.includes(field);
  const groupLabel = (field: RowField): string => (disputed.includes(field) ? (undecided(field) ? `${reasonFor(field)} · ${t.pickOne}` : reasonFor(field)) : t.fields[field]!);
  const groupValue = (field: RowField): string => (undecided(field) ? '\u0000' : draft[field] ?? '');
  const choose = (field: RowField, v: string): void => (disputed.includes(field) ? pick(field, v) : setDraft({ ...draft, [field]: v }));
  const isWide = (field: RowField): boolean => disputed.includes(field) || keepOnly.includes(field);
  const wide = (field: RowField): string | undefined => (isWide(field) ? 'reader__field--wide' : undefined);
  // Fields with a decision come after the others, so a full-width row never leaves empty cells before it (UI review r3).
  const ordered = (fields: RowField[]): RowField[] => [...fields.filter((f) => !isWide(f)), ...fields.filter(isWide)];
  const source = row.sources.row;
  const picture = source && source.page ? pictures.get(`${source.fileName}:${source.page}`) ?? null : null;
  const flags = blockingFlags({ ...row, edits: editsFrom(draft, row, decided), decided });
  const fieldProblem = (field: RowField): string | undefined => {
    const map: Partial<Record<RowField, string>> = { area: 'missing_area', bedrooms: 'missing_bedrooms', kind: 'missing_kind', floor: 'floor_not_in_list', code: 'code_matches_two_units' };
    const key = map[field];
    if (field === 'priceBeforeTax' && flags.includes('missing_price')) return t.flags.missing_price;
    if (field === 'kind' && flags.includes('kind_not_in_list')) return t.flags.kind_not_in_list;
    if (field === 'floor' && flags.includes('floor_needs_number')) return t.flags.floor_needs_number;
    return key && flags.includes(key) ? t.flags[key] : undefined;
  };
  const note = (field: RowField): string | undefined =>
    // While the person still confirms a worked-out floor, the tick says it: not said twice (UI recheck, 3).
    row.calculated.includes(field) && !(field in row.edits) && !(workedFloor(field) && keepOnly.includes(field)) ? `${t.calculated} · ${t.calculatedHint[field] ?? ''}` : undefined;
  const otherFlags = flags.filter((f) => !['missing_area', 'missing_price', 'missing_bedrooms', 'missing_kind', 'kind_not_in_list', 'floor_not_in_list', 'floor_needs_number', 'code_matches_two_units'].includes(f)
    && !(DISAGREEMENT_FIELDS[f] ?? []).some((field) => disputed.includes(field) || keepOnly.includes(field)));
  return (
    <Overlay
      open={!!row}
      onClose={onClose}
      title={t.editRow}
      size="wide"
      primary={{ label: t.apply, onClick: () => { onSave(row.key, editsFrom(draft, row, decided), include, decided, pickedFrom); onClose(); } }}
      secondary={{ label: t.cancel, onClick: onClose, initialFocus: true }}
    >
      <div className="reader">
        {otherFlags.length > 0 && (
          <ul className="reader__flags" aria-label={t.rowState.decide}>
            {otherFlags.map((f) => <li key={f}><StatusChip tone="danger">{t.flags[f] ?? t.flagOther}</StatusChip></li>)}
          </ul>
        )}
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
          {ordered([...TEXT_FIELDS, ...NUMBER_FIELDS]).map((field) => (
            <div key={field} className={wide(field)}>
              {NUMBER_FIELDS.includes(field)
                ? <TextField id={`reader-${field}`} label={t.fields[field]!} value={draft[field] ?? ''} onChange={(v) => { markList(field); setDraft({ ...draft, [field]: v }); }} inputMode="decimal" dir="ltr" error={fieldProblem(field)} />
                : <TextField id={`reader-${field}`} label={t.fields[field]!} value={draft[field] ?? ''} onChange={(v) => { markList(field); setDraft({ ...draft, [field]: v }); }} dir="auto" error={fieldProblem(field)} />}
              {note(field) && <p className="reader__field-note">{note(field)}</p>}
              {choice(field)}
            </div>
          ))}
        </div>
        {manyOutside ? (
          <>
            {/* Both controls settle the same decision, and nothing looks chosen until a pick is made (UI review r4). */}
            <Choices label={t.fields.kind!} options={APP_UNIT_TYPES.map((k) => ({ value: k, label: k }))} value={groupValue('kind')} onChange={(v) => choose('kind', v)} />
            {choice('kind')}
          </>
        ) : (
          <Choices label={groupLabel('kind')} options={withSources('kind', [...APP_UNIT_TYPES, ...outsideKinds].map((k) => ({ value: k, label: k })))} value={groupValue('kind')} onChange={(v) => choose('kind', v)} />
        )}
        {disputed.includes('kind') && !manyOutside && anyCut('kind') && <p className="reader__field-note">{fullSources(row, 'kind', t)}</p>}
        {fieldProblem('kind') && <p className="reader__field-problem">{fieldProblem('kind')}</p>}
        {keepOnly.includes('kind') && choice('kind')}
        <Choices
          label={groupLabel('status')}
          options={withSources('status', [{ value: '', label: t.noStatus }, ...(['available', 'reserved', 'sold'] as const).map((s) => ({ value: s, label: t.status[s]! }))])}
          value={groupValue('status')}
          onChange={(v) => choose('status', v)}
        />
        {disputed.includes('status') && anyCut('status') && <p className="reader__field-note">{fullSources(row, 'status', t)}</p>}
        {keepOnly.includes('status') && choice('status')}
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
export function editsFrom(draft: Record<string, string>, row: ReaderRow, decided: readonly RowField[] = []): Partial<RowValues> {
  const edits: Partial<RowValues> = { ...row.edits };
  // A worked-out top floor the person confirmed is kept as their own value, so a later file that moves the top floor
  // cannot change what they confirmed (business recheck of ea5dbdd0e).
  const confirmedFloor = decided.includes('floor') && row.calculated.includes('floor') && row.flags.includes('top_floor_worked_out');
  const set = <K extends RowField>(field: K, value: RowValues[K]): void => {
    if (value === row.values[field] && !(field === 'floor' && confirmedFloor && value !== null)) delete edits[field];
    else edits[field] = value;
  };
  for (const field of [...TEXT_FIELDS, 'kind'] as const) set(field, (draft[field] ?? '').trim() || null);
  for (const field of NUMBER_FIELDS) set(field, asNumber(draft[field] ?? '') as never);
  const status = draft.status === 'available' || draft.status === 'reserved' || draft.status === 'sold' ? draft.status : null;
  set('status', status);
  return edits;
}

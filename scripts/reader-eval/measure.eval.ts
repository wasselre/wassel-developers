/**
 * The Engineering Agent's numbers on the test set (Rayyan, 15 Dec 2026): units found, fields correct, matches correct.
 * Runs the reader's own code (src/lib/reader/run.ts readFiles) in Node, on every file of the set together, the way a
 * person drops a project's files, and once per file. No AI and no network: spreadsheets use the reader's guessed
 * column mapping (what "import without AI" offers), and a page that needs the AI is left unread, as the reader does.
 *
 * How it counts (one truth unit at a time; truth.json says which files show each unit and what each file prints):
 *   - found: at least one row names the unit: the same code (case, spaces and dashes ignored), or the same building
 *     and the same number after the building letter.
 *   - fields: for each field some file of the unit prints, the values of all rows naming the unit. Correct when they
 *     agree with the truth (numbers within 0.05%, floors as numbers, "G" = 0, "39-40" = 39); wrong when any row says
 *     something else; missing when no row has it. A disagreement between rows counts as wrong: the person sees two
 *     values and must choose.
 *   - matches: a unit shown in two or more files is matched when exactly one row names it and that row carries values
 *     from more than one file. Two rows for one unit is a missed match; one row naming two units is a false match.
 *   - extra rows: rows that name no truth unit.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { describe, it, vi, expect } from 'vitest';
import { Canvas, DOMMatrix, ImageData, Path2D } from '@napi-rs/canvas';

// The reader draws each page to read red marks and make pictures; Node gets the same canvas from @napi-rs/canvas.
class NodeOffscreenCanvas extends Canvas {
  async convertToBlob(): Promise<Blob> { return new Blob([this.toBuffer('image/png')], { type: 'image/png' }); }
}
Object.assign(globalThis, { OffscreenCanvas: NodeOffscreenCanvas, DOMMatrix, ImageData, Path2D });

// Nothing reaches a server: the AI step and the device's answer store are stand-ins that are never used without AI.
vi.mock('@/lib/supabase', () => ({ supabase: null }));
// The page picture for the AI is made with the browser's image tools; without the AI it is never sent, so a stand-in.
vi.mock('../../src/lib/reader/api', async (actual) => ({ ...(await actual<typeof import('../../src/lib/reader/api')>()), pageJpeg: async () => ({ base64: '', width: 0, height: 0 }) }));
vi.mock('../../src/lib/reader/localStore', () => ({ fileKey: (f: File) => `${f.name}|${f.size}`, keepAnswer: async () => undefined, keptAnswer: async () => null }));

const SET = process.env.READER_EVAL_SET ?? join(__dirname, 'set');
const OUT = process.env.READER_EVAL_OUT ?? join(__dirname, 'out', 'baseline.json');

type Truth = { code: string; building: string; floor: string; model: string; kind: string; bedrooms: number; bathrooms: number; area: number; priceBeforeTax: number; status: string; files: string[] };
interface TruthFile { fields: string[]; printed: Record<string, string[]>; units: Truth[]; projects?: Record<string, string[]> }

/** Arabic-Indic digits read as Latin ones, as the reader's own rules do (latinDigits). */
const latin = (s: string): string => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6F0));
const key = (code: string): string => latin(code).toUpperCase().replace(/[\s\-_./]/g, '');
/** All the digits of a code, without leading zeros: "A-101" and "101" agree, "G.01" and "1.01" do not. */
const numberOf = (code: string): string => latin(code).replace(/\D/g, '').replace(/^0+/, '');
/** The app writes floors in Arabic words («ارضي», «اول», «ثاني» …). */
const ARABIC_FLOORS = ['ارضي', 'اول', 'ثاني', 'ثالث', 'رابع', 'خامس', 'سادس', 'سابع', 'ثامن', 'تاسع', 'عاشر'];
const floorNumber = (floor: unknown): number | null => {
  const s = latin(String(floor ?? '')).trim().toUpperCase().replace(/^ال/, '').replace(/[أإ]/g, 'ا');
  if (!s) return null;
  if (/^(G|GF|GROUND)$/.test(s)) return 0;
  const word = ARABIC_FLOORS.indexOf(s);
  if (word >= 0) return word;
  const n = s.match(/-?\d+/);
  return n ? Number(n[0]) : null;
};

/** Is this row's value the truth? */
function same(field: string, truth: unknown, value: unknown): boolean {
  if (value === null || value === undefined || value === '') return false;
  if (field === 'floor') return floorNumber(value) === Number(truth);
  // Within 0.05%: square feet rounded to whole feet convert to within that; a wrong digit (112.75 read 113.75) does not.
  if (typeof truth === 'number') return Math.abs(Number(value) - truth) <= Math.max(0.01, Math.abs(truth) * 0.0005);
  // "1" and "01" are the same flat number; "A-101" and "101" are not the same code.
  if (field === 'code') return key(String(value)) === key(String(truth)) || (/^\d+$/.test(key(String(value))) && /^\d+$/.test(key(String(truth))) && numberOf(String(value)) === numberOf(String(truth)));
  return String(value).trim().toUpperCase() === String(truth).trim().toUpperCase();
}

interface Row { values: Record<string, unknown>; sources: Record<string, { fileName: string } | undefined> }

function score(truth: TruthFile, files: string[], rows: Row[]) {
  const units = truth.units.filter((u) => u.files.some((f) => files.includes(f)));
  // A row without a building names a unit only when no other unit of its file has the same number.
  // Real sets repeat a unit number on every floor (e.g. unit 1 on floors 3 to 38). Such a unit is named only
  // by a row that also gives its floor.
  const floorsOf = new Map<string, Set<string>>();
  for (const o of units) { const k = `${numberOf(o.code)}|${o.building ?? ''}`; (floorsOf.get(k) ?? floorsOf.set(k, new Set()).get(k)!).add(String(o.floor)); }
  const repeats = (u: Truth): boolean => (floorsOf.get(`${numberOf(u.code)}|${u.building ?? ''}`)?.size ?? 0) > 1;
  const rowsOf = (u: Truth): Row[] => rows.filter((r) => {
    const code = String(r.values.code ?? '');
    if (!code) return false;
    if (repeats(u) && floorNumber(r.values.floor) !== Number(u.floor)) return false;
    if (key(code) === key(u.code)) return true;
    if (numberOf(code) !== numberOf(u.code)) return false;
    const building = String(r.values.building ?? '').trim().toUpperCase();
    if (building) return building === u.building;
    const file = Object.values(r.sources).find(Boolean)?.fileName ?? '';
    return !units.some((other) => other !== u && other.files.includes(file) && numberOf(other.code) === numberOf(u.code));
  });
  const named = new Map<Row, number>();
  let found = 0, correct = 0, wrong = 0, missing = 0, matchable = 0, matched = 0, missedMatch = 0;
  const perField: Record<string, { correct: number; wrong: number; missing: number }> = {};
  const examples: string[] = [];
  for (const u of units) {
    const mine = rowsOf(u);
    for (const r of mine) named.set(r, (named.get(r) ?? 0) + 1);
    if (mine.length) found += 1;
    const shownIn = u.files.filter((f) => files.includes(f));
    const fields = [...new Set(shownIn.flatMap((f) => truth.printed[f] ?? []))];
    for (const field of fields) {
      const slot = (perField[field] ??= { correct: 0, wrong: 0, missing: 0 });
      const values = mine.map((r) => r.values[field]).filter((v) => v !== null && v !== undefined && v !== '');
      const truthValue = u[field as keyof Truth];
      if (!values.length) { missing += 1; slot.missing += 1; }
      else if (values.every((v) => same(field, truthValue, v))) { correct += 1; slot.correct += 1; }
      else { wrong += 1; slot.wrong += 1; if (examples.length < 12) examples.push(`${u.code} ${field}: read ${JSON.stringify(values)}, truth ${JSON.stringify(truthValue)}`); }
    }
    const readable = shownIn.filter((f) => (truth.printed[f] ?? []).includes('code'));
    if (readable.length >= 2) {
      matchable += 1;
      const fileSet = new Set(mine.flatMap((r) => Object.values(r.sources).map((s) => s?.fileName).filter(Boolean)));
      if (mine.length === 1 && fileSet.size >= 2) matched += 1;
      else if (mine.length >= 2) missedMatch += 1;
    }
  }
  const falseMatches = [...named.values()].filter((n) => n > 1).length;
  const extra = rows.filter((r) => !named.has(r)).length;
  const fields = correct + wrong + missing;
  return {
    units: units.length, found, rows: rows.length, extraRows: extra,
    fields, fieldsCorrect: correct, fieldsWrong: wrong, fieldsMissing: missing, perField,
    matchable, matched, missedMatches: missedMatch, falseMatches,
    examples,
  };
}

describe('Engineering Agent baseline', () => {
  it('reads the test set and scores it', async () => {
    const { readFiles } = await import('../../src/lib/reader/run');
    const { guessMapping } = await import('../../src/lib/reader/sheet');
    const truth = JSON.parse(readFileSync(join(SET, 'truth.json'), 'utf8')) as TruthFile;
    const names = Object.keys(truth.printed);
    const fileOf = (name: string) => new File([readFileSync(join(SET, name))], name);
    const read = async (list: string[]) => {
      const started = Date.now();
      const result = await readFiles({ projectId: 'eval', files: list.map(fileOf), ar: false, importMapping: async (_name, sheets) => guessMapping(sheets) });
      return { result, seconds: Math.round((Date.now() - started) / 100) / 10 };
    };
    // READER_EVAL_ROWS: score a review table saved elsewhere (the app's draft rows, read with AI on TEST) instead of reading.
    if (process.env.READER_EVAL_ROWS) {
      const saved = JSON.parse(readFileSync(process.env.READER_EVAL_ROWS, 'utf8')) as Row[];
      const fileNames = [...new Set(saved.flatMap((r) => Object.values(r.sources).map((s) => s?.fileName).filter((n): n is string => !!n)))];
      const report = { measured: new Date().toISOString(), how: `rows from ${process.env.READER_EVAL_ROWS}`, together: score(truth, names, saved),
        perFile: Object.fromEntries(names.map((n) => [n, score(truth, [n], saved.filter((r) => Object.values(r.sources).some((s) => s?.fileName === n)))])), fileNames };
      mkdirSync(dirname(OUT), { recursive: true });
      writeFileSync(OUT, `${JSON.stringify(report, null, 1)}\n`);
      return;
    }
    const perFile: Record<string, unknown> = {};
    for (const name of names) {
      const { result, seconds } = await read([name]);
      const state = result.files[0]!;
      // READER_EVAL_DUMP: a folder to keep each file's rows in, to see why a unit was missed.
      if (process.env.READER_EVAL_DUMP) { mkdirSync(process.env.READER_EVAL_DUMP, { recursive: true }); writeFileSync(join(process.env.READER_EVAL_DUMP, `${name}.rows.json`), JSON.stringify(result.rows.map((r) => ({ values: r.values, flags: r.flags, notes: r.notes, from: Object.values(r.sources).find(Boolean) })), null, 1)); }
      perFile[name] = { status: state.status, pages: state.pages, needsAi: state.failed.length, said: state.failed.slice(0, 2).map((x) => x.message), seconds, ...score(truth, [name], result.rows as Row[]) };
    }
    // A real set holds several projects: files are read together only with the other files of their own project.
    const byProject: Record<string, unknown> = {};
    for (const [project, list] of Object.entries(truth.projects ?? {})) {
      const one = await read(list);
      byProject[project] = { seconds: one.seconds, ...score(truth, list, one.result.rows as Row[]) };
    }
    const all = truth.projects ? { seconds: 0, result: { files: [], rows: [] } } : await read(names);
    const report = {
      measured: new Date().toISOString(),
      how: 'scripts/reader-eval/measure.eval.ts: the reader without AI, guessed sheet mapping',
      together: { seconds: all.seconds, files: all.result.files.map((f) => ({ name: f.name, status: f.status, pages: f.pages, needsAi: f.failed.length })), ...score(truth, names, all.result.rows as Row[]) },
      perFile,
      byProject,
    };
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, `${JSON.stringify(report, null, 1)}\n`);
    console.log(JSON.stringify({ together: { ...report.together, files: undefined, perField: undefined } }, null, 1));
    expect(report.together.units).toBe(truth.units.length);
  });
});

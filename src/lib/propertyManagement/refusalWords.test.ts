// Every refusal a property management function can raise has Arabic and English words (plan item 8).
// The codes come from the migrations themselves, so a new refusal without words fails here:
// - every property management migration (*property_management*, *_pm_*), Ejar's included;
// - property functions (public.app_pm_*, app_private.pm_*) that other migrations define, such as the
//   gate every property function passes (app_private.pm_require) and the papers list;
// - the shared functions those migrations call (handoffs, parties), one level down.
// A function counts in its last definition, the one in force once the chain is applied. Codes raised
// only while a migration runs (DO blocks) never reach a person and are left out.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hasWords, pmError } from './labels';

const DIR = 'supabase/migrations/';
const FILES = readdirSync(DIR).filter((n) => n.endsWith('.sql')).sort();
const PM_FILE = /property_management|_pm_/;
const PM_FUNCTION = /^(public\.app_pm_|app_private\.pm_)/;
const ARABIC = /[؀-ۿ]/;

/** The SQL a migration keeps once it has run: blocks that run only during the migration are dropped. */
const kept = (sql: string): string => sql.replace(/\bDO\s+(\$[a-z_]*\$)[\s\S]*?\1/gi, '');

/** Each function a migration defines, with its body (between its dollar quotes). */
function definitions(sql: string): Array<[name: string, body: string]> {
  const found: Array<[string, string]> = [];
  for (const m of sql.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+((?:public|app_private)\.[a-z0-9_]+)\s*\(/gi)) {
    const from = m.index ?? 0;
    const open = /\$([a-z_]*)\$/i.exec(sql.slice(from));
    if (!open) continue;
    const start = from + open.index + open[0].length;
    const end = sql.indexOf(open[0], start);
    found.push([(m[1] ?? '').toLowerCase(), sql.slice(start, end < 0 ? undefined : end)]);
  }
  return found;
}

/** The code before the colon of every RAISE EXCEPTION '<code>: …' in the text. */
const codesIn = (sql: string): string[] => [...sql.matchAll(/RAISE\s+EXCEPTION\s+'([a-z][a-z0-9_]*):/gi)].map((m) => m[1] ?? '');

/** Every refusal code a property management function can raise, with where it comes from. */
function refusalCodes(): Map<string, string> {
  const sql = new Map(FILES.map((n) => [n, kept(readFileSync(DIR + n, 'utf8'))]));
  const pmFiles = FILES.filter((n) => PM_FILE.test(n));
  const last = new Map<string, { file: string; body: string }>();
  for (const file of FILES) for (const [name, body] of definitions(sql.get(file) ?? '')) last.set(name, { file, body });

  const codes = new Map<string, string>();
  const add = (list: string[], from: string) => { for (const c of list) if (!codes.has(c)) codes.set(c, from); };
  for (const file of pmFiles) add(codesIn(sql.get(file) ?? ''), file);
  for (const [name, d] of last) if (PM_FUNCTION.test(name) && !PM_FILE.test(d.file)) add(codesIn(d.body), `${name} (${d.file})`);
  const called = new Set(pmFiles.flatMap((file) => [...(sql.get(file) ?? '').matchAll(/\b((?:public|app_private)\.[a-z0-9_]+)\s*\(/gi)]
    .map((m) => (m[1] ?? '').toLowerCase())));
  for (const name of called) {
    const d = last.get(name);
    if (d && !PM_FUNCTION.test(name) && !PM_FILE.test(d.file)) add(codesIn(d.body), `${name} (${d.file})`);
  }
  return codes;
}

describe('property management refusals: words for every code', () => {
  const codes = refusalCodes();

  it('reads every property management migration, Ejar\'s included, and the gate in other migrations', () => {
    const pmFiles = FILES.filter((n) => PM_FILE.test(n));
    expect(pmFiles.length).toBeGreaterThanOrEqual(14);
    expect(pmFiles.some((n) => n.endsWith('_pm_ejar_connector_fields.sql'))).toBe(true);
    expect(pmFiles.some((n) => n.endsWith('_pm_ejar_readiness.sql'))).toBe(true);
    expect(codes.size).toBeGreaterThan(260);
    // From the property migrations, the Ejar office link, the gate, the papers list and the shared handoffs.
    for (const code of ['lease_dates', 'import_size', 'ejar_link_open', 'iban_format', 'not_entitled', 'not_allowed', 'handoff_closed']) {
      expect(codes.has(code), code).toBe(true);
    }
    // Raised while a migration runs, never to a person.
    expect(codes.has('pm_fixes_open_bills')).toBe(false);
  });

  it('every code reads in Arabic and in English, and never as the database wrote it', () => {
    const missing = [...codes.keys()].filter((code) => !hasWords(code)).map((code) => `${code} (${codes.get(code)})`);
    expect(missing, 'refusal codes without words in labels.ts').toEqual([]);
    for (const code of codes.keys()) {
      // A blocked state and a completion carry their own codes after the colon, which have words too;
      // a phone match carries the name of the person on file, which is shown as it is.
      const detail = code === 'state_blocked' ? 'not_vacant' : code === 'completion_evidence' ? 'note'
        : code.startsWith('buyer_phone_') ? 'Omar has this phone'
          // An incomplete inspection lists its missing items after its words (shown by the inspection panel).
          : code === 'inspection_incomplete' ? '' : 'raw text';
      const ar = pmError(new Error(`${code}: ${detail}`), true);
      const en = pmError(new Error(`${code}: ${detail}`), false);
      expect(ar, code).not.toContain('raw text');
      expect(en, code).not.toContain('raw text');
      expect(ar, code).not.toContain(code);
      expect(en, code).not.toContain(code);
      expect(ar, code).toMatch(ARABIC);
      expect(en, code).not.toMatch(ARABIC);
    }
  });

  it('a company without Property in its plan, and someone without the papers permission, are told what to do', () => {
    expect(pmError(new Error('not_entitled: property'), false)).toBe('Property management is not part of your company\'s plan. Contact Wassel to add it.');
    expect(pmError(new Error('not_entitled: property'), true)).toContain('تواصل مع وصل');
    expect(pmError(new Error('not_entitled: legal'), false)).toBe('This is not part of your company\'s plan. Contact Wassel to add it.');
    expect(pmError(new Error('not_allowed: Property papers need their permission'), false)).toContain('property papers');
    expect(pmError(new Error('not_allowed: Property papers need their permission'), true)).toContain('أوراق الأملاك');
  });

  it('an Ejar step and the office link each say what stops them (the link\'s words never answer a step)', () => {
    const sentences = FILES.filter((n) => PM_FILE.test(n)).flatMap((n) => [...readFileSync(DIR + n, 'utf8')
      .matchAll(/RAISE\s+EXCEPTION\s+'ejar_state: ([^']+)'/gi)].map((m) => m[1] ?? ''));
    // Five from the ledger and the office link, two from sending a lease (*_pm_ejar_journey.sql).
    expect(new Set(sentences).size).toBe(7);
    const general = pmError(new Error('ejar_state: something new'), false);
    for (const sentence of new Set(sentences)) {
      const en = pmError(new Error(`ejar_state: ${sentence}`), false);
      expect(en, sentence).not.toBe(general);
      expect(pmError(new Error(`ejar_state: ${sentence}`), true), sentence).toMatch(ARABIC);
    }
    for (const step of ['Only a requested step can be marked as submitted', 'This step already has an outcome', 'Only an open step is checked']) {
      expect(pmError(new Error(`ejar_state: ${step}`), false), step).not.toMatch(/link/);
    }
    expect(pmError(new Error('ejar_state: Only a requested step can be marked as submitted'), false)).toBe('Only a step that is ready to submit can be marked as submitted.');
    expect(pmError(new Error('ejar_state: Unknown activation status'), false)).toContain('nothing changed');
    expect(pmError(new Error('ejar_link_open: A request is already open or linked'), false))
      .toBe('A request to link the office to Ejar is already open, or the office is already linked.');
    expect(pmError(new Error('ejar_link_open: The office is linked or waiting for Ejar; its CR and licence cannot change now'), false))
      .toBe('The office is linked or waiting for Ejar; its CR and licence cannot change now.');
  });
});

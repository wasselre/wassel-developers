import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BOOT_RECORDS_VIEW, BOOT_SERVER_ONLY_KEYS, BOOT_SLIM_KEYS, bootRecordsPlan, bootShardCount, bootSlimKeys, displayKeysForSave,
  frozenAmong, isAppendOnlyKey, notesUnion, samePlan,
} from './bootRecords';

const models = [
  { id: 'c', name: 'clients', is_hardcoded: false },
  { id: 'u', name: 'units', is_hardcoded: false },
  { id: 'm', name: 'market_listings', is_hardcoded: true },
  { id: 'd', name: 'districts', is_hardcoded: true },
  { id: 'r', name: 'regions', is_hardcoded: true },
  { id: 'f', name: 'followups' },
];

describe('login records plan', () => {
  it('leaves out summary and second-wave models and reads frozen ones from unified_records', () => {
    expect(bootRecordsPlan(models)).toEqual({ excluded: ['m', 'u'], frozen: ['d', 'r'] });
  });

  it('compares plans regardless of model order', () => {
    expect(samePlan(bootRecordsPlan(models), bootRecordsPlan([...models].reverse()))).toBe(true);
    expect(samePlan(bootRecordsPlan(models), bootRecordsPlan(models.filter((m) => m.id !== 'd')))).toBe(false);
    expect(samePlan(bootRecordsPlan(models), bootRecordsPlan([...models, { id: 'x', name: 'competitors' }]))).toBe(false);
  });

  it('leaves out the models a boot loads after the first paint as well', () => {
    expect(bootRecordsPlan(models, ['f', 'u'])).toEqual({ excluded: ['f', 'm', 'u'], frozen: ['d', 'r'] });
    expect(samePlan(bootRecordsPlan(models, ['f']), bootRecordsPlan(models))).toBe(false);
  });

  it('finds the frozen models of the second wave', () => {
    expect(frozenAmong(models, ['u', 'm', 'c'])).toEqual(['m']);
    expect(frozenAmong(models, [])).toEqual([]);
  });
});

describe('login range count', () => {
  it('sizes ranges to about one full page from the previous login', () => {
    expect(bootShardCount(null)).toBe(32);
    expect(bootShardCount(undefined)).toBe(32);
    expect(bootShardCount(Number.NaN)).toBe(32);
    expect(bootShardCount(0)).toBe(0);
    expect(bootShardCount(1499)).toBe(0);
    expect(bootShardCount(1500)).toBe(8);
    expect(bootShardCount(8000)).toBe(8);
    expect(bootShardCount(15464)).toBe(16);
    expect(bootShardCount(29276)).toBe(32);
    expect(bootShardCount(32000)).toBe(32);
    expect(bootShardCount(32001)).toBe(64);
    expect(bootShardCount(500000)).toBe(64);
  });
});

describe('records_boot', () => {
  it('is the view the migration creates, leaving out only keys the browser never reads', () => {
    const file = readdirSync('supabase/migrations').find((n) => n.endsWith('_alkhoyool_boot_records_slim.sql'));
    expect(file).toBeTruthy();
    const sql = readFileSync(`supabase/migrations/${file}`, 'utf8');
    expect(sql).toContain(`CREATE VIEW public.${BOOT_RECORDS_VIEW} WITH (security_invoker = true)`);
    const keys = /r\.data - '\{([^}]+)\}'::text\[\]/.exec(sql)?.[1]?.split(',') ?? [];
    expect(keys).toEqual(['source_import', 'source_import_hash', 'maqsam_payload']);
    // The device record cache strips exactly these (lib/recordCache/core.ts).
    expect([...BOOT_SERVER_ONLY_KEYS]).toEqual(keys);
    // The save guard keeps exactly the keys the view leaves out.
    expect(sql).toContain(`ARRAY[${keys.map((k) => `'${k}'`).join(', ')}]`);
  });

  it('leaves out keys no app code reads: records in memory do not have them', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) files.push(path);
      }
    };
    walk('src');
    const readers = files.filter((path) => path !== 'src/lib/bootRecords.ts'
      && /\b(source_import|source_import_hash|maqsam_payload)\b/.test(readFileSync(path, 'utf8')));
    // A screen that needs one of these keys must read the record from
    // unified_records (as opening a record does), or the key must leave
    // records_boot and the keep_server_keys trigger.
    expect(readers).toEqual([]);
  }, 60_000); // reads every source file; slow while a build runs alongside
});

describe('display-only keys in the migration (20261020170000)', () => {
  it('are the keys the view leaves out and the trigger keeps, per model', () => {
    const file = readdirSync('supabase/migrations').find((n) => n.endsWith('_alkhoyool_boot_records_notes.sql'));
    expect(file).toBeTruthy();
    const sql = readFileSync(`supabase/migrations/${file}`, 'utf8');
    expect(sql).toContain(`CREATE OR REPLACE VIEW public.${BOOT_RECORDS_VIEW} WITH (security_invoker = true)`);
    for (const [model, keys] of Object.entries(BOOT_SLIM_KEYS)) {
      expect(sql).toContain(`WHEN (SELECT m.id FROM public.models m WHERE m.name = '${model}')`);
      expect(sql).toContain(`'{${[...BOOT_SERVER_ONLY_KEYS, ...keys].join(',')}}'::text[]`);
      expect(sql).toContain(`model_name = '${model}' THEN
    keys := keys || ARRAY[${keys.map((k) => `'${k}'`).join(', ')}]`);
    }
    expect(sql).toContain("ELSE '{" + BOOT_SERVER_ONLY_KEYS.join(',') + "}'::text[]");
  });
});

describe('display-only keys by model name', () => {
  it('are looked up by model name', () => {
    expect(bootSlimKeys('clients')).toEqual(['notes']);
    expect(bootSlimKeys('phone_calls')).toEqual(['maqsam_segments', 'transcription_text']);
    expect(bootSlimKeys('units')).toEqual([]);
    expect(bootSlimKeys(undefined)).toEqual([]);
    expect(bootSlimKeys('constructor')).toEqual([]);
    expect(isAppendOnlyKey('clients', 'notes')).toBe(true);
    expect(isAppendOnlyKey('phone_calls', 'transcription_text')).toBe(false);
    expect(isAppendOnlyKey('units', 'notes')).toBe(false);
  });
});

describe('notesUnion — clients notes only gain entries (alkhoyool_private.notes_union)', () => {
  const a = { id: 'a', text: '1' }, b = { id: 'b', text: '2' }, c = { id: 'c', text: '3' };
  it('keeps every stored entry and adds the written ones it lacks', () => {
    expect(notesUnion([a, b], [c])).toEqual([a, b, c]);
    expect(notesUnion([a, b], [a])).toEqual([a, b]);
    expect(notesUnion([a, b], [b, a, c])).toEqual([a, b, c]);
    expect(notesUnion([a], [])).toEqual([a]);
  });
  it('takes the written copy of an entry with the same id', () => {
    const b2 = { ...b, text: 'edited' };
    expect(notesUnion([a, b], [b2])).toEqual([a, b2]);
  });
  it('leaves the stored list when the written value is not a list, and replaces a stored value that is not one', () => {
    expect(notesUnion([a], null)).toEqual([a]);
    expect(notesUnion([a], 'text')).toEqual([a]);
    expect(notesUnion(undefined, [a])).toEqual([a]);
    expect(notesUnion('old text', [a])).toEqual([a]);
  });
  it('adds an entry without an id once', () => {
    const bare = { text: 'no id' };
    expect(notesUnion([a], [bare])).toEqual([a, bare]);
    expect(notesUnion([a, bare], [bare])).toEqual([a, bare]);
  });
});

describe('displayKeysForSave — what a save sends and what the store keeps', () => {
  const n1 = { id: 'n1', text: 'first' }, n2 = { id: 'n2', text: 'second' };
  it('sends the caller data as it is', () => {
    const data = { client_name: 'x' };
    expect(displayKeysForSave('clients', { data: { notes: [n1] } }, data).sent).toBe(data);
  });
  it('keeps locally a key the save leaves out (the server keeps it too)', () => {
    const r = displayKeysForSave('clients', { data: { client_name: 'old', notes: [n1] } }, { client_name: 'new' });
    expect(r.local).toEqual({ client_name: 'new', notes: [n1] });
    expect(r.sent).toEqual({ client_name: 'new' });
  });
  it('keeps every known note when a save sends fewer (stale draft)', () => {
    const r = displayKeysForSave('clients', { data: { notes: [n1, n2] } }, { notes: [n1, { id: 'n3', text: 'third' }] });
    expect(r.local.notes).toEqual([n1, n2, { id: 'n3', text: 'third' }]);
  });
  it('drops locally a key the save sends that this tab never read (the server merges it)', () => {
    const r = displayKeysForSave('clients', { data: { client_name: 'x' } }, { client_name: 'x', notes: [n2] });
    expect('notes' in r.local).toBe(false);
    expect(r.sent.notes).toEqual([n2]);
  });
  it('writes the call transcripts as sent when this tab had them', () => {
    const r = displayKeysForSave('phone_calls', { data: { transcription_text: 'old' } }, { transcription_text: 'new' });
    expect(r.local).toEqual({ transcription_text: 'new' });
  });
  it('changes nothing for a new record or a model without such keys', () => {
    const data = { notes: [n1] };
    expect(displayKeysForSave('clients', undefined, data).local).toBe(data);
    expect(displayKeysForSave('units', { data: { notes: 'x' } }, { a: 1 }).local).toEqual({ a: 1 });
  });
});

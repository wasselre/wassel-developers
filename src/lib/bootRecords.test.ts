import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BOOT_RECORDS_VIEW, BOOT_SERVER_ONLY_KEYS, bootRecordsPlan, bootShardCount, frozenAmong, samePlan } from './bootRecords';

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

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { alertWords } from './alertWords';

describe('alertWords (UI-SI-07, RV-SI-3)', () => {
  it('says a known kind in plain words, in both languages, with what to do', () => {
    const en = alertWords('level_zero_tick_failed', false);
    const ar = alertWords('level_zero_tick_failed', true);
    expect(en.what).toMatch(/regular check/);
    expect(ar.what).toMatch(/الفحص الدوري/);
    expect(en.todo).toMatch(/technical admin/);
    expect(`${en.what} ${en.todo} ${ar.what} ${ar.todo}`).not.toMatch(/_/);
  });

  it('gives an unknown kind a general sentence, never its code', () => {
    for (const kind of ['some_future_job_failed', '', null, undefined, 'constructor', '__proto__']) {
      const words = alertWords(kind, false);
      expect(words.what).toBe('Part of the system could not finish its work.');
      expect(words.what).not.toContain(String(kind || 'x_y'));
    }
    expect(alertWords('some_future_job_failed', true).what).toBe('تعذّر على جزء من النظام إكمال عمله.');
  });

  it('has its own words for every kind the database raises today', () => {
    const dir = join(process.cwd(), 'supabase/migrations');
    const kinds = new Set<string>();
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql'))) {
      for (const match of readFileSync(join(dir, file), 'utf8').matchAll(/lz_alert\(\s*'([a-z_]+)'/g)) kinds.add(match[1]);
    }
    expect(kinds.size).toBeGreaterThan(5);
    const general = alertWords('some_future_job_failed', false).what;
    const missing = [...kinds].filter((kind) => alertWords(kind, false).what === general);
    expect(missing).toEqual([]);
  });
});

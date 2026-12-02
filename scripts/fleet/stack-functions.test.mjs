import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundleAll } from './stack-functions.mjs';

// A self-run stack runs each function's folder as it is, so every function must be one file.
describe('Edge Functions bundled for a self-run stack', () => {
  it.each([[false, 8], [true, 6]])('control=%s: each of the %i functions is one file with only remote imports left', async (control, count) => {
    const out = mkdtempSync(join(tmpdir(), 'stack-functions-'));
    try {
      const names = await bundleAll(out, { control });
      expect(names).toHaveLength(count);
      for (const name of names) {
        const code = readFileSync(join(out, name, 'index.ts'), 'utf8');
        expect(code, name).not.toMatch(/from\s*['"]\.\.?\//);
        expect(code, name).toMatch(/Deno\.serve\(/);
      }
    } finally { rmSync(out, { recursive: true, force: true }); }
  }, 60_000);
});

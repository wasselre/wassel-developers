import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundleAll, mainRouter } from './stack-functions.mjs';

// A self-run stack runs its functions folder as it is, so the bundle must be the whole folder.
describe('Edge Functions bundled for a self-run stack', () => {
  it.each([[false, 8], [true, 6]])('control=%s: each of the %i functions is one file, with a main router for exactly those', async (control, count) => {
    const out = join(mkdtempSync(join(tmpdir(), 'stack-functions-')), 'functions');
    try {
      const names = await bundleAll(out, { control });
      expect(names).toHaveLength(count);
      expect(readdirSync(out).sort()).toEqual([...names, 'main'].sort());
      for (const name of names) {
        const code = readFileSync(join(out, name, 'index.ts'), 'utf8');
        expect(code, name).not.toMatch(/from\s*['"]\.\.?\//);
        expect(code, name).toMatch(/Deno\.serve\(/);
      }
      const router = readFileSync(join(out, 'main', 'index.ts'), 'utf8');
      expect(router).toContain(`new Set(${JSON.stringify(names)})`);
      expect(router).toMatch(/status: 404/);
    } finally { rmSync(out, { recursive: true, force: true }); }
  }, 60_000);

  it('refuses a folder that is not empty, so no older function can stay behind', async () => {
    const out = mkdtempSync(join(tmpdir(), 'stack-functions-'));
    mkdirSync(join(out, 'removed-function'));
    writeFileSync(join(out, 'removed-function', 'index.ts'), 'Deno.serve(() => new Response("old"))');
    try { await expect(bundleAll(out)).rejects.toThrow('not empty'); } finally { rmSync(out, { recursive: true, force: true }); }
  });

  it('routes only the names it was given', () => {
    const router = mainRouter(['invite-user']);
    expect(router).toContain('new Set(["invite-user"])');
    expect(router).toContain('/home/deno/functions/${name}');
  });
});

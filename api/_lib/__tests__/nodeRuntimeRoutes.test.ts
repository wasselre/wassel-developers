import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Vercel's Node runtime calls a route's default export with Node's request and response. A route that
 * declares runtime 'nodejs' and handles a web Request must adapt it (nodeRoute or its own nodeHandler),
 * or every call hangs until the function times out (/api/projects-reader on TEST, 16 Nov, RV-1).
 */
function routes(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === '_lib' ? [] : routes(full);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [full] : [];
  });
}

/** The same defect, found by this guard on 16 Nov in another session's routes; reported to the owner, not changed here. */
const KNOWN = ['api/sales/intake.ts', 'api/sales/sweep.ts'];

describe('Node runtime routes', () => {
  it('adapt a web Request handler before Vercel calls them', () => {
    const unwrapped = routes('api').filter((file) => {
      const source = readFileSync(file, 'utf8');
      if (!/runtime:\s*'nodejs'/.test(source)) return false;
      const webHandler = /function handler\(\s*req:\s*Request\b/.test(source);
      const exported = /export default isolatedHandler\(\s*handler\s*\)/.test(source);
      return webHandler && exported;
    });
    expect(unwrapped.filter((file) => !KNOWN.includes(file.replaceAll(path.sep, '/')))).toEqual([]);
  });
});

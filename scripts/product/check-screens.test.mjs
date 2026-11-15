import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importsOf, isScreenCandidate, unreachable, SCREEN_EXCEPTIONS } from './check-screens.mjs';

test('tests, previews and type files are never screens', () => {
  assert.equal(isScreenCandidate('src/pages/Sales/Board.tsx'), true);
  assert.equal(isScreenCandidate('src/pages/Sales/Board.test.tsx'), false);
  assert.equal(isScreenCandidate('src/pages/Sales/Board.render.test.tsx'), false);
  assert.equal(isScreenCandidate('src/pages/Sales/__tests__/x.ts'), false);
  assert.equal(isScreenCandidate('src/dev/salesPreview.tsx'), false);
  assert.equal(isScreenCandidate('src/pages/Sales/types.d.ts'), false);
  assert.equal(isScreenCandidate('src/pages/Sales/board.css'), false);
});

test('follows static, re-export and dynamic imports, and skips type-only ones', () => {
  const dir = mkdtempSync(join(tmpdir(), 'screens-'));
  mkdirSync(join(dir, 'sub'));
  for (const f of ['a.tsx', 'b.ts', 'sub/index.ts', 'd.tsx', 't.ts']) writeFileSync(join(dir, f), '');
  const text = [
    "import A from './a';",
    "export { x } from './b';",
    "const L = lazy(() => import('./d'));",
    "import type { T } from './t';",
    "import './sub';",
    "import React from 'react';",
  ].join('\n');
  const found = importsOf(join(dir, 'entry.tsx'), text).map((p) => p.slice(dir.length + 1)).sort();
  assert.deepEqual(found, ['a.tsx', 'b.ts', 'd.tsx', 'sub/index.ts']);
});

test('every exception gives a reason', () => {
  for (const [file, why] of Object.entries(SCREEN_EXCEPTIONS)) {
    assert.ok(typeof why === 'string' && why.length > 10, `${file} needs a reason`);
  }
});

test('the watched Sales folders have no unused screen today', () => {
  assert.deepEqual(unreachable(), []);
});

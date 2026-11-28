import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { importsOf, isScreenCandidate, staleExceptions, stripComments, unreachable, SCREEN_EXCEPTIONS } from './check-screens.mjs';

test('tests, previews and type files are never screens', () => {
  assert.equal(isScreenCandidate('src/pages/Sales/Board.tsx'), true);
  assert.equal(isScreenCandidate('src/pages/Sales/Board.test.tsx'), false);
  assert.equal(isScreenCandidate('src/pages/Sales/Board.render.test.tsx'), false);
  assert.equal(isScreenCandidate('src/pages/Sales/__tests__/x.ts'), false);
  assert.equal(isScreenCandidate('src/dev/salesPreview.tsx'), false);
  assert.equal(isScreenCandidate('src/pages/Sales/types.d.ts'), false);
  assert.equal(isScreenCandidate('src/pages/Sales/board.css'), false);
});

test('follows static, re-export, dynamic and type-only imports', () => {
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
  const found = importsOf(join(dir, 'entry.tsx'), text).map((p) => p.slice(dir.length + 1).split(sep).join('/')).sort();
  assert.deepEqual(found, ['a.tsx', 'b.ts', 'd.tsx', 'sub/index.ts', 't.ts']);
});

test('every exception gives a reason', () => {
  for (const [file, why] of Object.entries(SCREEN_EXCEPTIONS)) {
    assert.ok(typeof why === 'string' && why.length > 10, `${file} needs a reason`);
  }
});

test('an import written inside a comment is not live', () => {
  assert.equal(stripComments("// import A from './a';\nconst x = 1;").includes('import'), false);
  assert.equal(stripComments("/* import('./b') */ ok").includes('import'), false);
  assert.equal(stripComments("const u = 'https://x.y/z'; // note"), "const u = 'https://x.y/z'; ");
  const dir = mkdtempSync(join(tmpdir(), 'screens-c-'));
  writeFileSync(join(dir, 'a.tsx'), '');
  assert.deepEqual(importsOf(join(dir, 'entry.tsx'), "// import A from './a';"), []);
});

test('an exception for a deleted or reachable file is stale', () => {
  assert.deepEqual(staleExceptions({ 'src/pages/Sales/NoSuchFile.tsx': 'gone already' }), ['src/pages/Sales/NoSuchFile.tsx']);
  assert.deepEqual(staleExceptions({ 'src/main.tsx': 'the entry is always reachable' }), ['src/main.tsx']);
  assert.deepEqual(staleExceptions(), []);
});

test('the watched Sales folders have no unused screen today', () => {
  assert.deepEqual(unreachable(), []);
});

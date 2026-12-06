// JSON values reach Postgres as text: `$n::text::jsonb`, never `$n::jsonb`.
//
// The line-orders Edge Function talks to Postgres through postgres.js. When a parameter's type is json or jsonb
// (which `$n::jsonb` makes it), postgres.js serializes the value with JSON.stringify itself. Every caller here
// already passes JSON.stringify(...), so the text was encoded a second time and saved as a JSON *string*:
// on 6 Dec 2026 the first real order failed with "violates check constraint wa_line_service_orders_checklist_check"
// (checklist must be an array) and the company got 503. The fake databases in the other tests never type
// parameters, so only this scan catches it. With `$n::text::jsonb` the parameter is plain text and Postgres
// parses it once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const control = fileURLToPath(new URL('../../', import.meta.url));
const roots = ['whatsapp', join('supabase', 'functions', 'line-orders')];

function sources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'test' || name === 'node_modules' ? [] : sources(path);
    return /\.(mjs|ts)$/.test(name) && !/\.node\.mjs$/.test(name) ? [path] : [];
  });
}

test('every JSON parameter is passed as text, so postgres.js does not encode it twice', () => {
  const files = roots.flatMap((root) => sources(join(control, root)));
  assert.ok(files.length > 10, 'the scan found the line service sources');
  const offenders = files.flatMap((file) => readFileSync(file, 'utf8').split('\n')
    .map((line, index) => ({ line, at: `${relative(control, file).replaceAll('\\', '/')}:${index + 1}` }))
    .filter(({ line }) => /\$\d+::jsonb/.test(line))
    .map(({ at }) => at));
  assert.deepEqual(offenders, [], 'use $n::text::jsonb for these parameters');
});

test('the order create, the checklist update and the hand-over use the text form', () => {
  const lineService = readFileSync(join(control, 'whatsapp', 'lineService', 'index.mjs'), 'utf8');
  assert.match(lineService, /VALUES \(\$1, \$2, \$3, \$4, \$5, \$6::text::jsonb, \$7, \$8, \$9\)/);
  assert.match(lineService, /SET checklist = \$2::text::jsonb/);
  assert.match(lineService, /jsonb_build_object\('help', \$2::text::jsonb\)/);
});

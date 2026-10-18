// No migration may raise SQLSTATE 40001 or 40P01, by code or by condition
// name. PostgREST retries a transaction that ends in either forever,
// server-side, so one conflict that never clears becomes a CPU storm and a
// request that never answers. Conflicts raise WS409 instead; see
// supabase/migrations/20261019120000_alkhoyool_never_raise_40001.sql, which
// rewrote the earlier raises. Only migrations after it are checked: the older
// files are history and are not replayed over the fixed definitions.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const FIXED_IN = '20261019120000';
const PATTERNS = [
  /errcode\s*=\s*'(40001|40P01|serialization_failure|deadlock_detected)'/i,
  /raise\s+(exception\s+)?sqlstate\s*'(40001|40P01)'/i,
  /raise\s+(exception\s+)?(serialization_failure|deadlock_detected)\b/i,
];

/** Lines in later migrations that raise a retryable SQLSTATE, as "file:line: text". */
export function retryableRaises(files) {
  const out = [];
  for (const [name, text] of files) {
    if (!(name.slice(0, FIXED_IN.length) > FIXED_IN)) continue;
    text.split('\n').forEach((line, i) => {
      if (PATTERNS.some((p) => p.test(line))) out.push(`${name}:${i + 1}: ${line.trim()}`);
    });
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const files = readdirSync(dir).filter((n) => n.endsWith('.sql')).map((n) => [n, readFileSync(new URL(n, dir), 'utf8')]);
  const bad = retryableRaises(files);
  if (bad.length) {
    console.error('These migrations raise a SQLSTATE PostgREST retries forever (use WS409 for conflicts):\n' + bad.join('\n'));
    process.exit(1);
  }
  console.log('No migration after ' + FIXED_IN + ' raises 40001 or 40P01.');
}

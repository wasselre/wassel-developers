#!/usr/bin/env node
/**
 * The readable part of a failed verify.mjs run, for the cloud checks' log (cloudbuild/checks.yaml). verify.mjs prints
 * every failed check's whole output, which for the tests is thousands of lines of passing tests and warnings; Cloud
 * Build's log loses lines of an output that long. This prints, for each failed check, what says why: for the tests,
 * vitest's own "Failed Tests" report and summary; for any other check, the end of its output. It changes no result:
 * the build still fails with verify.mjs's own exit code.
 *
 *   node scripts/ci/verify-report.mjs <verify log>
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const plain = (text) => text.replace(/\x1b\[[0-9;]*m/g, '');

/** The failed checks' sections: [{ name, lines }]. */
export function sections(log) {
  const lines = plain(log).split('\n');
  const result = [];
  let current = null;
  for (const line of lines) {
    const start = line.match(/^----- (.+) -----$/);
    if (start) { current = { name: start[1], lines: [] }; result.push(current); continue; }
    if (/^\d+ check\(s\) failed in /.test(line)) { current = null; continue; }
    if (current) current.lines.push(line);
  }
  return result;
}

/** What to print of one failed check. */
export function excerpt({ name, lines }, { max = 400, tail = 80 } = {}) {
  if (name === 'tests') {
    const start = lines.findIndex((line) => /Failed Tests \d+/.test(line));
    if (start !== -1) return lines.slice(start, start + max);
    const marked = lines.filter((line) => /(^|\s)(FAIL|×)\s|Error:|Test Files|Tests\s+\d/.test(line));
    return [...marked.slice(0, max / 2), '…', ...lines.slice(-tail)];
  }
  return lines.slice(-tail);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const log = readFileSync(process.argv[2], 'utf8');
  for (const section of sections(log)) {
    console.log(`\n===== why "${section.name}" failed =====`);
    for (const line of excerpt(section)) console.log(line);
  }
}

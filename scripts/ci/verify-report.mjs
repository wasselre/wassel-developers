#!/usr/bin/env node
/**
 * The readable part of a failed verify.mjs run, for the cloud checks' log (cloudbuild/checks.yaml). verify.mjs prints
 * every failed check's whole output, which for the tests is thousands of lines of passing tests and warnings; Cloud
 * Build's log loses lines of an output that long. This prints, for each failed check, what says why: for the tests,
 * vitest's own "Failed Tests" report and summary; for any other check, the end of its output. It changes no result:
 * the build still fails with verify.mjs's own exit code. With --screens it prints each failed screen check's report
 * from scripts/ci/screens.mjs's log.
 *
 *   node scripts/ci/verify-report.mjs <verify log>
 *   node scripts/ci/verify-report.mjs --screens <screens log>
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
    if (start && !start[1].startsWith('end ')) { current = { name: start[1], lines: [] }; result.push(current); continue; }
    if (/^\d+ check\(s\) failed in /.test(line)) { current = null; continue; }
    if (current) current.lines.push(line);
  }
  return result;
}

/** What to print of one failed check. */
export function excerpt({ name, lines }, { max = 400, tail = 80 } = {}) {
  if (name === 'tests') {
    // vitest's own report: the failed suites and tests, unhandled errors, and the totals.
    const start = lines.findIndex((line) => /Failed (Tests|Suites) \d+|Unhandled (Errors?|Rejection)/.test(line));
    const totals = lines.filter((line) => /^\s*(Test Files|Tests|Errors)\s{2,}/.test(line));
    if (start !== -1) return [...lines.slice(start, start + max), ...totals];
    const marked = lines.filter((line) => /^\s*(FAIL|×)\s/.test(line));
    return [...marked.slice(0, max), ...totals, '…', ...lines.slice(-tail)];
  }
  return lines.slice(-tail);
}

/** screens.mjs's report of each failed check: [{ name, lines }], plus its closing summary line. */
export function screenFailures(log) {
  const lines = plain(log).split('\n');
  const result = [];
  let current = null;
  for (const line of lines) {
    const start = line.match(/^----- (\S+\.mjs(?: \(\w+\))?) -----$/);
    if (start) { current = { name: start[1], lines: [] }; result.push(current); continue; }
    if (current && line === `----- end ${current.name} -----`) { current = null; continue; }
    if (current) current.lines.push(line);
  }
  const summary = lines.filter((line) => /^FAIL design screen checks: \d+ of/.test(line));
  return { failures: result, summary };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const screens = process.argv[2] === '--screens';
  const log = readFileSync(process.argv[screens ? 3 : 2], 'utf8');
  if (screens) {
    const { failures, summary } = screenFailures(log);
    for (const failure of failures) {
      console.log(`\n===== why screen check "${failure.name}" failed =====`);
      for (const line of failure.lines.slice(-120)) console.log(line);
    }
    for (const line of summary) console.log(line);
  } else {
    for (const section of sections(log)) {
      console.log(`\n===== why "${section.name}" failed =====`);
      for (const line of excerpt(section)) console.log(line);
    }
  }
}

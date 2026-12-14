/**
 * The unreliable-checks log (owner, 14 Dec 2026: "One automatic retry of a failed job only. Write retried-then-passed
 * checks to an unreliable-checks log"). A screen check (scripts/ci/screens.mjs) or a unit test file
 * (scripts/ci/unit-tests.mjs) that failed and then passed on its one retry is written here: one line each, to the file
 * UNRELIABLE_LOG names (GitHub's jobs upload it as an `unreliable-*` artifact, which scripts/ci/weekly-usage.mjs counts)
 * and, on GitHub, as a warning on the run's page. A check that fails twice is a failure and is not written here.
 */
import { appendFileSync } from 'node:fs';

/**
 * One log line: "<where> <check>: failed, then passed on its retry (first run: <its failure>)". The failure is the
 * check's own first FAIL line (not the runner's count of failed checks), else the last line that is not a stack frame.
 */
export function unreliableLine(where, name, firstFailure) {
  const lines = String(firstFailure ?? '').trim().split('\n').map((line) => line.trim())
    .filter((line) => line && !/^at\s/.test(line) && !/^exit \S+$/.test(line) && !/^-----/.test(line));
  const message = lines.find((line) => /^FAIL\s/.test(line) && !/^FAIL design screen checks\b/.test(line)) ?? lines.at(-1) ?? 'no message';
  return `${where} ${name}: failed, then passed on its retry (first run: ${message.slice(0, 200)})`;
}

/** Writes the lines to UNRELIABLE_LOG and, on GitHub, warns on the run's page. */
export function recordUnreliable(lines, { env = process.env, write = appendFileSync, log = console.log } = {}) {
  if (!lines.length) return;
  if (env.UNRELIABLE_LOG) write(env.UNRELIABLE_LOG, `${lines.join('\n')}\n`);
  if (env.GITHUB_ACTIONS) for (const line of lines) log(`::warning title=Unreliable check::${line.replace(/[\r\n%]/g, ' ')}`);
}

// The replay's fixed lists as tests: whole orders on a simulated phone (../replay/README.md). Each list runs in a process of
// its own, because the replay puts its own clock over Date and the timers.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const RUN = join(dirname(fileURLToPath(import.meta.url)), '..', 'replay', 'run.mjs');
const play = (...args) => new Promise((resolve) => {
  execFile(process.execPath, [RUN, '--quiet', ...args], { maxBuffer: 64e6, env: { ...process.env, NODE_TEST_CONTEXT: undefined } }, (error, out, err) => {
    const [, passed, all, broken] = /SCORE (\d+)\/(\d+) {3}rules broken in (\d+)/.exec(out) ?? [];
    resolve({ code: error?.code ?? 0, passed: Number(passed), all: Number(all), broken: Number(broken), failed: out.split('\n').filter((row) => /^(FAIL|HARNESS)/.test(row)), err });
  });
});

// The one order that cannot pass: its server dies one second after the code came, before the code could be typed. The
// code is never kept, so a person asks for it again.
const KNOWN = 'every server dies at 200 s, 199 s old at the code';

test('replay: the 60 fixed orders, the newer list, the four live runs, and every start screen of run 5', async (t) => {
  // One after another: whole orders are heavy work for the computer.
  for (const [name, all, args, known = []] of [
    ['60 fixed orders', 60, []], ['newer orders', 93, ['--extra'], [KNOWN]], ['live runs 1 to 4', 8, ['--list', 'runs']], ['start screens', 64, ['--list', 'starts']],
    ['orders of the reviewer', 5, ['--list', 'review']], ['second press on the sheet and on the send screen', 6, ['--list', 'twice']], ['an AI that always picks a wrong button, also as the place to type', 183, ['--list', 'worst']],
    ['the 900 s worker\'s later life', 8, ['--list', 'life']],
    ['a router that gives 400 s to the 900 s robot (review 17, S1)', 16, ['--list', 'mismatch']],
    ['a phone so slow that every run stops for time: later runs never ask for a new SMS or call (review 17, S4)', 8, ['--list', 'resumes', '--opms', '40000,50000,60000,70000']],
  ]) await t.test(name, async () => {
    const result = await play(...args);
    assert.deepEqual(result.failed.filter((row) => !known.some((one) => row.includes(one))), [], result.err);
    assert.deepEqual([result.code, result.all, result.passed, result.broken], [0, all, all - known.length, 0], result.err);
  });
});

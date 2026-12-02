import { afterAll, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHECK_TIMEOUT_MS, runCheck } from './check-design-screens.mjs';

const dir = mkdtempSync(join(tmpdir(), 'design-screens-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function script(name, body) {
  const file = join(dir, name);
  writeFileSync(file, body);
  return file;
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  // On Linux an ended process can stay listed until it is reaped (in a container whose first process doesn't reap).
  try {
    return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]?.[0] !== 'Z';
  } catch {
    return true;
  }
};

describe('design screen checks: one check at a time, with a time limit', () => {
  it('waits 45 minutes by default, above the slowest check that passes on CI (28 minutes)', () => {
    expect(CHECK_TIMEOUT_MS).toBe(45 * 60_000);
  });

  it('reports a check that ends, with its exit code', async () => {
    expect(await runCheck(script('pass.mjs', 'process.exit(0);'), { timeoutMs: 10_000 })).toEqual({ status: 0, signal: null, timedOut: false });
    expect(await runCheck(script('fail.mjs', 'process.exit(3);'), { timeoutMs: 10_000 })).toEqual({ status: 3, signal: null, timedOut: false });
  });

  it('stops a check that never ends, together with what it started, and says so', async () => {
    // Like a rendered check whose page never draws: it starts a helper (as it would start Vite) and waits forever.
    const helperPid = join(dir, 'helper.pid');
    const hung = script('hung.mjs', `
      import { spawn } from 'node:child_process';
      import { writeFileSync } from 'node:fs';
      const helper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
      writeFileSync(${JSON.stringify(helperPid)}, String(helper.pid));
      setInterval(() => {}, 1000);
    `);
    const started = Date.now();
    const result = await runCheck(hung, { timeoutMs: 1_500 });
    expect(result.timedOut).toBe(true);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(existsSync(helperPid)).toBe(true);
    const pid = Number(readFileSync(helperPid, 'utf8'));
    for (let i = 0; i < 50 && alive(pid); i++) await new Promise((resolve) => setTimeout(resolve, 100));
    expect(alive(pid)).toBe(false);
  }, 20_000);
});

import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundleAll, keepStackMain, mainRouter } from './stack-functions.mjs';

// A self-run stack runs its functions folder as it is, so the bundle must be the whole folder.
describe('Edge Functions bundled for a self-run stack', () => {
  it.each([[false, 8], [true, 7]])('control=%s: each of the %i functions is one file, with a main router for exactly those', async (control, count) => {
    const out = join(mkdtempSync(join(tmpdir(), 'stack-functions-')), 'functions');
    try {
      const names = await bundleAll(out, { control });
      expect(names).toHaveLength(count);
      expect(readdirSync(out).sort()).toEqual([...names, 'main'].sort());
      for (const name of names) {
        const code = readFileSync(join(out, name, 'index.ts'), 'utf8');
        expect(code, name).not.toMatch(/from\s*['"]\.\.?\//);
        expect(code, name).toMatch(/Deno\.serve\(/);
      }
      const router = readFileSync(join(out, 'main', 'index.ts'), 'utf8');
      expect(router).toContain(`new Set(${JSON.stringify(names)})`);
      expect(router).toMatch(/status: 404/);
    } finally { rmSync(out, { recursive: true, force: true }); }
  }, 60_000);

  it('refuses a folder that is not empty, so no older function can stay behind', async () => {
    const out = mkdtempSync(join(tmpdir(), 'stack-functions-'));
    mkdirSync(join(out, 'removed-function'));
    writeFileSync(join(out, 'removed-function', 'index.ts'), 'Deno.serve(() => new Response("old"))');
    try { await expect(bundleAll(out)).rejects.toThrow('not empty'); } finally { rmSync(out, { recursive: true, force: true }); }
  });

  it("keeps the stack's own event worker beside the router, never the stack's router", () => {
    const base = mkdtempSync(join(tmpdir(), 'stack-main-'));
    const stackMain = join(base, 'old', 'main');
    const outMain = join(base, 'new', 'main');
    try {
      mkdirSync(join(stackMain, 'events'), { recursive: true });
      writeFileSync(join(stackMain, 'events', 'index.ts'), '// the stack\'s event worker');
      writeFileSync(join(stackMain, 'logging.ts'), '// the stack\'s logging');
      writeFileSync(join(stackMain, 'index.ts'), '// the stack\'s own router');
      mkdirSync(outMain, { recursive: true });
      writeFileSync(join(outMain, 'index.ts'), mainRouter(['invite-user']));
      expect(keepStackMain(stackMain, outMain).sort()).toEqual(['events', 'logging.ts']);
      expect(readFileSync(join(outMain, 'events', 'index.ts'), 'utf8')).toBe('// the stack\'s event worker');
      expect(readFileSync(join(outMain, 'logging.ts'), 'utf8')).toBe('// the stack\'s logging');
      expect(readFileSync(join(outMain, 'index.ts'), 'utf8')).toContain('new Set(["invite-user"])');
      expect(() => keepStackMain(outMain, outMain)).toThrow('not the new one');
      expect(() => keepStackMain(join(base, 'missing'), outMain)).toThrow('does not exist');
    } finally { rmSync(base, { recursive: true, force: true }); }
  });

  it('gives line-orders a 900 s worker and every other function 400 s', async () => {
    // The generated router is plain JavaScript: run it with stand-ins for Deno and EdgeRuntime.
    const lives = {};
    let serve;
    const Deno = { serve: (fn) => { serve = fn; }, env: { toObject: () => ({}) } };
    const EdgeRuntime = { userWorkers: { create: async (opts) => {
      lives[opts.servicePath.split('/').pop()] = opts.workerTimeoutMs;
      return { fetch: async () => new Response('ok') };
    } } };
    new Function('Deno', 'EdgeRuntime', mainRouter(['line-orders', 'invite-user', 'cloud-signup']))(Deno, EdgeRuntime);
    for (const name of ['line-orders', 'invite-user', 'cloud-signup']) expect((await serve(new Request(`https://stack.test/${name}/x`))).status).toBe(200);
    expect(lives).toEqual({ 'line-orders': 900_000, 'invite-user': 400_000, 'cloud-signup': 400_000 });
    // The robot plans its runs inside this life: its own limit must be the same number.
    const { WORKER_LIMIT_MS } = await import('../../control/supabase/functions/line-orders/handler.mjs');
    expect(WORKER_LIMIT_MS).toBe(lives['line-orders']);
  });

  it('tells each worker the life it gave it (review 17, S1), over any value of that name in its own environment', async () => {
    const told = {};
    let serve;
    const Deno = { serve: (fn) => { serve = fn; }, env: { toObject: () => ({ ROUTER_WORKER_LIMIT_MS: '1', OTHER: 'kept' }) } };
    const EdgeRuntime = { userWorkers: { create: async (opts) => {
      const env = Object.fromEntries(opts.envVars);
      told[opts.servicePath.split('/').pop()] = [env.ROUTER_WORKER_LIMIT_MS, String(opts.workerTimeoutMs), env.OTHER];
      expect(opts.envVars.filter(([key]) => key === 'ROUTER_WORKER_LIMIT_MS')).toHaveLength(1);
      return { fetch: async () => new Response('ok') };
    } } };
    new Function('Deno', 'EdgeRuntime', mainRouter(['line-orders', 'invite-user']))(Deno, EdgeRuntime);
    for (const name of ['line-orders', 'invite-user']) await serve(new Request(`https://stack.test/${name}/x`));
    expect(told).toEqual({ 'line-orders': ['900000', '900000', 'kept'], 'invite-user': ['400000', '400000', 'kept'] });
    // What the robot then plans with: the router's number.
    const { lineServiceSwitches } = await import('../../control/supabase/functions/line-orders/handler.mjs');
    expect(lineServiceSwitches((name) => ({ ROUTER_WORKER_LIMIT_MS: told['line-orders'][0] })[name]).workerLimitMs).toBe(900_000);
  });

  it('gives line-orders a CPU budget of 30 s soft / 60 s hard; every other function keeps edge-runtime\'s own 1 s / 2 s (run 5, 21 Dec 2026)', async () => {
    // Run 5 was killed by "shutdown (CPUTime)" at 2.3 s: edge-runtime v1.79.2 counts CPU over the worker's whole life
    // (timers included) against 1 000 ms soft / 2 000 ms hard unless the router passes its own numbers.
    const cpu = {};
    let serve;
    const Deno = { serve: (fn) => { serve = fn; }, env: { toObject: () => ({}) } };
    const EdgeRuntime = { userWorkers: { create: async (opts) => {
      cpu[opts.servicePath.split('/').pop()] = [opts.cpuTimeSoftLimitMs, opts.cpuTimeHardLimitMs, 'cpuTimeSoftLimitMs' in opts, 'cpuTimeHardLimitMs' in opts];
      return { fetch: async () => new Response('ok') };
    } } };
    new Function('Deno', 'EdgeRuntime', mainRouter(['line-orders', 'invite-user', 'hq-users']))(Deno, EdgeRuntime);
    for (const name of ['line-orders', 'invite-user', 'hq-users']) expect((await serve(new Request(`https://stack.test/${name}/x`))).status).toBe(200);
    expect(cpu).toEqual({
      'line-orders': [30_000, 60_000, true, true],
      // Not passed at all (not 0, which would switch the limit off): edge-runtime's defaults apply.
      'invite-user': [undefined, undefined, false, false],
      'hq-users': [undefined, undefined, false, false],
    });
  });

  it('routes only the names it was given', () => {
    const router = mainRouter(['invite-user']);
    expect(router).toContain('new Set(["invite-user"])');
    expect(router).toContain('/home/deno/functions/${name}');
  });
});

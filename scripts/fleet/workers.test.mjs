/**
 * Combined-worker planning tests with sleeping Fly templates, fake company refs, injected command
 * runners and spawned CLI dry-runs. No test contacts a provider or uses a real credential.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SHARED_KEY_NAMES,
  planDeploy,
  planDestroy,
  readWorkerVersion,
  renderFlyToml,
  runPlan,
  workerAppName,
  workerSecrets,
} from './lib/workers.mjs';

const REF = 'fakeabcdefghijklmno1';
const OTHER_REF = 'fakeabcdefghijklmno2';
const WAKE = 'synthetic-wake-value';
const COMPANY = { slug: 'acme', ref: REF, origin: 'https://acme.example.invalid' };
const TEMPLATE = `app = "wd-SLUG-ai"
primary_region = 'bom'

[http_service]
  auto_stop_machines = 'stop'
  auto_start_machines = true
  min_machines_running = 0
`;
const CLI = fileURLToPath(new URL('./ai-worker.mjs', import.meta.url));
const dirs = [];

afterEach(() => { while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true }); });

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-worker-test-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'fleet'), { recursive: true });
  const registry = join(dir, 'fleet', 'companies.json');
  const template = join(dir, 'fly.toml');
  writeFileSync(registry, `${JSON.stringify({ companies: { acme: COMPANY } }, null, 2)}\n`);
  writeFileSync(template, TEMPLATE);
  return { dir, registry, template };
}

function providerEnv(extra = {}) {
  const env = {
    ...process.env,
    FLEET_REGISTRY: 'file',
    FLEET_ALLOW_PROVIDER_WRITES: '0',
    AI_WORKER_SECRET: WAKE,
    APP_ANTHROPIC_API_KEY: 'synthetic-anthropic-value',
    FAL_KEY: 'synthetic-fal-value',
    ...extra,
  };
  delete env.FLEET_CONTROL_REF;
  return env;
}

describe('worker names and sleeping templates', () => {
  it('accepts lowercase letters, digits and hyphens up to 30 characters', () => {
    expect(workerAppName('acme-2')).toBe('wd-acme-2-ai');
    expect(workerAppName('a'.repeat(30))).toBe(`wd-${'a'.repeat(30)}-ai`);
  });

  it.each(['', 'Acme', 'acme_ai', 'acme.ai', 'a'.repeat(31), undefined])('refuses invalid slug %s', (slug) => {
    expect(() => workerAppName(slug)).toThrow(/slug/i);
  });

  it('refuses a template that keeps a machine running when idle', () => {
    expect(() => renderFlyToml(TEMPLATE.replace('min_machines_running = 0', 'min_machines_running = 1'), { slug: 'acme' }))
      .toThrow('worker template must keep no machine running when idle');
    expect(() => renderFlyToml(TEMPLATE.replace("  auto_stop_machines = 'stop'\n", ''), { slug: 'acme' }))
      .toThrow('worker template must keep no machine running when idle');
    expect(() => renderFlyToml(TEMPLATE.replace("'stop'", "'always'"), { slug: 'acme' }))
      .toThrow('worker template must keep no machine running when idle');
  });

  it('accepts a self-exiting template only with AI_WORKER_IDLE_MS and no restart of a clean exit (BW6-3)', () => {
    const off = TEMPLATE.replace("auto_stop_machines = 'stop'", 'auto_stop_machines = "off"');
    const selfExiting = `${off}\n[env]\n  AI_WORKER_IDLE_MS = "300000"\n`;
    expect(renderFlyToml(selfExiting, { slug: 'acme' })).toContain('app = "wd-acme-ai"');
    expect(renderFlyToml(`${selfExiting}\n[[restart]]\n  policy = "on-failure"\n`, { slug: 'acme' })).toContain('wd-acme-ai');
    expect(() => renderFlyToml(off, { slug: 'acme' })).toThrow(/AI_WORKER_IDLE_MS/);
    expect(() => renderFlyToml(`${selfExiting}\n[[restart]]\n  policy = "always"\n`, { slug: 'acme' })).toThrow(/clean exit/);
    expect(renderFlyToml(TEMPLATE.replace("'stop'", "'suspend'"), { slug: 'acme' })).toContain('app = "wd-acme-ai"');
  });

  it('substitutes the one company app name and region', () => {
    const rendered = renderFlyToml(TEMPLATE, { slug: 'acme', region: 'bom' });
    expect(rendered).toContain('app = "wd-acme-ai"');
    expect(rendered).toContain("primary_region = 'bom'");
    expect(rendered).not.toContain('SLUG');
  });
});

describe('company binding and plans', () => {
  it('returns only the worker names and explicitly shared keys for the same company', () => {
    const env = {
      APP_ANTHROPIC_API_KEY: 'synthetic-anthropic-value',
      FAL_KEY: 'synthetic-fal-value',
      APP_PROJECT_REF: OTHER_REF,
      UNRELATED_SECRET: 'must-not-pass-through',
    };
    const secrets = workerSecrets({ ...COMPANY, workerSecret: WAKE, serviceRoleKey: 'synthetic-service-key', env }, COMPANY);
    expect(SHARED_KEY_NAMES).toEqual(['APP_ANTHROPIC_API_KEY', 'ANTHROPIC_API_KEY', 'FAL_KEY']);
    expect(secrets).toEqual({
      APP_PROJECT_REF: REF,
      APP_ORIGIN: COMPANY.origin,
      SUPABASE_URL: `https://${REF}.supabase.co`,
      SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service-key',
      AI_WORKER_SECRET: WAKE,
      APP_ANTHROPIC_API_KEY: env.APP_ANTHROPIC_API_KEY,
      FAL_KEY: env.FAL_KEY,
    });
    expect(JSON.stringify(secrets)).not.toContain(OTHER_REF);
    expect(secrets.UNRELATED_SECRET).toBeUndefined();
  });

  it('refuses a ref or origin belonging to another company', () => {
    expect(() => workerSecrets({ ...COMPANY, ref: OTHER_REF, workerSecret: WAKE, serviceRoleKey: 'k', env: {} }, COMPANY))
      .toThrow(/does not match this company/);
    expect(() => workerSecrets({ ...COMPANY, origin: 'https://other.example.invalid', workerSecret: WAKE, serviceRoleKey: 'k', env: {} }, COMPANY))
      .toThrow(/origin does not match/);
  });

  it('requires the worker secret and the company service key, and still accepts the old wakeSecret name', () => {
    expect(() => workerSecrets({ ...COMPANY, serviceRoleKey: 'k', env: {} }, COMPANY)).toThrow('AI_WORKER_SECRET is required.');
    expect(() => workerSecrets({ ...COMPANY, workerSecret: WAKE, env: {} }, COMPANY)).toThrow(/service key is required/);
    expect(workerSecrets({ ...COMPANY, wakeSecret: WAKE, serviceRoleKey: 'k', env: {} }, COMPANY).AI_WORKER_SECRET).toBe(WAKE);
  });

  it('skips the worker when no lane is on', () => {
    expect(planDeploy({ company: COMPANY, lanesOn: [] })).toEqual([
      { kind: 'skip', detail: 'no lane switched on: no worker' },
    ]);
    expect(planDeploy({ company: COMPANY, lanesOn: { fileAi: false, transcription: false } })[0].kind).toBe('skip');
  });

  it('plans one shared app however many lanes are on', () => {
    const steps = planDeploy({ company: COMPANY, lanesOn: ['fileAi', 'transcription', 'designer', 'brochures'] });
    expect(steps.map((step) => step.kind)).toEqual(['create_app', 'set_secrets', 'deploy_image', 'scale_zero_check']);
    expect(steps.filter((step) => step.kind === 'create_app')).toHaveLength(1);
    expect(new Set(steps.map((step) => step.detail.name))).toEqual(new Set(['wd-acme-ai']));
  });

  it('plans removal of that same app for later offboarding', async () => {
    const exec = vi.fn();
    await runPlan(planDestroy({ company: COMPANY }), { exec, dryRun: false, log: () => {} });
    expect(exec).toHaveBeenCalledWith('fly', ['apps', 'destroy', 'wd-acme-ai', '--yes'], { input: undefined });
  });
});

describe('running a plan without exposing secrets', () => {
  it('dry-run executes nothing and logs commands and a secret count only', async () => {
    const exec = vi.fn();
    const lines = [];
    const steps = planDeploy({ company: COMPANY, lanesOn: ['fileAi'], image: 'registry.example.invalid/worker:fake1', config: '/tmp/rendered-fly.toml' });
    steps[1].detail.secrets = workerSecrets({
      ...COMPANY,
      workerSecret: WAKE,
      serviceRoleKey: 'synthetic-service-key',
      env: { APP_ANTHROPIC_API_KEY: 'synthetic-anthropic-value', FAL_KEY: 'synthetic-fal-value' },
    }, COMPANY);
    await runPlan(steps, { exec, log: (line) => lines.push(line) });
    const output = lines.join('\n');
    expect(exec).not.toHaveBeenCalled();
    expect(output).toContain('DRY-RUN fly apps create wd-acme-ai --org wassel');
    expect(output).toContain('DRY-RUN fly secrets import -a wd-acme-ai');
    expect(output).toContain('7 secrets');
    expect(output).toContain('DRY-RUN fly deploy -a wd-acme-ai --image registry.example.invalid/worker:fake1 --config /tmp/rendered-fly.toml --strategy immediate');
    expect(output).toContain('DRY-RUN fly scale show -a wd-acme-ai');
    expect(output).not.toContain('scale count');
    for (const secret of [WAKE, 'synthetic-anthropic-value', 'synthetic-fal-value', 'synthetic-service-key']) expect(output).not.toContain(secret);
  });

  it('apply uses injected exec and sends secret values only in stdin', async () => {
    const calls = [];
    const exec = vi.fn(async (...args) => { calls.push(args); });
    const steps = planDeploy({ company: COMPANY, lanesOn: ['fileAi'] });
    steps[1].detail.secrets = { AI_WORKER_SECRET: WAKE };
    await runPlan(steps, { exec, dryRun: false, log: () => {} });
    expect(calls).toHaveLength(4);
    expect(calls[1][1]).toEqual(['secrets', 'import', '-a', 'wd-acme-ai', '--stage']);
    expect(calls[1][1].join(' ')).not.toContain(WAKE);
    expect(calls[1][2].input).toBe(`AI_WORKER_SECRET=${WAKE}\n`);
    expect(calls[3][1]).toEqual(['scale', 'show', '-a', 'wd-acme-ai']);
  });
});

describe('version reads and the CLI', () => {
  it('reads the worker version through the injected fetch function', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ image: 'worker:fake1', sha: 'a'.repeat(40) }) }));
    await expect(readWorkerVersion(COMPANY, { fetchImpl })).resolves.toEqual({ image: 'worker:fake1', sha: 'a'.repeat(40) });
    expect(fetchImpl).toHaveBeenCalledWith('https://wd-acme-ai.fly.dev/version');
    await expect(readWorkerVersion(COMPANY, { fetchImpl: async () => ({ ok: false, status: 503 }) })).resolves.toEqual({ error: 'Worker version returned HTTP 503.' });
  });

  it('runs a complete CLI dry-run against fixture files without exposing a secret', () => {
    const { dir, registry, template } = fixture();
    const run = spawnSync(process.execPath, [
      CLI, '--slug', 'acme', '--deploy', '--lanes', 'fileAi,transcription',
      '--registry', registry, '--template', template, '--image', 'registry.example.invalid/worker:fake1',
    ], { cwd: dir, env: providerEnv(), encoding: 'utf8' });
    expect(run.status).toBe(0);
    expect(run.stderr).toBe('');
    expect(readFileSync(template, 'utf8')).toBe(TEMPLATE);
    expect(run.stdout).toContain('DRY-RUN fly apps create wd-acme-ai --org wassel');
    expect(run.stdout).toContain('--config ');
    expect(run.stdout).not.toContain(WAKE);
    expect(run.stdout).not.toContain('synthetic-anthropic-value');
    expect(run.stdout).not.toContain('synthetic-fal-value');
  });

  it('--apply without the provider-write environment flag refuses before running Fly', () => {
    const { dir, registry, template } = fixture();
    const run = spawnSync(process.execPath, [
      CLI, '--slug', 'acme', '--deploy', '--apply', '--lanes', 'fileAi',
      '--registry', registry, '--template', template,
    ], { cwd: dir, env: providerEnv(), encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('provider writes are off tonight');
    expect(run.stdout).not.toContain('fly apps create');
  });
});


describe('per-company worker secret and the template check (BW6-1, BW6-2, BW6-4)', () => {
  it('refuses to deploy when infra/ai-worker is not in this release', async () => {
    const { assertWorkerTemplate } = await import('./lib/workers.mjs');
    expect(() => assertWorkerTemplate('infra/ai-worker/fly.toml', () => false)).toThrow(/is not in this release/);
    expect(assertWorkerTemplate('x.toml', () => true)).toBe('x.toml');
  });

  it('makes one secret per company, stores it and writes the vault pair to that company only', async () => {
    const { ensureWorkerSecret } = await import('./lib/deploy.mjs');
    const stored = {};
    const sent = [];
    const deps = {
      readSecrets: async (slug) => stored[slug] ?? {},
      writeSecrets: async (slug, values) => { stored[slug] = { ...(stored[slug] ?? {}), ...values }; },
      runCompanySql: async (company, sql) => { sent.push({ ref: company.ref, sql }); },
    };
    const first = await ensureWorkerSecret(COMPANY, deps);
    const other = await ensureWorkerSecret({ slug: 'other', ref: OTHER_REF, origin: 'https://other.example.invalid' }, deps);
    expect(first.created).toBe(true);
    expect(first.secret).not.toBe(other.secret);
    expect(first.secret.length).toBeGreaterThanOrEqual(43);
    expect(stored.acme.AI_WORKER_SECRET).toBe(first.secret);
    expect(sent.map((entry) => entry.ref)).toEqual([REF, OTHER_REF]);
    expect(sent[0].sql).toContain('ai_worker_secret');
    expect(sent[0].sql).toContain('https://wd-acme-ai.fly.dev');
    expect(sent[0].sql).not.toContain(other.secret);
    const again = await ensureWorkerSecret(COMPANY, deps);
    expect(again).toEqual({ secret: first.secret, created: false });
    // The vault pair is rewritten on every deploy, with the same stored secret (BW6-5).
    expect(sent).toHaveLength(3);
    expect(sent[2].ref).toBe(REF);
    expect(sent[2].sql).toContain('ai_worker_secret');
  });

  it('repairs the vault on the next deploy when the first vault write failed (BW6-5)', async () => {
    const { ensureWorkerSecret } = await import('./lib/deploy.mjs');
    const stored = {};
    let fail = true;
    const sent = [];
    const deps = {
      readSecrets: async (slug) => stored[slug] ?? {},
      writeSecrets: async (slug, values) => { stored[slug] = { ...(stored[slug] ?? {}), ...values }; },
      runCompanySql: async (company, sql) => { if (fail) throw new Error('down'); sent.push(sql); },
    };
    await expect(ensureWorkerSecret(COMPANY, deps)).rejects.toThrow(/vault/);
    fail = false;
    const retry = await ensureWorkerSecret(COMPANY, deps);
    expect(retry.secret).toBe(stored.acme.AI_WORKER_SECRET);
    expect(sent).toHaveLength(1);
  });

  it('moves a secret stored under the old name to AI_WORKER_SECRET and writes it to the vault', async () => {
    const { ensureWorkerSecret } = await import('./lib/deploy.mjs');
    const stored = { acme: { AI_WORKER_WAKE_SECRET: 'w'.repeat(43) } };
    const sent = [];
    const result = await ensureWorkerSecret(COMPANY, {
      readSecrets: async (slug) => stored[slug] ?? {},
      writeSecrets: async (slug, values) => { stored[slug] = { ...stored[slug], ...values }; },
      runCompanySql: async (_company, sql) => { sent.push(sql); },
    });
    expect(result).toEqual({ secret: 'w'.repeat(43), created: false });
    expect(stored.acme.AI_WORKER_SECRET).toBe('w'.repeat(43));
    expect(sent).toHaveLength(1);
  });

  it('looks for AI_WORKER_IDLE_MS only under [env]', async () => {
    const off = TEMPLATE.replace("auto_stop_machines = 'stop'", 'auto_stop_machines = "off"');
    expect(() => renderFlyToml(`${off}\n[build]\n  AI_WORKER_IDLE_MS = '300000'\n`, { slug: 'acme' })).toThrow(/AI_WORKER_IDLE_MS/);
    expect(renderFlyToml(`${off}\n[env]\n  AI_WORKER_IDLE_MS = '300000'\n  AI_WORKER_MAX_AWAKE_MS = '7200000'\n`, { slug: 'acme' })).toContain('wd-acme-ai');
  });

  it('never uses a worker secret from the operator environment', async () => {
    const { ensureWorkerSecret } = await import('./lib/deploy.mjs');
    process.env.AI_WORKER_SECRET = 'shared-environment-secret';
    try {
      const result = await ensureWorkerSecret(COMPANY, {
        readSecrets: async () => ({}), writeSecrets: async () => {}, runCompanySql: async () => {},
      });
      expect(result.secret).not.toBe('shared-environment-secret');
    } finally { delete process.env.AI_WORKER_SECRET; }
  });
});

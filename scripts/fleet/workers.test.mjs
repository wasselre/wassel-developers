/**
 * Combined-worker planning tests with sleeping Fly templates, fake company refs, injected command
 * runners and spawned CLI dry-runs. No test contacts a provider or uses a real credential.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
    expect(SHARED_KEY_NAMES).toEqual(['APP_ANTHROPIC_API_KEY', 'ANTHROPIC_API_KEY', 'FAL_KEY', 'ELEVENLABS_API_KEY']);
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
    expect(steps.map((step) => step.kind)).toEqual(['create_app', 'set_secrets', 'deploy_image']);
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
    expect(output).toContain('DRY-RUN fly deploy -a wd-acme-ai --config /tmp/rendered-fly.toml --image registry.example.invalid/worker:fake1 --ha=false --strategy immediate');
    for (const secret of [WAKE, 'synthetic-anthropic-value', 'synthetic-fal-value', 'synthetic-service-key']) expect(output).not.toContain(secret);
  });

  it('apply uses injected exec and sends secret values only in stdin', async () => {
    const calls = [];
    const exec = vi.fn(async (...args) => { calls.push(args); });
    const steps = planDeploy({ company: COMPANY, lanesOn: ['fileAi'] });
    steps[1].detail.secrets = { AI_WORKER_SECRET: WAKE };
    await runPlan(steps, { exec, dryRun: false, log: () => {} });
    expect(calls).toHaveLength(3);
    expect(calls[1][1]).toEqual(['secrets', 'import', '-a', 'wd-acme-ai', '--stage']);
    expect(calls[1][1].join(' ')).not.toContain(WAKE);
    expect(calls[1][2].input).toBe(`AI_WORKER_SECRET=${WAKE}\n`);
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

  it('a dry run with --image shows no RELEASE_SHA, as the apply sets none', () => {
    const { dir, registry, template } = fixture();
    const run = spawnSync(process.execPath, [CLI, '--company', 'acme', '--deploy', '--lanes', 'fileAi', '--registry', registry,
      '--template', template, '--image', 'registry.example.invalid/worker:fake1'], { cwd: dir, env: providerEnv(), encoding: 'utf8' });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('--image registry.example.invalid/worker:fake1');
    expect(run.stdout).not.toContain('RELEASE_SHA');
  });

  it('--destroy --apply refuses without --confirm naming the app, before any provider call', () => {
    const { dir, registry } = fixture();
    const run = spawnSync(process.execPath, [CLI, '--company', 'acme', '--destroy', '--apply', '--registry', registry],
      { cwd: dir, env: providerEnv({ FLEET_ALLOW_PROVIDER_WRITES: '1', SUPABASE_ACCESS_TOKEN: '', FLY_API_TOKEN: '' }), encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('--destroy --apply needs --confirm wd-acme-ai.');
    expect(run.stdout).toBe('');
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

  it('looks for AI_WORKER_IDLE_MS only under [env]', async () => {
    const off = TEMPLATE.replace("auto_stop_machines = 'stop'", 'auto_stop_machines = "off"');
    expect(() => renderFlyToml(`${off}\n[build]\n  AI_WORKER_IDLE_MS = '300000'\n`, { slug: 'acme' })).toThrow(/AI_WORKER_IDLE_MS/);
    expect(renderFlyToml(`${off}\n[env]\n  AI_WORKER_IDLE_MS = '300000'\n  AI_WORKER_MAX_AWAKE_MS = '7200000'\n`, { slug: 'acme' })).toContain('wd-acme-ai');
  });

  it('never uses a worker secret from the operator environment', async () => {
    const { chooseWorkerSecret } = await import('./lib/deploy.mjs');
    process.env.AI_WORKER_SECRET = 'shared-environment-secret';
    try {
      const result = await chooseWorkerSecret(COMPANY, { readSecrets: async () => ({}), writeSecrets: async () => {} });
      expect(result.secret).not.toBe('shared-environment-secret');
    } finally { delete process.env.AI_WORKER_SECRET; }
  });

  it('moves a secret stored under the old name to AI_WORKER_SECRET and keeps its value', async () => {
    const { chooseWorkerSecret } = await import('./lib/deploy.mjs');
    const stored = { acme: { AI_WORKER_WAKE_SECRET: 'w'.repeat(43) } };
    const result = await chooseWorkerSecret(COMPANY, {
      readSecrets: async (slug) => stored[slug] ?? {},
      writeSecrets: async (slug, values) => { stored[slug] = { ...stored[slug], ...values }; },
    });
    expect(result).toEqual({ secret: 'w'.repeat(43), previous: 'w'.repeat(43), changed: false });
    expect(stored.acme.AI_WORKER_SECRET).toBe('w'.repeat(43));
  });
});

const SHA = 'a'.repeat(40);
const SELF_EXITING = `app = "wd-SLUG-ai"
primary_region = 'bom'

[env]
  AI_WORKER_IDLE_MS = '300000'

[http_service]
  auto_stop_machines = 'off'
  auto_start_machines = true
  min_machines_running = 0
`;

/** A fake company database, Fly and worker for deployWorker and destroyWorker; nothing leaves the test. */
function deployHarness({
  inPlan = { file_tagging: true }, configs = ['file-ai.json'], stored = {}, failSql = () => false, failFly = () => false,
  wakeStatus = 202, health, wakeConfigured = false, template = SELF_EXITING,
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'fleet-worker-root-'));
  dirs.push(root);
  mkdirSync(join(root, 'infra', 'ai-worker'), { recursive: true });
  const templatePath = join(root, 'infra', 'ai-worker', 'fly.toml');
  writeFileSync(templatePath, template);
  const record = { fly: [], sql: [], fetches: [], events: [], stored };
  const deps = {
    env: { FLEET_ALLOW_PROVIDER_WRITES: '1', APP_ANTHROPIC_API_KEY: 'synthetic-anthropic-value', FAL_KEY: 'synthetic-fal-value' },
    root,
    templatePath,
    templateExists: () => true,
    readConfig: (name) => ({ activation: { enabled: configs.includes(name) } }),
    readSecrets: async (slug) => record.stored[slug] ?? {},
    writeSecrets: async (slug, values) => { record.stored[slug] = { ...(record.stored[slug] ?? {}), ...values }; record.events.push('store'); },
    fetchServiceKey: async () => 'synthetic-service-key',
    runCompanySql: async (company, sql) => {
      record.sql.push({ ref: company.ref, sql });
      const label = [['ai_worker_features_in_plan', 'plan'], ['$fleet_worker$', 'vault'], ['file_enrichment_settings', 'tagging'],
        ['DELETE FROM vault.secrets', 'clear'], ['ai_worker_wake_status', 'status']].find(([needle]) => sql.includes(needle))?.[1] ?? 'other';
      record.events.push(`sql:${label}`);
      if (failSql(sql)) throw new Error(`database down near ${sql}`);
      if (sql.includes('ai_worker_features_in_plan')) return [{ features: inPlan }];
      if (sql.includes('ai_worker_wake_status')) return [{ status: { configured: wakeConfigured, due: false } }];
      return [];
    },
    exec: async (file, args, options = {}) => {
      record.fly.push({ file, args, input: options.input, cwd: options.cwd });
      record.events.push(`fly:${args.slice(0, 2).join(' ')}`);
      if (args[0] === 'deploy') record.configSeen = readFileSync(args[args.indexOf('--config') + 1], 'utf8');
      if (failFly(args)) throw new Error(typeof failFly(args) === 'string' ? failFly(args) : `fly ${args[0]} failed`);
    },
    fetchImpl: async (url, init = {}) => {
      record.fetches.push({ url, init });
      record.events.push(`fetch:${url.split('/').pop()}`);
      if (url.endsWith('/wake')) return { status: wakeStatus, ok: wakeStatus < 300 };
      return { ok: true, status: 200, json: async () => health ?? { lanes: ['fileAi'], refused: [], busy: false, sha: SHA } };
    },
    sha: SHA,
    checkout: () => ({ head: SHA, changes: [] }),
    readIgnore: () => '**\n!worker\n!worker/src/**\n',
  };
  return { deps, record, root };
}

describe('the infra/ai-worker deploy contract', () => {
  it('keeps the lane list equal to worker/src/aiWorker/lanes.ts', async () => {
    const { WORKER_LANES } = await import('./lib/workers.mjs');
    const source = readFileSync(fileURLToPath(new URL('../../worker/src/aiWorker/lanes.ts', import.meta.url)), 'utf8');
    const anthropic = JSON.parse(/const ANTHROPIC = (\[[^\]]*\])/.exec(source)[1].replaceAll("'", '"'));
    const declared = [...source.matchAll(/key: '(\w+)', feature: '(\w+)', config: '([\w.-]+)', providerKeys: (\[(?:[^[\]]|\[[^[\]]*\])*\])/g)]
      .map(([, key, feature, config, keys]) => ({
        key, feature, config, providerKeys: JSON.parse(keys.replaceAll('ANTHROPIC', JSON.stringify(anthropic)).replaceAll("'", '"')),
      }));
    expect(declared.length).toBe(source.match(/^\s+key: '/gm).length);
    expect(WORKER_LANES.map((lane) => ({ ...lane, providerKeys: lane.providerKeys.map((names) => [...names]) }))).toEqual(declared);
  });

  it('makes no app, secret or vault entry for a company whose plan has no switched-on lane', async () => {
    const { deployWorker } = await import('./lib/deploy.mjs');
    const { deps, record } = deployHarness({ inPlan: { file_tagging: false, image_design: true } });
    const result = await deployWorker(COMPANY, undefined, deps);
    expect(result.skipped).toMatch(/no switched-on AI lane/);
    expect(record.fly).toHaveLength(0);
    expect(record.events).toEqual(['sql:plan']);
    expect(record.stored).toEqual({});
  });

  it('deploys one machine from the Dockerfile, writes one secret to the app and the vault, and checks wake and health', async () => {
    const { deployWorker } = await import('./lib/deploy.mjs');
    const { deps, record, root } = deployHarness();
    const result = await deployWorker(COMPANY, undefined, deps);
    expect(result).toEqual({ image: null, sha: SHA, lanes: ['fileAi'], secret: 'created' });
    const secret = record.stored.acme.AI_WORKER_SECRET;
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Order: plan, store, app create, staged app secrets, vault pair, deploy, wake, health, then file tagging.
    expect(record.events).toEqual([
      'sql:plan', 'store', 'fly:apps create', 'fly:secrets import', 'sql:vault', 'fly:deploy -a', 'fetch:wake', 'fetch:health', 'sql:tagging',
    ]);
    expect(record.sql.every((entry) => entry.ref === REF)).toBe(true);
    const imported = record.fly.find((call) => call.args[0] === 'secrets');
    expect(imported.args).toEqual(['secrets', 'import', '-a', 'wd-acme-ai', '--stage']);
    expect(imported.input).toContain(`AI_WORKER_SECRET=${secret}\n`);
    const vault = record.sql.find((entry) => entry.sql.includes('ai_worker_url')).sql;
    expect(vault).toContain(secret);
    expect(vault).toContain('https://wd-acme-ai.fly.dev');
    const deploy = record.fly.find((call) => call.args[0] === 'deploy');
    expect(deploy.cwd).toBe(root);
    expect(deploy.args).toContain('--ha=false');
    expect(deploy.args.slice(deploy.args.indexOf('--dockerfile'), deploy.args.indexOf('--dockerfile') + 2))
      .toEqual(['--dockerfile', join(root, 'infra', 'ai-worker', 'Dockerfile')]);
    expect(deploy.args.slice(-2)).toEqual(['--env', `RELEASE_SHA=${SHA}`]);
    expect(deploy.args).not.toContain('--image');
    const config = deploy.args[deploy.args.indexOf('--config') + 1];
    expect(config.startsWith(join(root, 'infra', 'ai-worker', '.fleet-acme-'))).toBe(true);
    expect(record.configSeen).toContain('app = "wd-acme-ai"');
    expect(readdirSync(join(root, 'infra', 'ai-worker'))).toEqual(['fly.toml']);
    for (const call of record.fly) expect(call.args.join(' ')).not.toContain(secret);
    expect(record.fetches.map((entry) => [entry.url, entry.init.method])).toEqual([
      ['https://wd-acme-ai.fly.dev/wake', 'POST'], ['https://wd-acme-ai.fly.dev/health', 'GET'],
    ]);
    expect(record.fetches[0].init.headers.authorization).toBe(`Bearer ${secret}`);
  });

  it('sends the company\'s own binding and the shared keys, and goes on when the app already exists', async () => {
    const { deployWorker } = await import('./lib/deploy.mjs');
    const { deps, record } = deployHarness({
      failFly: (args) => (args[0] === 'apps' ? 'Error: app name wd-acme-ai is already taken' : false),
      template: SELF_EXITING.replace("primary_region = 'bom'", "primary_region = 'iad'"),
    });
    await expect(deployWorker(COMPANY, undefined, deps)).resolves.toMatchObject({ lanes: ['fileAi'] });
    const input = record.fly.find((call) => call.args[0] === 'secrets').input;
    for (const pair of [`APP_PROJECT_REF=${REF}`, 'APP_ORIGIN=https://acme.example.invalid', `SUPABASE_URL=https://${REF}.supabase.co`,
      'SUPABASE_SERVICE_ROLE_KEY=synthetic-service-key', 'APP_ANTHROPIC_API_KEY=synthetic-anthropic-value', 'FAL_KEY=synthetic-fal-value']) {
      expect(input).toContain(`${pair}\n`);
    }
    expect(input).not.toContain(OTHER_REF);
    expect(record.configSeen).toContain("primary_region = 'bom'");
    expect(record.fly.map((call) => call.args[0])).toEqual(['apps', 'secrets', 'deploy']);
  });

  it('builds from source only with an allowlist ignore file, named by absolute path in the rendered config', async () => {
    const { deployWorker } = await import('./lib/deploy.mjs');
    const missing = deployHarness();
    missing.deps.readIgnore = () => { throw new Error('ENOENT'); };
    await expect(deployWorker(COMPANY, undefined, missing.deps)).rejects.toThrow(/infra\/ai-worker\/\.dockerignore is missing: building from source would send the whole checkout/);
    expect(missing.record.events).toEqual([]);
    const open = deployHarness();
    open.deps.readIgnore = () => '# worker\nnode_modules\n';
    await expect(deployWorker(COMPANY, undefined, open.deps)).rejects.toThrow(/must start with `\*\*`/);
    expect(open.record.events).toEqual([]);
    const { deps, record, root } = deployHarness({ template: `${SELF_EXITING}\n[build]\n  dockerfile = 'Dockerfile'\n  ignorefile = '.dockerignore'\n` });
    await deployWorker(COMPANY, undefined, deps);
    expect(record.configSeen).toContain(`dockerfile = ${JSON.stringify(join(root, 'infra', 'ai-worker', 'Dockerfile'))}`);
    expect(record.configSeen).toContain(`ignorefile = ${JSON.stringify(join(root, 'infra', 'ai-worker', '.dockerignore'))}`);
    expect(record.configSeen).not.toContain("'.dockerignore'");
    // An image deploy builds nothing, so it needs no ignore file.
    const image = deployHarness({ health: { lanes: ['fileAi'], refused: [], sha: 'local' } });
    image.deps.readIgnore = () => { throw new Error('ENOENT'); };
    await expect(deployWorker(COMPANY, 'registry.example.invalid/worker:fake1', image.deps)).resolves.toMatchObject({ sha: null });
  });

  it('pins the build paths whether or not the template has a [build] section', async () => {
    const { pinBuildPaths } = await import('./lib/workers.mjs');
    const paths = { dockerfile: '/r/infra/ai-worker/Dockerfile', ignorefile: '/r/infra/ai-worker/.dockerignore' };
    const added = pinBuildPaths(SELF_EXITING, paths);
    expect(added).toMatch(/\[build\]\n {2}dockerfile = "\/r\/infra\/ai-worker\/Dockerfile"\n {2}ignorefile = "\/r\/infra\/ai-worker\/\.dockerignore"\n$/);
    const replaced = pinBuildPaths(`app = "x"\n[build]\n  dockerfile = 'Dockerfile'\n[env]\n  A = '1'\n`, paths);
    expect(replaced).toContain('dockerfile = "/r/infra/ai-worker/Dockerfile"');
    expect(replaced).toContain('ignorefile = "/r/infra/ai-worker/.dockerignore"');
    expect(replaced.indexOf('ignorefile')).toBeLessThan(replaced.indexOf('[env]'));
    expect(replaced).toContain("[env]\n  A = '1'");
  });

  it('pins the build paths in the real infra/ai-worker template as its own lines, and refuses a malformed render', async () => {
    const { assertFlyTomlShape, pinBuildPaths } = await import('./lib/workers.mjs');
    const real = readFileSync(fileURLToPath(new URL('../../infra/ai-worker/fly.toml', import.meta.url)), 'utf8');
    const pinned = pinBuildPaths(renderFlyToml(real, { slug: 'acme' }), { dockerfile: '/r/D', ignorefile: '/r/I' });
    expect(pinned).toMatch(/\n\[build\]\n {2}dockerfile = "\/r\/D"\n {2}ignorefile = "\/r\/I"\n\n\[env\]\n/);
    expect(pinned.match(/^\s*(dockerfile|ignorefile)\s*=/gm)).toHaveLength(2);
    expect(assertFlyTomlShape(pinned)).toBe(pinned);
    expect(() => assertFlyTomlShape('[build]  dockerfile = "/r/D"\n')).toThrow(/malformed at line 1/);
    expect(() => assertFlyTomlShape("[env]\n  A = ['x',\n")).toThrow(/unclosed array/);
    expect(assertFlyTomlShape("[env]\n  A = [\n    'x',\n  ]\n")).toContain('[env]');
  });

  it('stops before any write when the rendered config is malformed', async () => {
    const { deployWorker } = await import('./lib/deploy.mjs');
    const { deps, record } = deployHarness({ template: `${SELF_EXITING}\n[build]  dockerfile = 'Dockerfile'\n` });
    await expect(deployWorker(COMPANY, undefined, deps)).rejects.toThrow(/rendered worker config is malformed/);
    expect(record.events).toEqual(['sql:plan']);
    expect(record.stored).toEqual({});
  });

  it('keeps the stored secret on a redeploy and replaces it on both sides with --rotate-secret', async () => {
    const { deployWorker } = await import('./lib/deploy.mjs');
    const old = 'k'.repeat(43);
    const { deps, record } = deployHarness({ stored: { acme: { AI_WORKER_SECRET: old } } });
    expect((await deployWorker(COMPANY, undefined, deps)).secret).toBe('kept');
    expect(record.fly.find((call) => call.args[0] === 'secrets').input).toContain(`AI_WORKER_SECRET=${old}\n`);
    record.fly.length = 0;
    record.sql.length = 0;
    expect((await deployWorker(COMPANY, undefined, { ...deps, rotateSecret: true })).secret).toBe('rotated');
    const rotated = record.stored.acme.AI_WORKER_SECRET;
    expect(rotated).not.toBe(old);
    expect(record.fly.find((call) => call.args[0] === 'secrets').input).toContain(`AI_WORKER_SECRET=${rotated}\n`);
    expect(record.sql.find((entry) => entry.sql.includes('ai_worker_url')).sql).toContain(rotated);
  });

  it('switches file tagging on only when the plan offers it, and never for another lane', async () => {
    const { deployWorker } = await import('./lib/deploy.mjs');
    const { deps, record } = deployHarness({
      inPlan: { file_tagging: false, image_design: true }, configs: ['file-ai.json', 'studio-designer.json'],
      health: { lanes: ['studioDesigner'], refused: [{ lane: 'fileAi', reason: 'not in the plan (file_tagging)' }], sha: SHA },
    });
    expect((await deployWorker(COMPANY, undefined, deps)).lanes).toEqual(['studioDesigner']);
    expect(record.sql.some((entry) => entry.sql.includes('file_enrichment_settings'))).toBe(false);
  });

  it('takes the staged secret and the vault pair back when the vault write fails on a first deploy', async () => {
    const { deployWorker } = await import('./lib/deploy.mjs');
    const { deps, record } = deployHarness({ failSql: (sql) => sql.startsWith('DO $fleet_worker$') });
    const error = await deployWorker(COMPANY, undefined, deps).catch((caught) => caught);
    const secret = record.stored.acme.AI_WORKER_SECRET;
    expect(error.message).toMatch(/Could not store the worker secret in acme's vault\. The staged app secret and the vault pair were removed; the new secret stays in the fleet store/);
    expect(error.message).not.toContain(secret);
    expect(record.fly.map((call) => call.args.slice(0, 2).join(' '))).toEqual(['apps create', 'secrets import', 'secrets unset']);
    expect(record.fly[2].args).toEqual(['secrets', 'unset', '-a', 'wd-acme-ai', '--stage', 'AI_WORKER_SECRET']);
    expect(record.sql.at(-1).sql).toBe("DELETE FROM vault.secrets WHERE name IN ('ai_worker_secret', 'ai_worker_url');");
  });

  it('keeps the new secret on every side when a rotated deploy fails, since the release may be live', async () => {
    const { deployWorker } = await import('./lib/deploy.mjs');
    const old = 'k'.repeat(43);
    const { deps, record } = deployHarness({ stored: { acme: { AI_WORKER_SECRET: old } }, failFly: (args) => args[0] === 'deploy' });
    const error = await deployWorker(COMPANY, undefined, { ...deps, rotateSecret: true }).catch((caught) => caught);
    const rotated = record.stored.acme.AI_WORKER_SECRET;
    expect(rotated).not.toBe(old);
    expect(error.message).toMatch(/acme's AI worker deploy failed: fly deploy failed\. The app, its vault and the fleet store keep the same worker secret; run --deploy again/);
    expect(error.message).not.toContain(rotated);
    expect(record.fly.map((call) => call.args[0])).toEqual(['apps', 'secrets', 'deploy']);
    expect(record.sql.at(-1).sql).toContain(rotated);
    expect(record.fetches).toHaveLength(0);
    // The next deploy reuses the stored secret and writes it to both sides again.
    const retry = deployHarness({ stored: record.stored });
    expect((await deployWorker(COMPANY, undefined, retry.deps)).secret).toBe('kept');
    expect(retry.record.fly.find((call) => call.args[0] === 'secrets').input).toContain(`AI_WORKER_SECRET=${rotated}\n`);
  });

  it('stops before any change when a lane\'s provider key is missing, or the checkout is not the release', async () => {
    const { deployWorker } = await import('./lib/deploy.mjs');
    const noFal = deployHarness();
    delete noFal.deps.env.FAL_KEY;
    await expect(deployWorker(COMPANY, undefined, noFal.deps)).rejects.toThrow(/Provider keys missing for the lanes fileAi: FAL_KEY\. Nothing was changed/);
    expect(noFal.record.events).toEqual(['sql:plan']);
    const dirty = deployHarness();
    dirty.deps.checkout = () => ({ head: SHA, changes: ['infra/ai-worker/.fleet-acme-1a2b.toml'] });
    await expect(deployWorker(COMPANY, undefined, dirty.deps)).rejects.toThrow(/local changes first.*infra\/ai-worker\/\.fleet-acme-1a2b\.toml/);
    const behind = deployHarness();
    behind.deps.checkout = () => ({ head: 'c'.repeat(40), changes: [] });
    await expect(deployWorker(COMPANY, undefined, behind.deps)).rejects.toThrow(/checkout is at c+, not a+/);
    expect(dirty.record.events).toEqual([]);
    expect(behind.record.events).toEqual([]);
  });

  it('deploys a built image without RELEASE_SHA and without the release comparison', async () => {
    const { deployWorker } = await import('./lib/deploy.mjs');
    const { deps, record } = deployHarness({ health: { lanes: ['fileAi'], refused: [], sha: 'local' } });
    deps.checkout = () => { throw new Error('an image deploy must not read the checkout'); };
    const result = await deployWorker(COMPANY, 'registry.example.invalid/worker:fake1', deps);
    expect(result).toMatchObject({ image: 'registry.example.invalid/worker:fake1', sha: null, lanes: ['fileAi'] });
    const deploy = record.fly.find((call) => call.args[0] === 'deploy').args;
    expect(deploy).toContain('--image');
    expect(deploy).not.toContain('--dockerfile');
    expect(deploy.join(' ')).not.toContain('RELEASE_SHA');
  });

  it('finds an existing worker app by name only', async () => {
    const { workerExists } = await import('./lib/deploy.mjs');
    const exec = vi.fn(async () => ({ stdout: 'wd-other-ai\nwd-acme-ai\n' }));
    await expect(workerExists(COMPANY, { exec })).resolves.toBe(true);
    expect(exec.mock.calls[0].slice(0, 2)).toEqual(['fly', ['apps', 'list', '-q']]);
    await expect(workerExists({ ...COMPANY, slug: 'acm' }, { exec })).resolves.toBe(false);
  });

  it('fails loudly when the wake is not 202 or /health does not match the plan, without the secret', async () => {
    const { deployWorker } = await import('./lib/deploy.mjs');
    const wake = deployHarness({ wakeStatus: 401 });
    await expect(deployWorker(COMPANY, undefined, wake.deps)).rejects.toThrow(/answered the wake with 401, not 202/);
    expect(wake.record.events).not.toContain('sql:tagging');
    const refused = deployHarness({ health: { lanes: [], refused: [{ lane: 'fileAi', reason: 'missing provider key: FAL_KEY' }], sha: SHA } });
    const error = await deployWorker(COMPANY, undefined, refused.deps).catch((caught) => caught);
    expect(error.message).toMatch(/lanes not started: fileAi; lane fileAi refused: missing provider key: FAL_KEY/);
    expect(error.message).not.toContain(refused.record.stored.acme.AI_WORKER_SECRET);
    expect(refused.record.events).not.toContain('sql:tagging');
    const stale = deployHarness({ health: { lanes: ['fileAi'], refused: [], sha: 'b'.repeat(40) } });
    await expect(deployWorker(COMPANY, undefined, stale.deps)).rejects.toThrow(/reports release b+, not a+/);
  });

  it('destroys by clearing the vault pair first, then the app, then confirming the wake is off', async () => {
    const { destroyWorker } = await import('./lib/deploy.mjs');
    const { deps, record } = deployHarness();
    await expect(destroyWorker(COMPANY, deps)).resolves.toEqual({ destroyed: 'wd-acme-ai', configured: false });
    expect(record.events).toEqual([
      'sql:clear', 'fly:apps destroy', 'sql:status',
    ]);
    const still = deployHarness({ wakeConfigured: true });
    await expect(destroyWorker(COMPANY, still.deps)).rejects.toThrow(/still reports configured/);
    const down = deployHarness({ failSql: (sql) => sql.startsWith('DELETE') });
    await expect(destroyWorker(COMPANY, down.deps)).rejects.toThrow(/the Fly app was not touched/);
    expect(down.record.fly).toHaveLength(0);
  });
});

import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyProviderKeys,
  checkFleetProviderKey,
  linkSharedVariables,
  rotateProviderKeys,
  runProviderKeysCli,
  setupFleetWorkspace,
  SHARED_VARIABLES,
} from './provider-keys.mjs';
import { deactivateWorkspaceKey, workspaceKeys } from './lib/aiBilling.mjs';
import { providerHolders, waitForVercelHolder } from './lib/providerRotation.mjs';
import { writeRotationState } from './lib/rotationState.mjs';

const secrets = {
  anthropic: 'sk-ant-api03-R2D2xxxxxxxxxxxxigAA',
  fal: 'fal-secret-never-print',
  kimi: 'kimi-secret-never-print',
};
const company = { slug: 'synthetic', ref: 'fake-project-1', hosting: 'wd-synthetic' };
const documentedKey = {
  id: 'apikey_01Rj2N8SVvo6BePZj99NhmiT',
  created_at: '2024-10-30T23:58:27.427722Z',
  created_by: { id: 'user_01WxYzAbCdEfGhJkMnPqRsTu', type: 'user' },
  expires_at: '2024-10-30T23:58:27.427722Z',
  name: 'Developer Key',
  partial_key_hint: 'sk-ant-api03-R2D...igAA',
  principal: { type: 'user', user_id: 'user_01WxYzAbCdEfGhJkMnPqRsTu' },
  scope: { type: 'workspace', workspace_id: 'wrkspc_01JwQvzr7rXLA5AGx3HKfFUJ' },
  status: 'active',
  type: 'api_key',
};
const oldKey = {
  ...documentedKey, id: 'apikey_old', name: 'Previous fleet key', partial_key_hint: 'sk-ant-api03-OLD...zzzz',
};
const fleetWorkspace = { id: 'wrkspc_01JwQvzr7rXLA5AGx3HKfFUJ', name: 'wassel-fleet' };
const json = (body, status = 200) => Response.json(body, { status });
const WRITE_AT = '2024-10-31T01:00:00.000Z';
const DEPLOY_AT = '2024-10-31T01:01:00.000Z';
const READY_AT = '2024-10-31T01:02:00.000Z';
const rotationNow = () => new Date(READY_AT);
const temporaryDirectories = [];
afterEach(() => {
  for (const path of temporaryDirectories.splice(0)) rmSync(path, { recursive: true, force: true });
});

function rotationEnv() {
  const directory = mkdtempSync(join(tmpdir(), 'wassel-rotation-test-'));
  temporaryDirectories.push(directory);
  return {
    ANTHROPIC_ADMIN_KEY: 'admin-secret',
    FLEET_VERCEL_TOKEN: 'vercel-secret',
    FLEET_ROTATION_STATE_FILE: join(directory, 'rotation-state.json'),
  };
}

function anthropicFetch(events = [], keys = [documentedKey, oldKey]) {
  return vi.fn(async (url, init = {}) => {
    const parsed = new URL(url);
    if (parsed.origin !== 'https://api.anthropic.com') throw new Error(`Unexpected non-Anthropic fetch: ${url}`);
    const path = parsed.pathname;
    if (path === '/v1/organizations/workspaces') return json({ data: [fleetWorkspace], has_more: false });
    if (path === '/v1/organizations/api_keys' && (init.method ?? 'GET') === 'GET') return json({ data: keys, has_more: false });
    if (path === `/v1/organizations/api_keys/${oldKey.id}` && init.method === 'POST') {
      events.push('deactivate:apikey_old');
      return json({ ...oldKey, status: 'inactive' });
    }
    throw new Error(`Unexpected fake fetch: ${init.method ?? 'GET'} ${path}`);
  });
}

function rotationAdapters({ flyApps = [], events = [], deploymentAfterWrite = true } = {}) {
  const deployments = new Map();
  const vercel = {
    getProject: vi.fn(async (name) => ({ id: `prj_${name}` })),
    updateSharedVariable: vi.fn(async ({ key, value }) => {
      expect(value).toBe(secrets.anthropic);
      events.push(`shared:${key}`);
      return { id: `env_shared_${key}`, key, updatedAt: WRITE_AT };
    }),
    setProjectVariable: vi.fn(async ({ key, value, projectId }) => {
      expect(value).toBe(secrets.anthropic);
      events.push(`project:${projectId}:${key}`);
      return { id: `env_${projectId}_${key}`, key, updatedAt: WRITE_AT };
    }),
    redeploy: vi.fn(async ({ projectName }) => {
      const id = `dpl_${projectName}`;
      deployments.set(projectName, id);
      events.push(`redeploy:${projectName}`);
      return { id };
    }),
    getDeployment: vi.fn(async (id) => {
      const projectName = id.replace('dpl_', '');
      return { id, projectId: `prj_${projectName}`, readyState: 'READY', target: 'production', createdAt: DEPLOY_AT };
    }),
    latestProductionDeployment: vi.fn(async (projectId) => ({
      id: deployments.get(projectId.replace('prj_', '')) ?? `dpl_${projectId.replace('prj_', '')}`,
      projectId, readyState: 'READY', target: 'production', createdAt: deploymentAfterWrite ? DEPLOY_AT : '2024-10-30T00:00:00.000Z',
    })),
    listProjectVariables: vi.fn(async (projectId) => ['APP_ANTHROPIC_API_KEY', 'APP_WHATSAPP_ANTHROPIC_KEY'].map((key) => ({
      id: `env_${projectId}_${key}`, key, updatedAt: WRITE_AT, type: 'sensitive', decrypted: false, value: 'encrypted-value-not-a-provider-key',
    }))),
    readVersion: vi.fn(async () => ({})),
  };
  const fly = {
    isAvailable: vi.fn(async () => true),
    appExists: vi.fn(async (app) => flyApps.includes(app)),
    setSecrets: vi.fn(async (app, values, options) => {
      expect(values).toEqual({ ANTHROPIC_API_KEY: secrets.anthropic });
      expect(options).toEqual({ stage: true });
      events.push(`fly-write:${app}`);
      return { updatedAt: WRITE_AT };
    }),
    restart: vi.fn(async (app) => events.push(`fly-restart:${app}`)),
    getRelease: vi.fn(async (app) => [{ id: `release_${app}`, status: 'current', createdAt: DEPLOY_AT }]),
    listMachines: vi.fn(async () => [{ id: 'machine_synthetic', state: 'started', updated_at: READY_AT, checks: [{ status: 'passing' }] }]),
    listSecrets: vi.fn(async () => [{ name: 'ANTHROPIC_API_KEY', updated_at: WRITE_AT }]),
  };
  return { vercel, fly };
}

describe('shared provider keys', () => {
  it('dry-runs --apply against a fake project ref without fetch or exposing any key value', async () => {
    const fetchImpl = vi.fn();
    const vercel = { getProject: vi.fn(), setProjectVariable: vi.fn() };
    const fly = { appExists: vi.fn() };
    const logs = [];
    const errors = [];
    const exitCode = await runProviderKeysCli(['--apply', '--slug', 'synthetic'], {
      companies: [company],
      env: {
        FLEET_ANTHROPIC_API_KEY: secrets.anthropic,
        FLEET_FAL_KEY: secrets.fal,
        FLEET_KIMI_API_KEY: secrets.kimi,
      },
      fetchImpl, vercel, fly,
      log: (line) => logs.push(String(line)), error: (line) => errors.push(String(line)),
    });
    expect(exitCode).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(vercel.getProject).not.toHaveBeenCalled();
    expect(fly.appExists).not.toHaveBeenCalled();
    const output = [...logs, ...errors].join('\n');
    expect(output).toContain('fake-project-1');
    expect(output).toContain('DRY RUN');
    expect(output).toContain('`supabase secrets set` by hand if an Edge Function is enabled; none is today');
    for (const name of SHARED_VARIABLES) expect(output).toContain(name);
    for (const value of Object.values(secrets)) expect(output).not.toContain(value);
  });

  it('links existing team variables first and falls back to project variables by name', async () => {
    const fetchImpl = vi.fn(async (url, init = {}) => {
      const path = new URL(url).pathname;
      if (path === '/v1/env' && (init.method ?? 'GET') === 'GET') {
        return json({ data: [{ id: 'env_anthropic', key: 'APP_ANTHROPIC_API_KEY' }, { id: 'env_fal', key: 'FAL_KEY' }] });
      }
      if (path === '/v1/env' && init.method === 'PATCH') {
        const id = Object.keys(JSON.parse(init.body).updates)[0];
        return json({ updated: [{ id }], failed: [] });
      }
      throw new Error(`Unexpected fake fetch: ${path}`);
    });
    const vercel = { getProject: vi.fn(), setProjectVariable: vi.fn(async () => ({})) };
    const fly = { appExists: vi.fn(async () => false), setSecrets: vi.fn() };
    const logs = [];
    const result = await applyProviderKeys({
      slug: 'synthetic', company, projectId: 'prj_synthetic', teamId: 'team_synthetic', token: 'fake-token',
      dryRun: false, keys: secrets, fetchImpl, vercel, fly, log: (line) => logs.push(String(line)),
    });
    expect([...result.applied].sort()).toEqual([...SHARED_VARIABLES].sort());
    expect(result.skipped).toEqual([{ name: 'wd-synthetic-ai', reason: 'Fly app does not exist' }]);
    expect(vercel.setProjectVariable.mock.calls.map(([call]) => call.key)).toEqual(['APP_WHATSAPP_ANTHROPIC_KEY', 'KIMI_API_KEY']);
    expect(fly.setSecrets).not.toHaveBeenCalled();
    for (const [, init] of fetchImpl.mock.calls) expect(String(init?.body ?? '')).not.toContain(secrets.anthropic);
    for (const value of Object.values(secrets)) expect(logs.join('\n')).not.toContain(value);
  });

  it('treats a 409 link as unverified unless its target and readable value match', async () => {
    const fetchImpl = vi.fn(async (url, init = {}) => {
      const path = new URL(url).pathname;
      if (path === '/v1/env' && (init.method ?? 'GET') === 'GET') {
        return json({ data: SHARED_VARIABLES.map((key) => ({ id: `env_${key}`, key })) });
      }
      if (path === '/v1/env' && init.method === 'PATCH') return json({}, { status: 409 });
      if (path.startsWith('/v1/env/env_')) return json({ projectId: ['prj_synthetic'], target: ['production', 'preview'] });
      throw new Error(`Unexpected fake fetch: ${path}`);
    });
    const vercel = { getProject: vi.fn(), setProjectVariable: vi.fn(async () => ({})) };
    const fly = { appExists: vi.fn(async () => false) };
    const result = await applyProviderKeys({
      slug: 'synthetic', company, projectId: 'prj_synthetic', teamId: 'team_synthetic', token: 'fake-token',
      dryRun: false, keys: secrets, fetchImpl, vercel, fly, log: () => {},
    });
    expect(vercel.setProjectVariable).toHaveBeenCalledTimes(4);
    expect(result.applied).toHaveLength(4);
  });

  it('does not fetch or require a token for the shared-link dry run', async () => {
    const fetchImpl = vi.fn();
    await expect(linkSharedVariables({ projectId: 'prj_fake', teamId: 'team_fake', fetchImpl })).resolves.toEqual({
      applied: SHARED_VARIABLES, skipped: [],
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports an unavailable Fly CLI during apply without failing the Vercel work', async () => {
    const fetchImpl = vi.fn(async (url, init = {}) => {
      if (new URL(url).pathname !== '/v1/env') throw new Error('Unexpected fetch');
      if ((init.method ?? 'GET') === 'GET') return json({ data: [] });
      return json({ updated: [], failed: [] });
    });
    const vercel = { getProject: vi.fn(), setProjectVariable: vi.fn(async () => ({})) };
    const fly = { isAvailable: vi.fn(async () => false), appExists: vi.fn() };
    const logs = [];
    const result = await applyProviderKeys({
      slug: 'synthetic', company, projectId: 'prj_synthetic', teamId: 'team_synthetic', token: 'fake-token',
      dryRun: false, keys: secrets, fetchImpl, vercel, fly, log: (line) => logs.push(String(line)),
    });
    expect(result.skipped).toContainEqual({ name: 'wd-synthetic-ai', reason: 'Fly not checked (CLI unavailable)' });
    expect(logs.join('\n')).toContain('Fly not checked (CLI unavailable)');
    expect(fly.appExists).not.toHaveBeenCalled();
  });

  it('finds the fleet workspace without creating it unless creation is explicit', async () => {
    const findFetch = vi.fn(async () => json({ data: [], has_more: false }));
    const missing = await setupFleetWorkspace({ env: { ANTHROPIC_ADMIN_KEY: 'admin' }, fetchImpl: findFetch, log: () => {} });
    expect(missing.workspace).toBeNull();
    expect(findFetch).toHaveBeenCalledTimes(1);

    const createFetch = vi.fn(async (_url, init = {}) => (init.method === 'POST'
      ? json(fleetWorkspace)
      : json({ data: [], has_more: false })));
    const created = await setupFleetWorkspace({ env: { ANTHROPIC_ADMIN_KEY: 'admin' }, create: true, fetchImpl: createFetch, log: () => {} });
    expect(created).toMatchObject({ created: true, workspace: fleetWorkspace });
    expect(createFetch).toHaveBeenCalledTimes(2);
  });

  it('prints would create and stops for --setup --create without --yes', async () => {
    const fetchImpl = vi.fn(async () => json({ data: [], has_more: false }));
    const logs = [];
    const exitCode = await runProviderKeysCli(['--setup', '--create'], {
      env: { ANTHROPIC_ADMIN_KEY: 'admin' }, fetchImpl, log: (line) => logs.push(String(line)), error: () => {},
    });
    expect(exitCode).toBe(0);
    expect(logs.join('\n')).toContain('would create wassel-fleet');
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[0][1].method).toBe('GET');
  });

  it('checks the stored key with the documented scoped-key fixture and current API version', async () => {
    const fetchImpl = vi.fn(async (url) => {
      const path = new URL(url).pathname;
      if (path === '/v1/organizations/workspaces') return json({ data: [fleetWorkspace], has_more: false });
      if (path === '/v1/organizations/api_keys') return json({ data: [documentedKey], has_more: false });
      throw new Error(`Unexpected fake fetch: ${path}`);
    });
    const logs = [];
    await expect(checkFleetProviderKey({
      env: { ANTHROPIC_ADMIN_KEY: 'admin' }, keys: secrets, fetchImpl, log: (line) => logs.push(String(line)),
    })).resolves.toBe(true);
    expect(fetchImpl.mock.calls[1][1].headers['anthropic-version']).toBe('2026-10-21');
    expect(logs.join('\n')).toContain('Developer Key');
    expect(logs.join('\n')).not.toContain(secrets.anthropic);
  });

  it('also accepts the legacy workspace_id key shape and updates status with POST only', async () => {
    const legacyKey = { ...documentedKey, scope: undefined, workspace_id: fleetWorkspace.id };
    const listFetch = vi.fn(async () => json({ data: [legacyKey] }));
    await expect(workspaceKeys('admin', fleetWorkspace.id, listFetch)).resolves.toEqual([legacyKey]);

    const updateFetch = vi.fn(async () => json({ ...documentedKey, status: 'inactive' }));
    await deactivateWorkspaceKey('admin', documentedKey.id, updateFetch);
    const [url, init] = updateFetch.mock.calls[0];
    expect(String(url)).toContain(`/v1/organizations/api_keys/${documentedKey.id}`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ status: 'inactive' });
  });

  it('names every current and future holder in the rotation dry run without changing fal or Kimi', async () => {
    const logs = [];
    const result = await rotateProviderKeys({ companies: [company], keys: secrets, log: (line) => logs.push(String(line)) });
    const output = logs.join('\n');
    expect(result.dryRun).toBe(true);
    expect(providerHolders([company]).filter((holder) => holder.kind === 'fly').map((holder) => holder.app)).toEqual([
      'wd-synthetic-ai', 'app-file-ai', 'app-studio-writer', 'app-studio-designer',
    ]);
    for (const name of ['wd-synthetic', 'wd-synthetic-ai', 'app-file-ai', 'app-studio-writer', 'app-studio-designer']) expect(output).toContain(name);
    expect(output).toContain('.env.file-ai.local must be updated by hand');
    expect(output).toContain('only Anthropic values change, never FAL_KEY or KIMI_API_KEY');
    expect(output).toContain('old key stays active');
  });

  it('writes every new value before redeploying and records only private id/timestamp evidence', async () => {
    const events = [];
    const env = rotationEnv();
    const { vercel, fly } = rotationAdapters({ events, flyApps: ['app-file-ai'] });
    const fetchImpl = anthropicFetch(events);
    const logs = [];
    const result = await rotateProviderKeys({
      companies: [company], dryRun: false, keys: secrets, env, now: rotationNow,
      fetchImpl, vercel, fly, sleep: async () => {}, pollAttempts: 1, log: (line) => logs.push(String(line)),
    });
    expect(result).toMatchObject({ moved: 2, total: 2, retired: null, stateFile: env.FLEET_ROTATION_STATE_FILE });
    expect(vercel.setProjectVariable).toHaveBeenCalledTimes(2);
    expect(vercel.updateSharedVariable).toHaveBeenCalledTimes(2);
    expect(fly.setSecrets).toHaveBeenCalledOnce();
    expect(fly.restart).toHaveBeenCalledOnce();
    expect(events.indexOf('project:prj_wd-synthetic:APP_ANTHROPIC_API_KEY')).toBeLessThan(events.indexOf('redeploy:wd-synthetic'));
    expect(events.indexOf('fly-write:app-file-ai')).toBeLessThan(events.indexOf('fly-restart:app-file-ai'));
    expect(events.some((event) => event.startsWith('deactivate:'))).toBe(false);
    expect(logs.join('\n')).toContain('old key still active');
    expect(logs.join('\n')).toContain('node scripts/file-ai/provision-local.mjs');

    const stateText = readFileSync(env.FLEET_ROTATION_STATE_FILE, 'utf8');
    const state = JSON.parse(stateText);
    // Windows keeps no Unix permission bits (a file reads as 0666); the 0600 promise is checked where it exists.
    if (process.platform !== 'win32') expect(statSync(env.FLEET_ROTATION_STATE_FILE).mode & 0o777).toBe(0o600);
    expect(state.newKey).toEqual({ id: documentedKey.id, createdAt: '2024-10-30T23:58:27.427Z' });
    expect(state.holders['vercel:synthetic']).toMatchObject({ deploymentId: 'dpl_wd-synthetic', readyAt: READY_AT });
    expect(state.holders['vercel:synthetic'].writes.map((row) => row.variableId)).toEqual([
      'env_prj_wd-synthetic_APP_ANTHROPIC_API_KEY', 'env_prj_wd-synthetic_APP_WHATSAPP_ANTHROPIC_KEY',
    ]);
    expect(state.holders['fly:app-file-ai']).toMatchObject({ releaseId: 'release_app-file-ai', readyAt: READY_AT });
    for (const secret of [...Object.values(secrets), documentedKey.partial_key_hint, oldKey.partial_key_hint]) {
      expect(stateText).not.toContain(secret);
      expect(logs.join('\n')).not.toContain(secret);
    }
  });

  it('retires only after every holder has recorded post-creation evidence and current releases', async () => {
    const events = [];
    const env = rotationEnv();
    const { vercel, fly } = rotationAdapters({ events, flyApps: ['app-file-ai'] });
    const fetchImpl = anthropicFetch(events);
    const logs = [];
    await rotateProviderKeys({
      companies: [company], dryRun: false, keys: secrets, env, now: rotationNow,
      fetchImpl, vercel, fly, sleep: async () => {}, pollAttempts: 1, log: () => {},
    });
    const result = await rotateProviderKeys({
      companies: [company], dryRun: false, retireOld: true, keys: secrets, env,
      fetchImpl, vercel, fly, log: (line) => logs.push(String(line)),
    });
    expect(result.retired).toBe('apikey_old');
    const firstValueWrite = events.findIndex((event) => event.startsWith('project:') || event.startsWith('fly-write:'));
    const deactivation = events.indexOf('deactivate:apikey_old');
    expect(firstValueWrite).toBeGreaterThanOrEqual(0);
    expect(deactivation).toBeGreaterThan(firstValueWrite);
    expect(deactivation).toBeGreaterThan(events.lastIndexOf('fly-restart:app-file-ai'));
    expect(fly.getRelease).toHaveBeenCalledWith('app-file-ai');
    expect(logs.join('\n')).toContain('node scripts/file-ai/provision-local.mjs');
  });

  it('refuses retirement when a deployment predates the recorded value write', async () => {
    const events = [];
    const env = rotationEnv();
    const { vercel, fly } = rotationAdapters({ events, deploymentAfterWrite: false });
    const fetchImpl = anthropicFetch(events);
    const logs = [];
    await rotateProviderKeys({
      companies: [company], dryRun: false, keys: secrets, env, now: rotationNow,
      fetchImpl, vercel, fly, sleep: async () => {}, pollAttempts: 1, log: () => {},
    });
    await expect(rotateProviderKeys({
      companies: [company], dryRun: false, retireOld: true, keys: secrets, env,
      fetchImpl, vercel, fly, log: (line) => logs.push(String(line)),
    })).rejects.toThrow('Retirement refused');
    expect(events).not.toContain('deactivate:apikey_old');
    expect(logs.join('\n').match(/safe to rerun/g)).toHaveLength(1);
  });

  it('refuses retirement when a recorded write predates the new key creation', async () => {
    const events = [];
    const env = rotationEnv();
    const { vercel, fly } = rotationAdapters({ events });
    const fetchImpl = anthropicFetch(events);
    await rotateProviderKeys({
      companies: [company], dryRun: false, keys: secrets, env, now: rotationNow,
      fetchImpl, vercel, fly, sleep: async () => {}, pollAttempts: 1, log: () => {},
    });
    const state = JSON.parse(readFileSync(env.FLEET_ROTATION_STATE_FILE, 'utf8'));
    state.sharedWrites.forEach((row) => { row.writtenAt = '2024-10-30T00:00:00.000Z'; });
    state.holders['vercel:synthetic'].writes.forEach((row) => { row.writtenAt = '2024-10-30T00:00:00.000Z'; });
    writeRotationState(env.FLEET_ROTATION_STATE_FILE, state);
    await expect(rotateProviderKeys({
      companies: [company], dryRun: false, retireOld: true, keys: secrets, env,
      fetchImpl, vercel, fly, log: () => {},
    })).rejects.toThrow("predates the new key's creation");
    expect(events).not.toContain('deactivate:apikey_old');
  });

  it('refuses retirement when the provider Fly secret predates the new key creation', async () => {
    const events = [];
    const env = rotationEnv();
    const { vercel, fly } = rotationAdapters({ events, flyApps: ['app-file-ai'] });
    const fetchImpl = anthropicFetch(events);
    await rotateProviderKeys({
      companies: [company], dryRun: false, keys: secrets, env, now: rotationNow,
      fetchImpl, vercel, fly, sleep: async () => {}, pollAttempts: 1, log: () => {},
    });
    fly.listSecrets.mockResolvedValue([{ name: 'ANTHROPIC_API_KEY', updated_at: '2024-10-30T00:00:00.000Z' }]);
    await expect(rotateProviderKeys({
      companies: [company], dryRun: false, retireOld: true, keys: secrets, env,
      fetchImpl, vercel, fly, log: () => {},
    })).rejects.toThrow("predates the new key's creation");
    expect(events).not.toContain('deactivate:apikey_old');
  });

  it('refuses retirement when a current holder is missing from the move-run state', async () => {
    const events = [];
    const env = rotationEnv();
    const { vercel, fly } = rotationAdapters({ events, flyApps: ['app-file-ai'] });
    const fetchImpl = anthropicFetch(events);
    await rotateProviderKeys({
      companies: [company], dryRun: false, keys: secrets, env, now: rotationNow,
      fetchImpl, vercel, fly, sleep: async () => {}, pollAttempts: 1, log: () => {},
    });
    const state = JSON.parse(readFileSync(env.FLEET_ROTATION_STATE_FILE, 'utf8'));
    delete state.holders['fly:app-file-ai'];
    writeRotationState(env.FLEET_ROTATION_STATE_FILE, state);
    await expect(rotateProviderKeys({
      companies: [company], dryRun: false, retireOld: true, keys: secrets, env,
      fetchImpl, vercel, fly, log: () => {},
    })).rejects.toThrow('holder is missing from the move-run state file');
    expect(events).not.toContain('deactivate:apikey_old');
  });

  it('refuses retirement without a move-run state file', async () => {
    const events = [];
    const env = rotationEnv();
    const { vercel, fly } = rotationAdapters({ events });
    await expect(rotateProviderKeys({
      companies: [company], dryRun: false, retireOld: true, keys: secrets, env,
      fetchImpl: anthropicFetch(events), vercel, fly, log: () => {},
    })).rejects.toThrow('no move run is recorded');
    expect(events).not.toContain('deactivate:apikey_old');
  });

  it('retires an explicitly named old key but refuses the new key or an unknown name', async () => {
    const events = [];
    const env = rotationEnv();
    const { vercel, fly } = rotationAdapters({ events });
    const fetchImpl = anthropicFetch(events);
    await rotateProviderKeys({
      companies: [company], dryRun: false, keys: secrets, env, now: rotationNow,
      fetchImpl, vercel, fly, sleep: async () => {}, pollAttempts: 1, log: () => {},
    });
    const options = {
      companies: [company], dryRun: false, retire: 'Previous fleet key', keys: secrets, env,
      fetchImpl, vercel, fly, log: () => {},
    };
    await expect(rotateProviderKeys(options)).resolves.toMatchObject({ retired: 'apikey_old' });
    await expect(rotateProviderKeys({ ...options, retire: documentedKey.id })).rejects.toThrow('must name exactly one old active key');
    await expect(rotateProviderKeys({ ...options, retire: 'not a fleet key' })).rejects.toThrow('must name exactly one old active key');
    expect(events.filter((event) => event === 'deactivate:apikey_old')).toHaveLength(1);
  });

  it('fails rotation before writes when Fly cannot be checked and says safe to rerun once', async () => {
    const events = [];
    const env = rotationEnv();
    const { vercel, fly } = rotationAdapters({ events });
    fly.isAvailable.mockResolvedValue(false);
    const logs = [];
    await expect(rotateProviderKeys({
      companies: [company], dryRun: false, keys: secrets, env,
      fetchImpl: anthropicFetch(events), vercel, fly, log: (line) => logs.push(String(line)),
    })).rejects.toThrow('Fly CLI unavailable');
    expect(vercel.updateSharedVariable).not.toHaveBeenCalled();
    expect(logs.join('\n')).toContain('old key still active; 0 of');
    expect(logs.join('\n').match(/safe to rerun/g)).toHaveLength(1);
  });

  it('waits for the production alias even when READY and the version commit already match', async () => {
    const sha = '0123456789abcdef0123456789abcdef01234567';
    const host = 'synthetic.invalid';
    let alias = [];
    const vercel = {
      getDeployment: vi.fn(async () => ({ id: 'dpl_synthetic', projectId: 'prj_synthetic', readyState: 'READY', target: 'production', alias, meta: { githubCommitSha: sha } })),
      readVersion: vi.fn(async () => ({ version: sha })),
    };
    const sleep = vi.fn(async () => { alias = [host]; });
    await waitForVercelHolder({
      vercel,
      holder: { id: 'vercel:synthetic', projectId: 'prj_synthetic', origin: `https://${host}` },
      deploymentId: 'dpl_synthetic', attempts: 2, sleep,
    });
    expect(sleep).toHaveBeenCalledOnce();
    expect(vercel.getDeployment).toHaveBeenCalledTimes(2);
  });

  it('Edge Function readers prefer the shared Anthropic key and retain the legacy fallback', () => {
    for (const path of ['supabase/functions/_shared/anthropic.ts', 'supabase/functions/project-details-ai-v2/index.ts']) {
      const source = readFileSync(path, 'utf8');
      expect(source.indexOf('Deno.env.get("APP_ANTHROPIC_API_KEY")')).toBeGreaterThanOrEqual(0);
      expect(source.indexOf('Deno.env.get("APP_ANTHROPIC_API_KEY")')).toBeLessThan(source.indexOf('Deno.env.get("ANTHROPIC_API_KEY")'));
    }
  });
});

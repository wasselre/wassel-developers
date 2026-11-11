import { describe, expect, it, vi } from 'vitest';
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
  principal: { type: 'user_actor', user_id: 'user_01WxYzAbCdEfGhJkMnPqRsTu' },
  scope: { type: 'workspace', workspace_id: 'wrkspc_01JwQvzr7rXLA5AGx3HKfFUJ' },
  status: 'active',
  type: 'api_key',
};
const fleetWorkspace = { id: 'wrkspc_01JwQvzr7rXLA5AGx3HKfFUJ', name: 'wassel-fleet' };
const json = (body, status = 200) => Response.json(body, { status });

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
      fetchImpl,
      vercel,
      fly,
      log: (line) => logs.push(String(line)),
      error: (line) => errors.push(String(line)),
    });
    expect(exitCode).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(vercel.getProject).not.toHaveBeenCalled();
    expect(fly.appExists).not.toHaveBeenCalled();
    const output = [...logs, ...errors].join('\n');
    expect(output).toContain('fake-project-1');
    expect(output).toContain('DRY RUN');
    for (const name of SHARED_VARIABLES) expect(output).toContain(name);
    for (const value of Object.values(secrets)) expect(output).not.toContain(value);
  });

  it('links existing team variables first and falls back to project variables by name', async () => {
    const fetchImpl = vi.fn(async (url, init = {}) => {
      const path = new URL(url).pathname;
      if (path === '/v1/env' && (init.method ?? 'GET') === 'GET') {
        return json({ envs: [{ key: 'APP_ANTHROPIC_API_KEY' }, { key: 'FAL_KEY' }] });
      }
      if (path === '/v1/env' && init.method === 'POST') return json({});
      throw new Error(`Unexpected fake fetch: ${path}`);
    });
    const vercel = {
      getProject: vi.fn(),
      setProjectVariable: vi.fn(async () => ({})),
    };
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
    const output = logs.join('\n');
    for (const value of Object.values(secrets)) expect(output).not.toContain(value);
    for (const [, init] of fetchImpl.mock.calls) expect(String(init?.body ?? '')).not.toContain(secrets.anthropic);
  });

  it('does not fetch or require a token for the shared-link dry run', async () => {
    const fetchImpl = vi.fn();
    await expect(linkSharedVariables({ projectId: 'prj_fake', teamId: 'team_fake', fetchImpl })).resolves.toEqual({
      applied: SHARED_VARIABLES, skipped: [],
    });
    expect(fetchImpl).not.toHaveBeenCalled();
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
    expect(updateFetch).toHaveBeenCalledOnce();
    const [url, init] = updateFetch.mock.calls[0];
    expect(String(url)).toContain(`/v1/organizations/api_keys/${documentedKey.id}`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ status: 'inactive' });
  });

  it('rotates two companies, redeploys, then deactivates only the unambiguous old key', async () => {
    const oldKey = {
      ...documentedKey,
      id: 'apikey_old', name: 'Previous fleet key', partial_key_hint: 'sk-ant-api03-OLD...zzzz',
    };
    const fetchImpl = vi.fn(async (url, init = {}) => {
      const parsed = new URL(url);
      const path = parsed.pathname;
      if (parsed.origin === 'https://api.anthropic.com') {
        if (path === '/v1/organizations/workspaces') return json({ data: [fleetWorkspace], has_more: false });
        if (path === '/v1/organizations/api_keys' && (init.method ?? 'GET') === 'GET') {
          return json({ data: [documentedKey, oldKey], has_more: false });
        }
        if (path === '/v1/organizations/api_keys/apikey_old' && init.method === 'POST') {
          return json({ ...oldKey, status: 'inactive' });
        }
      }
      if (parsed.origin === 'https://api.vercel.com') {
        if (path === '/v1/env' && (init.method ?? 'GET') === 'GET') {
          return json({ envs: SHARED_VARIABLES.map((key) => ({ key })) });
        }
        if (path === '/v1/env' && init.method === 'POST') return json({});
      }
      throw new Error(`Unexpected fake fetch: ${init.method ?? 'GET'} ${url}`);
    });
    const vercel = {
      getProject: vi.fn(async (name) => ({ id: `prj_${name}` })),
      setProjectVariable: vi.fn(),
      redeploy: vi.fn(async () => ({})),
    };
    const fly = { appExists: vi.fn(async () => false), setSecrets: vi.fn(), restart: vi.fn() };
    const logs = [];
    const companies = [company, { slug: 'second', ref: 'fake-project-2', hosting: 'wd-second' }];
    await rotateProviderKeys({
      companies, dryRun: false, keys: secrets,
      env: { ANTHROPIC_ADMIN_KEY: 'admin-secret', FLEET_VERCEL_TOKEN: 'vercel-secret' },
      fetchImpl, vercel, fly, log: (line) => logs.push(String(line)),
    });
    expect(vercel.redeploy).toHaveBeenCalledTimes(2);
    expect(fly.restart).not.toHaveBeenCalled();
    const updates = fetchImpl.mock.calls.filter(([url]) => String(url).includes('/v1/organizations/api_keys/apikey_old'));
    expect(updates).toHaveLength(1);
    expect(updates[0][1].method).toBe('POST');
    expect(JSON.parse(updates[0][1].body)).toEqual({ status: 'inactive' });
    expect(fetchImpl.mock.calls.every(([, init]) => init?.method !== 'DELETE')).toBe(true);
    const output = logs.join('\n');
    for (const value of [...Object.values(secrets), 'admin-secret', 'vercel-secret']) expect(output).not.toContain(value);
  });
});

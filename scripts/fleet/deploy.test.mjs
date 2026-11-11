/**
 * Provider contract checks using the documented request/response examples and local fake functions.
 * No provider is contacted. The stdin check runs the real command helper with a local Node child.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  command,
  deployCode,
  deployFunctions,
  functionVersions,
  promoteCode,
  rollbackCode,
} from './lib/deploy.mjs';

const SHA = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
const COMPANY = { slug: 'synthetic', ref: 'fakeabcdefghijklmnop1', hosting: 'example_id' };
const ENV = {
  FLEET_ALLOW_PROVIDER_WRITES: '1',
  VERCEL_TOKEN: 'synthetic-vercel-token',
  FLEET_GITHUB_OWNER: 'acme',
  FLEET_GITHUB_REPO: 'web',
};

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => typeof body === 'string' ? body : JSON.stringify(body),
  };
}

describe('local command execution', () => {
  it('writes input to a real child stdin, ends it, and collects both output streams', async () => {
    const script = `let input = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => { input += chunk; });
      process.stdin.on('end', () => {
        process.stdout.write(input);
        process.stderr.write('stdin complete');
      });`;
    const result = await command(process.execPath, ['-e', script], {
      input: 'synthetic first line\nsynthetic second line\n', env: {}, timeoutMs: 5000,
    });
    expect(result.stdout).toBe('synthetic first line\nsynthetic second line\n');
    expect(result.stderr).toBe('stdin complete');
  });

  it('terminates a child that exceeds its timeout', async () => {
    await expect(command(process.execPath, ['-e', 'setTimeout(() => {}, 1000)'], {
      input: 'stdin is closed', env: {}, timeoutMs: 20,
    })).rejects.toThrow(/timed out after 20 ms/);
  });
});

describe('Vercel REST contracts', () => {
  it('lists v7 production deployments, saves the previous id, then creates an exact-SHA deployment', async () => {
    const calls = [];
    const previous = [];
    const fetchImpl = vi.fn(async (url, init = {}) => {
      calls.push({ url, init });
      if (url.startsWith('https://api.vercel.com/v7/deployments')) {
        return response({ deployments: [{ uid: 'dpl_2euZBFqxYdDMDG1jTrHFnNZ2eUVa', readyState: 'READY' }] });
      }
      if (url === 'https://api.vercel.com/v13/deployments') {
        return response({ id: 'dpl_89qyp1cskzkLrVicDaZoDbjyHuDJ', url: 'synthetic-deployment.vercel.app', readyState: 'QUEUED' });
      }
      throw new Error('unexpected synthetic request');
    });
    const result = await deployCode(COMPANY, SHA, {
      fetchImpl,
      env: ENV,
      onPreviousDeployment: async (id) => { previous.push({ id, requestCount: calls.length }); },
    });
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toContain('/v7/deployments?projectId=example_id&target=production&state=READY&limit=1');
    expect(calls[0].init.method).toBeUndefined();
    expect(previous).toEqual([{ id: 'dpl_2euZBFqxYdDMDG1jTrHFnNZ2eUVa', requestCount: 1 }]);
    const body = JSON.parse(calls[1].init.body);
    expect(body).toEqual({
      name: 'example_id',
      project: 'example_id',
      target: 'production',
      gitSource: { type: 'github', org: 'acme', repo: 'web', ref: 'main', sha: SHA },
    });
    expect(result).toEqual({
      id: 'dpl_89qyp1cskzkLrVicDaZoDbjyHuDJ',
      url: 'synthetic-deployment.vercel.app',
      previousDeploymentId: 'dpl_2euZBFqxYdDMDG1jTrHFnNZ2eUVa',
    });
  });

  it('uses the dedicated rollback endpoint and never promotes', async () => {
    const fetchImpl = vi.fn(async () => response('', 201));
    await expect(rollbackCode(COMPANY, 'dpl_2euZBFqxYdDMDG1jTrHFnNZ2eUVa', {
      fetchImpl, env: { ...ENV, FLEET_VERCEL_TEAM: 'team-example' },
    })).resolves.toEqual({ deploymentId: 'dpl_2euZBFqxYdDMDG1jTrHFnNZ2eUVa' });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.vercel.com/v1/projects/example_id/rollback/dpl_2euZBFqxYdDMDG1jTrHFnNZ2eUVa?teamId=team-example');
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect(url).not.toContain('promote');
  });

  it('uses the documented promote endpoint after a rollback with no request body', async () => {
    const fetchImpl = vi.fn(async () => response('', 202));
    await expect(promoteCode(COMPANY, 'dpl_89qyp1cskzkLrVicDaZoDbjyHuDJ', {
      fetchImpl, env: { ...ENV, FLEET_VERCEL_TEAM: 'team-example' },
    })).resolves.toEqual({ deploymentId: 'dpl_89qyp1cskzkLrVicDaZoDbjyHuDJ' });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.vercel.com/v10/projects/example_id/promote/dpl_89qyp1cskzkLrVicDaZoDbjyHuDJ?teamId=team-example');
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
  });
});

describe('Supabase function contracts', () => {
  it('deploys with the CLI v3 remote flag, never the deprecated project-ref flag', async () => {
    const exec = vi.fn(async () => ({}));
    await deployFunctions(COMPANY, ['invite-user', 'delete-user'], { exec, env: { FLEET_ALLOW_PROVIDER_WRITES: '1' } });
    expect(exec.mock.calls.map(([, args]) => args)).toEqual([
      ['functions', 'deploy', 'invite-user', '--remote=fakeabcdefghijklmnop1'],
      ['functions', 'deploy', 'delete-user', '--remote=fakeabcdefghijklmnop1'],
    ]);
    expect(exec.mock.calls.flatMap(([, args]) => args).join(' ')).not.toContain('--project-ref');
  });

  it('reads updated_at and optional ezbr_sha256 but never uses version as a change detector', async () => {
    const documented = {
      id: 'synthetic-function-id',
      slug: 'invite-user',
      name: 'invite-user',
      status: 'ACTIVE',
      version: 417,
      created_at: 1762810000,
      updated_at: 1762810100,
      verify_jwt: true,
      ezbr_sha256: 'a'.repeat(64),
    };
    const apiImpl = vi.fn(async () => [documented, { ...documented, slug: 'delete-user', name: 'delete-user', ezbr_sha256: undefined }]);
    const result = await functionVersions(COMPANY, { apiImpl, env: { FLEET_ALLOW_PROVIDER_WRITES: '1' } });
    expect(result['invite-user']).toEqual({
      name: 'invite-user', slug: 'invite-user', updatedAt: 1762810100, hash: 'a'.repeat(64),
    });
    expect(result['delete-user'].hash).toBeNull();
    expect(result['invite-user']).not.toHaveProperty('version');
    expect(apiImpl).toHaveBeenCalledWith('/projects/fakeabcdefghijklmnop1/functions');
  });
});

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertLiveTestCompany } from '../ai-evals/core.mjs';
import { RETIRED } from './control-copy.mjs';
import { functionDeployRefusal } from './lib/controlBinding.mjs';
import { poolerUrl } from './lib/outsideBackup.mjs';
import { activeCompanies, releasable } from './lib/registry.mjs';
import { DELETED_HOSTED, api, hostedOrigin, hostedRefusal, runSql } from './lib/supabase.mjs';

const TEST = 'rcuynkyurmclemfbccvj';
const CONTROL = 'kaosxpbflwxggptcfwyr';
const MENA = 'dcxgqapdrcxsgflyucdh';
const HOSTED = 'fakehostedproject000';
const json = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

afterEach(() => vi.unstubAllGlobals());

describe('deleted hosted projects (wd-test, wd-control, wd-mena)', () => {
  it('lists exactly the three retired projects', () => {
    expect(Object.keys(DELETED_HOSTED).sort()).toEqual([TEST, MENA, CONTROL].sort());
    for (const ref of [TEST, CONTROL, MENA]) expect(hostedRefusal(ref)).toContain('hosted Supabase project is retired (deleted, or left alone and never used)');
    expect(hostedRefusal(HOSTED)).toBeNull();
    expect(hostedRefusal(undefined)).toBeNull();
  });

  it('never builds a hosted address for them; other companies keep theirs', () => {
    for (const ref of [TEST, CONTROL, MENA]) expect(() => hostedOrigin(ref)).toThrow(/deleted/);
    expect(hostedOrigin(HOSTED)).toBe(`https://${HOSTED}.supabase.co`);
    expect(() => poolerUrl(TEST)).toThrow(/deleted/);
    expect(poolerUrl(HOSTED)).toBe(`postgresql://postgres.${HOSTED}@aws-0-ap-south-1.pooler.supabase.com:5432/postgres`);
    expect(functionDeployRefusal(CONTROL, { env: {} })).toMatch(/deleted.*stack-functions.mjs/);
    expect(functionDeployRefusal(HOSTED, { env: {} })).toBeNull();
  });

  it('says what to do instead, by how the tool would have reached the project', () => {
    const tool = 'this tool calls the hosted project and is not rebuilt for Google yet (docs/fleet/google.md, "Later")';
    expect(() => hostedOrigin(TEST)).toThrow(tool);
    expect(() => poolerUrl(CONTROL)).toThrow(tool);
    expect(hostedRefusal(TEST, 'sql')).toMatch(/reach its database through FLEET_DB_TARGETS/);
    expect(hostedRefusal(CONTROL, 'deploy')).toMatch(/stack-functions.mjs/);
    expect(hostedRefusal(TEST, 'none')).toMatch(/runs on its own stack in Dammam\.$/);
    for (const via of ['sql', 'deploy', 'tool', 'none']) expect(hostedRefusal(MENA, via)).toMatch(/has left the fleet/);
  });

  it('refuses a Management API call for them before anything is sent, even without a token', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(api(`/projects/${TEST}/database/query`, { method: 'POST', body: { query: 'select 1' } })).rejects.toThrow(/refused.*deleted/);
    await expect(api(`/projects/${MENA}/api-keys?reveal=true`)).rejects.toThrow(/refused.*deleted/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends their SQL only over a direct target, never to the hosted project', async () => {
    const apiFn = vi.fn(async () => [{ retired: false }]);
    await expect(runSql(TEST, 'select 1', {}, { apiFn })).rejects.toThrow(/deleted.*FLEET_DB_TARGETS/);
    await expect(runSql(MENA, 'select 1', {}, { apiFn })).rejects.toThrow(/left the fleet/);
    expect(apiFn).not.toHaveBeenCalled();
    const connectFn = vi.fn(async () => ({ query: async () => [{ rows: [{ one: 1 }] }] }));
    const env = { FLEET_DB_TARGETS: JSON.stringify({ [TEST]: 'fake-project/me-central2-a/fake-server/fake-secret#KEY' }) };
    expect(await runSql(TEST, 'select 1', env, { connectFn, apiFn })).toEqual([{ one: 1 }]);
    expect(connectFn.mock.calls[0][1]).toMatchObject({ expectRef: TEST });
    expect(await runSql(HOSTED, 'select 1', {}, { apiFn })).toEqual([{ retired: false }]);
  });

  it('keeps the refs as ids: test is on its stack, the third company is gone from the file, Control stays moved', () => {
    const { companies } = json('../../fleet/companies.json');
    expect(companies.test).toMatchObject({ slug: 'test', ref: TEST, region: 'me-central2', origin: 'https://test.app.wassel.re',
      versionOrigin: 'https://test.app.wassel.re', dataOrigin: 'https://test-data.app.wassel.re' });
    expect(companies.mena).toBeUndefined();
    expect(Object.values(companies).some((company) => company.ref === MENA || company.slug === 'mena')).toBe(false);
    const registry = { companies };
    expect(releasable(registry).map((company) => company.slug)).toContain('test');
    expect(activeCompanies(registry).some((company) => company.ref === MENA)).toBe(false);
    const control = json('../jobs/control-binding.json');
    expect([control.ref, control.moved]).toEqual([CONTROL, true]);
    expect(json('../jobs/review-binding.json').ref).toBe(CONTROL);
  });

  it("checks a live AI evaluation against the test company's stack address, not the deleted one", () => {
    const base = { APP_PROJECT_REF: TEST, SUPABASE_SERVICE_ROLE_KEY: 'offline-fake-not-a-credential' };
    expect(assertLiveTestCompany({ ...base, SUPABASE_URL: 'https://test-data.app.wassel.re' })).toEqual({ slug: 'test', ref: TEST });
    expect(() => assertLiveTestCompany({ ...base, SUPABASE_URL: `https://${TEST}.supabase.co` })).toThrow(/not the registered test company/);
  });

  it("refuses apply-chain's connector-only emit modes for the deleted test project", async () => {
    const { main } = await import('./apply-chain.mjs');
    const error = vi.fn();
    const registry = { companies: { test: { slug: 'test', ref: TEST } } };
    expect(await main(['--ref', TEST, '--emit-checks'], { registry, chain: [], accepted: [], out: vi.fn(), error })).toBe(2);
    expect(error.mock.calls.flat().join('\n')).toMatch(/deleted.*--emit-\* modes reach only a hosted project/s);
  });

  it('control-copy is retired: from the shell it refuses and connects to nothing', () => {
    const script = fileURLToPath(new URL('./control-copy.mjs', import.meta.url));
    const run = spawnSync(process.execPath, [script, 'back', '--apply', '--confirm-old', CONTROL], {
      encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }, timeout: 60_000,
    });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain(RETIRED);
    expect(run.stdout).toBe('');
  });
});

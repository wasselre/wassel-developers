import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __setModuleReaderForTests } from '../modules.js';
import type { ModuleRow } from '../../../src/lib/modules/state.js';

// The 5-minute publishing timer is in vercel.json for every company's deployment. Where publishing is not
// switched on, it must answer before the module gate reads the company's plan from its database.
const m = vi.hoisted(() => ({ service: vi.fn() }));
vi.mock('../serviceClient.js', () => ({ makeServiceClient: m.service }));

import cron from '../../cron/instagram';
import { instagramCronPreGate } from './http';
import { instagramBinding as binding } from '../../../src/lib/isolation/instagramConfig.js';

const SECRET = 'x'.repeat(32);
const reader = vi.fn(async (): Promise<ModuleRow[]> => [{ key: 'social_publishing', always_on: false, entitled: true, paid_until: null } as unknown as ModuleRow]);

function nodeReq(authorization?: string, method = 'GET') {
  return { method, url: '/api/cron/instagram', headers: authorization ? { authorization } : {}, [Symbol.asyncIterator]: async function* () {} };
}
function nodeRes() {
  const res = {
    statusCode: 0, headers: {} as Record<string, string>, body: '',
    setHeader(name: string, value: string) { res.headers[name.toLowerCase()] = value; },
    end(body = '') { res.body = body; },
  };
  return res;
}
async function call(authorization?: string, method = 'GET') {
  const res = nodeRes();
  await (cron as unknown as (req: unknown, res: unknown) => Promise<void>)(nodeReq(authorization, method), res);
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) as Record<string, unknown> : null };
}

beforeEach(() => {
  vi.stubEnv('APP_PROJECT_REF', 'fakeabcdefghijklmno1');
  vi.stubEnv('VITE_APP_PROJECT_REF', 'fakeabcdefghijklmno1');
  vi.stubEnv('SUPABASE_URL', 'https://fakeabcdefghijklmno1.supabase.co');
  // Absent unless a test sets them, whatever the shell running the tests holds.
  vi.stubEnv('APP_INSTAGRAM_ENABLED', '');
  vi.stubEnv('CRON_SECRET', '');
  reader.mockClear();
  m.service.mockReset().mockReturnValue(null);
  __setModuleReaderForTests(reader);
});
afterEach(() => { __setModuleReaderForTests(null); vi.unstubAllEnvs(); });

describe('the publishing timer on a deployment where publishing is not switched on', () => {
  it('refuses a missing or wrong CRON_SECRET with 401, before the module gate reads the database', async () => {
    vi.stubEnv('CRON_SECRET', SECRET);
    expect(await call()).toEqual({ status: 401, body: { error: 'Unauthorized' } });
    expect(await call('Bearer wrong')).toEqual({ status: 401, body: { error: 'Unauthorized' } });
    expect(reader).not.toHaveBeenCalled();
    expect(m.service).not.toHaveBeenCalled();
  });

  it('answers 503 "not activated" without reading the database when the deployment has no publishing flag', async () => {
    vi.stubEnv('CRON_SECRET', SECRET);
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-own-key');
    const response = await call(`Bearer ${SECRET}`);
    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ ready: false, connected: false, error: 'Publishing has not been activated on this deployment.' });
    expect(reader).not.toHaveBeenCalled();
    expect(m.service).not.toHaveBeenCalled();
  });

  it('answers 401 when the deployment has no CRON_SECRET at all (a company that never set one)', async () => {
    expect((await call(`Bearer ${SECRET}`)).status).toBe(401);
    expect(reader).not.toHaveBeenCalled();
  });

  it('keeps the handler\u2019s answer for anything but GET with the right secret: 405, without the database', async () => {
    vi.stubEnv('CRON_SECRET', SECRET);
    expect(await call(`Bearer ${SECRET}`, 'POST')).toEqual({ status: 405, body: { error: 'Method not allowed' } });
    expect(reader).not.toHaveBeenCalled();
  });

  it('reads the secret from a Web Request and refuses a repeated header', () => {
    vi.stubEnv('CRON_SECRET', SECRET);
    expect(instagramCronPreGate(new Request('https://app.invalid/api/cron/instagram', { headers: { authorization: `Bearer ${SECRET}` } }))?.status).toBe(503);
    expect(instagramCronPreGate(new Request('https://app.invalid/api/cron/instagram'))?.status).toBe(401);
    expect(instagramCronPreGate({ method: 'GET', headers: { authorization: [`Bearer ${SECRET}`, `Bearer ${SECRET}`] } })?.status).toBe(401);
    expect(instagramCronPreGate(null)?.status).toBe(401);
  });

  it('only a deployment with publishing switched on reaches the module gate', async () => {
    expect(binding.automaticPublishingEnabled).toBe(true);
    vi.stubEnv('CRON_SECRET', SECRET);
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-own-key');
    vi.stubEnv('APP_INSTAGRAM_ENABLED', 'true');
    await call(`Bearer ${SECRET}`);
    expect(reader).toHaveBeenCalledTimes(1);
  });
});

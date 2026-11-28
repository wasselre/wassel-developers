import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  enabled: false,
  facebook: false,
  allowed: true,
  needs: [] as [string, string][][],
  refresh: vi.fn(),
  service: vi.fn(),
}));

vi.mock('../auth.js', () => ({ verifySupabaseJWT: vi.fn(async () => ({ userId: '00000000-0000-4000-8000-000000000077' })) }));
vi.mock('../workspaceAccess.js', () => ({
  hasAnyPermission: vi.fn(async (_db: unknown, needs: [string, string][]) => { m.needs.push(needs); return m.allowed; }),
}));
vi.mock('../serviceClient.js', () => ({ makeServiceClient: m.service }));
vi.mock('@supabase/supabase-js', async importOriginal => ({
  ...await importOriginal<typeof import('@supabase/supabase-js')>(),
  createClient: () => ({}),
}));
vi.mock('../social/metaPostResults.js', () => ({
  metaPostResultsEnabled: () => m.enabled,
  metaFacebookPostResultsEnabled: () => m.facebook,
  refreshMetaPostResults: m.refresh,
}));

import { instagramHttp } from './http';

function request(action: string) {
  return new Request('https://app.invalid/api/instagram', {
    method: 'POST', headers: { authorization: 'Bearer synthetic', 'content-type': 'application/json' },
    body: JSON.stringify({ action }),
  });
}

beforeEach(() => {
  m.enabled = false;
  m.facebook = false;
  m.allowed = true;
  m.needs = [];
  m.refresh.mockReset().mockResolvedValue({ outcome: 'ok', checked: 0, updated: 0, noData: 0, errors: 0, stopped: false });
  m.service.mockReset().mockReturnValue({ rpc: vi.fn() });
  vi.stubEnv('APP_PROJECT_REF', 'fakeabcdefghijklmno1');
  vi.stubEnv('VITE_APP_PROJECT_REF', 'fakeabcdefghijklmno1');
  vi.stubEnv('SUPABASE_URL', 'https://fakeabcdefghijklmno1.supabase.co');
  vi.stubEnv('SUPABASE_ANON_KEY', 'synthetic-anon');
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('Meta results endpoint', () => {
  it('returns disabled without a service database, token read or provider fetch', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const response = await instagramHttp(request('meta_results'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ outcome: 'disabled' });
    expect(m.refresh).not.toHaveBeenCalled();
    expect(m.service).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('uses the same results-viewing permission as automatic-publishing refresh', async () => {
    m.allowed = false;
    m.enabled = true;
    const response = await instagramHttp(request('meta_results'));
    expect(response.status).toBe(403);
    expect(m.needs.at(-1)).toEqual([['marketing', 'performance.view']]);
    expect(m.refresh).not.toHaveBeenCalled();
    expect(m.service).not.toHaveBeenCalled();
  });

  it('uses the existing endpoint and service-role refresh only when enabled', async () => {
    m.enabled = true;
    const response = await instagramHttp(request('meta_results'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ outcome: 'ok' });
    expect(m.service).toHaveBeenCalledWith('api:app-meta-post-results');
    expect(m.refresh).toHaveBeenCalledWith(m.service.mock.results[0]!.value);
  });

  it('lets results viewers check capability without requiring refresh access', async () => {
    const response = await instagramHttp(request('meta_results_status'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ enabled: false, facebook: false });
    expect(m.needs.at(-1)).toEqual([['marketing', 'performance.view']]);
    expect(m.refresh).not.toHaveBeenCalled();
    expect(m.service).not.toHaveBeenCalled();
  });

  it('tells the Results page separately whether Facebook Page-post numbers are offered', async () => {
    m.enabled = true;
    for (const facebook of [false, true]) {
      m.facebook = facebook;
      const response = await instagramHttp(request('meta_results_status'));
      expect(await response.json()).toEqual({ enabled: true, facebook });
    }
    expect(m.refresh).not.toHaveBeenCalled();
  });
});

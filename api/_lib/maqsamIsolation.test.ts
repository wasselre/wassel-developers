import { afterEach, describe, expect, it, vi } from 'vitest';
import { maqsam as binding } from '../../config/runtimeBindings.js';
import { permitsMaqsam } from './networkIsolation';
import { guardedFetch } from '../../src/lib/isolation/network';
import { apiPathEnabled } from '../../src/lib/isolation/policy';
const original = binding.enabled;
afterEach(() => { binding.enabled = original; vi.unstubAllEnvs(); });
describe('Maqsam capability boundaries', () => {
  it('requires both reviewed configuration and the server switch', () => {
    binding.enabled = true; vi.stubEnv('MAQSAM_ENABLED','false');
    expect(permitsMaqsam(new URL(`${binding.apiOrigin}/v2/token`),'POST')).toBe(false);
    binding.enabled = false; vi.stubEnv('MAQSAM_ENABLED','true');
    expect(apiPathEnabled('/api/maqsam/session')).toBe(false);
    expect(permitsMaqsam(new URL(`${binding.apiOrigin}/v2/token`),'POST')).toBe(false);
  });
  it('allows only the exact provider host, endpoint and method', async () => {
    binding.enabled = true; vi.stubEnv('MAQSAM_ENABLED','true');
    expect(apiPathEnabled('/api/maqsam/session')).toBe(true);
    expect(apiPathEnabled('/api/webhook/maqsam-call')).toBe(false);
    expect(apiPathEnabled('/api/maqsam/session/other')).toBe(false);
    const transport = vi.fn(async()=>new Response('ok'));
    const server = guardedFetch(transport,'https://alkhoyool.invalid',permitsMaqsam);
    await server(`${binding.apiOrigin}/v2/token`,{method:'POST'});
    expect(transport).toHaveBeenCalledWith(`${binding.apiOrigin}/v2/token`,{method:'POST',redirect:'manual'});
    for (const url of [`${binding.apiOrigin}/v3/calls`,`${binding.apiOrigin}/v3/calls/id/12`,`${binding.apiOrigin}/v3/recording/id/12`,`${binding.apiOrigin}/v1/agents/page/1`]) expect(permitsMaqsam(new URL(url),'GET')).toBe(true);
    for (const url of [`${binding.apiOrigin}/v3/calls`,`${binding.apiOrigin}/v2/token/other`,'https://api.maqsam.com/v2/token','https://unrelated.invalid/v2/token']) await expect(server(url,{method:'POST'})).rejects.toThrow('disabled');
    await expect(guardedFetch(transport,'https://alkhoyool.invalid')(`${binding.apiOrigin}/v2/token`,{method:'POST'})).rejects.toThrow('disabled');
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { maqsam as binding } from '../../config/runtimeBindings.js';
import { permitsMaqsam } from './networkIsolation';
import { guardedFetch } from '../../src/lib/isolation/network';
import { apiPathEnabled } from '../../src/lib/isolation/policy';
const original = binding.enabled;
const origin = 'https://api.fake1.maqsam.com';
const approved = async () => true;
afterEach(() => { binding.enabled = original; vi.unstubAllEnvs(); });
describe('Maqsam capability boundaries', () => {
  it('requires both reviewed configuration and the server switch', async () => {
    binding.enabled = true; vi.stubEnv('MAQSAM_ENABLED','false');
    await expect(permitsMaqsam(new URL(`${origin}/v2/token`),'POST',approved)).resolves.toBe(false);
    binding.enabled = false; vi.stubEnv('MAQSAM_ENABLED','true');
    expect(apiPathEnabled('/api/maqsam/session')).toBe(false);
    await expect(permitsMaqsam(new URL(`${origin}/v2/token`),'POST',approved)).resolves.toBe(false);
  });
  it('allows only a stored provider host, endpoint and method', async () => {
    binding.enabled = true; vi.stubEnv('MAQSAM_ENABLED','true');
    expect(apiPathEnabled('/api/maqsam/session')).toBe(true);
    expect(apiPathEnabled('/api/webhook/maqsam-call')).toBe(false);
    expect(apiPathEnabled('/api/maqsam/session/other')).toBe(false);
    const transport = vi.fn(async()=>new Response('ok'));
    const server = guardedFetch(transport,'https://app.invalid',(url,method)=>permitsMaqsam(url,method,approved));
    await server(`${origin}/v2/token`,{method:'POST'});
    expect(transport).toHaveBeenCalledWith(`${origin}/v2/token`,{method:'POST',redirect:'manual'});
    for (const url of [`${origin}/v3/calls`,`${origin}/v3/calls/id/12`,`${origin}/v3/recording/id/12`,`${origin}/v1/agents/page/1`]) await expect(permitsMaqsam(new URL(url),'GET',approved)).resolves.toBe(true);
    for (const url of [`${origin}/v3/calls`,`${origin}/v2/token/other`,'https://api.maqsam.com/v2/token','https://unrelated.invalid/v2/token']) await expect(server(url,{method:'POST'})).rejects.toThrow('disabled');
    await expect(guardedFetch(transport,'https://app.invalid')(`${origin}/v2/token`,{method:'POST'})).rejects.toThrow('disabled');
  });
});

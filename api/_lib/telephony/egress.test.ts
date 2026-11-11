import { afterEach, describe, expect, it, vi } from 'vitest';
import { maqsam, telephony } from '../../../config/runtimeBindings.js';
import { guardedFetch } from '../../../src/lib/isolation/network.js';
import { permitsMaqsam, permitsTelephony } from './egress.js';

const original = structuredClone({ maqsam, telephony });
const approve = vi.fn(async () => true);
afterEach(() => {
  Object.assign(maqsam, original.maqsam);
  Object.assign(telephony, original.telephony);
  Object.assign(telephony.providers.hatif, original.telephony.providers.hatif);
  Object.assign(telephony.providers.maqsam, original.telephony.providers.maqsam);
  vi.unstubAllEnvs();
  approve.mockClear();
});

describe('telephony egress', () => {
  it('fails closed when a master, provider, or server switch is off', async () => {
    vi.stubEnv('TELEPHONY_ENABLED', 'true');
    telephony.enabled = false; telephony.providers.hatif.enabled = true;
    await expect(permitsTelephony(new URL('https://api.voxa.sa/connect/token'), 'POST', approve)).resolves.toBe(false);
    telephony.enabled = true; telephony.providers.hatif.enabled = false;
    await expect(permitsTelephony(new URL('https://api.voxa.sa/connect/token'), 'POST', approve)).resolves.toBe(false);
    telephony.providers.hatif.enabled = true; vi.stubEnv('TELEPHONY_ENABLED', 'false');
    await expect(permitsTelephony(new URL('https://api.voxa.sa/connect/token'), 'POST', approve)).resolves.toBe(false);
    expect(approve).not.toHaveBeenCalled();
  });

  it('allows only reviewed Hatif methods and paths on a stored connection', async () => {
    telephony.enabled = true; telephony.providers.hatif.enabled = true; vi.stubEnv('TELEPHONY_ENABLED', 'true');
    for (const [path, method] of [['/connect/token', 'POST'], ['/v1/channels/service-account', 'GET'], ['/v1/workspaces/users', 'GET'], ['/v1/contacts/search', 'POST'], ['/v1/contacts/00000000-0000-4000-8000-000000000001', 'PUT']]) {
      await expect(permitsTelephony(new URL(`https://api.voxa.sa${path}`), method, approve)).resolves.toBe(true);
    }
    expect(approve).toHaveBeenLastCalledWith('hatif', 'https://api.voxa.sa');
    for (const value of ['https://api.voxa.sa/v1/outbound-ivr', 'https://api.voxa.sa/connect/token/other', 'https://user@api.voxa.sa/connect/token', 'https://api.voxa.sa/connect/token#fragment', 'https://other.invalid/connect/token']) {
      await expect(permitsTelephony(new URL(value), 'POST', approve)).resolves.toBe(false);
    }
    await expect(permitsTelephony(new URL('https://api.voxa.sa/v1/channels/service-account'), 'POST', approve)).resolves.toBe(false);
    await expect(permitsTelephony(new URL('https://api.voxa.sa/connect/token'), 'POST', async () => false)).resolves.toBe(false);
  });

  it('validates a Maqsam account origin before consulting its stored connection', async () => {
    telephony.enabled = true; telephony.providers.maqsam.enabled = true; vi.stubEnv('TELEPHONY_ENABLED', 'true');
    await expect(permitsTelephony(new URL('https://api.fake1.maqsam.com/v1/agents/page/1'), 'GET', approve)).resolves.toBe(true);
    expect(approve).toHaveBeenLastCalledWith('maqsam', 'https://api.fake1.maqsam.com');
    for (const value of ['https://api.fake1.maqsam.com.evil.test/v1/agents/page/1', 'http://api.fake1.maqsam.com/v1/agents/page/1', 'https://api.fake1.maqsam.com:444/v1/agents/page/1']) {
      await expect(permitsTelephony(new URL(value), 'GET', approve)).resolves.toBe(false);
    }
  });

  it('retains the independent legacy Maqsam switches with a stored origin', async () => {
    maqsam.enabled = true; vi.stubEnv('MAQSAM_ENABLED', 'true');
    const transport = vi.fn(async () => new Response('ok'));
    const server = guardedFetch(transport, 'https://app.invalid', (url, method) => permitsMaqsam(url, method, approve));
    await server('https://api.fake1.maqsam.com/v2/token', { method: 'POST' });
    expect(transport).toHaveBeenCalledOnce();
    approve.mockResolvedValueOnce(false);
    await expect(server('https://api.fake1.maqsam.com/v2/token', { method: 'POST' })).rejects.toThrow('disabled');
    maqsam.enabled = false;
    await expect(permitsMaqsam(new URL('https://api.fake1.maqsam.com/v2/token'), 'POST', approve)).resolves.toBe(false);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { maqsamPortalOrigin, parseMaqsamConnection, resolveMaqsamConnection, validMaqsamOrigin } from './maqsamConnection.js';

const id = '00000000-0000-4000-8000-000000000061';
const stored = { connection_id: id, provider: 'maqsam', status: 'live', api_origin: 'https://api.fake1.maqsam.com', client_id: 'synthetic-id', client_secret: 'synthetic-secret' };

describe('per-company Maqsam connection resolution', () => {
  it('uses a stored Vault-backed connection without consulting legacy credentials', async () => {
    const rpc = vi.fn(async (name: string) => name === 'app_telephony_provider_connection' ? id : stored);
    const connection = await resolveMaqsamConnection(rpc);
    expect(connection).toEqual({ connectionId: id, apiOrigin: stored.api_origin, portalOrigin: 'https://portal.fake1.maqsam.com', clientId: stored.client_id, clientSecret: stored.client_secret, status: 'live' });
    expect(rpc).not.toHaveBeenCalledWith('app_maqsam_legacy_bind', expect.anything());
  });

  it('binds the old environment only when no connection exists', async () => {
    const rpc = vi.fn(async (name: string) => name === 'app_telephony_provider_connection' ? null : name === 'app_maqsam_legacy_bind' ? id : stored);
    await resolveMaqsamConnection(rpc, { origin: 'https://api.fake1.maqsam.com/', clientId: 'synthetic-id', clientSecret: 'synthetic-secret' });
    expect(rpc).toHaveBeenCalledWith('app_maqsam_legacy_bind', { p_origin: stored.api_origin, p_client_id: stored.client_id, p_client_secret: stored.client_secret });
  });

  it('fails closed on missing legacy values, invalid stored origins and identity drift', async () => {
    const noConnection = vi.fn(async () => null);
    await expect(resolveMaqsamConnection(noConnection, { origin: 'https://evil.invalid', clientId: 'id', clientSecret: 'secret' })).rejects.toThrow('incomplete');
    expect(() => parseMaqsamConnection({ ...stored, api_origin: 'https://api.fake1.maqsam.com.evil.invalid' })).toThrow('invalid');
    const drift = vi.fn(async (name: string) => name === 'app_telephony_provider_connection' ? id : { ...stored, connection_id: '00000000-0000-4000-8000-000000000062' });
    await expect(resolveMaqsamConnection(drift)).rejects.toThrow('mismatch');
  });

  it('accepts only the documented account origin shape and derives its matching portal', () => {
    expect(validMaqsamOrigin('https://api.fake1.maqsam.com')).toBe(true);
    for (const origin of ['http://api.fake1.maqsam.com', 'https://api.fake1.maqsam.com:444', 'https://user@api.fake1.maqsam.com', 'https://api.fake1.maqsam.com/path', 'https://api.maqsam.com']) expect(validMaqsamOrigin(origin)).toBe(false);
    expect(maqsamPortalOrigin('https://api.fake1.maqsam.com')).toBe('https://portal.fake1.maqsam.com');
  });
});

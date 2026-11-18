import { describe, expect, it, vi } from 'vitest';
import { fakeDb } from '../adRoutes/fakes';
import { xSend, xList, type XTransport } from './transport';
const account = { accountId: 'known-account', timezone: 'Asia/Riyadh', credentials: { key: 'key', keySecret: 'secret', token: 'token', tokenSecret: 'token-secret' } };
describe('X transport recovery', () => {
  it('persists the provider retry deadline and refuses a second mutation without sending it', async () => {
    const f = fakeDb({ app_ads_rate_limits: [] });
    const transport: XTransport = vi.fn(async () => ({ status: 429, body: { errors: [{ message: 'private body' }] }, retryAt: Date.now() + 60_000 }));
    const options = { enabled: () => true, permit: async () => true, transport };
    await expect(xSend(f.db, account, '/accounts/known-account/campaigns/id', 'PUT', { entity_status: 'ACTIVE' }, options)).rejects.toMatchObject({ code: 'provider_rate_limited', unclear: true });
    await expect(xSend(f.db, account, '/accounts/known-account/campaigns/id', 'PUT', { entity_status: 'ACTIVE' }, options)).rejects.toMatchObject({ code: 'provider_rate_limited', unclear: false });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(f.tables.app_ads_rate_limits![0]!.bucket).toBe('x_ads:known-account');
  });
  it('requires enabled and per-account egress gates before sending credentials', async () => {
    const f = fakeDb({ app_ads_rate_limits: [] }), transport = vi.fn();
    await expect(xSend(f.db, account, '/accounts/known-account/campaigns', 'POST', {}, { enabled: () => false, transport })).rejects.toHaveProperty('code', 'x_ads_disabled');
    await expect(xSend(f.db, account, '/accounts/other-account/campaigns', 'POST', {}, { enabled: () => true, permit: async () => false, transport })).rejects.toHaveProperty('code', 'egress_refused');
    expect(transport).not.toHaveBeenCalled();
  });
  it('keeps uncertain provider errors sanitized and never retries writes automatically', async () => {
    const f = fakeDb({ app_ads_rate_limits: [] }), transport = vi.fn(async () => { throw new Error('private token and body'); });
    await expect(xSend(f.db, account, '/accounts/known-account/campaigns', 'POST', {}, { enabled: () => true, permit: async () => true, transport })).rejects.toMatchObject({ message: 'x_ads_unavailable', unclear: true });
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it('reads all cursor pages and rejects a cyclic cursor', async () => {
    const read = vi.fn(async (cursor?: string) => cursor ? { data: [{ id: 'second' }], next_cursor: null } : { data: [{ id: 'first' }], next_cursor: 'next' });
    expect(await xList(read)).toEqual([{ id: 'first' }, { id: 'second' }]);
    expect(read.mock.calls).toEqual([[undefined], ['next']]);
    await expect(xList(async () => ({ data: [], next_cursor: 'repeated' }))).rejects.toHaveProperty('code', 'x_ads_unavailable');
  });
});

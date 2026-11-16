import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { GoogleTransportRequest } from '../ads/adapters/google.js';
import { managerPauseBody, pauseGoogleCampaignsWithManager } from './managerPause.js';

const CUSTOMER = '123456789012';
const MANAGER = '1234567890';

describe('dedicated Google manager pause', () => {
  it('builds only exact PAUSED status operations for one or more campaigns', () => {
    expect(managerPauseBody(CUSTOMER, ['41', '42'])).toEqual({
      operations: [
        { update: { resourceName: `customers/${CUSTOMER}/campaigns/41`, status: 'PAUSED' }, updateMask: 'status' },
        { update: { resourceName: `customers/${CUSTOMER}/campaigns/42`, status: 'PAUSED' }, updateMask: 'status' },
      ],
    });
    expect(() => managerPauseBody(CUSTOMER, [])).toThrow();
    expect(() => managerPauseBody('123-456-789012', ['41'])).toThrow();
    expect(() => managerPauseBody(CUSTOMER, ['41; DROP'])).toThrow();
  });

  it('passes each exact body to the permit and uses the manager token and explicit login customer', async () => {
    const transport = vi.fn(async (_request: GoogleTransportRequest) => ({ status: 200, body: { results: [] } }));
    const permit = vi.fn(async () => true);
    const resolveManagerAccount = vi.fn(async () => ({
      externalId: CUSTOMER, managerId: MANAGER, token: 'synthetic-manager-token', mode: 'client_owned' as const, managerFallback: true,
    }));
    await expect(pauseGoogleCampaignsWithManager({} as SupabaseClient, 'actor', CUSTOMER, ['41'], {
      transport, permit, resolveManagerAccount,
    })).resolves.toEqual([{ externalId: '41', state: 'confirmed' }]);
    const body = managerPauseBody(CUSTOMER, ['41']);
    expect(permit).toHaveBeenCalledWith(new URL(`https://googleads.googleapis.com/v26/customers/${CUSTOMER}/campaigns:mutate`), 'POST', CUSTOMER, body);
    expect(transport).toHaveBeenCalledWith({
      url: `https://googleads.googleapis.com/v26/customers/${CUSTOMER}/campaigns:mutate`, method: 'POST',
      token: 'synthetic-manager-token', loginCustomerId: MANAGER, body,
    });
  });

  it('continues after failed and unknown outcomes and reports every campaign', async () => {
    const responses = [
      { status: 400, body: { error: { message: 'documented fake refusal' } } },
      { status: 500, body: null },
      { status: 200, body: { results: [] } },
    ];
    const transport = vi.fn(async () => responses.shift()!);
    const results = await pauseGoogleCampaignsWithManager({} as SupabaseClient, 'actor', CUSTOMER, ['41', '42', '43'], {
      transport, permit: async () => true,
      resolveManagerAccount: async () => ({ externalId: CUSTOMER, managerId: MANAGER, token: 'synthetic-manager-token', mode: 'client_owned', managerFallback: true }),
    });
    expect(results.map(result => [result.externalId, result.state])).toEqual([['41', 'failed'], ['42', 'unknown'], ['43', 'confirmed']]);
    expect(transport).toHaveBeenCalledTimes(3);
  });

  it('reports every pause unknown without transport when manager access cannot be confirmed', async () => {
    const transport = vi.fn();
    await expect(pauseGoogleCampaignsWithManager({} as SupabaseClient, 'actor', CUSTOMER, ['41', '42'], {
      transport, resolveManagerAccount: async () => { throw new Error('documented fake revoked manager link'); },
    })).resolves.toEqual([
      { externalId: '41', state: 'unknown', detail: 'Manager access could not be confirmed.' },
      { externalId: '42', state: 'unknown', detail: 'Manager access could not be confirmed.' },
    ]);
    expect(transport).not.toHaveBeenCalled();
  });
});

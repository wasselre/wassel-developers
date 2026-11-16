import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { socialConnectCapability } from '../../../../src/lib/isolation/socialConnect.js';
import { insightsDatabase } from '../../../meta-insights.js';

let originalCapability: typeof socialConnectCapability;
beforeAll(() => {
  originalCapability = structuredClone(socialConnectCapability);
});

beforeEach(() => {
  vi.stubEnv('APP_CONNECT_ENABLED', 'true');
  socialConnectCapability.connectEnabled = false;
  socialConnectCapability.platforms.meta.enabled = false;
  socialConnectCapability.metaAdAccountPickerEnabled = false;
});

const objects = [{ meta_id: '1000001', level: 'campaign' }, { meta_id: '1000002', level: 'adset' }];

function service() {
  const rpc = vi.fn(async () => ({ data: null, error: null }));
  return { svc: { rpc } as never, rpc };
}

afterEach(() => {
  vi.unstubAllEnvs();
  Object.assign(socialConnectCapability, structuredClone(originalCapability));
});

describe('insights import records the ad account of stored objects (B7, BW-12)', () => {
  it('does nothing extra while the picker is off', async () => {
    const { svc, rpc } = service();
    await insightsDatabase(svc, '101').store('lease-1', { objects });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('app_meta_insights_store', { p_lease: 'lease-1', p: { objects } });
  });

  it('tags the stored objects with the account in use while the picker is on', async () => {
    socialConnectCapability.connectEnabled = true;
    socialConnectCapability.platforms.meta.enabled = true;
    socialConnectCapability.metaAdAccountPickerEnabled = true;
    const { svc, rpc } = service();
    await insightsDatabase(svc, '101').store('lease-1', { objects });
    expect(rpc).toHaveBeenLastCalledWith('app_meta_objects_set_account', { p_lease: 'lease-1', p_ad_account: 'act_101', p_ids: ['1000001', '1000002'] });
    rpc.mockClear();
    await insightsDatabase(svc, '101').store('lease-1', { daily: { level: 'ad', rows: [] } });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});

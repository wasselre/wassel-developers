import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiUsage } from './client';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));

import { aiUsageApi } from './client';

const usage = (overrides: Partial<AiUsage> = {}): AiUsage => ({
  features: [{ key: 'client_summary', label_ar: 'ملخص', label_en: 'Summary', state: 'on', paused_reason: null, paused_at: null, retry_at: null, blocked: null, waiting: 2, calls: 0, sar: 0, failed: 0 }],
  ...overrides,
} as AiUsage);

describe('AI usage plan reads after writes', () => {
  beforeEach(() => rpc.mockReset());

  it('rejects a load whose plan read failed', async () => {
    rpc.mockImplementation(async (name: string) => name === 'app_ai_usage'
      ? { data: usage(), error: null }
      : { data: null, error: { message: 'synthetic plan-read failure' } });
    await expect(aiUsageApi.load(null)).rejects.toThrow('synthetic plan-read failure');
  });

  it('accepts writes and retains the last successful plan data when the companion read fails', async () => {
    rpc.mockImplementation(async (name: string) => {
      if (name === 'app_ai_usage') return { data: usage(), error: null };
      if (name === 'app_ai_features_in_plan') return { data: [{ key: 'client_summary', in_plan: false, shown: false }], error: null };
      return { data: null, error: { message: `Unexpected RPC ${name}` } };
    });
    const loaded = await aiUsageApi.load(null);
    expect(loaded.features[0]).toMatchObject({ in_plan: false, shown: false });

    for (const write of ['app_ai_feature_set', 'app_ai_settings_save'] as const) {
      rpc.mockImplementation(async (name: string) => {
        if (name === write) return { data: usage({ used_sar: 12 }), error: null };
        if (name === 'app_ai_features_in_plan') return { data: null, error: { message: 'raw companion-read diagnostics' } };
        return { data: null, error: { message: `Unexpected RPC ${name}` } };
      });
      const saved = write === 'app_ai_feature_set'
        ? await aiUsageApi.setFeature('client_summary', false)
        : await aiUsageApi.saveSettings(null, [80], [], 1);
      expect(saved.used_sar).toBe(12);
      expect(saved.features[0]).toMatchObject({ in_plan: false, shown: false });
    }
  });

  it('merges newly read plan data into an accepted write', async () => {
    rpc.mockImplementation(async (name: string) => {
      if (name === 'app_ai_feature_set') return { data: usage(), error: null };
      if (name === 'app_ai_features_in_plan') return { data: [{ key: 'client_summary', in_plan: true, shown: false }], error: null };
      return { data: null, error: { message: `Unexpected RPC ${name}` } };
    });
    const saved = await aiUsageApi.setFeature('client_summary', true);
    expect(saved.features[0]).toMatchObject({ in_plan: true, shown: false });
  });

  it('keeps the old behavior while the plan RPC is not installed', async () => {
    rpc.mockImplementation(async (name: string) => name === 'app_ai_usage'
      ? { data: usage(), error: null }
      : { data: null, error: { code: 'PGRST202', message: 'Could not find app_ai_features_in_plan' } });
    const loaded = await aiUsageApi.load(null);
    expect(loaded.features[0]?.in_plan).toBeUndefined();
    expect(loaded.features[0]?.shown).toBeUndefined();
  });

  it('reads only the billing mode and retains postpaid behavior with an older database', async () => {
    rpc.mockResolvedValue({ data: 'wallet', error: null });
    await expect(aiUsageApi.billingMode()).resolves.toBe('wallet');
    expect(rpc).toHaveBeenCalledWith('app_ai_billing_mode', {});
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find app_ai_billing_mode' } });
    await expect(aiUsageApi.billingMode()).resolves.toBe('ai_postpaid');
    rpc.mockResolvedValue({ data: null, error: { message: 'synthetic mode-read failure' } });
    await expect(aiUsageApi.billingMode()).rejects.toThrow('synthetic mode-read failure');
  });
});

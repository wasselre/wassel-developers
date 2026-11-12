import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModuleRow } from '../../../../src/lib/modules/state.js';
import { __setModuleReaderForTests } from '../../modules.js';
import type { BundleProvider } from './bundle.js';
import { getSocialAdapter, SOCIAL_PUBLISHING_MODULE, SocialModuleNotInPlan } from './registry.js';
import type { SocialAdapterContext, SocialPost } from './types.js';

const post: SocialPost = { referenceKey: 'app-ig-1', scheduledAt: '2027-01-01T00:00:00.000Z', caption: 'Caption', placement: 'feed', media: [] };
const ctx: SocialAdapterContext = { referenceKey: 'app-ig-1' };
const refused = vi.fn(async () => ({ ok: false as const, status: 403 as const, code: 'MODULE_NOT_IN_PLAN' as const }));
const allowed = vi.fn(async () => ({ ok: true as const }));

function row(key: string, entitled: boolean): ModuleRow {
  return { key, kind: 'service', workspace_kind: null, name_en: key, name_ar: key, always_on: false, entitled, source: 'edition', paid_until: null, on: entitled };
}

describe('organic publishing module gate', () => {
  afterEach(() => {
    vi.clearAllMocks();
    __setModuleReaderForTests(null);
  });

  it('refuses prepare, publish and metrics before any provider call while social_publishing is off', async () => {
    const provider = new Proxy({}, { get: () => { throw new Error('provider must not be called'); } }) as unknown as BundleProvider;
    const adapter = getSocialAdapter('instagram', { bundleProvider: provider, moduleGate: refused });
    await expect(adapter.prepare!(post, ctx)).rejects.toBeInstanceOf(SocialModuleNotInPlan);
    await expect(adapter.publish(post, ctx)).rejects.toMatchObject({ code: 'MODULE_NOT_IN_PLAN' });
    await expect(adapter.metrics('external-id', ctx)).rejects.toMatchObject({ code: 'MODULE_NOT_IN_PLAN' });
    expect(refused).toHaveBeenCalledWith(SOCIAL_PUBLISHING_MODULE);
  });

  it('uses the company plan by default: an off module refuses, an entitled one passes to the adapter', async () => {
    __setModuleReaderForTests(async () => [row('social_publishing', false)]);
    await expect(getSocialAdapter('linkedin').publish(post, ctx)).rejects.toMatchObject({ code: 'MODULE_NOT_IN_PLAN' });

    __setModuleReaderForTests(async () => [row('social_publishing', true)]);
    // LinkedIn is unselected, so an allowed call reaches the disabled adapter, not the gate.
    await expect(getSocialAdapter('linkedin').publish(post, ctx)).rejects.toMatchObject({ code: 'ADAPTER_NOT_ENABLED' });
  });

  it('keeps status and cancel open so posts sent earlier can be settled or stopped', async () => {
    const adapter = getSocialAdapter('linkedin', { moduleGate: refused });
    await expect(adapter.status('external-id', ctx)).rejects.toMatchObject({ code: 'ADAPTER_NOT_ENABLED' });
    await expect(adapter.cancel('external-id', ctx)).rejects.toMatchObject({ code: 'ADAPTER_NOT_ENABLED' });
    expect(refused).not.toHaveBeenCalled();
  });

  it('passes through to the adapter when the module is on', async () => {
    // X is unselected, so the allowed call reaches its disabled adapter rather than stopping at the gate.
    const adapter = getSocialAdapter('x', { moduleGate: allowed });
    await expect(adapter.prepare!(post, ctx)).rejects.toMatchObject({ code: 'ADAPTER_NOT_ENABLED' });
    expect(allowed).toHaveBeenCalledWith('social_publishing');
  });
});

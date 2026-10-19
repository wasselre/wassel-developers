import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// A minimal stand-in for the app store: bootReadiness reads `initialized`,
// `models` and `bootPendingModelIds`.
vi.mock('@/stores/appStore', async () => {
  const { create } = await import('zustand');
  const useAppStore = create(() => ({
    initialized: false,
    models: [] as { id: string; name: string }[],
    bootPendingModelIds: [] as string[],
  }));
  return { useAppStore };
});

import { useAppStore } from '@/stores/appStore';
import { modelIdsLanding, modelIdsPending, modelsPending, whenModelIdsLanded, whenModelIdsReady, whenModelsReady } from '@/lib/bootReadiness';

const models = [
  { id: 'm-options', name: 'client_property_options' },
  { id: 'm-clients', name: 'clients' },
  { id: 'm-units', name: 'units' },
] as never;

function setStore(state: { initialized?: boolean; bootPendingModelIds?: string[] }) {
  useAppStore.setState({ models, initialized: true, bootPendingModelIds: [], ...state } as never);
}

describe('modelsPending', () => {
  beforeEach(() => setStore({}));

  it('is pending before the store is initialized', () => {
    setStore({ initialized: false });
    expect(modelsPending(['clients'])).toBe(true);
  });

  it('is ready once initialized with nothing pending', () => {
    expect(modelsPending(['client_property_options'])).toBe(false);
  });

  it('is pending only for the named models that are still loading', () => {
    setStore({ bootPendingModelIds: ['m-options'] });
    expect(modelsPending(['client_property_options'])).toBe(true);
    expect(modelsPending(['clients', 'client_property_options'])).toBe(true);
    expect(modelsPending(['clients'])).toBe(false);
  });

  it('treats a model that does not exist as ready (nothing to wait for)', () => {
    setStore({ bootPendingModelIds: ['m-options'] });
    expect(modelsPending(['chat_templates'])).toBe(false);
  });

  it('works by model id too', () => {
    setStore({ bootPendingModelIds: ['m-units'] });
    expect(modelIdsPending(['m-units'])).toBe(true);
    expect(modelIdsPending(['m-clients'])).toBe(false);
  });
});

describe('whenModelsReady', () => {
  beforeEach(() => setStore({}));
  afterEach(() => vi.restoreAllMocks());

  it('resolves true at once when the models have landed', async () => {
    await expect(whenModelsReady(['client_property_options'])).resolves.toBe(true);
  });

  it('waits until the pending models land — another model landing does not release it', async () => {
    setStore({ bootPendingModelIds: ['m-options', 'm-units'] });
    let settled: boolean | null = null;
    const p = whenModelsReady(['client_property_options']).then((ok) => { settled = ok; });
    useAppStore.setState({ bootPendingModelIds: ['m-options'] } as never);
    await Promise.resolve();
    expect(settled).toBeNull();
    useAppStore.setState({ bootPendingModelIds: [] } as never);
    await p;
    expect(settled).toBe(true);
  });

  it('waits for initialization too', async () => {
    setStore({ initialized: false });
    const p = whenModelsReady(['clients']);
    useAppStore.setState({ initialized: true } as never);
    await expect(p).resolves.toBe(true);
  });

  it('gives up with false (and says so) when the models never land', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    setStore({ bootPendingModelIds: ['m-options'] });
    await expect(whenModelsReady(['client_property_options'], 10)).resolves.toBe(false);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('client_property_options still not loaded'));
  });

  it('by id', async () => {
    setStore({ bootPendingModelIds: ['m-units'] });
    const p = whenModelIdsReady(['m-units']);
    useAppStore.setState({ bootPendingModelIds: [] } as never);
    await expect(p).resolves.toBe(true);
  });
});

describe('the save path (modelIdsLanding / whenModelIdsLanded)', () => {
  it('does not wait for initialization, only for models still landing', async () => {
    setStore({ initialized: false, bootPendingModelIds: [] });
    expect(modelIdsLanding(['m-clients'])).toBe(false);
    await expect(whenModelIdsLanded(['m-clients'])).resolves.toBe(true);
  });

  it('waits while a model the save reads is still landing', async () => {
    setStore({ bootPendingModelIds: ['m-options'] });
    expect(modelIdsLanding(['m-options'])).toBe(true);
    const p = whenModelIdsLanded(['m-options']);
    useAppStore.setState({ bootPendingModelIds: [] } as never);
    await expect(p).resolves.toBe(true);
  });
});

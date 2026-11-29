import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { MetaCampaignDraft } from '@/lib/metaConnection/drafts';

const request = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('@/lib/metaConnection/client', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/metaConnection/client')>(),
  metaCampaignRequest: request.fn,
}));
vi.mock('./StudioWorkspace', async (importOriginal) => ({
  ...await importOriginal<typeof import('./StudioWorkspace')>(),
  useStudio: () => ({ ar: false, text: (_a: string, e: string) => e, reload: vi.fn(async () => undefined) }),
}));

import { StudioMetaCampaign } from './StudioMetaCampaign';

const draft = (state: MetaCampaignDraft['state']): MetaCampaignDraft => ({
  campaignId: 'c', state, advertisingEnabled: false,
  ...(state === 'created' ? { metaId: '52579345736752', metaUrl: 'https://adsmanager.facebook.com/adsmanager/manage/campaigns' } : {}),
});

let tree: ReactTestRenderer | undefined;
afterEach(() => { if (tree) act(() => tree!.unmount()); tree = undefined; request.fn.mockReset(); });
async function render(onCreated: (created: boolean) => void) {
  await act(async () => { tree = create(<StudioMetaCampaign campaignId="c" onCreated={onCreated} />); });
  await act(async () => { await Promise.resolve(); });
  return tree!;
}

// The page's top label follows this box: on C-156 (TEST, 28 Nov) the box read "Created · paused" while the
// label still said "Not in Meta", because the app links the campaign only when the ad plan is saved.
describe('the Meta campaign box tells the page whether the paused campaign exists', () => {
  it('reports a created campaign once the check settles', async () => {
    request.fn.mockResolvedValue(draft('created'));
    const onCreated = vi.fn();
    await render(onCreated);
    expect(onCreated).toHaveBeenLastCalledWith(true, 'c');
    expect(onCreated).not.toHaveBeenCalledWith(false, expect.anything());
  });

  it('reports not created, and not created when the check fails', async () => {
    request.fn.mockResolvedValue(draft('not_created'));
    const first = vi.fn();
    await render(first);
    expect(first).toHaveBeenLastCalledWith(false, 'c');
    act(() => tree!.unmount()); tree = undefined;
    request.fn.mockRejectedValue(new Error('offline'));
    const second = vi.fn();
    await render(second);
    expect(second).toHaveBeenLastCalledWith(false, 'c');
  });
});

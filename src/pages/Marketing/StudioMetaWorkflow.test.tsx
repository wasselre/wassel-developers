import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { workflowSteps, type WorkflowPlan, type WorkflowReceipt, type WorkflowView } from '@/lib/metaConnection/workflow';
import { MetaWorkflowPanel, type WorkflowApi } from './StudioMetaWorkflow';

const campaignId = '00000000-0000-4000-8000-000000000154';
const plan: WorkflowPlan = {
  campaignId, campaignName: 'C-154', metaCampaignId: '120200000000000154', objective: 'traffic',
  settings: { lifetimeBudget: 300, endsAt: '2099-01-01T00:00:00.000Z', country: 'SA', destination: 'website', url: 'https://example.com/', policyReviewed: true, variants: ['feed'] },
  content: [{ id: 'content-1', title: 'Approved design', revision: 1, caption: 'Approved caption', approval: {}, media: { feed: [], vertical: [] } }],
};
const steps = workflowSteps(plan);
/** Every step created, except the ad: Meta rejected it (code 100, as C-154 before the card was added). */
const rejectedAd = (): WorkflowView => ({ plan, advertisingEnabled: false, steps: steps.map((step): WorkflowReceipt => step.kind === 'ad'
  ? { ...step, state: 'rejected', reason: 'meta_error_100_1359188', checkedAt: '2026-11-28T09:00:00.000Z' }
  : { ...step, state: 'created', providerId: `9${steps.indexOf(step)}` }) });
const allCreated = (): WorkflowView => ({ plan, advertisingEnabled: false, steps: steps.map((step): WorkflowReceipt => ({ ...step, state: 'created', providerId: `9${steps.indexOf(step)}` })) });

function fakeApi(first: WorkflowView, afterRun: WorkflowView = allCreated()): WorkflowApi & { run: ReturnType<typeof vi.fn> } {
  return {
    load: vi.fn(async () => structuredClone(first)),
    prepare: vi.fn(async () => { throw new Error('not in this test'); }),
    run: vi.fn(async () => structuredClone(afterRun)),
    options: vi.fn(async () => ({ forms: [], cities: [] })),
  } as unknown as WorkflowApi & { run: ReturnType<typeof vi.fn> };
}

let tree: ReactTestRenderer | undefined;
afterEach(() => { if (tree) act(() => tree!.unmount()); tree = undefined; });

async function render(view: WorkflowView, { linked, ar = false, afterRun }: { linked: boolean; ar?: boolean; afterRun?: WorkflowView }) {
  const api = fakeApi(view, afterRun);
  await act(async () => {
    tree = create(<MetaWorkflowPanel campaignId={campaignId} objective="traffic" lifetimeBudget={300} destination="website" url="https://example.com/"
      items={[{ id: 'content-1', title: 'Approved design', approved: true }]} ar={ar} api={api} linked={linked} />);
  });
  return { tree: tree!, api };
}
const textOf = (node: ReactTestInstance): string => node.children.map((child) => typeof child === 'string' ? child : textOf(child)).join('');
const buttons = (t: ReactTestRenderer) => t.root.findAllByType('button').map(textOf);

describe('Meta ad steps on a campaign already linked in Meta', () => {
  it('keeps a rejected step retryable, with the plan read-only', async () => {
    const { tree, api } = await render(rejectedAd(), { linked: true });
    expect(buttons(tree)).toContain('Retry');
    expect(buttons(tree)).not.toContain('Edit plan');
    expect(buttons(tree)).not.toContain('Add approved content');
    expect(textOf(tree.root)).toContain('Some ad steps are not finished. Retry or recheck them here; the plan is read-only.');
    expect(textOf(tree.root)).toContain('Rejected by Meta');
    // 100/1359188 (C-154: the ad account had no payment method yet) says so, never "permissions".
    expect(textOf(tree.root)).toContain('Add a payment method to the ad account in Meta, then retry.');
    expect(textOf(tree.root)).not.toContain('Review Page and ad-account permissions.');
    // Nothing is waiting to be created, so there is no 'Create all ads' to press; Retry is the way forward.
    expect(buttons(tree)).not.toContain('Create all ads as paused');
    const retry = tree.root.findAllByType('button').find((button) => textOf(button) === 'Retry')!;
    await act(async () => { retry.props.onClick(); });
    // The retry is the same request again (rejected → retried), and the result stays on screen.
    expect(api.run).toHaveBeenCalledWith(campaignId, steps.find((step) => step.kind === 'ad')!.key, true);
    expect(textOf(tree.root)).toContain('All ad sets, creatives and ads are created and verified.');
  });

  it('keeps a rejected creative retryable without a dead "Create all" while its ad waits (C-153)', async () => {
    const creativeRejected: WorkflowView = { plan, advertisingEnabled: false, steps: steps.map((step): WorkflowReceipt => step.kind === 'creative'
      ? { ...step, state: 'rejected', reason: 'meta_error_100_1885183' }
      : step.kind === 'ad' ? { ...step, state: 'pending' } : { ...step, state: 'created', providerId: `9${steps.indexOf(step)}` }) };
    const { tree } = await render(creativeRejected, { linked: true });
    expect(buttons(tree)).toContain('Retry');
    // The ad depends on the rejected creative: "Create all" would send nothing, so it is not offered.
    expect(buttons(tree)).not.toContain('Create all ads as paused');
    expect(textOf(tree.root)).toContain('The Meta app is in development mode; the creative can be created once the app is live.');
  });

  it('names other refusals by Meta\u2019s code: 100 settings or creative, 10 and 200 permissions', async () => {
    for (const [reason, words] of [
      ['meta_error_100_33', 'Meta rejected the settings or creative; review them before retrying.'],
      ['meta_error_10_0', 'Review Page and ad-account permissions.'],
      ['meta_error_200_0', 'Review Page and ad-account permissions.'],
      ['meta_error_190_0', 'Recheck the Meta connection.'],
    ] as const) {
      const view: WorkflowView = { plan, advertisingEnabled: false, steps: steps.map((step): WorkflowReceipt => step.kind === 'ad'
        ? { ...step, state: 'rejected', reason } : { ...step, state: 'created' }) };
      const rendered = await render(view, { linked: true });
      expect(textOf(rendered.tree.root)).toContain(words);
      act(() => rendered.tree.unmount()); tree = undefined;
    }
  });

  it('offers to try again when the paused ad steps could not be read', async () => {
    const api = fakeApi(rejectedAd());
    api.load = vi.fn().mockRejectedValueOnce(new Error('network down')).mockResolvedValueOnce(rejectedAd()) as unknown as WorkflowApi['load'];
    await act(async () => {
      tree = create(<MetaWorkflowPanel campaignId={campaignId} objective="traffic" lifetimeBudget={300} destination="website" url="https://example.com/"
        items={[]} ar={false} api={api} linked />);
    });
    expect(textOf(tree!.root)).toContain('The paused ad steps could not be read.');
    const retry = tree!.root.findAllByType('button').find((button) => textOf(button) === 'Try again')!;
    await act(async () => { retry.props.onClick(); });
    expect(buttons(tree!)).toContain('Retry');
  });

  it('says the same in Arabic', async () => {
    const { tree } = await render(rejectedAd(), { linked: true, ar: true });
    expect(textOf(tree.root)).toContain('بعض خطوات الإعلانات لم تكتمل. أعد المحاولة أو أعد الفحص هنا؛ الخطة للقراءة فقط.');
    expect(buttons(tree)).toContain('إعادة المحاولة');
    expect(buttons(tree)).not.toContain('تعديل الخطة');
  });

  it('shows pending steps too, so ads never created can still be created paused', async () => {
    const pending: WorkflowView = { plan, advertisingEnabled: false, steps: steps.map((step): WorkflowReceipt => ({ ...step, state: 'pending' })) };
    const { tree } = await render(pending, { linked: true });
    expect(buttons(tree)).toContain('Create all ads as paused');
    expect(buttons(tree)).not.toContain('Edit plan');
  });

  it('draws nothing once every step is verified, or when there is no plan to finish', async () => {
    expect((await render(allCreated(), { linked: true })).tree.toJSON()).toBeNull();
    act(() => tree!.unmount()); tree = undefined;
    expect((await render({ plan: null, steps: [], advertisingEnabled: false }, { linked: true })).tree.toJSON()).toBeNull();
  });

  it('keeps the unlinked set-up unchanged: a finished plan can still take more approved content', async () => {
    const { tree } = await render(allCreated(), { linked: false });
    expect(buttons(tree)).toContain('Add approved content');
    expect(textOf(tree.root)).not.toContain('the plan is read-only');
  });
});

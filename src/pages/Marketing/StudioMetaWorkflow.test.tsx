import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { workflowSteps, type WorkflowPlan, type WorkflowReceipt, type WorkflowView } from '@/lib/metaConnection/workflow';
import { useAppStore } from '@/stores/appStore';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { MetaWorkflowPanel, type ShownAd, type WorkflowApi } from './StudioMetaWorkflow';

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
// The kit's fields ask for the screen's width.
beforeEach(() => { vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), setTimeout, clearTimeout }); });
afterEach(() => { if (tree) act(() => tree!.unmount()); tree = undefined; vi.unstubAllGlobals(); });

async function render(view: WorkflowView, { linked, ar = false, afterRun, running }: { linked: boolean; ar?: boolean; afterRun?: WorkflowView; running?: boolean }) {
  const api = fakeApi(view, afterRun);
  await act(async () => {
    tree = create(<MetaWorkflowPanel campaignId={campaignId} objective="traffic" lifetimeBudget={300} destination="website" url="https://example.com/"
      items={[{ id: 'content-1', title: 'Approved design', approved: true }]} ar={ar} api={api} linked={linked} running={running} />);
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

const noPlan: WorkflowView = { plan: null, steps: [], advertisingEnabled: false };
const fileId = '00000000-0000-4000-8000-000000000900';
const withFile = (): WorkflowView => {
  const planned = { ...plan, settings: { ...plan.settings, lifetimeBudget: 99.9, endsAt: '2099-02-03T11:37:00.000Z' }, content: [{ ...plan.content[0]!, media: { vertical: [], feed: [
    { fileId, assetId: 'a', bucket: 'b', path: 'p', mime: 'image/png', bytes: 1048576, width: 1080, height: 1350, sha256: 's', kind: 'image' as const, warnings: ['Review legibility and feed cropping.', 'A new warning.'] }] } }] };
  return { plan: planned, advertisingEnabled: false, steps: workflowSteps(planned).map((step): WorkflowReceipt => ({ ...step, state: 'pending' })) };
};
async function setup(first: WorkflowView, extra: { waiting?: boolean; onShow?: (ad: ShownAd) => void; preview?: WorkflowApi['preview'] } = {}) {
  useAppStore.setState({ language: 'en' });
  const api = { ...fakeApi(first), prepare: vi.fn(async () => structuredClone(withFile())), preview: extra.preview } as unknown as WorkflowApi & { prepare: ReturnType<typeof vi.fn> };
  await act(async () => {
    tree = create(<MetaWorkflowPanel campaignId={campaignId} objective="traffic" lifetimeBudget={300} destination="website" url="https://example.com/"
      items={[{ id: 'content-1', title: 'Approved design', approved: true, caption: 'Approved caption' }, { id: 'content-2', title: 'Draft', approved: false }]} ar={false} api={api} waiting={extra.waiting} onShow={extra.onShow} />);
  });
  return { tree: tree!, api };
}
const button = (t: ReactTestRenderer, name: string) => t.root.findAllByType('button').find((node) => textOf(node) === name)!;
const press = (t: ReactTestRenderer, name: string) => act(async () => { button(t, name).props.onClick({ preventDefault() {} }); });
const tick = (t: ReactTestRenderer, words: RegExp) => t.root.findAllByType('label').find((node) => words.test(textOf(node)))!.findByType('input');
const type = (t: ReactTestRenderer, kind: string, value: string) => act(async () => { t.root.findAllByType('input').find((node) => node.props.type === kind)!.props.onChange({ target: { value } }); });
const mains = (t: ReactTestRenderer) => t.root.findAllByType('button').filter((node) => node.props['data-tone'] === 'main').map(textOf);
const CONSENT = /^I reviewed offer accuracy, image\/music rights, captions, destination links, safe areas and nondiscriminatory housing content\/targeting\.$/;

describe('The ad plan form sends exactly what the person entered', () => {
  it('keeps cents, the minute of the end date, the destination and the link', async () => {
    const { tree, api } = await setup(noPlan);
    await type(tree, 'number', '12.0');
    // The box keeps «12.0» on the way to 12.05; it is never rewritten while typing.
    expect(tree.root.findAllByType('input').find((node) => node.props.type === 'number')!.props).toMatchObject({ value: '12.0', min: 40, step: '0.01' });
    await type(tree, 'number', '12.05');
    await act(async () => { (tree.root.findByType(DateTimePicker).props.onChange as (value: string) => void)('2099-02-03T14:37'); });
    await act(async () => { tree.root.findAllByProps({ role: 'radio' }).find((node) => node.type === 'button' && textOf(node) === 'WhatsApp')!.props.onClick(); });
    await type(tree, 'url', 'https://example.com/a?b=1');
    await act(async () => { tick(tree, /^Approved design/).props.onChange({ target: { checked: true } }); });
    await act(async () => { tick(tree, CONSENT).props.onChange({ target: { checked: true } }); });
    await press(tree, 'Check files and prepare ads');
    expect(api.prepare).toHaveBeenCalledWith(campaignId, { lifetimeBudget: 12.05, endsAt: new Date('2099-02-03T14:37').toISOString(), country: 'SA', destination: 'whatsapp', url: 'https://example.com/a?b=1', policyReviewed: true }, ['content-1'], '');
  });

  it('sends an emptied budget as 0, as before, and refuses a date that has passed', async () => {
    const { tree, api } = await setup(noPlan);
    await type(tree, 'number', '');
    await act(async () => { tick(tree, /^Approved design/).props.onChange({ target: { checked: true } }); });
    await act(async () => { tick(tree, CONSENT).props.onChange({ target: { checked: true } }); });
    const endsAt = tree.root.findByType(DateTimePicker).props.value as string;
    await act(async () => { (tree.root.findByType(DateTimePicker).props.onChange as (value: string) => void)('2020-01-01T10:00'); });
    expect(button(tree, 'Check files and prepare ads').props.disabled).toBe(true);
    expect(textOf(tree.root)).toContain('Choose an end date in the future.');
    await act(async () => { (tree.root.findByType(DateTimePicker).props.onChange as (value: string) => void)(endsAt); });
    await press(tree, 'Check files and prepare ads');
    expect(api.prepare.mock.calls[0]![1]).toMatchObject({ lifetimeBudget: 0 });
  });

  it('never ticks the review for the person, and clears it when the plan is edited', async () => {
    const { tree } = await setup(noPlan);
    expect(tick(tree, CONSENT).props).toMatchObject({ checked: false, disabled: false });
    expect(tick(tree, /^Draft — needs approval$|^Draft  — needs approval$/).props.disabled).toBe(true);
    act(() => tree.unmount());
    const planned = await setup(withFile());
    await press(planned.tree, 'Edit plan');
    expect(tick(planned.tree, CONSENT).props.checked).toBe(false);
    expect(planned.tree.root.findAllByType('input').find((node) => node.props.type === 'number')!.props.value).toBe('99.9');
    expect(planned.tree.root.findByType(DateTimePicker).props.value).toBe(new Date(Date.parse('2099-02-03T11:37:00.000Z') - new Date('2099-02-03T11:37:00.000Z').getTimezoneOffset() * 60_000).toISOString().slice(0, 16));
  });
});

describe('One filled main button, and the approved export', () => {
  it('has no main button while the campaign is not in Meta yet, and one at each step after', async () => {
    expect(mains((await setup(noPlan, { waiting: true })).tree)).toEqual([]);
    act(() => tree!.unmount());
    const { tree: planned } = await setup(withFile());
    expect(mains(planned)).toEqual(['Create all ads as paused']);
    await press(planned, 'Create all ads as paused');
    expect(mains(planned)).toEqual(['Confirm creation without activation']);
    expect(textOf(planned.root)).toContain('Approved media will be uploaded to the connected ad account. Planned budgets are saved; campaigns, ad sets and ads stay PAUSED.');
  });

  it('loads the approved file only when pressed, and shows it with the approved caption and no headline or button', async () => {
    const preview = vi.fn(async () => 'data:image/png,sample'), onShow = vi.fn();
    const beside = await setup(withFile(), { preview, onShow });
    expect(onShow).toHaveBeenCalledWith({ contentId: 'content-1', caption: 'Approved caption', planned: true });
    expect(preview).not.toHaveBeenCalled();
    await press(beside.tree, 'Review approved export');
    expect(preview).toHaveBeenCalledWith(fileId);
    expect(onShow).toHaveBeenLastCalledWith({ contentId: 'content-1', caption: 'Approved caption', planned: true, format: '4:5', fileId, media: { type: 'image', url: 'data:image/png,sample', alt: 'Approved export: Approved design' } });
    act(() => beside.tree.unmount());
    // With no device beside the steps (a linked campaign, a phone) it opens under its button.
    const alone = await setup(withFile(), { preview });
    expect(alone.tree.root.findAllByType('img')).toHaveLength(0);
    await press(alone.tree, 'Review approved export');
    const device = alone.tree.root.findByType('figure');
    expect(device.findByType('img').props.src).toBe('data:image/png,sample');
    expect(textOf(device)).toContain('Approved caption');
    expect(textOf(device)).not.toMatch(/Learn more|Sign up|[0-9]+ likes|[0-9]+ comments/);
    expect(textOf(device).replaceAll('Approved export: Approved design', '')).not.toContain('Approved design');
  });
});

describe('The file check’s warnings on an Arabic page', () => {
  it('says the known ones in Arabic and an unknown one unchanged', async () => {
    const english = await setup(withFile());
    expect(textOf(english.tree.root)).toContain('Review legibility and feed cropping. A new warning.');
    act(() => english.tree.unmount());
    const { tree } = await render(withFile(), { linked: false, ar: true });
    expect(textOf(tree.root)).toContain('راجع وضوح النص وقصّ الصورة في الفيد. A new warning.');
  });
});

describe('What the ad steps say about pausing', () => {
  it('speaks only of the unfinished ads while the campaign is on at Meta', async () => {
    const { tree } = await render(rejectedAd(), { linked: true, running: true });
    const words = textOf(tree.root);
    expect(words).toContain('Unfinished ads are paused');
    expect(words).toContain('Unfinished ads stay paused and spend nothing until someone turns them on.');
    expect(words).not.toMatch(/Paused · no spending|Spending stays off/);
    const retry = tree.root.findAllByType('button').find((button) => textOf(button) === 'Retry')!;
    await act(async () => { retry.props.onClick(); });
    expect(textOf(tree.root)).toContain('All ad sets, creatives and ads are created and verified.');
    expect(textOf(tree.root)).not.toMatch(/remain paused|Unfinished ads/);
  });

  it('says to pause a running campaign before its steps are retried, and only then', async () => {
    const paused = 'Some ad steps are not finished. Retry or recheck them here; the plan is read-only.';
    const first = 'Some ad steps are not finished. Pause the campaign first, then retry or recheck them here; the plan is read-only.';
    const on = await render(rejectedAd(), { linked: true, running: true });
    expect(textOf(on.tree.root)).toContain(first);
    expect(buttons(on.tree)).toContain('Retry');
    act(() => on.tree.unmount());
    const arabic = await render(rejectedAd(), { linked: true, running: true, ar: true });
    expect(textOf(arabic.tree.root)).toContain('أوقف الحملة أولاً، ثم أعد المحاولة أو أعد الفحص هنا؛ الخطة للقراءة فقط.');
    act(() => arabic.tree.unmount());
    const off = await render(rejectedAd(), { linked: true });
    expect(textOf(off.tree.root)).toContain(paused);
    expect(textOf(off.tree.root)).not.toContain('Pause the campaign first');
  });

  it('keeps Meta’s reviewed words, with the budget as the page writes money, while nothing runs', async () => {
    for (const linked of [true, false]) {
      const { tree } = await render(withFile(), { linked });
      const words = textOf(tree.root).replace(/\s/g, ' ');
      expect(words).toContain('Paused · no spending');
      expect(words).toMatch(/Planned lifetime budget: SAR 99\.90 · Ends: .+ · Spending stays off\./);
      act(() => tree.unmount());
    }
    expect(textOf((await render(allCreated(), { linked: false })).tree.root)).toContain('Campaigns, ad sets and ads remain paused; spending is disabled.');
  });

  it('tells the preview whether the files are checked: yes with a plan, not for a ticked content or while editing', async () => {
    const onShow = vi.fn();
    const fresh = await setup(noPlan, { onShow });
    await act(async () => { tick(fresh.tree, /^Approved design/).props.onChange({ target: { checked: true } }); });
    expect(onShow.mock.lastCall![0].planned).toBeFalsy();
    act(() => fresh.tree.unmount());
    const { tree } = await setup(withFile(), { onShow });
    expect(onShow.mock.lastCall![0].planned).toBe(true);
    await press(tree, 'Edit plan');
    expect(onShow.mock.lastCall![0].planned).toBe(false);
    await press(tree, 'Cancel');
    expect(onShow.mock.lastCall![0].planned).toBe(true);
  });
});

it('on a phone shows the opened file under its button and in the page\'s device alike', async () => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }), setTimeout, clearTimeout });
  const onShow = vi.fn();
  const { tree } = await setup(withFile(), { preview: async () => 'data:image/png,sample', onShow });
  await press(tree, 'Review approved export');
  expect(tree.root.findByType('figure').findByType('img').props.src).toBe('data:image/png,sample');
  expect(onShow.mock.lastCall![0].media.url).toBe('data:image/png,sample');
});

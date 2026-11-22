import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PickerTrigger } from '@/components/ui/standard/PickerPanel';
import type { TikTokCreatorOptions } from '@/lib/marketingOS/instagram';

vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }) }));
vi.mock('../StudioWorkspace', () => ({ useStudio: () => ({ text: (arabic: string) => arabic, ar: true }) }));

import { TikTokPostingScreen, type TikTokPostSettings } from './TikTokPostingScreen';

const profile = { connectionId: '00000000-0000-4000-8000-000000000001', externalId: 'creator_synthetic', displayName: 'Stored name' };
const creator: TikTokCreatorOptions = {
  creatorUsername: 'synthetic_creator', creatorNickname: 'Fresh creator nickname',
  privacyLevelOptions: ['PUBLIC_TO_EVERYONE', 'FOLLOWER_OF_CREATOR', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'],
  commentDisabled: false, duetDisabled: false, stitchDisabled: true, maxVideoPostDurationSec: 300,
};
const privateCreator: TikTokCreatorOptions = { ...creator, privacyLevelOptions: ['FOLLOWER_OF_CREATOR', 'SELF_ONLY'] };
const nodeText = (node: ReactTestInstance): string => node.children.map(child => typeof child === 'string' ? child : nodeText(child)).join('');

let renderer: ReactTestRenderer | undefined;
beforeEach(() => {
  vi.stubGlobal('window', {
    ...globalThis,
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
});
afterEach(() => {
  if (renderer) act(() => renderer?.unmount());
  renderer = undefined;
  vi.unstubAllGlobals();
});

async function render(auditPassed: boolean, loadCreator = vi.fn(async () => creator)) {
  const onChange = vi.fn<(settings: TikTokPostSettings) => void>();
  const focused = vi.fn();
  const element = (currentProfile = profile) => <TikTokPostingScreen profile={currentProfile} loadCreator={loadCreator} auditPassed={auditPassed} onChange={onChange} />;
  await act(async () => {
    renderer = create(element(), {
      createNodeMock: node => node.props.role === 'option' ? { focus: () => focused(node.props.children[0].props.children) } : null,
    });
  });
  const view = renderer!;
  const button = (label: string) => view.root.findAllByType('button').find(node => nodeText(node).includes(label));
  const checkbox = (label: string) => view.root.findAllByType('label').find(node => nodeText(node).includes(label))!.findByType('input');
  const picker = () => view.root.findByType(PickerTrigger);
  const options = () => view.root.findAllByProps({ role: 'option' });
  const choose = async (label: string) => {
    await act(async () => { picker().props.onClick(); });
    await act(async () => { options().find(node => nodeText(node) === label)!.props.onClick(); });
  };
  return { view, element, onChange, loadCreator, focused, button, checkbox, picker, options, choose,
    last: () => onChange.mock.lastCall?.[0], text: () => JSON.stringify(view.toJSON()) };
}

function pendingRead() {
  let resolve!: (value: TikTokCreatorOptions) => void;
  let reject!: () => void;
  const result = new Promise<TikTokCreatorOptions>((ok, fail) => {
    resolve = ok;
    reject = () => fail(new Error('Read refused'));
  });
  return { result, resolve, reject };
}

const consentLabel = 'أوافق وأسمح بإرسال هذا الفيديو إلى تيك توك';

describe('TikTok Direct Post choices and consent', () => {
  it('requires a manual Only me choice before audit and never offers branded content for it', async () => {
    const f = await render(false, vi.fn(async () => privateCreator));
    expect(f.text()).toContain('المنشورات خاصة حتى توافق TikTok على التدقيق');
    expect(f.text()).toContain('Fresh creator nickname');
    expect(f.loadCreator).toHaveBeenCalledExactlyOnceWith(profile.connectionId);
    expect(f.picker().props.value).toBe('');
    expect(f.last()).toMatchObject({ privacyLevel: null, allowComment: false, allowDuet: false, allowStitch: false });
    expect(f.checkbox(consentLabel).props.disabled).toBe(true);
    expect(f.checkbox('الستيتش').props.disabled).toBe(true);
    await act(async () => { f.picker().props.onClick(); });
    expect(f.options().map(nodeText)).toEqual(['أنا فقط']);
    expect(f.options()[0]!.props['aria-selected']).toBe(false);
    await act(async () => { f.options()[0]!.props.onClick(); });
    expect(f.last()?.privacyLevel).toBe('SELF_ONLY');
    await act(async () => { f.button('الإفصاح عن محتوى تجاري')!.props.onClick(); });
    expect(f.checkbox('محتوى بمقابل').props.disabled).toBe(true);
    expect(f.checkbox(consentLabel).props.disabled).toBe(true);
    await act(async () => { f.checkbox('علامتك').props.onChange({ target: { checked: true } }); });
    expect(f.text()).toContain('محتوى ترويجي');
    expect(f.checkbox(consentLabel).props.disabled).toBe(false);
  });

  it('blocks unaudited posting if the provider omits Only me', async () => {
    const f = await render(false, vi.fn(async () => ({ ...creator, privacyLevelOptions: ['FOLLOWER_OF_CREATOR'] as TikTokCreatorOptions['privacyLevelOptions'] })));
    expect(f.text()).toContain('لا يتيح حساب تيك توك جمهورًا مناسبًا');
    expect(f.view.root.findAllByType(PickerTrigger)).toHaveLength(0);
    expect(f.last()).toMatchObject({ privacyLevel: null, musicConfirmed: false });
  });

  it('opens by keyboard and moves focus without selecting an audience, then supports clearing the explicit choice', async () => {
    const f = await render(true);
    const event = (key: string) => ({ key, preventDefault: vi.fn() });
    await act(async () => { f.picker().props.onKeyDown(event('ArrowDown')); });
    expect(f.options().map(nodeText)).toEqual(['الجميع', 'متابعو الحساب', 'الأصدقاء المشتركون', 'أنا فقط']);
    expect(f.options().every(node => !node.props['aria-selected'])).toBe(true);
    await act(async () => { f.options()[0]!.props.onKeyDown(event('End')); });
    expect(f.focused).toHaveBeenLastCalledWith('أنا فقط');
    expect(f.last()?.privacyLevel).toBeNull();
    await act(async () => { f.options()[3]!.props.onClick(); });
    expect(f.picker().props.open).toBe(false);
    expect(f.picker().props.value).toBe('أنا فقط');
    await act(async () => { f.checkbox(consentLabel).props.onChange({ target: { checked: true } }); });
    expect(f.last()).toMatchObject({ privacyLevel: 'SELF_ONLY', musicConfirmed: true });
    await act(async () => { f.picker().props.onClear(); });
    expect(f.last()).toMatchObject({ privacyLevel: null, musicConfirmed: false });
  });

  it('keeps branded content on eligible audiences and requires consent to both linked policies', async () => {
    const f = await render(true);
    await f.choose('متابعو الحساب');
    await act(async () => { f.button('الإفصاح عن محتوى تجاري')!.props.onClick(); });
    expect(f.button('الإفصاح عن محتوى تجاري')!.props['aria-checked']).toBe(true);
    expect(f.checkbox('محتوى بمقابل').props.disabled).toBe(true);
    await f.choose('الأصدقاء المشتركون');
    await act(async () => { f.checkbox('محتوى بمقابل').props.onChange({ target: { checked: true } }); });
    expect(f.text()).toContain('شراكة مدفوعة');
    expect(f.view.root.findAllByType('a').map(link => link.props.href)).toEqual([
      'https://www.tiktok.com/legal/page/global/bc-policy/en',
      'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en',
    ]);
    expect(f.last()).toMatchObject({ brandContent: true, musicConfirmed: false, brandedPolicyConfirmed: false });
    await act(async () => { f.checkbox(consentLabel).props.onChange({ target: { checked: true } }); });
    expect(f.last()).toMatchObject({ brandContent: true, musicConfirmed: true, brandedPolicyConfirmed: true });
    await act(async () => { f.picker().props.onClick(); });
    const hiddenAudiences = f.options().filter(node => node.props.disabled).map(nodeText);
    expect(hiddenAudiences).toEqual(['متابعو الحساب', 'أنا فقط']);
    await act(async () => { f.options()[3]!.props.onClick(); });
    expect(f.last()?.privacyLevel).toBe('MUTUAL_FOLLOW_FRIENDS');
    await act(async () => { f.options()[0]!.props.onClick(); });
    expect(f.last()).toMatchObject({ privacyLevel: 'PUBLIC_TO_EVERYONE', musicConfirmed: false, brandedPolicyConfirmed: false });
  });

  it('clears choices and consent during refresh, after a failed read and on recovery', async () => {
    const refresh = pendingRead();
    const read = vi.fn(async () => creator).mockImplementationOnce(async () => creator).mockImplementationOnce(() => refresh.result);
    const f = await render(true, read);
    await f.choose('الجميع');
    await act(async () => { f.checkbox('التعليقات').props.onChange({ target: { checked: true } }); });
    await act(async () => { f.checkbox(consentLabel).props.onChange({ target: { checked: true } }); });
    expect(f.last()).toMatchObject({ privacyLevel: 'PUBLIC_TO_EVERYONE', allowComment: true, musicConfirmed: true });
    await act(async () => { f.button('حدّث خيارات النشر')!.props.onClick(); });
    expect(f.last()).toMatchObject({ privacyLevel: null, allowComment: false, musicConfirmed: false });
    expect(f.view.root.findAllByType(PickerTrigger)).toHaveLength(0);
    await act(async () => { refresh.reject(); });
    expect(f.view.root.findByProps({ role: 'alert' }).children.join('')).toContain('تعذرت قراءة خيارات تيك توك');
    expect(f.last()).toMatchObject({ privacyLevel: null, musicConfirmed: false });
    await act(async () => { f.button('أعد قراءة الخيارات')!.props.onClick(); });
    expect(f.picker().props.value).toBe('');
    expect(f.last()).toMatchObject({ privacyLevel: null, allowComment: false, musicConfirmed: false });
  });

  it('discards a late response for the previous account', async () => {
    const old = pendingRead();
    const read = vi.fn(async () => ({ ...creator, creatorNickname: 'New account' })).mockImplementationOnce(() => old.result);
    const f = await render(true, read);
    expect(f.view.root.findAllByType(PickerTrigger)).toHaveLength(0);
    const other = { ...profile, connectionId: 'another-connection' };
    await act(async () => { f.view.update(f.element(other)); });
    expect(f.text()).toContain('New account');
    await act(async () => { old.resolve(creator); });
    expect(f.text()).toContain('New account');
    expect(f.text()).not.toContain(creator.creatorNickname);
    expect(f.last()).toMatchObject({ privacyLevel: null, musicConfirmed: false });
  });
});

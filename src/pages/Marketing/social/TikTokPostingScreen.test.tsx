import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { TikTokCreatorOptions } from '@/lib/marketingOS/instagram';

vi.mock('../StudioWorkspace', () => ({
  useStudio: () => ({ text: (arabic: string) => arabic, ar: true }),
}));

import { TikTokPostingScreen, type TikTokPostSettings } from './TikTokPostingScreen';

const profile = { connectionId: '00000000-0000-4000-8000-000000000001', externalId: 'creator_synthetic', displayName: 'Synthetic Creator' };
const text = (value: unknown): string => typeof value === 'string' ? value : Array.isArray(value) ? value.map(text).join('') : '';
const creator: TikTokCreatorOptions = {
  creatorUsername: 'synthetic_creator', creatorNickname: 'Synthetic Creator',
  privacyLevelOptions: ['PUBLIC_TO_EVERYONE', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'],
  commentDisabled: false, duetDisabled: false, stitchDisabled: true, maxVideoPostDurationSec: 300,
};

async function render(auditPassed: boolean, options: TikTokCreatorOptions = creator) {
  const loadCreator = vi.fn(async () => options);
  const onChange = vi.fn<(settings: TikTokPostSettings) => void>();
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<TikTokPostingScreen profile={profile} loadCreator={loadCreator} auditPassed={auditPassed} onChange={onChange} />);
  });
  const button = (label: string) => renderer.root.findAllByType('button').find(node => text(node.props.children).includes(label));
  return {
    renderer, onChange, loadCreator, button,
    last: () => onChange.mock.lastCall?.[0],
    text: () => JSON.stringify(renderer.toJSON()),
  };
}

describe('TikTok required posting screen', () => {
  it('shows the exact audit banner, forces SELF_ONLY and disables branded content before audit', async () => {
    const f = await render(false, { ...creator, privacyLevelOptions: ['FOLLOWER_OF_CREATOR', 'SELF_ONLY'] });
    expect(f.text()).toContain('المنشورات خاصة حتى توافق TikTok على التدقيق');
    expect(f.text()).toContain('Synthetic Creator');
    expect(f.loadCreator).toHaveBeenCalledOnce();
    expect(f.last()).toMatchObject({ privacyLevel: 'SELF_ONLY', commercialContent: false, brandContent: false });
    expect(f.button('أنا فقط')).toBeDefined();
    expect(f.button('الجميع')).toBeUndefined();
    await act(async () => { f.button('الإفصاح عن محتوى تجاري')!.props.onClick(); });
    expect(f.button('محتوى بمقابل — شراكة مدفوعة')!.props.disabled).toBe(true);
    expect(f.last()).toMatchObject({ privacyLevel: 'SELF_ONLY', commercialContent: true, brandContent: false });
    await act(async () => { f.renderer.unmount(); });
  });

  it('reads the actual creator options when it opens and chooses no privacy default after audit', async () => {
    const loadCreator = vi.fn(async () => creator);
    const onChange = vi.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<TikTokPostingScreen profile={profile} loadCreator={loadCreator} auditPassed onChange={onChange} />);
    });
    expect(loadCreator).toHaveBeenCalledOnce();
    expect(loadCreator).toHaveBeenCalledWith(profile.connectionId);
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ privacyLevel: null }));
    expect(JSON.stringify(renderer.toJSON())).not.toContain('المنشورات خاصة حتى توافق TikTok على التدقيق');
    const read = renderer.root.findAllByType('button').find(node => text(node.props.children).includes('إعادة قراءة خيارات النشر'))!;
    await act(async () => { read.props.onClick(); });
    expect(loadCreator).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(renderer.toJSON())).toContain('اختر الجمهور؛ لا يوجد اختيار افتراضي.');
    const privacy = renderer.root.findByType('fieldset');
    const choices = privacy.findAllByType('button').map(node => text(node.props.children));
    expect(choices).toEqual(['الجميع', 'متابعو الحساب', 'أنا فقط']);
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ privacyLevel: null }));
    await act(async () => { renderer.unmount(); });
  });

  it('keeps branded content unavailable for a private audience after audit', async () => {
    const f = await render(true);
    await act(async () => { f.button('متابعو الحساب')!.props.onClick(); });
    await act(async () => { f.button('الإفصاح عن محتوى تجاري')!.props.onClick(); });
    expect(f.last()).toMatchObject({ privacyLevel: 'FOLLOWER_OF_CREATOR', commercialContent: true });
    const branded = f.button('محتوى بمقابل — شراكة مدفوعة')!;
    expect(branded.props.disabled).toBe(false);
    await act(async () => { branded.props.onClick(); });
    expect(f.last()).toMatchObject({ brandContent: true, brandedPolicyConfirmed: false });
    expect(f.button('أنا فقط')!.props.disabled).toBe(true);
    await act(async () => { f.renderer.unmount(); });
  });

  it('shows the switch state in words and privacy as chips, not main buttons', async () => {
    const f = await render(true);
    const toggle = f.button('الإفصاح عن محتوى تجاري')!;
    expect(toggle.findByType('span').props.children).toBe('غير مفعّل');
    await act(async () => { toggle.props.onClick(); });
    expect(f.button('الإفصاح عن محتوى تجاري')!.findByType('span').props.children).toBe('مفعّل');
    expect(f.button('الإفصاح عن محتوى تجاري')!.props['aria-checked']).toBe(true);
    for (const node of f.renderer.root.findByType('fieldset').findAllByType('button')) {
      expect(node.props.className).toContain('rounded-full');
      expect(node.props.className).not.toContain('primary');
    }
    await act(async () => { f.renderer.unmount(); });
  });
});

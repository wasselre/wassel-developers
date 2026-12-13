import { act, createRef } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '@/stores/appStore';
import { placementSizes, designerSizes } from '@/pages/Marketing/lib/sizeChoices';
import { FORMAT_KEYS } from '@/lib/studioDesigner/core/formats';
import type { Placement } from '@/lib/marketingOS/planning';
import { DevicePreview } from './DevicePreview';
import { FormatPicker } from './FormatPicker';
import { PLATFORM_KEYS, PlatformMark } from './PlatformMark';
import { PostPreview } from './PostPreview';

let view: ReactTestRenderer | null = null;
const text = (node: ReactTestInstance): string => node.children.map((child) => (typeof child === 'string' ? child : text(child))).join('');
const draw = async (element: JSX.Element, createNodeMock?: () => unknown) => {
  await act(async () => { view = create(element, createNodeMock ? { createNodeMock } : undefined); });
  return view!.root;
};
const button = (root: ReactTestInstance, name: string) => root.findAllByType('button').find((node) => text(node) === name || node.props['aria-label'] === name)!;
const account = { name: 'Waha Homes', handle: '@waha.homes' };
const picture = (n: number) => ({ type: 'image' as const, url: `https://example.com/${n}.png`, alt: `Picture ${n}` });

beforeEach(() => { useAppStore.setState({ language: 'en' }); });
afterEach(async () => { await act(async () => view?.unmount()); view = null; useAppStore.setState({ language: 'ar' }); });

describe('device preview', () => {
  it('keeps the page’s own video mounted through the phone, the laptop and back', async () => {
    const mounted = vi.fn(), unmounted = vi.fn(), loaded = vi.fn();
    const slot = createRef<HTMLVideoElement>();
    const node = { tag: 'the one video' };
    const ref = (element: HTMLVideoElement | null) => { (element ? mounted : unmounted)(); (slot as { current: HTMLVideoElement | null }).current = element; };
    const root = await draw(
      <DevicePreview label="How the post will look" switchable>
        <PostPreview kind="reel" platform="tiktok" account={account} mediaSlot={<video ref={ref} onLoadedData={loaded} controls />} />
      </DevicePreview>, () => node);
    const first = slot.current;
    await act(async () => { button(root, 'Laptop').props.onClick(); });
    expect(root.findByType('figure').props['data-device']).toBe('laptop');
    await act(async () => { button(root, 'Phone').props.onClick(); });
    expect(root.findByType('figure').props['data-device']).toBe('phone');
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(unmounted).not.toHaveBeenCalled();
    expect(slot.current).toBe(first);
    root.findByType('video').props.onLoadedData();
    expect(loaded).toHaveBeenCalledTimes(1);
  });

  it('keeps that video when the kind or the platform changes too', async () => {
    const mounted = vi.fn(), unmounted = vi.fn();
    const ref = (element: unknown) => { (element ? mounted : unmounted)(); };
    const post = (kind: 'reel' | 'feed', platform: 'tiktok' | 'instagram') => (
      <DevicePreview label="x"><PostPreview kind={kind} platform={platform} account={account} caption={kind === 'feed' ? 'Words' : undefined} mediaSlot={<video ref={ref} />} /></DevicePreview>
    );
    // The same ref function each time, as a page with useCallback or useRef gives.
    await draw(post('reel', 'tiktok'), () => ({}));
    await act(async () => { view!.update(post('feed', 'instagram')); });
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(unmounted).not.toHaveBeenCalled();
  });

  it('is named, labelled a preview, and turns only when the person changes the device', async () => {
    const root = await draw(<DevicePreview label="How the post will look" switchable><p>Post</p></DevicePreview>);
    const figure = root.findByType('figure');
    expect(figure.props['aria-label']).toBe('How the post will look');
    expect(text(root.findByType('figcaption'))).toContain('Preview');
    expect(figure.props['data-turn']).toBeUndefined();
    await act(async () => { button(root, 'Laptop').props.onClick(); });
    expect(root.findByType('figure').props['data-turn']).toBe(true);
  });

  it('lets a page hold the choice and switch the turn off', async () => {
    const chose = vi.fn();
    const root = await draw(<DevicePreview label="x" device="phone" onDeviceChange={chose} switchable turn={false}><p>Post</p></DevicePreview>);
    await act(async () => { button(root, 'Laptop').props.onClick(); });
    expect(chose).toHaveBeenCalledWith('laptop');
    expect(root.findByType('figure').props['data-device']).toBe('phone');
    expect(root.findByType('figure').props['data-turn']).toBeUndefined();
  });
});

describe('post preview', () => {
  it('says there is no picture yet, with the words, and never draws a fake one', async () => {
    const root = await draw(<PostPreview kind="feed" account={account} headline="Three rooms over the garden" caption="Ask for the plan." />);
    expect(text(root)).toContain('No picture yet');
    expect(text(root)).toContain('Three rooms over the garden');
    expect(root.findAllByType('img')).toHaveLength(0);
    expect(root.findAllByType('video')).toHaveLength(0);
  });

  it('turns a document’s pages and stops at both ends', async () => {
    const moved = vi.fn();
    const root = await draw(<PostPreview kind="document" account={{ name: 'Brochure' }} media={[picture(1), picture(2)]} onIndexChange={moved} />);
    expect(text(root)).toContain('Page 1 of 2');
    expect(button(root, 'Previous').props.disabled).toBe(true);
    await act(async () => { button(root, 'Next').props.onClick(); });
    expect(text(root)).toContain('Page 2 of 2');
    expect(root.findByType('img').props.src).toBe('https://example.com/2.png');
    expect(button(root, 'Next').props.disabled).toBe(true);
    expect(moved).toHaveBeenCalledWith(1);
  });

  it('shows a video muted with its controls, never playing by itself', async () => {
    const root = await draw(<PostPreview kind="reel" account={account} media={[{ type: 'video', url: 'https://example.com/a.mp4', alt: 'A walk' }]} />);
    const video = root.findByType('video').props;
    expect(video.muted).toBe(true);
    expect(video.controls).toBe(true);
    expect(video.autoPlay).toBeUndefined();
  });

  it('draws a 9:16 ad as a story and any other ad as a feed post', async () => {
    const root = await draw(<PostPreview kind="ad" format="9:16" sponsored account={account} cta="Ask for details" />);
    expect(root.findByType('article').props['data-layout']).toBe('story');
    expect(text(root)).toContain('Sponsored');
    await act(async () => { view!.update(<PostPreview kind="ad" format="1:1" account={account} />); });
    expect(root.findByType('article').props['data-layout']).toBe('feed');
  });
});

describe('the app drawn around a post', () => {
  it('says only what is known: no made-up likes or comments before the post is out', async () => {
    const root = await draw(<PostPreview kind="feed" platform="instagram" account={{ ...account, place: 'Riyadh, Saudi Arabia' }} media={[picture(1), picture(2)]} caption="Ask for the plan." />);
    expect(text(root)).toContain('Be the first to like this');
    expect(text(root)).toContain('Riyadh, Saudi Arabia');
    expect(text(root)).toContain('1/2');
    await act(async () => { view!.update(<PostPreview kind="feed" platform="instagram" account={account} media={[picture(1)]} stats={{ likes: 1204, comments: 8 }} />); });
    expect(text(root)).toContain('1,204 likes');
    expect(text(root)).not.toContain('Be the first');
  });

  it('shows the date of a post that is out, and says nothing about a number it does not know', async () => {
    const root = await draw(<PostPreview kind="feed" platform="instagram" account={account} media={[picture(1)]} publishedAt="2026-12-01T09:00:00Z" />);
    expect(text(root)).toContain('1 December');
    expect(text(root)).not.toContain('Just now');
    expect(text(root)).not.toContain('Be the first');
    await act(async () => { view!.update(<PostPreview kind="feed" platform="instagram" account={account} media={[picture(1)]} publishedAt="2026-12-01T09:00:00Z" stats={{ likes: 0 }} />); });
    expect(text(root)).toContain('Be the first to like this');
  });

  it('writes no time on a sponsored post, and nothing about likes it does not know', async () => {
    const ad = (publishedAt?: string) => <PostPreview kind="ad" platform="instagram" sponsored account={account} media={[picture(1)]} publishedAt={publishedAt} />;
    const root = await draw(ad());
    expect(text(root)).not.toContain('Just now');
    await act(async () => { view!.update(ad('2026-12-01T09:00:00Z')); });
    for (const word of ['Just now', 'December', 'Be the first']) expect(text(root)).not.toContain(word);
    expect(text(root)).toContain('Sponsored');
  });

  it('never draws one platform as another', async () => {
    const root = await draw(<PostPreview kind="reel" platform="tiktok" account={account} media={[picture(1)]} />);
    expect(text(root)).toContain('TikTok');
    expect(text(root)).not.toContain('Reels');
    expect(text(root)).not.toContain('Instagram');
  });

  it('gives a screen reader one description, and hides the drawing', async () => {
    const root = await draw(<PostPreview kind="ad" platform="instagram" sponsored account={account} media={[picture(1)]} caption="Ask for the plan." cta="Ask for details" />);
    expect(text(root.findByProps({ className: 'standard-post__told' }))).toBe('Instagram post on a phone, by Waha Homes. Sponsored. Ask for the plan. Button: Ask for details');
    expect(root.findAllByProps({ className: 'standard-post__drawn' }).every((node) => node.props['aria-hidden'] === 'true')).toBe(true);
    expect(root.findAllByType('button')).toHaveLength(0);
  });
});

describe('format picker', () => {
  const catalog = [
    { key: 'instagram_feed', platform: 'instagram', name_en: 'Instagram feed', name_ar: 'موجز إنستغرام', width: 1440, height: 1800, aspect: '4:5', media: ['image'], sort: 1 },
    { key: 'instagram_story', platform: 'instagram', name_en: 'Instagram story', name_ar: 'ستوري إنستغرام', width: 1440, height: 2560, aspect: '9:16', media: ['image'], sort: 2 },
    { key: 'instagram_reels', platform: 'instagram', name_en: 'Instagram reels', name_ar: 'ريلز إنستغرام', width: 1440, height: 2560, aspect: '9:16', media: ['video'], sort: 3 },
  ] as Placement[];

  it('draws the app’s own catalogue, with the covered parts on the full-screen sizes only', () => {
    const options = placementSizes(catalog, false);
    expect(options.map((option) => [option.label, option.aspect, option.place, Boolean(option.covered)])).toEqual([
      ['Feed', '4:5', 'feed', false], ['Story', '9:16', 'story', true], ['Reels', '9:16', 'reel', true],
    ]);
    expect(placementSizes(catalog, true)[1]!.label).toBe('ستوري');
  });

  it('marks the Designer’s covered parts for an ad, and none for an organic design', () => {
    expect(designerSizes(FORMAT_KEYS, false).filter((option) => option.covered).map((option) => option.value)).toEqual(['9x16']);
    expect(designerSizes(FORMAT_KEYS, false, 'organic').some((option) => option.covered)).toBe(false);
  });

  it('chooses several, and refuses to take off the last one with its reason', async () => {
    const changed = vi.fn();
    const root = await draw(<FormatPicker multiple label="Sizes" value={['instagram_feed']} onChange={changed} options={placementSizes(catalog, false)} keepOne="Choose at least one size." />);
    const choice = (value: string) => root.findAllByType('button').find((node) => node.props['data-format'] === value)!;
    await act(async () => { choice('instagram_story').props.onClick(); });
    expect(changed).toHaveBeenCalledWith(['instagram_feed', 'instagram_story']);
    changed.mockClear();
    await act(async () => { choice('instagram_feed').props.onClick(); });
    expect(changed).not.toHaveBeenCalled();
    expect(text(root)).toContain('Choose at least one size.');
  });
});

describe('platform marks', () => {
  it('has the nine platforms, silent beside a written name and named on their own', async () => {
    expect(PLATFORM_KEYS).toEqual(['instagram', 'facebook', 'meta', 'tiktok', 'google_ads', 'snapchat', 'x', 'linkedin', 'youtube']);
    const root = await draw(<><PlatformMark platform="tiktok" /><PlatformMark platform="tiktok" named /></>);
    const [silent, named] = root.findAllByProps({ 'data-platform-mark': 'tiktok' });
    expect(silent!.props['aria-hidden']).toBe(true);
    expect(named!.props['aria-label']).toBe('TikTok');
  });
});

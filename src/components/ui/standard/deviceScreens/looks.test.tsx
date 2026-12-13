import { act } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '@/stores/appStore';
import { DevicePreview, type Device } from '../DevicePreview';
import { PLATFORM_KEYS, type PlatformKey } from '../PlatformMark';
import { lookFor } from './looks';
import type { ScreenFacts } from './parts';
import { PostPreview, type PostPreviewProps, type PreviewKind } from '../PostPreview';

let view: ReactTestRenderer | null = null;
const text = (node: ReactTestInstance): string => node.children.map((child) => (typeof child === 'string' ? child : text(child))).join(' ').replace(/\s+/g, ' ');
const account = { name: 'Waha Homes', handle: '@waha.homes' };
const picture = (n: number) => ({ type: 'image' as const, url: `https://example.com/${n}.png`, alt: `Picture ${n}` });
/** The drawing's own words, without the one description written for screen readers. */
const drawn = async (props: Partial<PostPreviewProps> & { platform?: PlatformKey }, device: Device = 'phone') => {
  const element = <DevicePreview label="x" device={device} caption={null}><PostPreview kind="reel" account={account} media={[picture(1)]} {...props} /></DevicePreview>;
  await act(async () => { if (view) view.update(element); else view = create(element, { createNodeMock: () => ({}) }); });
  return view!.root.findAllByProps({ className: 'standard-post__drawn' }).map(text).join(' ');
};

beforeEach(() => { useAppStore.setState({ language: 'en' }); });
afterEach(async () => { await act(async () => view?.unmount()); view = null; useAppStore.setState({ language: 'ar' }); });

/** Words only this app has on its screen, for a Reel on a phone and on the web. */
const OWN: Array<[PlatformKey, string[], string[]]> = [
  ['tiktok', ['For You', 'Inbox'], ['TikTok', 'tiktok.com/@waha.homes']],
  ['facebook', ['Reels', 'Marketplace'], ['facebook.com/waha.homes']],
  ['snapchat', ['Spotlight'], ['Lenses', 'snapchat.com/@waha.homes']],
  ['linkedin', ['My Network', 'Repost'], ['Messaging', 'linkedin.com/company/waha.homes']],
  ['x', ['For you'], ['Bookmarks', 'x.com/waha.homes']],
  ['youtube', ['Shorts', 'Subscribe', 'Remix'], ['YouTube', 'youtube.com/shorts']],
];
const ADDRESSES = /(?<![a-z])(instagram|tiktok|facebook|snapchat|linkedin|x|youtube)\.com/g;
const NAMES = ['Instagram', 'TikTok', 'Facebook', 'Snapchat', 'LinkedIn', 'YouTube'];
const KINDS: PreviewKind[] = ['feed', 'story', 'reel', 'ad'];

describe('each platform’s own look', () => {
  it.each(OWN)('%s is drawn with its own signs', async (platform, phone, laptop) => {
    const onPhone = await drawn({ platform });
    for (const word of phone) expect(onPhone).toContain(word);
    const onLaptop = await drawn({ platform }, 'laptop');
    for (const word of laptop) expect(onLaptop).toContain(word);
  });

  it.each(OWN)('%s is never drawn as another platform', async (platform, _phone, laptop) => {
    const own = laptop.at(-1)!.split('.com')[0]!;
    for (const kind of KINDS) for (const device of ['phone', 'laptop'] as const) {
      const words = await drawn({ platform, kind }, device);
      expect([...words.matchAll(ADDRESSES)].map((found) => found[1]).filter((name) => name !== own)).toEqual([]);
      expect(NAMES.filter((name) => name.toLowerCase() !== own && words.includes(name))).toEqual([]);
      // A platform's mark on the drawing is its own.
      const marks = view!.root.findAll((node) => typeof node.type === 'string' && Boolean(node.props['data-platform-mark'])).map((node) => node.props['data-platform-mark'] as string);
      expect(marks.filter((mark) => mark !== platform)).toEqual([]);
    }
  });

  it('draws Meta as Facebook, and leaves Google Ads and no platform in the neutral app', async () => {
    expect(await drawn({ platform: 'meta' }, 'laptop')).toContain('facebook.com');
    for (const platform of ['google_ads', undefined] as const) {
      const words = await drawn({ platform, kind: 'feed' }, 'laptop');
      expect(words).not.toMatch(ADDRESSES);
      expect(NAMES.filter((name) => words.includes(name))).toEqual([]);
    }
  });

  it('gives a title without a picture only the lines that fit, so a long one ends in “…”', async () => {
    const lines = async (format: '1.91:1' | '4:5') => {
      await drawn({ platform: 'x', kind: 'feed', format, media: [], headline: 'Three rooms over the garden, ready in spring, close to the school' });
      const box = view!.root.findByProps({ className: 'drawn-empty' });
      return { low: box.props['data-low'], lines: box.findByType('strong').props.style.WebkitLineClamp };
    };
    expect(await lines('1.91:1')).toEqual({ low: true, lines: 2 });
    expect(await lines('4:5')).toEqual({ low: undefined, lines: 4 });
  });

  it('speaks Arabic in the Arabic app', async () => {
    useAppStore.setState({ language: 'ar' });
    expect(await drawn({ platform: 'tiktok' })).toContain('لك');
    expect(await drawn({ platform: 'facebook', kind: 'feed' })).toContain('أعجبني');
    expect(await drawn({ platform: 'snapchat' })).toContain('منصّة الأضواء');
    expect(await drawn({ platform: 'linkedin', kind: 'feed' })).toContain('شبكتي');
    expect(await drawn({ platform: 'x', kind: 'feed' })).toContain('لك');
    expect(await drawn({ platform: 'youtube' })).toContain('الاشتراك');
  });
});

describe('only what is known', () => {
  it('draws no number before the post is out, on any platform, kind or device', async () => {
    for (const platform of PLATFORM_KEYS) for (const kind of KINDS) for (const device of ['phone', 'laptop'] as const) {
      const words = (await drawn({ platform, kind, sponsored: kind === 'ad', cta: kind === 'ad' ? 'Ask for details' : undefined }, device)).replaceAll('9:41', '');
      expect(`${platform} ${kind} ${device}: ${words.match(/\d+/g)?.join(' ') ?? ''}`).toBe(`${platform} ${kind} ${device}: `);
      expect(words).not.toMatch(/followers|views/i);
    }
  });

  it('shows the real numbers once they are given', async () => {
    const stats = { likes: 1204, comments: 86, reposts: 41, shares: 230, saves: 512, views: 98400 };
    const shown: Array<[PlatformKey, PreviewKind, string[]]> = [
      ['tiktok', 'reel', ['1,204', '86', '512', '230']], ['facebook', 'feed', ['1,204', '86 comments', '230 shares']], ['facebook', 'reel', ['1,204', '86', '230']],
      ['snapchat', 'reel', ['1,204', '86', '230']], ['linkedin', 'feed', ['1,204', '86 comments', '41 reposts']], ['x', 'feed', ['86', '41', '1,204', '98.4K']], ['youtube', 'reel', ['1,204', '86']],
    ];
    for (const [platform, kind, numbers] of shown) for (const device of ['phone', 'laptop'] as const) {
      const words = await drawn({ platform, kind, stats }, device);
      for (const number of numbers) expect(words).toContain(number);
    }
  });

  it('marks an ad in the app’s own word, with its headline and button', async () => {
    const words = { tiktok: 'Sponsored', facebook: 'Sponsored', snapchat: 'Ad', linkedin: 'Promoted', x: 'Ad', youtube: 'Sponsored' } as const;
    for (const [platform, word] of Object.entries(words)) for (const format of ['1:1', '9:16'] as const) for (const device of ['phone', 'laptop'] as const) {
      const ad = await drawn({ platform: platform as PlatformKey, kind: 'ad', format, sponsored: true, headline: 'Homes over the garden', cta: 'Ask for details' }, device);
      expect(ad).toMatch(new RegExp(`(^| )${word}( |$)`));
      expect(ad).toContain('Homes over the garden');
      expect(ad).toContain('Ask for details');
    }
  });

  it('says there is no picture yet, with the headline in its place, and needs no handle', async () => {
    for (const platform of PLATFORM_KEYS) for (const kind of KINDS) for (const device of ['phone', 'laptop'] as const) {
      const words = await drawn({ platform, kind, media: [], headline: 'Three rooms over the garden', account: { name: 'Waha Homes' } }, device);
      expect(words).toContain('No picture yet');
      expect(words.split('Three rooms over the garden')).toHaveLength(2);
      expect(words).toContain('Waha Homes');
      expect(words).not.toContain('undefined');
      expect(words).not.toContain('@');
    }
  });
});

describe('a post already out', () => {
  const base: ScreenFacts = { ar: false, view: 'phone', layout: 'feed', app: 'TikTok', name: 'Waha Homes', handle: 'waha.homes', sponsored: false, ratio: 0.8, empty: false, emptyText: '', video: false, pages: [], at: 0, count: 1 };
  it('carries its own date and never says that it is new or that nobody has liked it', async () => {
    for (const app of ['TikTok', 'Facebook', 'Snapchat', 'LinkedIn', 'X', 'YouTube']) for (const layout of ['feed', 'story', 'reel'] as const) for (const device of ['phone', 'laptop'] as const) {
      const screen = lookFor({ ...base, app, layout, view: device, published: '3 Dec 2026' });
      await act(async () => { if (view) view.update(<div>{screen.over}</div>); else view = create(<div>{screen.over}</div>, { createNodeMock: () => ({}) }); });
      const words = text(view!.root);
      expect(words, app).not.toMatch(/just now|be the first|no comments/i);
      if (app !== 'TikTok' && app !== 'YouTube' && !(app === 'Snapchat' && layout === 'reel')) expect(words, `${app} ${layout}`).toContain('3 Dec 2026');
    }
  });
  it.each(['TikTok', 'Facebook', 'Snapchat', 'LinkedIn', 'X', 'YouTube'])('%s writes no time on a sponsored post, neither now nor a date, and no dot for one', async (app) => {
    for (const ar of [false, true]) for (const layout of ['feed', 'story', 'reel'] as const) for (const device of ['phone', 'laptop'] as const) for (const published of [undefined, '3 Dec 2026']) {
      const screen = lookFor({ ...base, app, ar, layout, view: device, sponsored: true, headline: 'Homes over the garden', cta: 'Ask for details', published });
      const all = <div>{screen.under}{screen.over}</div>;
      await act(async () => { if (view) view.update(all); else view = create(all, { createNodeMock: () => ({}) }); });
      const words = text(view!.root), name = `${app} ${layout} ${device}`;
      // YouTube calls the account by its handle.
      expect(words, name).toMatch(/waha[ .]homes/i);
      expect(words, name).not.toMatch(/just now|الآن|3 Dec 2026/i);
      // Facebook keeps one dot after its own word, before the globe: who sees the post, not when.
      expect(words.replace(/(Sponsored|مُموَّل) ·/g, ''), name).not.toContain('·');
    }
  });
});

describe('where the picture lies', () => {
  const spot = () => {
    const style = view!.root.findByProps({ className: 'standard-post__media' }).props.style as Record<'left' | 'top' | 'width' | 'height', string>;
    return { left: parseFloat(style.left), top: parseFloat(style.top), width: parseFloat(style.width), height: parseFloat(style.height) };
  };
  it('runs a TikTok video across the whole phone, whole, in every usual format', async () => {
    for (const [format, ratio] of [['9:16', 9 / 16], ['4:5', 0.8], ['1:1', 1], ['16:9', 16 / 9]] as const) for (const sponsored of [false, true]) {
      await drawn({ platform: 'tiktok', kind: 'reel', format, media: undefined, mediaSlot: <video controls />, sponsored, cta: sponsored ? 'Ask for details' : undefined });
      const box = spot();
      expect(box.left, format).toBeCloseTo(0, 3);
      expect(box.width, format).toBeCloseTo(100, 3);
      expect((box.width * 390) / (box.height * 849), format).toBeCloseTo(ratio, 2);
    }
  });
  it('keeps no room for a player under words in the picture’s place, and keeps it under a video', async () => {
    const shade = (name: string) => view!.root.findAll((node) => node.type === 'div' && String(node.props.className).split(' ').includes(name));
    for (const [platform, name] of [['instagram', 'ig-reel-shade'], ['facebook', 'pf-shade']] as const) {
      await drawn({ platform, kind: 'reel', format: '9:16', media: undefined, mediaSlot: <div>Words</div> });
      expect(shade(name), platform).toHaveLength(1);
      expect(shade(name)[0]!.props['data-video'], platform).toBeUndefined();
      await drawn({ platform, kind: 'reel', format: '9:16', media: undefined, mediaSlot: <video controls /> });
      expect(shade(name)[0]!.props['data-video'], platform).toBe(true);
    }
  });
  it('stays whole on the screen, clear of the island and the browser, in every format', async () => {
    const long = 'Three bedrooms and a living room that opens to the garden. '.repeat(12);
    for (const platform of ['tiktok', 'facebook', 'snapchat', 'linkedin', 'x', 'youtube'] as const) for (const kind of KINDS) for (const format of ['4:5', '9:16', '1:1', '16:9', '1.91:1'] as const) for (const device of ['phone', 'laptop'] as const) {
      await drawn({ platform, kind, format, caption: long, sponsored: kind === 'ad', headline: 'Homes over the garden', cta: kind === 'ad' ? 'Ask for details' : undefined, stats: { likes: 7, comments: 2 } }, device);
      const box = spot(), name = `${platform} ${kind} ${format} ${device}`;
      expect(box.left, name).toBeGreaterThanOrEqual(-0.01);
      expect(box.left + box.width, name).toBeLessThanOrEqual(100.01);
      expect(box.top, name).toBeGreaterThanOrEqual(((device === 'phone' ? 48 : 88) / (device === 'phone' ? 849 : 762)) * 100);
      expect(box.top + box.height, name).toBeLessThanOrEqual(100);
      expect(box.width, name).toBeGreaterThan(15);
    }
  });
});

describe('the page’s own video', () => {
  it('is the same element through every platform, kind and device', async () => {
    const mounted = vi.fn(), unmounted = vi.fn();
    const ref = (element: unknown) => { (element ? mounted : unmounted)(); };
    for (const device of ['phone', 'laptop'] as const) for (const platform of PLATFORM_KEYS) for (const kind of KINDS) await drawn({ platform, kind, media: undefined, mediaSlot: <video ref={ref} controls /> }, device);
    expect(view!.root.findAllByType('video')).toHaveLength(1);
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(unmounted).not.toHaveBeenCalled();
  });
});

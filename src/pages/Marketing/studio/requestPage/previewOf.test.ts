import { describe, expect, it } from 'vitest';
import type { Placement } from '@/lib/marketingOS/planning';
import { shapeOf, shotOf, wordsOf, type FinishedFile } from './previewOf';

const place = (key: string, platform: string, width: number, height: number, aspect: string) =>
  ({ key, platform, name_en: key, name_ar: `${key}-ar`, width, height, aspect, min_width: 720, tolerance: 0.01, formats: ['image'], media: ['image'], shows_caption: true }) as unknown as Placement;
const catalog = [place('instagram_feed', 'instagram', 1440, 1800, '4:5'), place('instagram_story', 'instagram', 1440, 2560, '9:16')];
const file = (fileId: string, width: number, height: number, type: FinishedFile['type'] = 'image'): FinishedFile => ({ fileId, title: fileId, type, url: `/${fileId}`, width, height });
const content = (placements: string[], format: 'image' | 'carousel' | 'video' = 'image') => ({ placements, format, organic_platforms: ['tiktok'] });

describe('what the request page shows in its phone', () => {
  it('shows the file that fits the first placement, not simply the first file', () => {
    const shot = shotOf(content(['instagram_feed', 'instagram_story']), catalog, [file('story', 1080, 1920), file('feed', 1080, 1350)], true);
    expect(shot).toMatchObject({ kind: 'feed', format: '4:5', platform: 'instagram', placeName: 'instagram_feed-ar' });
    expect(shot.files.map((f) => f.fileId)).toEqual(['feed']);
  });
  it('keeps every slide of a carousel, in order', () => {
    expect(shotOf(content(['instagram_feed'], 'carousel'), catalog, [file('a', 1080, 1350), file('b', 1080, 1350)], false).files.map((f) => f.fileId)).toEqual(['a', 'b']);
  });
  it('shows a file of another shape in its own shape, never stretched', () => {
    expect(shotOf(content(['instagram_feed']), catalog, [file('wide', 1600, 900)], false)).toMatchObject({ format: '16:9', kind: 'feed' });
  });
  it('keeps the placement’s shape before there is a file', () => {
    expect(shotOf(content(['instagram_story']), catalog, [], false)).toMatchObject({ format: '9:16', files: [] });
  });
  it('follows the file and the first platform when no placement was chosen', () => {
    expect(shotOf(content([]), catalog, [file('v', 1080, 1920, 'video')], false)).toMatchObject({ kind: 'reel', platform: 'tiktok', format: '9:16' });
  });
  it('says nothing about a size that was not kept', () => expect(shapeOf({ width: 0, height: 0 })).toBeNull());
  it('takes the words in their order, without empty lines', () => {
    expect(wordsOf({ headlines: 'One\n\n Two \nThree' }, false)).toEqual({ headline: 'One', lines: ['Two', 'Three'] });
    expect(wordsOf({ hook: 'Hook', core_message: 'Core' }, true)).toEqual({ headline: 'Hook', lines: ['Core'] });
    expect(wordsOf({}, false)).toEqual({ headline: '', lines: [] });
  });
});

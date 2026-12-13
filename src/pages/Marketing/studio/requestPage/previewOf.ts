/**
 * What the request's phone shows: the first placement it goes to, that placement's own shape, and only the finished files
 * that belong there. Nothing is guessed: a request with no placement follows its file, and then its first platform.
 */
import type { PreviewFormat, PreviewKind } from '@/components/ui/standard/PostPreview';
import { isPlatformKey, type PlatformKey } from '@/components/ui/standard/PlatformMark';
import type { Content } from '@/lib/marketingOS/app';
import { fitsPlacement } from '@/lib/marketingOS/formats';
import type { Placement } from '@/lib/marketingOS/planning';
import { placementSizes } from '../../lib/sizeChoices';

export interface FinishedFile {
  fileId: string;
  title: string;
  type: 'image' | 'video';
  url: string;
  /** A video's still, when it has one. */
  still?: string;
  width: number;
  height: number;
}

export interface RequestShot {
  kind: PreviewKind;
  format: PreviewFormat;
  platform?: PlatformKey;
  /** «موجز إنستغرام», as the catalogue names the first placement. */
  placeName?: string;
  /** The finished files shown, in order: every slide of a carousel, otherwise one. */
  files: FinishedFile[];
}

const RATIOS: Array<[PreviewFormat, number]> = [['4:5', 4 / 5], ['9:16', 9 / 16], ['1:1', 1], ['16:9', 16 / 9], ['1.91:1', 1.91], ['16:19', 16 / 19]];
/** The known shape nearest to a file, so its picture is neither cut nor stretched; null when its size was not kept. */
export function shapeOf(file: Pick<FinishedFile, 'width' | 'height'> | undefined): PreviewFormat | null {
  if (!file || !(file.width > 0) || !(file.height > 0)) return null;
  const ratio = file.width / file.height;
  return RATIOS.reduce((best, next) => (Math.abs(Math.log(ratio / next[1])) < Math.abs(Math.log(ratio / best[1])) ? next : best))[0];
}
const known = (aspect: string): PreviewFormat | null => RATIOS.find(([key]) => key === aspect)?.[0] ?? null;
const kindFor = (format: PreviewFormat, video: boolean): PreviewKind => (format === '9:16' ? (video ? 'reel' : 'story') : 'feed');

export function shotOf(content: Pick<Content, 'placements' | 'organic_platforms' | 'format'>, catalog: readonly Placement[], finished: readonly FinishedFile[], ar: boolean): RequestShot {
  const first = (content.placements ?? []).map((key) => catalog.find((p) => p.key === key)).find(Boolean);
  const fitting = first ? finished.filter((f) => fitsPlacement(f.width, f.height, first)) : [...finished];
  const shown = fitting.length ? fitting : [...finished];
  const files = content.format === 'carousel' ? shown.filter((f) => shapeOf(f) === shapeOf(shown[0])) : shown.slice(0, 1);
  const own = shapeOf(files[0]);
  if (first) {
    const asked = known(first.aspect), place = placementSizes([first], ar)[0]?.place ?? 'feed';
    const platform = isPlatformKey(first.platform) ? first.platform : undefined;
    const placeName = ar ? first.name_ar : first.name_en;
    // A file of another shape is shown whole, as a post of its own shape; the files card says it does not fit.
    if (files.length && !fitting.length && own && own !== asked) return { kind: kindFor(own, files[0]!.type === 'video'), format: own, platform, placeName, files };
    return { kind: place, format: asked ?? '4:5', platform, placeName, files };
  }
  const video = files[0] ? files[0].type === 'video' : content.format === 'video';
  const format = own ?? '4:5';
  const platform = (content.organic_platforms ?? []).find(isPlatformKey);
  return { kind: kindFor(format, video), format, platform, files };
}

/** The words that go on the design, in order: the first line is the headline and the rest are its lines. */
export function wordsOf(fields: Record<string, string>, video: boolean): { headline: string; lines: string[] } {
  const all = (video ? [fields.hook, fields.core_message] : [fields.headlines])
    .flatMap((text) => (text ?? '').split('\n')).map((line) => line.trim()).filter(Boolean);
  return { headline: all[0] ?? '', lines: all.slice(1) };
}

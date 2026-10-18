/**
 * Platform first: the placements a post goes to decide which formats it may
 * have. These mirror the database (mk_formats, mk_format_problem,
 * mk_required_files) so the screen can show the choice and its problems
 * before anything is sent; the database checks again.
 */
import { requiredSizes, type Placement, type RequiredSize } from './planning';

export type Format = 'image' | 'carousel' | 'video';
export const FORMAT_ORDER: Format[] = ['image', 'carousel', 'video'];
/** When several formats fit, the one picked first unless the post already has another. */
const DEFAULT_ORDER: Format[] = ['image', 'video', 'carousel'];
/** Content type key each format runs as (its workflow and writing fields). */
export const FORMAT_TYPE: Record<Format, string> = { image: 'post', carousel: 'carousel', video: 'video' };
export const FORMAT_LABEL: Record<Format, [en: string, ar: string]> = {
  image: ['Image', 'صورة'], carousel: ['Carousel', 'كاروسيل'], video: ['Video', 'فيديو'],
};
export const DEFAULT_SLIDES = 3;

const chosen = (keys: string[], catalog: Placement[]) => catalog.filter((p) => keys.includes(p.key));

/** Formats every chosen placement accepts, in a fixed order; empty without placements. */
export function allowedFormats(keys: string[], catalog: Placement[]): Format[] {
  const picked = chosen(keys, catalog);
  if (!picked.length) return [];
  return FORMAT_ORDER.filter((f) => picked.every((p) => (p.formats ?? p.media).includes(f)));
}

/** The most slides a carousel may have across the placements (the tightest limit). */
export function maxSlides(keys: string[], catalog: Placement[]): number | null {
  const limits = chosen(keys, catalog).map((p) => p.max_slides).filter((n): n is number => typeof n === 'number');
  return limits.length ? Math.min(...limits) : null;
}

/** Whether any chosen placement shows a caption. Without placements, yes (older content). */
export function needsCaption(keys: string[], catalog: Placement[]): boolean {
  const picked = chosen(keys, catalog);
  return !picked.length || picked.some((p) => p.shows_caption !== false);
}

/** The format to use: the current one if it still fits, else the first that does. */
export function resolveFormat(keys: string[], catalog: Placement[], current?: Format | null): Format | null {
  const allowed = allowedFormats(keys, catalog);
  if (current && allowed.includes(current)) return current;
  return DEFAULT_ORDER.find((f) => allowed.includes(f)) ?? null;
}

export interface PostSpec { placements: string[]; format?: Format; slides?: number }

/** Keeps a post's format and slides valid for its placements (after the placements change). */
export function normalizeSpec<T extends PostSpec>(post: T, catalog: Placement[]): T {
  if (!catalog.length || !post.placements.length) return post;
  const format = resolveFormat(post.placements, catalog, post.format) ?? undefined;
  const most = maxSlides(post.placements, catalog);
  const slides = format === 'carousel' ? Math.min(Math.max(post.slides ?? DEFAULT_SLIDES, 2), most ?? 2) : undefined;
  if (format === post.format && slides === post.slides) return post;
  const next = { ...post, format, slides };
  if (slides === undefined) delete next.slides;
  return next;
}

/** Why a format does not fit (code as the database names it), or null. */
export function formatProblem(keys: string[], catalog: Placement[], format?: Format | null, slides?: number | null): { code: string; detail?: string } | null {
  if (!keys.length || !catalog.length) return null;
  const allowed = allowedFormats(keys, catalog);
  if (!allowed.length) return { code: 'NO_COMMON_FORMAT', detail: keys.join(', ') };
  if (!format) return { code: 'FORMAT_REQUIRED', detail: allowed.join('/') };
  if (!allowed.includes(format)) return { code: 'FORMAT_NOT_ALLOWED', detail: `${format} (${allowed.join('/')})` };
  const most = maxSlides(keys, catalog) ?? 2;
  if (format === 'carousel' && (!slides || slides < 2 || slides > most)) return { code: 'SLIDES_REQUIRED', detail: `2-${most}` };
  return null;
}

export interface RequiredFile extends RequiredSize { count: number }

/** Final files a post needs: per shape, the format's media and how many (slides for a carousel). */
export function requiredFiles(keys: string[], catalog: Placement[], format?: Format | null, slides?: number | null): RequiredFile[] {
  return requiredSizes(keys, catalog).map((z) => format
    ? { ...z, media: [format === 'video' ? 'video' : 'image'], count: format === 'carousel' ? slides ?? 2 : 1 }
    : { ...z, count: 1 });
}

/** Whether an uploaded file fits a placement's shape (for choosing a placement's files). */
export function fitsPlacement(width: number, height: number, p: Pick<Placement, 'aspect' | 'min_width' | 'tolerance' | 'width'>): boolean {
  const [w, h] = p.aspect.split(':').map(Number);
  const ratio = w && h ? w / h : 1;
  const min = p.min_width ?? p.width;
  return width >= min && height > 0 && Math.abs(width / height - ratio) / ratio <= (p.tolerance ?? 0) + 1e-9;
}

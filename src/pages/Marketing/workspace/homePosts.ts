/**
 * The posts Marketing home shows, by the Calendar's own rules: a post handed to a platform stands on its publication's
 * day; work with only a planned date stands on that date; a cancelled publication does not count. Riyadh days, weeks
 * from Sunday (B6.5). Pure, so the counts on the home and the days on the Calendar can be checked against each other.
 */
import { publicationState, type Asset, type Content, type Publication, type WorkspaceData } from '@/lib/marketingOS/app';
import type { PostPreviewProps, PreviewFormat } from '@/components/ui/standard/PostPreview';
import { riyadhDay } from './facts';

export type HomePostKind = 'planned' | 'scheduled' | 'published' | 'attention';
export interface HomePost {
  key: string; content: Content; kind: HomePostKind; day: string;
  /** The exact moment, for a post a platform holds; a planned date is a day only. */
  at: string | null;
  platform: string | null; accountId: string | null; placement: string | null;
  /** Its pictures or video: what was handed over, else the design approved for that shape. */
  files: Asset[];
}

/** Sunday to Saturday around a Riyadh day. */
export function weekOf(day: string): { from: string; to: string } {
  const start = new Date(`${day}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - start.getUTCDay());
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}

const vertical = (placement: string | null) => /story|reels|shorts|tiktok/.test(placement ?? '');

function filesOf(data: WorkspaceData, content: Content, placement: string | null, handed: string[]): Asset[] {
  const shown = (asset: Asset | undefined): asset is Asset => Boolean(asset?.file_id) && asset!.kind !== 'document';
  const given = handed.map((id) => data.assets.find((a) => a.file_id === id)).filter(shown);
  if (given.length) return given;
  const roles = vertical(placement) ? ['final_vertical', 'final', 'final_square'] : ['final', 'final_square', 'final_vertical'];
  for (const role of roles) {
    const found = data.links.filter((l) => l.content_id === content.id && l.role === role && !l.superseded_at)
      .map((l) => data.assets.find((a) => a.id === l.asset_id)).filter(shown);
    if (found.length) return found;
  }
  return [];
}

export function homePosts(data: WorkspaceData, inScope: (projectId: string | null) => boolean): HomePost[] {
  const out: HomePost[] = [];
  const handed = new Set<string>();
  const byId = new Map(data.content.map((c) => [c.id, c]));
  const add = (content: Content, publication: Publication | null, kind: HomePostKind, instant: string | null) => {
    const day = riyadhDay(instant);
    if (!day) return;
    const execution = publication && data.execution.find((e) => e.publication_id === publication.id);
    const placement = publication?.placement ?? content.placements?.[0] ?? null;
    out.push({
      key: publication ? `p-${publication.id}` : `c-${content.id}`, content, kind, day, at: publication ? instant : null, placement,
      platform: publication?.platform ?? content.organic_platforms[0] ?? null, accountId: publication?.account_id ?? null,
      files: filesOf(data, content, placement, (execution?.snapshot.files ?? []).map((f) => f.file_id)),
    });
  };
  for (const p of data.publications) {
    const content = byId.get(p.content_id);
    if (p.status === 'cancelled' || !content || !inScope(content.project_id)) continue;
    handed.add(p.content_id);
    const state = publicationState(p, data.execution.find((e) => e.publication_id === p.id));
    add(content, p, state === 'published' ? 'published' : state === 'attention' ? 'attention' : state === 'draft' ? 'planned' : 'scheduled', p.published_at ?? p.scheduled_at);
  }
  for (const c of data.content) if (inScope(c.project_id) && !handed.has(c.id) && c.target_publish_at) add(c, null, 'planned', c.target_publish_at);
  return out.sort((a, b) => a.day.localeCompare(b.day) || (a.at ?? '').localeCompare(b.at ?? ''));
}

/** Work with no date and nothing at a platform: the Calendar's «بلا موعد بعد». */
export const undated = (data: WorkspaceData, inScope: (projectId: string | null) => boolean) =>
  data.content.filter((c) => inScope(c.project_id) && !c.target_publish_at && !data.publications.some((p) => p.content_id === c.id && p.status !== 'cancelled'));

const waiting = (post: HomePost) => post.kind === 'planned' || post.kind === 'scheduled';

/** A week's seven days, Sunday first. */
export function daysOf(day: string): string[] {
  const start = new Date(`${weekOf(day).from}T00:00:00Z`).getTime();
  return Array.from({ length: 7 }, (_, i) => new Date(start + i * 86_400_000).toISOString().slice(0, 10));
}
/** This week's posts; with none, the week of the next one planned, so the card is never empty while something is coming. */
export function postsToShow(posts: HomePost[], today: string): { posts: HomePost[]; days: string[]; thisWeek: boolean } {
  const weekFrom = (day: string) => { const { from, to } = weekOf(day); return { posts: posts.filter((p) => p.day >= from && p.day <= to), days: daysOf(day) }; };
  const week = weekFrom(today);
  if (week.posts.length) return { ...week, thisWeek: true };
  const next = posts.find((p) => p.day > today && waiting(p));
  return next ? { ...weekFrom(next.day), thisWeek: false } : { ...week, thisWeek: false };
}
/** This week's posts counted as the strip shows them: how many in all, still to go out, and held back. */
export function weekCounts(posts: HomePost[], today: string) {
  const { from, to } = weekOf(today);
  const week = posts.filter((p) => p.day >= from && p.day <= to);
  return { total: week.length, goingOut: week.filter((p) => waiting(p) && p.day >= today).length, attention: week.filter((p) => p.kind === 'attention').length };
}
/** The next post to go out, else the last one. */
export const nextPost = (posts: HomePost[], today: string): HomePost | undefined => posts.find((p) => p.day >= today && waiting(p)) ?? posts[posts.length - 1];

export const hasDesign = (post: HomePost): boolean => post.files.length > 0;
/** The post a week or a day opens on: the next one that has a design to show, else the next one. */
export const openingPost = (posts: HomePost[], today: string): HomePost | undefined => nextPost(posts.filter(hasDesign), today) ?? nextPost(posts, today);

/** A list of posts starts with what is held back and what still goes out; a plan whose day has passed follows, and what was posted comes last. */
export function inListOrder(posts: HomePost[], today: string): HomePost[] {
  const rank = (post: HomePost) => (post.kind === 'published' ? 2 : post.kind === 'attention' || post.day >= today ? 0 : 1);
  return [...posts].sort((a, b) => rank(a) - rank(b));
}

const FORMATS: PreviewFormat[] = ['4:5', '9:16', '1:1', '16:9', '1.91:1', '16:19'];
/** How the kit draws it: a story, a Reel, or a post in the feed, in the picture's own shape. */
export function previewShape(post: HomePost): Pick<PostPreviewProps, 'kind' | 'format'> {
  const place = post.placement ?? '', ratio = post.files[0]?.aspect_ratio as PreviewFormat | undefined;
  return { kind: /story/.test(place) ? 'story' : vertical(place) ? 'reel' : 'feed', ...(ratio && FORMATS.includes(ratio) ? { format: ratio } : {}) };
}

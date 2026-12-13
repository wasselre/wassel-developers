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

/** This week's posts; with none, the next ones planned, so the card is never empty while something is coming. */
export function postsToShow(posts: HomePost[], today: string): { posts: HomePost[]; thisWeek: boolean } {
  const { from, to } = weekOf(today);
  const week = posts.filter((p) => p.day >= from && p.day <= to);
  return week.length ? { posts: week, thisWeek: true } : { posts: posts.filter((p) => p.day > to && waiting(p)).slice(0, 5), thisWeek: false };
}
/** Still to go out this week, split as the Calendar splits it. */
export function goingOut(posts: HomePost[], today: string) {
  const left = posts.filter((p) => waiting(p) && p.day >= today && p.day <= weekOf(today).to);
  const planned = left.filter((p) => p.kind === 'planned').length;
  return { total: left.length, planned, scheduled: left.length - planned };
}
/** The next post to go out, else the last one. */
export const nextPost = (posts: HomePost[], today: string): HomePost | undefined => posts.find((p) => p.day >= today && waiting(p)) ?? posts[posts.length - 1];

const FORMATS: PreviewFormat[] = ['4:5', '9:16', '1:1', '16:9', '1.91:1', '16:19'];
/** How the kit draws it: a story, a Reel, or a post in the feed, in the picture's own shape. */
export function previewShape(post: HomePost): Pick<PostPreviewProps, 'kind' | 'format'> {
  const place = post.placement ?? '', ratio = post.files[0]?.aspect_ratio as PreviewFormat | undefined;
  return { kind: /story/.test(place) ? 'story' : vertical(place) ? 'reel' : 'feed', ...(ratio && FORMATS.includes(ratio) ? { format: ratio } : {}) };
}

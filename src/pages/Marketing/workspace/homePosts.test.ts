import { describe, expect, it } from 'vitest';
import type { Asset, Content, Publication, WorkspaceData } from '@/lib/marketingOS/app';
import { daysOf, hasDesign, homePosts, inListOrder, nextPost, openingPost, postsToShow, previewShape, undated, weekCounts, weekOf } from './homePosts';

const FUTURE = '2099-12-15T16:00:00.000Z'; // a Tuesday, 7 pm in Riyadh
const content = (id: string, extra: Partial<Content> = {}) => ({ id, title: id, project_id: 'p1', target_publish_at: null, organic_platforms: ['instagram'], placements: ['instagram_feed'], data: {}, ...extra }) as Content;
const publication = (id: string, content_id: string, extra: Partial<Publication> = {}) => ({ id, content_id, platform: 'instagram', account_id: 'a1', status: 'scheduled', scheduled_at: FUTURE, published_at: null, external_url: null, hold_reason: null, bundle_error: null, ...extra }) as Publication;
const asset = (id: string, kind = 'photo', aspect_ratio = '4:5') => ({ id, file_id: `f-${id}`, kind, aspect_ratio }) as Asset;
const workspace = (rows: Partial<WorkspaceData>) => ({ content: [], publications: [], execution: [], assets: [], links: [], tasks: [], ...rows }) as unknown as WorkspaceData;
const all = () => true;

describe('the posts on Marketing home', () => {
  it('keeps a week from Sunday to Saturday, also across a year', () => {
    expect(weekOf('2026-12-13')).toEqual({ from: '2026-12-13', to: '2026-12-19' });
    expect(weekOf('2026-12-19')).toEqual({ from: '2026-12-13', to: '2026-12-19' });
    expect(daysOf('2026-12-16')).toEqual(['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']);
    expect(weekOf('2027-01-01')).toEqual({ from: '2026-12-27', to: '2027-01-02' });
  });

  it('follows the Calendar: a publication stands on its own day, a plan on its date, a cancelled post goes back to its plan', () => {
    const data = workspace({
      content: [content('handed', { target_publish_at: '2099-12-13T06:00:00Z' }), content('planned', { target_publish_at: '2099-12-14T06:00:00Z' }), content('cancelled', { target_publish_at: '2099-12-16T06:00:00Z' }), content('undated'), content('elsewhere', { project_id: 'p2', target_publish_at: FUTURE })],
      publications: [publication('1', 'handed'), publication('2', 'cancelled', { status: 'cancelled' })],
    });
    const posts = homePosts(data, (id) => id === 'p1');
    expect(posts.map((p) => [p.content.id, p.kind, p.day])).toEqual([['planned', 'planned', '2099-12-14'], ['handed', 'scheduled', '2099-12-15'], ['cancelled', 'planned', '2099-12-16']]);
    expect(posts.map((p) => p.at)).toEqual([null, FUTURE, null]); // only a platform holds an exact time
    expect(undated(data, (id) => id === 'p1').map((c) => c.id)).toEqual(['undated']);
  });

  it('counts the week as the strip shows it, with what is still to go out and what is held back', () => {
    const posts = homePosts(workspace({
      content: ['a', 'b', 'c', 'd'].map((id) => content(id)).concat(content('missed', { target_publish_at: '2099-12-13T06:00:00Z' }), content('plan', { target_publish_at: '2099-12-18T06:00:00Z' })),
      publications: [publication('1', 'a'), publication('2', 'b', { status: 'published', published_at: FUTURE }), publication('3', 'c', { hold_reason: 'account_not_connected' }), publication('4', 'd', { scheduled_at: '2099-12-25T16:00:00Z' })],
    }), all);
    expect(weekCounts(posts, '2099-12-14')).toEqual({ total: 5, goingOut: 2, attention: 1 });
    expect(weekCounts(posts, '2099-12-14').total).toBe(postsToShow(posts, '2099-12-14').posts.length);
    expect(postsToShow(posts, '2099-12-14').posts.map((p) => p.content.id)).toEqual(['missed', 'a', 'b', 'c', 'plan']);
    expect(nextPost(postsToShow(posts, '2099-12-14').posts, '2099-12-14')?.content.id).toBe('a');
  });

  it('shows the week of the next planned post when this week has none, and nothing when nothing is coming', () => {
    const posts = homePosts(workspace({ content: [content('later', { target_publish_at: '2099-12-30T06:00:00Z' })] }), all);
    expect(postsToShow(posts, '2099-12-14')).toMatchObject({ thisWeek: false, posts: [{ content: { id: 'later' } }], days: daysOf('2099-12-30') });
    expect(postsToShow([], '2099-12-14')).toMatchObject({ thisWeek: false, posts: [] });
    expect(nextPost([], '2099-12-14')).toBeUndefined();
  });

  it('opens on the next post that has a design, and on the next post when none has one', () => {
    const days = { past: '2099-12-13', bare: '2099-12-14', drawn: '2099-12-16', later: '2099-12-18' };
    const week = (drawn: string[]) => homePosts(workspace({
      content: Object.entries(days).map(([id, day]) => content(id, { target_publish_at: `${day}T06:00:00Z` })), assets: [asset('a')],
      links: drawn.map((content_id) => ({ content_id, asset_id: 'a', role: 'final', superseded_at: null })) as never,
    }), all);
    expect(openingPost(week(['past', 'drawn', 'later']), '2099-12-14')?.content.id).toBe('drawn');
    expect(openingPost(week(['past']), '2099-12-14')?.content.id).toBe('past');
    expect(openingPost(week([]), '2099-12-14')?.content.id).toBe('bare');
    expect(openingPost([], '2099-12-14')).toBeUndefined();
    expect(week(['drawn']).filter(hasDesign).map((p) => p.content.id)).toEqual(['drawn']);
  });

  it('lists what is held back and what still goes out first, then missed plans, then what was posted', () => {
    const posts = homePosts(workspace({
      content: ['posted', 'held', 'next'].map((id) => content(id)).concat(content('missed', { target_publish_at: '2099-12-13T06:00:00Z' })),
      publications: [publication('1', 'posted', { status: 'published', published_at: '2099-12-13T06:00:00Z' }), publication('2', 'held', { scheduled_at: '2099-12-13T07:00:00Z', hold_reason: 'account_not_connected' }), publication('3', 'next')],
    }), all);
    expect(inListOrder(posts, '2099-12-14').map((p) => p.content.id)).toEqual(['held', 'next', 'missed', 'posted']);
  });

  it('takes the files that were handed over, else the design for that shape, never a replaced one or a document', () => {
    const assets = [asset('feed'), asset('tall', 'video', '9:16'), asset('old'), asset('pdf', 'document')];
    const links = [['feed', 'final'], ['tall', 'final_vertical'], ['old', 'final', '2026-01-01'], ['pdf', 'final']].map(([asset_id, role, superseded_at = null]) => ({ asset_id: asset_id!, role: role!, superseded_at, content_id: 'x' }));
    const files = (placement: string, snapshot: { file_id: string }[] = []) => homePosts(workspace({ assets, links, content: [content('x')], publications: [publication('1', 'x', { placement })],
      execution: [{ publication_id: '1', status: 'submitted', snapshot: { files: snapshot } }] as never }), all)[0]!;
    expect(files('instagram_feed').files.map((f) => f.id)).toEqual(['feed']);
    expect(files('instagram_reels').files.map((f) => f.id)).toEqual(['tall']);
    expect(files('instagram_feed', [{ file_id: 'f-tall' }]).files.map((f) => f.id)).toEqual(['tall']);
    expect(previewShape(files('instagram_reels'))).toEqual({ kind: 'reel', format: '9:16' });
    expect(previewShape(files('facebook_story'))).toEqual({ kind: 'story', format: '9:16' });
    expect(previewShape(files('instagram_feed'))).toEqual({ kind: 'feed', format: '4:5' });
  });
});

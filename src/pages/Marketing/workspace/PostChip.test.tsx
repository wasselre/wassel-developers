import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Asset, AssetLink } from '@/lib/marketingOS/app';
import { contentAsset, PostChip, type PostChipProps } from './PostChip';

vi.mock('@/stores/appStore', () => ({ useAppStore: (pick: (state: { language: string }) => unknown) => pick({ language: 'en' }) }));

const signed = vi.hoisted(() => ({ asked: [] as unknown[], files: {} as Record<string, { thumb: string; full: string }> }));
vi.mock('@/lib/files/signedViewUrlBatch', () => ({ useSignedThumb: (id: string | null) => { signed.asked.push(id); return (id && signed.files[id]) || null; } }));

const asset = (id: string, kind = 'photo', mime_type = 'image/png'): Asset => ({ id, title: id, kind, file_id: `file-${id}`, mime_type, size_bytes: 1, duration_seconds: null, aspect_ratio: '4:5' });
const link = (asset_id: string, role = 'final', superseded_at: string | null = null, content_id = 'c'): AssetLink => ({ asset_id, content_id, role, superseded_at });

describe('the asset that pictures a work', () => {
  it('is the current final file, never a replaced one, a reference or another work’s', () => {
    const data = { assets: ['old', 'ref', 'other', 'now'].map((id) => asset(id)), links: [link('old', 'final', '2026-12-01T00:00:00Z'), link('ref', 'reference'), link('other', 'final', null, 'd'), link('now')] };
    expect(contentAsset(data, 'c')?.file_id).toBe('file-now');
    expect(contentAsset(data, 'nothing')).toBeNull();
  });
  it('is the first slide of a carousel, in the order publishing sends them', () => {
    expect(contentAsset({ assets: [asset('two'), asset('one')], links: [link('one'), link('two')] }, 'c')?.file_id).toBe('file-one');
  });
  it('takes every final size, and a picture before a video, which cannot be drawn small', () => {
    const data = { assets: [asset('film', 'video', 'video/mp4'), asset('tall', 'design')], links: [link('film'), link('tall', 'final_vertical')] };
    expect(contentAsset(data, 'c')?.file_id).toBe('file-tall');
    expect(contentAsset({ ...data, links: [link('film')] }, 'c')).toMatchObject({ file_id: 'file-film', kind: 'video' });
  });
  it('is null when the linked asset cannot be read', () => {
    expect(contentAsset({ assets: [], links: [link('gone')] }, 'c')).toBeNull();
  });
});

describe('the picture chip', () => {
  const draw = (props: Partial<PostChipProps> = {}) => renderToStaticMarkup(<MemoryRouter><PostChip title="Garden view" asset={null} state="Scheduled" tone="scheduled" {...props} /></MemoryRouter>);

  it('keeps a small shape, never a large empty frame, for a work with no picture yet', () => {
    expect(draw({ size: 'card' })).toContain('post-chip--bare');
    expect(draw({ size: 'card' })).toContain('No picture yet');
    expect(draw({ size: 'card', asset: { file_id: 'file-a', url: null, thumb_url: null, kind: 'photo', mime_type: 'image/png' } })).not.toContain('post-chip--bare');
  });
  it('is a link, a button or plain text, by what it is given', () => {
    expect(draw({ to: '/m/content/1' })).toMatch(/^<a .*href="\/m\/content\/1"/);
    expect(draw({ onClick: vi.fn() })).toMatch(/^<button .*type="button"/);
    expect(draw()).toMatch(/^<span/);
  });
  it('says the state, the warning and the platform in words in both sizes', () => {
    for (const size of ['compact', 'card'] as const) {
      const html = draw({ size, state: 'Scheduled at the platform', short: 'Scheduled', flag: 'Facts changed', platform: 'instagram', icon: <i /> });
      expect(html).toContain('>Scheduled at the platform</span>');
      expect(html).toContain('>Facts changed</span>');
      // The short word is for the eye only, and only where the full ones have no room.
      expect(html.includes('<span aria-hidden="true">Scheduled</span>')).toBe(size === 'compact');
      expect(html).toContain('aria-label="Instagram"');
    }
  });
  it('says so when there is no picture, and never draws a stand-in as one', () => {
    expect(draw()).toContain('No picture yet');
    expect(draw()).not.toContain('<img');
    expect(draw({ asset: { file_id: 'f', url: null, thumb_url: null, kind: 'video', mime_type: 'video/mp4' } })).toContain('>Video<');
    const picture = draw({ asset: { file_id: null, url: 'https://example.com/a.png', thumb_url: 'https://example.com/t.png', kind: 'photo' } });
    expect(picture).toContain('src="https://example.com/t.png"');
    expect(picture).not.toContain('No picture yet');
  });
  it('draws a video by its still, never by the video itself, and asks for nothing a public picture already has', () => {
    const film = { file_id: 'film', url: null, thumb_url: null, kind: 'video' as const, mime_type: 'video/mp4' };
    signed.files = { film: { thumb: 'https://example.com/still.jpg', full: 'https://example.com/film.mp4' } };
    expect(draw({ asset: film })).toContain('src="https://example.com/still.jpg"');
    signed.files = { film: { thumb: 'https://example.com/film.mp4', full: 'https://example.com/film.mp4' } };
    expect(draw({ asset: film })).not.toContain('<img');
    expect(draw({ asset: film })).toContain('>Video<');
    signed.asked = [];
    draw({ asset: { file_id: 'f', url: 'https://example.com/a.png', thumb_url: 'https://example.com/t.png', kind: 'photo' } });
    expect(signed.asked).toEqual([null]);
  });
});

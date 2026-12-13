/**
 * What every lane's sample data shares: ids, days, sample pictures and the shape of a lane's file. Sample data only;
 * nothing here reaches a platform, an AI or the app's database.
 */
import artwork from './artwork.json';
import reel from './media/sample-reel.mp4';
import type { WorkspaceData } from '@/lib/marketingOS/app';

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const day = (offset: number, hour = 9) => {
  const d = new Date(Date.now() + offset * 86_400_000);
  d.setUTCHours(hour - 3, 0, 0, 0);
  return d.toISOString();
};
export const P1 = uuid(1), P2 = uuid(2), P3 = uuid(3), ME = uuid(4), OTHER = uuid(5);

/** A sample picture: a drawn building in one of four moods, at any size. Customer artwork, so it keeps its own colours. */
const MOODS = artwork.moods;
export type Ratio = '4:5' | '9:16' | '1:1' | '16:9' | '1.91:1' | '16:19' | '210:297';
const SIZE: Record<Ratio, [number, number]> = { '4:5': [1080, 1350], '9:16': [1080, 1920], '1:1': [1080, 1080], '16:9': [1600, 900], '1.91:1': [1200, 628], '16:19': [1280, 1520], '210:297': [1050, 1485] };

export function picture(seed: number, ratio: Ratio = '4:5', words = ''): string {
  const m = MOODS[seed % MOODS.length]!;
  const [w, h] = SIZE[ratio];
  const floors = 5 + (seed % 4), bw = w * 0.42, bh = h * 0.46, x = w * (0.16 + (seed % 3) * 0.08), y = h * 0.84 - bh;
  const windows = Array.from({ length: floors * 4 }, (_, i) => {
    const cw = bw / 4, ch = bh / floors;
    return `<rect x="${x + (i % 4) * cw + cw * 0.2}" y="${y + Math.floor(i / 4) * ch + ch * 0.22}" width="${cw * 0.6}" height="${ch * 0.5}" rx="4" fill="${m.glass}" opacity="${(i * 7 + seed) % 5 === 0 ? 0.45 : 0.9}"/>`;
  }).join('');
  const line = words ? `<text x="${w / 2}" y="${h * 0.17}" text-anchor="middle" font-family="Tajawal, sans-serif" font-weight="800" font-size="${w * 0.078}" fill="${m.ink}">${words}</text>` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${m.sky}"/><circle cx="${w * 0.8}" cy="${h * 0.3}" r="${w * 0.1}" fill="${m.sun}"/><rect y="${h * 0.84}" width="${w}" height="${h * 0.16}" fill="${m.ground}"/><path d="M${x + bw} ${y + bh * 0.22} l${w * 0.2} ${h * 0.04} v${bh * 0.78 - h * 0.04} h-${w * 0.2} z" fill="${m.side}"/><rect x="${x}" y="${y}" width="${bw}" height="${bh}" fill="${m.wall}"/>${windows}${line}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/** One sample file: the preview answers its private link with the picture. */
export interface SampleFile { id: string; name: string; /** The picture, or a video's still. */ still: string; url: string; width: number; height: number; kind: 'image' | 'video' | 'pdf' }
export const files = new Map<string, SampleFile>();
export function sampleFile(n: number, seed: number, ratio: Ratio, name: string, kind: SampleFile['kind'] = 'image', words = ''): string {
  const id = uuid(n), [width, height] = SIZE[ratio];
  const still = picture(seed, ratio, words);
  // Every sample video is the same six seconds, drawn by us.
  files.set(id, { id, name, still, url: kind === 'video' ? reel : still, width, height, kind });
  return id;
}
export const storagePath = (fileId: string) => `sample/${fileId}`;
export const stillPath = (fileId: string) => `still/${fileId}`;

export interface Request { method: string; path: string; query: URLSearchParams; body: Record<string, unknown> }
export const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/**
 * One lane's sample data. `enrich` adds to the workspace every page shares; `answer` answers the app's own requests
 * (an `/api/…` action, a `/rest/v1/rpc/<name>` or a `/rest/v1/<table>` read) or returns null for the next lane. 'never' leaves it waiting, to show a page while it loads.
 */
export interface Lane {
  name: string;
  enrich?: (data: WorkspaceData) => void;
  answer?: (request: Request) => Response | 'never' | null;
}

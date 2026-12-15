import { isolatedHandler } from './_lib/isolation.js';
/**
 * /api/campaign-link?code=<8 hex> — the public /c/<code> address printed on a campaign's billboard, brochure or stand
 * (docs/marketing/campaigns.md). No account: app_mkt_campaign_link_hit (service role only) counts the scan and says
 * where it goes; campaignLinkTarget builds the redirect. Nothing about the person is stored.
 */
import { makeServiceClient } from './_lib/serviceClient.js';
import { campaignLinkTarget, type LinkHit } from '../src/lib/isolation/campaignLinks.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'], // next to the database; see docs/database-region.md
};

const page = (status: number, ar: string, en: string) => new Response(
  `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${en}</title>`
  + `<body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;text-align:center;color:#1f2937"><div><p style="font-size:18px">${ar}</p><p dir="ltr" style="color:#6b7280">${en}</p></div></body></html>`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });

// A light per-instance limit on one caller's requests, held in memory only and never stored: past 60 in a minute the
// caller is asked to wait. The database also stops counting a link's scans past 120 a minute.
const WINDOW_MS = 60_000, PER_CALLER = 60;
const callers = new Map<string, { start: number; n: number }>();
function tooMany(req: Request, now = Date.now()): boolean {
  const who = req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '';
  if (!who) return false;
  if (callers.size > 5000) for (const [k, v] of callers) if (now - v.start > WINDOW_MS) callers.delete(k);
  const seen = callers.get(who);
  if (!seen || now - seen.start > WINDOW_MS) { callers.set(who, { start: now, n: 1 }); return false; }
  seen.n += 1;
  return seen.n > PER_CALLER;
}

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  if (tooMany(req)) return new Response('Too many requests', { status: 429, headers: { 'Retry-After': '60', 'Cache-Control': 'no-store' } });
  const code = new URL(req.url).searchParams.get('code')?.toLowerCase() ?? '';
  if (!/^[0-9a-f]{8}$/.test(code)) return page(404, 'هذا الرابط غير موجود.', 'This link does not exist.');
  const db = makeServiceClient('api:campaign-link');
  if (!db) return page(503, 'الخدمة غير متاحة الآن، حاول بعد قليل.', 'Temporarily unavailable.');
  // A HEAD (link previews, scanners checking the address) is answered without counting a scan.
  if (req.method === 'HEAD') return new Response(null, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  const { data, error } = await db.rpc('app_mkt_campaign_link_hit', { p_code: code });
  if (error) {
    console.error('[campaign-link] failed:', String(error.message ?? '').slice(0, 200));
    return page(503, 'الخدمة غير متاحة الآن، حاول بعد قليل.', 'Temporarily unavailable.');
  }
  const target = campaignLinkTarget(data as LinkHit);
  if (!target) return page(404, 'انتهى هذا الرابط أو أُوقف.', 'This link has ended or been switched off.');
  return new Response(null, { status: 302, headers: { Location: target, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}

export default isolatedHandler(handler);

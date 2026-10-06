import { next } from '@vercel/functions';
import { apiPathEnabled } from './src/lib/isolation/policy';

export default function middleware(request: Request) {
  // Keep this boundary self-contained: routing middleware runs before Node API handlers.
  // Only deployment metadata is available during the foundation phase.
  const path = new URL(request.url).pathname;
  if (!apiPathEnabled(path)) {
    return Response.json({ error: 'This capability is disabled during Alkhoyool setup.', code: 'CAPABILITY_DISABLED' }, { status: 503 });
  }
  if (path !== '/api/version') return next();
  const raw = (process.env.VERCEL_GIT_COMMIT_SHA ?? '').trim();
  return Response.json({
    sha: raw && !/^0+$/.test(raw) ? raw.slice(0, 12) : 'unknown',
    deployedAt: process.env.VERCEL_DEPLOYMENT_CREATED_AT ?? null,
  }, { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0', 'CDN-Cache-Control': 'no-store' } });
}

export const config = { matcher: ['/api/:path*'] };

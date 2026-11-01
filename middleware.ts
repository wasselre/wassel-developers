import { next } from '@vercel/functions';
import { apiPathEnabled, deploymentBound, UNBOUND_RESPONSE } from './src/lib/isolation/policy.js';

export default function middleware(request: Request) {
  // Share the capability boundary with Node handlers using native ESM imports.
  // Enabled routes continue to their authenticated handlers; version stays public.
  const path = new URL(request.url).pathname;
  if (path !== '/api/version' && !deploymentBound()) return Response.json(UNBOUND_RESPONSE, { status: 503 });
  if (!apiPathEnabled(path)) {
    return Response.json({ error: 'This capability is disabled for this deployment.', code: 'CAPABILITY_DISABLED' }, { status: 503 });
  }
  if (path !== '/api/version') return next();
  const raw = (process.env.VERCEL_GIT_COMMIT_SHA ?? '').trim();
  return Response.json({
    sha: raw && !/^0+$/.test(raw) ? raw.slice(0, 12) : 'unknown',
    deployedAt: process.env.VERCEL_DEPLOYMENT_CREATED_AT ?? null,
  }, { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0', 'CDN-Cache-Control': 'no-store' } });
}

export const config = { matcher: ['/api/:path*'] };

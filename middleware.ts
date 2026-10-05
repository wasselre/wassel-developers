import { next } from '@vercel/functions';
import { apiPathEnabled } from './src/lib/isolation/policy.js';

export default function middleware(request: Request) {
  if (!apiPathEnabled(new URL(request.url).pathname)) {
    return Response.json({ error: 'This capability is disabled during Alkhoyool setup.', code: 'CAPABILITY_DISABLED' }, { status: 503 });
  }
  return next();
}

export const config = { matcher: ['/api/:path*'] };

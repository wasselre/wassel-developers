import './networkIsolation.js';
import { apiPathEnabled, deploymentBound, UNBOUND_RESPONSE } from '../../src/lib/isolation/policy.js';

/** Handles both Web Request/Response and Node serverless handlers. */
export function isolatedHandler<T extends (...args: any[]) => any>(handler: T): T {
  return (async (...args: Parameters<T>) => {
    const req = args[0] as { url?: string };
    const pathname = new URL(req.url ?? '/', 'https://app.invalid').pathname;
    const payload = pathname !== '/api/version' && !deploymentBound() ? UNBOUND_RESPONSE
      : !apiPathEnabled(pathname) ? { error: 'This capability is disabled for this deployment.', code: 'CAPABILITY_DISABLED' } : null;
    if (payload) {
      const res = args[1] as { statusCode: number; setHeader(name: string, value: string): void; end(body: string): void } | undefined;
      if (res) {
        res.statusCode = 503;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(payload));
        return;
      }
      return Response.json(payload, { status: 503 });
    }
    return handler(...args);
  }) as T;
}

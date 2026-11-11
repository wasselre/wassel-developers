import './networkIsolation.js';
import { apiPathEnabled, deploymentBound, UNBOUND_RESPONSE } from '../../src/lib/isolation/policy.js';
import { moduleByKey, moduleForApiPath } from '../../src/lib/modules/manifest.js';
import { requireModule } from './modules.js';

/**
 * Handles both Web Request/Response and Node serverless handlers. `route` is the API path the
 * handler serves when a middleware rewrite hands it requests under other addresses (the company
 * website's pages, docs/website.md): the capability is checked for that route, not the address.
 */
export function isolatedHandler<T extends (...args: any[]) => any>(handler: T, route?: string): T {
  return (async (...args: Parameters<T>) => {
    const req = args[0] as { url?: string };
    const pathname = route ?? new URL(req.url ?? '/', 'https://app.invalid').pathname;
    const payload = pathname !== '/api/version' && !deploymentBound() ? UNBOUND_RESPONSE
      : !apiPathEnabled(pathname) ? { error: 'This capability is disabled for this deployment.', code: 'CAPABILITY_DISABLED' } : null;
    if (payload) {
      // An Edge handler's second argument is its context, which has no setHeader.
      const res = args[1] as { statusCode: number; setHeader?(name: string, value: string): void; end(body: string): void } | undefined;
      if (typeof res?.setHeader === 'function') {
        res.statusCode = 503;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(payload));
        return;
      }
      return Response.json(payload, { status: 503 });
    }
    const moduleKey = moduleForApiPath(pathname);
    if (pathname !== '/api/version' && moduleKey && !moduleByKey(moduleKey)?.alwaysOn) {
      const gate = await requireModule(moduleKey);
      if (!gate.ok) {
        const gatePayload = {
          error: gate.status === 403 ? "This module is not in this company's plan." : 'Module state is temporarily unavailable.',
          code: gate.code,
        };
        const res = args[1] as { statusCode: number; setHeader?(name: string, value: string): void; end(body: string): void } | undefined;
        if (typeof res?.setHeader === 'function') {
          res.statusCode = gate.status;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(gatePayload));
          return;
        }
        return Response.json(gatePayload, { status: gate.status });
      }
    }
    return handler(...args);
  }) as T;
}

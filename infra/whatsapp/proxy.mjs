import {
  canCreateSession, createTokenBucket, decideRequest, decodeGatewayPath,
  filterTenantSessions, legacyTenant, tenantForKey, validateTenantTable,
} from './tenancy.mjs';

const MAX_BODY = 25 * 1024 * 1024;
const defaultRateLimiter = createTokenBucket();
const defaultCreationQueues = new Map();
const fail = (status, error) => Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });
const jsonRoute = (path, method) => path === '/api/sessions' && method === 'POST' || /^\/api\/send(?:Text|Image|Video|Voice|File|Seen|LinkPreview)$/.test(path);

async function exclusiveCreate(queues, tenant, operation) {
  const previous = queues.get(tenant.tenant) ?? Promise.resolve();
  let release;
  const current = new Promise(resolve => { release = resolve; });
  queues.set(tenant.tenant, current);
  await previous;
  try { return await operation(); }
  finally {
    release();
    if (queues.get(tenant.tenant) === current) queues.delete(tenant.tenant);
  }
}

export async function proxyWaha(request, {
  gatewayOrigin, apiKey, proxySecret, tenants, internalGateway = false,
  maxSessions, ratePerMinute, rateLimiter = defaultRateLimiter,
  creationQueues = defaultCreationQueues, rawUrl,
  fetchImpl = fetch, onEvent,
}) {
  let tenant = null;
  let route = 'invalid';
  const emit = status => {
    try { onEvent?.({ tenant: tenant?.tenant ?? 'unknown', route, status }); } catch { }
  };
  const respond = (status, error) => { emit(status); return fail(status, error); };

  let table;
  try { table = tenants ? validateTenantTable(tenants) : legacyTenant(proxySecret, { maxSessions, ratePerMinute }); }
  catch { return respond(503, 'Gateway tenants are not configured'); }
  tenant = tenantForKey(table, request.headers.get('x-app-proxy-secret'));
  if (!tenant) return respond(401, 'Unauthorized');

  let origin;
  try { origin = new URL(gatewayOrigin); } catch { return respond(503, 'Gateway is not configured'); }
  const privateDocker = internalGateway && origin.origin === 'http://gateway:3000';
  if ((!privateDocker && (origin.protocol !== 'https:' || origin.port)) || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash || !apiKey) return respond(503, 'Gateway binding is invalid');

  const normalizedUrl = new URL(request.url);
  const original = rawUrl ?? normalizedUrl.pathname.slice('/waha'.length) + normalizedUrl.search;
  const apiUrl = original.startsWith('/waha/') ? original.slice('/waha'.length) : original;
  if (!apiUrl.startsWith('/api/')) return respond(404, 'Unsupported gateway route');
  const question = apiUrl.indexOf('?');
  const rawPath = question < 0 ? apiUrl : apiUrl.slice(0, question);
  const rawQuery = question < 0 ? '' : apiUrl.slice(question + 1);
  let path;
  try { path = decodeGatewayPath(rawPath); } catch { return respond(400, 'Invalid gateway path'); }
  if (!rateLimiter.consume(tenant)) {
    route = 'rate-limit';
    return respond(429, 'Rate limit exceeded');
  }

  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (!Number.isFinite(declaredLength) || declaredLength > MAX_BODY) return respond(413, 'Body too large');
  const body = ['GET', 'HEAD'].includes(request.method) ? undefined : new Uint8Array(await request.arrayBuffer());
  if (body && body.length > MAX_BODY) return respond(413, 'Body too large');

  let payload;
  const contentType = request.headers.get('content-type') ?? '';
  if (body && (jsonRoute(path, request.method) || contentType.toLowerCase().includes('application/json'))) {
    try { payload = JSON.parse(new TextDecoder().decode(body)); } catch { return respond(400, 'JSON body required'); }
  }
  const decision = decideRequest({ tenant, method: request.method, path, query: new URLSearchParams(rawQuery), body: payload });
  route = decision.route;
  if (!decision.ok) return respond(decision.status, decision.error);

  const upstream = async (targetPath, options) => fetchImpl(origin.origin + targetPath, {
    ...options, redirect: 'error', signal: AbortSignal.timeout(25_000),
    headers: { 'X-Api-Key': apiKey, ...(request.headers.get('content-type') ? { 'Content-Type': request.headers.get('content-type') } : {}) },
  });

  try {
    const query = new URLSearchParams(rawQuery);
    if (route === 'sessions.list') query.delete('all');
    const search = query.toString();
    const forward = async () => {
      const response = await upstream(rawPath + (search ? `?${search}` : ''), { method: request.method, body });
      if (route === 'sessions.list') {
        if (!response.ok) return respond(502, 'Gateway request failed');
        const filtered = filterTenantSessions(await response.json(), tenant);
        emit(response.status);
        return Response.json(filtered, { status: response.status, headers: { 'Cache-Control': 'no-store' } });
      }
      emit(response.status);
      return new Response(response.body, {
        status: response.status,
        headers: { 'Content-Type': response.headers.get('content-type') ?? 'application/octet-stream', 'Cache-Control': 'no-store' },
      });
    };

    if (decision.create) {
      return await exclusiveCreate(creationQueues, tenant, async () => {
        const current = await upstream('/api/sessions', { method: 'GET' });
        if (!current.ok) return respond(502, 'Gateway request failed');
        const sessions = await current.json();
        if (!canCreateSession(tenant, sessions)) return respond(403, 'Tenant session limit reached');
        return await forward();
      });
    }
    return await forward();
  } catch {
    return respond(502, 'Gateway request failed');
  }
}

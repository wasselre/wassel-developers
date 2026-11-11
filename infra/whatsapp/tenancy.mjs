import { createHash, timingSafeEqual } from 'node:crypto';

const sessionPattern = /^app_[a-z0-9_]{1,48}$/;
const failure = (status, error, route = 'invalid') => ({ ok: false, status, error, route });

export function validateTenantTable(entries) {
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('A non-empty gateway tenant table is required');
  if (entries.some(entry => entry?.legacy === true) && entries.length !== 1) throw new Error('A legacy tenant cannot share a gateway');
  const names = new Set();
  const hashes = new Set();
  return entries.map(entry => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Invalid gateway tenant');
    if (!/^[a-z][a-z0-9]{1,15}$/.test(entry.tenant ?? '') || names.has(entry.tenant)) throw new Error('Tenant names must be unique lowercase identifiers');
    if (!/^[0-9a-f]{64}$/.test(entry.keySha256 ?? '') || hashes.has(entry.keySha256)) throw new Error('Tenant key hashes must be unique SHA-256 values');
    const legacy = entry.legacy === true;
    const prefix = legacy ? 'app_' : `app_${entry.tenant}_`;
    if (entry.prefix !== prefix) throw new Error('Tenant prefix does not match its isolation mode');
    if (!Number.isSafeInteger(entry.maxSessions) || entry.maxSessions < 1) throw new Error('Tenant maxSessions must be a positive integer');
    if (!Number.isSafeInteger(entry.ratePerMinute) || entry.ratePerMinute < 1) throw new Error('Tenant ratePerMinute must be a positive integer');
    names.add(entry.tenant);
    hashes.add(entry.keySha256);
    return Object.freeze({ tenant: entry.tenant, keySha256: entry.keySha256, prefix, maxSessions: entry.maxSessions, ratePerMinute: entry.ratePerMinute, legacy });
  });
}

export const normalizeTenants = validateTenantTable;

export function legacyTenant(secret, { maxSessions = 1, ratePerMinute = 60 } = {}) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('A legacy relay secret is required');
  return validateTenantTable([{
    tenant: 'legacy', keySha256: createHash('sha256').update(secret).digest('hex'),
    prefix: 'app_', maxSessions, ratePerMinute, legacy: true,
  }]);
}

export function tenantForKey(tenants, presentedKey) {
  const digest = createHash('sha256').update(typeof presentedKey === 'string' ? presentedKey : '').digest();
  for (const tenant of tenants) {
    const expected = Buffer.from(tenant.keySha256, 'hex');
    if (expected.length === digest.length && timingSafeEqual(expected, digest)) return tenant;
  }
  return null;
}

export function decodeGatewayPath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.startsWith('/api/')) throw new Error('Invalid gateway path');
  if (/%2f|%5c|%25/i.test(rawPath) || /\\/.test(rawPath)) throw new Error('Invalid gateway path');
  let decoded;
  try { decoded = decodeURIComponent(rawPath); } catch { throw new Error('Invalid gateway path'); }
  if (/%[0-9a-f]{2}|\.\.|\\|[\0-\x1f\x7f]/i.test(decoded)) throw new Error('Invalid gateway path');
  return decoded;
}

export function ownsSession(name, tenant) {
  return typeof name === 'string' && sessionPattern.test(name) && name.startsWith(tenant.prefix) && (tenant.legacy || name.length > tenant.prefix.length);
}

function checkIdentifier(value, tenant, chatId = false) {
  if (value === undefined || value === null) return null;
  if (chatId && (typeof value !== 'string' || !/^app_[a-z0-9_]/i.test(value))) return null;
  return ownsSession(value, tenant) ? null : failure(403, 'Session is outside the tenant scope');
}

export function decideRequest({ tenant, method, path, query = new URLSearchParams(), body, sessionCount }) {
  if (typeof path !== 'string' || !path.startsWith('/api/') || /%[0-9a-f]{2}|\.\.|\\|[\0-\x1f\x7f]/i.test(path)) return failure(400, 'Invalid gateway path');
  if (typeof query === 'string') query = new URLSearchParams(query);
  let route = 'invalid';
  let create = false;

  if (path === '/api/sessions') {
    if (method === 'GET') route = 'sessions.list';
    else if (method === 'POST') {
      route = 'sessions.create';
      create = true;
      if (!body || typeof body !== 'object' || Array.isArray(body)) return failure(400, 'JSON body required', route);
      if (!ownsSession(body.name, tenant)) return failure(403, 'Session is outside the tenant scope', route);
      if (Number.isSafeInteger(sessionCount) && sessionCount >= tenant.maxSessions) return failure(403, 'Tenant session limit reached', route);
    } else return failure(405, 'Unsupported method', 'sessions');
  } else {
    const send = path.match(/^\/api\/send(?:Text|Image|Video|Voice|File|Seen|LinkPreview)$/);
    const sessionRoute = path.match(/^\/api\/sessions\/(app_[a-z0-9_]+)(?:\/(start|restart|stop))?$/);
    const fileRoute = path.match(/^\/api\/files\/(app_[a-z0-9_]+)\/([^/]+)$/);
    const resourceRoute = path.match(/^\/api\/(app_[a-z0-9_]+)\/(auth\/(?:qr|request-code)|chats|lids|contacts|groups)(?:\/[^?#]*)?$/);
    let session;
    if (send) {
      route = 'message.send';
      if (method !== 'POST') return failure(405, 'Unsupported method', route);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return failure(400, 'JSON body required', route);
      if (!ownsSession(body.session, tenant)) return failure(403, 'Session is outside the tenant scope', route);
    } else if (sessionRoute) {
      session = sessionRoute[1];
      const action = sessionRoute[2];
      route = action ? `session.${action}` : 'session.get';
      if (action ? method !== 'POST' : method !== 'GET') return failure(405, 'Unsupported method', route);
    } else if (fileRoute) {
      session = fileRoute[1];
      route = 'file.read';
      if (method !== 'GET') return failure(405, 'Unsupported method', route);
    } else if (resourceRoute) {
      session = resourceRoute[1];
      const resource = resourceRoute[2];
      route = resource.startsWith('auth/') ? 'session.auth' : 'session.resource';
      if (resource === 'auth/request-code' && (method !== 'POST' || query.size)) return failure(405, 'Unsupported pairing request', route);
      if (resource === 'auth/qr' && method !== 'GET') return failure(405, 'Unsupported method', route);
      if (!resource.startsWith('auth/') && !['GET', 'POST', 'PUT', 'DELETE'].includes(method)) return failure(405, 'Unsupported method', route);
      if (method === 'DELETE' && !resource.startsWith('chats')) return failure(405, 'Unsupported method', route);
    } else return failure(403, 'Gateway route is outside the session scope');
    if (session && !ownsSession(session, tenant)) return failure(403, 'Session is outside the tenant scope', route);
  }

  for (const name of ['session', 'name']) {
    for (const value of query.getAll(name)) {
      const denied = checkIdentifier(value, tenant);
      if (denied) return { ...denied, route };
    }
  }
  for (const value of query.getAll('chatId')) {
    const denied = checkIdentifier(value, tenant, true);
    if (denied) return { ...denied, route };
  }
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    for (const name of ['session', 'name']) {
      const denied = checkIdentifier(body[name], tenant);
      if (denied) return { ...denied, route };
    }
    const denied = checkIdentifier(body.chatId, tenant, true);
    if (denied) return { ...denied, route };
  }
  return { ok: true, status: 200, route, create };
}

export function evaluateTenantRequest({ method, path, body, tenant, sessionCount }) {
  const value = String(path ?? '');
  const question = value.indexOf('?');
  try {
    return decideRequest({
      tenant, method, body, sessionCount,
      path: decodeGatewayPath(question < 0 ? value : value.slice(0, question)),
      query: new URLSearchParams(question < 0 ? '' : value.slice(question + 1)),
    });
  } catch { return failure(400, 'Invalid gateway path'); }
}

export function filterTenantSessions(payload, tenant) {
  const own = value => value && typeof value === 'object' && ownsSession(value.name, tenant);
  if (Array.isArray(payload)) return payload.filter(own);
  if (payload && typeof payload === 'object' && Array.isArray(payload.sessions)) return { ...payload, sessions: payload.sessions.filter(own) };
  throw new Error('Gateway returned an invalid session list');
}

export function canCreateSession(tenant, payload) {
  const sessions = filterTenantSessions(payload, tenant);
  return Array.isArray(sessions) && sessions.length < tenant.maxSessions;
}

export function consumeToken(bucket, ratePerMinute, now = Date.now()) {
  const elapsed = Math.max(0, now - bucket.updatedAt);
  const tokens = Math.min(ratePerMinute, bucket.tokens + elapsed * ratePerMinute / 60_000);
  if (tokens < 1) return { allowed: false, bucket: { tokens, updatedAt: now } };
  return { allowed: true, bucket: { tokens: tokens - 1, updatedAt: now } };
}

export function createTokenBucket(now = () => Date.now()) {
  const buckets = new Map();
  return {
    consume(tenant) {
      const previous = buckets.get(tenant.tenant) ?? { tokens: tenant.ratePerMinute, updatedAt: now() };
      const result = consumeToken(previous, tenant.ratePerMinute, now());
      buckets.set(tenant.tenant, result.bucket);
      return result.allowed;
    },
  };
}

export function createTenantLogger(write = line => console.log(line)) {
  const counters = new Map();
  return ({ tenant, route }) => {
    if (!tenant || tenant === 'unknown' || !route) return;
    const key = `${tenant}:${route}`;
    const count = (counters.get(key) ?? 0) + 1;
    counters.set(key, count);
    write(JSON.stringify({ tenant, route, count }));
  };
}

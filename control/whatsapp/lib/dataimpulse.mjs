import { redact } from './security.mjs';

export const DATAIMPULSE_BASE_URL = 'https://api.dataimpulse.com/reseller/';
const sleepDefault = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function allow(body, fields) {
  return Object.fromEntries(fields.filter(field => body?.[field] !== undefined).map(field => [field, body[field]]));
}

function subuserId(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error('subuser_id must be a positive integer');
  return value;
}

function publicRequest(path, method, body, query) {
  const url = new URL(path, DATAIMPULSE_BASE_URL);
  for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, String(value));
  return {
    url: url.toString(), method,
    headers: { Authorization: '[redacted]', ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
    ...(method === 'POST' ? { body: redact(body) } : {}),
  };
}

export function stickySession({ login, countryCode, sessionMinutes = 30, sessionId, port = 10000, protocol = 'http' }) {
  if (typeof login !== 'string' || !login) throw new Error('A proxy login is required');
  // Saudi Arabia is not assigned a hard-coded country code: the published spec marks it unverified. Supply it from reviewed settings.
  if (typeof countryCode !== 'string' || !/^[a-z]{2}$/.test(countryCode)) throw new Error('A verified lowercase two-letter country code setting is required');
  if (!Number.isSafeInteger(sessionMinutes) || sessionMinutes < 1 || sessionMinutes > 120) throw new Error('Sticky session minutes must be between 1 and 120');
  if (!Number.isSafeInteger(port) || port < 10000 || port > 20000) throw new Error('Sticky gateway ports must be between 10000 and 20000');
  if (!['http', 'socks5'].includes(protocol)) throw new Error('Only documented http and socks5 proxy protocols are supported');
  const parameters = [`cr.${countryCode}`, `sessttl.${sessionMinutes}`];
  if (sessionId !== undefined) {
    if (typeof sessionId !== 'string' || !/^[a-z0-9_-]{1,64}$/i.test(sessionId)) throw new Error('Invalid sticky session id');
    parameters.push(`sessid.${sessionId}`);
  }
  return { host: 'gw.dataimpulse.com', port, protocol, username: `${login}__${parameters.join(';')}` };
}

export function createDataImpulseClient({
  login,
  password,
  fetchImpl,
  now = () => Date.now(),
  sleep = sleepDefault,
  retries = 2,
  tokenCache = {},
  actor = 'control-service',
} = {}) {
  if (typeof login !== 'string' || !login || typeof password !== 'string' || !password) throw new Error('DataImpulse reseller API credentials are required');
  let cachedToken = tokenCache.token;
  let tokenExpiresAt = Number(tokenCache.expiresAt ?? 0);

  async function token() {
    if (cachedToken && tokenExpiresAt - 60_000 > now()) return cachedToken;
    if (typeof fetchImpl !== 'function') throw new Error('A fetch implementation is required for token login');
    const form = new FormData();
    form.set('login', login);
    form.set('password', password);
    const response = await fetchImpl(new URL('user/token/get', DATAIMPULSE_BASE_URL).toString(), {
      method: 'POST', body: form, signal: AbortSignal.timeout(15_000),
    });
    if (response?.ok === false || Number(response?.status ?? 200) >= 400) throw new Error('DataImpulse token login failed');
    const result = await response.json();
    if (typeof result?.token !== 'string' || !result.token) throw new Error('DataImpulse returned no token');
    cachedToken = result.token;
    tokenExpiresAt = now() + 24 * 60 * 60 * 1000;
    tokenCache.token = cachedToken;
    tokenCache.expiresAt = tokenExpiresAt;
    return cachedToken;
  }

  async function request(path, { method = 'GET', body, query, read = method === 'GET', apply = false } = {}) {
    if (!read && apply !== true) return { dryRun: true, request: publicRequest(path, method, body, query) };
    if (typeof fetchImpl !== 'function') {
      if (!read && apply === true) throw new Error('Applying a DataImpulse call requires an injected fetch implementation');
      return { dryRun: true, request: publicRequest(path, method, body, query) };
    }
    const attempts = read ? Math.max(1, retries + 1) : 1;
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        const auth = await token();
        const url = new URL(path, DATAIMPULSE_BASE_URL);
        for (const [key, value] of Object.entries(query ?? {})) {
          if (value !== undefined) url.searchParams.set(key, String(value));
        }
        // Non-token reseller POST body encoding is not documented (spec file); JSON is used and non-2xx answers fail defensively.
        const response = await fetchImpl(url.toString(), {
          method,
          headers: {
            Authorization: `Bearer ${auth}`,
            ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
          signal: AbortSignal.timeout(15_000),
        });
        const status = Number(response?.status ?? (response?.ok ? 200 : 500));
        if (status >= 500 && read && attempt + 1 < attempts) { lastError = new Error('DataImpulse is temporarily unavailable'); continue; }
        if (response?.ok === false || status < 200 || status >= 300) throw new Error(`DataImpulse request failed (${status})`);
        const result = await response.json();
        if (Number(result?.status_code ?? 200) >= 400 || result?.success === false) throw new Error('DataImpulse refused the request');
        return result;
      } catch (error) {
        lastError = error;
        if (!read || attempt + 1 >= attempts || !/temporarily unavailable|fetch|network|timeout|aborted/i.test(error?.message ?? '')) break;
      }
    }
    throw lastError ?? new Error('DataImpulse request failed');
  }

  return {
    token,
    createSubUser(body = {}, control = {}) {
      const request = allow(body, ['label', 'sticky_range', 'threads', 'allowed_ips', 'default_pool_parameters', 'pool_type']);
      if (typeof request.label !== 'string' || !request.label) throw new Error('A sub-user label is required');
      if (request.pool_type !== undefined && !['datacenter', 'residential', 'mobile'].includes(request.pool_type)) throw new Error('Unsupported sub-user pool_type');
      if (request.sticky_range) {
        const { start, end } = request.sticky_range;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 10000 || end > 30000 || start > end) throw new Error('Invalid documented sub-user sticky_range');
      }
      return requestApi('sub-user/create', { method: 'POST', body: request, read: false, apply: control.apply });
    },
    getSubUser(id) {
      return requestApi('sub-user/get', { query: { subuser_id: subuserId(id) } });
    },
    updateSubUser(body = {}, control = {}) {
      const request = allow(body, ['subuser_id', 'label', 'sticky_range', 'threads']);
      request.subuser_id = subuserId(request.subuser_id);
      return requestApi('sub-user/update', { method: 'POST', body: request, read: false, apply: control.apply });
    },
    resetSubUserPassword(id, control = {}) {
      return requestApi('sub-user/reset-password', { method: 'POST', body: { subuser_id: subuserId(id) }, read: false, apply: control.apply });
    },
    setDefaultPoolParameters(id, parameters, control = {}) {
      return requestApi('sub-user/set-default-pool-parameters', {
        method: 'POST', body: { subuser_id: subuserId(id), default_pool_parameters: parameters }, read: false, apply: control.apply,
      });
    },
    usage(id, period = 'month') {
      if (!['week', 'month', '3months', '6months'].includes(period)) throw new Error('Unsupported usage period');
      return requestApi('sub-user/usage-stat/get', { query: { subuser_id: subuserId(id), period } });
    },
    usageDetail(id, { period = 'month', limit = 100, offset = 0, datetime_aggregate = 'day' } = {}) {
      if (!['week', 'month'].includes(period) || !['minute', 'hour', 'day'].includes(datetime_aggregate)) throw new Error('Unsupported usage detail parameters');
      return requestApi('sub-user/usage-stat/detail', { query: { subuser_id: subuserId(id), period, limit, offset, datetime_aggregate } });
    },
    balance() { return requestApi('user/balance'); },
    subUserBalance(id) { return requestApi('sub-user/balance/get', { query: { subuser_id: subuserId(id) } }); },
    locations(poolType = 'mobile') {
      if (!['residental', 'mobile', 'datacenter'].includes(poolType)) throw new Error('Unsupported documented locations pool_type');
      return requestApi('common/locations', { query: { pool_type: poolType } });
    },
    poolStats(poolType = 'mobile') {
      if (!['residental', 'mobile', 'datacenter'].includes(poolType)) throw new Error('Unsupported documented pool_stats pool_type');
      return requestApi('common/pool_stats', { query: { pool_type: poolType } });
    },
  };

  function requestApi(path, options) {
    return request(path, options);
  }
}

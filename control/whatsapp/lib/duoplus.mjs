import { priceGuard, writeProviderAudit } from './audit.mjs';
import { redact } from './security.mjs';

export const DUOPLUS_BASE_URL = 'https://openapi.duoplus.net';
const LANGS = new Set(['zh', 'zh-TW', 'en', 'ru']);
const DURATIONS = new Set(['7', '30', '90', '180', '360']);
const OS_VALUES = new Set(['10', '11', '12A', '12B', '15', '15pro']);

const sleepDefault = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function allow(body, fields) {
  const result = {};
  for (const field of fields) if (body?.[field] !== undefined) result[field] = body[field];
  return result;
}

function ids(value, maximum = Number.POSITIVE_INFINITY) {
  if (!Array.isArray(value) || value.length < 1 || value.length > maximum || value.some(id => typeof id !== 'string' || !id)) {
    throw new Error(Number.isFinite(maximum) ? `image_ids must contain between 1 and ${maximum} phone ids` : 'image_ids must contain at least one phone id');
  }
  if (new Set(value).size !== value.length) throw new Error('image_ids must not contain duplicates');
  return value;
}

function duration(value = '30') {
  const normalized = String(value);
  if (!DURATIONS.has(normalized)) throw new Error('Unsupported DuoPlus duration');
  return normalized;
}

function batchFailureCount(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 0;
  let count = 0;
  if (data.success === false) count += 1;
  if (Array.isArray(data.fail) && data.fail.length > 0) count += data.fail.length;
  for (const [key, value] of Object.entries(data)) {
    if (key !== 'fail' && value && typeof value === 'object') count += batchFailureCount(value);
  }
  return count;
}

/** `fail_reason` as "id: reason; …", at most 200 characters, or '' when DuoPlus gave none. */
function failReasonText(data) {
  const reasons = data?.fail_reason;
  if (!reasons || typeof reasons !== 'object' || Array.isArray(reasons)) return '';
  return Object.entries(reasons)
    .map(([id, reason]) => `${String(id).slice(0, 40)}: ${String(reason ?? '').replace(/\s+/g, ' ').slice(0, 80)}`)
    .join('; ')
    .slice(0, 200);
}

function publicRequest(path, body) {
  return {
    url: `${DUOPLUS_BASE_URL}${path}`,
    method: 'POST',
    headers: { 'DuoPlus-API-Key': '[redacted]', 'Content-Type': 'application/json', Lang: 'en' },
    body: redact(body),
  };
}

export function createDuoPlusClient({
  apiKey,
  fetchImpl,
  lang = 'en',
  now = () => Date.now(),
  sleep = sleepDefault,
  retries = 2,
  settings = {},
  db,
  actor = 'control-service',
} = {}) {
  if (typeof apiKey !== 'string' || !apiKey) throw new Error('A DuoPlus API key is required');
  if (!LANGS.has(lang)) throw new Error('Unsupported DuoPlus language');
  const nextRequestAt = new Map();
  const endpointQueues = new Map();

  async function throttle(path) {
    const previous = endpointQueues.get(path) ?? Promise.resolve();
    let release;
    const current = new Promise(resolve => { release = resolve; });
    endpointQueues.set(path, previous.then(() => current));
    await previous;
    try {
      const time = now();
      const wait = Math.max(0, (nextRequestAt.get(path) ?? time) - time);
      if (wait > 0) await sleep(wait);
      const started = now();
      nextRequestAt.set(path, Math.max(started, nextRequestAt.get(path) ?? started) + 1000);
    } finally {
      release();
    }
  }

  async function send(path, body, { read = false, timeout = 15_000 } = {}) {
    if (typeof fetchImpl !== 'function') return { dryRun: true, request: publicRequest(path, body) };
    const attempts = read ? Math.max(1, retries + 1) : 1;
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      await throttle(path);
      try {
        const response = await fetchImpl(`${DUOPLUS_BASE_URL}${path}`, {
          method: 'POST',
          headers: { 'DuoPlus-API-Key': apiKey, 'Content-Type': 'application/json', Lang: lang },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeout),
        });
        const status = Number(response?.status ?? (response?.ok ? 200 : 500));
        if (status >= 500 && read && attempt + 1 < attempts) { lastError = new Error('DuoPlus is temporarily unavailable'); continue; }
        if (response?.ok === false || status < 200 || status >= 300) throw new Error(`DuoPlus HTTP request failed (${status})`);
        const envelope = await response.json();
        if (!envelope || envelope.code !== 200) {
          const code = Number.isInteger(envelope?.code) ? envelope.code : 'invalid';
          // The code is kept on the error so a caller can tell a known refusal (e.g. 405 on initProxy) from a failure.
          throw Object.assign(new Error(`DuoPlus request failed (${code}) for ${path}`), { code });
        }
        const failures = batchFailureCount(envelope.data);
        if (failures > 0) {
          // DuoPlus's own reason (fail_reason per phone id) goes into the message, so the audit row shows why. Never
          // for proxy calls: their answers can echo a proxy login.
          const reasons = path.includes('/proxy/') ? '' : failReasonText(envelope.data);
          throw Object.assign(new Error(`DuoPlus reported ${failures} failed item(s) for ${path}${reasons ? `: ${reasons}` : ''}`), { failReasons: reasons || null });
        }
        return envelope.data;
      } catch (error) {
        lastError = error;
        if (!read || attempt + 1 >= attempts) break;
        if (!/temporarily unavailable|fetch|network|timeout|aborted/i.test(error?.message ?? '')) break;
      }
    }
    throw lastError ?? new Error('DuoPlus request failed');
  }

  async function mutate(path, body, {
    apply = false,
    estimatedPriceUsd,
    priceCeilingUsd,
    priced = false,
    timeout = 15_000,
  } = {}) {
    if (priced) priceGuard({ apply, estimatedPriceUsd, priceCeilingUsd, settings, action: path });
    else if (apply !== true) return { dryRun: true, request: publicRequest(path, body) };
    if (apply !== true) return { dryRun: true, request: publicRequest(path, body) };
    if (typeof fetchImpl !== 'function') throw new Error('Applying a DuoPlus call requires an injected fetch implementation');
    if (priced && !db?.query) throw new Error('Paid and power calls require an audit database client');
    try {
      const result = await send(path, body, { timeout });
      if (priced) {
        await writeProviderAudit({
          db, provider: 'duoplus', action: path, actor,
          request: { body, estimatedPriceUsd, priceCeilingUsd },
          result: { ok: true, data: result },
        });
      }
      return result;
    } catch (error) {
      if (priced) {
        await writeProviderAudit({
          db, provider: 'duoplus', action: path, actor,
          request: { body, estimatedPriceUsd, priceCeilingUsd },
          result: { ok: false, error: error.message },
        });
      }
      throw error;
    }
  }

  return {
    purchase(body = {}, control = {}) {
      const request = allow(body, ['quantity', 'duration', 'os', 'coupon_code', 'renewal_status']);
      if (!Number.isSafeInteger(request.quantity) || request.quantity < 1) throw new Error('quantity must be a positive integer');
      request.duration = duration(request.duration);
      if (request.os !== undefined && !OS_VALUES.has(request.os)) throw new Error('Unsupported DuoPlus os value');
      return mutate('/api/v1/cloudPhone/purchase', request, { ...control, priced: true });
    },
    renewal(body = {}, control = {}) {
      const request = allow(body, ['image_ids', 'duration', 'coupon_code']);
      request.image_ids = ids(request.image_ids);
      request.duration = duration(request.duration);
      return mutate('/api/v1/cloudPhone/renewal', request, { ...control, priced: true });
    },
    purchaseSubscriptionStartup(body = {}, control = {}) {
      const request = allow(body, ['duration', 'quantity', 'coupon_code', 'renewal_status']);
      if (!Number.isSafeInteger(request.quantity) || request.quantity < 1) throw new Error('quantity must be a positive integer');
      request.duration = duration(request.duration);
      return mutate('/api/v1/subscriptionStartup/purchase', request, { ...control, priced: true });
    },
    listSubscriptionStartup(body = {}) {
      const request = allow(body, ['id', 'name', 'remark', 'renewal_status', 'free_status', 'sort_by', 'order', 'page', 'pagesize']);
      if (![0, 1].includes(request.free_status)) throw new Error('free_status is required and must be 0 or 1');
      if (request.pagesize !== undefined && (!Number.isSafeInteger(request.pagesize) || request.pagesize < 1 || request.pagesize > 100)) throw new Error('pagesize must be between 1 and 100');
      return send('/api/v1/subscriptionStartup/list', request, { read: true });
    },
    setStartPhoneMode(body = {}, control = {}) {
      const request = allow(body, ['image_ids', 'phone_type']);
      request.image_ids = ids(request.image_ids);
      if (![1, 2, 3].includes(request.phone_type)) throw new Error('phone_type must be 1, 2 or 3');
      return mutate('/api/v1/cloudPhone/setStartPhoneMode', request, control);
    },
    powerOn(imageIds, control = {}) {
      return mutate('/api/v1/cloudPhone/powerOn', { image_ids: ids(imageIds, 100) }, { ...control, priced: true });
    },
    powerOff(imageIds, control = {}) {
      return mutate('/api/v1/cloudPhone/powerOff', { image_ids: ids(imageIds, 20) }, { ...control, priced: true });
    },
    status(imageIds) {
      return send('/api/v1/cloudPhone/status', { image_ids: ids(imageIds) }, { read: true });
    },
    list(body = {}) {
      const fields = ['image_id', 'name', 'group_id', 'remark', 'ips', 'link_status', 'proxy_id', 'share_status', 'start_phone_type', 'adb_status', 'renewal_status', 'sort_by', 'order', 'user_ids', 'tag_ids', 'region_id', 'page', 'pagesize'];
      const request = allow(body, fields);
      if (request.pagesize !== undefined && (!Number.isSafeInteger(request.pagesize) || request.pagesize < 1 || request.pagesize > 100)) throw new Error('pagesize must be between 1 and 100');
      return send('/api/v1/cloudPhone/list', request, { read: true });
    },
    info(imageId) {
      if (typeof imageId !== 'string' || !imageId) throw new Error('image_id is required');
      // The parameter table says image_ids, while the request example says image_id; use the example and validate the response defensively.
      return send('/api/v1/cloudPhone/info', { image_id: imageId }, { read: true });
    },
    listResources() {
      return send('/api/v1/cloudPhone/cloudPhone', {}, { read: true });
    },
    command(body = {}, control = {}) {
      const request = allow(body, ['image_ids', 'image_id', 'command']);
      if (typeof request.command !== 'string' || !request.command.trim()) throw new Error('An ADB command is required');
      if ((request.image_id ? 1 : 0) + (request.image_ids ? 1 : 0) !== 1) throw new Error('Use exactly one of image_id or image_ids');
      if (request.image_ids) ids(request.image_ids, 20);
      if (request.image_id !== undefined && (typeof request.image_id !== 'string' || !request.image_id)) throw new Error('image_id must be a phone id');
      return mutate('/api/v1/cloudPhone/command', request, { ...control, timeout: 10_000 });
    },
    /** Batch Enable ADB (OpenAPI). The line service opens it only for the order's own phone, for one robot run. */
    openAdb(imageIds, control = {}) {
      return mutate('/api/v1/cloudPhone/openAdb', { image_ids: ids(imageIds, 20) }, control);
    },
    /** Batch Disable ADB (OpenAPI). Every robot run ends with it, whatever happened. */
    closeAdb(imageIds, control = {}) {
      return mutate('/api/v1/cloudPhone/closeAdb', { image_ids: ids(imageIds, 20) }, control);
    },
    installApp(body = {}, control = {}) {
      const request = allow(body, ['image_ids', 'app_id', 'app_version_id']);
      request.image_ids = ids(request.image_ids, 20);
      if (typeof request.app_id !== 'string' || !request.app_id) throw new Error('app_id is required');
      return mutate('/api/v1/app/install', request, control);
    },
    initProxy(body = {}, control = {}) {
      const request = { images: Array.isArray(body.images) ? body.images.map(image => allow(image, ['image_id', 'os', 'name', 'ip_scan_channel', 'proxy', 'dpi_name', 'network_mode', 'brand', 'model', 'location', 'sim', 'locale'])) : [] };
      if (request.images.length < 1) throw new Error('images is required');
      for (const image of request.images) {
        if (typeof image.image_id !== 'string' || !image.ip_scan_channel || !image.proxy) throw new Error('Each proxy initialization needs image_id, ip_scan_channel and proxy');
      }
      return mutate('/api/v1/cloudPhone/initProxy', request, control);
    },
    /**
     * Change settings of phones that are already set up (`cloudPhone/update`, "Batch Modify Parameters"). initProxy
     * refuses those with 405 "The cloud phone is initialized" (seen live 6 Dec 2026), so a phone reused from stock gets
     * its proxy here, by the id `proxy/add` returned. Only the image id and the proxy are passed through.
     */
    updatePhones(body = {}, control = {}) {
      const images = Array.isArray(body.images) ? body.images : [];
      if (images.length < 1 || images.length > 20) throw new Error('images must contain between 1 and 20 phones');
      const request = {
        images: images.map((image) => {
          if (typeof image?.image_id !== 'string' || !image.image_id) throw new Error('Each phone update needs image_id');
          const proxyId = image.proxy?.id;
          if (typeof proxyId !== 'string' || !proxyId) throw new Error('Each phone update needs a proxy id');
          return { image_id: image.image_id, proxy: { id: proxyId, dns: image.proxy.dns === 2 ? 2 : 1 } };
        }),
      };
      return mutate('/api/v1/cloudPhone/update', request, control);
    },
    addProxies(body = {}, control = {}) {
      const request = allow(body, ['proxy_list', 'ip_scan_channel']);
      if (!Array.isArray(request.proxy_list) || request.proxy_list.length < 1 || request.proxy_list.length > 20) throw new Error('proxy_list must contain between 1 and 20 entries');
      request.proxy_list = request.proxy_list.map(proxy => allow(proxy, ['protocol', 'host', 'port', 'user', 'password', 'name']));
      return mutate('/api/v1/proxy/add', request, control);
    },
    checkProxy(body = {}) {
      const request = allow(body, ['proxy_id', 'host', 'port', 'protocol', 'user', 'password', 'ip_scan_channel']);
      if (!request.proxy_id && !(request.host && request.port)) throw new Error('proxy_id or host and port are required');
      return send('/api/v1/proxy/check', request, { read: true });
    },
    teamBalance() {
      return send('/api/v1/team/balance', {}, { read: true });
    },
  };
}

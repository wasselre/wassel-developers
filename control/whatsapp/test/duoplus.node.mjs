import test from 'node:test';
import assert from 'node:assert/strict';
import { createDuoPlusClient, DUOPLUS_BASE_URL } from '../lib/duoplus.mjs';

const key = 'synthetic-duoplus-key';
const settings = { priceCeilingsUsd: {
  '/api/v1/cloudPhone/purchase': 100,
  '/api/v1/cloudPhone/renewal': 100,
  '/api/v1/subscriptionStartup/purchase': 100,
  '/api/v1/cloudPhone/powerOn': 20,
  '/api/v1/cloudPhone/powerOff': 20,
} };
const auditDb = { calls: [], async query(sql, params) { this.calls.push({ sql, params }); return { rows: [] }; } };
const json = value => Response.json(value);

test('purchase dry-run uses the documented request and never calls fetch or exposes secrets', async () => {
  let called = false;
  const client = createDuoPlusClient({ apiKey: key, fetchImpl: async () => { called = true; }, settings });
  const result = await client.purchase({ duration: '90', quantity: 1, os: '12A', coupon_code: 'xxxx', renewal_status: 1 });
  assert.equal(called, false);
  assert.equal(result.dryRun, true);
  assert.equal(result.request.url, `${DUOPLUS_BASE_URL}/api/v1/cloudPhone/purchase`);
  assert.deepEqual(result.request.body, { duration: '90', quantity: 1, os: '12A', coupon_code: '[redacted]', renewal_status: 1 });
  assert.equal(result.request.headers['DuoPlus-API-Key'], '[redacted]');
});

test('purchase refuses an estimate above the ceiling before fetch or audit', async () => {
  const client = createDuoPlusClient({ apiKey: key, fetchImpl: async () => { throw new Error('must not call'); }, settings, db: auditDb });
  await assert.rejects(client.purchase({ quantity: 1 }, { apply: true, estimatedPriceUsd: 101, priceCeilingUsd: 100 }), /estimated price/);
});

test('documented purchase response is returned, audited and never logged with the API key', async () => {
  const logs = [];
  const original = { log: console.log, warn: console.warn, error: console.error };
  console.log = console.warn = console.error = (...args) => logs.push(args.join(' '));
  try {
    const client = createDuoPlusClient({
      apiKey: key, settings, db: auditDb, actor: 'test',
      fetchImpl: async () => json({ code: 200, data: { order_id: 'xxxx', product_ids: ['Wxx6', 'xxxP'] }, message: 'Success' }),
    });
    const result = await client.purchase({ duration: '90', quantity: 1, os: '12A', coupon_code: 'xxxx', renewal_status: 1 }, { apply: true, estimatedPriceUsd: 2, priceCeilingUsd: 10 });
    assert.equal(result.order_id, 'xxxx');
    assert.equal(logs.some(line => line.includes(key)), false);
    assert.equal(logs.some(line => line.includes('xxxx') && line.includes('coupon')), false);
  } finally { Object.assign(console, original); }
  const audit = auditDb.calls.at(-1);
  assert.match(audit.sql, /wa_provider_audit/);
  assert.equal(JSON.stringify(audit.params).includes(key), false);
  const requestSummary = JSON.parse(audit.params[2]);
  assert.equal(requestSummary.body.coupon_code, '[redacted]');
});

test('batch failures inside code 200 are failures and batch limits are enforced', async () => {
  const client = createDuoPlusClient({
    apiKey: key, settings, db: auditDb,
    fetchImpl: async () => json({ code: 200, data: { success: ['xx'], fail: ['xy'] }, message: 'Success' }),
  });
  await assert.rejects(client.powerOn(['xx', 'xy'], { apply: true, estimatedPriceUsd: 0, priceCeilingUsd: 1 }), /failed item/);
  assert.throws(() => client.powerOn(Array.from({ length: 101 }, (_, i) => `p${i}`)), /between 1 and 100/);
  assert.throws(() => client.powerOff(Array.from({ length: 21 }, (_, i) => `p${i}`)), /between 1 and 20/);
  assert.throws(() => client.command({ image_ids: Array.from({ length: 21 }, (_, i) => `p${i}`), command: 'ls' }), /between 1 and 20/);
});

test('only reads retry and each endpoint is limited to one request per second', async () => {
  let reads = 0;
  const waits = [];
  let now = 1000;
  const client = createDuoPlusClient({
    apiKey: key, now: () => now, sleep: async milliseconds => { waits.push(milliseconds); now += milliseconds; },
    fetchImpl: async () => {
      reads += 1;
      if (reads === 1) throw new Error('network failure');
      return json({ code: 200, data: { balance: { balance: '$73.00', recharge_balance: '$70.00', gift_balance: '$3.00' } }, message: 'Success' });
    },
  });
  await client.teamBalance();
  await client.teamBalance();
  assert.equal(reads, 3);
  assert.deepEqual(waits, [1000, 1000]);

  let writes = 0;
  const writer = createDuoPlusClient({ apiKey: key, fetchImpl: async () => { writes += 1; throw new Error('network failure'); } });
  await assert.rejects(writer.installApp({ image_ids: ['xx'], app_id: 'app' }, { apply: true }));
  assert.equal(writes, 1);
});

test('ADB uses a 10 second timeout and accepts the documented batch response', async () => {
  const original = AbortSignal.timeout;
  let timeout;
  AbortSignal.timeout = milliseconds => { timeout = milliseconds; return original(milliseconds); };
  try {
    const client = createDuoPlusClient({ apiKey: key, fetchImpl: async () => json({ code: 200, data: { '7Uw0M': { success: true, content: 'data\ntests\ntmp\ntraces\n', message: '' } }, message: 'Success' }) });
    const result = await client.command({ image_ids: ['7Uw0M'], command: 'ls /sdcard' }, { apply: true });
    assert.equal(result['7Uw0M'].success, true);
    assert.equal(timeout, 10000);
  } finally { AbortSignal.timeout = original; }
});

test('remaining documented endpoints use their exact paths and JSON bodies without undocumented batch limits', async () => {
  const calls = [];
  const client = createDuoPlusClient({
    apiKey: key, settings, db: auditDb,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('/api/v1/proxy/check')) {
        return json({ code: 200, data: { success: false, tips: 'Connection test failed! Please ensure the proxy information is correct and the IP is available.' }, message: 'Success' });
      }
      return json({ code: 200, data: { success: true, list: [], message: 'success' }, message: 'Success' });
    },
  });
  const manyPhoneIds = Array.from({ length: 101 }, (_, index) => `p${index}`);
  await client.renewal({ image_ids: manyPhoneIds, duration: '30' }, { apply: true, estimatedPriceUsd: 2, priceCeilingUsd: 10 });
  await client.purchaseSubscriptionStartup({ duration: '30', quantity: 1 }, { apply: true, estimatedPriceUsd: 19.9, priceCeilingUsd: 20 });
  await client.listSubscriptionStartup({ free_status: 1, page: 1, pagesize: 100 });
  await client.setStartPhoneMode({ image_ids: manyPhoneIds, phone_type: 1 }, { apply: true });
  await client.status(manyPhoneIds);
  await client.list({ page: 1, pagesize: 100 });
  await client.info('xx');
  await client.listResources();
  await client.installApp({ image_ids: ['xx'], app_id: 'app', app_version_id: 'version' }, { apply: true });
  await client.initProxy({ images: [{ image_id: 'xx', ip_scan_channel: 'ipapi', proxy: { host: '192.0.2.1', port: 10000, user: 'u', password: 'p', protocol: 'socks5' } }] }, { apply: true });
  await client.addProxies({ proxy_list: [{ host: '192.0.2.1', port: 10000, protocol: 'socks5' }], ip_scan_channel: 'ipapi' }, { apply: true });
  await assert.rejects(client.checkProxy({ proxy_id: 'proxy' }), /failed item/);
  const paths = calls.map(call => call.url.slice(DUOPLUS_BASE_URL.length));
  assert.deepEqual(paths, [
    '/api/v1/cloudPhone/renewal', '/api/v1/subscriptionStartup/purchase', '/api/v1/subscriptionStartup/list',
    '/api/v1/cloudPhone/setStartPhoneMode', '/api/v1/cloudPhone/status', '/api/v1/cloudPhone/list',
    '/api/v1/cloudPhone/info', '/api/v1/cloudPhone/cloudPhone', '/api/v1/app/install',
    '/api/v1/cloudPhone/initProxy', '/api/v1/proxy/add', '/api/v1/proxy/check',
  ]);
  assert.equal(calls.every(call => call.init.method === 'POST' && call.init.headers['Content-Type'] === 'application/json'), true);
  assert.equal(JSON.parse(calls[6].init.body).image_id, 'xx');
  assert.equal(calls.every(call => call.init.headers['DuoPlus-API-Key'] === key), true);
});

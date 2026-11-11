import test from 'node:test';
import assert from 'node:assert/strict';
import { createDataImpulseClient, stickySession } from '../lib/dataimpulse.mjs';

const credentials = { login: 'synthetic-login', password: 'synthetic-password' };

test('token login is form-data, cached for 24 hours, and daily usage matches the documented example', async () => {
  const calls = [];
  const client = createDataImpulseClient({
    ...credentials, now: () => 1_700_000_000_000,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('user/token/get')) return Response.json({ token: 'synthetic-jwt' });
      return Response.json({ usage: [{ traffic: 0.02782154083251953, request: 12, d_usage: '2023-09-15' }] });
    },
  });
  const first = await client.usage(7, 'month');
  await client.usage(7, 'month');
  assert.equal(first.usage[0].d_usage, '2023-09-15');
  assert.equal(calls.filter(call => call.url.endsWith('user/token/get')).length, 1);
  assert.equal(calls[0].init.body.get('login'), credentials.login);
  assert.match(calls[1].url, /sub-user\/usage-stat\/get\?subuser_id=7&period=month$/);
  assert.equal(calls[1].init.headers.Authorization, 'Bearer synthetic-jwt');
});

test('sub-user mutations are dry-run by default and update applies with documented fields', async () => {
  const calls = [];
  const client = createDataImpulseClient({
    ...credentials,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('user/token/get')) return Response.json({ token: 'jwt' });
      return Response.json({ id: 7, label: 'line-7', login: 'subuser', sticky_range: { start: 10000, end: 10010 } });
    },
  });
  const dry = await client.createSubUser({ label: 'line-7', pool_type: 'mobile', sticky_range: { start: 10000, end: 10010 }, default_pool_parameters: { countries: ['sa'], rotation_interval: 60 } });
  assert.equal(dry.dryRun, true);
  assert.equal(calls.length, 0);
  await client.updateSubUser({ subuser_id: 7, label: 'line-7', threads: 10 }, { apply: true });
  const update = calls.at(-1);
  assert.match(update.url, /sub-user\/update$/);
  assert.deepEqual(JSON.parse(update.init.body), { subuser_id: 7, label: 'line-7', threads: 10 });
});

test('sticky session format uses a reviewed Saudi setting rather than hard-coding an unverified code', () => {
  assert.throws(() => stickySession({ login: 'login' }), /country code setting/);
  const proxy = stickySession({ login: 'login', countryCode: 'sa', sessionMinutes: 60, port: 10000 });
  assert.equal(proxy.username, 'login__cr.sa;sessttl.60');
  assert.equal(proxy.host, 'gw.dataimpulse.com');
  assert.equal(proxy.port, 10000);
  assert.throws(() => stickySession({ login: 'login', countryCode: 'sa', port: 20001 }), /10000 and 20000/);
});

test('usage detail and locations use only documented query parameters', async () => {
  const urls = [];
  const client = createDataImpulseClient({
    ...credentials,
    fetchImpl: async url => {
      urls.push(url);
      return Response.json(url.endsWith('user/token/get') ? { token: 'jwt' } : []);
    },
  });
  await client.usageDetail(7, { period: 'week', datetime_aggregate: 'day', limit: 100, offset: 0 });
  await client.locations('mobile');
  assert.match(urls[1], /sub-user\/usage-stat\/detail\?subuser_id=7&period=week&limit=100&offset=0&datetime_aggregate=day$/);
  assert.match(urls[2], /common\/locations\?pool_type=mobile$/);
});

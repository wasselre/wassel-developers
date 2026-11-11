import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { onboardingSteps, whatsappTenantForSlug } from './whatsappOnboarding.mjs';

const ENV_NAMES = [
  'APP_WHATSAPP_TENANT',
  'APP_WHATSAPP_LINE_SERVICE_URL',
  'APP_WHATSAPP_LINE_SERVICE_KEY',
  'WAHA_WEBHOOK_SECRET',
];

function fleetUrl(t, value) {
  const previous = process.env.WD_WHATSAPP_LINE_SERVICE_URL;
  if (value === undefined) delete process.env.WD_WHATSAPP_LINE_SERVICE_URL;
  else process.env.WD_WHATSAPP_LINE_SERVICE_URL = value;
  t.after(() => {
    if (previous === undefined) delete process.env.WD_WHATSAPP_LINE_SERVICE_URL;
    else process.env.WD_WHATSAPP_LINE_SERVICE_URL = previous;
  });
}

function fakeContext({ dryRun = false, withSecrets = true, initial = {} } = {}) {
  const values = new Map(Object.entries(initial));
  const logs = [];
  const requests = [];
  const saved = {};
  let secretWrites = 0;
  const request = async (path, options = {}) => {
    requests.push({ path, options });
    if (!options.method || options.method === 'GET') {
      return { envs: [...values].map(([key, value]) => ({ key, value })) };
    }
    for (const entry of options.body) values.set(entry.key, entry.value);
    return { failed: [] };
  };
  const ctx = {
    slug: 'Acme-Properties',
    dryRun,
    hosting: { projectId: 'prj_fake' },
    hostingRequest: request,
    log: (line) => logs.push(line),
    importModule: async (path) => {
      assert.equal(path, './lib/secrets.mjs');
      if (!withSecrets) throw Object.assign(new Error('secrets helper not found'), { code: 'ERR_MODULE_NOT_FOUND' });
      return {
        readCompanySecretsAsync: async () => ({ ...saved }),
        writeCompanySecretsAsync: async (_slug, patch) => {
          secretWrites += 1;
          Object.assign(saved, patch);
        },
      };
    },
  };
  return { ctx, values, logs, requests, saved, secretWrites: () => secretWrites };
}

test('exports one WhatsApp step immediately after hosting', () => {
  assert.equal(onboardingSteps.length, 1);
  assert.deepEqual(Object.keys(onboardingSteps[0]).sort(), ['after', 'key', 'label', 'run']);
  assert.equal(onboardingSteps[0].key, 'whatsapp');
  assert.equal(onboardingSteps[0].label, 'WhatsApp');
  assert.equal(onboardingSteps[0].after, 'hosting');
});

test('tenant names are deterministic, valid and separated by a full-slug hash suffix', () => {
  for (const slug of ['acme', 'Acme-Properties', 'foo-bar', 'foobar', 'a-very-long-company-slug', '123-properties', '']) {
    const tenant = whatsappTenantForSlug(slug);
    assert.match(tenant, /^[a-z][a-z0-9]{1,15}$/);
    assert.equal(tenant, whatsappTenantForSlug(slug));
  }
  assert.notEqual(whatsappTenantForSlug('foo-bar'), whatsappTenantForSlug('foobar'));
  assert.notEqual(whatsappTenantForSlug('a-very-long-company-slug'), whatsappTenantForSlug('a-very-long-other-slug'));
});

test('dry run prints env names only and touches neither Vercel nor stored secrets', async (t) => {
  fleetUrl(t, 'https://line-service.example.test');
  const existingKey = 'a'.repeat(64);
  const { ctx, logs, requests, secretWrites } = fakeContext({
    dryRun: true,
    initial: { APP_WHATSAPP_LINE_SERVICE_KEY: existingKey },
  });
  const result = await onboardingSteps[0].run(ctx);
  const output = `${logs.join('\n')}\n${String(result)}`;
  for (const name of ENV_NAMES) assert.ok(output.includes(name), `${name} was not listed`);
  assert.ok(!output.includes(whatsappTenantForSlug(ctx.slug)));
  assert.ok(!output.includes('line-service.example.test'));
  assert.ok(!output.includes(existingKey));
  assert.equal(requests.length, 0);
  assert.equal(secretWrites(), 0);
});

test('a rerun keeps every existing value and writes no environment variable twice', async (t) => {
  fleetUrl(t, 'https://line-service.example.test');
  const { ctx, values, requests, logs } = fakeContext();
  await onboardingSteps[0].run(ctx);
  const first = new Map(values);
  assert.deepEqual([...first.keys()].sort(), [...ENV_NAMES].sort());
  assert.match(first.get('APP_WHATSAPP_LINE_SERVICE_KEY'), /^[a-f0-9]{64}$/);
  assert.match(first.get('WAHA_WEBHOOK_SECRET'), /^[a-f0-9]{64}$/);

  await onboardingSteps[0].run(ctx);
  assert.deepEqual(values, first);
  assert.equal(requests.filter(({ options }) => options.method === 'POST').length, 1);
  assert.ok(!logs.join('\n').includes(first.get('APP_WHATSAPP_LINE_SERVICE_KEY')));
  assert.ok(!logs.join('\n').includes(first.get('WAHA_WEBHOOK_SECRET')));
});

test('pre-existing values win and absent fleet configuration is skipped by name', async (t) => {
  fleetUrl(t, undefined);
  const initial = {
    APP_WHATSAPP_TENANT: 'existingtenant',
    APP_WHATSAPP_LINE_SERVICE_URL: 'https://existing.example.test',
    APP_WHATSAPP_LINE_SERVICE_KEY: 'b'.repeat(64),
    WAHA_WEBHOOK_SECRET: 'c'.repeat(64),
  };
  const { ctx, values, requests, logs } = fakeContext({ withSecrets: false, initial });
  await onboardingSteps[0].run(ctx);
  assert.deepEqual(values, new Map(Object.entries(initial)));
  assert.equal(requests.filter(({ options }) => options.method === 'POST').length, 0);
  assert.ok(logs.join('\n').includes('WD_WHATSAPP_LINE_SERVICE_URL is not set'));

  const missing = fakeContext({ withSecrets: false });
  await onboardingSteps[0].run(missing.ctx);
  assert.equal(missing.values.has('APP_WHATSAPP_LINE_SERVICE_KEY'), false);
  assert.ok(missing.logs.join('\n').includes('APP_WHATSAPP_LINE_SERVICE_KEY: needs the secret manager'));
  assert.ok(missing.logs.join('\n').includes('No gateway tenant registered'));
});

test('the setup check replays without tables and completes only for a real active line', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const migration = readFileSync(new URL('../../../supabase/migrations/20261112400900_whatsapp_setup_item.sql', import.meta.url), 'utf8');
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA app_private;');
  await db.exec(migration);
  assert.equal((await db.query('SELECT app_private.setup_check_whatsapp_line() AS done')).rows[0].done, false);

  await db.exec(`
    CREATE TABLE public.app_whatsapp_connections (
      session_name text PRIMARY KEY,
      expected_phone text,
      pairing_enabled boolean NOT NULL DEFAULT false,
      paired_phone text,
      inbound_enabled boolean NOT NULL DEFAULT false
    );
    CREATE TABLE public.app_whatsapp_cloud_lines (session_name text PRIMARY KEY);
    CREATE TABLE app_private.setup_items (
      key text PRIMARY KEY,
      kind text NOT NULL,
      sort_order integer NOT NULL,
      required boolean NOT NULL,
      settings_key text,
      check_fn text NOT NULL,
      module text,
      service text
    );
  `);
  await db.exec(migration);
  const item = (await db.query("SELECT * FROM app_private.setup_items WHERE key = 'whatsapp_line'")).rows[0];
  assert.deepEqual(item, {
    key: 'whatsapp_line',
    kind: 'technical',
    sort_order: 40,
    required: false,
    settings_key: 'whatsapp.lines.order',
    check_fn: 'app_private.setup_check_whatsapp_line',
    module: 'whatsapp_line',
    service: '/api/whatsapp/line-order',
  });

  await db.query(`INSERT INTO public.app_whatsapp_connections(session_name, expected_phone)
    VALUES ('app_draft', '+966500000000')`);
  const done = async () => (await db.query('SELECT app_private.setup_check_whatsapp_line() AS done')).rows[0].done;
  assert.equal(await done(), false);

  await db.exec(`UPDATE public.app_whatsapp_connections
    SET pairing_enabled = true, paired_phone = expected_phone WHERE session_name = 'app_draft'`);
  assert.equal(await done(), false, 'paired but not active is incomplete');
  await db.exec("UPDATE public.app_whatsapp_connections SET inbound_enabled = true WHERE session_name = 'app_draft'");
  assert.equal(await done(), true, 'an active paired connection completes the item');

  await db.exec(`UPDATE public.app_whatsapp_connections SET inbound_enabled = false WHERE session_name = 'app_draft';
    INSERT INTO public.app_whatsapp_cloud_lines VALUES ('app_draft');`);
  assert.equal(await done(), false, 'an inactive official line is incomplete');
  await db.exec("UPDATE public.app_whatsapp_connections SET inbound_enabled = true WHERE session_name = 'app_draft'");
  assert.equal(await done(), true, 'an active official line completes the item');

  await db.exec(migration);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM app_private.setup_items WHERE key = 'whatsapp_line'")).rows[0].count, 1);
});

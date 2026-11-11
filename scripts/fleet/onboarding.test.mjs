import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AUTH_SETTINGS, buildAuthPatch } from './auth-settings.mjs';
import { buildAuthEmailPatch, ensureSendingKey, fillTemplate, redactPatch } from './lib/email.mjs';
import { deployHosting, hostingEnvironment, waitForDomain } from './lib/hosting.mjs';
import {
  companyArguments, createStepRecorder, ensureOwner, EXTRA_FUNCTIONS, FUNCTIONS, sendOwnerPasswordEmail,
} from './lib/onboardingSteps.mjs';
import { EXTRA_STEPS, orderedSteps, runOnboarding } from './new-company.mjs';
import { sendOwnerLink } from './owner-link.mjs';
import { collectSetupProgress, companyProgress, writeSetupProgress } from './setup-progress.mjs';

const origins = {
  origin: 'https://demo1.app.wassel.re',
  reachableOrigin: 'https://wd-demo1-wassel1.vercel.app',
};
const companyOptions = {
  slug: 'demo1', nameEn: 'Demo', nameAr: 'تجربة', ownerEmail: 'a@example.invalid', ownerName: 'A',
};
const response = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data });

test('the Auth patch uses the shared password and sign-up settings', () => {
  const config = JSON.parse(readFileSync(new URL('../../config/auth-settings.json', import.meta.url), 'utf8'));
  const patch = buildAuthPatch(config, origins);
  for (const [key, value] of Object.entries(config.settings)) assert.equal(patch[key], value);
  assert.equal(AUTH_SETTINGS.settings.password_min_length, 8);
  assert.equal(patch.disable_signup, true);
  assert.equal(patch.password_hibp_enabled, true);
  assert.equal(patch.site_url, origins.origin);
  assert.equal(patch.uri_allow_list, `${origins.origin}/auth/reset-password,${origins.reachableOrigin}/auth/reset-password,${origins.reachableOrigin}/**`);
});

test('the Auth email patch is bilingual, company-named, escaped and redacted', () => {
  const patch = buildAuthEmailPatch({ nameEn: 'Demo & Co', nameAr: 'شركة <تجربة>', smtpPassword: 're_scoped_secret' });
  assert.equal(patch.smtp_host, 'smtp.resend.com');
  assert.equal(patch.smtp_port, '465');
  assert.equal(patch.smtp_user, 'resend');
  assert.equal(patch.smtp_admin_email, 'app@wassel.re');
  assert.equal(patch.smtp_sender_name, 'Demo & Co via Wassel');
  assert.equal(patch.smtp_max_frequency, 30);
  assert.equal(patch.rate_limit_email_sent, 100);
  assert.equal(patch.mailer_otp_exp, 86400);
  for (const content of [patch.mailer_templates_invite_content, patch.mailer_templates_recovery_content]) {
    assert.match(content, /Demo &amp; Co/);
    assert.match(content, /شركة &lt;تجربة&gt;/);
    assert.match(content, /Accept invitation|Reset password/);
    assert.match(content, /\{\{ \.ConfirmationURL \}\}/);
    assert.equal(content.includes('{{company_'), false);
  }
  assert.match(patch.mailer_subjects_invite, /دعوة/);
  assert.match(patch.mailer_subjects_invite, /Invitation to Demo & Co/);
  const printed = JSON.stringify(redactPatch(patch));
  assert.equal(printed.includes('re_scoped_secret'), false);
  assert.equal(JSON.parse(printed).smtp_pass, '[set]');
  assert.throws(() => fillTemplate('{{company_unknown}}', { nameEn: 'Demo', nameAr: 'تجربة' }), /Unknown company placeholder/);
});

test('a dry-run sending-key check makes no Resend calls or writes', async () => {
  const result = await ensureSendingKey({
    slug: 'demo1', dryRun: true,
    resend: { listKeys: async () => { throw new Error('network'); } },
    writeSecrets: () => { throw new Error('write'); },
  });
  assert.deepEqual(result, { created: false, dryRun: true });
});

test('an existing sending key and configured SMTP are left unchanged', async () => {
  const result = await ensureSendingKey({
    slug: 'demo1', smtpConfigured: true,
    resend: {
      listKeys: async () => ({ data: [{ id: 'key_1', name: 'wd-demo1' }] }),
      listDomains: async () => { throw new Error('not needed'); },
      createKey: async () => { throw new Error('not needed'); },
    },
  });
  assert.deepEqual(result, { created: false, keyId: 'key_1' });
});

test('a new domain-scoped key never deletes the old key and stores only its id', async () => {
  const createdBody = [];
  const writes = [];
  const result = await ensureSendingKey({
    slug: 'demo1', smtpConfigured: false,
    resend: {
      listKeys: async () => ({ data: [{ id: 'old', name: 'wd-demo1' }] }),
      listDomains: async () => ({ data: [{ id: 'domain_1', name: 'wassel.re', status: 'verified', capabilities: { sending: 'enabled' } }] }),
      createKey: async (body) => { createdBody.push(body); return { id: 'new', token: 're_new_scoped' }; },
    },
    writeSecrets: (slug, value) => writes.push({ slug, value }),
  });
  assert.deepEqual(createdBody, [{ name: 'wd-demo1', permission: 'sending_access', domain_id: 'domain_1' }]);
  assert.deepEqual(writes, [{ slug: 'demo1', value: { resendKeyId: 'new' } }]);
  assert.equal(result.created, true);
  assert.equal(result.token, 're_new_scoped');
  await assert.rejects(ensureSendingKey({
    slug: 'demo1',
    resend: {
      listKeys: async () => ({ data: [] }),
      listDomains: async () => ({ data: [{ id: 'domain_1', name: 'wassel.re', status: 'pending', capabilities: { sending: 'disabled' } }] }),
      createKey: async () => { throw new Error('must not create'); },
    },
  }), /not verified/);
});

test('hosting environment keeps staging and enables the client summary switch', () => {
  const { releaseBranch, variables } = hostingEnvironment({ slug: 'demo1', ref: 'fakecompanyref000001', origin: origins.origin, anonKey: 'anon', serviceRoleKey: 'service' });
  const byKey = Object.fromEntries(variables.map((entry) => [entry.key, entry]));
  assert.equal(releaseBranch, 'release');
  assert.equal(byKey.APP_PROJECT_REF.value, 'fakecompanyref000001');
  assert.equal(byKey.SUPABASE_URL.value, 'https://fakecompanyref000001.supabase.co');
  assert.equal(byKey.SUPABASE_SERVICE_ROLE_KEY.type, 'encrypted');
  assert.equal(byKey.APP_CLIENT_SUMMARY_ENABLED.value, 'true');
  assert.equal(byKey.APP_CLIENT_SUMMARY_ENABLED.type, 'plain');
  assert.equal(hostingEnvironment({ slug: 'test', ref: 'x', origin: 'https://x.invalid', anonKey: 'a', serviceRoleKey: 's' }).releaseBranch, 'main');
});

test('hosting upserts its configuration and records domain readiness without a DNS instruction', async () => {
  const calls = [];
  const request = async (path, options = {}) => {
    calls.push({ path, options });
    if (path === '/v9/projects/wd-demo1' && !options.method) return { id: 'prj_demo' };
    if (path.startsWith('/v10/projects/prj_demo/env')) return { failed: [] };
    if (path.endsWith('/domains')) throw Object.assign(new Error('already exists'), { status: 409 });
    return {};
  };
  const result = await deployHosting({
    slug: 'demo1', ref: 'fakecompanyref000001', origin: origins.origin, anonKey: 'anon', serviceRoleKey: 'service', request,
    wait: async ({ host, projectId }) => ({ status: 'ready', detail: `${host} on ${projectId}` }),
  });
  assert.equal(result.projectId, 'prj_demo');
  assert.equal(result.reachableOrigin, origins.reachableOrigin);
  assert.equal(result.domain.status, 'ready');
  assert.equal(result.dns, undefined);
  assert.equal(calls.some(({ path, options }) => path === '/v9/projects/prj_demo/branch' && options.body.branch === 'release'), true);
  assert.equal(calls.some(({ options }) => options.body?.ssoProtection === null), true);
});

test('a missing Vercel project is created in Mumbai from the product repository', async () => {
  const calls = [];
  const request = async (path, options = {}) => {
    calls.push({ path, options });
    if (path === '/v9/projects/wd-demo1') throw Object.assign(new Error('not found'), { status: 404 });
    if (path === '/v11/projects') return { id: 'prj_new' };
    if (path.startsWith('/v10/projects/prj_new/env')) return { failed: [] };
    return {};
  };
  await deployHosting({
    slug: 'demo1', ref: 'fakecompanyref000001', origin: origins.origin, anonKey: 'anon', serviceRoleKey: 'service', request,
    wait: async () => ({ status: 'ready', detail: 'ready' }),
  });
  assert.deepEqual(calls[1].options.body.resourceConfig, { functionDefaultRegions: ['bom1'] });
  assert.equal(calls[1].options.body.serverlessFunctionRegion, 'bom1');
  assert.equal(calls[1].options.body.gitRepository.repo, 'wasselre/wassel-developers');
});

test('domain waiting accepts only verified DNS, valid configuration and a passing TLS check', async () => {
  const calls = [];
  const ready = await waitForDomain({
    host: 'demo1.app.wassel.re', projectId: 'prj_demo', now: () => 0, timeoutMs: 0,
    call: async (path) => {
      calls.push(path);
      if (path.startsWith('/v9/')) return { verified: true };
      return { misconfigured: false };
    },
    tlsCheck: async (host) => { assert.equal(host, 'demo1.app.wassel.re'); return true; },
  });
  assert.equal(ready.status, 'ready');
  assert.deepEqual(calls, ['/v9/projects/prj_demo/domains/demo1.app.wassel.re', '/v6/domains/demo1.app.wassel.re/config']);

  const waiting = await waitForDomain({
    host: 'demo1.app.wassel.re', projectId: 'prj_demo', now: () => 0, timeoutMs: 0,
    call: async () => ({ verified: false }), tlsCheck: async () => true,
  });
  assert.equal(waiting.status, 'waiting-dns');
  assert.match(waiting.detail, /\*\.app wildcard CNAME/);

  const timeout = await waitForDomain({
    host: 'demo1.app.wassel.re', projectId: 'prj_demo', now: () => 0, timeoutMs: 0,
    call: async (path) => path.startsWith('/v9/') ? { verified: true } : { misconfigured: true },
    tlsCheck: async () => true,
  });
  assert.equal(timeout.status, 'timeout');
  assert.match(timeout.detail, /owner step P0\.2/);
});

test('company arguments require a complete, neutral company slug', () => {
  const args = ['--slug', 'demo1', '--name-en', 'Demo', '--name-ar', 'تجريبي', '--owner-email', 'owner@example.com', '--owner-name', 'Owner'];
  assert.deepEqual(companyArguments(args), {
    slug: 'demo1', nameEn: 'Demo', nameAr: 'تجريبي', ownerEmail: 'owner@example.com', ownerName: 'Owner',
    edition: 'developers', dryRun: false, resume: false, skipHosting: false, rotateEmailKey: false,
  });
  assert.throws(() => companyArguments(args.slice(2)), /--slug/);
  assert.throws(() => companyArguments(['--slug', 'Bad Slug']), /lowercase slug/);
  assert.throws(() => companyArguments([...args, '--edition', 'unknown']), /--edition/);
});

test('owner recovery puts the exact redirect in the query string only', async () => {
  const calls = [];
  await sendOwnerPasswordEmail({
    url: 'https://fakecompanyref000001.supabase.co', apiKey: 'service', email: 'owner@example.com', origin: origins.origin,
    fetchImpl: async (url, options) => { calls.push({ url, options }); return response({}); },
  });
  const target = new URL(calls[0].url);
  assert.equal(target.pathname, '/auth/v1/recover');
  assert.equal(target.searchParams.get('redirect_to'), `${origins.origin}/auth/reset-password`);
  assert.deepEqual(JSON.parse(calls[0].options.body), { email: 'owner@example.com' });
});

test('a new owner is invited without a password and bound to the returned Auth id', async () => {
  const calls = [];
  const sql = [];
  const owner = await ensureOwner({
    ref: 'fakecompanyref000001', url: 'https://fakecompanyref000001.supabase.co', serviceRoleKey: 'service',
    email: 'owner@example.com', name: 'Owner', origin: origins.origin,
    runQuery: async (ref, query) => { sql.push(query); return sql.length === 1 ? [] : []; },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (url.includes('/admin/users')) return response({ users: [] });
      return response({ id: 'auth-owner' });
    },
  });
  assert.deepEqual(owner, { created: true, authId: 'auth-owner' });
  const invite = new URL(calls[1].url);
  assert.equal(invite.pathname, '/auth/v1/invite');
  assert.equal(invite.searchParams.get('redirect_to'), `${origins.origin}/auth/reset-password`);
  assert.deepEqual(JSON.parse(calls[1].options.body), { email: 'owner@example.com', data: { name: 'Owner' } });
  assert.equal(calls[1].options.body.includes('password'), false);
  assert.match(sql[1], /auth-owner/);
});

test('an existing Auth login gets recovery and a missing public row is linked', async () => {
  const calls = [];
  const sql = [];
  const owner = await ensureOwner({
    ref: 'fakecompanyref000001', url: 'https://fakecompanyref000001.supabase.co', serviceRoleKey: 'service',
    email: 'owner@example.com', name: 'Owner', origin: origins.origin,
    runQuery: async (ref, query) => { sql.push(query); return []; },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (url.includes('/admin/users')) return response({ users: [{ id: 'existing-auth', email: 'owner@example.com', last_sign_in_at: '2026-11-01T00:00:00Z' }] });
      return response({});
    },
  });
  assert.equal(owner.created, false);
  assert.equal(new URL(calls[1].url).pathname, '/auth/v1/recover');
  assert.match(sql[1], /existing-auth/);
});

test('owner-link is a dry run by default and uses a Management API service key to send', async () => {
  const dry = await sendOwnerLink({
    company: { ref: 'fakecompanyref000001', origin: origins.origin }, email: 'owner@example.com',
    call: async () => { throw new Error('not needed'); },
  });
  assert.deepEqual(dry, { email: 'owner@example.com', sent: false });
  const sent = await sendOwnerLink({
    company: { ref: 'fakecompanyref000001', origin: origins.origin }, email: 'owner@example.com', send: true,
    call: async () => [{ name: 'service_role', api_key: 'fake-service-key' }],
    fetchImpl: async (url) => url.includes('/admin/users')
      ? response({ users: [{ id: 'existing-auth', email: 'owner@example.com', last_sign_in_at: '2026-11-01T00:00:00Z' }] })
      : response({}),
  });
  assert.deepEqual(sent, { email: 'owner@example.com', sent: true, delivery: 'recovery' });
});

test('owner onboarding never generates or persists a sign-in link', () => {
  const forbidden = ['action' + '_link', 'ownerPassword' + 'Link', 'generate' + '_link'];
  for (const file of ['new-company.mjs', 'owner-link.mjs', 'lib/onboardingSteps.mjs']) {
    const source = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
    for (const term of forbidden) assert.equal(source.includes(term), false, `${file} contains ${term}`);
  }
});

test('steps include edition, subscription and AI keys at their confirmed anchors', () => {
  assert.deepEqual(orderedSteps().map((step) => step.key), [
    'database', 'migrations', 'edition', 'keys-and-sign-in', 'email', 'profile-and-owner', 'capture',
    'ai-billing', 'subscription', 'edge-functions', 'hosting', 'ai-keys', 'registry',
  ]);
  const withExtra = orderedSteps([...EXTRA_STEPS, { key: 'later', label: 'Later', after: 'capture', run: async () => '' }]);
  assert.equal(withExtra[withExtra.findIndex((step) => step.key === 'capture') + 1].key, 'later');
  assert.deepEqual(FUNCTIONS, ['invite-user', 'delete-user', ...EXTRA_FUNCTIONS]);
});

test('resume starts at the first unfinished step', async () => {
  const ran = [];
  const steps = ['database', 'migrations', 'capture'].map((key) => ({ key, label: key, run: async () => { ran.push(key); return key; } }));
  const registry = { companies: { demo1: {
    ref: 'fakecompanyref000001',
    onboarding: { steps: { database: { status: 'done' }, migrations: { status: 'failed' } } },
  } } };
  const writes = [];
  const result = await runOnboarding({ ...companyOptions, resume: true }, {
    steps, registry, sink: async (slug, value) => writes.push({ slug, value }), log: () => {},
  });
  assert.deepEqual(ran, ['migrations', 'capture']);
  assert.deepEqual(result.steps, ['migrations', 'capture']);
  assert.equal(writes.at(-1).value.status, 'done');
});

test('a failed step is recorded with a short redacted reason', async () => {
  const writes = [];
  await assert.rejects(runOnboarding(companyOptions, {
    steps: [{ key: 'database', label: 'Database', run: async () => { throw new Error(`failed token=re_secret ${'x'.repeat(600)}`); } }],
    registry: { companies: {} }, sink: async (slug, value) => writes.push(value), log: () => {},
  }), /failed/);
  const onboarding = writes.at(-1);
  assert.equal(onboarding.status, 'failed');
  assert.equal(onboarding.steps.database.status, 'failed');
  assert.equal(onboarding.steps.database.detail.includes('re_secret'), false);
  assert.ok(onboarding.steps.database.detail.length <= 500);
  assert.equal(createStepRecorder({ slug: 'demo1', sink: async () => {}, initial: onboarding }).firstUnfinished(['database']), 'database');
});

test('dry-run prints every plan without reading the registry or calling a provider', async () => {
  let calls = 0;
  const forbidden = async () => { calls += 1; throw new Error('provider call in dry-run'); };
  const result = await runOnboarding({ ...companyOptions, dryRun: true }, {
    readRegistry: forbidden, ensureProject: forbidden, ensureKeys: forbidden, api: forbidden,
    runSql: forbidden, deployHosting: forbidden, importModule: forbidden,
    readSecrets: forbidden, writeSecrets: forbidden,
    spawn: () => { calls += 1; }, sink: forbidden, log: () => {},
  });
  assert.equal(calls, 0);
  assert.equal(result.status, 'dry-run');
  assert.deepEqual(result.steps, orderedSteps().map((step) => step.key));
});

test('edition is mandatory when the chain already contains entitlements', async () => {
  const step = orderedSteps().find((entry) => entry.key === 'edition');
  await assert.rejects(step.run({
    dryRun: false,
    importModule: async () => { throw Object.assign(new Error('missing'), { code: 'ERR_MODULE_NOT_FOUND' }); },
    runSql: async () => [{ present: true }],
  }), /edition must narrow the grandfathered seed; entitlements\.mjs missing/);
  const skipped = await step.run({
    dryRun: false,
    importModule: async () => { throw Object.assign(new Error('missing'), { code: 'ERR_MODULE_NOT_FOUND' }); },
    runSql: async () => [{ present: false }],
  });
  assert.equal(skipped.status, 'skipped');
});

test('subscription activation is guarded and uses the company edition', async () => {
  const step = orderedSteps().find((entry) => entry.key === 'subscription');
  const queries = [];
  const detail = await step.run({
    slug: 'demo1', edition: 'marketers',
    runSql: async (ref, query) => { queries.push(query); return queries.length === 1 ? [{ present: true }] : []; },
  });
  assert.match(queries[0], /to_regproc\('public\.app_subscription_activate'\)/);
  assert.match(queries[1], /'base_marketers', 1, 'base:demo1'/);
  assert.equal(detail, 'base_marketers subscription activated');
});

test('the AI key step prefers applyProviderKeys and falls back to linkSharedVariables', async () => {
  const step = orderedSteps().find((entry) => entry.key === 'ai-keys');
  let received;
  const detail = await step.run({
    slug: 'demo1', dryRun: false, hosting: { projectId: 'prj_fake' },
    importModule: async () => ({
      applyProviderKeys: async (options) => {
        received = options;
        return { applied: ['APP_ANTHROPIC_API_KEY'], skipped: [{ name: 'DEEPSEEK_API_KEY', reason: 'not created yet' }] };
      },
    }),
  });
  assert.equal(received.projectId, 'prj_fake');
  assert.equal(received.dryRun, false);
  assert.ok(received.teamId);
  assert.equal(detail, 'applied: APP_ANTHROPIC_API_KEY; skipped: DEEPSEEK_API_KEY');

  const previousToken = process.env.VERCEL_TOKEN;
  process.env.VERCEL_TOKEN = 'fake-vercel-token';
  try {
    await step.run({
      slug: 'demo1', dryRun: false, hosting: { projectId: 'prj_fake' },
      importModule: async () => ({ linkSharedVariables: async (options) => { received = options; return { applied: [], skipped: [] }; } }),
    });
    assert.equal(received.token, 'fake-vercel-token');
    assert.equal(received.projectId, 'prj_fake');
  } finally {
    if (previousToken === undefined) delete process.env.VERCEL_TOKEN;
    else process.env.VERCEL_TOKEN = previousToken;
  }
});

test('setup progress uses Management API keys and flags required work open for three days', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.startsWith('https://api.supabase.com/')) return response([{ name: 'service_role', api_key: 'fake-service-key' }]);
    if (url.includes('oldcompanyref000001')) return response([{ key: 'profile', state: 'open' }, { key: 'team', state: 'done' }]);
    return response({}, 404);
  };
  const result = await collectSetupProgress({
    companies: {
      old: { ref: 'oldcompanyref000001', createdAt: '2026-11-07T00:00:00.000Z' },
      fresh: { ref: 'freshcompanyref00001', createdAt: '2026-11-10T00:00:00.000Z' },
    },
    accessToken: 'fake-management-token', fetchImpl, now: () => '2026-11-11T00:00:00.000Z',
  });
  assert.deepEqual(result.rows, [
    { slug: 'old', item_key: 'profile', state: 'open', at: '2026-11-11T00:00:00.000Z' },
    { slug: 'old', item_key: 'team', state: 'done', at: '2026-11-11T00:00:00.000Z' },
  ]);
  assert.deepEqual(result.clients, [
    { slug: 'old', status: 'stuck', stuck: true },
    { slug: 'fresh', status: 'not-deployed', stuck: false },
  ]);
  assert.equal(JSON.stringify(result).includes('fake-service-key'), false);
  assert.equal(JSON.stringify(result).includes('fake-management-token'), false);
  assert.equal(calls.length, 4);
});

test('optional open work does not mark a client stuck', () => {
  const result = companyProgress(
    { slug: 'demo1', createdAt: '2026-11-01T00:00:00.000Z' },
    [{ key: 'optional', state: 'open', required: false }],
    '2026-11-11T00:00:00.000Z',
  );
  assert.equal(result.client.stuck, false);
});

test('setup progress writes only with explicit control credentials', async () => {
  let calls = 0;
  const skipped = await writeSetupProgress([{ slug: 'demo1', item_key: 'team', state: 'open', at: 'now' }], {
    controlUrl: '', controlKey: '', fetchImpl: async () => { calls += 1; },
  });
  assert.equal(skipped.skipped, true);
  assert.equal(calls, 0);
  const rows = [{ slug: 'demo1', item_key: 'team', state: 'open', at: 'now' }];
  const written = await writeSetupProgress(rows, {
    controlUrl: 'https://control.invalid', controlKey: 'fake-control-key',
    fetchImpl: async (url, options) => {
      calls += 1;
      assert.equal(url, 'https://control.invalid/rest/v1/fleet_setup_progress');
      assert.deepEqual(JSON.parse(options.body), rows);
      return { ok: true, status: 201 };
    },
  });
  assert.deepEqual(written, { written: 1, skipped: false });
  assert.equal(calls, 1);
});

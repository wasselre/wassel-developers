import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AUTH_SETTINGS, buildAuthPatch, main as authSettingsMain } from './auth-settings.mjs';
import { buildAuthEmailPatch, ensureSendingKey, fillTemplate, redactPatch, resendClient } from './lib/email.mjs';
import { deployHosting, deployProduction, hostingEnvironment, vercel, waitForDomain } from './lib/hosting.mjs';
import { COMPANY_EDITION_ROWS_SQL, COMPANY_EDITION_TABLE_SQL, readCompanyEdition } from './lib/entitlements.mjs';
import {
  activeRegistryCompanies, companyArguments, createStepRecorder, deployFunctions, ensureOwner, EXTRA_FUNCTIONS, FUNCTIONS,
  safeStepDetail, sendOwnerPasswordEmail, startFleetOnboarding, upsertFleetCompany, upsertFleetOnboarding, readFleetRegistry,
} from './lib/onboardingSteps.mjs';
import { registrySource } from './lib/registry.mjs';
import { EXTRA_STEPS, orderedSteps, runOnboarding } from './new-company.mjs';
import { ownerHostingStatus, sendOwnerLink } from './owner-link.mjs';
import { collectSetupProgress, companyProgress, writeSetupProgress } from './setup-progress.mjs';
import { companiesFrom } from './lib/aiBilling.mjs';
import { startRelease } from './lib/rollout.mjs';

const origins = {
  origin: 'https://demo1.app.wassel.re',
  reachableOrigin: 'https://wd-demo1-wassel1.vercel.app',
};
const companyOptions = {
  slug: 'demo1', nameEn: 'Demo', nameAr: 'تجربة', ownerEmail: 'a@example.invalid', ownerName: 'A',
};
const response = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data });
const temporaryDirectory = (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'onboarding-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
};

function withResendKey(t) {
  const previous = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 'fake-resend-management-key';
  t.after(() => {
    if (previous === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previous;
  });
}

test('Auth patches contain settings by default and redirects only when requested', () => {
  const patch = buildAuthPatch(AUTH_SETTINGS, origins);
  assert.deepEqual(patch, AUTH_SETTINGS.settings);
  assert.equal(AUTH_SETTINGS.settings.password_min_length, 8);
  assert.equal(patch.disable_signup, true);
  assert.equal(patch.password_hibp_enabled, true);
  assert.equal('site_url' in patch, false);
  const redirected = buildAuthPatch(AUTH_SETTINGS, origins, { redirects: true });
  assert.equal(redirected.site_url, origins.origin);
  assert.equal(redirected.uri_allow_list, `${origins.origin}/auth/reset-password,${origins.reachableOrigin}/auth/reset-password,${origins.reachableOrigin}/**`);
});

function ownerVariant(html, owner) {
  return html.replace(/\{\{ if (not )?\.Data\.owner \}\}([\s\S]*?)(?:\{\{ else \}\}([\s\S]*?))?\{\{ end \}\}/g,
    (match, negated, yes, no = '') => (negated ? !owner : owner) ? yes : no);
}

test('both Auth emails render distinct owner and team wording without an owner ignore instruction', () => {
  const patch = buildAuthEmailPatch({ nameEn: 'Demo & Co', nameAr: 'شركة <تجربة>', smtpPassword: 're_scoped_secret' });
  assert.equal(patch.smtp_host, 'smtp.resend.com');
  assert.equal(patch.smtp_port, '465');
  assert.equal(patch.smtp_user, 'resend');
  assert.equal(patch.smtp_admin_email, 'app@wassel.re');
  assert.equal(patch.smtp_sender_name, 'Demo & Co via Wassel');
  assert.equal(ownerVariant(patch.mailer_subjects_invite, true), "منصة وصل لشركتك جاهزة | Your company's Wassel is ready");
  assert.equal(ownerVariant(patch.mailer_subjects_invite, false), 'دعوة إلى شركة <تجربة> | Invitation to Demo & Co');
  for (const [kind, content] of Object.entries({
    invite: patch.mailer_templates_invite_content,
    recovery: patch.mailer_templates_recovery_content,
  })) {
    assert.match(content, /Demo &amp; Co/);
    assert.match(content, /شركة &lt;تجربة&gt;/);
    assert.match(content, /\{\{ \.ConfirmationURL \}\}/);
    assert.equal(content.includes('{{company_'), false);
    const owner = ownerVariant(content, true);
    const team = ownerVariant(content, false);
    assert.match(owner, /Your company's Wassel is ready/);
    assert.match(owner, /منصة وصل لشركتك جاهزة/);
    assert.match(owner, /Need help\? Contact Wassel support\./);
    assert.equal(owner.includes('ignore this email'), false, `${kind} owner must not say ignore`);
    assert.equal(owner.includes('تجاهل هذه الرسالة'), false, `${kind} owner must not say ignore in Arabic`);
    assert.equal(team.includes("Your company's Wassel is ready"), false);
    if (kind === 'recovery') {
      assert.match(team, /Reset your Demo &amp; Co password/);
      assert.match(team, /ignore this email/);
    } else {
      assert.match(team, /Welcome to Demo &amp; Co/);
      assert.match(team, /You have been invited to join/);
    }
  }
  assert.equal(JSON.stringify(redactPatch(patch)).includes('re_scoped_secret'), false);
  assert.throws(() => fillTemplate('{{company_unknown}}', { nameEn: 'Demo', nameAr: 'تجربة' }), /Unknown company placeholder/);
});

test('both Auth emails use only named colours, readable text, Western digits and split fallback directions', () => {
  const patch = buildAuthEmailPatch({ nameEn: 'Demo', nameAr: 'تجربة', smtpPassword: 're_scoped_secret' });
  const colours = new Set(['#F8F5E9', '#FFFFFF', '#302820', '#6B4226', '#E8D9C0', '#B8734F', '#8E2F22', '#F6DED8', '#2F5634', '#E2ECDF', '#8A7A6C']);
  const borders = new Set(['rgba(107,66,38,0.14)', 'rgba(107,66,38,0.10)']);
  for (const content of [patch.mailer_templates_invite_content, patch.mailer_templates_recovery_content]) {
    for (const match of content.matchAll(/#[0-9A-Fa-f]{6}\b/g)) assert.ok(colours.has(match[0].toUpperCase()), match[0]);
    for (const match of content.matchAll(/rgba\([^)]+\)/g)) assert.ok(borders.has(match[0]), match[0]);
    const sizes = [...content.matchAll(/font-size:(\d+)px/g)].map((match) => Number(match[1]));
    assert.ok(sizes.length > 0);
    for (const size of sizes) {
      assert.ok(size >= 14, `text is ${size}px`);
      assert.ok([14, 16, 18, 20, 24, 28, 30].includes(size), `non-standard size ${size}`);
    }
    assert.equal(/[٠-٩]/.test(content), false);
    assert.equal(content.includes('٢٤'), false);
    assert.match(content, /24 hours/);
    assert.match(content, /24 ساعة/);
    assert.match(content, /<p dir="rtl"[^>]*>إن لم يعمل الزر، انسخ هذا الرابط:<\/p>/);
    assert.match(content, /<p dir="ltr"[^>]*>If the button does not work, copy this link:<\/p>/);
    assert.equal(content.includes('Reply to'), false);
    assert.equal(/gradient\(/.test(content), false);
  }
});

test('dry-run sending-key checks make no Resend calls or writes', async () => {
  const result = await ensureSendingKey({
    slug: 'demo1', dryRun: true,
    resend: { listKeys: async () => { throw new Error('network'); } },
    writeSecrets: () => { throw new Error('write'); },
  });
  assert.deepEqual(result, { created: false, dryRun: true });
});

test('an existing sending key with configured SMTP is unchanged', async () => {
  const result = await ensureSendingKey({
    slug: 'demo1', smtpConfigured: true,
    readSecrets: async () => ({ resendKeyId: 'key_1' }),
    resend: {
      listKeys: async () => ({ data: [{ id: 'key_1', name: 'wd-demo1' }] }),
      listDomains: async () => { throw new Error('not needed'); },
      createKey: async () => { throw new Error('not needed'); },
    },
  });
  assert.deepEqual(result, { created: false, keyId: 'key_1', supersededKeyIds: [] });
});

test('configured SMTP keeps the recorded new Resend key after an old-key deletion failed', async () => {
  const resend = {
    listKeys: async () => ({ data: [
      { id: 'old-first', name: 'wd-demo1', created_at: '2026-11-10T00:00:00Z' },
      { id: 'new-second', name: 'wd-demo1', created_at: '2026-11-11T00:00:00Z' },
    ] }),
    listDomains: async () => { throw new Error('must not create another key'); },
    createKey: async () => { throw new Error('must not create another key'); },
  };
  for (const secrets of [{ resendKeyId: 'new-second' }, {}]) {
    const result = await ensureSendingKey({
      slug: 'demo1', smtpConfigured: true, resend, readSecrets: async () => secrets,
    });
    assert.deepEqual(result, { created: false, keyId: 'new-second', supersededKeyIds: [] });
  }
});

test('email replacement creates and patches before deleting every superseded key', async (t) => {
  withResendKey(t);
  const events = [];
  const writes = [];
  const resend = {
    listKeys: async () => ({ data: [{ id: 'old-1', name: 'wd-demo1' }, { id: 'other', name: 'another' }, { id: 'old-2', name: 'wd-demo1' }] }),
    listDomains: async () => ({ data: [{ id: 'domain_1', name: 'wassel.re', status: 'verified', capabilities: { sending: 'enabled' } }] }),
    createKey: async (body) => { events.push(['create', body]); return { id: 'new', token: 're_new_scoped' }; },
    deleteKey: async (id) => events.push(['delete', id]),
  };
  const step = orderedSteps().find((entry) => entry.key === 'email');
  const detail = await step.run({
    slug: 'demo1', nameEn: 'Demo', nameAr: 'تجربة', ref: 'fakecompanyref000001', ...origins,
    resend, rotateEmailKey: false, writeSecrets: (slug, value) => writes.push({ slug, value }),
    api: async (path, options) => {
      if (!options?.method) return { external_email_enabled: false, smtp_host: null };
      events.push(['patch', options.body]);
      return {};
    },
  });
  assert.deepEqual(events.map(([event]) => event), ['create', 'patch', 'delete', 'delete']);
  assert.deepEqual(events.slice(2), [['delete', 'old-1'], ['delete', 'old-2']]);
  assert.equal(events[0][1].name, 'wd-demo1');
  assert.equal(events[0][1].permission, 'sending_access');
  assert.equal(events[0][1].domain_id, 'domain_1');
  assert.equal(events[1][1].smtp_pass, 're_new_scoped');
  assert.deepEqual(writes, [{ slug: 'demo1', value: { resendKeyId: 'new' } }]);
  assert.match(detail, /deleted old keys: old-1, old-2/);
});

test('a failed SMTP patch or unverified domain never deletes an old key', async (t) => {
  withResendKey(t);
  let deleted = 0;
  const resend = {
    listKeys: async () => ({ data: [{ id: 'old', name: 'wd-demo1' }] }),
    listDomains: async () => ({ data: [{ id: 'domain_1', name: 'wassel.re', status: 'verified', capabilities: { sending: 'enabled' } }] }),
    createKey: async () => ({ id: 'new', token: 're_new_scoped' }),
    deleteKey: async () => { deleted += 1; },
  };
  const step = orderedSteps().find((entry) => entry.key === 'email');
  await assert.rejects(step.run({
    slug: 'demo1', nameEn: 'Demo', nameAr: 'تجربة', ref: 'fakecompanyref000001', ...origins,
    resend, rotateEmailKey: true, writeSecrets: () => {},
    api: async (path, options) => {
      if (!options?.method) return { external_email_enabled: true, smtp_host: 'smtp.resend.com' };
      throw new Error('PATCH failed');
    },
  }), /PATCH failed/);
  assert.equal(deleted, 0);
  await assert.rejects(ensureSendingKey({
    slug: 'demo1', writeSecrets: () => {},
    resend: { ...resend, listDomains: async () => ({ data: [{ name: 'wassel.re', status: 'pending', capabilities: { sending: 'disabled' } }] }) },
  }), /not verified/);
  assert.equal(deleted, 0);
});

test('the real Resend client exposes key deletion by ID', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://api.resend.com/api-keys/key_1');
    assert.equal(options.method, 'DELETE');
    return response({ id: 'key_1', deleted: true });
  };
  try {
    assert.deepEqual(await resendClient('fake-management-key').deleteKey('key_1'), { id: 'key_1', deleted: true });
  } finally {
    globalThis.fetch = previous;
  }
});

test('hosting configures Mumbai, staging and the client-summary switch without waiting for DNS', async () => {
  const environment = hostingEnvironment({ slug: 'demo1', ref: 'fakecompanyref000001', ...origins, anonKey: 'anon', serviceRoleKey: 'service' });
  const byKey = Object.fromEntries(environment.variables.map((entry) => [entry.key, entry]));
  assert.equal(environment.releaseBranch, 'release');
  assert.equal(byKey.SUPABASE_SERVICE_ROLE_KEY.type, 'encrypted');
  assert.equal(byKey.APP_CLIENT_SUMMARY_ENABLED.value, 'true');
  assert.equal(hostingEnvironment({ slug: 'test', ref: 'x', origin: 'https://x.invalid', anonKey: 'a', serviceRoleKey: 's' }).releaseBranch, 'main');

  const calls = [];
  const request = async (path, options = {}) => {
    calls.push({ path, options });
    if (path === '/v9/projects/wd-demo1') throw Object.assign(new Error('not found'), { status: 404 });
    if (path === '/v11/projects') return { id: 'prj_new' };
    if (path.startsWith('/v10/projects/prj_new/env')) return { failed: [] };
    if (path.endsWith('/domains')) throw Object.assign(new Error('already exists'), { status: 409 });
    return {};
  };
  const result = await deployHosting({ slug: 'demo1', ref: 'fakecompanyref000001', ...origins, anonKey: 'anon', serviceRoleKey: 'service', registry: {}, request });
  assert.equal(result.projectId, 'prj_new');
  assert.equal(result.releaseBranch, 'release');
  assert.equal(result.domain, undefined);
  assert.equal(calls[1].options.body.resourceConfig.functionDefaultRegions[0], 'bom1');
  assert.equal(calls[1].options.body.gitRepository.repo, 'wasselre/wassel-developers');
  assert.equal(calls.some(({ path }) => path.includes('/config') || path.includes('/certs')), false);
});

test('hosting follows main for test-ring companies and release for every other company', async () => {
  const registry = { companies: {
    'test-mkt': { slug: 'test-mkt', ring: 'test' },
    demo1: { slug: 'demo1', ring: 'rest' },
  } };
  for (const [slug, branch] of [['test-mkt', 'main'], ['demo1', 'release']]) {
    const ref = 'fakecompanyref000001';
    const origin = `https://${slug}.app.wassel.re`;
    const environment = hostingEnvironment({ slug, ref, origin, anonKey: 'anon', serviceRoleKey: 'service', registry });
    assert.equal(environment.releaseBranch, branch);
    assert.equal(environment.variables.find((entry) => entry.key === 'APP_RELEASE_BRANCH').value, branch);
    const calls = [];
    const result = await deployHosting({
      slug, ref, origin, anonKey: 'anon', serviceRoleKey: 'service', registry,
      request: async (path, options = {}) => {
        calls.push({ path, options });
        if (path === `/v9/projects/wd-${slug}`) return { id: `prj_${slug}` };
        if (path.startsWith(`/v10/projects/prj_${slug}/env`)) return { failed: [] };
        return {};
      },
    });
    assert.equal(result.releaseBranch, branch);
    assert.equal(calls.some(({ path }) => path.endsWith('/branch')), branch === 'release');
  }
  await assert.rejects(deployHosting({ slug: 'demo1' }), /requires an explicit registry/);

  const step = orderedSteps().find((entry) => entry.key === 'hosting');
  let forwarded;
  await runOnboarding({ ...companyOptions, slug: 'new-test', ring: 'test' }, {
    steps: [step], registry,
    ensureKeys: async () => ({ anonKey: 'anon', serviceRoleKey: 'service' }),
    deployHosting: async (options) => { forwarded = options; return { projectName: 'wd-new-test', releaseBranch: 'main' }; },
    cloudTickSecret: async () => ({ value: 't'.repeat(43), created: true }),
    sink: async () => {}, log: () => {},
  });
  // The official lines' timer secret reaches the deployment as an encrypted variable.
  assert.equal(forwarded.cloudTickSecret, 't'.repeat(43));
  assert.deepEqual(hostingEnvironment(forwarded).variables.filter((v) => v.key === 'APP_WA_CLOUD_TICK_SECRET').map((v) => v.type), ['encrypted']);
  assert.equal(forwarded.registry.companies['new-test'].ring, 'test');
  assert.equal(registry.companies['new-test'], undefined, 'the supplied registry is not mutated');
  assert.equal(hostingEnvironment(forwarded).releaseBranch, 'main');

  let saved;
  await orderedSteps().find((entry) => entry.key === 'registry').run({
    slug: 'new-test', ring: 'test', edition: 'marketers', ref: 'fakecompanyref000001', ...origins,
    nameEn: 'Demo', nameAr: 'تجربة', previous: null, now: () => '2026-11-12T00:00:00Z',
    upsertCompany: async (entry) => { saved = entry; },
  });
  assert.equal(saved.ring, 'test');
});

test('registered test companies keep their ring without --ring and changes require --change-ring', async () => {
  const hosting = orderedSteps().find((entry) => entry.key === 'hosting');
  const registryStep = orderedSteps().find((entry) => entry.key === 'registry');
  for (const slug of ['test', 'test-mkt']) {
    const ref = 'fakecompanyref000001';
    const registry = {
      companies: { [slug]: { slug, ref, ring: 'test', status: 'active' } },
      onboarding: { [slug]: { context: { ref }, steps: {} } },
    };
    let forwarded;
    let saved;
    await runOnboarding({ ...companyOptions, slug, resume: true }, {
      steps: [hosting, registryStep], registry,
      ensureKeys: async () => ({ anonKey: 'anon', serviceRoleKey: 'service' }),
      deployHosting: async (options) => { forwarded = options; return { projectName: `wd-${slug}`, releaseBranch: 'main' }; },
      cloudTickSecret: async () => ({ value: 't'.repeat(43), created: false }),
      upsertCompany: async (entry) => { saved = entry; },
      sink: async () => {}, log: () => {},
    });
    assert.equal(forwarded.registry.companies[slug].ring, 'test');
    assert.equal(hostingEnvironment(forwarded).releaseBranch, 'main');
    assert.equal(saved.ring, 'test');
  }

  const registry = { companies: { test: { slug: 'test', ring: 'test' } } };
  await assert.rejects(runOnboarding({ ...companyOptions, slug: 'test', ring: 'rest' }, {
    steps: [hosting], registry,
    deployHosting: async () => { throw new Error('an unapproved ring change must not reach hosting'); },
    sink: async () => {}, log: () => {},
  }), /--change-ring/);

  const logs = [];
  const changed = await runOnboarding({ ...companyOptions, slug: 'test', ring: 'rest', changeRing: true, dryRun: true }, {
    registry, log: (line) => logs.push(line),
  });
  assert.equal(changed.status, 'dry-run');
  assert.match(logs.join('\n'), /deploy release to production/);
  assert.match(logs.join('\n'), /ring: rest/);
});

test('CLI JSON errors acquire HTTP-equivalent statuses for creation and domain reruns', async () => {
  for (const [body, status] of [
    [{ error: { code: 'not_found', message: 'missing' } }, 404],
    [{ error: { code: 'domain_error', message: 'domain already exists' } }, 409],
  ]) {
    await assert.rejects(vercel('/v9/projects/wd-demo1', {
      token: '', spawn: () => ({ status: 1, stdout: '', stderr: JSON.stringify(body) }),
    }), (error) => error.status === status);
  }
  const parsed = await vercel('/v9/projects/wd-demo1', {
    token: '', spawn: (command, args) => {
      assert.equal(command, 'vercel');
      assert.ok(args.includes('--raw'));
      return { status: 0, stdout: '{"id":"prj_cli"}', stderr: '' };
    },
  });
  assert.equal(parsed.id, 'prj_cli');
});

test('domain readiness requires verification, correct DNS and an unexpired matching certificate', async () => {
  const calls = [];
  const ready = await waitForDomain({
    host: 'demo1.app.wassel.re', projectId: 'prj_demo', now: () => 100, timeoutMs: 0,
    call: async (path) => {
      calls.push(path);
      if (path.startsWith('/v9/')) return { verified: true };
      if (path.startsWith('/v6/')) return { misconfigured: false };
      return { certs: [{ cns: ['demo1.app.wassel.re'], expiresAt: 101 }] };
    },
  });
  assert.equal(ready.status, 'ready');
  assert.deepEqual(calls, ['/v9/projects/prj_demo/domains/demo1.app.wassel.re', '/v6/domains/demo1.app.wassel.re/config', '/v8/certs']);

  const noCertificate = await waitForDomain({
    host: 'demo1.app.wassel.re', projectId: 'prj_demo', now: () => 100, timeoutMs: 0,
    call: async (path) => {
      if (path.startsWith('/v9/')) return { verified: true };
      if (path.startsWith('/v6/')) return { misconfigured: false };
      return { certs: [{ cns: ['other.app.wassel.re'], expiresAt: 1000 }, { cns: ['demo1.app.wassel.re'], expiresAt: 99 }] };
    },
  });
  assert.equal(noCertificate.status, 'timeout');
  assert.match(noCertificate.detail, /no unexpired certificate/);
  const waiting = await waitForDomain({
    host: 'demo1.app.wassel.re', projectId: 'prj_demo', now: () => 0, timeoutMs: 0,
    call: async () => ({ verified: false }),
  });
  assert.equal(waiting.status, 'waiting-dns');
  assert.match(waiting.detail, /\*\.app wildcard CNAME/);
});

test('the first production deployment uses the connected release branch and waits for a valid domain', async () => {
  const calls = [];
  let now = 0;
  const request = async (path, options = {}) => {
    calls.push({ path, options });
    if (path === '/v13/deployments') return { id: 'dpl_1', readyState: 'QUEUED' };
    if (path === '/v13/deployments/dpl_1') return { id: 'dpl_1', readyState: 'READY' };
    if (path.startsWith('/v9/')) return { verified: true };
    if (path.startsWith('/v6/')) return { misconfigured: false };
    return { certs: [{ cns: ['demo1.app.wassel.re'], expiresAt: now + 1000 }] };
  };
  const result = await deployProduction({
    slug: 'demo1', projectName: 'wd-demo1', projectId: 'prj_demo', releaseBranch: 'release', origin: origins.origin,
    now: () => now, sleep: async () => { now += 10; }, request,
  });
  assert.equal(result.status, 'ready');
  assert.equal(result.id, 'dpl_1');
  assert.deepEqual(calls[0].options.body, {
    name: 'wd-demo1', project: 'prj_demo', target: 'production',
    gitSource: { type: 'github', org: 'wasselre', repo: 'wassel-developers', ref: 'release' },
  });
  assert.equal(calls[0].options.method, 'POST');

  calls.length = 0;
  await deployProduction({
    slug: 'test-mkt', projectName: 'wd-test-mkt', projectId: 'prj_test', origin: origins.origin,
    registry: { companies: { 'test-mkt': { slug: 'test-mkt', ring: 'test' } } },
    now: () => now, sleep: async () => { now += 10; }, request,
  });
  assert.equal(calls[0].options.body.gitSource.ref, 'main');
});

test('deployment ERROR and CANCELED fail, while a polling timeout needs attention', async () => {
  for (const readyState of ['ERROR', 'CANCELED']) {
    await assert.rejects(deployProduction({
      slug: 'demo1', projectName: 'wd-demo1', projectId: 'prj_demo', origin: origins.origin,
      request: async () => ({ id: 'dpl_bad', readyState, errorCode: 'build_failed', errorMessage: 'failed safely' }),
    }), new RegExp(readyState));
  }
  const pending = await deployProduction({
    slug: 'demo1', projectName: 'wd-demo1', projectId: 'prj_demo', origin: origins.origin,
    now: () => 0, timeoutMs: 0,
    request: async () => ({ id: 'dpl_wait', readyState: 'BUILDING' }),
  });
  assert.equal(pending.status, 'needs-attention');
  assert.match(pending.detail, /15 minutes/);
});

test('company arguments reject unsafe names and a flag used as another option value', async () => {
  const args = ['--slug', 'demo1', '--name-en', 'Demo', '--name-ar', 'تجريبي', '--owner-email', 'owner@example.com', '--owner-name', 'Owner'];
  assert.deepEqual(companyArguments(args), {
    slug: 'demo1', nameEn: 'Demo', nameAr: 'تجريبي', ownerEmail: 'owner@example.com', ownerName: 'Owner',
    edition: 'developers', ring: undefined, dryRun: false, resume: false, skipHosting: false, rotateEmailKey: false, changeRing: false,
  });
  assert.equal(companyArguments([...args, '--ring', 'test']).ring, 'test');
  assert.equal(companyArguments([...args, '--change-ring']).changeRing, true);
  assert.throws(() => companyArguments(args.slice(2)), /--slug/);
  assert.throws(() => companyArguments(['--slug', 'Bad Slug']), /lowercase slug/);
  assert.throws(() => companyArguments([...args, '--edition', 'unknown']), /--edition/);
  assert.throws(() => companyArguments([...args, '--ring', 'production']), /--ring test or rest/);
  assert.throws(() => companyArguments(['--slug', '--name-en', 'Demo']), /--slug needs a value/);
  assert.throws(() => companyArguments(args.map((value) => value === 'Demo' ? '{{Demo}}' : value)), /cannot contain/);
  await assert.rejects(runOnboarding({ ...companyOptions, nameAr: '{{شركة}}' }), /cannot contain/);
});

test('owner recovery uses the exact redirect and invites carry owner metadata without a password', async () => {
  const recoveryCalls = [];
  await sendOwnerPasswordEmail({
    url: 'https://fakecompanyref000001.supabase.co', apiKey: 'service', email: 'owner@example.com', ...origins,
    user: { id: 'auth-owner', user_metadata: { owner: true, name: 'Owner' } },
    fetchImpl: async (url, options) => { recoveryCalls.push({ url, options }); return response({}); },
  });
  assert.equal(recoveryCalls.length, 1, 'an already-marked owner needs no metadata update');
  const recovery = new URL(recoveryCalls[0].url);
  assert.equal(recovery.pathname, '/auth/v1/recover');
  assert.equal(recovery.searchParams.get('redirect_to'), `${origins.origin}/auth/reset-password`);
  assert.deepEqual(JSON.parse(recoveryCalls[0].options.body), { email: 'owner@example.com' });

  const calls = [];
  const sql = [];
  const owner = await ensureOwner({
    ref: 'fakecompanyref000001', url: 'https://fakecompanyref000001.supabase.co', serviceRoleKey: 'service',
    email: 'owner@example.com', name: 'Owner', origin: origins.origin,
    runQuery: async (ref, query) => { sql.push(query); return []; },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return response(url.includes('/admin/users') ? { users: [] } : { id: 'auth-owner' });
    },
  });
  assert.deepEqual(owner, { created: true, authId: 'auth-owner', emailSent: true });
  const invite = new URL(calls[1].url);
  assert.equal(invite.pathname, '/auth/v1/invite');
  assert.deepEqual(JSON.parse(calls[1].options.body), { email: 'owner@example.com', data: { owner: true, name: 'Owner' } });
  assert.equal(calls[1].options.body.includes('password'), false);
  assert.match(sql[1], /auth-owner/);
});

test('an already signed-in owner is linked without metadata changes or another email', async () => {
  const calls = [];
  const sql = [];
  const owner = await ensureOwner({
    ref: 'fakecompanyref000001', url: 'https://fakecompanyref000001.supabase.co', serviceRoleKey: 'service',
    email: 'owner@example.com', name: 'Owner', origin: origins.origin,
    runQuery: async (ref, query) => { sql.push(query); return []; },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return response(url.includes('/admin/users')
        ? { users: [{ id: 'existing-auth', email: 'owner@example.com', last_sign_in_at: '2026-11-01T00:00:00Z', user_metadata: { name: 'Before', custom: 'keep' } }] }
        : {});
    },
  });
  assert.deepEqual(owner, { created: false, authId: 'existing-auth', emailSent: false });
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).pathname, '/auth/v1/admin/users');
  assert.equal(calls.some(({ options }) => ['PUT', 'POST'].includes(options.method)), false);
  assert.match(sql[1], /existing-auth/);
});

test('a linked owner receives recovery on resume instead of being mistaken for emailed', async () => {
  const calls = [];
  const owner = await ensureOwner({
    ref: 'fakecompanyref000001', url: 'https://fakecompanyref000001.supabase.co', serviceRoleKey: 'service',
    email: 'owner@example.com', name: 'Owner', origin: origins.origin,
    runQuery: async () => [{ id: 'owner-row', auth_uid: 'existing-auth' }],
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return response(url.includes('/admin/users')
        ? { users: [{ id: 'existing-auth', email: 'owner@example.com', user_metadata: { owner: true } }] }
        : {});
    },
  });
  assert.equal(owner.emailSent, true);
  assert.equal(new URL(calls.at(-1).url).pathname, '/auth/v1/recover');
  assert.equal(calls.some(({ options }) => options.method === 'PUT'), false);
});

async function runOwnerGate({ smtpHost, deployment, skipHosting = false, authUsers = [], edition, ring, changeRing }) {
  const sql = [];
  const authCalls = [];
  const managementCalls = [];
  const writes = [];
  const step = orderedSteps().find((entry) => entry.key === 'owner-invite');
  const result = await runOnboarding({ ...companyOptions, resume: true, skipHosting, ring, changeRing }, {
    steps: [step],
    registry: { companies: {}, onboarding: { demo1: {
      steps: { 'owner-invite': { status: 'needs-attention' }, ...(edition ? { edition } : {}) },
      context: { ref: 'fakecompanyref000001', url: 'https://fakecompanyref000001.supabase.co', deployment },
    } } },
    api: async (path) => { managementCalls.push(path); return { smtp_host: smtpHost }; },
    ensureKeys: async () => ({ serviceRoleKey: 'fake-service-key' }),
    runSql: async (ref, query) => { sql.push(query); return []; },
    authFetch: async (url, options) => {
      authCalls.push({ url, options });
      return response(url.includes('/admin/users') ? { users: authUsers } : { id: 'new-owner-auth' });
    },
    sink: async (slug, value) => writes.push(value), log: () => {},
  });
  return { result, sql, authCalls, managementCalls, writes };
}

test('owner-invite waits for an unresolved edition without Auth, keys or delivery', async () => {
  for (const status of ['needs-attention', 'failed']) {
    const { result, sql, authCalls, managementCalls } = await runOwnerGate({
      smtpHost: 'smtp.resend.com', skipHosting: true,
      edition: { status, action: 'node scripts/fleet/entitlements.mjs apply-edition --reason "onboarding repair"' },
    });
    assert.equal(result.status, 'needs-attention');
    assert.equal(result.attention[0].detail, 'waiting for the edition');
    assert.match(result.attention[0].action, /^after the edition repair: 'node scripts\/fleet\/new-company\.mjs'/);
    assert.match(result.attention[0].action, /--resume/);
    assert.equal(result.attention[0].action.includes('--ring'), false);
    assert.equal(managementCalls.length, 0);
    assert.equal(authCalls.length, 0);
    assert.equal(sql.length, 0);
  }
  const { result } = await runOwnerGate({
    smtpHost: 'smtp.resend.com', skipHosting: true, ring: 'test', changeRing: true,
    edition: { status: 'needs-attention', action: 'repair first' },
  });
  assert.match(result.attention[0].action, /'--ring' 'test' '--change-ring' '--resume'/);
});

test('owner-invite without company SMTP provisions a null-linked public row but sends no email', async () => {
  const { result, sql, authCalls } = await runOwnerGate({
    smtpHost: null, deployment: { status: 'ready', domain: { status: 'ready' } },
  });
  assert.equal(result.status, 'needs-attention');
  assert.equal(result.attention[0].detail, 'owner email not sent — no company email sender: set RESEND_API_KEY, then --resume (or owner-link --send)');
  assert.match(sql[1], /INSERT INTO public.users/);
  assert.match(sql[1], /NULL, true/);
  assert.equal(authCalls.some(({ url }) => url.includes('/invite') || url.includes('/recover')), false);
});

test('owner-invite waits for READY hosting and prints the exact later-send command', async () => {
  const { result } = await runOwnerGate({ smtpHost: 'smtp.resend.com', deployment: { status: 'needs-attention' } });
  assert.equal(result.status, 'needs-attention');
  assert.equal(result.attention[0].detail, 'send later: node scripts/fleet/owner-link.mjs --slug demo1 --send');
});

test('skip-hosting explicitly allows the owner invitation', async () => {
  const { result, authCalls } = await runOwnerGate({ smtpHost: 'smtp.resend.com', skipHosting: true });
  assert.equal(result.status, 'done');
  assert.equal(authCalls.some(({ url }) => url.includes('/invite')), true);
});

test('owner-invite skips delivery when the admin login has already signed in', async () => {
  const { result, authCalls, writes } = await runOwnerGate({
    smtpHost: 'smtp.resend.com', skipHosting: true,
    authUsers: [{ id: 'signed-in', email: companyOptions.ownerEmail, last_sign_in_at: '2026-11-10T00:00:00Z' }],
  });
  assert.equal(result.status, 'done');
  assert.equal(writes.at(-1).steps['owner-invite'].status, 'skipped');
  assert.equal(authCalls.some(({ url }) => url.includes('/invite') || url.includes('/recover')), false);
});

test('owner-link dry runs read the ordered roster but never fetch a service key', async () => {
  const queries = [];
  const dry = await sendOwnerLink({
    company: { ref: 'fakecompanyref000001', origin: origins.origin },
    query: async (ref, query) => { queries.push(query); return [{ id: 'owner-row', email: 'owner@example.com', name_en: 'Owner' }]; },
    call: async () => { throw new Error('must not fetch keys'); },
  });
  assert.deepEqual(dry, { email: 'owner@example.com', sent: false });
  assert.match(queries[0], /ORDER BY created_at ASC, id ASC/);
});

test('owner-link refuses an unknown email unless replacement is explicit, then links the new login', async () => {
  const company = { ref: 'fakecompanyref000001', origin: origins.origin };
  const owners = [{ id: 'owner-row', email: 'old@example.com', name_en: 'Old owner' }];
  await assert.rejects(sendOwnerLink({
    company, email: 'new@example.com', query: async () => owners,
    call: async () => { throw new Error('not needed'); },
  }), /--replace-owner/);
  const dry = await sendOwnerLink({
    company, email: 'new@example.com', replaceOwner: true, query: async () => owners,
    call: async () => { throw new Error('not needed'); },
  });
  assert.deepEqual(dry, { email: 'new@example.com', sent: false, replaceOwner: true });

  const queries = [];
  const sent = await sendOwnerLink({
    company, email: 'new@example.com', replaceOwner: true, send: true,
    checkHosting: async () => ({ ready: true }),
    query: async (ref, query) => { queries.push(query); return query.startsWith('SELECT') ? owners : []; },
    call: async (path) => path.endsWith('/config/auth')
      ? { smtp_host: 'smtp.resend.com' }
      : [{ name: 'service_role', api_key: 'fake-service-key' }],
    fetchImpl: async (url) => response(url.includes('/admin/users')
      ? { users: [{ id: 'new-auth', email: 'new@example.com', last_sign_in_at: '2026-11-01T00:00:00Z' }] }
      : {}),
  });
  assert.deepEqual(sent, { email: 'new@example.com', sent: true, delivery: 'recovery', replaceOwner: true });
  assert.match(queries.at(-1), /UPDATE public.users SET email = 'new@example.com'/);
  assert.match(queries.at(-1), /auth_uid = 'new-auth'/);
});

test('owner-link hosting status requires a READY production deployment and a ready domain', async () => {
  const company = { slug: 'demo1', origin: origins.origin };
  let domainOptions;
  const ready = await ownerHostingStatus(company, {
    request: async (path) => {
      assert.equal(path, '/v9/projects/wd-demo1');
      return { id: 'prj_fake', latestDeployments: [{ id: 'dpl_fake', target: 'production', readyState: 'READY' }] };
    },
    domainStatus: async (options) => { domainOptions = options; return { status: 'ready', detail: 'domain ready' }; },
  });
  assert.equal(ready.ready, true);
  assert.equal(domainOptions.projectId, 'prj_fake');
  assert.equal(domainOptions.host, 'demo1.app.wassel.re');
  assert.equal(domainOptions.timeoutMs, 0);
  const building = await ownerHostingStatus(company, {
    request: async () => ({ id: 'prj_fake', latestDeployments: [{ id: 'dpl_fake', target: 'production', readyState: 'BUILDING' }] }),
    domainStatus: async () => { throw new Error('must not check domain before deployment is READY'); },
  });
  assert.equal(building.ready, false);
  assert.match(building.detail, /BUILDING/);
});

test('owner-link refuses unready hosting and --force deliberately bypasses only that gate', async () => {
  const company = { ref: 'fakecompanyref000001', origin: origins.origin };
  const owners = [{ id: 'owner-row', email: 'owner@example.com', name_en: 'Owner' }];
  await assert.rejects(sendOwnerLink({
    company, send: true,
    query: async () => owners,
    checkHosting: async () => ({ ready: false, detail: 'latest deployment is BUILDING' }),
    call: async () => { throw new Error('must refuse before Auth or keys'); },
  }), /production hosting is not ready.*--force/);
  const sent = await sendOwnerLink({
    company, send: true, force: true,
    query: async (ref, query) => query.startsWith('SELECT') ? owners : [],
    checkHosting: async () => { throw new Error('force must bypass the hosting check'); },
    call: async (path) => path.endsWith('/config/auth')
      ? { smtp_host: 'smtp.resend.com' }
      : [{ name: 'service_role', api_key: 'fake-service-key' }],
    fetchImpl: async (url) => response(url.includes('/admin/users')
      ? { users: [{ id: 'signed-in', email: 'owner@example.com', last_sign_in_at: '2026-11-01T00:00:00Z' }] }
      : {}),
  });
  assert.deepEqual(sent, { email: 'owner@example.com', sent: true, delivery: 'recovery' });
});

test('a missing AI-billing issuer is needs-attention with an owner action', async () => {
  const step = orderedSteps().find((entry) => entry.key === 'ai-billing');
  const queries = [];
  const result = await step.run({
    ...companyOptions, ref: 'fakecompanyref000001', issuer: null,
    runSql: async (ref, query) => { queries.push(query); return queries.length === 1 ? [{ present: true }] : []; },
  });
  assert.equal(result.status, 'needs-attention');
  assert.match(result.detail, /AI invoice prefix WD-DEMO1; issuer details not set/);
  assert.match(result.action, /wassel-issuer\.json/);
  assert.match(result.action, /--resume/);
});

test('steps place AI keys before deployment and owner invitation last', () => {
  assert.deepEqual(orderedSteps().map((step) => step.key), [
    'database', 'migrations', 'edition', 'geography', 'keys-and-sign-in', 'email', 'profile', 'capture',
    'ai-billing', 'subscription', 'edge-functions', 'hosting', 'ai-keys', 'deployment', 'registry', 'owner-invite',
  ]);
  const withExtra = orderedSteps([...EXTRA_STEPS, { key: 'later', label: 'Later', after: 'capture', run: async () => '' }]);
  assert.equal(withExtra[withExtra.findIndex((step) => step.key === 'capture') + 1].key, 'later');
  assert.deepEqual(FUNCTIONS, ['invite-user', 'delete-user', 'hatif-call', 'hatif-contact-sync', 'maqsam-auto-import']);
  assert.deepEqual(FUNCTIONS, ['invite-user', 'delete-user', ...EXTRA_FUNCTIONS]);
});

test('edition binds every query to the company ref and forwards the registry entry', async () => {
  const ref = 'fakecompanyref000001';
  const previous = { slug: 'demo1', ring: 'rest' };
  const expected = [
    "SELECT to_regclass('public.app_entitlements') IS NOT NULL AS present",
    COMPANY_EDITION_TABLE_SQL,
    COMPANY_EDITION_ROWS_SQL,
    'SELECT apply marketers edition',
  ];
  const replies = [[{ present: true }], [{ present: true }], [], []];
  let calls = 0;
  const runSql = async (receivedRef, sql) => {
    assert.equal(receivedRef, ref);
    assert.equal(sql, expected[calls]);
    return replies[calls++];
  };
  let received;
  const step = orderedSteps().find((entry) => entry.key === 'edition');
  const detail = await step.run({
    slug: 'demo1', ref, previous, edition: 'marketers', dryRun: false, runSql,
    importModule: async () => ({
      readCompanyEdition,
      applyEditionToNewCompany: async (options) => {
        received = options;
        await options.runSql(expected[3]);
        return 'edition, defaults and edition record applied';
      },
    }),
  });
  assert.equal(detail, 'edition, defaults and edition record applied');
  assert.equal(calls, expected.length);
  assert.deepEqual(Object.keys(received), ['runSql', 'edition', 'reason', 'dryRun', 'registryEntry']);
  assert.equal(received.registryEntry, previous);
  assert.notEqual(received.runSql, runSql);
});

test('an already recorded matching edition skips the new-company apply', async () => {
  let applied = false;
  let calls = 0;
  const step = orderedSteps().find((entry) => entry.key === 'edition');
  const result = await step.run({
    slug: 'demo1', ref: 'fakecompanyref000001', edition: 'marketers', dryRun: false,
    runSql: async (ref, sql) => {
      assert.equal(ref, 'fakecompanyref000001');
      calls += 1;
      if (calls === 1 || sql === COMPANY_EDITION_TABLE_SQL) return [{ present: true }];
      assert.equal(sql, COMPANY_EDITION_ROWS_SQL);
      return [{ edition: 'marketers' }];
    },
    importModule: async () => ({
      readCompanyEdition,
      applyEditionToNewCompany: async () => { applied = true; },
    }),
  });
  assert.deepEqual(result, { status: 'skipped', detail: 'edition already marketers' });
  assert.equal(applied, false);
});

test('an edition freshness refusal is needs-attention with an executable repair action', async () => {
  const reason = '--new-company requires zero people and zero client records (found 1 people and 0 client records).';
  const step = orderedSteps().find((entry) => entry.key === 'edition');
  const writes = [];
  const result = await runOnboarding({ ...companyOptions, resume: true }, {
    steps: [step],
    registry: { companies: {}, onboarding: { demo1: {
      context: { ref: 'fakecompanyref000001' }, steps: { edition: { status: 'failed' } },
    } } },
    runSql: async () => [{ present: true }],
    importModule: async () => ({
      applyEditionToNewCompany: async () => { throw new Error(reason); },
    }),
    sink: async (slug, value) => writes.push(value), log: () => {},
  });
  assert.equal(result.status, 'needs-attention');
  assert.equal(result.attention[0].detail, reason);
  assert.equal(result.attention[0].action, 'node scripts/fleet/entitlements.mjs apply-edition --slug demo1 --allow-company demo1 --edition developers --reason "onboarding repair" --replace-grandfathered; then node scripts/fleet/entitlements.mjs apply-defaults --slug demo1 --allow-company demo1 --edition developers');
  assert.equal(writes.at(-1).status, 'needs-attention');
  assert.equal(writes.at(-1).steps.edition.status, 'needs-attention');
  assert.equal(writes.at(-1).steps.edition.detail, reason);
});

test('an edition mismatch refusal names both explicit repair flags', async () => {
  const step = orderedSteps().find((entry) => entry.key === 'edition');
  const result = await step.run({
    slug: 'demo1', ref: 'fakecompanyref000001', edition: 'marketers', dryRun: false,
    previous: { slug: 'demo1', edition: 'developers' },
    runSql: async () => [{ present: true }],
    importModule: async () => ({
      readCompanyEdition: async () => ({ tablePresent: true, rowPresent: true, edition: 'developers' }),
      applyEditionToNewCompany: async () => { throw new Error('--new-company requires app_company_edition to have no row.'); },
    }),
  });
  assert.equal(result.status, 'needs-attention');
  assert.equal(result.action, 'node scripts/fleet/entitlements.mjs apply-edition --slug demo1 --allow-company demo1 --edition marketers --reason "onboarding repair" --replace-grandfathered --change-edition; then node scripts/fleet/entitlements.mjs apply-defaults --slug demo1 --allow-company demo1 --change-edition --edition marketers');
});

test('edition remains mandatory with entitlements and skips a chain without its table', async () => {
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
  let applied = false;
  const noTable = await step.run({
    dryRun: false,
    importModule: async () => ({ applyEditionToNewCompany: async () => { applied = true; } }),
    runSql: async () => [{ present: false }],
  });
  assert.equal(noTable.status, 'skipped');
  assert.equal(applied, false);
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

test('missing Edge Function directories are listed and all configured present functions deploy together', async () => {
  const spawns = [];
  const detail = await deployFunctions('fakecompanyref000001', origins.origin, {
    call: async () => ({}),
    functionExists: (name) => !name.startsWith('hatif-'),
    configText: '[functions.invite-user]\nverify_jwt = false\n[functions.delete-user]\nverify_jwt = false\n[functions.maqsam-auto-import]\nverify_jwt = false\n',
    spawn: (command, args) => { spawns.push({ command, args }); return { status: 0 }; },
  });
  assert.equal(spawns.length, 1);
  assert.deepEqual(spawns[0].args.slice(3, 6), ['invite-user', 'delete-user', 'maqsam-auto-import']);
  assert.equal(spawns[0].args.includes('--no-verify-jwt'), false);
  assert.match(detail, /hatif-call, hatif-contact-sync/);
});

test('only config-less maqsam-auto-import gets a separate no-verify-jwt deployment', async () => {
  const spawns = [];
  await deployFunctions('fakecompanyref000001', origins.origin, {
    call: async () => ({}), functionExists: () => true, configText: '[functions.invite-user]\nverify_jwt = false\n',
    spawn: (command, args) => { spawns.push(args); return { status: 0 }; },
  });
  assert.equal(spawns.length, 2);
  assert.equal(spawns[0].includes('--no-verify-jwt'), false);
  assert.equal(spawns[1].includes('--no-verify-jwt'), true);
  assert.deepEqual(spawns[1].slice(3, 4), ['maqsam-auto-import']);
});

test('AI key details use every string/key/name shape, and skipped or dry-run plans have a redeploy action', async () => {
  const step = orderedSteps().find((entry) => entry.key === 'ai-keys');
  const result = await step.run({
    slug: 'demo1', dryRun: false, hosting: { projectId: 'prj_fake' },
    importModule: async () => ({
      applyProviderKeys: async () => ({
        applied: ['PLAIN_KEY', { key: 'OBJECT_KEY' }, { name: 'NAMED_KEY' }, '', { name: '  ' }],
        skipped: ['PLAIN_SKIP', { key: 'OBJECT_SKIP' }, { name: 'NAMED_SKIP', reason: 'not created yet' }],
      }),
    }),
  });
  assert.equal(result.status, 'needs-attention');
  assert.equal(result.detail, 'applied: PLAIN_KEY, OBJECT_KEY, NAMED_KEY; skipped: PLAIN_SKIP, OBJECT_SKIP, NAMED_SKIP');
  assert.equal(result.action, 'node scripts/fleet/provider-keys.mjs --apply --slug demo1 --yes; then redeploy (variables take effect on the next deployment)');
  const dry = await step.run({
    slug: 'demo1', dryRun: true, hosting: { projectId: 'prj_fake' },
    importModule: async () => ({ applyProviderKeys: async () => ({ dryRun: true, plan: { applied: [{ key: 'PLANNED_KEY' }], skipped: [] } }) }),
  });
  assert.equal(dry.status, 'needs-attention');
  assert.equal(dry.detail, 'applied: PLANNED_KEY; skipped: none');

  let received;
  await step.run({
    slug: 'demo1', dryRun: false, hosting: { projectId: 'prj_fake' },
    importModule: async () => ({ linkSharedVariables: async (options) => { received = options; return { applied: [], skipped: [] }; } }),
  });
  assert.equal(received.projectId, 'prj_fake');
});

test('the real provider-key module lists dry-run names without fetch, undefined or blanks', async (t) => {
  const previousFetch = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = async () => { fetches += 1; throw new Error('provider fetch in dry-run'); };
  t.after(() => { globalThis.fetch = previousFetch; });
  const step = orderedSteps().find((entry) => entry.key === 'ai-keys');
  const result = await step.run({
    slug: 'demo1', ref: 'fakecompanyref000001', dryRun: true,
    hosting: { projectId: 'prj_fake', projectName: 'wd-demo1' },
    importModule: (path) => import(path),
  });
  assert.equal(result, 'applied: APP_ANTHROPIC_API_KEY, APP_WHATSAPP_ANTHROPIC_KEY, FAL_KEY, KIMI_API_KEY; skipped: none');
  assert.equal(result.includes('undefined'), false);
  assert.equal(fetches, 0);
});

test('resume skips every done step and GitHub gets one warning per Still-to-do item', async (t) => {
  const directory = temporaryDirectory(t);
  const summaryPath = join(directory, 'summary.md');
  writeFileSync(summaryPath, '');
  const ran = [];
  const steps = ['database', 'migrations', 'profile', 'capture'].map((key) => ({ key, label: key, run: async () => {
    ran.push(key);
    if (key === 'migrations') return { status: 'needs-attention', detail: 'waiting', action: 'node exact-command --yes' };
    if (key === 'capture') return { status: 'needs-attention', detail: 'also waiting', action: 'node second-command --yes' };
    return key;
  } }));
  const registry = { companies: {}, onboarding: { demo1: {
    context: { ref: 'fakecompanyref000001' },
    steps: { database: { status: 'done' }, migrations: { status: 'needs-attention' }, profile: { status: 'done' } },
  } } };
  const writes = [];
  const logs = [];
  const result = await runOnboarding({ ...companyOptions, resume: true }, {
    steps, registry, sink: async (slug, value) => writes.push(value), summaryPath,
    githubActions: true, log: (line) => logs.push(line),
  });
  assert.deepEqual(ran, ['migrations', 'capture'], 'done profile after an unfinished step must not rerun');
  assert.equal(result.status, 'needs-attention');
  assert.equal(writes.at(-1).status, 'needs-attention');
  assert.match(logs.join('\n'), /Still to do[\s\S]*node exact-command --yes/);
  const warnings = logs.filter((line) => line.startsWith('::warning ::'));
  assert.deepEqual(warnings, [
    '::warning ::migrations: node exact-command --yes',
    '::warning ::capture: node second-command --yes',
  ]);
  assert.match(readFileSync(summaryPath, 'utf8'), /## Still to do\n- `migrations`: node exact-command --yes/);
  const recorder = createStepRecorder({ slug: 'demo1', sink: async () => {}, initial: writes.at(-1) });
  assert.equal(recorder.firstUnfinished(['database', 'migrations', 'profile', 'capture']), 'migrations');
});

test('failed runs keep partial state outside companies and redact SQL/vault errors completely', async () => {
  const writes = [];
  await assert.rejects(runOnboarding(companyOptions, {
    steps: [{ key: 'keys-and-sign-in', label: 'Keys', run: async () => {
      throw new Error("vault.create_secret('live-secret-value') failed token=re_secret");
    } }],
    registry: { companies: {} }, sink: async (slug, value) => writes.push(value), log: () => {},
  }), /live-secret-value/);
  assert.equal(writes.at(-1).status, 'failed');
  assert.equal(writes.at(-1).steps['keys-and-sign-in'].detail, 'SQL failed in keys-and-sign-in');
  assert.equal(JSON.stringify(writes).includes('live-secret-value'), false);
});

test('failed-run registry shape is ignored by companiesFrom and rollout ordering', async (t) => {
  const directory = temporaryDirectory(t);
  const registryPath = join(directory, 'companies.json');
  const writes = [];
  await assert.rejects(runOnboarding(companyOptions, {
    steps: [{ key: 'database', label: 'Database', run: async () => { throw new Error('stop before registry'); } }],
    registry: { companies: {} }, sink: async (slug, value) => writes.push(value), log: () => {},
  }), /stop before registry/);
  const registry = {
    companies: { test: { slug: 'test', ref: 'faketest00000000000a', status: 'active' } },
    onboarding: { demo1: writes.at(-1) },
  };
  assert.equal(registry.companies.demo1, undefined);
  assert.equal(registry.onboarding.demo1.status, 'failed');
  writeFileSync(registryPath, JSON.stringify(registry));
  assert.deepEqual(companiesFrom([], registryPath).map((company) => company.slug), ['test']);
  const visited = [];
  const release = await startRelease({
    registry, testSlug: 'test', chain: [], accepted: [], codeSwitches: {}, sha: 'a'.repeat(40),
    records: { latest: () => null, save: () => {} },
    runFor: (company) => { visited.push(company.slug); return async () => [{ ledger: false, tables: 0 }]; },
    served: async () => ({ sha: 'a'.repeat(40) }), log: () => {}, now: () => new Date('2026-11-11T00:00:00Z'),
  }, { dryRun: true });
  assert.deepEqual(visited, ['test']);
  assert.deepEqual(Object.keys(release.companies), ['test']);
});

test('file registry mode preserves our onboarding records across company upserts', async (t) => {
  const directory = temporaryDirectory(t);
  const file = join(directory, 'companies.json');
  writeFileSync(file, JSON.stringify({
    companies: { demo1: { ref: 'fakecompanyref000001', status: 'onboarding', createdAt: 'original-date' } },
    onboarding: { earlier: { status: 'done' } },
  }));
  assert.equal(registrySource({ FLEET_CONTROL_REF: 'fakecontrolref000001' }), 'file');
  const registry = await readFleetRegistry({ source: 'file', file });
  assert.equal(registry.companies.demo1.slug, 'demo1');
  assert.equal(registry.onboarding.earlier.status, 'done');

  await upsertFleetOnboarding('demo1', { status: 'failed', steps: {} }, { source: 'file', file });
  await upsertFleetCompany({
    slug: 'demo1', ref: 'fakecompanyref000001', status: 'active', createdAt: 'replacement-date',
  }, { source: 'file', file });
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(saved.companies.demo1.createdAt, 'original-date');
  assert.equal(saved.companies.demo1.edition, 'developers');
  assert.deepEqual(saved.onboarding, {
    earlier: { status: 'done' },
    demo1: { status: 'failed', steps: {} },
  });
});

test('step details redact every supported credential shape and stay within 500 characters', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJVadQssw5c';
  const cases = [
    ['postgres URL', 'postgresql://fleet:fake-pg-secret@db.example.test/wassel', 'postgresql://[redacted]@db.example.test/wassel'],
    ['postgres short scheme', 'postgres://fleet:fake-pg-secret@db.example.test/wassel?sslmode=require', 'postgresql://[redacted]@db.example.test/wassel?sslmode=require'],
    ['Bearer', 'Authorization: Bearer fake-bearer-secret', 'Authorization: Bearer [redacted]'],
    ['Basic', 'Authorization: Basic ZmFrZS11c2VyOmZha2UtcGFzc3dvcmQ=', 'Authorization: Basic [redacted]'],
    ['Supabase secret', 'sb_secret_fake-supabase-secret', '[redacted]'],
    ['Supabase publishable', 'sb_publishable_fake-supabase-key', '[redacted]'],
    ['Supabase personal token', 'sbp_fakePersonalToken123', '[redacted]'],
    ['OpenAI-style key', 'sk-fakeProviderSecret123', '[redacted]'],
    ['Resend key', 're_fakeResendSecret123', '[redacted]'],
    ['JWT', jwt, '[redacted]'],
    ['JSON password', '{"password":"fake-json-secret", "ok":true}', '{"password":"[redacted]", "ok":true}'],
    ['JSON token', '{"token" : "fake-json-token"}', '{"token" : "[redacted]"}'],
    ['JSON secret', '{"secret":"fake-json-secret"}', '{"secret":"[redacted]"}'],
    ['JSON api key', '{"api_key":"fake-json-api-key"}', '{"api_key":"[redacted]"}'],
    ['JSON hyphenated api key', '{"api-key":"fake-json-api-key"}', '{"api-key":"[redacted]"}'],
    ['JSON escaped value', '{"password":"fake\\"json-secret"}', '{"password":"[redacted]"}'],
    ['generic token', 'token=fake-token-secret', 'token=[redacted]'],
    ['generic password', 'password: fake-password-secret', 'password: [redacted]'],
    ['generic secret', 'secret = fake-secret-value', 'secret = [redacted]'],
    ['generic API key', 'api_key=fake-api-key-secret', 'api_key=[redacted]'],
  ];
  for (const [name, input, expected] of cases) assert.equal(safeStepDetail(input), expected, name);
  assert.equal(safeStepDetail(null), '');
  assert.equal(safeStepDetail('ordinary detail'), 'ordinary detail');
  assert.equal(safeStepDetail('x'.repeat(600)).length, 500);
});

test('control registry runs reads honor file fallback and redact its warning', async (t) => {
  const directory = temporaryDirectory(t);
  const file = join(directory, 'companies.json');
  const fileOnboarding = { demo1: { status: 'needs-attention', steps: { database: { status: 'done' } } } };
  writeFileSync(file, JSON.stringify({ companies: {}, onboarding: fileOnboarding }));
  const run = async (sql) => {
    if (sql.includes('control_private.registry()')) return [{ registry: { companies: { control1: { ref: 'fakecontrolcompany001' } } } }];
    if (sql.includes('control_private.onboarding_runs(')) throw new Error('control read failed password=fake-control-read-secret');
    throw new Error(`Unexpected control SQL: ${sql}`);
  };
  const warnings = [];
  const registry = await readFleetRegistry({ source: 'control', file, run, log: (line) => warnings.push(line) });
  assert.equal(registry.companies.control1.slug, 'control1');
  assert.deepEqual(registry.onboarding, fileOnboarding);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /using .*companies\.json onboarding records/);
  assert.equal(warnings[0].includes('fake-control-read-secret'), false);
  assert.match(warnings[0], /password=\[redacted\]/);
  await assert.rejects(
    readFleetRegistry({ source: 'control', file, run, allowFileFallback: false, log: () => {} }),
    /control read failed/,
  );
});

test('control run start records GitHub, requesting and approving actors', async (t) => {
  const keys = ['GITHUB_RUN_ID', 'GITHUB_ACTOR', 'FLEET_ALLOWED_ACTOR'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  process.env.GITHUB_RUN_ID = '123456';
  process.env.GITHUB_ACTOR = 'octocat';
  process.env.FLEET_ALLOWED_ACTOR = 'release-manager';
  const queries = [];
  const runId = '00000000-0000-4000-8000-000000000504';
  const run = async (sql) => { queries.push(sql); return [{ id: runId }]; };
  assert.equal(await startFleetOnboarding({ slug: 'demo1', edition: 'developers' }, { source: 'control', run }), runId);
  assert.match(queries[0], /SELECT control_private\.onboarding_run_start\(/);
  const values = [...queries[0].matchAll(/\$fleet_[0-9a-f]+\$([\s\S]*?)\$fleet_[0-9a-f]+\$/g)].map((match) => match[1]);
  assert.deepEqual(values, ['demo1', 'developers', '123456', 'octocat', 'release-manager']);
});

test('control registry mode reads runs and records only changed steps', async () => {
  assert.equal(registrySource({ FLEET_REGISTRY: 'control' }), 'control');
  assert.equal(registrySource({ FLEET_REGISTRY: 'file', FLEET_CONTROL_REF: 'fakecontrolref000001' }), 'file');
  const runId = '00000000-0000-4000-8000-000000000501';
  const queries = [];
  const run = async (sql) => {
    queries.push(sql);
    if (sql.includes('control_private.registry()')) {
      return [{ registry: { companies: { demo1: { ref: 'fakecompanyref000001' } } } }];
    }
    if (sql.includes('control_private.onboarding_runs(')) return [{ runs: [] }];
    return [];
  };
  const registry = await readFleetRegistry({ source: 'control', run, allowFileFallback: false });
  assert.equal(registry.companies.demo1.slug, 'demo1');
  assert.deepEqual(registry.onboarding, {});
  const running = { runId, status: 'running', steps: { database: { status: 'running', detail: '' } } };
  await upsertFleetOnboarding('demo1', running, { source: 'control', run });
  assert.equal(queries.filter((sql) => sql.includes('control_private.onboarding_step_record(')).length, 1);
  assert.match(queries.at(-1), /started/);
  const count = queries.length;
  await upsertFleetOnboarding('demo1', running, { source: 'control', run });
  assert.equal(queries.length, count, 'an unchanged snapshot must not rewrite a step');
  await upsertFleetOnboarding('demo1', {
    runId, status: 'failed', steps: { database: { status: 'failed', detail: 'token=fake-onboarding-secret' } },
  }, { source: 'control', run });
  assert.equal(queries.filter((sql) => sql.includes('control_private.onboarding_run_finish(')).length, 1);
  assert.equal(JSON.stringify(queries).includes('fake-onboarding-secret'), false);
  await upsertFleetCompany({ slug: 'demo1', ref: 'fakecompanyref000001' }, { source: 'control', run });
  assert.match(queries.at(-1), /control_private\.company_upsert/);
});

test('a control-mode run starts a run, awaits async secrets and records its steps and finish', async () => {
  const ref = 'fakecompanyref000001';
  const runId = '00000000-0000-4000-8000-000000000502';
  const controlSql = [];
  const run = async (sql) => {
    controlSql.push(sql);
    if (sql.includes('control_private.registry()')) return [{ registry: { companies: {} } }];
    if (sql.includes('control_private.onboarding_runs(')) return [{ runs: [] }];
    if (sql.includes('control_private.onboarding_run_start(')) return [{ id: runId }];
    if (sql.includes('control_private.secret_get(')) return [{ value: '{}' }];
    if (sql.includes('control_private.secret_set(') || sql.includes('control_private.company_upsert(')
      || sql.includes('control_private.onboarding_step_record(') || sql.includes('control_private.onboarding_run_finish(')) return [];
    throw new Error(`Unexpected control SQL: ${sql}`);
  };
  const selected = ['database', 'keys-and-sign-in', 'registry']
    .map((key) => orderedSteps().find((step) => step.key === key));
  const result = await runOnboarding(companyOptions, {
    steps: selected,
    ensureProject: async () => ({ ref, region: 'ap-south-1' }),
    api: async (path) => path.includes('/api-keys?')
      ? [{ name: 'anon', api_key: 'fake-anon' }, { name: 'service_role', api_key: 'fake-service-role' }]
      : {},
    runSql: async () => [],
    registryOptions: { source: 'control', run, allowFileFallback: false },
    secretOptions: { source: 'control', run },
    summaryPath: '',
    now: () => '2026-11-11T00:00:00.000Z',
    log: () => {},
  });
  assert.equal(result.status, 'done');
  assert.equal(controlSql.filter((sql) => sql.includes('control_private.onboarding_run_start(')).length, 1);
  assert.equal(controlSql.filter((sql) => sql.includes('control_private.onboarding_step_record(')).length, 6, 'three steps each record started and done');
  assert.equal(controlSql.filter((sql) => sql.includes('control_private.onboarding_run_finish(')).length, 1);
  assert.equal(controlSql.filter((sql) => sql.includes('control_private.secret_set(')).length, 2);
  assert.equal(controlSql.filter((sql) => sql.includes('control_private.company_upsert(')).length, 1);
  assert.equal(controlSql.some((sql) => sql.includes('fake-anon') || sql.includes('fake-service-role')), false);
});

test('a control resume reuses its run and does not rewrite completed steps', async () => {
  const ref = 'fakecompanyref000001';
  const runId = '00000000-0000-4000-8000-000000000503';
  const controlSql = [];
  const run = async (sql) => {
    controlSql.push(sql);
    if (sql.includes('control_private.registry()')) return [{ registry: { companies: {} } }];
    if (sql.includes('control_private.onboarding_runs(')) return [{ runs: [{
      runId, slug: 'demo1', edition: 'developers', status: 'needs-attention',
      startedAt: '2026-11-11T00:00:00.000Z', finishedAt: '2026-11-11T00:01:00.000Z',
      steps: {
        database: { status: 'done', detail: 'existing project', at: '2026-11-11T00:00:00.000Z' },
        'keys-and-sign-in': { status: 'started', detail: '', at: '2026-11-11T00:01:00.000Z' },
      },
    }] }];
    if (sql.includes('control_private.secret_get(')) return [{ value: '{}' }];
    if (sql.includes('control_private.secret_set(') || sql.includes('control_private.onboarding_step_record(')
      || sql.includes('control_private.onboarding_run_finish(')) return [];
    throw new Error(`Unexpected control SQL: ${sql}`);
  };
  const selected = ['database', 'keys-and-sign-in']
    .map((key) => orderedSteps().find((step) => step.key === key));
  const result = await runOnboarding({ ...companyOptions, resume: true }, {
    steps: selected,
    ensureProject: async () => ({ ref, region: 'ap-south-1' }),
    api: async () => [{ name: 'anon', api_key: 'fake-anon' }, { name: 'service_role', api_key: 'fake-service-role' }],
    runSql: async () => [],
    registryOptions: { source: 'control', run, allowFileFallback: false },
    secretOptions: { source: 'control', run }, summaryPath: '', log: () => {},
  });
  assert.equal(result.status, 'done');
  assert.equal(controlSql.some((sql) => sql.includes('control_private.onboarding_run_start(')), false);
  const steps = controlSql.filter((sql) => sql.includes('control_private.onboarding_step_record('));
  assert.equal(steps.length, 1);
  assert.match(steps[0], /keys-and-sign-in/);
  assert.equal(controlSql.filter((sql) => sql.includes('control_private.onboarding_run_finish(')).length, 1);
});

test('dry-run prints concrete masked plans without provider calls or HTML', async (t) => {
  const old = Object.fromEntries(['SUPABASE_ACCESS_TOKEN', 'VERCEL_TOKEN', 'RESEND_API_KEY'].map((key) => [key, process.env[key]]));
  for (const key of Object.keys(old)) delete process.env[key];
  t.after(() => {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  let calls = 0;
  let registryReads = 0;
  const forbidden = async () => { calls += 1; throw new Error('provider call in dry-run'); };
  const dryRegistry = async () => {
    registryReads += 1;
    return { companies: { 'test-mkt': { slug: 'test-mkt', ring: 'test' } } };
  };
  const logs = [];
  const result = await runOnboarding({ ...companyOptions, dryRun: true }, {
    readRegistry: dryRegistry, ensureProject: forbidden, ensureKeys: forbidden, api: forbidden,
    runSql: forbidden, deployHosting: forbidden, importModule: forbidden,
    readSecrets: forbidden, writeSecrets: forbidden,
    spawn: () => { calls += 1; }, sink: forbidden, log: (line) => logs.push(line),
  });
  const output = logs.join('\n');
  assert.equal(calls, 0);
  assert.equal(result.status, 'dry-run');
  assert.deepEqual(result.steps, orderedSteps().map((step) => step.key));
  assert.match(output, /project wd-demo1 in ap-south-1/);
  assert.match(output, /demo1\.app\.wassel\.re/);
  assert.match(output, /a\*\*\*@example\.invalid/);
  assert.match(output, /invoice prefix WD-DEMO1/);
  assert.match(output, /invite template \d+ bytes/);
  assert.match(output, /RESEND_API_KEY is missing/);
  assert.equal(output.includes('<table'), false);
  assert.equal(output.includes('smtp_pass'), false);
  assert.equal(output.includes('{{company_name'), false);
  assert.match(output, /deploy release to production/);
  assert.match(output, /Edition: developers; ring: rest/);

  const ringLogs = [];
  await runOnboarding({ ...companyOptions, slug: 'test-mkt', edition: 'marketers', dryRun: true }, {
    readRegistry: dryRegistry, ensureProject: forbidden, ensureKeys: forbidden, api: forbidden,
    runSql: forbidden, deployHosting: forbidden, importModule: forbidden,
    readSecrets: forbidden, writeSecrets: forbidden,
    spawn: () => { calls += 1; }, sink: forbidden, log: (line) => ringLogs.push(line),
  });
  assert.match(ringLogs.join('\n'), /deploy main to production/);
  assert.match(ringLogs.join('\n'), /Edition: marketers; ring: test/);
  assert.equal(calls, 0);
  process.env.SUPABASE_ACCESS_TOKEN = 'fake-management-token';
  const presentLogs = [];
  await runOnboarding({ ...companyOptions, dryRun: true }, {
    readRegistry: dryRegistry, ensureProject: forbidden, ensureKeys: forbidden, api: forbidden,
    runSql: forbidden, deployHosting: forbidden, importModule: forbidden,
    readSecrets: forbidden, writeSecrets: forbidden,
    spawn: () => { calls += 1; }, sink: forbidden, log: (line) => presentLogs.push(line),
  });
  assert.match(presentLogs.join('\n'), /SUPABASE_ACCESS_TOKEN is present/);
  assert.equal(presentLogs.join('\n').includes('missing SUPABASE_ACCESS_TOKEN'), false);
  assert.equal(calls, 0);
  assert.equal(registryReads, 3);
});

test('Auth settings print only changed fields and require explicit redirects/templates', async () => {
  const calls = [];
  const logs = [];
  const registry = { companies: {
    demo1: { slug: 'demo1', ref: 'fakecompanyref000001', nameEn: 'Demo', nameAr: 'تجربة', status: 'active', ...origins },
    inactive: { ref: 'fakeinactive00000001', status: 'onboarding' },
    incomplete: {},
  } };
  const warnings = [];
  const current = { ...AUTH_SETTINGS.settings, disable_signup: false, site_url: 'https://keep.invalid', mailer_subjects_invite: 'Old subject' };
  await authSettingsMain(['--apply'], {
    readRegistry: async () => registry, warn: (line) => warnings.push(line), log: (line) => logs.push(line),
    call: async (path, options) => { calls.push({ path, options }); return current; },
  });
  const patch = calls.find((entry) => entry.options?.method === 'PATCH');
  assert.deepEqual(patch.options.body, { disable_signup: true });
  assert.equal('site_url' in patch.options.body, false);
  assert.equal('uri_allow_list' in patch.options.body, false);
  assert.match(logs.join('\n'), /"before": false/);
  assert.equal(logs.join('\n').includes('password_min_length'), false);
  assert.equal(warnings.length, 2);

  calls.length = 0;
  await authSettingsMain(['--apply', '--redirects'], {
    readRegistry: async () => registry, warn: () => {}, log: () => {},
    call: async (path, options) => { calls.push({ path, options }); return current; },
  });
  const redirected = calls.find((entry) => entry.options?.method === 'PATCH').options.body;
  assert.equal(redirected.site_url, origins.origin);
  assert.ok(redirected.uri_allow_list);

  calls.length = 0;
  current.disable_signup = true;
  await authSettingsMain(['--apply', '--templates'], {
    readRegistry: async () => registry, warn: () => {}, log: () => {},
    call: async (path, options) => { calls.push({ path, options }); return current; },
  });
  const templated = calls.find((entry) => entry.options?.method === 'PATCH').options.body;
  assert.ok(Object.keys(templated).every((key) => key.startsWith('mailer_')));
  assert.equal('smtp_pass' in templated, false);
  assert.match(templated.mailer_templates_invite_content, /Demo/);
});

test('registry filtering keeps legacy ref entries and warns without aborting', () => {
  const warnings = [];
  const selected = activeRegistryCompanies({
    active: { ref: 'active', status: 'active' }, legacy: { ref: 'legacy' },
    pending: { ref: 'pending', status: 'onboarding' }, incomplete: {},
  }, (line) => warnings.push(line));
  assert.deepEqual(selected.map(([slug]) => slug), ['active', 'legacy']);
  assert.equal(warnings.length, 2);
});

test('setup progress skips incomplete registries and flags required work open for three days', async () => {
  const calls = [];
  const warnings = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.startsWith('https://api.supabase.com/')) return response([{ name: 'service_role', api_key: 'fake-service-key' }]);
    if (url.includes('oldcompanyref000001')) return response([{ key: 'profile', state: 'open' }, { key: 'team', state: 'done' }]);
    return response({}, 404);
  };
  const result = await collectSetupProgress({
    companies: {
      old: { ref: 'oldcompanyref000001', createdAt: '2026-11-07T00:00:00.000Z' },
      fresh: { ref: 'freshcompanyref00001', createdAt: '2026-11-10T00:00:00.000Z', status: 'active' },
      pending: { ref: 'pendingcompanyref0001', status: 'onboarding' }, incomplete: {},
    },
    accessToken: 'fake-management-token', fetchImpl, now: () => '2026-11-11T00:00:00.000Z', warn: (line) => warnings.push(line),
  });
  assert.deepEqual(result.rows, [
    { slug: 'old', item_key: 'profile', state: 'open', at: '2026-11-11T00:00:00.000Z' },
    { slug: 'old', item_key: 'team', state: 'done', at: '2026-11-11T00:00:00.000Z' },
  ]);
  assert.deepEqual(result.clients, [
    { slug: 'old', status: 'stuck', stuck: true },
    { slug: 'fresh', status: 'not-deployed', stuck: false },
  ]);
  assert.equal(warnings.length, 2);
  assert.equal(calls.length, 4);
  assert.equal(JSON.stringify(result).includes('fake-service-key'), false);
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

test('control setup progress writes replace each company through the RPC', async () => {
  const rows = companyProgress(
    { slug: 'demo1', createdAt: '2026-11-01T00:00:00.000Z' },
    [{ key: 'optional', state: 'open', required: false }],
    '2026-11-11T00:00:00.000Z',
  ).rows;
  rows.push({ slug: 'other', item_key: 'team', state: 'done', required: true, at: '2026-11-11T00:00:00.000Z' });
  const queries = [];
  const run = async (sql) => { queries.push(sql); return []; };
  const written = await writeSetupProgress(rows, {
    source: 'control', run, fetchImpl: async () => { throw new Error('legacy HTTP write in control mode'); },
  });
  assert.deepEqual(written, { written: 2, skipped: false });
  assert.equal(queries.length, 2);
  assert.match(queries[0], /control_private.setup_progress_write/);
  assert.match(queries[0], /"required":false/);
  assert.match(queries[1], /control_private.setup_progress_write/);
  await writeSetupProgress([], { source: 'control', slugs: ['demo1'], run });
  assert.equal(queries.length, 3);
  assert.match(queries[2], /\[\]\$fleet_[0-9a-f]+\$::jsonb/);
  await writeSetupProgress([], { source: 'control', run });
  assert.equal(queries.length, 3);
});

test('workflows require both actors, resume support and an explicit setup-progress write', () => {
  const onboarding = readFileSync(new URL('../../.github/workflows/onboard-company.yml', import.meta.url), 'utf8');
  const progress = readFileSync(new URL('../../.github/workflows/setup-progress.yml', import.meta.url), 'utf8');
  for (const workflow of [onboarding, progress]) {
    assert.match(workflow, /TRIGGERING: \$\{\{ github\.triggering_actor \}\}/);
    assert.match(workflow, /\$GITHUB_ACTOR" != "\$ALLOWED/);
    assert.match(workflow, /\$TRIGGERING" != "\$ALLOWED/);
  }
  assert.match(onboarding, /resume:\n[\s\S]*?type: boolean/);
  const ringInput = onboarding.split('      ring:\n')[1].split('      dry_run:')[0];
  // GitHub preselects the first choice, so the safe "keep" must be first and the default (BW-H-7).
  assert.match(ringInput, /default: keep/);
  assert.match(ringInput, /options:\n\s+- keep\n/);
  assert.match(onboarding, /RING: \$\{\{ inputs\.ring \}\}/);
  assert.match(onboarding, /if \[ -n "\$RING" \] && \[ "\$RING" != "keep" \]; then args\+=\(--ring "\$RING"\); fi/);
  assert.match(onboarding, /args\+=\(--resume\)/);
  assert.match(onboarding, /args\+=\(--skip-hosting\)/);
  assert.match(onboarding, /timeout-minutes: 60/);
  assert.match(onboarding, /FLEET_ALLOWED_ACTOR: \$\{\{ vars\.FLEET_ALLOWED_ACTOR \}\}/);
  assert.match(progress, /setup-progress\.mjs --write/);
  const runbook = readFileSync(new URL('../../docs/onboarding.md', import.meta.url), 'utf8');
  assert.match(runbook, /FLEET_CONTROL_REF` alone does not select either control store/);
  assert.match(runbook, /control_private.onboarding_step_record/);
  assert.match(runbook, /T3\.1 \(Console\).*fleet\.owner_link\.send.*fleet\.secrets\.rotate.*until then those keys gate nothing/);
  assert.match(runbook, /Download `fleet\/companies\.json`/);
  assert.equal(runbook.includes('ai-' + 'keys.mjs'), false);
});

test('owner onboarding never generates or persists a sign-in link', () => {
  const forbidden = ['action' + '_link', 'ownerPassword' + 'Link', 'generate' + '_link'];
  for (const file of ['new-company.mjs', 'owner-link.mjs', 'lib/onboardingSteps.mjs']) {
    const source = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
    for (const term of forbidden) assert.equal(source.includes(term), false, `${file} contains ${term}`);
  }
});

test('the official lines\' timer secret: the vault keeps its own, a company without one gets one, and the deployment the same', async () => {
  const { ensureCloudTick, vaultCloudTickSecret } = await import('./lib/cloudTick.mjs');
  const sql = [];
  let held = [{ value: 'k'.repeat(43) }];
  const run = async (ref, query) => { sql.push([ref, query]); return query.startsWith('SELECT') ? held : []; };
  assert.deepEqual(await vaultCloudTickSecret('fakecompanyref000001', run), { value: 'k'.repeat(43), created: false });
  assert.equal(sql.length, 1, 'a held secret is never rewritten');
  held = [];
  const made = await vaultCloudTickSecret('fakecompanyref000001', run, () => 'n'.repeat(43));
  assert.deepEqual(made, { value: 'n'.repeat(43), created: true });
  assert.match(sql[2][1], /vault\.create_secret/);
  assert.match(sql[2][1], /whatsapp_cloud_tick_secret/);
  const calls = [];
  const request = async (path, options) => { calls.push({ path, options }); return path.startsWith('/v9/') ? { id: 'prj_1' } : { failed: [] }; };
  held = [{ value: 'k'.repeat(43) }];
  const result = await ensureCloudTick({ ref: 'fakecompanyref000001', projectName: 'wd-demo1', run, request });
  assert.deepEqual(result, { vault: 'kept', deployment: 'set' });
  assert.equal(JSON.stringify(result).includes('k'.repeat(43)), false, 'the value is never returned');
  assert.equal(calls[1].path, '/v10/projects/prj_1/env?upsert=true');
  assert.deepEqual(calls[1].options.body, [{ key: 'APP_WA_CLOUD_TICK_SECRET', value: 'k'.repeat(43), type: 'encrypted', target: ['production', 'preview'] }]);
  await assert.rejects(ensureCloudTick({ ref: 'fakecompanyref000001', projectName: 'wd-demo1', run,
    request: async (path) => (path.startsWith('/v9/') ? { id: 'prj_1' } : { failed: [{ error: { key: 'x' } }] }) }), /rejected APP_WA_CLOUD_TICK_SECRET/);
});

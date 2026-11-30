Object.assign(process.env, { APP_PROJECT_REF: 'faketestproject00000', APP_VERCEL_PROJECT_ID: 'prj_fake', APP_GCP_PROJECT_ID: 'app-fake-whatsapp' });
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGatewayPlan, validateDeploymentPlan } from './plan.mjs';
import { createTenantSecrets, gatewayHost, GATEWAY_BUNDLE_FILES, privateBundleDirectory } from './prepare.mjs';
import { assertDedicatedProject, buildCommands, createNativeExecFile, nativeCommand, releaseLockPath, runProvision } from './provision.mjs';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createUpgradeOperations, planUpgrade, runUpgrade, SESSION_LIST_SCRIPT } from './upgrade.mjs';
import { proxyWaha } from '../../infra/whatsapp/proxy.mjs';
import { registryRows, registrySql } from './register.mjs';
import { appVariables, applyVariables, describeVariables, readBundle } from './app-env.mjs';
import { whatsappTenantForSlug } from '../fleet/lib/whatsappOnboarding.mjs';

const checkout = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const bundleDir = resolve(checkout, '..', 'gateway-fixture-private');
const address = '203.0.113.12';
const secret = 'synthetic-fixture-only-'.repeat(3);
const digest = 'sha256:' + 'a'.repeat(64);
const config = { gatewayOrigin: 'http://gateway:3000', internalGateway: true, apiKey: secret, proxySecret: secret };

function approvedPlan(overrides = {}) {
  const plan = buildGatewayPlan('app-fake-whatsapp', {
    tenants: [{ tenant: 'alpha' }, { tenant: 'beta' }], ...overrides,
  });
  return {
    ...plan, approvedMonthlyUsd: 40, estimatedMonthlyUsd: 30,
    estimateVerifiedOn: new Date().toISOString(), billingAccount: 'ABCDEF-123456-ABCDEF',
    budgetNotificationChannels: ['projects/app-fake-whatsapp/notificationChannels/100'],
    organizationId: '123456789012',
  };
}

function bindingFor(plan) {
  return JSON.stringify({
    origin: `https://${gatewayHost(address)}`, tenants: plan.tenants,
    supabaseProjectRef: plan.supabaseProjectRef, vercelProjectId: plan.vercelProjectId,
  });
}

function fakeExecutor(responses) {
  const calls = [];
  let index = 0;
  const exec = (file, args, options, callback) => {
    calls.push({ file, args, options });
    const response = responses instanceof Function ? responses({ file, args }, index) : responses[index];
    index++;
    if (response?.error) callback(new Error('synthetic command failure'));
    else callback(null, typeof response === 'string' ? response : response?.stdout ?? '', '');
  };
  return { calls, exec };
}

function request(path, method = 'GET', body) {
  return new Request('https://app-fixture.invalid' + path, {
    method, headers: { 'x-app-proxy-secret': secret },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test('private bundle preparation cannot write secrets inside the checkout', () => {
  const root = resolve('fixture-checkout');
  assert.throws(() => privateBundleDirectory(root));
  assert.throws(() => privateBundleDirectory(root, 'relative'));
  assert.throws(() => privateBundleDirectory(root, root));
  assert.throws(() => privateBundleDirectory(root, resolve(root, 'secrets')));
  assert.equal(privateBundleDirectory(root, resolve('fixture-private')), resolve('fixture-private'));
});

test('plan defaults stay unprovisioned and validate dynamic regions, sizes and tenants', () => {
  const plan = buildGatewayPlan();
  assert.equal(plan.approvedMonthlyUsd, 0);
  assert.equal(plan.machineType, 'e2-medium');
  assert.equal(plan.bootDiskGb, 30);
  assert.deepEqual(plan.publicPorts, [80, 443]);
  assert.deepEqual(plan.tenants, []);
  assert.throws(() => validateDeploymentPlan(plan));
  assert.throws(() => buildGatewayPlan('instant-medium-503214-f9'));

  const small = approvedPlan({ region: 'me-central2', machineType: 'e2-small' });
  assert.equal(validateDeploymentPlan(small), small);
  assert.equal(small.zone, 'me-central2-a');
  assert.equal(small.snapshotStorageLocation, 'me-central2');
  const channel = 'projects/app-fake-whatsapp/notificationChannels/123';
  for (const invalid of [
    approvedPlan({ region: 'us-central1' }),
    approvedPlan({ region: 'me-central2', zone: 'me-central1-a' }),
    approvedPlan({ machineType: 'e2-standard-2' }),
    approvedPlan({ gatewayId: 'gateway-01' }),
    approvedPlan({ tenants: [{ tenant: 'alpha', legacy: true }, { tenant: 'beta' }] }),
    approvedPlan({ tenants: [{ tenant: 'Invalid' }] }),
    { ...approvedPlan(), snapshotStorageLocation: 'me-central2' },
    { ...approvedPlan(), budgetNotificationChannels: 'alerts@example.invalid' },
    { ...approvedPlan(), budgetNotificationChannels: ['alerts@example.invalid'] },
    { ...approvedPlan(), budgetNotificationChannels: Array(6).fill(channel) },
    { ...approvedPlan(), budgetNotificationChannels: [] },
    { ...approvedPlan(), organizationId: null },
    { ...approvedPlan(), organizationId: 123456789012 },
    { ...approvedPlan(), organizationId: 'wassel.re' },
    { ...approvedPlan(), organizationId: 'organizations/123456789012' },
  ]) assert.throws(() => validateDeploymentPlan(invalid));
});

test('provisioning rejects stale quotes, budget changes and mutable resource settings', () => {
  const plan = approvedPlan();
  assert.throws(() => validateDeploymentPlan({ ...plan, estimatedMonthlyUsd: 41 }));
  assert.throws(() => validateDeploymentPlan({ ...plan, estimateVerifiedOn: '2020-01-01' }));
  assert.throws(() => validateDeploymentPlan({ ...plan, projectId: 'instant-medium-503214-f9' }));
  assert.throws(() => validateDeploymentPlan({ ...plan, publicPorts: [3000] }));
  assert.throws(() => validateDeploymentPlan({ ...plan, images: { ...plan.images, waha: 'devlikeapro/waha:latest' } }));
});

test('dry-run prints exactly the gcloud argument lists and runs nothing', async () => {
  const plan = approvedPlan();
  const commands = buildCommands(plan, 'project');
  const output = [];
  const { calls, exec } = fakeExecutor([]);
  let lockChecks = 0;
  await runProvision(plan, 'project', {
    execFileImpl: exec, lockChecker: () => { lockChecks++; }, output: line => output.push(line),
  });
  assert.deepEqual(output, commands.map(command => JSON.stringify(command)));
  assert.equal(calls.length, 0);
  assert.equal(lockChecks, 0);
  assert.equal(commands.length, 13);
  assert.deepEqual(commands[0], [
    'projects', 'create', 'app-fake-whatsapp', '--name=App WhatsApp', '--organization=123456789012',
    '--labels=application=wassel-developers,dedicated=whatsapp',
    '--project=app-fake-whatsapp', '--quiet',
  ]);
  for (const command of commands) assert.deepEqual(command.slice(-2), ['--project=app-fake-whatsapp', '--quiet']);
});

test('every gateway gets its budget alert, with the exact GA budget flags', () => {
  assert.throws(() => validateDeploymentPlan({ ...approvedPlan(), budgetNotificationChannels: [] }), /1 to 5/);
  const first = 'projects/app-fake-whatsapp/notificationChannels/123';
  const second = 'projects/app-fake-whatsapp/notificationChannels/456';
  const plan = { ...approvedPlan(), budgetNotificationChannels: [first, second] };
  assert.equal(validateDeploymentPlan(plan), plan);
  const commands = buildCommands(plan, 'project');
  // The Budget API is enabled on the new project before the budget call that is charged to it.
  assert.deepEqual(commands[2].slice(0, 3), ['services', 'enable', 'billingbudgets.googleapis.com']);
  assert.deepEqual(commands[1].slice(0, 3), ['billing', 'projects', 'link']);
  assert.deepEqual(commands[3], [
    'billing', 'budgets', 'create', '--billing-account=ABCDEF-123456-ABCDEF',
    '--display-name=gw-01 monthly gateway budget', '--budget-amount=40',
    '--filter-projects=projects/app-fake-whatsapp', '--calendar-period=month',
    '--threshold-rule=percent=0.5,basis=current-spend',
    '--threshold-rule=percent=0.9,basis=current-spend',
    '--threshold-rule=percent=1.0,basis=current-spend',
    '--threshold-rule=percent=1.0,basis=forecasted-spend',
    `--notifications-rule-monitoring-notification-channels=${first},${second}`,
    '--project=app-fake-whatsapp', '--quiet',
  ]);
});

test('host commands check labels and host reuse, follow snapshot region and reject checkout bundles', () => {
  const plan = approvedPlan({ region: 'me-central2', machineType: 'e2-small' });
  const commands = buildCommands(plan, 'host', { address, bundleDir });
  assert.deepEqual(commands[0].slice(0, 3), ['projects', 'describe', plan.projectId]);
  assert.deepEqual(commands[1].slice(0, 4), ['compute', 'instances', 'describe', plan.gatewayId]);
  assert.ok(commands[4].includes('--storage-location=me-central2'));
  assert.ok(commands[5].includes('--machine-type=e2-small'));
  assert.throws(() => buildCommands(plan, 'host', { address, bundleDir: checkout }));
  assert.throws(() => buildCommands(plan, 'host', { address, bundleDir: resolve(checkout, 'private') }));
  assert.throws(() => buildCommands(plan, 'host', { address, bundleDir: 'relative' }));
});

test('apply rejects a project without both dedicated labels before host changes', async () => {
  const plan = approvedPlan();
  const { calls, exec } = fakeExecutor([{ stdout: JSON.stringify({ labels: { application: 'wassel-developers' } }) }]);
  await assert.rejects(runProvision(plan, 'host', {
    apply: true, address, bundleDir, execFileImpl: exec, lockChecker: () => {}, readFileImpl: () => bindingFor(plan),
  }), /labels mismatch/);
  assert.equal(calls.length, 1);
  assert.throws(() => assertDedicatedProject({ labels: { application: 'wassel-developers', dedicated: 'other' } }), /labels mismatch/);
});

test('apply aborts when the gateway host already exists and never creates an archive', async () => {
  const plan = approvedPlan();
  const { calls, exec } = fakeExecutor([
    { stdout: JSON.stringify({ labels: { application: 'wassel-developers', dedicated: 'whatsapp' } }) },
    { stdout: '{}' },
  ]);
  await assert.rejects(runProvision(plan, 'host', {
    apply: true, address, bundleDir, execFileImpl: exec, lockChecker: () => {}, readFileImpl: () => bindingFor(plan),
  }), /already exists/);
  assert.equal(calls.length, 2);
  assert.equal(calls.some(call => call.file === 'tar'), false);
});

test('host apply uses shell-free tar and excludes plain tenant keys from the VM bundle', async () => {
  const plan = approvedPlan();
  const { calls, exec } = fakeExecutor(({ file, args }) => {
    if (file === 'gcloud' && args[0] === 'projects') return { stdout: JSON.stringify({ labels: { application: 'wassel-developers', dedicated: 'whatsapp' } }) };
    if (file === 'gcloud' && args[0] === 'compute' && args[1] === 'instances' && args[2] === 'describe') return { error: true };
    if (file === 'gcloud' && args[0] === 'compute' && args[1] === 'addresses') return { stdout: address + '\n' };
    return { stdout: '' };
  });
  await runProvision(plan, 'host', {
    apply: true, address, bundleDir, execFileImpl: exec, lockChecker: () => {}, readFileImpl: () => bindingFor(plan),
  });
  const tar = calls.find(call => call.file === 'tar');
  assert.ok(tar);
  assert.equal(tar.options.shell, false);
  assert.deepEqual(tar.args.slice(0, 5), ['-czf', join(bundleDir, 'bundle.tar.gz'), '-C', bundleDir, GATEWAY_BUNDLE_FILES[0]]);
  assert.deepEqual(tar.args.slice(4), GATEWAY_BUNDLE_FILES);
  assert.equal(tar.args.includes('tenant-keys.json'), false);
  assert.equal(tar.args.includes('.env.vercel'), false);
});

// A folder holding an empty gcloud.cmd, so the launcher can resolve its full path in these tests.
const fakeGcloudDirectory = mkdtempSync(join(tmpdir(), 'gcloud-path-'));
writeFileSync(join(fakeGcloudDirectory, 'gcloud.cmd'), '');
const fakeGcloud = join(fakeGcloudDirectory, 'gcloud.cmd');
after(() => rmSync(fakeGcloudDirectory, { recursive: true, force: true }));

test('Windows runs gcloud.cmd by its full path through cmd.exe with every provisioning argument quoted, and System32 tar', () => {
  const env = { SystemRoot: 'C:\\Windows', ComSpec: 'C:\\Windows\\system32\\cmd.exe', Path: `C:\\nowhere;"${fakeGcloudDirectory}"` };
  const plan = approvedPlan();
  const windowsBundle = 'C:\\Users\\someone\\gateway private\\gw-01';
  const commands = [...buildCommands(plan, 'project'), ...buildCommands(plan, 'host', { address, bundleDir })];
  for (const command of commands) {
    const native = nativeCommand('gcloud', command, { platform: 'win32', env });
    assert.equal(native.file, env.ComSpec);
    assert.deepEqual(native.args.slice(0, 3), ['/d', '/s', '/c']);
    assert.equal(native.args[3], `""${fakeGcloud}" ${command.map(part => `"${part}"`).join(' ')}"`);
    assert.equal(native.options.windowsVerbatimArguments, true);
  }
  const spaced = ['compute', 'instances', 'create', 'gw-01', `--metadata-from-file=startup-script=${windowsBundle}\\bootstrap.sh`, '--name=App WhatsApp'];
  assert.match(nativeCommand('gcloud', spaced, { platform: 'win32', env }).args[3], /"--name=App WhatsApp"/);
  for (const unsafe of ['--display-name=a"b', '--x=%PATH%', '--x=!y!', '--x=a^b', 'C:\\dir\\', 'a\nb']) {
    assert.throws(() => nativeCommand('gcloud', ['projects', 'describe', unsafe], { platform: 'win32', env }), /cannot be passed safely/);
  }
  assert.throws(() => nativeCommand('gcloud', ['info'], { platform: 'win32', env: { Path: 'C:\\nowhere' } }), /not found on PATH/);
  assert.deepEqual(nativeCommand('tar', ['-czf', 'x'], { platform: 'win32', env }), { file: 'C:\\Windows\\System32\\tar.exe', args: ['-czf', 'x'], options: {} });
  assert.deepEqual(nativeCommand('gcloud', ['info'], { platform: 'linux', env }), { file: 'gcloud', args: ['info'], options: {} });
  assert.deepEqual(nativeCommand('tar', ['-czf', 'x'], { platform: 'darwin', env }), { file: 'tar', args: ['-czf', 'x'], options: {} });
});

test('the native launcher refuses an unsafe Windows argument without starting a process', () => {
  const calls = [];
  const run = createNativeExecFile({ platform: 'win32', env: { PATH: fakeGcloudDirectory }, execFileImpl: (...call) => calls.push(call) });
  let failure;
  run('gcloud', ['projects', 'describe', 'a"b'], { shell: false }, error => { failure = error; });
  assert.match(failure.message, /cannot be passed safely/);
  assert.equal(calls.length, 0);
  run('gcloud', ['info'], { shell: false, encoding: 'utf8' }, () => {});
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'C:\\Windows\\System32\\cmd.exe');
  assert.deepEqual(calls[0][2], { shell: false, encoding: 'utf8', windowsVerbatimArguments: true });
});

test('on Windows a gcloud.cmd receives each provisioning argument unchanged', { skip: process.platform !== 'win32' && 'needs cmd.exe' }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'gcloud-cmd-'));
  try {
    // A stand-in gcloud.cmd that forwards %* the way the real launcher does and prints what arrived,
    // plus its own folder (%~dp0), which the real one uses to find its bundled Python.
    writeFileSync(join(directory, 'gcloud.cmd'), '@echo off\r\nnode -e "process.stdout.write(JSON.stringify(process.argv.slice(1)))" -- "%~dp0." %*\r\n');
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^path$/i.test(name)));
    env.Path = `${directory};${process.env.PATH ?? process.env.Path ?? ''}`;
    // The same env decides which gcloud.cmd is found, so only the stand-in can ever run here.
    const run = createNativeExecFile({ env, execFileImpl: (file, args, options, callback) => execFile(file, args, { ...options, env }, callback) });
    const plan = approvedPlan();
    const commands = [...buildCommands(plan, 'project'), buildCommands(plan, 'host', { address, bundleDir })[5]];
    for (const command of commands) {
      const output = await new Promise((resolveRun, rejectRun) => run('gcloud', command, { encoding: 'utf8', shell: false }, (error, stdout) => (error ? rejectRun(error) : resolveRun(stdout))));
      const [folder, ...received] = JSON.parse(output);
      assert.equal(resolve(folder).toLowerCase(), resolve(directory).toLowerCase());
      assert.deepEqual(received, command);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('release lock path follows the common Git directory like session.mjs', () => {
  const common = join(resolve('fixture-main'), '.git');
  assert.equal(releaseLockPath(common), join(dirname(resolve('fixture-main')), 'app-sessions', '.release.lock', 'owner.json'));
});

test('tenant preparation creates one random key and one hash-only table entry per tenant', () => {
  let sequence = 0;
  const { tenantTable, keys } = createTenantSecrets([{ tenant: 'alpha' }, { tenant: 'beta' }], () => Buffer.alloc(32, ++sequence));
  assert.equal(keys.length, 2);
  assert.equal(tenantTable.length, 2);
  assert.equal(tenantTable[0].prefix, 'app_alpha_');
  assert.equal(tenantTable[1].prefix, 'app_beta_');
  assert.equal('key' in tenantTable[0], false);
  assert.match(tenantTable[0].keySha256, /^[0-9a-f]{64}$/);
  const legacy = createTenantSecrets([{ tenant: 'legacy', legacy: true }]);
  assert.equal(legacy.tenantTable[0].prefix, 'app_');
  assert.throws(() => createTenantSecrets([{ tenant: 'legacy', legacy: true }, { tenant: 'beta' }]));
});

test('TLS hostname follows the independently assigned external IP', () => {
  assert.equal(gatewayHost(address), 'app-203-0-113-12.sslip.io');
  for (const ip of ['127.0.0.1', '169.254.169.254', '192.168.0.1', '300.1.1.1', 'x;touch file']) assert.throws(() => gatewayHost(ip));
});

test('upgrade plan pins once and rolls each gateway only after prior sessions work', async () => {
  const gateways = [
    { gatewayId: 'gw-01', projectId: 'app-fake-whatsapp', zone: 'me-central1-a', sessions: ['app_alpha_one', 'app_alpha_two'] },
    { gatewayId: 'gw-02', projectId: 'app-fake-whatsapp', zone: 'me-central1-b', sessions: ['app_beta_one'] },
  ];
  const steps = planUpgrade(gateways, digest);
  assert.deepEqual(steps.map(step => step.type), ['snapshot', 'pin', 'restart', 'poll', 'poll', 'snapshot', 'restart', 'poll']);
  assert.equal(steps.filter(step => step.type === 'pin').length, 1);
  assert.throws(() => planUpgrade(gateways, 'sha256:short'));

  const output = [];
  await runUpgrade(gateways, digest, { output: line => output.push(line) });
  assert.deepEqual(output, steps.map(step => JSON.stringify(step)));

  const events = [];
  let firstPoll = true;
  const operations = {
    snapshot: async step => events.push(`snapshot:${step.gatewayId}`),
    pin: async () => events.push('pin'),
    restart: async step => events.push(`restart:${step.gatewayId}`),
    listSessions: async step => {
      events.push(`poll:${step.gatewayId}:${step.session}`);
      if (step.gatewayId === 'gw-01' && firstPoll) { firstPoll = false; return []; }
      return [{ name: step.session, status: 'WORKING' }];
    },
  };
  await runUpgrade(gateways, digest, { apply: true, operations, sleep: async () => {}, pollIntervalMs: 1 });
  assert.ok(events.indexOf('poll:gw-01:app_alpha_two') < events.indexOf('snapshot:gw-02'));
  assert.ok(events.indexOf('poll:gw-01:app_alpha_two') < events.indexOf('restart:gw-02'));
  assert.equal(events.filter(event => event === 'poll:gw-01:app_alpha_one').length, 2);
});

test('upgrade commands use only documented gcloud flags and reach the host through IAP', async () => {
  const calls = [];
  const execFileImpl = (file, args, _options, done) => { calls.push([file, ...args]); done(null, '[{"name":"app_alpha_one","status":"WORKING"}]\n'); };
  const ops = createUpgradeOperations({
    execFileImpl, clock: () => new Date('2026-11-12T05:00:00Z'),
    readFileImpl: () => JSON.stringify({ waha: 'devlikeapro/waha@sha256:old' }), writeFileImpl: () => {},
  });
  const gateway = { gatewayId: 'gw-01', projectId: 'app-fake-whatsapp', zone: 'me-central1-a', disk: 'gw-01-data', instance: 'gw-01' };
  await ops.snapshot(gateway);
  await ops.restart(gateway, digest);
  await ops.listSessions(gateway);
  assert.deepEqual(calls[0], ['gcloud', 'compute', 'disks', 'snapshot', 'gw-01-data', '--zone=me-central1-a', '--snapshot-names=gw-01-upgrade-20261112050000', '--project=app-fake-whatsapp', '--quiet']);
  for (const call of calls.slice(1)) {
    assert.deepEqual(call.slice(0, 6), ['gcloud', 'compute', 'ssh', 'gw-01', '--zone=me-central1-a', '--tunnel-through-iap']);
    assert.match(call[6], /^--command=/);
    assert.ok(!call.includes('--command'));
    // Only characters every hop passes untouched, and every argument survives the Windows launcher.
    assert.match(call[6], /^--command=[A-Za-z0-9 /.&|=+_-]+$/);
    assert.doesNotThrow(() => nativeCommand(call[0], call.slice(1), { platform: 'win32', env: { Path: fakeGcloudDirectory } }));
  }
  const decode = call => Buffer.from(/echo ([A-Za-z0-9+/=]+) \| base64 -d/.exec(call[6])[1], 'base64').toString('utf8');
  const restart = decode(calls[1]);
  assert.match(restart, /^set -eu\ncd \/opt\/app-whatsapp\n/);
  assert.ok(restart.includes(`APP_WAHA_IMAGE=devlikeapro/waha@${digest}|' .env.gateway`));
  assert.match(calls[1][6], /\| base64 -d \| bash$/);
  const listed = decode(calls[2]);
  assert.equal(listed, SESSION_LIST_SCRIPT);
  assert.match(calls[2][6], /\| base64 -d \| sudo docker compose --env-file \.env\.gateway exec -T relay node --input-type=module$/);
  // The session check is valid JavaScript once decoded (it used to lose its quotes in the VM's shell).
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  assert.doesNotThrow(() => new AsyncFunction(listed));
  assert.ok(listed.includes('fetch("http://gateway:3000/api/sessions"'));
});

test('legacy relay sends the gateway key only to the fixed private container', async () => {
  let observed;
  const response = await proxyWaha(request('/waha/api/app_sales/auth/request-code', 'POST', { phoneNumber: '966500000009' }), {
    ...config,
    fetchImpl: async (url, options) => { observed = { url, options }; return Response.json({ code: 'ABCD-EFGH' }); },
  });
  assert.equal(response.status, 200);
  assert.equal(observed.url, 'http://gateway:3000/api/app_sales/auth/request-code');
  assert.equal(observed.options.headers['X-Api-Key'], secret);
  assert.equal(observed.options.redirect, 'error');
  assert.equal(observed.options.headers['x-app-proxy-secret'], undefined);
});

test('legacy relay denies foreign routes, URL codes and unsafe upstream hosts before fetch', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return Response.json({}); };
  for (const path of ['/waha/api/sessions/sales', '/waha/api/server', '/waha/api/keys', '/waha/api/app_sales/auth/request-code?phoneNumber=966500000009']) {
    const result = await proxyWaha(request(path), { ...config, fetchImpl });
    assert.ok(result.status >= 400);
  }
  const arbitrary = await proxyWaha(request('/waha/api/sessions'), { ...config, gatewayOrigin: 'http://169.254.169.254', fetchImpl });
  assert.equal(arbitrary.status, 503);
  const unauthorized = await proxyWaha(new Request('https://fixture.invalid/waha/api/sessions'), { ...config, fetchImpl });
  assert.equal(unauthorized.status, 401);
  assert.equal(calls, 0);
});

const fixtureTenant = whatsappTenantForSlug('fixture');
const fixturePlan = () => buildGatewayPlan('app-fake-whatsapp', { tenants: [{ tenant: fixtureTenant }] });
const fixtureBinding = (plan, overrides = {}) => ({
  origin: `https://${gatewayHost(address)}`, tenants: plan.tenants,
  supabaseProjectRef: plan.supabaseProjectRef, vercelProjectId: plan.vercelProjectId, ...overrides,
});

test('registry rows come from the reviewed plan and binding, as reviewable SQL with no key', () => {
  const plan = fixturePlan();
  const rows = registryRows({ plan, binding: fixtureBinding(plan), company: 'fixture' });
  assert.deepEqual(rows.gateway, {
    id: 'gw-01', gcp_project: 'app-fake-whatsapp', region: 'me-central1', machine_type: 'e2-medium',
    origin: 'https://app-203-0-113-12.sslip.io', status: 'active', capacity: 1,
  });
  assert.equal(rows.tenant.key_secret_name, `vault://wd-control/whatsapp/tenants/${fixtureTenant}/relay-key`);
  assert.equal(rows.tenant.dedicated, true);
  const sql = registrySql(rows);
  assert.equal(sql.apply, [
    'BEGIN;',
    "INSERT INTO public.wa_gateways(id, gcp_project, region, machine_type, origin, status, capacity) VALUES ('gw-01', 'app-fake-whatsapp', 'me-central1', 'e2-medium', 'https://app-203-0-113-12.sslip.io', 'active', 1);",
    `INSERT INTO public.wa_gateway_tenants(gateway_id, company, tenant, key_secret_name, dedicated, legacy) VALUES ('gw-01', 'fixture', '${fixtureTenant}', 'vault://wd-control/whatsapp/tenants/${fixtureTenant}/relay-key', true, false);`,
    'COMMIT;',
  ].join('\n'));
  assert.equal(sql.vaultSecretName, rows.tenant.key_secret_name);
  assert.ok(sql.rollback.includes('SET removed_at = now()'));
  assert.match(sql.rollback, /SET status = 'retired'/);
  assert.doesNotMatch(sql.apply + sql.rollback, /DELETE/);
});

test('registry rows refuse another company, origin or plan', () => {
  const plan = fixturePlan();
  assert.throws(() => registryRows({ plan, binding: fixtureBinding(plan), company: 'other' }), /does not belong/);
  assert.throws(() => registryRows({ plan, binding: fixtureBinding(plan, { origin: 'https://gateway.example.com' }), company: 'fixture' }), /sslip/);
  assert.throws(() => registryRows({ plan, binding: fixtureBinding(plan, { origin: 'https://app-10-0-0-1.sslip.io' }), company: 'fixture' }));
  assert.throws(() => registryRows({ plan, binding: fixtureBinding(plan, { vercelProjectId: 'prj_other' }), company: 'fixture' }), /another plan/);
  assert.throws(() => registryRows({ plan: { ...plan, tenants: [{ tenant: fixtureTenant }, { tenant: 'beta' }] }, binding: fixtureBinding(plan), company: 'fixture' }));
});

function writeAppBundle(directory, { key = 'b'.repeat(64), webhook = 'c'.repeat(64), origin = `https://${gatewayHost(address)}` } = {}) {
  const plan = fixturePlan();
  writeFileSync(join(directory, 'binding.json'), JSON.stringify(fixtureBinding(plan, { origin })));
  writeFileSync(join(directory, '.env.vercel'), `WAHA_PROXY_URL=${origin}
WAHA_WEBHOOK_SECRET=${webhook}
`);
  writeFileSync(join(directory, 'tenant-keys.json'), JSON.stringify([{ tenant: fixtureTenant, key }]));
}

test('app variables come from the private bundle, and the dry run shows no secret', () => {
  const directory = mkdtempSync(join(tmpdir(), 'app-env-'));
  try {
    writeAppBundle(directory);
    const plan = appVariables(readBundle(directory), 'fixture');
    assert.equal(plan.projectId, 'prj_fake');
    assert.deepEqual(plan.variables.map(row => [row.key, row.type]), [
      ['APP_WHATSAPP_TENANT', 'plain'], ['WAHA_PROXY_URL', 'plain'],
      ['APP_WHATSAPP_PROXY_SECRET', 'encrypted'], ['WAHA_WEBHOOK_SECRET', 'encrypted'],
    ]);
    const shown = JSON.stringify(describeVariables(plan.variables));
    assert.doesNotMatch(shown, /b{64}|c{64}/);
    assert.match(shown, /sha256:[a-f0-9]{8}/);
    assert.throws(() => appVariables(readBundle(directory), 'other'), /does not belong/);
    writeAppBundle(directory, { key: 'short' });
    assert.throws(() => appVariables(readBundle(directory), 'fixture'), /tenant key/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('applying app variables adds only absent ones and never overwrites a gateway key', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'app-env-'));
  try {
    writeAppBundle(directory);
    const plan = appVariables(readBundle(directory), 'fixture');
    const calls = [];
    const request = existing => async (path, options) => {
      calls.push({ path, options });
      return options ? { created: options.body } : { envs: existing.map(key => ({ key })) };
    };
    const kept = await applyVariables(plan, request(['WAHA_WEBHOOK_SECRET', 'APP_ORIGIN']));
    assert.deepEqual(kept, { added: ['APP_WHATSAPP_TENANT', 'WAHA_PROXY_URL', 'APP_WHATSAPP_PROXY_SECRET'], kept: ['WAHA_WEBHOOK_SECRET'] });
    assert.equal(calls[1].path, '/v10/projects/prj_fake/env');
    assert.equal(calls[1].options.method, 'POST');
    calls.length = 0;
    await assert.rejects(applyVariables(plan, request(['APP_WHATSAPP_PROXY_SECRET'])), /nothing was changed: APP_WHATSAPP_PROXY_SECRET/);
    assert.equal(calls.length, 1);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the project phase waits out a just-enabled API and nothing else', async () => {
  const plan = approvedPlan();
  const commands = buildCommands(plan, 'project');
  let budgetTries = 0;
  const slept = [];
  const exec = (file, args, _options, done) => {
    if (args[0] === 'billing' && args[1] === 'budgets') {
      budgetTries++;
      if (budgetTries < 3) { done(new Error('exit 1'), '', 'ERROR: Cloud Billing Budget API has not been used in project app-fake-whatsapp before or it is disabled. SERVICE_DISABLED'); return; }
    }
    done(null, args.includes('addresses') && args.includes('describe') ? '203.0.113.12\n' : '', '');
  };
  await runProvision(plan, 'project', { apply: true, execFileImpl: exec, lockChecker: () => true, sleep: async ms => { slept.push(ms); } });
  assert.equal(budgetTries, 3);
  assert.deepEqual(slept, [15000, 15000]);

  let created = 0;
  const refused = (file, args, _options, done) => {
    if (args[0] === 'projects' && args[1] === 'create') created++;
    if (args[0] === 'compute' && args[1] === 'networks') { done(new Error('exit 1'), '', 'ERROR: quota exceeded'); return; }
    done(null, '', '');
  };
  const pauses = [];
  await assert.rejects(runProvision(plan, 'project', { apply: true, execFileImpl: refused, lockChecker: () => true, sleep: async ms => { pauses.push(ms); } }), /gcloud command failed/);
  assert.equal(created, 1);
  assert.deepEqual(pauses, []);
  assert.equal(commands[2][0], 'services');
});

import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateDeploymentPlan } from './plan.mjs';
import { GATEWAY_BUNDLE_FILES, gatewayHost, privateBundleDirectory } from './prepare.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const labels = 'application=wassel-developers,dedicated=whatsapp';
const budgetThresholds = [
  'percent=0.5,basis=current-spend',
  'percent=0.9,basis=current-spend',
  'percent=1.0,basis=current-spend',
  'percent=1.0,basis=forecasted-spend',
];

function cloud(plan, args) {
  return [...args, `--project=${plan.projectId}`, '--quiet'];
}

export function buildCommands(plan, phase, { address, bundleDir } = {}) {
  if (!['project', 'host'].includes(phase)) throw new Error('Phase must be project or host');
  const serviceAccount = `${plan.serviceAccount}@${plan.projectId}.iam.gserviceaccount.com`;
  if (phase === 'project') {
    const commands = [
      cloud(plan, ['projects', 'create', plan.projectId, '--name=App WhatsApp', `--organization=${plan.organizationId}`, `--labels=${labels}`]),
      cloud(plan, ['billing', 'projects', 'link', plan.projectId, `--billing-account=${plan.billingAccount}`]),
      // The budget call is charged to --project (gcloud's billing/quota_project defaults to CURRENT_PROJECT),
      // and Google requires the Budget API enabled "in the project you are using to call" it, so it is on first.
      cloud(plan, ['services', 'enable', 'billingbudgets.googleapis.com', 'compute.googleapis.com', 'secretmanager.googleapis.com', 'iam.googleapis.com', 'iap.googleapis.com']),
    ];
    // A gateway never exists without its spending alert (validateDeploymentPlan requires 1 to 5 channels).
    commands.push(cloud(plan, [
      'billing', 'budgets', 'create', `--billing-account=${plan.billingAccount}`,
      `--display-name=${plan.gatewayId} monthly gateway budget`, `--budget-amount=${plan.approvedMonthlyUsd}`,
      `--filter-projects=projects/${plan.projectId}`, '--calendar-period=month', ...budgetThresholds.map(rule => `--threshold-rule=${rule}`),
      `--notifications-rule-monitoring-notification-channels=${plan.budgetNotificationChannels.join(',')}`,
    ]));
    commands.push(
      cloud(plan, ['compute', 'networks', 'create', plan.network, '--subnet-mode=custom']),
      cloud(plan, ['compute', 'networks', 'subnets', 'create', plan.subnet, `--network=${plan.network}`, `--region=${plan.region}`, `--range=${plan.cidr}`]),
      cloud(plan, ['compute', 'firewall-rules', 'create', 'app-whatsapp-web', `--network=${plan.network}`, '--allow=tcp:80,tcp:443', '--source-ranges=0.0.0.0/0', '--target-tags=app-whatsapp']),
      cloud(plan, ['compute', 'firewall-rules', 'create', 'app-whatsapp-iap', `--network=${plan.network}`, '--allow=tcp:22', `--source-ranges=${plan.sshSources.join(',')}`, '--target-tags=app-whatsapp']),
      cloud(plan, ['compute', 'addresses', 'create', plan.address, `--region=${plan.region}`]),
      cloud(plan, ['iam', 'service-accounts', 'create', plan.serviceAccount, '--display-name=App WhatsApp host']),
      cloud(plan, ['secrets', 'create', plan.bundleSecret, '--replication-policy=user-managed', `--locations=${plan.region}`, '--labels=application=wassel-developers']),
      cloud(plan, ['secrets', 'add-iam-policy-binding', plan.bundleSecret, `--member=serviceAccount:${serviceAccount}`, '--role=roles/secretmanager.secretAccessor']),
      cloud(plan, ['compute', 'addresses', 'describe', plan.address, `--region=${plan.region}`, '--format=value(address)']),
    );
    return commands;
  }

  gatewayHost(address ?? '');
  const target = privateBundleDirectory(repoRoot, bundleDir);
  const archive = join(target, 'bundle.tar.gz');
  return [
    cloud(plan, ['projects', 'describe', plan.projectId, '--format=json']),
    cloud(plan, ['compute', 'instances', 'describe', plan.instance, `--zone=${plan.zone}`, '--format=json']),
    cloud(plan, ['compute', 'addresses', 'describe', plan.address, `--region=${plan.region}`, '--format=value(address)']),
    cloud(plan, ['secrets', 'versions', 'add', plan.bundleSecret, `--data-file=${archive}`]),
    cloud(plan, ['compute', 'resource-policies', 'create', 'snapshot-schedule', plan.snapshotPolicy, `--region=${plan.region}`, '--daily-schedule', '--start-time=00:00', `--max-retention-days=${plan.snapshotRetentionDays}`, '--on-source-disk-delete=apply-retention-policy', `--storage-location=${plan.region}`]),
    cloud(plan, ['compute', 'instances', 'create', plan.instance, `--zone=${plan.zone}`, `--machine-type=${plan.machineType}`, `--boot-disk-size=${plan.bootDiskGb}GB`, '--boot-disk-type=pd-standard', '--no-boot-disk-auto-delete', `--network=${plan.network}`, `--subnet=${plan.subnet}`, `--address=${address}`, '--tags=app-whatsapp', `--labels=${labels}`, '--image-family=ubuntu-2404-lts-amd64', '--image-project=ubuntu-os-cloud', `--service-account=${serviceAccount}`, '--scopes=cloud-platform', `--metadata-from-file=startup-script=${join(repoRoot, 'infra/whatsapp/bootstrap.sh')}`]),
    cloud(plan, ['compute', 'disks', 'add-resource-policies', plan.instance, `--zone=${plan.zone}`, `--resource-policies=${plan.snapshotPolicy}`]),
  ];
}

export function assertDedicatedProject(project) {
  if (project?.labels?.application !== 'wassel-developers' || project?.labels?.dedicated !== 'whatsapp') throw new Error('Project ownership labels mismatch');
  return project;
}

export function releaseLockPath(commonDirectory) {
  const mainCheckout = dirname(resolve(commonDirectory));
  return join(dirname(mainCheckout), 'app-sessions', '.release.lock', 'owner.json');
}

export function assertReleaseLock(root = repoRoot) {
  const canonicalRoot = realpathSync(root);
  const git = args => execFileSync('git', ['-C', canonicalRoot, ...args], { encoding: 'utf8', shell: false }).trim();
  const common = realpathSync(resolve(canonicalRoot, git(['rev-parse', '--git-common-dir'])));
  const owner = JSON.parse(readFileSync(releaseLockPath(common), 'utf8'));
  if (resolve(owner.worktree ?? '') !== canonicalRoot) throw new Error('Another session owns the release lock');
  if (owner.branch !== git(['branch', '--show-current'])) throw new Error('Release lock does not cover this feature branch');
  return true;
}

// On Windows gcloud is only gcloud.cmd, which execFile cannot start without a shell (ENOENT for
// "gcloud", EINVAL for "gcloud.cmd"). It runs through cmd.exe with every argument quoted; anything
// cmd.exe or a batch file could still reinterpret inside quotes is refused instead of escaped.
const WINDOWS_UNSAFE = /["%!^\r\n]/;

export function findGcloudCmd(env = process.env) {
  const key = Object.keys(env).find(name => /^path$/i.test(name));
  for (const entry of String(key ? env[key] : '').split(';')) {
    const directory = entry.trim().replace(/^"(.*)"$/, '$1');
    if (directory && existsSync(win32.join(directory, 'gcloud.cmd'))) return win32.join(directory, 'gcloud.cmd');
  }
  throw new Error('gcloud.cmd was not found on PATH');
}

export function nativeCommand(file, args, { platform = process.platform, env = process.env } = {}) {
  if (platform !== 'win32') return { file, args, options: {} };
  const systemRoot = env.SystemRoot ?? 'C:\\Windows';
  // Git for Windows puts GNU tar first on PATH, and it reads "C:\..." as a remote host.
  if (file === 'tar') return { file: win32.join(systemRoot, 'System32', 'tar.exe'), args, options: {} };
  if (file !== 'gcloud') return { file, args, options: {} };
  if (args.some(argument => typeof argument !== 'string' || WINDOWS_UNSAFE.test(argument) || argument.endsWith('\\'))) {
    throw new Error('A gcloud argument cannot be passed safely through gcloud.cmd');
  }
  // cmd.exe gives a batch file started by a quoted bare name the current directory as %~dp0, and
  // gcloud.cmd finds its bundled Python from %~dp0 ("Python was not found"), so it starts by full path.
  const gcloud = findGcloudCmd(env);
  if (WINDOWS_UNSAFE.test(gcloud)) throw new Error('The gcloud.cmd path cannot be passed safely through cmd.exe');
  const line = [gcloud, ...args].map(part => `"${part}"`).join(' ');
  return {
    file: env.ComSpec ?? win32.join(systemRoot, 'System32', 'cmd.exe'),
    args: ['/d', '/s', '/c', `"${line}"`],
    options: { windowsVerbatimArguments: true },
  };
}

export function createNativeExecFile({ platform = process.platform, env = process.env, execFileImpl = execFile } = {}) {
  return (file, args, options, callback) => {
    let command;
    try { command = nativeCommand(file, args, { platform, env }); } catch (error) { callback(error, '', ''); return undefined; }
    return execFileImpl(command.file, command.args, { ...options, ...command.options }, callback);
  };
}

function execute(execFileImpl, file, args) {
  return new Promise((resolveCommand, rejectCommand) => {
    execFileImpl(file, args, { encoding: 'utf8', shell: false }, (error, stdout, stderr) => {
      if (error) rejectCommand(Object.assign(new Error(`${file} command failed`, { cause: error }), { stderr: String(stderr ?? '') }));
      else resolveCommand(String(stdout ?? ''));
    });
  });
}

// Google warns that an API enabled moments ago can keep answering "has not been used in project ...
// or it is disabled" for a few minutes. Such a refusal created nothing, so only that answer is retried;
// any other failure stops the phase as before.
const NOT_YET_ENABLED = /SERVICE_DISABLED|has not been used in project|it is disabled/;
export async function executeAfterEnable(execFileImpl, file, args, { attempts = 8, delayMs = 15_000, sleep = milliseconds => new Promise(resolveSleep => setTimeout(resolveSleep, milliseconds)) } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await execute(execFileImpl, file, args);
    } catch (error) {
      if (attempt >= attempts || !NOT_YET_ENABLED.test(error.stderr ?? '')) throw error;
      await sleep(delayMs);
    }
  }
}

export async function runProvision(plan, phase, {
  apply = false, address, bundleDir, execFileImpl = createNativeExecFile(), lockChecker = assertReleaseLock,
  readFileImpl = readFileSync, output = line => console.log(line), sleep,
} = {}) {
  validateDeploymentPlan(plan);
  const commands = buildCommands(plan, phase, { address, bundleDir });
  if (!apply) {
    for (const command of commands) output(JSON.stringify(command));
    return commands;
  }
  lockChecker(repoRoot);
  if (phase === 'project') {
    let enabled = false;
    for (const command of commands) {
      if (enabled) await executeAfterEnable(execFileImpl, 'gcloud', command, sleep ? { sleep } : {});
      else await execute(execFileImpl, 'gcloud', command);
      if (command[0] === 'services' && command[1] === 'enable') enabled = true;
    }
    return commands;
  }

  const target = privateBundleDirectory(repoRoot, bundleDir);
  const binding = JSON.parse(readFileImpl(join(target, 'binding.json'), 'utf8'));
  const expectedOrigin = `https://${gatewayHost(address)}`;
  if (binding.origin !== expectedOrigin || binding.supabaseProjectRef !== plan.supabaseProjectRef || binding.vercelProjectId !== plan.vercelProjectId || JSON.stringify(binding.tenants) !== JSON.stringify(plan.tenants)) throw new Error('Bundle does not match this independent address, application and tenants');

  const project = JSON.parse(await execute(execFileImpl, 'gcloud', commands[0]));
  assertDedicatedProject(project);
  let hostExists = true;
  try { await execute(execFileImpl, 'gcloud', commands[1]); } catch { hostExists = false; }
  if (hostExists) throw new Error('Gateway host already exists; refusing to reuse it');
  const reservedAddress = (await execute(execFileImpl, 'gcloud', commands[2])).trim();
  if (reservedAddress !== address) throw new Error('Reserved address does not match the verified bundle address');
  await execute(execFileImpl, 'tar', ['-czf', join(target, 'bundle.tar.gz'), '-C', target, ...GATEWAY_BUNDLE_FILES]);
  for (const command of commands.slice(3)) await execute(execFileImpl, 'gcloud', command);
  return commands;
}

function argumentsFrom(argv) {
  const options = { phase: 'project', apply: false };
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (argument === '--apply') { options.apply = true; continue; }
    const match = argument.match(/^--(plan|phase|address|bundle-dir|bundle-directory)=(.*)$/);
    const name = match?.[1] ?? argument.match(/^--(plan|phase|address|bundle-dir|bundle-directory)$/)?.[1];
    if (!name) throw new Error(`Unknown argument: ${argument}`);
    const value = match ? match[2] : argv[++index];
    if (!value) throw new Error(`Missing value for --${name}`);
    options[name === 'bundle-directory' ? 'bundleDir' : name] = value;
  }
  if (!options.plan) throw new Error('Provide --plan <private-plan.json>');
  return options;
}

if (process.argv[1] && isAbsolute(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = argumentsFrom(process.argv.slice(2));
    const plan = validateDeploymentPlan(JSON.parse(readFileSync(options.plan, 'utf8')));
    await runProvision(plan, options.phase, options);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNativeExecFile } from './provision.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const defaultImagesFile = resolve(repoRoot, 'infra/whatsapp/images.json');
const digestPattern = /^sha256:[0-9a-f]{64}$/;
// Remote work travels base64-encoded, so no quote, pipe or caret has to survive cmd.exe, gcloud,
// ssh and the VM's shell on the way: the old inline JavaScript lost its own single quotes in the
// VM's shell, so the session check could never run.
const encoded = text => Buffer.from(text, 'utf8').toString('base64');
export const SESSION_LIST_SCRIPT = 'const r=await fetch("http://gateway:3000/api/sessions",{headers:{"X-Api-Key":process.env.APP_WAHA_API_KEY}});if(!r.ok)process.exit(1);const v=await r.json();if(!Array.isArray(v))process.exit(1);process.stdout.write(JSON.stringify(v.map(s=>({name:s.name,status:s.status}))));';

function gatewayPlan(gateway) {
  if (!gateway || typeof gateway !== 'object' || Array.isArray(gateway)) throw new Error('Invalid gateway upgrade entry');
  if (!/^gw-\d{2}$/.test(gateway.gatewayId ?? '')) throw new Error('Gateway ID must match gw-NN');
  if (!/^app-[a-z0-9-]{1,20}$/.test(gateway.projectId ?? '')) throw new Error('Invalid gateway project ID');
  if (!/^me-central[12]-[a-z]$/.test(gateway.zone ?? '')) throw new Error('Invalid gateway zone');
  const instance = gateway.instance ?? gateway.gatewayId;
  const disk = gateway.disk ?? instance;
  if (!/^[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(instance) || !/^[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(disk)) throw new Error('Invalid gateway instance or disk name');
  if (!Array.isArray(gateway.sessions)) throw new Error('Gateway sessions must be an array');
  const sessions = gateway.sessions.map(value => typeof value === 'string' ? value : value?.name);
  for (const session of sessions) if (!/^app_[a-z0-9_]{1,48}$/.test(session ?? '')) throw new Error('Invalid gateway session name');
  if (new Set(sessions).size !== sessions.length) throw new Error('Gateway session names must be unique');
  return { gatewayId: gateway.gatewayId, projectId: gateway.projectId, zone: gateway.zone, instance, disk, sessions };
}

export function planUpgrade(gateways, newDigest) {
  if (!digestPattern.test(newDigest ?? '')) throw new Error('A lowercase sha256 digest is required');
  if (!Array.isArray(gateways) || gateways.length === 0) throw new Error('At least one gateway is required');
  const plans = gateways.map(gatewayPlan);
  if (new Set(plans.map(gateway => gateway.gatewayId)).size !== plans.length) throw new Error('Gateway IDs must be unique');
  const steps = [];
  for (const [index, gateway] of plans.entries()) {
    const { sessions, ...target } = gateway;
    steps.push({ type: 'snapshot', ...target });
    if (index === 0) steps.push({ type: 'pin', digest: newDigest });
    steps.push({ type: 'restart', ...target, digest: newDigest });
    for (const session of sessions) steps.push({ type: 'poll', ...target, session });
  }
  return steps;
}

function execute(execFileImpl, file, args) {
  return new Promise((resolveCommand, rejectCommand) => {
    execFileImpl(file, args, { encoding: 'utf8', shell: false }, (error, stdout) => {
      if (error) rejectCommand(new Error(`${file} command failed`, { cause: error }));
      else resolveCommand(String(stdout ?? ''));
    });
  });
}

export function createUpgradeOperations({
  execFileImpl = createNativeExecFile(), imagesFile = defaultImagesFile,
  readFileImpl = readFileSync, writeFileImpl = writeFileSync, clock = () => new Date(),
} = {}) {
  const cloud = (projectId, args) => execute(execFileImpl, 'gcloud', [...args, `--project=${projectId}`, '--quiet']);
  const readImages = () => JSON.parse(readFileImpl(imagesFile, 'utf8'));
  return {
    async snapshot(gateway) {
      const stamp = clock().toISOString().replaceAll(/[^0-9]/g, '').slice(0, 14);
      await cloud(gateway.projectId, ['compute', 'disks', 'snapshot', gateway.disk, `--zone=${gateway.zone}`, `--snapshot-names=${gateway.gatewayId}-upgrade-${stamp}`]);
    },
    async pin(digest) {
      const images = readImages();
      const repository = images.waha?.split('@')[0];
      if (!/^[a-z0-9./-]+$/.test(repository ?? '')) throw new Error('Pinned WAHA repository is invalid');
      writeFileImpl(imagesFile, JSON.stringify({ ...images, verifiedOn: clock().toISOString().slice(0, 10), waha: `${repository}@${digest}` }, null, 2) + '\n');
    },
    async restart(gateway, digest) {
      const repository = readImages().waha?.split('@')[0];
      if (!/^[a-z0-9./-]+$/.test(repository ?? '')) throw new Error('Pinned WAHA repository is invalid');
      const image = `${repository}@${digest}`;
      const script = `set -eu\ncd /opt/app-whatsapp\nsudo sed -i 's|^APP_WAHA_IMAGE=.*|APP_WAHA_IMAGE=${image}|' .env.gateway\nsudo docker compose --env-file .env.gateway --profile manual-whatsapp up -d --no-build gateway\n`;
      const command = `echo ${encoded(script)} | base64 -d | bash`;
      await cloud(gateway.projectId, ['compute', 'ssh', gateway.instance, `--zone=${gateway.zone}`, '--tunnel-through-iap', `--command=${command}`]);
    },
    async listSessions(gateway) {
      // node reads the module from stdin when it is given no script.
      const command = `cd /opt/app-whatsapp && echo ${encoded(SESSION_LIST_SCRIPT)} | base64 -d | sudo docker compose --env-file .env.gateway exec -T relay node --input-type=module`;
      const output = await cloud(gateway.projectId, ['compute', 'ssh', gateway.instance, `--zone=${gateway.zone}`, '--tunnel-through-iap', `--command=${command}`]);
      try {
        const sessions = JSON.parse(output.trim().split('\n').at(-1));
        if (!Array.isArray(sessions)) throw new Error('Invalid session list');
        return sessions;
      } catch { throw new Error('Gateway returned an unreadable session list'); }
    },
  };
}

export async function runUpgrade(gateways, newDigest, {
  apply = false, operations, timeoutMs = 120_000, pollIntervalMs = 2_000,
  now = () => Date.now(), sleep = milliseconds => new Promise(resolveSleep => setTimeout(resolveSleep, milliseconds)),
  output = line => console.log(line),
} = {}) {
  const steps = planUpgrade(gateways, newDigest);
  if (!apply) {
    for (const step of steps) output(JSON.stringify(step));
    return steps;
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isFinite(pollIntervalMs) || pollIntervalMs <= 0) throw new Error('Upgrade timeout and poll interval must be positive');
  const runner = operations ?? createUpgradeOperations();
  for (const step of steps) {
    if (step.type === 'snapshot') await runner.snapshot(step);
    else if (step.type === 'pin') await runner.pin(step.digest);
    else if (step.type === 'restart') await runner.restart(step, step.digest);
    else if (step.type === 'poll') {
      const deadline = now() + timeoutMs;
      for (;;) {
        const sessions = await runner.listSessions(step);
        if (sessions.some(session => session?.name === step.session && session?.status === 'WORKING')) break;
        if (now() >= deadline) throw new Error(`Timed out waiting for ${step.gatewayId} session ${step.session}`);
        await sleep(pollIntervalMs);
      }
    }
  }
  return steps;
}

function argumentsFrom(argv) {
  const options = { apply: false };
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (argument === '--apply') { options.apply = true; continue; }
    const match = argument.match(/^--(gateways|digest|timeout-ms|poll-ms)=(.*)$/);
    const name = match?.[1] ?? argument.match(/^--(gateways|digest|timeout-ms|poll-ms)$/)?.[1];
    if (!name) throw new Error(`Unknown argument: ${argument}`);
    const value = match ? match[2] : argv[++index];
    if (!value) throw new Error(`Missing value for --${name}`);
    options[name] = value;
  }
  if (!options.gateways || !options.digest) throw new Error('Provide --gateways <plan.json> and --digest <sha256>');
  return options;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = argumentsFrom(process.argv.slice(2));
    const gateways = JSON.parse(readFileSync(options.gateways, 'utf8'));
    await runUpgrade(gateways, options.digest, {
      ...options,
      timeoutMs: options['timeout-ms'] === undefined ? 120_000 : Number(options['timeout-ms']),
      pollIntervalMs: options['poll-ms'] === undefined ? 2_000 : Number(options['poll-ms']),
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

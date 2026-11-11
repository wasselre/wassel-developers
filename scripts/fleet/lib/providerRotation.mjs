import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ANTHROPIC_VARIABLES = ['APP_ANTHROPIC_API_KEY', 'APP_WHATSAPP_ANTHROPIC_KEY'];
const REPOSITORY_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const INFRA_MANIFESTS = ['infra/file-ai/fly.toml', 'infra/studio-writer/fly.toml', 'infra/studio-designer/fly.toml'];

export function discoverInfraFlyApps(readFile = readFileSync) {
  return INFRA_MANIFESTS.map((path) => {
    const absolutePath = join(REPOSITORY_ROOT, path);
    const match = readFile(absolutePath, 'utf8').match(/^app\s*=\s*['"]([^'"]+)['"]/m);
    if (!match) throw new Error(`${path} does not name its Fly app.`);
    return match[1];
  });
}

export function providerHolders(companies, { fixedFlyApps = discoverInfraFlyApps() } = {}) {
  const holders = companies.map((company) => ({
    kind: 'vercel', id: `vercel:${company.slug}`, slug: company.slug,
    projectName: company.hosting ?? `wd-${company.slug}`,
    origin: company.origin ?? company.versionOrigin,
    branch: company.slug === 'test' ? 'main' : 'release',
  }));
  holders.push(...companies.map((company) => ({ kind: 'fly', id: `fly:wd-${company.slug}-ai`, app: `wd-${company.slug}-ai`, slug: company.slug })));
  for (const app of new Set(fixedFlyApps)) {
    if (!holders.some((holder) => holder.app === app)) holders.push({ kind: 'fly', id: `fly:${app}`, app });
  }
  return holders;
}

export function printProviderRotationPlan(holders, log, { retireOld = false, retire } = {}) {
  log(`DRY RUN Anthropic rotation: ${holders.length} holder candidates; only Anthropic values change, never FAL_KEY or KIMI_API_KEY.`);
  for (const holder of holders) {
    log(holder.kind === 'vercel'
      ? `  - ${holder.id}: Vercel ${holder.projectName}; write ${ANTHROPIC_VARIABLES.join(' and ')}, redeploy production, and wait until it serves.`
      : `  - ${holder.id}: if the app exists, stage ANTHROPIC_API_KEY, restart once, and wait for healthy machines.`);
  }
  log('  - team shared Anthropic variables are updated once before any redeploy; project values prevent an override retaining the old key.');
  log('  - set APP_ANTHROPIC_API_KEY with `supabase secrets set` by hand if an Edge Function is enabled; none is today.');
  log('  - if used, a local .env.file-ai.local must be updated by hand; this command never reads it.');
  log('  - FLEET_ROTATION_STATE_FILE keeps mode-0600 move evidence (IDs/timestamps only); persist it for retirement.');
  log(retireOld || retire
    ? `DRY RUN retirement: verify every present holder, then deactivate ${retire ? `key ${retire}` : 'one unambiguous old key'}; no key is changed without --yes.`
    : 'DRY RUN: the old key stays active. After --rotate anthropic --yes and --check, retire separately with --rotate anthropic --retire-old --yes.');
}

export function machinesHealthy(machines) {
  return Array.isArray(machines) && machines.length > 0 && machines.every((machine) => {
    if (machine.state !== 'started') return false;
    const checks = Array.isArray(machine.checks) ? machine.checks : Object.values(machine.checks ?? {});
    return checks.every((check) => ['passing', 'passed', 'ok'].includes(String(check.status ?? check.state ?? check).toLowerCase()));
  });
}

const timestamp = (value) => {
  const number = Number(value);
  if (Number.isFinite(number) && number > 0) return number;
  const parsed = Date.parse(value ?? '');
  return Number.isFinite(parsed) ? parsed : 0;
};

async function poll({ attempts, intervalMs, sleep, read, describe }) {
  let lastProblem = 'not ready';
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const result = await read();
      if (result.done) return result.value;
      lastProblem = result.problem ?? lastProblem;
      if (result.failed) throw new Error(`${describe}: ${lastProblem}`);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith(`${describe}:`)) throw error;
      lastProblem = error instanceof Error ? error.message : String(error);
    }
    if (attempt + 1 < attempts) await sleep(intervalMs);
  }
  throw new Error(`${describe}: timed out (${lastProblem})`);
}

export async function waitForVercelHolder({ vercel, holder, deploymentId, attempts = 90, intervalMs = 10_000, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  return poll({
    attempts, intervalMs, sleep, describe: `${holder.id} deployment ${deploymentId}`,
    read: async () => {
      const deployment = await vercel.getDeployment(deploymentId);
      const state = deployment.readyState ?? deployment.state ?? deployment.status;
      if (['ERROR', 'CANCELED', 'BLOCKED', 'DELETED'].includes(state)) return { failed: true, problem: `Vercel state ${state}` };
      if (state !== 'READY') return { problem: `Vercel state ${state ?? 'unknown'}` };
      if (deployment.target && deployment.target !== 'production') return { failed: true, problem: 'deployment is not production' };
      if (holder.projectId && deployment.projectId && deployment.projectId !== holder.projectId) return { failed: true, problem: 'deployment belongs to another project' };
      if (holder.origin) {
        const version = await vercel.readVersion(holder.origin);
        const sha = deployment.meta?.githubCommitSha ?? deployment.meta?.commitSha;
        const servedSha = version?.version ?? version?.commit ?? version?.sha ?? '';
        if (sha && !String(servedSha).startsWith(String(sha).slice(0, 12))) return { problem: 'production /api/version is not serving this deployment commit' };
        const host = new URL(holder.origin).hostname;
        if (!deployment.alias?.includes(host)) return { problem: 'production alias is not attached yet' };
        if (!sha) {
          const latest = await vercel.latestProductionDeployment(holder.projectId);
          const latestId = latest?.id ?? latest?.uid;
          if (latestId !== deploymentId) return { problem: 'latest READY production deployment does not match' };
        }
      } else {
        const latest = await vercel.latestProductionDeployment(holder.projectId);
        const latestId = latest?.id ?? latest?.uid;
        if (latestId && latestId !== deploymentId) return { problem: 'latest READY production deployment does not match' };
      }
      return { done: true, value: deployment };
    },
  });
}

export async function waitForFlyHolder({ fly, app, attempts = 60, intervalMs = 5_000, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  return poll({
    attempts, intervalMs, sleep, describe: `Fly ${app}`,
    read: async () => {
      const machines = await fly.listMachines(app);
      return machinesHealthy(machines)
        ? { done: true, value: machines }
        : { problem: 'machines are not all started with passing checks' };
    },
  });
}

// The CLI release envelope is not verified against Fly's REST Machines API documentation.
export function currentFlyRelease(payload) {
  const rows = Array.isArray(payload) ? payload : payload?.releases ?? payload?.data;
  const release = Array.isArray(rows)
    ? rows.find((row) => row.current || row.status === 'current') ?? rows[0]
    : payload?.current ?? payload?.release ?? payload;
  const id = release?.id ?? release?.release_id ?? release?.version ?? release?.Version;
  if (id === undefined || id === null || id === '') return null;
  return { id: String(id), createdAt: release?.created_at ?? release?.createdAt ?? release?.updated_at ?? release?.updatedAt };
}

function projectVariables(response) {
  if (Array.isArray(response)) return response;
  return response?.envs ?? response?.data ?? [];
}

function recordedHolder(rotationState, holder) {
  const record = rotationState?.holders?.[holder.id];
  if (!record || record.kind !== holder.kind) return { problem: 'holder is missing from the move-run state file' };
  return { record };
}

export async function verifyVercelHolder({ vercel, holder, expectedKey, newKey, rotationState }) {
  const { record, problem } = recordedHolder(rotationState, holder);
  if (problem) return { moved: false, reason: problem };
  const keyCreated = timestamp(newKey.created_at ?? newKey.createdAt);
  if (!keyCreated) return { moved: false, reason: "the new key's creation time is unavailable" };
  const projectWrites = ANTHROPIC_VARIABLES.map((name) => record.writes?.find((row) => row.name === name));
  const sharedWrites = ANTHROPIC_VARIABLES.map((name) => rotationState.sharedWrites?.find((row) => row.name === name));
  if ([...projectWrites, ...sharedWrites].some((row) => !row?.variableId || !timestamp(row.writtenAt))) {
    return { moved: false, reason: 'the move run lacks a shared/project variable id or write time' };
  }
  const writes = [...projectWrites, ...sharedWrites];
  const latestWrite = Math.max(...writes.map((row) => timestamp(row.writtenAt)));
  if (writes.some((row) => timestamp(row.writtenAt) < keyCreated)) {
    return { moved: false, reason: "a recorded value write predates the new key's creation" };
  }
  if (!record.deploymentId) return { moved: false, reason: 'the move run has no Vercel deployment id' };
  if (timestamp(record.readyAt) < latestWrite) return { moved: false, reason: 'the recorded deployment was not ready after the value writes' };

  const rows = projectVariables(await vercel.listProjectVariables(holder.projectId));
  const selected = ANTHROPIC_VARIABLES.map((key) => rows.find((row) => row.key === key));
  if (selected.some((row) => !row)) return { moved: false, reason: 'one or both project Anthropic values are missing' };
  for (let i = 0; i < selected.length; i += 1) {
    const row = selected[i];
    if (!row.id || row.id !== projectWrites[i].variableId) return { moved: false, reason: 'a current project variable id differs from the move-run write' };
    const updated = timestamp(row.updatedAt ?? row.updated_at);
    if (updated && updated < keyCreated) return { moved: false, reason: "a provider value update predates the new key's creation" };
    const sensitive = row.decrypted === false || row.type === 'sensitive';
    const readable = !sensitive && (row.decrypted === true || row.type !== 'encrypted');
    if (readable && typeof row.value === 'string' && row.value.length > 0 && row.value !== expectedKey) {
      return { moved: false, reason: 'a readable project value still differs' };
    }
  }
  const latest = await vercel.latestProductionDeployment(holder.projectId);
  const latestId = latest?.id ?? latest?.uid;
  const createdAt = timestamp(latest?.createdAt ?? latest?.created);
  if (latestId !== record.deploymentId || (latest?.readyState ?? latest?.state) !== 'READY' || !createdAt || createdAt < latestWrite) {
    return { moved: false, reason: 'the recorded READY production deployment is not current after both value writes' };
  }
  await waitForVercelHolder({ vercel, holder, deploymentId: record.deploymentId, attempts: 1 });
  return { moved: true, evidence: 'recorded value writes and the current READY deployment follow new-key creation', deploymentId: latestId };
}

export async function verifyFlyHolder({ fly, holder, expectedKey, newKey, rotationState }) {
  const { record, problem } = recordedHolder(rotationState, holder);
  if (problem) return { moved: false, reason: problem };
  const keyCreated = timestamp(newKey.created_at ?? newKey.createdAt);
  const write = record.writes?.find((row) => row.name === 'ANTHROPIC_API_KEY');
  if (!keyCreated) return { moved: false, reason: "the new key's creation time is unavailable" };
  if (!write || !timestamp(write.writtenAt)) return { moved: false, reason: 'the move run has no Fly secret write time' };
  const writtenAt = timestamp(write.writtenAt);
  if (writtenAt < keyCreated) return { moved: false, reason: "the recorded Fly secret write predates the new key's creation" };
  if (!record.releaseId) return { moved: false, reason: 'the move run has no Fly release id' };
  if (timestamp(record.readyAt) < writtenAt) return { moved: false, reason: 'the recorded Fly release was not healthy after the secret write' };

  const secrets = await fly.listSecrets(holder.app);
  const rows = Array.isArray(secrets) ? secrets : secrets?.secrets ?? [];
  const secret = rows.find((row) => (row.name ?? row.key) === 'ANTHROPIC_API_KEY');
  if (!secret) return { moved: false, reason: 'ANTHROPIC_API_KEY is absent' };
  if (typeof secret.value === 'string' && secret.value.length > 0 && secret.value !== expectedKey) {
    return { moved: false, reason: 'the readable value still differs' };
  }
  const secretUpdated = timestamp(secret.updated_at ?? secret.updatedAt ?? secret.created_at ?? secret.createdAt);
  if (!secretUpdated || secretUpdated < keyCreated) return { moved: false, reason: "the provider secret update is unavailable or predates the new key's creation" };
  if (secretUpdated < writtenAt) return { moved: false, reason: 'the provider secret predates the move-run write' };
  const release = currentFlyRelease(await fly.getRelease(holder.app));
  if (!release || release.id !== record.releaseId) return { moved: false, reason: 'the current Fly release differs from the move run' };
  if (timestamp(release.createdAt) && timestamp(release.createdAt) < writtenAt) return { moved: false, reason: 'the current Fly release predates the secret write' };
  const machines = await fly.listMachines(holder.app);
  if (!machinesHealthy(machines)) return { moved: false, reason: 'machines are not healthy' };
  if (machines.some((machine) => timestamp(machine.updated_at ?? machine.updatedAt) < writtenAt)) {
    return { moved: false, reason: 'a healthy machine predates the secret write' };
  }
  return { moved: true, evidence: 'the recorded secret write, current Fly release and healthy machines follow new-key creation', releaseId: release.id };
}

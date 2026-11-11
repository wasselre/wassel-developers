import { readFileSync } from 'node:fs';

export const ANTHROPIC_VARIABLES = ['APP_ANTHROPIC_API_KEY', 'APP_WHATSAPP_ANTHROPIC_KEY'];
const INFRA_MANIFESTS = ['infra/file-ai/fly.toml', 'infra/studio-writer/fly.toml', 'infra/studio-designer/fly.toml'];

export function discoverInfraFlyApps(readFile = readFileSync) {
  return INFRA_MANIFESTS.map((path) => {
    const match = readFile(path, 'utf8').match(/^app\s*=\s*['"]([^'"]+)['"]/m);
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
  log('  - enabled Edge Functions receive APP_ANTHROPIC_API_KEY through supabase secrets; project-details-ai-v2 is disabled and is not a current holder.');
  log('  - if used, a local .env.file-ai.local must be updated by hand; this command never reads it.');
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
        if (deployment.alias?.length && !deployment.alias.includes(host)) return { problem: 'production alias is not attached yet' };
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

function projectVariables(response) {
  if (Array.isArray(response)) return response;
  return response?.envs ?? response?.data ?? [];
}

export async function verifyVercelHolder({ vercel, holder, expectedKey }) {
  const rows = projectVariables(await vercel.listProjectVariables(holder.projectId));
  const selected = ANTHROPIC_VARIABLES.map((key) => rows.find((row) => row.key === key));
  if (selected.some((row) => !row)) return { moved: false, reason: 'one or both project Anthropic values are missing' };
  if (selected.every((row) => typeof row.value === 'string' && row.value.length > 0)) {
    return selected.every((row) => row.value === expectedKey)
      ? { moved: true, evidence: 'readable values match' }
      : { moved: false, reason: 'a readable project value still differs' };
  }
  const writtenAt = Math.max(...selected.map((row) => timestamp(row.updatedAt ?? row.updated_at)));
  if (!writtenAt) return { moved: false, reason: 'values are unreadable and their update time is unavailable' };
  const latest = await vercel.latestProductionDeployment(holder.projectId);
  const createdAt = timestamp(latest?.createdAt ?? latest?.created);
  if (!['READY', undefined].includes(latest?.readyState ?? latest?.state) || !createdAt || createdAt < writtenAt) {
    return { moved: false, reason: 'no READY production deployment was created after both value writes' };
  }
  return { moved: true, evidence: 'READY production deployment follows both value writes', deploymentId: latest.id ?? latest.uid };
}

export async function verifyFlyHolder({ fly, holder, expectedKey }) {
  const secrets = await fly.listSecrets(holder.app);
  const rows = Array.isArray(secrets) ? secrets : secrets?.secrets ?? [];
  const secret = rows.find((row) => (row.name ?? row.key) === 'ANTHROPIC_API_KEY');
  if (!secret) return { moved: false, reason: 'ANTHROPIC_API_KEY is absent' };
  if (typeof secret.value === 'string' && secret.value.length > 0) {
    return secret.value === expectedKey ? { moved: true, evidence: 'readable value matches' } : { moved: false, reason: 'the readable value still differs' };
  }
  const secretUpdated = timestamp(secret.updated_at ?? secret.updatedAt ?? secret.created_at ?? secret.createdAt);
  if (!secretUpdated) return { moved: false, reason: 'the secret is unreadable and its update time is unavailable' };
  const machines = await fly.listMachines(holder.app);
  if (!machinesHealthy(machines)) return { moved: false, reason: 'machines are not healthy' };
  if (machines.some((machine) => timestamp(machine.updated_at ?? machine.updatedAt) < secretUpdated)) {
    return { moved: false, reason: 'a healthy machine predates the secret write' };
  }
  return { moved: true, evidence: 'healthy machines follow the secret write' };
}

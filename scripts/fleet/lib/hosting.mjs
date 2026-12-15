import { spawnSync } from 'node:child_process';
import { hostedOrigin } from './supabase.mjs';
import { branchFor } from './testCompanies.mjs';

export const TEAM = process.env.FLEET_VERCEL_TEAM ?? 'team_3UCVfsGz7gmIizM7AsVfczzW';
const TEAM_SLUG = process.env.FLEET_VERCEL_TEAM_SLUG ?? 'wassel1';
const REPOSITORY = 'wassel-developers';
const REPOSITORY_OWNER = 'wasselre';
const DNS_HINT = 'the *.app wildcard CNAME at Hostinger (owner step P0.2)';
const sleepDefault = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function cliError(method, path, run) {
  let data = {};
  for (const output of [run.stdout, run.stderr]) {
    if (!output) continue;
    try {
      data = JSON.parse(output);
      if (data.error) break;
    } catch {
      const match = output.match(/\{[\s\S]*"error"\s*:[\s\S]*\}/);
      if (match) {
        try { data = JSON.parse(match[0]); } catch { /* use the generic error below */ }
      }
    }
  }
  const code = String(data.error?.code ?? 'request failed');
  const status = code === 'not_found' ? 404 : /already/i.test(`${code} ${data.error?.message ?? ''}`) ? 409 : undefined;
  const error = new Error(`Vercel ${method} ${path}: ${status ?? 'CLI error'} ${code}`);
  error.status = status;
  return error;
}

export async function vercel(path, { method = 'GET', body, token = process.env.VERCEL_TOKEN, fetchImpl = fetch, spawn = spawnSync } = {}) {
  const separator = path.includes('?') ? '&' : '?';
  if (!token) {
    const url = `${path}${separator}teamId=${TEAM}`;
    const quoted = process.platform === 'win32' ? `"${url}"` : url;
    const argv = ['api', quoted, '--method', method, '--raw'];
    if (body !== undefined) argv.push('--input', '-');
    const run = spawn('vercel', argv, {
      input: body === undefined ? undefined : JSON.stringify(body),
      encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 1 << 26,
    });
    if (run.status !== 0) throw cliError(method, path, run);
    return run.stdout ? JSON.parse(run.stdout) : null;
  }
  const response = await fetchImpl(`https://api.vercel.com${path}${separator}teamId=${encodeURIComponent(TEAM)}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`Vercel ${method} ${path}: ${response.status} ${data.error?.code ?? 'request failed'}`);
    error.status = response.status;
    throw error;
  }
  return data;
}

export function hostingEnvironment({ slug, ref, origin, anonKey, serviceRoleKey, registry = {}, cloudTickSecret }) {
  // Test-ring companies follow main; everyone else takes staged releases (scripts/fleet/rollout.mjs).
  const releaseBranch = branchFor(slug, registry);
  const supabaseUrl = hostedOrigin(ref);
  const plain = (key, value) => ({ key, value, type: 'plain', target: ['production', 'preview'] });
  const secret = (key, value) => ({ key, value, type: 'encrypted', target: ['production', 'preview'] });
  return {
    releaseBranch,
    variables: [
      plain('APP_PROJECT_REF', ref),
      plain('VITE_APP_PROJECT_REF', ref),
      plain('APP_ORIGIN', origin),
      plain('APP_RELEASE_BRANCH', releaseBranch),
      plain('APP_CLIENT_SUMMARY_ENABLED', 'true'),
      plain('SUPABASE_URL', supabaseUrl),
      plain('VITE_SUPABASE_URL', supabaseUrl),
      plain('SUPABASE_ANON_KEY', anonKey),
      plain('VITE_SUPABASE_ANON_KEY', anonKey),
      secret('SUPABASE_SERVICE_ROLE_KEY', serviceRoleKey),
      // The official lines' timer, the same value as the company vault's (lib/cloudTick.mjs).
      ...(cloudTickSecret ? [secret('APP_WA_CLOUD_TICK_SECRET', cloudTickSecret)] : []),
    ],
  };
}

export async function waitForDomain({
  host,
  projectId,
  call,
  now = Date.now,
  sleep = sleepDefault,
  timeoutMs = 15 * 60_000,
  intervalMs = 15_000,
}) {
  const started = now();
  let detail = 'domain configuration is not ready';
  let waitingDns = false;
  while (now() - started <= timeoutMs) {
    const domain = await call(`/v9/projects/${projectId}/domains/${host}`);
    waitingDns = domain.verified === false;
    if (domain.verified === true) {
      const config = await call(`/v6/domains/${host}/config`);
      if (config.misconfigured === false) {
        const listed = await call('/v8/certs');
        const certificate = (listed.certs ?? []).find((cert) => cert.cns?.includes(host) && Number(cert.expiresAt) > now());
        if (certificate) return { status: 'ready', detail: 'domain verified, DNS configured, and a valid certificate found' };
        detail = 'no unexpired certificate names this domain yet';
      } else {
        detail = 'Vercel still reports the domain as misconfigured';
      }
    } else {
      detail = `Vercel has not verified ${host}; check ${DNS_HINT}`;
    }
    if (now() - started >= timeoutMs) break;
    await sleep(intervalMs);
  }
  return { status: waitingDns ? 'waiting-dns' : 'timeout', detail: `${detail}; check ${DNS_HINT}` };
}

export async function deployHosting({
  slug,
  ref,
  origin,
  anonKey,
  serviceRoleKey,
  registry,
  cloudTickSecret,
  request = vercel,
}) {
  if (!registry || typeof registry !== 'object' || Array.isArray(registry)) {
    throw new Error('deployHosting requires an explicit registry argument.');
  }
  const { releaseBranch, variables } = hostingEnvironment({ slug, ref, origin, anonKey, serviceRoleKey, registry, cloudTickSecret });
  const projectName = `wd-${slug}`;
  const host = new URL(origin).hostname;
  let project;
  try {
    project = await request(`/v9/projects/${projectName}`);
  } catch (error) {
    if (error.status !== 404) throw error;
    project = await request('/v11/projects', {
      method: 'POST',
      body: {
        name: projectName,
        framework: 'vite',
        gitRepository: { type: 'github', repo: `${REPOSITORY_OWNER}/${REPOSITORY}` },
        serverlessFunctionRegion: 'bom1',
        resourceConfig: { functionDefaultRegions: ['bom1'] },
      },
    });
  }
  const env = await request(`/v10/projects/${project.id}/env?upsert=true`, { method: 'POST', body: variables });
  if (env.failed?.length) throw new Error(`Vercel rejected environment variables: ${env.failed.map((entry) => entry.error?.key ?? entry.error?.code).join(', ')}`);
  if (releaseBranch !== 'main') await request(`/v9/projects/${project.id}/branch`, { method: 'PATCH', body: { branch: releaseBranch } });
  await request(`/v9/projects/${project.id}`, { method: 'PATCH', body: { ssoProtection: null } });
  try {
    await request(`/v10/projects/${project.id}/domains`, { method: 'POST', body: { name: host } });
  } catch (error) {
    if (error.status !== 409) throw error;
  }
  return {
    projectName,
    projectId: project.id,
    releaseBranch,
    reachableOrigin: `https://${projectName}-${TEAM_SLUG}.vercel.app`,
  };
}

export async function deployProduction({
  slug,
  projectName,
  projectId,
  registry,
  releaseBranch = branchFor(slug, registry),
  origin,
  request = vercel,
  now = Date.now,
  sleep = sleepDefault,
  timeoutMs = 15 * 60_000,
  intervalMs = 15_000,
}) {
  let deployment = await request('/v13/deployments', {
    method: 'POST',
    body: {
      name: projectName,
      project: projectId,
      target: 'production',
      gitSource: { type: 'github', org: REPOSITORY_OWNER, repo: REPOSITORY, ref: releaseBranch },
    },
  });
  const started = now();
  while (!['READY', 'ERROR', 'CANCELED'].includes(deployment.readyState)) {
    if (now() - started >= timeoutMs) {
      return { status: 'needs-attention', detail: `deployment ${deployment.id} is still ${deployment.readyState ?? 'pending'} after 15 minutes` };
    }
    await sleep(intervalMs);
    deployment = await request(`/v13/deployments/${deployment.id}`);
  }
  if (deployment.readyState !== 'READY') {
    throw new Error(`Vercel deployment ${deployment.id} ${deployment.readyState}: ${deployment.errorCode ?? 'no error code'} ${deployment.errorMessage ?? ''}`.trim());
  }
  const domain = await waitForDomain({ host: new URL(origin).hostname, projectId, call: request, now, sleep });
  return { status: domain.status === 'ready' ? 'ready' : 'needs-attention', id: deployment.id, readyState: deployment.readyState, domain };
}

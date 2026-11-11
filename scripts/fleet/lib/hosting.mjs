import { spawnSync } from 'node:child_process';

export const TEAM = process.env.FLEET_VERCEL_TEAM ?? 'team_3UCVfsGz7gmIizM7AsVfczzW';
const TEAM_SLUG = process.env.FLEET_VERCEL_TEAM_SLUG ?? 'wassel1';
const REPOSITORY = 'wassel-developers';
const REPOSITORY_OWNER = 'wasselre';
const DNS_HINT = 'the *.app wildcard CNAME at Hostinger (owner step P0.2)';

export async function vercel(path, { method = 'GET', body, token = process.env.VERCEL_TOKEN, fetchImpl = fetch } = {}) {
  if (!token) {
    const separator = path.includes('?') ? '&' : '?';
    const url = `${path}${separator}teamId=${TEAM}`;
    const quoted = process.platform === 'win32' ? `"${url}"` : url;
    const argv = ['api', quoted, '--method', method, '--raw'];
    if (body !== undefined) argv.push('--input', '-');
    const run = spawnSync('vercel', argv, {
      input: body === undefined ? undefined : JSON.stringify(body),
      encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 1 << 26,
    });
    if (run.status !== 0) throw new Error(`vercel ${method} ${path} failed.`);
    return run.stdout ? JSON.parse(run.stdout) : null;
  }
  const separator = path.includes('?') ? '&' : '?';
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

export function hostingEnvironment({ slug, ref, origin, anonKey, serviceRoleKey }) {
  const releaseBranch = slug === 'test' ? 'main' : 'release';
  const supabaseUrl = `https://${ref}.supabase.co`;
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
    ],
  };
}

async function defaultTlsCheck(host) {
  const response = await fetch(`https://${host}/api/version`, { method: 'HEAD' });
  return response.ok;
}

export async function waitForDomain({
  host,
  projectId,
  call,
  now = Date.now,
  sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  timeoutMs = 15 * 60_000,
  intervalMs = 15_000,
  tlsCheck = defaultTlsCheck,
}) {
  const started = now();
  let detail = 'domain configuration is not ready';
  while (now() - started <= timeoutMs) {
    const domain = await call(`/v9/projects/${projectId}/domains/${host}`);
    if (domain.verified === false) {
      return { status: 'waiting-dns', detail: `Vercel has not verified ${host}; check ${DNS_HINT}` };
    }
    if (domain.verified === true) {
      const config = await call(`/v6/domains/${host}/config`);
      if (config.misconfigured === false) {
        try {
          const checked = await tlsCheck(host);
          if (checked === true || checked?.ok === true) {
            return { status: 'ready', detail: 'domain verified, DNS configured, and TLS check passed' };
          }
          detail = 'the TLS check has not passed yet';
        } catch {
          detail = 'the TLS check has not passed yet';
        }
      } else {
        detail = 'Vercel still reports the domain as misconfigured';
      }
    }
    if (now() - started >= timeoutMs) break;
    await sleep(intervalMs);
  }
  return { status: 'timeout', detail: `${detail}; check ${DNS_HINT}` };
}

export async function deployHosting({
  slug,
  ref,
  origin,
  anonKey,
  serviceRoleKey,
  request = vercel,
  wait = waitForDomain,
  tlsCheck,
  now,
  sleep,
}) {
  const releaseBranch = slug === 'test' ? 'main' : 'release';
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
  const { variables } = hostingEnvironment({ slug, ref, origin, anonKey, serviceRoleKey });
  const env = await request(`/v10/projects/${project.id}/env?upsert=true`, { method: 'POST', body: variables });
  if (env.failed?.length) throw new Error(`Vercel rejected environment variables: ${env.failed.map((entry) => entry.error?.key ?? entry.error?.code).join(', ')}`);
  if (releaseBranch !== 'main') await request(`/v9/projects/${project.id}/branch`, { method: 'PATCH', body: { branch: releaseBranch } });
  await request(`/v9/projects/${project.id}`, { method: 'PATCH', body: { ssoProtection: null } });
  try {
    await request(`/v10/projects/${project.id}/domains`, { method: 'POST', body: { name: host } });
  } catch (error) {
    if (error.status !== 409) throw error;
  }
  const domain = await wait({ host, projectId: project.id, call: request, tlsCheck, now, sleep });
  return {
    projectName,
    projectId: project.id,
    domain,
    reachableOrigin: `https://${projectName}-${TEAM_SLUG}.vercel.app`,
  };
}

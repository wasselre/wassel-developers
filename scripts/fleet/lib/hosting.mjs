/**
 * Creates one company's Vercel project from the product repository and sets its environment.
 * Uses the signed-in Vercel CLI, so no token passes through this script.
 */
import { spawnSync } from 'node:child_process';

const TEAM = process.env.FLEET_VERCEL_TEAM ?? 'team_3UCVfsGz7gmIizM7AsVfczzW';
const REPOSITORY = 'wassel-developers';
const REPOSITORY_OWNER = 'wasselre';

function vercel(path, { method = 'GET', body } = {}) {
  const url = `${path}${path.includes('?') ? '&' : '?'}teamId=${TEAM}`;
  const quoted = process.platform === 'win32' ? `"${url}"` : url; // cmd.exe treats & as a separator
  const argv = ['api', quoted, '--method', method, '--raw'];
  if (body !== undefined) argv.push('--input', '-');
  const run = spawnSync('vercel', argv, {
    input: body === undefined ? undefined : JSON.stringify(body),
    encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 1 << 26,
  });
  if (run.status !== 0) throw new Error(`vercel ${method} ${path} failed: ${(run.stderr || run.stdout).slice(-500)}`);
  return run.stdout ? JSON.parse(run.stdout) : null;
}

export async function deployHosting({ slug, ref, origin, anonKey, serviceRoleKey }) {
  // The test company follows main; everyone else takes staged releases (scripts/fleet/rollout.mjs).
  const releaseBranch = slug === 'test' ? 'main' : 'release';
  const projectName = `wd-${slug}`;
  const host = new URL(origin).hostname;
  let project;
  try {
    project = vercel(`/v9/projects/${projectName}`);
  } catch {
    project = vercel('/v11/projects', {
      method: 'POST',
      body: {
        name: projectName,
        framework: 'vite',
        gitRepository: { type: 'github', repo: `${REPOSITORY_OWNER}/${REPOSITORY}` },
      },
    });
  }
  const supabaseUrl = `https://${ref}.supabase.co`;
  const plain = (key, value) => ({ key, value, type: 'plain', target: ['production', 'preview'] });
  const secret = (key, value) => ({ key, value, type: 'encrypted', target: ['production', 'preview'] });
  // The CLI's --input takes one JSON object, so each variable goes on its own.
  for (const variable of [
    plain('APP_PROJECT_REF', ref),
    plain('VITE_APP_PROJECT_REF', ref),
    plain('APP_ORIGIN', origin),
    plain('APP_RELEASE_BRANCH', releaseBranch),
    plain('SUPABASE_URL', supabaseUrl),
    plain('VITE_SUPABASE_URL', supabaseUrl),
    plain('SUPABASE_ANON_KEY', anonKey),
    plain('VITE_SUPABASE_ANON_KEY', anonKey),
    secret('SUPABASE_SERVICE_ROLE_KEY', serviceRoleKey),
  ]) vercel(`/v10/projects/${project.id}/env?upsert=true`, { method: 'POST', body: variable });
  if (releaseBranch !== 'main') vercel(`/v9/projects/${project.id}/branch`, { method: 'PATCH', body: { branch: releaseBranch } });
  // The app has its own sign-in, and the company's address needs a DNS record first.
  vercel(`/v9/projects/${project.id}`, { method: 'PATCH', body: { ssoProtection: null } });
  let dns = null;
  try {
    vercel(`/v10/projects/${project.id}/domains`, { method: 'POST', body: { name: host } });
  } catch (error) {
    if (!String(error.message).includes('already')) throw error;
  }
  dns = `CNAME ${host.replace(/\.wassel\.re$/, '')} -> cname.vercel-dns.com`;
  return { projectName, projectId: project.id, dns, reachableOrigin: `https://${projectName}-wassel1.vercel.app` };
}

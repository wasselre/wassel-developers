import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deploymentBinding } from './validate-project-env.mjs';

const config = JSON.parse(readFileSync('config/engineering.json', 'utf8'));
const binding = deploymentBinding();
const arg = name => process.argv.find(v => v.startsWith(`--${name}=`))?.slice(name.length + 3);
const sha = arg('sha');
if (!sha || !/^[0-9a-f]{40}$/.test(sha)) throw new Error('Supply the exact full --sha=<commit>');
const gh = path => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
const checks = gh(`repos/${config.repository}/commits/${sha}/check-runs?per_page=100`).check_runs;
const required = config.requiredChecks.map(name => checks.find(c => c.name === name));
if (required.some(c => !c || c.status !== 'completed' || c.conclusion !== 'success')) {
  console.log(JSON.stringify({ sha, verified: false, checks: checks.map(c => ({ name: c.name, status: c.status, result: c.conclusion, url: c.html_url })) }, null, 2));
  process.exit(1);
}
if (checks.some(c => c.status !== 'completed' || !['success', 'neutral', 'skipped'].includes(c.conclusion))) {
  throw new Error('Another candidate check is pending or failed. Do not release.');
}
const evidence = { application: config.application, sha, at: new Date().toISOString(), checks: checks.map(c => ({ name: c.name, result: c.conclusion, url: c.html_url })) };
if (!process.argv.includes('--checks-only')) {
  const id = arg('deployment');
  if (!id?.startsWith('dpl_')) throw new Error('Supply --deployment=<full Vercel ID> for live evidence');
  const authPath = join(process.env.APPDATA ?? '', 'com.vercel.cli', 'Data', 'auth.json');
  const token = process.env.VERCEL_TOKEN ?? JSON.parse(readFileSync(authPath, 'utf8')).token;
  const response = await fetch(`https://api.vercel.com/v13/deployments/${id}?teamId=team_3UCVfsGz7gmIizM7AsVfczzW`, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`Vercel metadata unavailable (${response.status})`);
  const deployment = await response.json();
  if (!binding.vercelProjectId || deployment.projectId !== binding.vercelProjectId || deployment.readyState !== 'READY' || deployment.target !== 'production' || deployment.meta?.githubCommitSha !== sha) {
    throw new Error('Deployment identity, target, readiness or full SHA does not match');
  }
  const host = new URL(binding.appOrigin).hostname;
  if (!(deployment.alias ?? []).includes(host)) throw new Error('Production alias is not attached to this deployment');
  const versionResponse = await fetch(`${binding.appOrigin}/api/version`, { cache: 'no-store' });
  const version = await versionResponse.json();
  if (!versionResponse.ok || !(version.version ?? version.commit ?? version.sha ?? '').startsWith(sha.slice(0, 12))) throw new Error('Production version does not match');
  evidence.deployment = { id, projectId: deployment.projectId, sha: deployment.meta.githubCommitSha, readyState: deployment.readyState, url: deployment.url, alias: host, version };
}
if (arg('output')) writeFileSync(arg('output'), JSON.stringify(evidence, null, 2) + '\n');
console.log(JSON.stringify(evidence, null, 2));

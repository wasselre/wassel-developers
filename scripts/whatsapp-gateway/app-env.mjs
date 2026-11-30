// The company's own app variables for its new gateway, taken from the private folder prepare.mjs wrote.
// A dry run prints names, targets and short fingerprints, never a secret. With --apply it adds the
// absent variables to the company's Vercel project and overwrites nothing: changing a gateway key
// that is already set is a reviewed rotation, not this step. A redeploy makes them take effect.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { whatsappTenantForSlug } from '../fleet/lib/whatsappOnboarding.mjs';

const TARGET = ['production', 'preview'];
const HEX64 = /^[a-f0-9]{64}$/;
const fingerprint = value => createHash('sha256').update(value).digest('hex').slice(0, 8);

function envFile(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (match) values[match[1]] = match[2];
  }
  return values;
}

export function readBundle(directory) {
  const read = name => readFileSync(resolve(directory, name), 'utf8');
  return { binding: JSON.parse(read('binding.json')), env: envFile(read('.env.vercel')), keys: JSON.parse(read('tenant-keys.json')) };
}

export function appVariables({ binding, env, keys }, company) {
  const tenants = binding?.tenants ?? [];
  if (tenants.length !== 1 || tenants[0].legacy === true) throw new Error('A dedicated gateway serves exactly one tenant');
  const tenant = tenants[0].tenant;
  if (tenant !== whatsappTenantForSlug(company)) throw new Error('The bundle\'s tenant does not belong to this company');
  if (!/^https:\/\/app-[0-9-]+\.sslip\.io$/.test(binding.origin ?? '') || env.WAHA_PROXY_URL !== binding.origin) throw new Error('The proxy address must be the gateway\'s own origin');
  const key = (Array.isArray(keys) ? keys : []).find(entry => entry?.tenant === tenant)?.key;
  if (!HEX64.test(key ?? '')) throw new Error('The tenant key is missing from tenant-keys.json');
  if (!HEX64.test(env.WAHA_WEBHOOK_SECRET ?? '')) throw new Error('The webhook secret is missing from .env.vercel');
  return {
    projectId: binding.vercelProjectId,
    variables: [
      { key: 'APP_WHATSAPP_TENANT', value: tenant, type: 'plain', target: TARGET },
      { key: 'WAHA_PROXY_URL', value: binding.origin, type: 'plain', target: TARGET },
      { key: 'APP_WHATSAPP_PROXY_SECRET', value: key, type: 'encrypted', target: TARGET },
      { key: 'WAHA_WEBHOOK_SECRET', value: env.WAHA_WEBHOOK_SECRET, type: 'encrypted', target: TARGET },
    ],
  };
}

export function describeVariables(variables) {
  return variables.map(({ key, value, type, target }) => ({ key, type, target, shown: type === 'plain' ? value : `sha256:${fingerprint(value)}` }));
}

// The webhook secret only has to be the same on both sides of one app, so an existing one is kept.
// The tenant, the address and the relay key must match the gateway, so an existing one stops the step.
const KEEP_IF_PRESENT = new Set(['WAHA_WEBHOOK_SECRET']);

export async function applyVariables({ projectId, variables }, request) {
  if (!/^prj_[A-Za-z0-9]+$/.test(projectId ?? '')) throw new Error('The binding names no Vercel project');
  const current = await request(`/v9/projects/${projectId}/env`);
  const existing = new Set((Array.isArray(current) ? current : current?.envs ?? []).map(row => row.key));
  const conflicts = variables.filter(row => existing.has(row.key) && !KEEP_IF_PRESENT.has(row.key)).map(row => row.key);
  if (conflicts.length) throw new Error(`Already set on the project, so nothing was changed: ${conflicts.join(', ')}`);
  const added = variables.filter(row => !existing.has(row.key));
  if (added.length) {
    const answer = await request(`/v10/projects/${projectId}/env`, { method: 'POST', body: added });
    if (answer?.failed?.length) throw new Error('Vercel refused some variables; check the project before retrying');
  }
  return { added: added.map(row => row.key), kept: variables.filter(row => existing.has(row.key)).map(row => row.key) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
  try {
    const directory = value('--bundle-dir'), company = value('--company');
    if (!directory || !company) throw new Error('Use --bundle-dir <private folder> --company <slug> [--apply]');
    const plan = appVariables(readBundle(directory), company);
    if (!args.includes('--apply')) {
      console.log(JSON.stringify({ dryRun: true, projectId: plan.projectId, variables: describeVariables(plan.variables) }, null, 2));
    } else {
      const { vercel } = await import('../fleet/lib/hosting.mjs');
      const result = await applyVariables(plan, vercel);
      console.log(JSON.stringify({ dryRun: false, projectId: plan.projectId, ...result, next: 'Redeploy production so the app reads them.' }, null, 2));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

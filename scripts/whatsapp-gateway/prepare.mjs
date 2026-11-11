import { randomBytes, createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGatewayPlan, validateDeploymentPlan } from './plan.mjs';
import { readFileSync } from 'node:fs';

export const GATEWAY_BUNDLE_FILES = ['.env.gateway', 'compose.yml', 'Caddyfile', 'Dockerfile.relay', 'proxy.mjs', 'server.mjs', 'tenancy.mjs', 'tenants.json'];

export function gatewayHost(ip) {
  if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip) || ip.split('.').some(n => +n > 255) || /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(ip)) throw new Error('A verified external VM address is required');
  return 'app-' + ip.replaceAll('.', '-') + '.sslip.io';
}

export function privateBundleDirectory(root, output) {
  if (!output || !isAbsolute(output)) throw new Error('Provide an absolute private bundle directory outside the checkout');
  const target = resolve(output);
  const rel = relative(resolve(root), target);
  if (!rel || (!rel.startsWith('..') && !isAbsolute(rel))) throw new Error('Keep gateway secrets outside the source checkout');
  return target;
}

export function createTenantSecrets(tenants, randomImpl = randomBytes) {
  if (!Array.isArray(tenants) || tenants.length === 0) throw new Error('At least one tenant is required');
  if (tenants.some(entry => entry?.legacy === true) && tenants.length !== 1) throw new Error('A legacy tenant cannot share a gateway');
  const tenantTable = [];
  const keys = [];
  for (const entry of tenants) {
    if (!/^[a-z][a-z0-9]{1,15}$/.test(entry?.tenant ?? '')) throw new Error('Invalid tenant name');
    const key = randomImpl(32).toString('hex');
    const legacy = entry.legacy === true;
    tenantTable.push({
      tenant: entry.tenant, keySha256: createHash('sha256').update(key).digest('hex'),
      prefix: legacy ? 'app_' : `app_${entry.tenant}_`, maxSessions: 1, ratePerMinute: 60,
      ...(legacy ? { legacy: true } : {}),
    });
    keys.push({ tenant: entry.tenant, key });
  }
  return { tenantTable, keys };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ip = process.argv[2];
  const host = gatewayHost(ip);
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const target = privateBundleDirectory(root, process.argv[3]);
  const planFile = process.argv[4];
  const plan = planFile ? validateDeploymentPlan(JSON.parse(readFileSync(planFile, 'utf8'))) : buildGatewayPlan();
  const protectedFiles = ['.env.gateway', '.env.vercel', 'tenants.json', 'tenant-keys.json', 'binding.json'];
  if (protectedFiles.some(file => existsSync(resolve(target, file)))) throw new Error('Existing keys must be preserved; use a reviewed rotation');
  mkdirSync(target, { recursive: true });
  const apiKey = randomBytes(32).toString('hex');
  const hmac = randomBytes(32).toString('hex');
  const { tenantTable, keys } = createTenantSecrets(plan.tenants);
  const env = {
    APP_WAHA_IMAGE: plan.images.waha, APP_CADDY_IMAGE: plan.images.caddy, APP_NODE_IMAGE: plan.images.node,
    APP_WHATSAPP_HOST: host, APP_WAHA_API_KEY: apiKey,
    APP_WAHA_API_KEY_HASH: 'sha512:' + createHash('sha512').update(apiKey).digest('hex'),
    GATEWAY_TENANTS: JSON.stringify(tenantTable),
  };
  writeFileSync(resolve(target, '.env.gateway'), Object.entries(env).map(([key, value]) => key + '=' + value).join('\n') + '\n', { mode: 0o600, flag: 'wx' });
  writeFileSync(resolve(target, '.env.vercel'), `WAHA_PROXY_URL=https://${host}\nWAHA_WEBHOOK_SECRET=${hmac}\n`, { mode: 0o600, flag: 'wx' });
  writeFileSync(resolve(target, 'tenants.json'), JSON.stringify(tenantTable, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  writeFileSync(resolve(target, 'tenant-keys.json'), JSON.stringify(keys, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  for (const file of ['compose.yml', 'Caddyfile', 'Dockerfile.relay', 'proxy.mjs', 'server.mjs', 'tenancy.mjs']) copyFileSync(resolve(root, 'infra/whatsapp', file), resolve(target, file));
  writeFileSync(resolve(target, 'binding.json'), JSON.stringify({ origin: 'https://' + host, tenants: plan.tenants, supabaseProjectRef: plan.supabaseProjectRef, vercelProjectId: plan.vercelProjectId }, null, 2));
  console.log(resolve(target, 'tenants.json'));
  console.log(resolve(target, 'tenant-keys.json'));
}

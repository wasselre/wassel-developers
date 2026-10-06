import { randomBytes, createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGatewayPlan } from './plan.mjs';
export function gatewayHost(ip) {
  if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip) || ip.split('.').some(n => +n > 255) || /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(ip)) throw new Error('A verified external Alkhoyool VM address is required');
  return 'alkhoyool-' + ip.replaceAll('.', '-') + '.sslip.io';
}
export function privateBundleDirectory(root, output) {
  if (!output || !isAbsolute(output)) throw new Error('Provide an absolute private bundle directory outside the checkout');
  const target = resolve(output);
  const rel = relative(root, target);
  if (!rel || (!rel.startsWith('..') && !isAbsolute(rel))) throw new Error('Keep gateway secrets outside the source checkout');
  return target;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ip = process.argv[2]; const host = gatewayHost(ip);
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const target = privateBundleDirectory(root, process.argv[3]);
  if (existsSync(resolve(target, '.env.gateway'))) throw new Error('Existing keys must be preserved; use a reviewed rotation');
  mkdirSync(target, { recursive: true });
  const plan = buildGatewayPlan();
  const apiKey = randomBytes(32).toString('hex');
  const proxyKey = randomBytes(32).toString('hex');
  const hmac = randomBytes(32).toString('hex');
  const env = {
    ALK_WAHA_IMAGE: plan.images.waha, ALK_CADDY_IMAGE: plan.images.caddy, ALK_NODE_IMAGE: plan.images.node,
    ALK_WHATSAPP_HOST: host, ALK_WAHA_API_KEY: apiKey,
    ALK_WAHA_API_KEY_HASH: 'sha512:' + createHash('sha512').update(apiKey).digest('hex'),
    ALK_WHATSAPP_PROXY_SECRET: proxyKey,
  };
  writeFileSync(resolve(target, '.env.gateway'), Object.entries(env).map(([key, val]) => key + '=' + val).join('\n') + '\n', { mode: 0o600, flag: 'wx' });
  // Vercel receives only the relay key, HMAC and existing deployment access key.
  writeFileSync(resolve(target, '.env.vercel'), `WAHA_PROXY_URL=https://${host}\nALK_WHATSAPP_PROXY_SECRET=${proxyKey}\nWAHA_WEBHOOK_SECRET=${hmac}\nAPP_URL=https://alkhoyool-os-wassel1.vercel.app\n`, { mode: 0o600, flag: 'wx' });
  for (const file of ['compose.yml', 'Caddyfile', 'Dockerfile.relay', 'proxy.mjs', 'server.mjs']) copyFileSync(resolve(root, 'infra/whatsapp', file), resolve(target, file));
  // No secrets printed or copied into metadata/configuration tracked by Git.
  writeFileSync(resolve(target, 'binding.json'), JSON.stringify({ origin: 'https://' + host, session: plan.session, expectedPhone: plan.expectedPhone, supabaseProjectRef: plan.supabaseProjectRef, vercelProjectId: plan.vercelProjectId }, null, 2));
  console.log('Independent gateway bundle prepared outside the checkout. Add the existing Alkhoyool deployment bypass to .env.vercel using a private server-side operation before linking.');
}

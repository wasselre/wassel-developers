#!/usr/bin/env node
/**
 * Copies one company's existing WhatsApp line-service key (the value behind its APP_WHATSAPP_LINE_SERVICE_KEY,
 * kept in the fleet secret store as `whatsappLineServiceKey`) into wd-control's Vault as `line_service/<slug>`,
 * where the official sign-up exchange service (control/supabase/functions/cloud-signup) reads it.
 * It never makes a new key: a new value would break that company's line orders and callbacks. It never prints
 * the value. Dry-run by default; --apply also needs FLEET_ALLOW_PROVIDER_WRITES=1 and FLEET_CONTROL_REF.
 * Owner-run on approval day (docs/whatsapp/official-platform.md, "Approval day"); not run by the build.
 *
 * node scripts/fleet/whatsapp-signup-key.mjs --slug <slug> [--apply]
 */
import { pathToFileURL } from 'node:url';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const KEY = /^[a-f0-9]{64}$/i;

function option(args, name) {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`--${name} needs a value.`);
  return value;
}

export const vaultName = (slug) => `line_service/${slug}`;

export async function main(args = process.argv.slice(2), deps = {}) {
  const slug = option(args, 'slug');
  if (!slug || !SLUG.test(slug)) throw new Error('Pass --slug <company slug>.');
  const apply = args.includes('--apply');
  const env = deps.env ?? process.env;
  const log = deps.log ?? console.log;
  if (apply && env.FLEET_ALLOW_PROVIDER_WRITES !== '1') throw new Error('--apply requires FLEET_ALLOW_PROVIDER_WRITES=1.');

  const readSecrets = deps.readSecrets ?? (async (name) => (await import('./lib/secrets.mjs')).readCompanySecretsAsync(name));
  const saved = await readSecrets(slug);
  const key = saved?.whatsappLineServiceKey;
  if (!KEY.test(key ?? '')) {
    throw new Error(`${slug} has no WhatsApp line-service key in the fleet secret store. Do not make one here: set it up with the company's WhatsApp onboarding step first, so the deployment and the store hold the same value.`);
  }
  if (!apply) {
    log(`Dry run: would write ${vaultName(slug)} in wd-control's Vault from the fleet secret store (value not shown). Add --apply to write it.`);
    return { slug, name: vaultName(slug), applied: false };
  }
  const run = deps.run ?? await (async () => {
    const { controlRunner } = await import('./lib/registry.mjs');
    return controlRunner({ env });
  })();
  const { literal } = deps.literal ? { literal: deps.literal } : await import('./lib/registry.mjs');
  await run(`SELECT control_private.secret_set(${literal(vaultName(slug))}, ${literal(key)})`);
  log(`Wrote ${vaultName(slug)} in wd-control's Vault (value not shown). Run the readiness check: the exchange service row should say the key is accepted.`);
  return { slug, name: vaultName(slug), applied: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Stopped: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  });
}

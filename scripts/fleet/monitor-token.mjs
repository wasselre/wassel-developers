#!/usr/bin/env node
/**
 * Replaces one company's random monitor token in the control Vault and its SHA-256 hash in the
 * company's own Vault. Dry-run writes nothing; --apply requires FLEET_ALLOW_PROVIDER_WRITES=1.
 *
 * node scripts/fleet/monitor-token.mjs --slug <slug> [--apply]
 */
import { pathToFileURL } from 'node:url';
import { provisionMonitorToken } from './lib/monitor.mjs';
import { readRegistry } from './lib/registry.mjs';

function option(args, name) {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`--${name} needs a value.`);
  return value;
}

export async function main(args = process.argv.slice(2), deps = {}) {
  const slug = option(args, 'slug');
  if (!slug) throw new Error('Pass --slug <slug>.');
  const apply = args.includes('--apply');
  const env = deps.env ?? process.env;
  if (apply && env.FLEET_ALLOW_PROVIDER_WRITES !== '1') {
    throw new Error('--apply requires FLEET_ALLOW_PROVIDER_WRITES=1.');
  }
  const registry = deps.registry ?? await readRegistry({
    source: 'file', file: deps.file ?? 'fleet/companies.json', allowFileFallback: false,
  });
  return provisionMonitorToken({
    slug,
    registry,
    apply,
    env,
    random: deps.random,
    writeControl: deps.writeControl,
    writeCompany: deps.writeCompany,
    log: deps.log ?? console.log,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Stopped: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  });
}

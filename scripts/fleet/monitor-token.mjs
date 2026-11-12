#!/usr/bin/env node
/**
 * Replaces one company's random monitor token in control or a private file and its SHA-256 hash in
 * the company's Vault. Dry-run writes nothing; --apply requires FLEET_ALLOW_PROVIDER_WRITES=1.
 *
 * node scripts/fleet/monitor-token.mjs --slug <slug> [--registry file|control] [--apply] [--verify]
 * node scripts/fleet/monitor-token.mjs --slug <test-slug> --emit-hash-sql --token-out <file>
 */
import { pathToFileURL } from 'node:url';
import { provisionMonitorToken } from './lib/monitor.mjs';
import { controlRunner, readRegistry, registrySource } from './lib/registry.mjs';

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
  const log = deps.log ?? console.log;
  if (apply && env.FLEET_ALLOW_PROVIDER_WRITES !== '1') {
    throw new Error('--apply requires FLEET_ALLOW_PROVIDER_WRITES=1.');
  }
  const file = deps.file ?? 'fleet/companies.json';
  const source = option(args, 'registry') ?? registrySource(env);
  if (!['file', 'control'].includes(source)) throw new Error('--registry is file or control.');
  const registry = deps.registry ?? await (deps.readRegistry ?? readRegistry)({
    source,
    file,
    run: source === 'control' ? (deps.registryRun ?? controlRunner({ env, file })) : undefined,
    allowFileFallback: false,
    log,
  });
  return provisionMonitorToken({
    slug,
    registry,
    apply,
    emitHashSql: args.includes('--emit-hash-sql'),
    verify: args.includes('--verify'),
    tokenOut: option(args, 'token-out'),
    env,
    random: deps.random,
    writeControl: deps.writeControl,
    writeCompany: deps.writeCompany,
    writeToken: deps.writeToken,
    fetchImpl: deps.fetchImpl,
    log,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Stopped: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  });
}

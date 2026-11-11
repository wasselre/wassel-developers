#!/usr/bin/env node
/**
 * Shows or rolls back to an earlier Vercel production deployment for one company. Dry-run is the
 * default; --apply requires FLEET_ALLOW_PROVIDER_WRITES=1. Databases never roll backwards.
 * An applied rollback writes an event and decision. It closes the release only when that release
 * is stopped or in waves and holds this company's wave deployment; an unrelated release keeps its stage.
 *
 * node scripts/fleet/rollback.mjs --slug <slug> [--to <deploymentId>] [--apply]
 */
import { productionDeployments, rollbackCode } from './lib/deploy.mjs';
import { recordsFor } from './lib/release.mjs';
import { readRegistry } from './lib/registry.mjs';

const args = process.argv.slice(2);
function option(name) {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? undefined : args[index + 1];
}

/** The rollback operation with all records and provider calls injected for a safe dry-run. */
export async function rollback(deps, { slug, to, apply = false }) {
  const company = deps.registry?.companies?.[slug];
  if (!company) throw new Error(`No company ${slug} in the fleet registry.`);
  if (apply && (deps.env ?? process.env).FLEET_ALLOW_PROVIDER_WRITES !== '1') {
    throw new Error('--apply requires FLEET_ALLOW_PROVIDER_WRITES=1.');
  }
  const record = await deps.records.latest();
  if (apply && !record) throw new Error('No release record exists for recording an applied rollback.');
  const stored = record?.companies?.[slug]?.waves ?? {};
  let current = stored.deploymentId ?? null;
  let previous = stored.previousDeploymentId ?? null;
  if (apply && (!current || !previous)) {
    const deployments = await (deps.listDeployments ?? productionDeployments)(company);
    const ids = deployments.map((deployment) => typeof deployment === 'string' ? deployment : deployment.uid);
    current = current ?? ids[0] ?? null;
    previous = previous ?? ids.find((id) => id && id !== current) ?? null;
  }
  const target = to ?? previous;
  deps.log(`Company: ${slug}`);
  deps.log(`Current production deployment: ${current ?? 'not in the release record'}`);
  deps.log(`Previous production deployment: ${previous ?? 'not in the release record'}`);
  deps.log('The database is never rolled back; use a forward-fix migration for database changes.');
  if (!apply) {
    deps.log(target ? `DRY-RUN: would roll back to ${target}. Add --apply to change production.` : 'DRY-RUN: no earlier deployment selected; provider history is read only with --apply.');
    return { changed: false, current, previous, target };
  }
  if (!target) throw new Error('No earlier deployment is known; pass --to <deploymentId>.');
  await (deps.rollbackCode ?? rollbackCode)(company, target);
  const at = (deps.now ?? (() => new Date()))().toISOString();
  record.decisions ??= [];
  record.events ??= [];
  record.decisions.push({
    at,
    by: deps.who ?? process.env.GITHUB_ACTOR ?? 'unknown',
    kind: 'rollback',
    text: `Rolled back ${slug} code from ${current ?? 'an unknown deployment'} to ${target}; the database was not rolled back.`,
  });
  record.events.push({ at, company: slug, kind: 'rollback', what: `rolled back ${slug} code to ${target}` });
  if (['waves', 'stopped'].includes(record.stage) && stored.deploymentId) {
    record.stage = 'closed';
    record.closedAt = at;
  }
  await deps.records.save(record);
  deps.log(`Rolled back ${slug} to ${target}. Verify /api/version and the sign-in page.`);
  return { changed: true, current, previous, target };
}

async function main() {
  const slug = option('slug');
  if (!slug) throw new Error('Pass --slug <slug>.');
  const source = option('registry');
  if (source && !['file', 'control'].includes(source)) throw new Error('--registry is file or control.');
  const apply = args.includes('--apply');
  const registry = await readRegistry({ source, allowFileFallback: !apply });
  const result = await rollback({
    registry,
    records: recordsFor(),
    log: console.log,
    who: process.env.GITHUB_ACTOR || undefined,
  }, { slug, to: option('to'), apply });
  return result;
}

if (process.argv[1]?.endsWith('rollback.mjs')) {
  main().catch((error) => {
    console.error(`Stopped: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}

#!/usr/bin/env node
/**
 * Creates or removes one company's sleeping combined AI worker, to the contract in
 * infra/ai-worker/README.md. Dry-run is the default and calls no provider; --apply also needs
 * FLEET_ALLOW_PROVIDER_WRITES=1. Secrets go to Fly only on stdin and are never printed.
 *
 * node scripts/fleet/ai-worker.mjs --company <slug> --deploy [--rotate-secret] [--image ref] [--apply]
 * node scripts/fleet/ai-worker.mjs --company <slug> --destroy [--apply --confirm wd-<slug>-ai]
 * A dry run takes the plan's lanes from --lanes fileAi,studioDesigner (lane keys), or else assumes every
 * switched-on lane is in the plan; an apply always reads the company's plan.
 * Optional fixtures/overrides: --registry <json> --template <fly.toml> --org <org>. --slug = --company.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_WORKER_TEMPLATE,
  SHARED_KEY_NAMES,
  WORKER_IGNOREFILE,
  assertBuildIgnore,
  WORKER_LANES,
  assertWorkerTemplate,
  missingLaneKeys,
  workerAppName,
  clearWorkerVaultSql,
  expectedLanes,
  lanesSwitchedOn,
  planDeploy,
  planDestroy,
  renderFlyToml,
  runPlan,
  workerUrl,
} from './lib/workers.mjs';
import { join } from 'node:path';
import { REPOSITORY_ROOT, deployWorker, destroyWorker } from './lib/deploy.mjs';

const args = process.argv.slice(2);

function option(name) {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`--${name} needs a value.`);
  return value;
}

function companyFrom(registry, slug, source) {
  const entries = Array.isArray(registry) ? registry : Object.values(registry?.companies ?? registry ?? {});
  const company = entries.find((entry) => entry?.slug === slug);
  if (!company) throw new Error(`No company ${slug} in ${source}.`);
  return company;
}

async function readCompany(slug, registryPath) {
  let readRegistry;
  try {
    ({ readRegistry } = await import('./lib/registry.mjs'));
  } catch {
    // The registry helper belongs to another fleet task; the JSON registry is the compatible fallback.
  }
  if (typeof readRegistry === 'function') {
    const registry = await readRegistry({
      file: registryPath ?? 'fleet/companies.json',
      ...(registryPath ? { source: 'file' } : {}),
    });
    return companyFrom(registry, slug, registryPath ?? 'the fleet registry');
  }
  const path = registryPath ?? 'fleet/companies.json';
  return companyFrom(JSON.parse(readFileSync(path, 'utf8')), slug, path);
}

const git = (...gitArgs) => execFileSync('git', gitArgs, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const headSha = () => { try { return git('rev-parse', 'HEAD'); } catch { return null; } };

/** The dry run: what an apply would do, with no provider call and no secret. */
function dryRun({ company, destroy, image, org }) {
  const log = console.log;
  if (destroy) {
    log(`DRY-RUN clear ${company.slug}'s vault pair: ${clearWorkerVaultSql()}`);
    return runPlan(planDestroy({ company }), { dryRun: true, log })
      .then(() => log('DRY-RUN check public.ai_worker_wake_status() reports configured: false'));
  }
  const switchedOn = lanesSwitchedOn();
  const given = option('lanes');
  let inPlan;
  if (given === undefined) {
    inPlan = Object.fromEntries(switchedOn.map((lane) => [lane.feature, true]));
    log('DRY-RUN the plan is not read in a dry run; every switched-on lane is assumed to be in it (pass --lanes to choose).');
  } else {
    const keys = given.split(',').map((key) => key.trim()).filter(Boolean);
    const unknown = keys.filter((key) => !WORKER_LANES.some((lane) => lane.key === key));
    if (unknown.length) throw new Error(`Unknown lane: ${unknown.join(', ')}. Lanes: ${WORKER_LANES.map((lane) => lane.key).join(', ')}.`);
    inPlan = Object.fromEntries(WORKER_LANES.filter((lane) => keys.includes(lane.key)).map((lane) => [lane.feature, true]));
  }
  const expected = expectedLanes({ switchedOn, inPlan });
  const steps = planDeploy({ company, lanesOn: expected.start, image, org, sha: image ? null : headSha() });
  if (steps[0].kind === 'skip') return runPlan(steps, { dryRun: true, log });
  const templatePath = option('template') ?? DEFAULT_WORKER_TEMPLATE;
  assertWorkerTemplate(templatePath);
  renderFlyToml(readFileSync(templatePath, 'utf8'), { slug: company.slug, region: company.flyRegion ?? 'bom' });
  steps.find((step) => step.kind === 'deploy_image').detail.config = `infra/ai-worker/.fleet-${company.slug}-<random>.toml`;
  const shared = SHARED_KEY_NAMES.filter((name) => process.env[name]?.trim());
  const secretNames = ['APP_PROJECT_REF', 'APP_ORIGIN', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'AI_WORKER_SECRET', ...shared];
  steps.find((step) => step.kind === 'set_secrets').detail.secrets = Object.fromEntries(secretNames.map((name) => [name, 'dry-run']));
  log(`DRY-RUN app secrets (names only): ${secretNames.join(', ')}`);
  const missing = missingLaneKeys(expected.start);
  if (missing.length) log(`DRY-RUN an apply would stop before any change: provider keys missing in this shell: ${missing.join('; ')}`);
  if (!image) {
    try { assertBuildIgnore(join(REPOSITORY_ROOT, WORKER_IGNOREFILE)); }
    catch (error) { log(`DRY-RUN an apply would stop before any change: ${error.message}`); }
  }
  log(`DRY-RUN lanes to start: ${expected.start.join(', ')}${expected.notInPlan.length ? `; refused as not in the plan: ${expected.notInPlan.join(', ')}` : ''}`);
  log(`DRY-RUN AI_WORKER_SECRET: ${args.includes('--rotate-secret') ? 'a new one' : 'the stored one, or a new one if none'}; written to the app and to the vault pair with ai_worker_url ${workerUrl(company.slug)}`);
  return runPlan(steps, { dryRun: true, log }).then(() => {
    log(`DRY-RUN POST ${workerUrl(company.slug)}/wake expects 202, then GET /health expects lanes ${expected.start.join(', ')}`);
    if (expected.fileTagging) log('DRY-RUN after /health passes: switch file_enrichment_settings.is_enabled on');
  });
}

async function main() {
  const deploy = args.includes('--deploy');
  const destroy = args.includes('--destroy');
  const slug = option('company') ?? option('slug');
  if (!slug || deploy === destroy) throw new Error('Pass --company <slug> and exactly one of --deploy or --destroy.');
  const apply = args.includes('--apply');
  if (apply && process.env.FLEET_ALLOW_PROVIDER_WRITES !== '1') {
    throw new Error('provider writes are off tonight; --apply requires FLEET_ALLOW_PROVIDER_WRITES=1 after a reviewed capability change.');
  }
  const company = await readCompany(slug, option('registry'));
  const image = option('image');
  const org = option('org') ?? process.env.FLEET_FLY_ORG ?? 'wassel';
  if (!apply) {
    await dryRun({ company, destroy, image, org });
    return;
  }
  if (option('lanes') !== undefined) throw new Error('--lanes is for a dry run only; an apply reads the company\'s plan.');
  if (destroy) {
    // Destroying an app is an owner decision each time (docs/fleet/providers/fly.md): the operator types its name.
    if (option('confirm') !== workerAppName(slug)) throw new Error(`--destroy --apply needs --confirm ${workerAppName(slug)}.`);
    const result = await destroyWorker({ ...company, flyOrg: company.flyOrg ?? org }, { log: console.log });
    console.log(`Destroyed ${result.destroyed}; the company's wake is no longer configured.`);
    return;
  }
  // Without --image the worker is built from this checkout; deployWorker refuses local changes.
  const result = await deployWorker({ ...company, flyOrg: company.flyOrg ?? org }, image, {
    sha: git('rev-parse', 'HEAD'),
    rotateSecret: args.includes('--rotate-secret'),
    templatePath: option('template') ?? DEFAULT_WORKER_TEMPLATE,
    log: console.log,
  });
  if (result.skipped) console.log(`SKIP ${result.skipped}`);
  else console.log(`Deployed wd-${slug}-ai${result.sha ? ` at ${result.sha}` : ` from ${result.image}`}: lanes ${result.lanes.join(', ')}; secret ${result.secret}; wake 202 and /health match.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

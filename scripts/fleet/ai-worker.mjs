#!/usr/bin/env node
/**
 * Shows or applies the Fly plan for one company's sleeping combined AI worker. Lanes are explicit
 * until edition entitlements are wired. Dry-run is the default; --apply also needs
 * FLEET_ALLOW_PROVIDER_WRITES=1. Secrets come from the environment and go to Fly only on stdin.
 *
 * node scripts/fleet/ai-worker.mjs --slug <slug> --deploy [--lanes fileAi,transcription] [--image ref]
 * node scripts/fleet/ai-worker.mjs --slug <slug> --destroy
 * Optional fixtures/overrides: --registry <json> --template <fly.toml> --org <org>.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_WORKER_TEMPLATE,
  planDeploy,
  planDestroy,
  renderFlyToml,
  runPlan,
  workerSecrets,
  assertWorkerTemplate,
} from './lib/workers.mjs';
import { ensureWorkerSecret } from './lib/deploy.mjs';
import { fetchStorageServiceKey } from './lib/outsideBackup.mjs';
import { api } from './lib/supabase.mjs';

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

function exec(cmd, commandArgs, { input }) {
  execFileSync(cmd, commandArgs, {
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'inherit'],
  });
}

async function main() {
  const deploy = args.includes('--deploy');
  const destroy = args.includes('--destroy');
  const slug = option('slug');
  if (!slug || deploy === destroy) throw new Error('Pass --slug <slug> and exactly one of --deploy or --destroy.');
  const apply = args.includes('--apply');
  if (apply && process.env.FLEET_ALLOW_PROVIDER_WRITES !== '1') {
    throw new Error('provider writes are off tonight; --apply requires FLEET_ALLOW_PROVIDER_WRITES=1 after a reviewed capability change.');
  }

  const company = await readCompany(slug, option('registry'));
  let temporaryDirectory;
  try {
    let steps;
    if (destroy) {
      steps = planDestroy({ company });
    } else {
      const lanesOn = (option('lanes') ?? '').split(',').map((lane) => lane.trim()).filter(Boolean);
      steps = planDeploy({
        company,
        lanesOn,
        image: option('image'),
        org: option('org') ?? process.env.FLEET_FLY_ORG ?? 'wassel',
      });
      if (steps[0].kind !== 'skip') {
        const templatePath = option('template') ?? DEFAULT_WORKER_TEMPLATE;
        assertWorkerTemplate(templatePath);
        const rendered = renderFlyToml(readFileSync(templatePath, 'utf8'), { slug, region: company.flyRegion ?? 'bom' });
        temporaryDirectory = mkdtempSync(join(tmpdir(), 'fleet-ai-worker-'));
        const renderedPath = join(temporaryDirectory, 'fly.toml');
        writeFileSync(renderedPath, rendered);
        steps.find((step) => step.kind === 'deploy_image').detail.config = renderedPath;

        // The company's own secret (made once and written to its vault on a real apply); never the environment.
        const workerSecret = apply ? (await ensureWorkerSecret(company)).secret : 'dry-run-placeholder';
        // The service key is read from the Management API only for a real apply; a dry run never asks.
        const serviceRoleKey = apply
          ? await fetchStorageServiceKey(company, { apiImpl: api })
          : 'dry-run-placeholder';
        const secrets = workerSecrets({
          slug,
          ref: company.ref,
          origin: company.origin,
          workerSecret,
          serviceRoleKey,
          env: process.env,
        }, company);
        steps.find((step) => step.kind === 'set_secrets').detail.secrets = secrets;
      }
    }
    await runPlan(steps, { exec, dryRun: !apply });
  } finally {
    if (temporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

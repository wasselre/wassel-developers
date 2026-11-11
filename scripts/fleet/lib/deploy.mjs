/**
 * Real provider adapters for an owner-run wave release. Every write requires
 * FLEET_ALLOW_PROVIDER_WRITES=1; callers and tests inject fetch, API and command functions.
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { api } from './supabase.mjs';
import { readCompanySecrets } from './secrets.mjs';
import { DEFAULT_WORKER_TEMPLATE, planDeploy, renderFlyToml, runPlan, workerSecrets } from './workers.mjs';

function allowWrites(env) {
  if (env.FLEET_ALLOW_PROVIDER_WRITES !== '1') {
    throw new Error('provider writes are off; set FLEET_ALLOW_PROVIDER_WRITES=1 only for an owner-run release.');
  }
}

function command(file, args, { input, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { input, env, encoding: 'utf8', shell: false, maxBuffer: 1 << 26 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${file} ${args[0] ?? ''} failed: ${String(stderr || error.message).slice(-1500)}`));
      else resolve({ stdout, stderr });
    });
  });
}

async function responseJson(response, action) {
  const text = await response.text();
  let body = text;
  try { body = JSON.parse(text); } catch { /* Deploy hooks can answer plain text. */ }
  if (!response.ok) throw new Error(`${action} answered ${response.status}: ${typeof body === 'string' ? body.slice(0, 500) : body?.error?.message ?? body?.message ?? 'provider error'}`);
  return body;
}

function scopeQuery(env) {
  const scope = env.FLEET_VERCEL_TEAM ?? env.FLEET_VERCEL_SCOPE;
  return scope ? `?teamId=${encodeURIComponent(scope)}` : '';
}

/** Recent production deployments, used only by an applied rollback that needs provider history. */
export async function productionDeployments(company, { fetchImpl = fetch, env = process.env } = {}) {
  allowWrites(env);
  if (!env.VERCEL_TOKEN) throw new Error('VERCEL_TOKEN is not set.');
  const separator = scopeQuery(env) ? '&' : '?';
  const url = `https://api.vercel.com/v6/deployments${scopeQuery(env)}${separator}projectId=${encodeURIComponent(company.hosting)}&target=production&limit=2`;
  const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${env.VERCEL_TOKEN}` } });
  const body = await responseJson(response, 'list Vercel deployments');
  return body?.deployments ?? body ?? [];
}

/**
 * Creates an exact-SHA production deployment through Vercel's REST API, preferring a per-project
 * deploy hook when its URL is already in the secret store. Before waves can be meaningful, the
 * owner must separately disable automatic production builds of release in Vercel's ignoreCommand;
 * that provider change is deliberately not made here.
 */
export async function deployCode(company, sha, { fetchImpl = fetch, env = process.env, readSecrets = readCompanySecrets } = {}) {
  allowWrites(env);
  if (!/^[0-9a-f]{40}$/i.test(sha ?? '')) throw new Error('deployCode needs a full commit SHA.');
  const secrets = await readSecrets(company.slug);
  const hook = secrets.vercelDeployHookUrl ?? secrets.vercelDeployHook ?? secrets.deployHookUrl;
  let response;
  if (hook) {
    response = await fetchImpl(hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sha }) });
  } else {
    if (!env.VERCEL_TOKEN) throw new Error('VERCEL_TOKEN is not set.');
    response = await fetchImpl(`https://api.vercel.com/v13/deployments${scopeQuery(env)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.VERCEL_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: company.hosting,
        project: company.hosting,
        target: 'production',
        gitSource: {
          type: 'github',
          org: env.FLEET_GITHUB_OWNER ?? 'wasselre',
          repo: env.FLEET_GITHUB_REPO ?? 'wassel-developers',
          ref: sha,
        },
      }),
    });
  }
  const body = await responseJson(response, `deploy ${company.slug}`);
  const id = body?.id ?? body?.uid ?? body?.deployment?.id ?? body?.deploymentId ?? body?.job?.id;
  if (!id) throw new Error(`Vercel returned no deployment id for ${company.slug}.`);
  return { id, url: body?.url ?? body?.deployment?.url ?? null };
}

/** Deploys each named Edge Function without a shell; the Supabase CLI reads its token from env. */
export async function deployFunctions(company, names, { exec = command, env = process.env } = {}) {
  allowWrites(env);
  for (const name of names) await exec('supabase', ['functions', 'deploy', name, '--project-ref', company.ref], { env });
  return names;
}

/** Returns function name to deployed version, never the Management API token or function bodies. */
export async function functionVersions(company, { apiImpl = api, env = process.env } = {}) {
  allowWrites(env);
  const body = await apiImpl(`/projects/${company.ref}/functions`);
  const functions = Array.isArray(body) ? body : body?.functions ?? [];
  return Object.fromEntries(functions.map((fn) => {
    const name = fn.name ?? fn.slug;
    const version = fn.version ?? fn.id;
    if (!name || version === undefined) throw new Error(`Function version response for ${company.slug} has no name or version.`);
    return [name, version];
  }));
}

/** Deploys the existing combined worker plan, including its sleeping-at-zero checks. */
export async function deployWorker(company, image, { exec = command, env = process.env, readSecrets = readCompanySecrets, templatePath = DEFAULT_WORKER_TEMPLATE } = {}) {
  allowWrites(env);
  const plan = planDeploy({ company, lanesOn: ['release'], image });
  const secrets = await readSecrets(company.slug);
  const wakeSecret = secrets.AI_WORKER_WAKE_SECRET ?? secrets.wakeSecret ?? env.AI_WORKER_WAKE_SECRET;
  const deployStep = plan.find((step) => step.kind === 'deploy_image');
  plan.find((step) => step.kind === 'set_secrets').detail.secrets = workerSecrets({
    slug: company.slug, ref: company.ref, origin: company.origin, wakeSecret, env,
  }, company);
  let temporaryDirectory;
  try {
    const rendered = renderFlyToml(readFileSync(templatePath, 'utf8'), { slug: company.slug, region: company.flyRegion ?? 'bom' });
    temporaryDirectory = mkdtempSync(join(tmpdir(), 'fleet-wave-worker-'));
    const config = join(temporaryDirectory, 'fly.toml');
    writeFileSync(config, rendered);
    deployStep.detail.config = config;
    await runPlan(plan, {
      exec: async (file, args, options = {}) => {
        try {
          return await exec(file, args, { ...options, env });
        } catch (error) {
          if (args[0] === 'apps' && args[1] === 'create' && /already exists|already taken/i.test(error?.message ?? '')) return null;
          throw error;
        }
      },
      dryRun: false,
      log: () => {},
    });
    return { image: deployStep.detail.image };
  } finally {
    if (temporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

/** Uses Vercel's supported CLI promote operation so rollback does not depend on a REST endpoint. */
export async function rollbackCode(company, deploymentId, { exec = command, env = process.env } = {}) {
  allowWrites(env);
  if (!deploymentId) throw new Error('A deployment id is required.');
  const scope = company.vercelScope ?? env.FLEET_VERCEL_SCOPE ?? env.FLEET_VERCEL_TEAM;
  if (!scope) throw new Error('FLEET_VERCEL_SCOPE is required for vercel promote.');
  await exec('vercel', ['promote', deploymentId, '--scope', scope, '--yes'], { env });
  return { deploymentId };
}

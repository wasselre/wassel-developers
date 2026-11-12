/**
 * Real provider adapters for an owner-run wave release. Every write requires
 * FLEET_ALLOW_PROVIDER_WRITES=1; callers and tests inject fetch, API and command functions.
 * Built to the published spec, not observed live.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { api } from './supabase.mjs';
import { readCompanySecretsAsync, writeCompanySecretsAsync } from './secrets.mjs';
import { fetchStorageServiceKey } from './outsideBackup.mjs';
import { runSql } from './supabase.mjs';
import {
  DEFAULT_WORKER_TEMPLATE, assertWorkerTemplate, newWorkerSecret, planDeploy, renderFlyToml, runPlan, workerSecrets, workerVaultSql,
} from './workers.mjs';

export const SUPABASE_REMOTE_FLAG = '--remote';
const DEFAULT_COMMAND_TIMEOUT_MS = 15 * 60_000;
const MAX_COMMAND_OUTPUT = 1 << 26;

function allowWrites(env) {
  if (env.FLEET_ALLOW_PROVIDER_WRITES !== '1') {
    throw new Error('provider writes are off; set FLEET_ALLOW_PROVIDER_WRITES=1 only for an owner-run release.');
  }
}

/** Runs without a shell, always closes stdin, bounds output and terminates a stuck child. */
export function command(file, args, { input, env = process.env, timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { env, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let tooLarge = false;
    let timer;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve({ stdout, stderr });
    };
    const failure = () => new Error(`${file} ${args[0] ?? ''} failed: ${String(stderr || 'command failed').slice(-1500)}`);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.length + stderr.length > MAX_COMMAND_OUTPUT) { tooLarge = true; child.kill('SIGTERM'); }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stdout.length + stderr.length > MAX_COMMAND_OUTPUT) { tooLarge = true; child.kill('SIGTERM'); }
    });
    child.once('error', (error) => finish(new Error(`${file} ${args[0] ?? ''} failed: ${error.message}`)));
    child.once('close', (code) => {
      if (timedOut) finish(new Error(`${file} ${args[0] ?? ''} timed out after ${timeoutMs} ms.`));
      else if (tooLarge) finish(new Error(`${file} ${args[0] ?? ''} produced too much output.`));
      else if (code === 0) finish();
      else finish(failure());
    });
    timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, timeoutMs);
    child.stdin.on('error', (error) => {
      if (error.code !== 'EPIPE') finish(new Error(`${file} ${args[0] ?? ''} stdin failed: ${error.message}`));
    });
    child.stdin.end(input);
  });
}

async function responseJson(response, action) {
  const text = await response.text();
  let body = text;
  try { body = JSON.parse(text); } catch { /* Some provider errors are plain text. */ }
  if (!response.ok) throw new Error(`${action} answered ${response.status}: ${typeof body === 'string' ? body.slice(0, 500) : body?.error?.message ?? 'provider error'}`);
  return body;
}

function scopeQuery(env) {
  const scope = env.FLEET_VERCEL_TEAM ?? env.FLEET_VERCEL_SCOPE;
  return scope ? `?teamId=${encodeURIComponent(scope)}` : '';
}

/** Recent ready production deployments, newest first, through the documented list endpoint. */
export async function productionDeployments(company, { fetchImpl = fetch, env = process.env, limit = 2 } = {}) {
  allowWrites(env);
  if (!env.VERCEL_TOKEN) throw new Error('VERCEL_TOKEN is not set.');
  const separator = scopeQuery(env) ? '&' : '?';
  const url = `https://api.vercel.com/v7/deployments${scopeQuery(env)}${separator}projectId=${encodeURIComponent(company.hosting)}&target=production&state=READY&limit=${limit}`;
  const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${env.VERCEL_TOKEN}` } });
  const body = await responseJson(response, 'list Vercel deployments');
  return body?.deployments ?? [];
}

/**
 * Creates an exact-SHA production deployment from main through Vercel's REST API. The current
 * production id is reported and saved by the callback before the create request begins.
 */
export async function deployCode(company, sha, {
  fetchImpl = fetch, env = process.env, onPreviousDeployment,
} = {}) {
  allowWrites(env);
  if (!/^[0-9a-f]{40}$/i.test(sha ?? '')) throw new Error('deployCode needs a full commit SHA.');
  const current = await productionDeployments(company, { fetchImpl, env, limit: 1 });
  const previousDeploymentId = current[0]?.uid ?? null;
  await onPreviousDeployment?.(previousDeploymentId);
  const response = await fetchImpl(`https://api.vercel.com/v13/deployments${scopeQuery(env)}`, {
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
        ref: 'main',
        sha,
      },
    }),
  });
  const body = await responseJson(response, `deploy ${company.slug}`);
  if (!body?.id) throw new Error(`Vercel returned no deployment id for ${company.slug}.`);
  return { id: body.id, url: body.url ?? null, previousDeploymentId };
}

/** Deploys each named Edge Function without a shell; CLI v3 uses the documented remote flag. */
export async function deployFunctions(company, names, { exec = command, env = process.env } = {}) {
  allowWrites(env);
  for (const name of names) await exec('supabase', ['functions', 'deploy', name, `${SUPABASE_REMOTE_FLAG}=${company.ref}`], { env });
  return names;
}

/** Returns function name to updated_at and optional ezbr_sha256; version is never a change check. */
export async function functionVersions(company, { apiImpl = api, env = process.env } = {}) {
  allowWrites(env);
  const body = await apiImpl(`/projects/${company.ref}/functions`);
  if (!Array.isArray(body)) throw new Error(`Function response for ${company.slug} is not the documented array.`);
  return Object.fromEntries(body.map((fn) => {
    const name = fn.slug ?? fn.name;
    if (!name) throw new Error(`Function response for ${company.slug} has no slug or name.`);
    return [name, {
      name: fn.name ?? name,
      slug: name,
      updatedAt: fn.updated_at ?? null,
      hash: fn.ezbr_sha256 ?? null,
    }];
  }));
}

/** Deploys the existing combined worker plan, including its sleeping-at-zero checks. */
/**
 * The company's own worker secret: reused when stored, otherwise made once, stored in the fleet secret
 * store and written with the worker address into that company's Vault, so its wake trigger and its
 * worker agree. Never taken from the operator's environment, so no two companies share one (BW6-2).
 */
export async function ensureWorkerSecret(company, {
  readSecrets = readCompanySecretsAsync, writeSecrets = writeCompanySecretsAsync,
  runCompanySql = (target, sql) => runSql(target.ref, sql), random,
} = {}) {
  const stored = await readSecrets(company.slug);
  const existing = stored.AI_WORKER_SECRET ?? stored.AI_WORKER_WAKE_SECRET;
  const secret = existing ?? newWorkerSecret(random);
  if (!existing || !stored.AI_WORKER_SECRET) await writeSecrets(company.slug, { AI_WORKER_SECRET: secret });
  // The vault pair is written on every deploy (the statement creates or updates), so a write that failed
  // once, or a secret stored under the old name, is repaired by the next deploy (BW6-5).
  try { await runCompanySql(company, workerVaultSql({ slug: company.slug, secret })); }
  catch { throw new Error(`Could not store the worker secret in ${company.slug}'s vault; provider detail redacted.`); }
  return { secret, created: !existing };
}

export async function deployWorker(company, image, {
  exec = command, env = process.env, readSecrets = readCompanySecretsAsync, writeSecrets = writeCompanySecretsAsync,
  runCompanySql, templatePath = DEFAULT_WORKER_TEMPLATE, templateExists,
  fetchServiceKey = (target) => fetchStorageServiceKey(target, { apiImpl: api }),
} = {}) {
  allowWrites(env);
  assertWorkerTemplate(templatePath, templateExists);
  const plan = planDeploy({ company, lanesOn: ['release'], image });
  const { secret: workerSecret } = await ensureWorkerSecret(company, { readSecrets, writeSecrets, runCompanySql });
  // The service key can be read again from the Management API, so it is fetched here and never stored.
  const serviceRoleKey = await fetchServiceKey(company);
  const deployStep = plan.find((step) => step.kind === 'deploy_image');
  plan.find((step) => step.kind === 'set_secrets').detail.secrets = workerSecrets({
    slug: company.slug, ref: company.ref, origin: company.origin, workerSecret, serviceRoleKey, env,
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

/**
 * Reads one deployment's state (docs/fleet/providers/vercel.md (c)): `readyState` and, once READY,
 * `readySubstate` (STAGED: never served production traffic; ROLLING; PROMOTED). Read-only, so it
 * needs no write switch. A READY deployment that stays STAGED is what a project shows after a
 * rollback, when production domains stop moving to new deployments until one is promoted.
 */
export async function deploymentState(company, deploymentId, { fetchImpl = fetch, env = process.env } = {}) {
  if (!deploymentId) throw new Error('A deployment id is required.');
  if (!env.VERCEL_TOKEN) throw new Error('VERCEL_TOKEN is not set.');
  const response = await fetchImpl(
    `https://api.vercel.com/v13/deployments/${encodeURIComponent(deploymentId)}${scopeQuery(env)}`,
    { method: 'GET', headers: { Authorization: `Bearer ${env.VERCEL_TOKEN}` } },
  );
  const body = await responseJson(response, `read deployment of ${company.slug}`);
  return { readyState: body?.readyState ?? null, readySubstate: body?.readySubstate ?? null };
}

/** Re-enables production alias assignment after a rollback through the documented promote endpoint. */
export async function promoteCode(company, deploymentId, { fetchImpl = fetch, env = process.env } = {}) {
  allowWrites(env);
  if (!deploymentId) throw new Error('A deployment id is required.');
  if (!env.VERCEL_TOKEN) throw new Error('VERCEL_TOKEN is not set.');
  const projectId = company.hosting;
  if (!projectId) throw new Error(`Company ${company.slug} has no Vercel project id or name.`);
  const response = await fetchImpl(
    `https://api.vercel.com/v10/projects/${encodeURIComponent(projectId)}/promote/${encodeURIComponent(deploymentId)}${scopeQuery(env)}`,
    { method: 'POST', headers: { Authorization: `Bearer ${env.VERCEL_TOKEN}` } },
  );
  await responseJson(response, `promote ${company.slug}`);
  return { deploymentId };
}

/** Uses Vercel's documented rollback endpoint; promote is not a rollback substitute. */
export async function rollbackCode(company, deploymentId, { fetchImpl = fetch, env = process.env } = {}) {
  allowWrites(env);
  if (!deploymentId) throw new Error('A deployment id is required.');
  if (!env.VERCEL_TOKEN) throw new Error('VERCEL_TOKEN is not set.');
  const projectId = company.hosting;
  if (!projectId) throw new Error(`Company ${company.slug} has no Vercel project id or name.`);
  const response = await fetchImpl(
    `https://api.vercel.com/v1/projects/${encodeURIComponent(projectId)}/rollback/${encodeURIComponent(deploymentId)}${scopeQuery(env)}`,
    { method: 'POST', headers: { Authorization: `Bearer ${env.VERCEL_TOKEN}` } },
  );
  await responseJson(response, `roll back ${company.slug}`);
  return { deploymentId };
}

/**
 * Plans one sleeping combined AI worker per company. Provider commands are injectable and dry-run
 * by default; secrets travel to `fly secrets import` on stdin and are never written to the log.
 */
// Shared provider keys (owner decision D14); the worker reads either Anthropic name.
import { existsSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { literal } from './registry.mjs';
import { hostedOrigin } from './supabase.mjs';

export const SHARED_KEY_NAMES = ['APP_ANTHROPIC_API_KEY', 'ANTHROPIC_API_KEY', 'FAL_KEY', 'ELEVENLABS_API_KEY'];
export const DEFAULT_WORKER_TEMPLATE = 'infra/ai-worker/fly.toml';
export const WORKER_DOCKERFILE = 'infra/ai-worker/Dockerfile';

/**
 * The combined worker's lanes as worker/src/aiWorker/lanes.ts declares them (key, the plan feature
 * it needs, its own config file). A test keeps this list equal to lanes.ts.
 */
const ANTHROPIC_NAMES = Object.freeze(['APP_ANTHROPIC_API_KEY', 'ANTHROPIC_API_KEY']);
export const WORKER_LANES = Object.freeze([
  { key: 'fileAi', feature: 'file_tagging', config: 'file-ai.json', providerKeys: [ANTHROPIC_NAMES, ['FAL_KEY']] },
  { key: 'transcription', feature: 'transcription', config: 'transcription.json', providerKeys: [['ELEVENLABS_API_KEY']] },
  { key: 'studioDesigner', feature: 'image_design', config: 'studio-designer.json', providerKeys: [ANTHROPIC_NAMES] },
  { key: 'brochures', feature: 'brochure_design', config: 'studio-brochures.json', providerKeys: [ANTHROPIC_NAMES] },
  { key: 'writerBackup', feature: 'studio_writer', config: 'studio-writer.json', providerKeys: [ANTHROPIC_NAMES] },
]);

/** The provider key names the given lanes need that the environment lacks (names only, never values). */
export function missingLaneKeys(laneKeys, env = process.env) {
  const missing = new Set();
  for (const lane of WORKER_LANES.filter((entry) => laneKeys.includes(entry.key))) {
    for (const names of lane.providerKeys) if (!names.some((name) => env[name]?.trim())) missing.add(names.join(' or '));
  }
  return [...missing];
}

const readShippedConfig = (name) => JSON.parse(readFileSync(new URL(`../../../config/${name}`, import.meta.url), 'utf8'));

/** The lanes whose own config file says activation.enabled: true, as the worker decides at start. */
export function lanesSwitchedOn(readConfig = readShippedConfig) {
  return WORKER_LANES.filter((lane) => readConfig(lane.config)?.activation?.enabled === true);
}

/** Asks the company's plan which lane features it offers (public.ai_worker_features_in_plan). */
export function featuresInPlanSql() {
  return `SELECT public.ai_worker_features_in_plan(ARRAY[${WORKER_LANES.map((lane) => literal(lane.feature)).join(', ')}]::text[]) AS features;`;
}

export function parseFeaturesInPlan(result) {
  const row = Array.isArray(result) ? result[0] : result;
  let value = row?.features;
  if (typeof value === 'string') value = JSON.parse(value);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The plan read returned no feature list.');
  return value;
}

/**
 * Which lanes the worker should start for this plan and these configs, and which switched-on lanes it
 * should refuse as "not in the plan". File tagging is switched on only when its lane starts.
 */
export function expectedLanes({ switchedOn, inPlan }) {
  const start = switchedOn.filter((lane) => inPlan?.[lane.feature] === true).map((lane) => lane.key);
  const notInPlan = switchedOn.filter((lane) => inPlan?.[lane.feature] !== true).map((lane) => lane.key);
  return { start, notInPlan, fileTagging: start.includes('fileAi') };
}

/** Problems in the worker's GET /health answer against the expected lanes and release; none is a pass. */
export function checkWorkerHealth(body, { start, notInPlan = [], sha } = {}) {
  if (!body || !Array.isArray(body.lanes)) return ['/health did not list its lanes'];
  const problems = [];
  const missing = start.filter((key) => !body.lanes.includes(key));
  const extra = body.lanes.filter((key) => !start.includes(key));
  if (missing.length) problems.push(`lanes not started: ${missing.join(', ')}`);
  if (extra.length) problems.push(`lanes started that the plan or configs do not expect: ${extra.join(', ')}`);
  for (const refused of Array.isArray(body.refused) ? body.refused : []) {
    const expected = notInPlan.includes(refused?.lane) && /^not in the plan\b/.test(String(refused?.reason ?? ''));
    // The worker reports names and reasons only, never values (infra/ai-worker/README.md).
    if (!expected) problems.push(`lane ${String(refused?.lane).slice(0, 40)} refused: ${String(refused?.reason).slice(0, 200)}`);
  }
  if (sha && body.sha !== sha) problems.push(`/health reports release ${String(body.sha).slice(0, 40)}, not ${sha}`);
  return problems;
}

export function clearWorkerVaultSql() {
  return "DELETE FROM vault.secrets WHERE name IN ('ai_worker_secret', 'ai_worker_url');";
}

export function workerWakeStatusSql() {
  return 'SELECT public.ai_worker_wake_status() AS status;';
}

/** Switches file tagging on (never off), the same singleton row the enqueue reads. */
export function enableFileTaggingSql() {
  return 'UPDATE public.file_enrichment_settings SET is_enabled = true WHERE id AND is_enabled IS NOT TRUE;';
}

const REF_PATTERN = /^[a-z0-9]{20}$/;

export function workerAppName(slug) {
  if (typeof slug !== 'string' || !/^[a-z0-9-]{1,30}$/.test(slug)) {
    throw new Error('Worker slug must be 1-30 lowercase letters, digits or hyphens.');
  }
  return `wd-${slug}-ai`;
}

/**
 * Renders only a combined-worker template that keeps no machine running when idle: min_machines_running
 * must be 0, and auto_stop_machines may be 'stop' or 'suspend' (the proxy stops it), or 'off' when the
 * process exits by itself after its idle time (infra/ai-worker exits after AI_WORKER_IDLE_MS, so the
 * proxy cannot stop it mid-drain). Always-on templates are not accepted.
 */
export function renderFlyToml(template, { slug, region = 'bom' } = {}) {
  const name = workerAppName(slug);
  if (typeof region !== 'string' || !/^[a-z0-9-]+$/.test(region)) throw new Error('Worker region is not valid.');
  if (typeof template !== 'string'
    || !/^\s*auto_stop_machines\s*=\s*(['"])(stop|suspend|off)\1\s*$/m.test(template)
    || !/^\s*min_machines_running\s*=\s*0\s*$/m.test(template)) {
    throw new Error('worker template must keep no machine running when idle');
  }
  // With "off" the Fly proxy never stops the machine (docs/fleet/providers/fly.md), so only the worker's
  // own exit stops it: the template must set AI_WORKER_IDLE_MS in [env], and its restart policy must not
  // restart a clean exit ("always" would; the default "on-failure" and "never" do not).
  if (/^\s*auto_stop_machines\s*=\s*(['"])off\1\s*$/m.test(template)) {
    const envSection = /^\s*\[env\]\s*$([\s\S]*?)(?=^\s*\[|(?![\s\S]))/m.exec(template)?.[1] ?? '';
    if (!/^\s*AI_WORKER_IDLE_MS\s*=\s*(['"])\d+\1\s*$/m.test(envSection)) {
      throw new Error('a self-exiting worker template must set AI_WORKER_IDLE_MS in [env]');
    }
    if (/^\s*policy\s*=\s*(['"])always\1\s*$/m.test(template)) {
      throw new Error('a self-exiting worker template must not restart a clean exit (restart policy "always")');
    }
  }
  const appLine = /^(\s*app\s*=\s*)(['"])wd-SLUG-ai\2(\s*)$/m;
  if (!appLine.test(template)) throw new Error('Worker template app must be "wd-SLUG-ai".');
  let rendered = template.replace(appLine, (_line, prefix, quote, suffix) => `${prefix}${quote}${name}${quote}${suffix}`);
  rendered = rendered.replace(
    /^(\s*primary_region\s*=\s*)(['"])[a-z0-9-]+\2(\s*)$/m,
    (_line, prefix, quote, suffix) => `${prefix}${quote}${region}${quote}${suffix}`,
  );
  return rendered;
}

/**
 * Binds a worker to its own registry entry. Pass that entry as `company` or as the second argument;
 * the single-argument form also works when its fields came straight from the registry.
 */
export function workerSecrets(options, registryEntry) {
  const { slug, ref, origin, env = process.env, serviceRoleKey } = options ?? {};
  // AI_WORKER_SECRET is the infra/ai-worker name; `wakeSecret` stays accepted from older callers.
  const workerSecret = options?.workerSecret ?? options?.wakeSecret;
  const company = registryEntry ?? options?.company ?? options?.registryEntry;
  workerAppName(slug);
  if (!REF_PATTERN.test(ref ?? '')) throw new Error('Worker APP_PROJECT_REF is not a valid project ref.');
  if (company && (company.slug !== slug || company.ref !== ref)) {
    throw new Error('Worker project ref does not match this company\'s registry entry.');
  }
  if (company?.origin && new URL(origin).origin !== new URL(company.origin).origin) {
    throw new Error('Worker origin does not match this company\'s registry entry.');
  }
  if (typeof workerSecret !== 'string' || !workerSecret.trim()) throw new Error('AI_WORKER_SECRET is required.');
  if (typeof serviceRoleKey !== 'string' || !serviceRoleKey.trim()) {
    throw new Error('The company service key is required; it is fetched at deploy time, never stored.');
  }
  const parsedOrigin = new URL(origin);
  if (parsedOrigin.protocol !== 'https:') throw new Error('Worker APP_ORIGIN must use HTTPS.');

  const secrets = {
    APP_PROJECT_REF: ref,
    APP_ORIGIN: parsedOrigin.origin,
    SUPABASE_URL: hostedOrigin(ref),
    SUPABASE_SERVICE_ROLE_KEY: serviceRoleKey,
    AI_WORKER_SECRET: workerSecret,
  };
  for (const name of SHARED_KEY_NAMES) {
    if (env[name] !== undefined && env[name] !== '') secrets[name] = env[name];
  }
  return secrets;
}

function anyLaneOn(lanesOn) {
  if (lanesOn instanceof Set) return lanesOn.size > 0;
  if (Array.isArray(lanesOn)) return lanesOn.some(Boolean);
  if (lanesOn && typeof lanesOn === 'object') return Object.values(lanesOn).some((on) => on === true);
  return Boolean(lanesOn);
}

/** One app at most: every enabled lane shares the same deployment steps. */
export function planDeploy({
  company, lanesOn, image, org = 'wassel', config = DEFAULT_WORKER_TEMPLATE, dockerfile = WORKER_DOCKERFILE, sha,
}) {
  if (!anyLaneOn(lanesOn)) return [{ kind: 'skip', detail: 'no lane switched on: no worker' }];
  const name = workerAppName(company?.slug);
  return [
    { kind: 'create_app', detail: { name, org: company?.flyOrg ?? org } },
    { kind: 'set_secrets', detail: { name } },
    // Without an image the deploy builds infra/ai-worker/Dockerfile from the repository root.
    { kind: 'deploy_image', detail: { name, image: image ?? null, dockerfile: image ? null : dockerfile, config, sha: sha ?? null } },
  ];
}

export function planDestroy({ company }) {
  return [{ kind: 'destroy_app', detail: { name: workerAppName(company?.slug) } }];
}

function commandFor(step) {
  const detail = step.detail ?? {};
  switch (step.kind) {
    case 'create_app':
      return { args: ['apps', 'create', detail.name, '--org', detail.org] };
    case 'set_secrets': {
      const secrets = detail.secrets ?? {};
      const input = Object.entries(secrets).map(([name, value]) => {
        if (typeof value !== 'string' || /[\r\n]/.test(value)) throw new Error(`Worker secret ${name} must be one line.`);
        return `${name}=${value}\n`;
      }).join('');
      // --stage sets the secrets without a release, so a redeploy starts only the new image (fly.md).
      return { args: ['secrets', 'import', '-a', detail.name, '--stage'], input, secretCount: Object.keys(secrets).length };
    }
    case 'deploy_image': {
      if (detail.sha !== null && detail.sha !== undefined && !/^[0-9a-f]{7,40}$/.test(detail.sha)) throw new Error('RELEASE_SHA must be a commit sha.');
      const source = detail.image ? ['--image', detail.image] : ['--dockerfile', detail.dockerfile];
      // --ha=false: one machine only (infra/ai-worker/README.md); RELEASE_SHA is what /health reports.
      return { args: ['deploy', '-a', detail.name, '--config', detail.config, ...source, '--ha=false', '--strategy', 'immediate',
        ...(detail.sha ? ['--env', `RELEASE_SHA=${detail.sha}`] : [])] };
    }
    case 'unset_secret':
      return { args: ['secrets', 'unset', '-a', detail.name, '--stage', detail.secret] };
    case 'destroy_app':
      return { args: ['apps', 'destroy', detail.name, '--yes'] };
    default:
      throw new Error(`Unknown worker plan step: ${step.kind}`);
  }
}

const displayArg = (value) => /^[A-Za-z0-9_./:@=-]+$/.test(String(value)) ? String(value) : JSON.stringify(String(value));

export async function runPlan(steps, { exec, dryRun = true, log = console.log } = {}) {
  for (const step of steps) {
    if (step.kind === 'skip') {
      log(`SKIP ${step.detail}`);
      continue;
    }
    const { args, input, secretCount } = commandFor(step);
    log(`${dryRun ? 'DRY-RUN ' : ''}fly ${args.map(displayArg).join(' ')}`);
    if (secretCount !== undefined) log(`${secretCount} secrets`);
    if (!dryRun) {
      if (typeof exec !== 'function') throw new Error('An exec function is required to run a worker plan.');
      await exec('fly', args, { input });
    }
  }
}

/** Reads only the worker's own version route through the caller's fetch implementation. */
export async function readWorkerVersion(company, { fetchImpl } = {}) {
  try {
    if (typeof fetchImpl !== 'function') throw new Error('fetchImpl is required.');
    const name = workerAppName(company?.slug ?? company);
    const response = await fetchImpl(`https://${name}.fly.dev/version`);
    if (!response.ok) return { error: `Worker version returned HTTP ${response.status}.` };
    const version = await response.json();
    if (typeof version?.image !== 'string' || typeof version?.sha !== 'string') {
      return { error: 'Worker version response must contain image and sha.' };
    }
    return { image: version.image, sha: version.sha };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}


/** The template ships with build-ai's worker; until it is in this checkout no worker can be deployed. */
export function assertWorkerTemplate(path = DEFAULT_WORKER_TEMPLATE, exists = existsSync) {
  if (!exists(path)) {
    throw new Error(`${path} is not in this release: build-ai's combined worker must reach main before a worker is deployed.`);
  }
  return path;
}

export const WORKER_IGNOREFILE = 'infra/ai-worker/.dockerignore';

/**
 * Pins the rendered config's [build] dockerfile and ignorefile to absolute paths, because Fly does not
 * document what a relative one is relative to (docs/fleet/providers/fly.md). Adds [build] when missing.
 */
export function pinBuildPaths(rendered, { dockerfile, ignorefile }) {
  const wanted = { dockerfile, ignorefile };
  const pin = (key) => `  ${key} = ${JSON.stringify(wanted[key])}`;
  const lines = rendered.split('\n');
  const start = lines.findIndex((text) => /^[ \t]*\[build\][ \t]*(#.*)?$/.test(text));
  if (start === -1) {
    while (lines.length && lines.at(-1).trim() === '') lines.pop();
    return assertFlyTomlShape(`${lines.join('\n')}\n\n[build]\n${pin('dockerfile')}\n${pin('ignorefile')}\n`);
  }
  let end = lines.findIndex((text, index) => index > start && /^[ \t]*\[/.test(text));
  if (end === -1) end = lines.length;
  const seen = new Set();
  for (let index = start + 1; index < end; index += 1) {
    const key = /^[ \t]*(dockerfile|ignorefile)[ \t]*=/.exec(lines[index])?.[1];
    if (key) { lines[index] = pin(key); seen.add(key); }
  }
  lines.splice(start + 1, 0, ...['dockerfile', 'ignorefile'].filter((key) => !seen.has(key)).map(pin));
  return assertFlyTomlShape(lines.join('\n'));
}

/**
 * A line-level shape check of a rendered fly.toml, run before any provider write: every line is blank,
 * a comment, a table header alone on its line, a `key = value`, or the continuation of a multi-line
 * array. It is not a TOML parser; it catches a header and a key run together on one line.
 */
export function assertFlyTomlShape(text) {
  let depth = 0;
  text.split('\n').forEach((raw, index) => {
    const line = raw.trim();
    const ok = depth > 0 || line === '' || line.startsWith('#')
      || /^\[\[?[A-Za-z0-9_.-]+\]\]?(\s*#.*)?$/.test(line)
      || /^[A-Za-z0-9_.-]+\s*=\s*\S/.test(line);
    if (!ok) throw new Error(`The rendered worker config is malformed at line ${index + 1}.`);
    const body = line.startsWith('#') ? '' : line.replace(/(["'])(?:\\.|(?!\1).)*\1/g, '');
    depth += (body.match(/\[/g) ?? []).length - (body.match(/\]/g) ?? []).length;
    if (depth < 0) throw new Error(`The rendered worker config is malformed at line ${index + 1}.`);
  });
  if (depth !== 0) throw new Error('The rendered worker config has an unclosed array.');
  return text;
}

/**
 * A source build sends the repository root to Fly's builder, so it must have an allowlist ignore file:
 * one that first excludes everything (`**`), as infra/file-ai/.dockerignore does. Gitignored files such
 * as .env* are not seen by a clean-checkout check, so only this keeps them out of the build.
 */
export function assertBuildIgnore(path, read = (file) => readFileSync(file, 'utf8')) {
  let text;
  try { text = read(path); } catch {
    throw new Error(`${WORKER_IGNOREFILE} is missing: building from source would send the whole checkout to Fly. Deploy a built --image, or add the allowlist ignore file first.`);
  }
  const first = text.split('\n').map((entry) => entry.trim()).find((entry) => entry && !entry.startsWith('#'));
  if (first !== '**') throw new Error(`${WORKER_IGNOREFILE} must start with \`**\` (exclude everything, then allow what the Dockerfile copies).`);
  return path;
}

/** One random worker secret per company; never shared and never taken from the operator's environment. */
export function newWorkerSecret(random = randomBytes) {
  return random(32).toString('base64url');
}

export const workerUrl = (slug) => `https://${workerAppName(slug)}.fly.dev`;

/**
 * Stores the company's own worker secret and address in that company's Vault (ai_worker_secret,
 * ai_worker_url), read by its wake trigger. Sent through runSql to that company's own ref only.
 */
export function workerVaultSql({ slug, secret }) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('A worker secret of at least 32 characters is required.');
  const pairs = [['ai_worker_secret', secret], ['ai_worker_url', workerUrl(slug)]];
  return `DO $fleet_worker$
DECLARE
  secret_id uuid;
BEGIN
${pairs.map(([name, value]) => `  SELECT s.id INTO secret_id FROM vault.decrypted_secrets s WHERE s.name = ${literal(name)} LIMIT 1;
  IF secret_id IS NULL THEN
    PERFORM vault.create_secret(${literal(value)}, ${literal(name)}, '');
  ELSE
    PERFORM vault.update_secret(secret_id, ${literal(value)});
  END IF;`).join('\n')}
END
$fleet_worker$;`;
}

/**
 * Creates and installs one company's monitor token, or emits its bound-company hash write for a connector.
 * Dry-run is the default; neither token nor response values are logged.
 */
import { randomBytes, createHash } from 'node:crypto';
import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { controlRunner, literal, testSlugs } from './registry.mjs';
import { runSql } from './supabase.mjs';

export const COMPANY_MONITOR_SECRET = 'fleet_monitor_token_sha256';

export function makeMonitorToken(random = randomBytes) {
  const bytes = random(32);
  if (bytes.length !== 32) throw new Error('A monitor token needs exactly 32 random bytes.');
  return Buffer.from(bytes).toString('base64url');
}

export function monitorTokenHash(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function monitorTokenPath(path) {
  if (typeof path !== 'string' || !path.trim()) throw new Error('--token-out needs a file path.');
  const target = resolve(path);
  if (path.split(/[\\/]/).includes('.fleet') || target.split(sep).includes('.fleet')) {
    throw new Error('--token-out must not be under .fleet.');
  }
  return target;
}

export function writeMonitorTokenFile({ path, token }) {
  const target = monitorTokenPath(path);
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  const temporary = `${target}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  let temporaryExists = false;
  try {
    writeFileSync(temporary, token, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    temporaryExists = true;
    renameSync(temporary, target);
    temporaryExists = false;
    chmodSync(target, 0o600);
  } finally {
    if (temporaryExists) rmSync(temporary, { force: true });
  }
  return target;
}

async function writeControlToken({ slug, token, env }) {
  const run = controlRunner({ env });
  try {
    await run(`SELECT control_private.secret_set(${literal(`monitor/${slug}`)}, ${literal(token)})`);
  } catch {
    throw new Error(`Could not store the control monitor token for ${slug}; provider detail redacted.`);
  }
}

export function monitorHashSql({ company, hash, guarded = true }) {
  if (!company?.ref) throw new Error('A company project ref is required for the monitor hash write.');
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('The company Vault value must be a lowercase SHA-256 hash.');
  return `DO $fleet_monitor$
DECLARE
  secret_id uuid;${guarded ? `
  identity_count integer := 0;
  matching_identity integer := 0;` : ''}
BEGIN${guarded ? `
  IF to_regclass('fleet.identity') IS NOT NULL THEN
    EXECUTE $fleetidentity$SELECT count(*)::int,
      count(*) FILTER (WHERE ref = ${literal(company.ref)})::int FROM fleet.identity$fleetidentity$
      INTO identity_count, matching_identity;
    IF identity_count <> matching_identity THEN
      RAISE EXCEPTION 'fleet-plan-wrong-project';
    END IF;
  END IF;
  IF identity_count = 0 THEN
    RAISE EXCEPTION 'fleet-plan-wrong-project';
  END IF;` : ''}
  SELECT s.id INTO secret_id FROM vault.decrypted_secrets s
    WHERE s.name = ${literal(COMPANY_MONITOR_SECRET)} LIMIT 1;
  IF secret_id IS NULL THEN
    PERFORM vault.create_secret(${literal(hash)}, ${literal(COMPANY_MONITOR_SECRET)}, '');
  ELSE
    PERFORM vault.update_secret(secret_id, ${literal(hash)});
  END IF;
END
$fleet_monitor$;`;
}

async function writeCompanyHash({ company, hash }) {
  const sql = monitorHashSql({ company, hash, guarded: false });
  try {
    await runSql(company.ref, sql);
  } catch {
    throw new Error(`Could not store the company monitor hash for ${company.slug}; provider detail redacted.`);
  }
}

export async function verifyMonitorToken({ company, token, fetchImpl = globalThis.fetch }) {
  const origin = company?.versionOrigin || company?.origin;
  let url;
  try {
    url = new URL('/api/fleet/monitor', origin);
    if (url.protocol !== 'https:') throw new Error('HTTPS required');
  } catch {
    throw new Error(`Could not verify the monitor token for ${company?.slug ?? 'company'}: a valid HTTPS origin is required.`);
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error(`Could not verify the monitor token for ${company.slug}: a fetch implementation is required.`);
  }
  let response;
  try {
    response = await fetchImpl(url.href, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        'Cache-Control': 'no-store',
      },
      cache: 'no-store',
      redirect: 'error',
    });
  } catch {
    throw new Error(`Could not verify the monitor token for ${company.slug}: the request failed; provider detail redacted.`);
  }
  if (response?.status !== 200) {
    try { await response?.body?.cancel(); } catch { /* The status is enough; no response body is read. */ }
    throw new Error(`Monitor verification for ${company.slug} returned HTTP ${response?.status ?? 'unknown'}.`);
  }
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error(`Monitor verification for ${company.slug} did not return a JSON object with ok=true.`);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body) || body.ok !== true) {
    throw new Error(`Monitor verification for ${company.slug} did not return a JSON object with ok=true.`);
  }
  return { keys: Object.keys(body) };
}

export async function provisionMonitorToken({
  slug,
  registry,
  apply = false,
  emitHashSql = false,
  verify = false,
  tokenOut,
  env = process.env,
  random = randomBytes,
  writeControl = writeControlToken,
  writeCompany = writeCompanyHash,
  writeToken = writeMonitorTokenFile,
  fetchImpl = globalThis.fetch,
  log = console.log,
}) {
  if (!slug || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new Error('Pass a valid company slug.');
  const company = Object.values(registry?.companies ?? {}).find((entry) => entry?.slug === slug);
  if (!company?.ref) throw new Error(`No company ${slug} with a project ref exists in the fleet registry.`);
  if (apply && env.FLEET_ALLOW_PROVIDER_WRITES !== '1') {
    throw new Error('--apply requires FLEET_ALLOW_PROVIDER_WRITES=1.');
  }
  if (emitHashSql && !testSlugs(registry).includes(slug)) {
    throw new Error('emit-hash-sql only targets a test company.');
  }
  if (verify && (!apply || emitHashSql)) {
    throw new Error('--verify requires --apply and cannot be combined with --emit-hash-sql.');
  }
  if (tokenOut !== undefined) monitorTokenPath(tokenOut);
  if (tokenOut !== undefined && !apply && !emitHashSql) {
    throw new Error('--token-out requires --apply or --emit-hash-sql.');
  }
  if (emitHashSql && !apply && tokenOut === undefined) {
    throw new Error('--emit-hash-sql needs --token-out <file>, or --apply to store the token in control.');
  }

  const token = makeMonitorToken(random);
  const hash = monitorTokenHash(token);
  if (!apply && !emitHashSql) {
    log(`DRY-RUN: would replace the monitor token for ${slug}; nothing was written.`);
    return { slug, changed: false };
  }

  if (tokenOut === undefined) await writeControl({ slug, name: `monitor/${slug}`, token, env });
  else await writeToken({ path: tokenOut, slug, token });

  if (emitHashSql) {
    const statement = {
      id: 'hash',
      purpose: 'Create or update the monitor token SHA-256 hash in the bound company Vault',
      sql: monitorHashSql({ company, hash }),
    };
    log(JSON.stringify({ ref: company.ref, steps: [statement] }));
    return { slug, changed: true, emitted: true };
  }

  await writeCompany({ company, hash, name: COMPANY_MONITOR_SECRET });
  log(`Installed a replacement monitor token for ${slug}; secret values were not printed.`);
  if (!verify) return { slug, changed: true };
  const { keys } = await verifyMonitorToken({ company, token, fetchImpl });
  log(`Verified the monitor token for ${slug}; response keys: ${keys.join(', ')}.`);
  return { slug, changed: true, verified: true, responseKeys: keys };
}

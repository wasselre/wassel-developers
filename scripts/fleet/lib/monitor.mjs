/**
 * Creates and installs one company's monitor token; built to the published spec, not observed live.
 * Dry-run is the default and neither token nor hash is logged.
 */
import { randomBytes, createHash } from 'node:crypto';
import { controlRunner, literal } from './registry.mjs';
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

async function writeControlToken({ slug, token }) {
  const run = controlRunner();
  try {
    await run(`SELECT control_private.secret_set(${literal(`monitor/${slug}`)}, ${literal(token)})`);
  } catch {
    throw new Error(`Could not store the control monitor token for ${slug}; provider detail redacted.`);
  }
}

async function writeCompanyHash({ company, hash }) {
  const sql = `DO $fleet_monitor$
DECLARE
  secret_id uuid;
BEGIN
  SELECT s.id INTO secret_id FROM vault.decrypted_secrets s
    WHERE s.name = ${literal(COMPANY_MONITOR_SECRET)} LIMIT 1;
  IF secret_id IS NULL THEN
    PERFORM vault.create_secret(${literal(hash)}, ${literal(COMPANY_MONITOR_SECRET)}, '');
  ELSE
    PERFORM vault.update_secret(secret_id, ${literal(hash)});
  END IF;
END
$fleet_monitor$;`;
  try {
    await runSql(company.ref, sql);
  } catch {
    throw new Error(`Could not store the company monitor hash for ${company.slug}; provider detail redacted.`);
  }
}

export async function provisionMonitorToken({
  slug,
  registry,
  apply = false,
  env = process.env,
  random = randomBytes,
  writeControl = writeControlToken,
  writeCompany = writeCompanyHash,
  log = console.log,
}) {
  if (!slug || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new Error('Pass a valid company slug.');
  const company = Object.values(registry?.companies ?? {}).find((entry) => entry?.slug === slug);
  if (!company?.ref) throw new Error(`No company ${slug} with a project ref exists in the fleet registry.`);
  if (apply && env.FLEET_ALLOW_PROVIDER_WRITES !== '1') {
    throw new Error('--apply requires FLEET_ALLOW_PROVIDER_WRITES=1.');
  }

  const token = makeMonitorToken(random);
  const hash = monitorTokenHash(token);
  if (!apply) {
    log(`DRY-RUN: would replace the monitor token for ${slug}; nothing was written.`);
    return { slug, changed: false };
  }

  await writeControl({ slug, name: `monitor/${slug}`, token });
  await writeCompany({ company, hash, name: COMPANY_MONITOR_SECRET });
  log(`Installed a replacement monitor token for ${slug}; secret values were not printed.`);
  return { slug, changed: true };
}

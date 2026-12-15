/**
 * The official WhatsApp lines' timer secret (app-whatsapp-cloud-tick, docs/whatsapp/official-platform.md). The
 * database posts to /api/whatsapp/cloud-tick only while its vault holds `whatsapp_cloud_tick_secret`, and the route
 * accepts only the same value as APP_WA_CLOUD_TICK_SECRET. A standard step of every company (new-company's hosting
 * step and each company of a fleet rollout), so the template and line-health reads that raise Meta alerts run
 * everywhere with no person: the company's own vault is the one source, created once when missing and never rotated
 * here; the deployment gets the same value. The value is never printed.
 */
import { randomBytes } from 'node:crypto';
import { setVaultSecret } from './onboardingSteps.mjs';
import { vercel } from './hosting.mjs';

export const CLOUD_TICK_VAULT = 'whatsapp_cloud_tick_secret';
export const CLOUD_TICK_ENV = 'APP_WA_CLOUD_TICK_SECRET';

const READ = `SELECT decrypted_secret AS value FROM vault.decrypted_secrets WHERE name = '${CLOUD_TICK_VAULT}' LIMIT 1`;

/** The vault's timer secret, created when the company has none. `run(ref, sql)` returns rows. */
export async function vaultCloudTickSecret(ref, run, random = () => randomBytes(32).toString('base64url')) {
  const rows = await run(ref, READ);
  const held = typeof rows?.[0]?.value === 'string' && rows[0].value.length >= 32 ? rows[0].value : null;
  if (held) return { value: held, created: false };
  const value = random();
  await setVaultSecret(ref, CLOUD_TICK_VAULT, value, run);
  return { value, created: true };
}

/** The Vercel variable for a deployment, in hostingEnvironment's shape. */
export function cloudTickVariable(value) {
  return { key: CLOUD_TICK_ENV, value, type: 'encrypted', target: ['production', 'preview'] };
}

/**
 * Makes sure a company's vault and Vercel project hold the same timer secret. The variable takes effect on the
 * project's next deployment (a rollout moves `release` right after). Returns what it did, without the value.
 */
export async function ensureCloudTick({ ref, projectName, run, request = vercel, random }) {
  if (!ref || !projectName) throw new Error('ensureCloudTick needs the company ref and its Vercel project.');
  const { value, created } = await vaultCloudTickSecret(ref, run, random);
  const project = await request(`/v9/projects/${projectName}`);
  const env = await request(`/v10/projects/${project.id}/env?upsert=true`, { method: 'POST', body: [cloudTickVariable(value)] });
  if (env?.failed?.length) throw new Error(`Vercel rejected ${CLOUD_TICK_ENV} for ${projectName}.`);
  return { vault: created ? 'created' : 'kept', deployment: 'set' };
}

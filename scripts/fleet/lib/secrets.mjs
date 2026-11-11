/**
 * Stores fleet-only company values in the existing ignored files or in the control project's Vault.
 * Control values travel only through injected SQL; no secret is logged or written to disk there.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { controlRunner, literal } from './registry.mjs';

const FLEET_DIR = '.fleet';
const FETCHABLE_KEYS = new Set(['anonKey', 'serviceRoleKey', 'publishableKey', 'secretKey']);
const CONTROL_ASYNC_ERROR = 'Control secrets are asynchronous; use readCompanySecretsAsync / writeCompanySecretsAsync.';
const secretsPath = (slug) => join(FLEET_DIR, `${slug}.json`);
const secretName = (slug) => `company/${slug}`;
const sourceOf = (source) => {
  const value = source ?? (process.env.FLEET_SECRETS === 'control' ? 'control' : 'file');
  if (!['file', 'control'].includes(value)) throw new Error(`Unknown secrets source: ${value}`);
  return value;
};

function readFileSecrets(slug) {
  const path = secretsPath(slug);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
}

async function readControlSecrets(slug, run) {
  const [row] = await run(`SELECT control_private.secret_get(${literal(secretName(slug))}) AS value`);
  if (row?.value === null || row?.value === undefined || row.value === '') return {};
  const value = typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Control secret ${secretName(slug)} is not a JSON object.`);
  return value;
}

export function onlyStoreWhatCannotBeFetched(values) {
  // ensureKeys fetches these from Supabase when needed, so the control Vault need not hold them.
  return Object.fromEntries(Object.entries(values).filter(([key]) => !FETCHABLE_KEYS.has(key)));
}

/** Synchronous file-mode API retained for existing company setup and reporting scripts. */
export function readCompanySecrets(slug, { source } = {}) {
  if (sourceOf(source) === 'control') throw new Error(CONTROL_ASYNC_ERROR);
  return readFileSecrets(slug);
}

/** Synchronous file-mode API retained for existing company setup and reporting scripts. */
export function writeCompanySecrets(slug, values, { source } = {}) {
  if (sourceOf(source) === 'control') throw new Error(CONTROL_ASYNC_ERROR);
  mkdirSync(FLEET_DIR, { recursive: true });
  writeFileSync(secretsPath(slug), JSON.stringify({ ...readFileSecrets(slug), ...values }, null, 2));
  return undefined;
}

/** Reads either storage mode without making file callers handle control promises. */
export async function readCompanySecretsAsync(slug, { source, run } = {}) {
  if (sourceOf(source) === 'file') return readFileSecrets(slug);
  return readControlSecrets(slug, run ?? controlRunner());
}

/** Awaits control writes and keeps the exact file-mode merge and format of the synchronous API. */
export async function writeCompanySecretsAsync(slug, values, { source, run } = {}) {
  if (sourceOf(source) === 'file') return writeCompanySecrets(slug, values, { source: 'file' });
  const runner = run ?? controlRunner();
  const existing = await readControlSecrets(slug, runner);
  const stored = onlyStoreWhatCannotBeFetched({ ...existing, ...values });
  try {
    await runner(`SELECT control_private.secret_set(${literal(secretName(slug))}, ${literal(JSON.stringify(stored))})`);
  } catch {
    throw new Error(`Could not confirm the control secret write for ${secretName(slug)}; provider detail redacted.`);
  }
  return undefined;
}

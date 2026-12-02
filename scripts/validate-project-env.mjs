// A deployment's identity, checked the same way by the build, the isolation
// scripts and the release scripts. Everything here is a rule; no company's values.
// The browser and server form of these rules is src/lib/isolation/deployment.ts.
import { readFileSync } from 'node:fs';

const PROJECT_REF = /^[a-z0-9]{20}$/;
// Real refs are twenty letters, so the trailing digit means a fake ref is never a real project.
const FAKE_PROJECT_REF = /^fake[a-z]*[0-9]+$/;

export const isProjectRef = (value) => typeof value === 'string' && PROJECT_REF.test(value);
export const isFakeProjectRef = (value) => isProjectRef(value) && FAKE_PROJECT_REF.test(value);

function requireRef(env, name) {
  const value = env[name]?.trim();
  if (!isProjectRef(value)) throw new Error(`${name} is missing or is not a Supabase project ref. See .env.example.`);
  return value;
}

function requireOrigin(env, name, origin) {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is missing. See .env.example.`);
  const url = new URL(value);
  if (url.origin !== origin || url.username || url.password || !['', '/'].includes(url.pathname) || url.search || url.hash) {
    throw new Error(`${name} does not match this deployment's project (APP_PROJECT_REF).`);
  }
}

/** This deployment's public address: https, or http on the developer's own machine. */
export function requireAppOrigin(env) {
  const value = env.APP_ORIGIN?.trim();
  if (!value) throw new Error('APP_ORIGIN is missing. See .env.example.');
  const url = new URL(value);
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (((url.protocol !== 'https:' || url.port) && !local) || url.username || url.password || !['', '/'].includes(url.pathname) || url.search || url.hash) {
    throw new Error('APP_ORIGIN must be a plain https origin.');
  }
  return url.origin;
}

// Host names reserved for tests and examples (RFC 2606/6761): never a real company's stack.
const TEST_HOST = /(^|\.)(example|invalid|test|localhost)$|^127\.0\.0\.1$/;

/**
 * The company's own Supabase stack (APP_DATA_ORIGIN), when it runs one instead of a hosted
 * project; null when unset. Plain https, or http on the developer's own machine, and never a
 * hosted project's address: the hosted rule is the ref's own.
 */
export function dataOrigin(env, name = 'APP_DATA_ORIGIN') {
  const value = env[name]?.trim();
  if (!value) return null;
  const url = new URL(value);
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (((url.protocol !== 'https:' || url.port) && !local) || url.username || url.password || !['', '/'].includes(url.pathname)
    || url.search || url.hash || url.hostname.endsWith('.supabase.co')) {
    throw new Error(`${name} must be the plain https address of the company's own Supabase stack.`);
  }
  return url.origin;
}

/** The `ref` claim of a Supabase key (a JWT); null when it carries none. */
export function keyRef(key) {
  const payload = String(key ?? '').trim().split('.')[1];
  if (!payload) return null;
  try { const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); return typeof claims?.ref === 'string' ? claims.ref : null; } catch { return null; /* Not a JWT. */ }
}

/**
 * On its own stack the address no longer names the company, so the keys do: minted with a `ref`
 * claim equal to APP_PROJECT_REF (docs/cloud-run.md). Throws for a key that names another company or none.
 */
export function requireKeyRef(env, name, ref) {
  if (keyRef(env[name]) !== ref) throw new Error(`${name} does not belong to this deployment's project: its ref claim must be APP_PROJECT_REF.`);
}

/** The address every Supabase client of this deployment must use: its own stack's, else https://<ref>.supabase.co. */
export function projectOriginFor(env, ref) {
  return dataOrigin(env) ?? `https://${ref}.supabase.co`;
}

/**
 * Throws unless everything this deployment is told names one project: the server
 * and browser refs agree, and every Supabase address is that project's own. A real
 * project is only for production; preview and development use a fake ref.
 */
export function validateProjectEnv(env) {
  const ref = requireRef(env, 'APP_PROJECT_REF');
  if (requireRef(env, 'VITE_APP_PROJECT_REF') !== ref) throw new Error('APP_PROJECT_REF and VITE_APP_PROJECT_REF name different projects.');
  const data = dataOrigin(env);
  if (data !== dataOrigin(env, 'VITE_APP_DATA_ORIGIN')) throw new Error('APP_DATA_ORIGIN and VITE_APP_DATA_ORIGIN name different stacks.');
  const project = projectOriginFor(env, ref);
  for (const name of ['SUPABASE_URL', 'VITE_SUPABASE_URL']) requireOrigin(env, name, project);
  if (env.VITE_SUPABASE_READ_URL?.trim()) {
    // A hosted read replica only: a company on its own stack keeps every read there.
    if (data) throw new Error('VITE_SUPABASE_READ_URL names a hosted replica, but this deployment runs its own stack (APP_DATA_ORIGIN).');
    requireOrigin(env, 'VITE_SUPABASE_READ_URL', `https://${ref}-all.supabase.co`);
  }
  const origin = requireAppOrigin(env);
  const environment = env.VERCEL_ENV ?? env.APP_ENVIRONMENT ?? 'development';
  if (environment !== 'production' && !isFakeProjectRef(ref)) {
    throw new Error('Production database settings are prohibited in preview/development. Use a fake project ref (.env.example).');
  }
  // On its own stack the public key names the company; a production build needs it.
  if (data && (env.VITE_SUPABASE_ANON_KEY?.trim() || environment === 'production')) requireKeyRef(env, 'VITE_SUPABASE_ANON_KEY', ref);
  if (environment !== 'production' && data && !TEST_HOST.test(new URL(data).hostname)) {
    throw new Error('A real Supabase stack is prohibited in preview/development. Use a test address such as https://fake-data.example.');
  }
  return { ref, origin, environment, dataOrigin: data };
}

/** What a release or QA script may touch: the project named in this shell, never a committed one. */
export function deploymentBinding(env = process.env) {
  const supabaseProjectRef = requireRef(env, 'APP_PROJECT_REF');
  return {
    ...JSON.parse(readFileSync(new URL('../config/isolation.json', import.meta.url), 'utf8')),
    supabaseProjectRef,
    projectOrigin: projectOriginFor(env, supabaseProjectRef),
    vercelProjectId: env.APP_VERCEL_PROJECT_ID?.trim() || null,
    appOrigin: env.APP_ORIGIN?.trim() ? requireAppOrigin(env) : null,
  };
}

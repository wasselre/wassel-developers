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

/**
 * Throws unless everything this deployment is told names one project: the server
 * and browser refs agree, and every Supabase address is that project's own. A real
 * project is only for production; preview and development use a fake ref.
 */
export function validateProjectEnv(env) {
  const ref = requireRef(env, 'APP_PROJECT_REF');
  if (requireRef(env, 'VITE_APP_PROJECT_REF') !== ref) throw new Error('APP_PROJECT_REF and VITE_APP_PROJECT_REF name different projects.');
  for (const name of ['SUPABASE_URL', 'VITE_SUPABASE_URL']) requireOrigin(env, name, `https://${ref}.supabase.co`);
  if (env.VITE_SUPABASE_READ_URL?.trim()) requireOrigin(env, 'VITE_SUPABASE_READ_URL', `https://${ref}-all.supabase.co`);
  const origin = requireAppOrigin(env);
  const environment = env.VERCEL_ENV ?? env.APP_ENVIRONMENT ?? 'development';
  if (environment !== 'production' && !isFakeProjectRef(ref)) {
    throw new Error('Production database settings are prohibited in preview/development. Use a fake project ref (.env.example).');
  }
  return { ref, origin, environment };
}

/** What a release or QA script may touch: the project named in this shell, never a committed one. */
export function deploymentBinding(env = process.env) {
  const supabaseProjectRef = requireRef(env, 'APP_PROJECT_REF');
  return {
    ...JSON.parse(readFileSync(new URL('../config/isolation.json', import.meta.url), 'utf8')),
    supabaseProjectRef,
    vercelProjectId: env.APP_VERCEL_PROJECT_ID?.trim() || null,
    appOrigin: env.APP_ORIGIN?.trim() ? requireAppOrigin(env) : null,
  };
}

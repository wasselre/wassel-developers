// Where Control lives. Since Switch 1a it runs on its own Supabase stack in Dammam (docs/cloud-run.md), and
// scripts/jobs/control-binding.json says so. Every tool that would build or deploy against the hosted project asks
// here first, so a routine release can never quietly point HQ or a function back at the old copy:
//   - scripts/jobs/build-hq.mjs builds HQ for the stack's data address, with the public key from Secret Manager;
//   - lib/deploy.mjs refuses `supabase functions deploy` for a company that has moved.
import { readFileSync } from 'node:fs';

export const ANON_KEY_SECRET = /^projects\/[a-z0-9-]+\/secrets\/[A-Za-z0-9_-]+\/versions\/(latest|[0-9]+)$/;

export function readControlBinding(url = new URL('../../jobs/control-binding.json', import.meta.url)) {
  return JSON.parse(readFileSync(url, 'utf8'));
}

/** The refs this shell lists as moved (FLEET_DB_MOVED, docs/cloud-run.md). */
export function movedRefs(env = process.env) {
  return (env.FLEET_DB_MOVED ?? '').split(',').map((value) => value.trim()).filter(Boolean);
}

/** True while Control lives on its own stack: the binding file says so, or this shell lists it as moved. */
export function controlMoved(ref, control, env = process.env) {
  return (control.ref === ref && control.moved === true) || movedRefs(env).includes(ref);
}

/** The stack's data address: an https origin, never a hosted Supabase address. */
export function stackOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('dataOrigin must be an https origin'); }
  if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password) throw new Error('dataOrigin must be an https origin');
  if (url.hostname.endsWith('.supabase.co')) throw new Error('Control has moved: its data address is no longer *.supabase.co');
  return url.origin;
}

/** A key's claims, read without verifying it (the stack verifies); used to check ref and role, never printed. */
export function keyClaims(key) {
  try { return JSON.parse(Buffer.from(String(key).split('.')[1] ?? '', 'base64url').toString('utf8')); } catch { return {}; }
}

/**
 * Why `supabase functions deploy` must not run for this ref, or null when it may. A moved company's functions are
 * bundled with scripts/fleet/stack-functions.mjs and loaded on its stack; deploying to the hosted project would change
 * what the old copy runs, which still serves frozen callers during the move.
 */
export function functionDeployRefusal(ref, { env = process.env, control = readControlBinding() } = {}) {
  if (movedRefs(env).includes(ref)) return `${ref} has moved to its own stack (FLEET_DB_MOVED): bundle its functions with scripts/fleet/stack-functions.mjs and load them on the stack instead of supabase functions deploy.`;
  if (control.ref === ref && control.moved === true) return 'Control has moved to its own stack (scripts/jobs/control-binding.json): bundle its functions with scripts/fleet/stack-functions.mjs --control and load them on the stack instead of supabase functions deploy.';
  return null;
}

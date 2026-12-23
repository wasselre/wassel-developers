// Where Control lives. Since Switch 1a it runs on its own Supabase stack in Dammam (docs/cloud-run.md), and
// scripts/jobs/control-binding.json says so. The tools that would build or release against the hosted project ask
// here first, so a routine release can never quietly point HQ or a database change back at the old copy:
//   - scripts/jobs/build-hq.mjs builds HQ for the stack's data address, with the public key from Secret Manager;
//   - scripts/fleet/control-chain.mjs releases only over the stack's direct connection;
//   - scripts/audit-isolation.mjs (CI) fails while any file in control/ or docs/ still tells people to run
//     `supabase functions deploy` for Control: its functions go through stack-functions.mjs --control and the stack's
//     own install step.
// There is no way back: Control's hosted project is deleted (lib/supabase.mjs, DELETED_HOSTED), so `moved` stays true.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { hostedRefusal } from './supabase.mjs';

export const ANON_KEY_SECRET = /^projects\/[a-z0-9-]+\/secrets\/[A-Za-z0-9_-]+\/versions\/(latest|[0-9]+)$/;

/** The binding, checked: a missing or mistyped field fails closed instead of reading as "not moved". */
export function checkControlBinding(control) {
  if (!control || typeof control !== 'object') throw new Error('control-binding.json must be an object');
  if (typeof control.moved !== 'boolean') throw new Error('control-binding.json: moved must be true or false');
  if (!/^[a-z0-9]{20}$/.test(control.ref ?? '')) throw new Error('control-binding.json: ref must be the Control project ref');
  if (typeof control.dataOrigin !== 'string' || !control.dataOrigin) throw new Error('control-binding.json: dataOrigin is required');
  if (!ANON_KEY_SECRET.test(control.anonKeySecret ?? '')) throw new Error('control-binding.json: anonKeySecret must be projects/<project>/secrets/<name>/versions/<version>');
  return control;
}

export function readControlBinding(url = new URL('../../jobs/control-binding.json', import.meta.url)) {
  return checkControlBinding(JSON.parse(readFileSync(url, 'utf8')));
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
 * Why the fleet's `supabase functions deploy` must not run for this company, or null when it may. It guards only the
 * fleet path (lib/deploy.mjs, for registry companies): a company in FLEET_DB_MOVED has its functions bundled with
 * stack-functions.mjs and loaded on its stack. Control is never a registry company; its hand-run deploy instructions
 * are kept off the hosted project by controlDeployFindings below.
 */
export function functionDeployRefusal(ref, { env = process.env } = {}) {
  const deleted = hostedRefusal(ref, 'deploy');
  if (deleted) return deleted;
  if (movedRefs(env).includes(ref)) return `${ref} has moved to its own stack (FLEET_DB_MOVED): bundle its functions with scripts/fleet/stack-functions.mjs and load them on the stack instead of supabase functions deploy.`;
  return null;
}

const CONTROL_FUNCTIONS = ['cloud-signup', 'fleet-monitor', 'hq-dev', 'hq-notify', 'hq-users', 'jobs-intake', 'line-orders'];
const SCANNED = /\.(md|ts|mjs|js|sh|json)$/;

function filesUnder(dir) {
  let names;
  try { names = readdirSync(dir); } catch { return []; }
  return names.flatMap((name) => {
    if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return filesUnder(path);
    return SCANNED.test(name) ? [path] : [];
  });
}

/**
 * While Control is moved: every line in control/ or docs/ that tells someone to run `supabase functions deploy` for
 * Control (in control/, or naming Control, its workdir, its ref or one of its functions), unless the line says not to.
 * Returns "file:line: text" for each; empty when Control has not moved.
 */
export function controlDeployFindings(control, { root = '.', read = (path) => readFileSync(path, 'utf8'), files } = {}) {
  if (control.moved !== true) return [];
  const list = files ?? [...filesUnder(join(root, 'control')), ...filesUnder(join(root, 'docs'))];
  const findings = [];
  for (const file of list) {
    const inControl = /(^|[\\/])control[\\/]/.test(file.startsWith(root) ? file.slice(root.length) : file);
    read(file).split('\n').forEach((line, index) => {
      if (!/functions\s+deploy/i.test(line)) return;
      const aboutControl = inControl || /--workdir\s+control|wd-control|\bControl\b/.test(line) || line.includes(control.ref)
        || CONTROL_FUNCTIONS.some((name) => new RegExp(`functions\\s+deploy\\s+${name}\\b`).test(line));
      if (!aboutControl) return;
      if (/\b(never|not|refuse[sd]?|no longer)\b/i.test(line)) return;
      findings.push(`${file}:${index + 1}: ${line.trim()}`);
    });
  }
  return findings;
}

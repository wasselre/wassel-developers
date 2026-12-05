/**
 * Thin client for the Supabase Management API. No psql or Docker is needed. A company on its own
 * stack in Dammam is reached by a direct connection instead (runSql, lib/directDb.mjs).
 * The token comes from SUPABASE_ACCESS_TOKEN and is never printed.
 */
const API = 'https://api.supabase.com/v1';

/**
 * Retired hosted Supabase projects: deleted, or left alone and never used. wd-test and wd-control run on their own
 * stacks in Dammam, where the same ref is still their id (fleet.identity, apply-chain, control-chain, the keys' ref
 * claim); wd-mena left the fleet. No tool may call the Management API or a hosted address for them (a deleted one
 * answers 404): it refuses instead.
 */
export const DELETED_HOSTED = Object.freeze({
  rcuynkyurmclemfbccvj: { name: 'wd-test', onStack: true },
  kaosxpbflwxggptcfwyr: { name: 'wd-control', onStack: true },
  dcxgqapdrcxsgflyucdh: { name: 'wd-mena', onStack: false },
});

/** What to do instead, by how the refused call would have reached the hosted project. */
const INSTEAD = {
  sql: 'reach its database through FLEET_DB_TARGETS (docs/cloud-run.md)',
  deploy: 'bundle its functions with scripts/fleet/stack-functions.mjs and load them on the stack',
  tool: 'this tool calls the hosted project and is not rebuilt for Google yet (docs/fleet/google.md, "Later")',
};

/**
 * Why no hosted call (Management API, *.supabase.co, the pooler) may be made for this ref, or null when it may.
 * `via` says what the caller was about to do: 'sql' (a database statement), 'deploy' (functions), 'tool' (a web
 * address or the Management API; the default) or 'none' (no advice).
 */
export function hostedRefusal(ref, via = 'tool') {
  const retired = Object.hasOwn(DELETED_HOSTED, ref) ? DELETED_HOSTED[ref] : null;
  if (!retired) return null;
  const now = !retired.onStack ? 'has left the fleet (removed from fleet/companies.json, marked removed in the Control registry)'
    : via === 'none' ? 'runs on its own stack in Dammam' : `runs on its own stack in Dammam: ${INSTEAD[via] ?? INSTEAD.tool}`;
  return `${ref} (${retired.name}): its hosted Supabase project is retired (deleted, or left alone and never used); the company ${now}.`;
}

/** A company's hosted data address; refuses a retired project instead of calling an address that is not used. */
export function hostedOrigin(ref) {
  const refusal = hostedRefusal(ref, 'tool');
  if (refusal) throw new Error(refusal);
  return `https://${ref}.supabase.co`;
}

function token() {
  const value = process.env.SUPABASE_ACCESS_TOKEN;
  if (!value) throw new Error('SUPABASE_ACCESS_TOKEN is not set.');
  return value;
}

/** A dropped connection never reached the API, so asking again is safe. */
async function send(url, init) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fetch(url, init);
    } catch (error) {
      if (attempt === 4) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 3000));
    }
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  const refusal = hostedRefusal(/^\/projects\/([^/?]+)/.exec(path)?.[1]);
  if (refusal) throw new Error(`${method} ${path}: refused. ${refusal}`);
  const response = await send(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* the API answers some errors as plain text */ }
  if (!response.ok) {
    const detail = typeof data === 'string' ? data : data?.message ?? JSON.stringify(data);
    const error = new Error(`${method} ${path}: ${response.status} ${String(detail).slice(0, 1500)}`);
    error.status = response.status;
    throw error;
  }
  return data;
}

/**
 * Sends again after a gateway error. Such an error can arrive after the statement ran; chain
 * files are sent behind a guard (lib/apply.mjs), so a retry finds them recorded instead of
 * applying them twice.
 */
export async function retrying(send, { attempts = 4, delayMs = (attempt) => attempt * 5000 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await send();
    } catch (error) {
      if (!(error.status >= 500) || attempt === attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs(attempt)));
    }
  }
}

/**
 * Each company that runs on its own stack, and its database target (lib/directDb.mjs):
 * FLEET_DB_TARGETS, JSON {"<ref>": "<project/zone/server/secret[/user[/db[/port]]]>"}, plus the
 * one-company shorthand FLEET_DB_TARGET with FLEET_DB_REF. Company values, so from the shell.
 */
export function directTargets(env = process.env) {
  const targets = {};
  if (env.FLEET_DB_TARGETS?.trim()) {
    let parsed;
    try { parsed = JSON.parse(env.FLEET_DB_TARGETS); } catch { throw new Error('FLEET_DB_TARGETS must be JSON: {"<ref>": "<project/zone/server/secret>"}.'); }
    for (const [ref, target] of Object.entries(parsed ?? {})) targets[ref] = String(target);
  }
  if (env.FLEET_DB_TARGET?.trim()) {
    if (!env.FLEET_DB_REF?.trim()) throw new Error('FLEET_DB_TARGET needs FLEET_DB_REF, the company it is for.');
    targets[env.FLEET_DB_REF.trim()] = env.FLEET_DB_TARGET.trim();
  }
  return targets;
}

/** Companies that have moved off hosted Supabase: never sent to the Management API (FLEET_DB_MOVED, comma-separated refs). */
const movedRefs = (env) => new Set((env.FLEET_DB_MOVED ?? '').split(',').map((ref) => ref.trim()).filter(Boolean));

/**
 * A hosted project left behind by a move carries fleet.moved_to (created on the switch night,
 * docs/fleet/google.md). The Management API path refuses such a project, so a release can never land
 * on the old copy, whatever the shell says. Checked once per company per run.
 */
export const RETIRED_SQL = "SELECT to_regclass('fleet.moved_to') IS NOT NULL AS retired";
const hostedChecked = new Map();

const connections = new Map();

async function directConnection(ref, target, env, connectFn) {
  const cached = connections.get(ref);
  if (cached) {
    const db = await cached.catch(() => null);
    if (db && !db.dead) return db;
    connections.delete(ref);
  }
  const opening = (async () => {
    const { connect, parseTarget } = await import('./directDb.mjs');
    const open = connectFn ?? connect;
    // A dropped tunnel is opened again; a database bound to another company is never retried.
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await open(parseTarget(target), { readOnly: false, application: `wassel-release:${ref}`, env, expectRef: ref, allowUnbound: env.FLEET_DB_ALLOW_UNBOUND === ref });
      } catch (error) {
        if (/bound to/.test(error.message) || attempt === 3) throw error;
        await new Promise((resolve) => setTimeout(resolve, attempt * 5000));
      }
    }
  })();
  connections.set(ref, opening);
  opening.catch(() => connections.delete(ref));
  return opening;
}

/**
 * Runs one SQL text as one implicit transaction and returns the last statement's rows.
 *
 * A company on its own Supabase stack in Dammam (docs/cloud-run.md) has no Management API: when
 * it has a target (directTargets) the text goes over its own direct connection through Google's IAP
 * tunnel, opened only after the database proves it is that company (fleet.identity holds exactly its
 * ref), and opened again if it drops. Every other company stays on the Management API, unless it is
 * listed as moved (FLEET_DB_MOVED), its hosted project is deleted (DELETED_HOSTED) or marked retired
 * (fleet.moved_to).
 */
export async function runSql(ref, query, env = process.env, { connectFn, apiFn = api } = {}) {
  const target = directTargets(env)[ref];
  if (target) {
    const results = await (await directConnection(ref, target, env, connectFn)).query(query);
    return results[results.length - 1]?.rows ?? [];
  }
  if (movedRefs(env).has(ref)) throw new Error(`${ref} runs on its own stack (FLEET_DB_MOVED): give it a target in FLEET_DB_TARGETS. Its old hosted project is never used.`);
  const refusal = hostedRefusal(ref, 'sql');
  if (refusal) throw new Error(refusal);
  const hosted = (sql) => retrying(() => apiFn(`/projects/${ref}/database/query`, { method: 'POST', body: { query: sql } }));
  if (!hostedChecked.has(ref)) hostedChecked.set(ref, hosted(RETIRED_SQL).then((rows) => rows?.[0]?.retired === true));
  if (await hostedChecked.get(ref).catch((error) => { hostedChecked.delete(ref); throw error; })) {
    throw new Error(`${ref}'s hosted project is retired (fleet.moved_to): the company runs on its own stack; give it a target in FLEET_DB_TARGETS.`);
  }
  return hosted(query);
}

export { stripOuterTransaction } from './chain.mjs';

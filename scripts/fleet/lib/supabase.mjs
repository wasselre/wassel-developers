/**
 * Thin client for the Supabase Management API. No psql or Docker is needed. A company on its own
 * stack in Dammam is reached by a direct connection instead (runSql, lib/directDb.mjs).
 * The token comes from SUPABASE_ACCESS_TOKEN and is never printed.
 */
const API = 'https://api.supabase.com/v1';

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

let direct = null;

/**
 * Runs one SQL text as one implicit transaction and returns the last statement's rows.
 *
 * A company on its own Supabase stack in Dammam (docs/cloud-run.md) has no Management API: with
 * FLEET_DB_TARGET set (project/zone/instance/secret, lib/directDb.mjs) the text goes over one direct
 * connection through Google's IAP tunnel instead, for the company named in FLEET_DB_REF only. The
 * release ledger's identity guard (lib/apply.mjs) still refuses a database bound to another company.
 */
export async function runSql(ref, query, env = process.env) {
  if (!env.FLEET_DB_TARGET) return retrying(() => api(`/projects/${ref}/database/query`, { method: 'POST', body: { query } }));
  if (env.FLEET_DB_REF !== ref) throw new Error(`FLEET_DB_TARGET is set for ${env.FLEET_DB_REF || 'no company (set FLEET_DB_REF)'}, not ${ref}.`);
  if (!direct || direct.ref !== ref) {
    const { connect, parseTarget } = await import('./directDb.mjs');
    direct = { ref, db: connect(parseTarget(env.FLEET_DB_TARGET), { readOnly: false, application: `wassel-release:${ref}`, env }) };
    direct.db.catch(() => { direct = null; });
  }
  const results = await (await direct.db).query(query);
  return results[results.length - 1]?.rows ?? [];
}

export { stripOuterTransaction } from './chain.mjs';

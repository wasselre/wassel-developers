/**
 * Thin client for the Supabase Management API. No psql or Docker is needed.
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

/** Runs one SQL text as one implicit transaction. */
export async function runSql(ref, query) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await api(`/projects/${ref}/database/query`, { method: 'POST', body: { query } });
    } catch (error) {
      // Gateway errors arrive before the statement reaches Postgres; a statement that did run
      // fails loudly on the retry, because migrations are not repeatable.
      if (!(error.status >= 500) || attempt === 4) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 5000));
    }
  }
}

/** Outer BEGIN/COMMIT would fight the API's own transaction. */
export const stripOuterTransaction = (sql) => sql
  .replace(/^\s*(?:--[^\n]*\n|\s)*BEGIN\s*;/i, (match) => match.replace(/BEGIN\s*;/i, ''))
  .replace(/COMMIT\s*;\s*(?:--[^\n]*\s*)*$/i, '');

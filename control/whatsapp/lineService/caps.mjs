// Push each client's effective Wassel-line limits (set in Wassel HQ) to that client's own app, through the
// existing signed line-service callback (`POST /api/whatsapp/line-order-callback`, timestamped HMAC with the
// client's line-service key). wd-control never holds a client's service key and never reads a client database.
//
// Body: { event_id, action: 'line_caps', version, caps: { client, numbers: [{ phone_e164, caps }] } }
// The client stores a version only when it is newer than the one it has, so retries and reordering are safe.
import { companyCallbackUrl, signedJsonRequest } from '../lib/security.mjs';

function capsValues(effective) {
  const values = {};
  for (const [name, entry] of Object.entries(effective ?? {})) values[name] = entry?.value ?? null;
  return values;
}

/** The callback body for one client's limits, values only (HQ keeps where each came from). */
export function capsCallbackBody(payload) {
  const version = Number(payload?.version);
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('A caps version is required');
  return {
    event_id: `caps:${payload.company}:${version}`,
    action: 'line_caps',
    version,
    caps: {
      client: capsValues(payload.client),
      numbers: (payload.numbers ?? []).map((row) => ({ phone_e164: row.phone_e164, caps: capsValues(row.caps) })),
    },
  };
}

/**
 * Deliver every due client's newest limits. `companyFor(slug)` returns `{ callback_origin, key_secret_name }`
 * (the same company record the receiver uses); `resolveSecret` reads the Vault key. Without `fetchImpl` this is a
 * dry run that returns the signed requests it would send.
 */
export async function deliverCaps({ db, companyFor, resolveSecret, fetchImpl, now, limit = 20 } = {}) {
  if (!db?.query) throw new Error('A control database client is required');
  const due = (await db.query('SELECT * FROM control_private.wa_caps_outbox_due($1)', [limit])).rows;
  const results = [];
  for (const row of due) {
    let error = null;
    let request = null;
    try {
      const payload = (await db.query('SELECT control_private.wa_caps_for_company($1) AS value', [row.company])).rows[0]?.value;
      const body = capsCallbackBody({ ...payload, version: Number(row.version) });
      const company = await companyFor?.(row.company);
      if (!company?.callback_origin || !company?.key_secret_name) throw new Error('company_not_wired');
      const secret = await resolveSecret?.(company.key_secret_name);
      if (typeof secret !== 'string' || !secret) throw new Error('signing_key_unavailable');
      request = signedJsonRequest({ url: companyCallbackUrl(company.callback_origin, '/api/whatsapp/line-order-callback'), secret, body, now });
      if (typeof fetchImpl !== 'function') { results.push({ company: row.company, version: Number(row.version), dryRun: true, request: { url: request.url, body: request.body } }); continue; }
      const response = await fetchImpl(request.url, { method: 'POST', headers: request.headers, body: request.body, signal: AbortSignal.timeout(15_000) });
      if (!response?.ok) throw new Error(`company_refused_${Number(response?.status ?? 0)}`);
    } catch (cause) {
      error = /^[a-z0-9_]+$/.test(cause?.message ?? '') ? cause.message : 'delivery_failed';
    }
    await db.query('SELECT control_private.wa_caps_outbox_attempt($1, $2, $3, $4)', [row.company, row.version, error === null, error]);
    results.push({ company: row.company, version: Number(row.version), delivered: error === null, ...(error ? { error } : {}) });
  }
  return results;
}

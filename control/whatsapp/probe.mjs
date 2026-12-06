import { randomUUID } from 'node:crypto';
import { companyCallbackUrl, httpsUrl, signedJsonRequest } from './lib/security.mjs';

function sessionPayload(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.sessions)) return value.sessions;
  throw new Error('Gateway returned an invalid session list');
}

export function diffProbe(prev = {}, now = {}) {
  const state = {};
  const changes = [];
  for (const [session, observation] of Object.entries(now)) {
    const before = prev[session];
    const failed = observation.gatewayReachable === false || observation.reachable === false || !observation.status;
    const failures = failed ? (before?.failures ?? 0) + 1 : 0;
    const status = failed
      ? failures >= 2 ? 'UNREACHABLE' : before?.status ?? 'UNKNOWN'
      : observation.status;
    const current = { ...observation, session, status, failures };
    state[session] = current;
    if (status !== 'UNKNOWN' && before?.status !== status) {
      changes.push({
        session,
        status,
        at: observation.at,
        source: 'probe',
        company: observation.company,
        gateway: observation.gateway,
        tenant: observation.tenant,
      });
    }
  }
  return { state, changes };
}

async function responseJson(response, failure) {
  if (response?.ok === false || Number(response?.status ?? 200) >= 400) throw new Error(failure);
  return response.json();
}

export async function collectGatewayProbe({ gateway, fetchImpl, resolveTenantKey, now = new Date(), prev = {} }) {
  if (gateway.status !== 'active') return {};
  const at = (now instanceof Date ? now : new Date(now)).toISOString();
  const origin = httpsUrl(gateway.origin).origin;
  const observations = {};
  if (typeof fetchImpl !== 'function') {
    for (const tenant of gateway.tenants ?? []) {
      for (const session of tenant.sessions ?? []) {
        observations[session] = { company: tenant.company, gateway: gateway.id, tenant: tenant.tenant, at, status: null, reachable: null, dryRun: true };
      }
    }
    return observations;
  }
  let gatewayReachable = false;
  try {
    const response = await fetchImpl(`${origin}/healthz`, { method: 'GET', signal: AbortSignal.timeout(5000) });
    const health = await responseJson(response, 'Gateway health failed');
    gatewayReachable = health?.gatewayReachable === true;
  } catch {
    gatewayReachable = false;
  }
  for (const tenant of (gateway.tenants ?? []).filter(item => !item.removed_at)) {
    const previous = Object.entries(prev).filter(([, value]) => value.gateway === gateway.id && value.tenant === tenant.tenant);
    if (!gatewayReachable) {
      for (const [session, value] of previous) {
        observations[session] = { ...value, at, status: null, reachable: false, gatewayReachable: false };
      }
      continue;
    }
    try {
      const key = await resolveTenantKey(tenant.key_secret_name);
      const response = await fetchImpl(`${origin}/waha/api/sessions`, {
        method: 'GET', headers: { 'x-app-proxy-secret': key }, signal: AbortSignal.timeout(5000),
      });
      const sessions = sessionPayload(await responseJson(response, 'Tenant sessions failed'));
      for (const session of sessions) {
        if (typeof session?.name !== 'string' || !session.name.startsWith(`app_${tenant.tenant}_`)) continue;
        observations[session.name] = {
          company: tenant.company, gateway: gateway.id, tenant: tenant.tenant,
          at, status: session.status ?? null, reachable: session.status != null, gatewayReachable: true,
        };
      }
    } catch {
      for (const [session, value] of previous) {
        observations[session] = { ...value, at, status: null, reachable: false, gatewayReachable: true };
      }
    }
  }
  return observations;
}

export async function postProbeChange({ change, company, resolveSecret, fetchImpl, eventId = randomUUID(), now }) {
  const reference = company.webhook_key_secret_name ?? company.key_secret_name;
  const secret = typeof resolveSecret === 'function' ? await resolveSecret(reference) : null;
  if (typeof secret !== 'string' || !secret) throw new Error('The company probe signing key is unavailable');
  const body = { event_id: eventId, session: change.session, status: change.status, at: change.at, source: 'probe' };
  const request = signedJsonRequest({
    url: companyCallbackUrl(company.callback_origin ?? company.origin, '/api/whatsapp/line-probe'),
    secret, body, now,
  });
  if (typeof fetchImpl !== 'function') return { dryRun: true, eventId, request };
  const response = await fetchImpl(request.url, {
    method: request.method, headers: request.headers, body: request.body, signal: AbortSignal.timeout(15_000),
  });
  if (response?.ok === false || Number(response?.status ?? 200) >= 400) throw new Error('The company refused the line probe');
  return { ok: true, eventId };
}

export async function runProbe({
  gateways = [], prev = {}, fetchImpl, resolveTenantKey, resolveSecret,
  companies = {}, now = new Date(), db,
} = {}) {
  const observations = {};
  for (const gateway of gateways) Object.assign(observations, await collectGatewayProbe({ gateway, fetchImpl, resolveTenantKey, now, prev }));
  const { state, changes } = diffProbe(prev, observations);
  const alerts = changes.map(change => ({
    kind: change.status === 'WORKING' ? 'whatsapp_line_recovered' : 'whatsapp_line_probe',
    company: change.company, gateway_id: change.gateway, session: change.session,
    detail: { status: change.status, at: change.at, source: 'probe' },
  }));
  const callbacks = [];
  for (const change of changes) {
    const company = companies[change.company];
    callbacks.push(company
      ? await postProbeChange({ change, company, resolveSecret, fetchImpl, now })
      : { dryRun: true, reason: 'company callback settings unavailable' });
  }
  if (db?.query) {
    for (const alert of alerts) {
      await db.query(
        `INSERT INTO public.wa_ops_alerts(kind, company, gateway_id, session, detail)
         VALUES ($1, $2, $3, $4, $5::text::jsonb)`,
        [alert.kind, alert.company, alert.gateway_id, alert.session, JSON.stringify(alert.detail)],
      );
    }
  }
  return { state, changes, alerts, callbacks };
}

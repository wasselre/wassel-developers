/**
 * What /api/ejar does, apart from HTTP: each action reads under the caller's own access, calls
 * Ejar through the connector, and records Ejar's answer through a service-role function. Kept
 * free of Vercel and Supabase types so it runs the same against the fake Ejar in tests and,
 * later, in the in-Kingdom environment. docs/ejar-connector.md, "Routes".
 *
 * Three documented calls only:
 * - `activate`: CreateActivationRequest (UAT-03, UAT-06) for the office, under `pm.ejar.office`;
 * - `check_link`: one documented read (GetBrokerageAgreements, UAT-33) with the office's BO UUID,
 *   under `pm.ejar.office`. ASSUMED: Ejar refuses a business call (403) until the manager approves
 *   the SMS, because the documents publish no call to read the request's state;
 * - `contract_status`: GetContractStatus (UAT-22) for a contract registered on Ejar, under
 *   `pm.ejar.send`.
 * Nothing here sends a contract, approves for a party, or moves money.
 */
import { EjarClient } from './client';
import { EjarError } from './errors';
import type { EjarConnection } from './transport';

export type EjarRouteAction = 'activate' | 'check_link' | 'contract_status';
export const EJAR_ROUTE_ACTIONS: readonly EjarRouteAction[] = ['activate', 'check_link', 'contract_status'];

/** The database calls the route makes. `caller` runs as the signed-in person; `service` as the server. */
export interface EjarRouteDb {
  caller(fn: string, args?: Record<string, unknown>): Promise<unknown>;
  service(fn: string, args?: Record<string, unknown>): Promise<unknown>;
}

export interface EjarRouteDeps {
  db: EjarRouteDb;
  /** Throws when the deployment has no Ejar connection configured. */
  connection(): EjarConnection;
  fetchImpl: typeof fetch;
}

export interface EjarRouteResult {
  status: number;
  body: {
    ok?: boolean;
    /** A stable code the screen words (`ejarRouteWords`), never shown as is. */
    error?: string;
    /** Ejar's own text, when Ejar refused. */
    ejar?: { ar: string | null; en: string | null; code: string | null };
    [key: string]: unknown;
  };
}

/** A refusal from one of our database functions: `code: text`, raised with a WS4xx state. */
export class EjarDbRefusal extends Error {
  constructor(readonly code: string, readonly httpStatus: number) {
    super(code);
  }
}

interface OfficeTarget {
  cr_number?: string | null;
  unified_number?: string | null;
  fal_number?: string | null;
  fal_expires_on?: string | null;
  fal_expired?: boolean;
  ejar_registered?: boolean;
  activation_status?: string;
  actor?: string;
}

interface Link {
  bo_uuid?: string | null;
  activation_status?: string;
  request_number?: string | null;
}

const fail = (status: number, error: string, extra: Record<string, unknown> = {}): EjarRouteResult => ({ status, body: { error, ...extra } });

function ejarFailure(e: EjarError): EjarRouteResult {
  const ejar = { ar: e.messageAr, en: e.messageEn, code: e.code };
  if (e.kind === 'safety') return fail(422, 'ejar_refused_locally', { ejar: { ar: null, en: e.message, code: null } });
  if (e.kind === 'rate_limited' || e.kind === 'unavailable') return fail(503, 'ejar_unavailable', { ejar });
  if (e.kind === 'auth' && e.operation === 'Login') return fail(502, 'ejar_credentials', { ejar });
  return fail(502, 'ejar_refused', { ejar, kind: e.kind });
}

/** What Ejar's documents say the office needs before a request (UAT-03 §4), checked again on the server. */
export function officeMissing(o: OfficeTarget): string[] {
  const out: string[] = [];
  if (!o.ejar_registered) out.push('ejar_registered');
  if (!o.fal_number || !o.fal_expires_on) out.push('fal');
  else if (o.fal_expired) out.push('fal_expired');
  if (!o.cr_number && !o.unified_number) out.push('cr');
  return out;
}

export async function runEjarAction(action: string, body: Record<string, unknown>, deps: EjarRouteDeps): Promise<EjarRouteResult> {
  if (!(EJAR_ROUTE_ACTIONS as readonly string[]).includes(action)) return fail(400, 'unknown_action');
  try {
    if (action === 'activate') return await activate(deps);
    if (action === 'check_link') return await checkLink(deps);
    return await contractStatus(body, deps);
  } catch (e) {
    if (e instanceof EjarDbRefusal) return fail(e.httpStatus, e.code);
    if (e instanceof EjarError) return ejarFailure(e);
    throw e;
  }
}

function platform(deps: EjarRouteDeps): EjarClient | EjarRouteResult {
  try {
    return EjarClient.create(deps.connection(), deps.fetchImpl);
  } catch {
    return fail(503, 'ejar_not_configured');
  }
}

async function activate(deps: EjarRouteDeps): Promise<EjarRouteResult> {
  const office = (await deps.db.caller('app_pm_ejar_activation_target')) as OfficeTarget;
  if (office.activation_status === 'pending' || office.activation_status === 'approved') return fail(409, 'ejar_link_open');
  const missing = officeMissing(office);
  if (missing.length) return fail(422, 'ejar_office_incomplete', { missing });
  const client = platform(deps);
  if (!(client instanceof EjarClient)) return client;
  // Send one number only (UAT-06): the CR when there is one, else the unified number.
  const crNumber = String(office.cr_number || office.unified_number);
  try {
    const answer = await client.requestActivation({ crNumber, requestedServices: ['ecrs'] });
    await deps.db.service('app_pm_ejar_office_activation', { p_payload: { status: 'pending', bo_uuid: answer.uuid, request_number: answer.request_number, requested_by: office.actor } });
    return { status: 200, body: { ok: true, activation_status: 'pending', request_number: answer.request_number } };
  } catch (e) {
    if (e instanceof EjarError && e.kind === 'activation') {
      await deps.db.service('app_pm_ejar_office_activation', {
        p_payload: { status: 'refused', code: e.code ?? 'other', detail: { ar: e.messageAr, en: e.messageEn }, requested_by: office.actor },
      });
      return fail(409, 'ejar_activation_refused', { ejar: { ar: e.messageAr, en: e.messageEn, code: e.code } });
    }
    throw e;
  }
}

async function checkLink(deps: EjarRouteDeps): Promise<EjarRouteResult> {
  await deps.db.caller('app_pm_ejar_activation_target');
  const link = (await deps.db.service('app_pm_ejar_link')) as Link;
  if (link.activation_status === 'approved') return { status: 200, body: { ok: true, activation_status: 'approved' } };
  if (link.activation_status !== 'pending' || !link.bo_uuid) return fail(409, 'ejar_no_request');
  const client = platform(deps);
  if (!(client instanceof EjarClient)) return client;
  try {
    await client.forOffice(link.bo_uuid).getBrokerageAgreements(1);
  } catch (e) {
    // ASSUMED (see the top of this file): Ejar refuses the office's calls until the manager approves.
    if (e instanceof EjarError && e.kind === 'auth' && e.httpStatus === 403 && e.operation !== 'Login') {
      return { status: 200, body: { ok: true, activation_status: 'pending' } };
    }
    throw e;
  }
  await deps.db.service('app_pm_ejar_office_activation', { p_payload: { status: 'approved' } });
  return { status: 200, body: { ok: true, activation_status: 'approved' } };
}

async function contractStatus(body: Record<string, unknown>, deps: EjarRouteDeps): Promise<EjarRouteResult> {
  const operationId = typeof body.operationId === 'string' ? body.operationId : '';
  if (!/^[0-9a-f-]{36}$/i.test(operationId)) return fail(400, 'operation_required');
  const target = (await deps.db.caller('app_pm_ejar_status_target', { p_operation: operationId })) as { contract_number: string; actor: string };
  const link = (await deps.db.service('app_pm_ejar_link')) as Link;
  if (link.activation_status !== 'approved' || !link.bo_uuid) return fail(409, 'ejar_not_linked');
  const client = platform(deps);
  if (!(client instanceof EjarClient)) return client;
  const status = await client.forOffice(link.bo_uuid).getStatus(target.contract_number);
  const recorded = await deps.db.service('app_pm_ejar_status_reading', {
    p_payload: { operation_id: operationId, contract_status: status.contract_status, status_date: status.status_date, actor: target.actor },
  });
  return { status: 200, body: { ok: true, ejar_status: status.contract_status, status_date: status.status_date, recorded } };
}

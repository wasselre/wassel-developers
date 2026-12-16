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
 *   `pm.ejar.send`;
 * - `send_lease`: sends one lease as one job (journey.ts), under `pm.ejar.send`: the brokerage agreement first,
 *   then the contract's steps, then, once Ejar registers it, its PDF on the lease. Each call goes as far as Ejar allows
 *   and resumes from the saved step; the state is kept by service-role functions (migration 20261228300000);
 * - `cancel_send`: closes a send not yet submitted (archiving its Ejar draft), under `pm.ejar.send`.
 * Nothing here approves for a party or moves money.
 */
import { EjarClient } from './client';
import { EjarError } from './errors';
import type { EjarConnection } from './transport';
import { draftArchive, runLeaseJourney, type LeaseJourneyRefusal, type LeaseJourneyState, type LeasePackage, type LeasePerson } from './journey';
import type { BillingType, CreateContractInput, EjarFeesPaidBy } from './types';

export type EjarRouteAction = 'activate' | 'check_link' | 'contract_status' | 'send_lease' | 'cancel_send';
export const EJAR_ROUTE_ACTIONS: readonly EjarRouteAction[] = ['activate', 'check_link', 'contract_status', 'send_lease', 'cancel_send'];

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
  /** Keeps a file in the company's own storage (the registered contract's PDF); the database then records it once. */
  storeFile?: (path: string, bytes: Uint8Array, contentType: string) => Promise<void>;
  now?: () => Date;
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
    if (action === 'send_lease') return await sendLease(body, deps);
    if (action === 'cancel_send') return await cancelSend(body, deps);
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

// ---------------------------------------------------------------- send a lease (A5, A11, A12)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface DbJourney {
  id: string; step: LeaseJourneyState['step']; status: LeaseJourneyState['status']; attempting: LeaseJourneyState['attempting'];
  contract_id: string | null; contract_number: string | null; last_write_at: string | null; entities: Record<string, string> | null;
  refusal: (Omit<LeaseJourneyRefusal, 'ownerPartyIds'> & { owner_party_ids?: string[] }) | null; pdf_saved: boolean;
}
interface DbPerson { party_id: string; name: string; kind: 'person' | 'organisation'; id_type: LeasePerson['idType'] | null; id_number: string | null;
  birth_date?: string | null; birth_date_type?: 'hijri' | 'gregorian' | null; org_registration_date?: string | null }
interface DbClaim {
  token: string; bo_uuid: string; pdf_path: string; journey: DbJourney; known_contract_ids: string[] | null; version_changed_after_submit?: boolean;
  package: { contract: CreateContractInput; property_id: string; unit_ids: string[]; unit_rent: number | string; billing_type: BillingType;
    deposit: number | string; iban: { iban_number: string; alias_name: string } | null; owners: DbPerson[]; tenants: DbPerson[]; fees_paid_by: EjarFeesPaidBy };
}

export function journeyFromDb(j: DbJourney): LeaseJourneyState {
  const { owner_party_ids, ...refusal } = j.refusal ?? {} as NonNullable<DbJourney['refusal']>;
  return {
    id: j.id, step: j.step, status: j.status, attempting: j.attempting ?? null, contractId: j.contract_id ?? null, contractNumber: j.contract_number ?? null,
    lastWriteAt: j.last_write_at ?? null, entities: j.entities ?? {}, pdfSaved: !!j.pdf_saved,
    refusal: j.refusal ? { ...refusal, ...(owner_party_ids ? { ownerPartyIds: owner_party_ids } : {}) } as LeaseJourneyRefusal : null,
  };
}

export function journeyToDb(s: LeaseJourneyState, token: string, release = false): Record<string, unknown> {
  const { ownerPartyIds, ...refusal } = s.refusal ?? {} as LeaseJourneyRefusal;
  return {
    id: s.id, token, step: s.step, status: s.status, attempting: s.attempting, contract_id: s.contractId, contract_number: s.contractNumber,
    last_write_at: s.lastWriteAt, entities: s.entities, release,
    refusal: s.refusal ? { ...refusal, ...(ownerPartyIds ? { owner_party_ids: ownerPartyIds } : {}) } : null,
  };
}

const person = (p: DbPerson): LeasePerson => ({
  partyId: p.party_id, name: p.name, kind: p.kind, idType: (p.id_type ?? 'other') as LeasePerson['idType'], idNumber: p.id_number ?? '',
  birthDate: p.birth_date ?? null, birthDateType: p.birth_date_type ?? null, orgRegistrationDate: p.org_registration_date ?? null,
});

export function packageFromDb(p: DbClaim['package']): LeasePackage {
  const deposit = Number(p.deposit ?? 0);
  return {
    contract: { ...p.contract, custom_terms_accepted: false },
    propertyId: String(p.property_id), unitIds: p.unit_ids.map(String), unitRent: Number(p.unit_rent), billingType: p.billing_type,
    owners: p.owners.map(person), tenants: p.tenants.map(person), feesPaidBy: p.fees_paid_by,
    financial: {
      security_deposit_required: deposit > 0, ...(deposit > 0 ? { security_deposit: { amount: String(deposit), currency: 'SAR' as const } } : {}),
      late_fees_charged_required: false, brokerage_fee_required: false,
      ...(p.iban ? { iban_number: p.iban.iban_number, iban_belong_to: 'lessor' as const } : {}),
    },
  };
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The send as the caller may see it (app_pm_ejar_journey, under their own access: owners named only when visible). */
async function journeyRead(deps: EjarRouteDeps, leaseId: string): Promise<Record<string, unknown> | null> {
  try { return (await deps.db.caller('app_pm_ejar_journey', { p_lease: leaseId })) as Record<string, unknown>; } catch { return null; }
}

async function sendLease(body: Record<string, unknown>, deps: EjarRouteDeps): Promise<EjarRouteResult> {
  const leaseId = typeof body.leaseId === 'string' ? body.leaseId : '';
  if (!UUID.test(leaseId)) return fail(400, 'lease_required');
  const fees = body.feesPaidBy;
  if (fees !== undefined && fees !== 'brokerage_office' && fees !== 'lessor') return fail(400, 'ejar_fees_payer');
  const target = (await deps.db.caller('app_pm_ejar_send_target', { p_lease: leaseId })) as { lease_id: string; actor: string };
  const client = platform(deps);
  if (!(client instanceof EjarClient)) return client;
  if (!deps.storeFile) return fail(503, 'ejar_not_configured');
  const claim = (await deps.db.service('app_pm_ejar_journey_claim', { p_payload: { lease_id: target.lease_id, actor: target.actor, fees_paid_by: fees ?? null } })) as DbClaim;
  const now = deps.now ?? (() => new Date());
  const storeFile = deps.storeFile;
  const store = {
    save: async (s: LeaseJourneyState) => { await deps.db.service('app_pm_ejar_journey_save', { p_payload: journeyToDb(s, claim.token) }); },
    savePdf: async (s: LeaseJourneyState, pdf: Uint8Array) => {
      // The database fixed the path when the send started, so a repeat overwrites the same object and
      // app_pm_ejar_journey_pdf records it once.
      await storeFile(claim.pdf_path, pdf, 'application/pdf');
      await deps.db.service('app_pm_ejar_journey_pdf', { p_payload: { id: s.id, token: claim.token, path: claim.pdf_path, size: pdf.byteLength, sha256: await sha256(pdf) } });
    },
  };
  let warnings: Array<Record<string, unknown>> = claim.version_changed_after_submit ? [{ code: 'lease_changed_after_submit' }] : [];
  let state: LeaseJourneyState;
  try {
    const out = await runLeaseJourney({ office: client.forOffice(claim.bo_uuid), pkg: packageFromDb(claim.package), state: journeyFromDb(claim.journey), store,
      knownContractIds: claim.known_contract_ids ?? [], now });
    state = out.state;
    warnings = [...warnings, ...out.warnings];
  } finally {
    // Only the lock is released: the step, Ejar's ids and the write in flight stay as the journey last saved them, so a
    // send stopped half way (a database or storage failure, a crash) resumes from there and never makes a second draft.
    await deps.db.service('app_pm_ejar_journey_release', { p_payload: { id: claim.journey.id, token: claim.token } }).catch(() => undefined);
  }
  const view = (await journeyRead(deps, target.lease_id)) ?? { status: state.status, step: state.step, contract_number: state.contractNumber, pdf_saved: state.pdfSaved,
    archive_by: draftArchive(state, now())?.archiveBy ?? null, refusal: state.refusal ? { code: state.refusal.code, step: state.refusal.step ?? null, next: state.refusal.next ?? null, owners: [] } : null };
  const code = state.refusal?.code;
  const owners = ((view.refusal as { owners?: Array<string | null> } | null)?.owners ?? []).filter((n): n is string => !!n);
  if (state.status === 'registered' && code === 'ejar_pdf_not_given') return fail(502, 'ejar_pdf_not_given', { ejar: state.refusal?.ejar, journey: view });
  if (state.status === 'refused' && code === 'ejar_brokerage_missing') return fail(409, 'ejar_brokerage_missing', { owners, journey: view });
  if (state.status === 'refused' && code === 'ejar_refused') return fail(502, 'ejar_refused', { ejar: state.refusal?.ejar, journey: view });
  if (state.status === 'refused' || state.status === 'archived') return fail(409, code ?? 'ejar_refused', { journey: view });
  if (state.status === 'failed') {
    return code === 'ejar_refused_locally' ? fail(422, code, { journey: view, ejar: state.refusal?.ejar }) : fail(503, code ?? 'ejar_unavailable', { journey: view });
  }
  return { status: 200, body: { ok: true, journey: view, warnings } };
}

/**
 * Closes a send that cannot go on (the lease changed, a draft a person must look at). The send's contract is read on
 * Ejar first: a draft is archived, one already archived or gone needs nothing, and any other state (submitted after an
 * unanswered submit, or by hand on Ejar's site) is refused, because cancelling it here would let the next send submit a
 * second contract; it is settled on Ejar. Then the send is marked cancelled and the next send starts afresh. A draft the
 * send never learned of (a lost "make the draft" that no read could tie to this lease) may remain on Ejar until Ejar
 * archives it after 7 days.
 */
async function cancelSend(body: Record<string, unknown>, deps: EjarRouteDeps): Promise<EjarRouteResult> {
  const leaseId = typeof body.leaseId === 'string' ? body.leaseId : '';
  if (!UUID.test(leaseId)) return fail(400, 'lease_required');
  const target = (await deps.db.caller('app_pm_ejar_send_target', { p_lease: leaseId })) as { lease_id: string; actor: string };
  const claim = (await deps.db.service('app_pm_ejar_journey_cancel_claim', { p_payload: { lease_id: target.lease_id, actor: target.actor } })) as
    { token: string; bo_uuid: string; journey: DbJourney; draft: boolean };
  const state = journeyFromDb(claim.journey);
  try {
    if (claim.draft && state.contractId) {
      const client = platform(deps);
      if (!(client instanceof EjarClient)) return client;
      const office = client.forOffice(claim.bo_uuid);
      let onEjar: string | null = null;
      try { onEjar = (await office.getContract(state.contractId)).state; } catch (e) {
        // Gone from Ejar: nothing to undo. Any other failure (Ejar not answering) changes nothing here.
        if (!(e instanceof EjarError) || e.kind !== 'not_found') throw e;
      }
      if (onEjar === 'draft') await office.archiveDraft(state.contractId); // a refusal here is not swallowed: nothing is cancelled
      else if (onEjar !== null && onEjar !== 'archived') {
        // Submitted already (an unanswered submit, or by hand on Ejar's site): the send follows it to the parties' approval.
        await deps.db.service('app_pm_ejar_journey_save', { p_payload: journeyToDb({ ...state, step: 'awaiting_parties', status: 'awaiting_parties', attempting: null, refusal: null }, claim.token) });
        return fail(409, 'ejar_send_submitted', { ejar_state: onEjar, journey: (await journeyRead(deps, target.lease_id)) ?? undefined });
      }
    }
    await deps.db.service('app_pm_ejar_journey_save', { p_payload: journeyToDb({ ...state, status: 'cancelled', attempting: null,
      refusal: { code: 'ejar_send_cancelled', step: state.step, next: 'send_again' } }, claim.token, true) });
  } finally {
    await deps.db.service('app_pm_ejar_journey_release', { p_payload: { id: claim.journey.id, token: claim.token } }).catch(() => undefined);
  }
  return { status: 200, body: { ok: true, journey: (await journeyRead(deps, target.lease_id)) ?? { status: 'none' } } };
}

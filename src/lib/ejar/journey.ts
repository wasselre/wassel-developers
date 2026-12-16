/**
 * Sending one lease to Ejar as one job (plan A5, with A11 and A12): the contract steps for one lease
 * version, driven through the office's client, with every Ejar id saved as it goes.
 *
 * Rules this module keeps:
 * - **Nothing twice.** Before a step that creates something on Ejar, the journey saves which step it is
 *   about to send (`attempting`). If the answer is lost (a timeout, a crash, a server error), the next run
 *   reads Ejar first and only sends again when Ejar shows the step was not done. Every step re-reads
 *   before it writes, so a run can resume from the saved step after a crash.
 * - **Unknown is a state.** Any failure while a write is in flight (a lost or unreadable answer, a conflict, a
 *   refusal) leaves the journey `unknown` with that write kept; it is never reported as sent or as failed. After a
 *   lost "make the draft", a draft is adopted only when exactly one on Ejar is surely this lease's; otherwise a person
 *   decides, and the journey never makes a second draft by itself.
 * - **The brokerage agreement first (A11).** Ejar needs an active brokerage agreement between the office
 *   and the owner, made only on Ejar's website. Without one, nothing is sent and the refusal names the owner.
 * - **The 7-day archive.** Ejar archives a draft not updated for 7 days (UAT-10/20). The journey says when
 *   the draft will be archived and warns from day 5.
 * - **The contract PDF once (A12).** Once Ejar registers the contract, its PDF is downloaded and handed to
 *   the store, which keeps it exactly once; a saved PDF is never downloaded again.
 *
 * Pure: no Vercel, Supabase or browser types. The caller passes the office's client, the lease's package
 * (read from the database by the service role) and a store that saves the state through a service-role
 * function. docs/ejar-connector.md, "Sending a lease".
 */
import type { EjarClient } from './client';
import { EjarError } from './errors';
import { MANDATORY_TERM_TEMPLATE_IDS } from './types';
import type { BillingType, CreateContractInput, EjarFeesPaidBy, FinancialInformationInput, IdType } from './types';

/** The steps, in Ejar's order (UAT-09 … UAT-23). */
export const LEASE_JOURNEY_STEPS = [
  'brokerage', 'contract', 'units', 'parties', 'financial', 'rent', 'rental_fee', 'terms', 'submit', 'awaiting_parties', 'document', 'done',
] as const;
export type LeaseJourneyStep = (typeof LEASE_JOURNEY_STEPS)[number];

/** `cancelled` is set only by the cancel action (routeActions.ts), never by the journey itself. */
export const LEASE_JOURNEY_STATUSES = ['running', 'unknown', 'refused', 'failed', 'awaiting_parties', 'registered', 'archived', 'cancelled'] as const;
export type LeaseJourneyStatus = (typeof LEASE_JOURNEY_STATUSES)[number];

/** The next step a stopped send offers the person. */
export type LeaseJourneyNext = 'send_again' | 'cancel_and_send' | 'create_agreement' | 'check_on_ejar' | 'fetch_pdf' | 'try_later';

/** Why a journey stopped, in codes the screen words (EJAR_ROUTE_WORDS). Ejar's own text is kept when it sent some. */
export interface LeaseJourneyRefusal {
  code: string;
  step?: LeaseJourneyStep;
  /** The owners without a brokerage agreement, by name (A11). */
  owners?: string[];
  /** The same owners as the lease's people, so readiness can name them to whoever may see them. */
  ownerPartyIds?: string[];
  /** What the person does next, kept with the reason so the panel shows both after a reload. */
  next?: LeaseJourneyNext;
  ejar?: { ar: string | null; en: string | null; code: string | null };
}

export interface LeaseJourneyState {
  id: string;
  step: LeaseJourneyStep;
  status: LeaseJourneyStatus;
  /** The write step sent and not yet confirmed. Set before sending; the next run reads Ejar before sending it again. */
  attempting: LeaseJourneyStep | null;
  contractId: string | null;
  contractNumber: string | null;
  /** The last time the journey changed the draft on Ejar: Ejar archives a draft 7 days after its last update. */
  lastWriteAt: string | null;
  /** Ejar's ids for the people sent (party id → Ejar entity id). */
  entities: Record<string, string>;
  refusal: LeaseJourneyRefusal | null;
  pdfSaved: boolean;
}

export interface LeasePerson {
  partyId: string;
  name: string;
  kind: 'person' | 'organisation';
  /** Ejar's id type (UAT-25), or 'organization' for a company found by its CR (UAT-26). */
  idType: IdType | 'organization';
  idNumber: string;
  birthDate?: string | null;
  birthDateType?: 'hijri' | 'gregorian' | null;
  orgRegistrationDate?: string | null;
}

/** What the database gives the journey for one lease version (app_pm_ejar_journey_claim). */
export interface LeasePackage {
  contract: CreateContractInput;
  /** Ejar's ids for the building (property) and the unit, from when they were registered on Ejar. */
  propertyId: string;
  unitIds: string[];
  /** The rent per unit for the contract's whole period, in riyals. */
  unitRent: number;
  billingType: BillingType;
  owners: LeasePerson[];
  tenants: LeasePerson[];
  financial: FinancialInformationInput;
  feesPaidBy: EjarFeesPaidBy;
}

export interface LeaseJourneyStore {
  /** Saves the state through the service-role function; throws when the save is refused. */
  save(state: LeaseJourneyState): Promise<void>;
  /** Keeps the registered contract's PDF on the lease, exactly once whatever the number of calls. */
  savePdf(state: LeaseJourneyState, pdf: Uint8Array): Promise<void>;
}

export interface LeaseJourneyRun {
  office: EjarClient;
  pkg: LeasePackage;
  state: LeaseJourneyState;
  store: LeaseJourneyStore;
  /** Contract ids other leases' journeys own, so a re-read never takes another lease's draft. */
  knownContractIds?: string[];
  now?: () => Date;
}

export interface LeaseJourneyOutcome {
  state: LeaseJourneyState;
  warnings: Array<{ code: 'draft_archive_soon'; archiveBy: string } | { code: 'pdf_not_offered' } | { code: 'lease_changed_after_submit' }>;
}

const DAY = 86_400_000;
export const DRAFT_ARCHIVE_DAYS = 7;
export const DRAFT_WARN_DAYS = 5;

/** A journey that has not started yet. */
export function newLeaseJourney(id: string): LeaseJourneyState {
  return { id, step: 'brokerage', status: 'running', attempting: null, contractId: null, contractNumber: null, lastWriteAt: null, entities: {}, refusal: null, pdfSaved: false };
}

/** When Ejar will archive the draft, and whether to warn now (from day 5). Null once submitted or before a draft exists. */
export function draftArchive(state: Pick<LeaseJourneyState, 'contractId' | 'lastWriteAt' | 'step'>, now: Date): { archiveBy: string; daysLeft: number; warn: boolean } | null {
  if (!state.contractId || !state.lastWriteAt) return null;
  const submitted = LEASE_JOURNEY_STEPS.indexOf(state.step) > LEASE_JOURNEY_STEPS.indexOf('submit');
  if (submitted) return null;
  const last = Date.parse(state.lastWriteAt);
  if (!Number.isFinite(last)) return null;
  const archiveAt = last + DRAFT_ARCHIVE_DAYS * DAY;
  return { archiveBy: new Date(archiveAt).toISOString(), daysLeft: Math.max(0, Math.ceil((archiveAt - now.getTime()) / DAY)), warn: now.getTime() >= last + DRAFT_WARN_DAYS * DAY };
}

/**
 * The owner's brokerage agreement among the office's (UAT-33). ASSUMED: each agreement carries the owner's
 * identity number as `owner_id_number` and a `state`; only `active` counts. Ejar's sample is not published.
 */
export async function findBrokerageAgreements(office: EjarClient, owners: LeasePerson[]): Promise<{ missing: LeasePerson[] }> {
  const seen = new Set<string>();
  for (let page = 1; page <= 20; page += 1) {
    const rows = (await office.getBrokerageAgreements(page)) as Array<{ id: string; state?: string; owner_id_number?: string }>;
    const fresh = rows.filter((r) => !seen.has(r.id));
    for (const r of fresh) {
      seen.add(r.id);
      if (r.state === 'active' && r.owner_id_number) seen.add(`owner:${r.owner_id_number}`);
    }
    if (!fresh.length) break;
  }
  return { missing: owners.filter((o) => !seen.has(`owner:${o.idNumber}`)) };
}

/** Drives the journey as far as Ejar allows now; resumes from the saved step. */
export async function runLeaseJourney(run: LeaseJourneyRun): Promise<LeaseJourneyOutcome> {
  const { office, pkg, store } = run;
  const now = run.now ?? (() => new Date());
  const s: LeaseJourneyState = { ...run.state, entities: { ...run.state.entities } };
  const warnings: LeaseJourneyOutcome['warnings'] = [];
  const save = async () => { await store.save({ ...s, entities: { ...s.entities } }); };
  const result = (): LeaseJourneyOutcome => {
    const archive = draftArchive(s, now());
    if (archive?.warn && !warnings.some((w) => w.code === 'draft_archive_soon')) warnings.push({ code: 'draft_archive_soon', archiveBy: archive.archiveBy });
    return { state: s, warnings };
  };
  const stop = async (status: LeaseJourneyStatus, refusal: LeaseJourneyRefusal) => { s.status = status; s.refusal = refusal; await save(); return result(); };

  if (s.status === 'registered' && s.pdfSaved) return result();
  // A lost answer is read back from Ejar below (every step re-reads before it writes); a refusal or a failure is
  // fixed outside (an agreement made on Ejar's website, Ejar answering again): try again from the saved step.
  if (s.status === 'unknown' || s.status === 'refused' || s.status === 'failed') { s.status = 'running'; s.refusal = null; }
  // An archived, rejected or expired contract cannot be edited (UAT-20): the next send starts a new draft.
  if (s.status === 'archived') Object.assign(s, { ...newLeaseJourney(s.id), entities: s.entities });
  // Registered without its PDF yet: only the PDF is fetched again.
  if (s.status === 'registered') { s.step = 'document'; s.refusal = null; }

  /** Marks a write as sent before sending it, so a lost answer is read back, never sent blind. */
  const send = async <T>(step: LeaseJourneyStep, act: () => Promise<T>): Promise<T> => {
    s.attempting = step;
    await save();
    const out = await act();
    s.lastWriteAt = now().toISOString();
    return out;
  };
  const next = async (step: LeaseJourneyStep) => { s.step = step; s.attempting = null; await save(); };

  try {
    for (;;) {
      // Before every step on a draft, read it: an archived draft stops the journey, and one submitted elsewhere moves on.
      if (s.contractId && LEASE_JOURNEY_STEPS.indexOf(s.step) <= LEASE_JOURNEY_STEPS.indexOf('submit') && s.step !== 'contract') {
        const c = await office.getContract(s.contractId);
        if (c.state === 'archived') { s.attempting = null; return await stop('archived', { code: 'ejar_draft_archived', step: s.step, next: 'send_again' }); }
        if (c.state !== 'draft' && s.step !== 'submit') {
          s.step = 'awaiting_parties'; s.status = 'awaiting_parties'; s.attempting = null; await save();
          continue;
        }
      }
      switch (s.step) {
        case 'brokerage': {
          const { missing } = await findBrokerageAgreements(office, pkg.owners);
          if (missing.length) {
            return await stop('refused', { code: 'ejar_brokerage_missing', step: 'brokerage', next: 'create_agreement',
              owners: missing.map((o) => o.name), ownerPartyIds: missing.map((o) => o.partyId) });
          }
          await next('contract');
          break;
        }
        case 'contract': {
          if (!s.contractId && s.attempting === 'contract') {
            // The answer to "make the draft" was lost: adopt the draft only when exactly one on Ejar is surely this lease's.
            const found = await findOwnDraft(office, pkg, s.entities, run.knownContractIds ?? []);
            if (typeof found === 'string') return await stop('unknown', { code: found === 'too_many' ? 'ejar_unknown_draft_many' : 'ejar_unknown_draft', step: 'contract', next: 'check_on_ejar' });
            s.contractId = found.id; s.contractNumber = found.contract_number; s.lastWriteAt = s.lastWriteAt ?? now().toISOString();
          }
          if (!s.contractId) {
            const c = await send('contract', () => office.createContract(pkg.contract));
            s.contractId = c.id; s.contractNumber = c.contract_number;
          }
          await next('units');
          break;
        }
        case 'units': {
          const attached = (await office.getRentalCaps(s.contractId!)).map((u) => String(u.unitId));
          if (!pkg.unitIds.every((id) => attached.includes(id))) {
            const answer = await send('units', () => office.attachUnits(s.contractId!, pkg.propertyId, pkg.unitIds.filter((id) => !attached.includes(id))));
            if (answer.acknowledgementPending) {
              // Ejar asks the owner to acknowledge the property first (UAT-11): wait for it, then send again.
              s.attempting = null;
              return await stop('refused', { code: 'ejar_property_acknowledgement', step: 'units', next: 'send_again' });
            }
          }
          await next('parties');
          break;
        }
        case 'parties': {
          for (const t of pkg.tenants) {
            // Finding or creating an entity is safe to repeat (UAT-25: find or create); an organisation is only looked up (UAT-26).
            if (!s.entities[t.partyId]) s.entities[t.partyId] = await entityFor(office, t);
          }
          const present = (await office.getParties(s.contractId!)) as Array<{ role?: string; entity_id?: string }>;
          for (const t of pkg.tenants) {
            const entityId = s.entities[t.partyId]!;
            if (present.some((p) => p.role === 'tenant' && p.entity_id === entityId)) continue;
            await send('parties', () => office.addParty(s.contractId!, { role: 'tenant', entityId, entityType: t.kind === 'organisation' ? 'organization_entities' : 'individual_entities' }));
          }
          await next('financial');
          break;
        }
        case 'financial': {
          if (!(await exists(() => office.getFinancialInformation(s.contractId!)))) {
            await send('financial', () => office.setFinancialInformation(s.contractId!, pkg.financial));
          }
          await next('rent');
          break;
        }
        case 'rent': {
          // Setting a unit's rent is a PATCH to a value: repeating it changes nothing.
          for (const cap of await office.getRentalCaps(s.contractId!)) {
            if (cap.rent !== pkg.unitRent) await send('rent', () => office.setUnitRent(s.contractId!, cap.contractUnitId, pkg.unitRent));
          }
          await next('rental_fee');
          break;
        }
        case 'rental_fee': {
          if (!(await exists(() => office.getRentalFee(s.contractId!)))) {
            await send('rental_fee', () => office.setRentalFee(s.contractId!, { billing_type: pkg.billingType, utilities_and_services_required: false }));
          }
          await next('terms');
          break;
        }
        case 'terms': {
          const c = await office.getContract(s.contractId!);
          if (!journeyDone(c.journey_states, 'terms_and_conditions')) {
            const answers = MANDATORY_TERM_TEMPLATE_IDS.map((id) => ({ term_template_id: id, term_template_key: `term_${id}`, enabled: true, answers: {} }));
            await send('terms', () => office.setTerms(s.contractId!, { term_type: pkg.contract.contract_type === 'commercial' ? 'unified_contract' : 'residential', ejar_fees_paid_by: pkg.feesPaidBy, answers }));
          }
          await next('submit');
          break;
        }
        case 'submit': {
          const c = await office.getContract(s.contractId!);
          if (c.state === 'draft') await send('submit', () => office.submit(s.contractId!));
          s.status = 'awaiting_parties';
          await next('awaiting_parties');
          break;
        }
        case 'awaiting_parties': {
          // The parties approve on Ejar with an SMS code; Ejar registers the contract once they all have (UAT-22, UAT-23).
          const status = await office.getStatus(s.contractNumber!);
          if (status.contract_status === 'active') {
            if (!CONTRACT_NUMBER.test(s.contractNumber ?? '')) s.contractNumber = (await office.getContract(s.contractId!)).contract_number ?? null;
            if (!CONTRACT_NUMBER.test(s.contractNumber ?? '')) return await stop('refused', { code: 'ejar_contract_number_missing', step: 'awaiting_parties', next: 'check_on_ejar' });
            s.status = 'registered'; s.refusal = null;
            await next('document');
            break;
          }
          if (status.contract_status === 'rejected' || status.contract_status === 'archived' || status.contract_status === 'expired') {
            // A dead contract is like an archived draft: the next send starts a new draft.
            return await stop('archived', { code: `ejar_contract_${status.contract_status}`, step: 'awaiting_parties', next: 'send_again' });
          }
          s.status = 'awaiting_parties'; s.refusal = null;
          await save();
          return result();
        }
        case 'document': {
          if (!s.pdfSaved) {
            let pdf: Uint8Array;
            try {
              const c = (await office.getContract(s.contractId!)) as { contract_document_id?: string | number | null };
              // ASSUMED: the registered contract's document id comes with its details (UAT-02 lists download_pdf without an address).
              const documentId = c.contract_document_id != null ? String(c.contract_document_id) : '';
              if (!documentId) {
                // The send stays open for the PDF: the next send fetches only the file.
                warnings.push({ code: 'pdf_not_offered' });
                return await stop('registered', { code: 'pdf_not_offered', step: 'document', next: 'fetch_pdf' });
              }
              pdf = await office.downloadContractDocument(s.contractId!, documentId);
            } catch (e) {
              // Reading the file is a read: whatever Ejar answers, the contract stays registered and only the file is tried again.
              if (!(e instanceof EjarError)) throw e;
              return await stop('registered', { code: 'ejar_pdf_not_given', step: 'document', next: 'fetch_pdf', ejar: { ar: e.messageAr, en: e.messageEn, code: e.code } });
            }
            await store.savePdf({ ...s }, pdf);
            s.pdfSaved = true;
          }
          s.refusal = null;
          await next('done');
          break;
        }
        case 'done':
          s.status = 'registered';
          await save();
          return result();
      }
    }
  } catch (e) {
    if (!(e instanceof EjarError)) throw e; // a crash: the saved state says where to resume
    const ejar = { ar: e.messageAr, en: e.messageEn, code: e.code };
    if (e.kind === 'safety') {
      // Refused here before anything was sent.
      s.attempting = null;
      s.status = 'failed';
      s.refusal = { code: 'ejar_refused_locally', step: s.step, next: 'check_on_ejar', ejar: { ar: null, en: e.message, code: null } };
    } else if (s.attempting === 'contract' && e.kind === 'validation') {
      // Ejar refused to make the draft outright (400/422 with its own words): no draft exists, so this is a refusal.
      s.attempting = null;
      s.status = 'refused';
      s.refusal = { code: 'ejar_refused', step: s.step, next: 'check_on_ejar', ejar };
    } else if (s.attempting) {
      // A write was in flight: whatever Ejar answered (lost, unreadable, a conflict or a refusal), the next send reads
      // Ejar first and never sends it blind.
      s.status = 'unknown';
      s.refusal = { code: e.kind === 'unavailable' || e.kind === 'rate_limited' ? 'ejar_unavailable' : e.kind === 'unexpected' ? 'ejar_answer_unclear' : 'ejar_refused',
        step: s.step, next: 'send_again', ejar };
    } else if (e.kind === 'unavailable' || e.kind === 'rate_limited') {
      s.status = 'failed';
      s.refusal = { code: 'ejar_unavailable', step: s.step, next: 'try_later' };
    } else {
      s.status = 'refused';
      s.refusal = { code: e.kind === 'unexpected' ? 'ejar_answer_unclear' : 'ejar_refused', step: s.step, next: 'check_on_ejar', ejar };
    }
    await save();
    return result();
  }
}

const CONTRACT_NUMBER = /^[0-9A-Za-z-]{5,30}$/;

function journeyDone(states: Array<{ name: string; status: string }> | undefined, name: string): boolean {
  return Array.isArray(states) && states.some((x) => x.name === name && x.status === 'success');
}

/** True when the read finds the record; a 404 means it is not there yet. */
async function exists(read: () => Promise<unknown>): Promise<boolean> {
  try { await read(); return true; } catch (e) {
    if (e instanceof EjarError && e.kind === 'not_found') return false;
    throw e;
  }
}

/** The most drafts pages read before giving the choice to a person. */
export const DRAFT_PAGES = 20;
const PAGE_SIZE = 50;

/**
 * After a lost answer to "create the draft": the office's one draft that is surely this lease's. A candidate is a
 * draft with the lease's dates and type that no other lease owns, whose units are only this lease's (none yet is fine:
 * the answer was lost right after Ejar made it) and whose tenants are only this lease's people. Every page is read;
 * past DRAFT_PAGES the answer is `too_many`. None or more than one is `none` or `ambiguous`: a person decides, and the
 * journey never makes a second draft by itself.
 */
export async function findOwnDraft(office: EjarClient, pkg: Pick<LeasePackage, 'contract' | 'unitIds'>, entities: Record<string, string>, known: string[]):
  Promise<{ id: string; contract_number: string } | 'none' | 'ambiguous' | 'too_many'> {
  type Row = { id: string; state?: string; contract_number?: string; contract_start_date?: string; contract_end_date?: string; contract_type?: string };
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (let page = 1; ; page += 1) {
    if (page > DRAFT_PAGES) return 'too_many';
    const batch = ((await office.listContracts(page, PAGE_SIZE)) as Row[]).filter((r) => !seen.has(r.id));
    batch.forEach((r) => { seen.add(r.id); rows.push(r); });
    if (batch.length < PAGE_SIZE) break;
  }
  const c = pkg.contract;
  const candidates = rows.filter((r) => r.state === 'draft' && !known.includes(r.id) && r.contract_start_date === c.contract_start_date
    && r.contract_end_date === c.contract_end_date && r.contract_type === c.contract_type);
  const ours: Row[] = [];
  const mine = new Set(Object.values(entities));
  for (const r of candidates) {
    const units = (await office.getRentalCaps(r.id)).map((u) => String(u.unitId));
    if (!units.every((u) => pkg.unitIds.includes(u))) continue;
    const parties = (await office.getParties(r.id)) as Array<{ role?: string; entity_id?: string }>;
    if (parties.some((p) => p.role !== 'lessor' && !mine.has(String(p.entity_id ?? '')))) continue;
    ours.push(r);
  }
  if (ours.length !== 1) return ours.length ? 'ambiguous' : 'none';
  return { id: ours[0]!.id, contract_number: String(ours[0]!.contract_number ?? '') };
}

/** The tenant's Ejar entity: a person is found or created (UAT-25); a company is looked up by its CR (UAT-26). */
async function entityFor(office: EjarClient, p: LeasePerson): Promise<string> {
  if (p.idType === 'organization') {
    const org = await office.getOrganization(p.idNumber, p.orgRegistrationDate ?? '');
    return String(org.id);
  }
  // ASSUMED attribute names (UAT-25 lists the fields; the sandbox confirms them).
  const person = await office.upsertIndividual({ id_number: p.idNumber, id_type: p.idType, date_of_birth: p.birthDate ?? undefined, date_of_birth_type: p.birthDateType ?? undefined });
  return String(person.id);
}

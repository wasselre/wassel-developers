import { beforeEach, describe, expect, it } from 'vitest';
import { EjarClient } from './client';
import { FakeEjar } from './fake';
import { EjarTransport } from './transport';
import { draftArchive, newLeaseJourney, runLeaseJourney, type LeaseJourneyState, type LeaseJourneyStore, type LeasePackage } from './journey';

// Synthetic people only: no real names, identity numbers or IBANs.
const CR = '7012345678';
const OWNER_ID = '1000000001';
const TENANT_ID = '1000000002';

const pkg = (): LeasePackage => ({
  contract: { contract_start_date: '2027-02-01', contract_end_date: '2028-01-31', contract_type: 'residential', custom_terms_accepted: false },
  propertyId: 'p-1',
  unitIds: ['u-1'],
  unitRent: 40_000,
  billingType: 'quarterly',
  owners: [{ partyId: 'owner-1', name: 'Test Owner', kind: 'person', idType: 'national_id', idNumber: OWNER_ID }],
  tenants: [{ partyId: 'tenant-1', name: 'Test Tenant', kind: 'person', idType: 'national_id', idNumber: TENANT_ID, birthDate: '1990-01-01', birthDateType: 'gregorian' }],
  financial: { security_deposit_required: false, late_fees_charged_required: false, brokerage_fee_required: false, iban_number: 'SA' + '0'.repeat(22), iban_belong_to: 'lessor' },
  feesPaidBy: 'brokerage_office',
});

/** The database's side as the service-role functions keep it: the last saved state, and the PDF once per journey. */
class MemoryStore implements LeaseJourneyStore {
  saved: LeaseJourneyState[] = [];
  pdfs = new Map<string, Uint8Array>();
  pdfCalls = 0;
  failSaveWhen: ((s: LeaseJourneyState) => boolean) | null = null;
  failPdfOnce = false;
  async save(state: LeaseJourneyState) {
    if (this.failSaveWhen?.(state)) { this.failSaveWhen = null; throw new Error('server stopped'); }
    this.saved.push(JSON.parse(JSON.stringify(state)));
  }
  async savePdf(state: LeaseJourneyState, pdf: Uint8Array) {
    this.pdfCalls += 1;
    if (!this.pdfs.has(state.id)) this.pdfs.set(state.id, pdf);
    if (this.failPdfOnce) { this.failPdfOnce = false; throw new Error('answer lost after the PDF was kept'); }
  }
  get last(): LeaseJourneyState { return this.saved.at(-1)!; }
}

const countOf = (fake: FakeEjar, op: string) => fake.requests.filter((r) => r.url.includes(`/${op}`)).length;

describe('sending a whole lease to the fake Ejar', () => {
  let fake: FakeEjar;
  let office: EjarClient;
  let bo: string;
  let store: MemoryStore;

  beforeEach(async () => {
    fake = new FakeEjar('2027-01-10');
    fake.addOffice({ crNumber: CR, registeredInEjar: true, falValid: true });
    fake.addUnit('u-1', 'p-1', 50_000);
    const platform = EjarClient.create(fake.connection, fake.fetch);
    bo = (await platform.requestActivation({ crNumber: CR, requestedServices: ['ecrs'] })).uuid;
    fake.managerResponds(bo, true);
    office = platform.forOffice(bo);
    fake.agreements.set(bo, [{ id: 'ba-1', number: 'BA-1', state: 'active', ownerIdNumber: OWNER_ID }]);
    store = new MemoryStore();
  });

  const run = (state: LeaseJourneyState, client = office, now = () => new Date('2027-01-10T08:00:00Z')) =>
    runLeaseJourney({ office: client, pkg: pkg(), state, store, now });

  const approveAll = async (contractId: string) => {
    for (const p of (await office.getParties(contractId)) as Array<{ id_number: string }>) {
      const challenge = await office.startApproval({ contractId, idNumber: p.id_number, idType: 'national_id' });
      await office.verifyOtp(contractId, challenge, fake.otpCode);
    }
  };

  it('happy path: drafts, fills and submits the contract, then keeps the PDF once Ejar registers it', async () => {
    const first = await run(newLeaseJourney('j-1'));
    expect(first.state).toMatchObject({ status: 'awaiting_parties', step: 'awaiting_parties', attempting: null });
    expect(first.state.contractId).toBeTruthy();
    expect(fake.contract(first.state.contractId!)!.state).toBe('submitted');
    expect(first.state.entities['tenant-1']).toBeTruthy();
    // Saved after every step, with the Ejar id kept from the step that made it.
    expect(store.saved.some((s) => s.step === 'units' && s.contractId === first.state.contractId)).toBe(true);

    // Still waiting while the parties have not approved: nothing sent again.
    const writes = () => fake.requests.filter((r) => r.method !== 'GET').length;
    const before = writes();
    const waiting = await run(first.state);
    expect(waiting.state.status).toBe('awaiting_parties');
    expect(writes()).toBe(before);

    await approveAll(first.state.contractId!);
    const done = await run(waiting.state);
    expect(done.state).toMatchObject({ status: 'registered', step: 'done', pdfSaved: true });
    expect(new TextDecoder().decode(store.pdfs.get('j-1'))).toContain('%PDF');

    await run(done.state);
    expect(countOf(fake, 'GetContractDocumentDownload')).toBe(1);
    expect(fake.requests.filter((r) => r.url.endsWith('/PostContract'))).toHaveLength(1);
  });

  it('a timeout is unknown, and the next run reads Ejar instead of making a second contract', async () => {
    let lost = true;
    const timeout: typeof fetch = async (input, init) => {
      const res = await fake.fetch(input, init);
      // Ejar made the draft, but its answer never arrived.
      if (lost && String(input).endsWith('/PostContract')) { lost = false; throw new Error('The operation was aborted due to timeout'); }
      return res;
    };
    const flaky = new EjarClient(new EjarTransport(fake.connection, timeout, async () => {})).forOffice(bo);
    const first = await run(newLeaseJourney('j-2'), flaky);
    expect(first.state).toMatchObject({ status: 'unknown', step: 'contract', attempting: 'contract', contractId: null });
    expect(first.state.refusal?.code).toBe('ejar_unavailable');

    const second = await run(first.state);
    expect(second.state.status).toBe('awaiting_parties');
    expect(fake.requests.filter((r) => r.url.endsWith('/PostContract'))).toHaveLength(1);
    expect(fake.requests.some((r) => r.url.includes('/GetContracts'))).toBe(true);
  });

  it('a lost answer to adding the tenant is read back, not sent twice', async () => {
    let lost = true;
    const timeout: typeof fetch = async (input, init) => {
      const res = await fake.fetch(input, init);
      if (lost && String(input).includes('/PostContractParty')) { lost = false; return new Response('', { status: 504 }); }
      return res;
    };
    const flaky = new EjarClient(new EjarTransport(fake.connection, timeout, async () => {})).forOffice(bo);
    const first = await run(newLeaseJourney('j-3'), flaky);
    expect(first.state).toMatchObject({ status: 'unknown', attempting: 'parties' });
    const second = await run(first.state);
    expect(second.state.status).toBe('awaiting_parties');
    expect(countOf(fake, 'PostContractParty')).toBe(1);
    expect(fake.contract(second.state.contractId!)!.parties.filter((p) => p.role === 'tenant')).toHaveLength(1);
  });

  it('resumes after a crash between Ejar\'s answer and the save, without a duplicate', async () => {
    // The server stops right after Ejar attached the units, before their step was saved.
    store.failSaveWhen = (s) => s.step === 'parties';
    await expect(run(newLeaseJourney('j-4'))).rejects.toThrow('server stopped');
    const crashed = store.last;
    expect(crashed).toMatchObject({ step: 'units', attempting: 'units' });
    const resumed = await run(crashed);
    expect(resumed.state.status).toBe('awaiting_parties');
    expect(countOf(fake, 'PostContractUnit')).toBe(1);
    expect(fake.contract(resumed.state.contractId!)!.units).toHaveLength(1);
    expect(fake.requests.filter((r) => r.url.endsWith('/PostContract'))).toHaveLength(1);
  });

  it('warns from day 5 that Ejar archives the draft on day 7', () => {
    const state = { ...newLeaseJourney('j-5'), step: 'financial' as const, contractId: 'c-1', lastWriteAt: '2027-01-10T08:00:00Z' };
    expect(draftArchive(state, new Date('2027-01-13T08:00:00Z'))).toMatchObject({ warn: false, daysLeft: 4, archiveBy: '2027-01-17T08:00:00.000Z' });
    expect(draftArchive(state, new Date('2027-01-15T09:00:00Z'))).toMatchObject({ warn: true, daysLeft: 2 });
    expect(draftArchive({ ...state, step: 'awaiting_parties' }, new Date('2027-01-16T09:00:00Z'))).toBeNull();
  });

  it('says so in the run\'s warnings when a stopped draft nears its archive day', async () => {
    const refusing: typeof fetch = async (input, init) => (String(input).includes('/PostContractFinancialInformation') ? new Response('', { status: 500 }) : fake.fetch(input, init));
    const stuck = new EjarClient(new EjarTransport(fake.connection, refusing, async () => {})).forOffice(bo);
    const first = await run(newLeaseJourney('j-6'), stuck);
    expect(first.state.status).toBe('unknown');
    const later = await run(first.state, stuck, () => new Date('2027-01-16T08:00:00Z'));
    expect(later.warnings).toContainEqual({ code: 'draft_archive_soon', archiveBy: '2027-01-17T08:00:00.000Z' });
  });

  it('an archived draft stops the journey and the next send starts a new one', async () => {
    const refusing: typeof fetch = async (input, init) => (String(input).includes('/PostContractFinancialInformation') ? new Response('', { status: 500 }) : fake.fetch(input, init));
    const stuck = new EjarClient(new EjarTransport(fake.connection, refusing, async () => {})).forOffice(bo);
    const first = await run(newLeaseJourney('j-7'), stuck);
    fake.contract(first.state.contractId!)!.state = 'archived';
    const archived = await run(first.state);
    expect(archived.state).toMatchObject({ status: 'archived', refusal: { code: 'ejar_draft_archived' } });
    const again = await run(archived.state);
    expect(again.state.status).toBe('awaiting_parties');
    expect(again.state.contractId).not.toBe(first.state.contractId);
  });

  it('A11: without the owner\'s brokerage agreement nothing is sent, and the refusal names the owner', async () => {
    fake.agreements.set(bo, [{ id: 'ba-2', number: 'BA-2', state: 'active', ownerIdNumber: '1000000099' }, { id: 'ba-3', number: 'BA-3', state: 'expired', ownerIdNumber: OWNER_ID }]);
    const before = fake.requests.length;
    const out = await run(newLeaseJourney('j-8'));
    expect(out.state).toMatchObject({ status: 'refused', step: 'brokerage', refusal: { code: 'ejar_brokerage_missing', owners: ['Test Owner'] } });
    const sent = fake.requests.slice(before).filter((r) => r.method !== 'GET');
    expect(sent).toEqual([]);
  });

  it('A11: with the owner\'s active agreement the send goes ahead, and a refused one goes ahead once it is made', async () => {
    fake.agreements.set(bo, []);
    const refused = await run(newLeaseJourney('j-9'));
    expect(refused.state.status).toBe('refused');
    fake.agreements.set(bo, [{ id: 'ba-1', number: 'BA-1', state: 'active', ownerIdNumber: OWNER_ID }]);
    const out = await run(refused.state);
    expect(out.state.status).toBe('awaiting_parties');
    expect(fake.requests.filter((r) => r.url.endsWith('/PostContract'))).toHaveLength(1);
  });

  it('A12: the PDF is kept exactly once, even when the answer to keeping it is lost and the run repeats', async () => {
    const first = await run(newLeaseJourney('j-10'));
    await approveAll(first.state.contractId!);
    store.failPdfOnce = true;
    await expect(run(first.state)).rejects.toThrow('answer lost');
    const again = await run(store.last);
    expect(again.state).toMatchObject({ status: 'registered', pdfSaved: true });
    expect(store.pdfs.size).toBe(1);
    expect(store.pdfCalls).toBe(2);
    await run(again.state);
    expect(store.pdfCalls).toBe(2);
  });

  it('M1: a refusal of a write in flight leaves the send unknown with the write kept, and Ejar\'s own words', async () => {
    fake.addUnit('u-1', 'p-1', 30_000);
    const out = await run(newLeaseJourney('j-11'));
    expect(out.state).toMatchObject({ status: 'unknown', step: 'rent', attempting: 'rent', refusal: { code: 'ejar_refused', next: 'send_again', ejar: { en: 'Rental unit rental limit exceeded' } } });
  });

  it('Ejar refusing outright to make the draft (its own words) is a refusal, not unknown: no draft exists', async () => {
    const out = await runLeaseJourney({ office, pkg: { ...pkg(), contract: { ...pkg().contract, contract_start_date: '2027-01-05' } }, state: newLeaseJourney('j-bad'), store,
      now: () => new Date('2027-01-10T08:00:00Z') });
    expect(out.state).toMatchObject({ status: 'refused', attempting: null, contractId: null, refusal: { code: 'ejar_refused', ejar: { en: 'Backdate is not supported' } } });
  });

  it('M1: an unreadable 2xx answer or a 409 to a write in flight is unknown, never refused', async () => {
    for (const [answer, code] of [[new Response('<html>', { status: 200 }), 'ejar_answer_unclear'], [new Response('{}', { status: 409 }), 'ejar_refused']] as const) {
      let once = true;
      const odd: typeof fetch = async (input, init) => {
        const res = await fake.fetch(input, init);
        if (once && String(input).includes('/PostContractParty')) { once = false; return answer.clone(); }
        return res;
      };
      const client = new EjarClient(new EjarTransport(fake.connection, odd, async () => {})).forOffice(bo);
      const out = await run(newLeaseJourney(`j-odd-${code}`), client);
      expect(out.state).toMatchObject({ status: 'unknown', attempting: 'parties', refusal: { code } });
      const again = await run(out.state);
      expect(again.state.status).toBe('awaiting_parties');
      expect(fake.contract(again.state.contractId!)!.parties.filter((x) => x.role === 'tenant')).toHaveLength(1);
    }
  });

  it('B1: a body cut off half way is a lost answer (unavailable), so the draft is read back, not made twice', async () => {
    let cut = true;
    const cutOff: typeof fetch = async (input, init) => {
      const res = await fake.fetch(input, init);
      if (cut && String(input).endsWith('/PostContract')) {
        cut = false;
        return { ok: true, status: 201, text: () => Promise.reject(new Error('terminated')), arrayBuffer: () => Promise.reject(new Error('terminated')) } as unknown as Response;
      }
      return res;
    };
    const client = new EjarClient(new EjarTransport(fake.connection, cutOff, async () => {})).forOffice(bo);
    const first = await run(newLeaseJourney('j-cut'), client);
    expect(first.state).toMatchObject({ status: 'unknown', attempting: 'contract', refusal: { code: 'ejar_unavailable' } });
    const second = await run(first.state);
    expect(second.state.status).toBe('awaiting_parties');
    expect(fake.requests.filter((r) => r.url.endsWith('/PostContract'))).toHaveLength(1);
  });

  it('M5: after a lost "make the draft" with no draft surely this lease\'s on Ejar, the send stays unknown and never makes a second draft', async () => {
    const lostBefore: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/PostContract')) throw new Error('socket hang up');
      return fake.fetch(input, init);
    };
    const client = new EjarClient(new EjarTransport(fake.connection, lostBefore, async () => {})).forOffice(bo);
    const first = await run(newLeaseJourney('j-none'), client);
    expect(first.state.attempting).toBe('contract');
    const second = await run(first.state);
    expect(second.state).toMatchObject({ status: 'unknown', refusal: { code: 'ejar_unknown_draft', next: 'check_on_ejar' } });
    expect(fake.requests.filter((r) => r.url.endsWith('/PostContract'))).toHaveLength(0);
  });

  it('M5: a draft with the same dates but other units, or another lease\'s, is never adopted; two of ours is a person\'s choice', async () => {
    fake.addUnit('u-9', 'p-9', 0);
    const other = await office.createContract(pkg().contract);
    await office.attachUnits(other.id, 'p-9', ['u-9']);
    let lost = true;
    const timeout: typeof fetch = async (input, init) => {
      const res = await fake.fetch(input, init);
      if (lost && String(input).endsWith('/PostContract')) { lost = false; throw new Error('timeout'); }
      return res;
    };
    const flaky = new EjarClient(new EjarTransport(fake.connection, timeout, async () => {})).forOffice(bo);
    const first = await run(newLeaseJourney('j-match'), flaky);
    const second = await run(first.state);
    expect(second.state.contractId).not.toBe(other.id);
    expect(second.state.status).toBe('awaiting_parties');

    // Two empty drafts with this lease's dates: a person decides.
    await office.createContract(pkg().contract);
    await office.createContract(pkg().contract);
    const third = await run({ ...newLeaseJourney('j-two'), step: 'contract', attempting: 'contract' }, office);
    expect(third.state).toMatchObject({ status: 'unknown', refusal: { code: 'ejar_unknown_draft' } });
    expect(third.state.contractId).toBeNull();
  });

  it('M2: a contract rejected after submit is like an archived draft: the next send starts a new draft', async () => {
    const first = await run(newLeaseJourney('j-rej'));
    fake.contract(first.state.contractId!)!.state = 'rejected';
    const rejected = await run(first.state);
    expect(rejected.state).toMatchObject({ status: 'archived', refusal: { code: 'ejar_contract_rejected', next: 'send_again' } });
    const again = await run(rejected.state);
    expect(again.state.status).toBe('awaiting_parties');
    expect(again.state.contractId).not.toBe(first.state.contractId);
  });

  it('M3: a registered contract whose PDF is not offered yet keeps the send open for the file only', async () => {
    const first = await run(newLeaseJourney('j-pdf'));
    for (const p of (await office.getParties(first.state.contractId!)) as Array<{ id_number: string }>) {
      await office.verifyOtp(first.state.contractId!, await office.startApproval({ contractId: first.state.contractId!, idNumber: p.id_number, idType: 'national_id' }), fake.otpCode);
    }
    const hide: typeof fetch = async (input, init) => {
      const res = await fake.fetch(input, init);
      if (!String(input).includes('GetContractDetails')) return res;
      const doc = await res.json() as { data: { attributes: Record<string, unknown> } };
      delete doc.data.attributes.contract_document_id;
      return new Response(JSON.stringify(doc), { status: 200 });
    };
    const noPdf = new EjarClient(new EjarTransport(fake.connection, hide, async () => {})).forOffice(bo);
    const pending = await run(first.state, noPdf);
    expect(pending.state).toMatchObject({ status: 'registered', step: 'document', pdfSaved: false, refusal: { code: 'pdf_not_offered', next: 'fetch_pdf' } });
    expect(pending.warnings).toContainEqual({ code: 'pdf_not_offered' });
    const writes = fake.requests.filter((r) => r.method !== 'GET').length;
    const fetched = await run(pending.state);
    expect(fetched.state).toMatchObject({ status: 'registered', step: 'done', pdfSaved: true, refusal: null });
    expect(fake.requests.filter((r) => r.method !== 'GET').length).toBe(writes);
  });

  it('Ejar refusing the PDF download keeps the contract registered with a PDF-specific reason, and the file is tried again', async () => {
    const first = await run(newLeaseJourney('j-pdf-refused'));
    for (const p of (await office.getParties(first.state.contractId!)) as Array<{ id_number: string }>) {
      await office.verifyOtp(first.state.contractId!, await office.startApproval({ contractId: first.state.contractId!, idNumber: p.id_number, idType: 'national_id' }), fake.otpCode);
    }
    const refuse: typeof fetch = async (input, init) => (String(input).includes('GetContractDocumentDownload') ? new Response('{}', { status: 404 }) : fake.fetch(input, init));
    const client = new EjarClient(new EjarTransport(fake.connection, refuse, async () => {})).forOffice(bo);
    const refused = await run(first.state, client);
    expect(refused.state).toMatchObject({ status: 'registered', step: 'document', pdfSaved: false, refusal: { code: 'ejar_pdf_not_given', next: 'fetch_pdf' } });
    const fetched = await run(refused.state);
    expect(fetched.state).toMatchObject({ status: 'registered', pdfSaved: true });
  });

  it('a registered contract without a clear number gets its own refusal, not a loop', async () => {
    const first = await run(newLeaseJourney('j-num'));
    for (const p of (await office.getParties(first.state.contractId!)) as Array<{ id_number: string }>) {
      await office.verifyOtp(first.state.contractId!, await office.startApproval({ contractId: first.state.contractId!, idNumber: p.id_number, idType: 'national_id' }), fake.otpCode);
    }
    const blank = { ...first.state, contractNumber: 'x' };
    const noNumber: typeof fetch = async (input, init) => {
      const url = String(input).replace(/ContractNumber=x\b/, `ContractNumber=${first.state.contractNumber}`);
      const res = await fake.fetch(url, init);
      if (!url.includes('GetContractDetails')) return res;
      const doc = await res.json() as { data: { attributes: Record<string, unknown> } };
      doc.data.attributes.contract_number = '';
      return new Response(JSON.stringify(doc), { status: 200 });
    };
    const client = new EjarClient(new EjarTransport(fake.connection, noNumber, async () => {})).forOffice(bo);
    const out = await run(blank, client);
    expect(out.state).toMatchObject({ status: 'refused', step: 'awaiting_parties', refusal: { code: 'ejar_contract_number_missing' } });
  });
});

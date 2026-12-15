/**
 * A fake Ejar for tests and local work. It answers as NHC's UAT documents describe,
 * including the refusals, and keeps state so a whole contract journey can run end to end.
 * Use: `const fake = new FakeEjar(); EjarClient.create(fake.connection, fake.fetch)`.
 *
 * Where the documents are silent (exact error codes, HTTP status of a refusal, the approve
 * path), the fake picks a plausible answer and says so in a comment. Never use it as
 * evidence of how Ejar behaves; it is the specification as we read it.
 */
import type { EjarConnection } from './transport';

export const FAKE_GATEWAY = 'https://fake-gateway.ejar.test/nhc/uat/v1/ejar/ecrs';
export const FAKE_DIRECT = 'https://fake-direct.ejar.test';
const APPROVE_PATH = `${FAKE_DIRECT}/api/v1/ecrs/contracts/{contractId}/update_contract_status`;

export interface FakeOffice {
  crNumber: string;
  registeredInEjar: boolean;
  suspended?: boolean;
  falValid: boolean;
}

interface Activation { uuid: string; crNumber: string; status: 'pending' | 'approved' | 'rejected'; requestNumber: string }
interface Party { id: string; role: string; entityId: string; entityType: string; approved: boolean; idNumber?: string }
interface ContractUnit { id: string; unitId: string; cap: number; rent: number; services: Array<{ id: string; type: string; attrs: Record<string, unknown> }>; serviceCaps: Array<{ type: string; cap: number }> }
interface Contract {
  id: string; number: string; office: string; state: string; type: string; start: string; end: string;
  units: ContractUnit[]; parties: Party[]; financial: boolean; rentalFee: boolean; servicesRequired: boolean; terms: boolean;
  otp?: { challenge: string; payload: string; partyIdNumber: string };
  financialAttrs?: Record<string, unknown>; rentalFeeAttrs?: Record<string, unknown>;
  proxies: Array<{ id: string; partyId: string; attrs: Record<string, unknown> }>;
  documents: Array<{ id: string; partyId: string }>;
  customTerms: Array<{ id: string; content: string }>;
  commercial?: Record<string, unknown>;
  /** The registered contract's document, once Ejar makes the contract active (fake choice; see runLeaseJourney). */
  registeredDocumentId?: string;
}
interface Deed { id: string; office: string; type: string; number: string; issuedDate: string; attrs: Record<string, unknown>; owners: Array<{ id: string; role: string; entityId: string; entityType: string }> }
interface Property { id: string; office: string; deedId: string; attrs: Record<string, unknown> }

export interface RecordedRequest { method: string; url: string; headers: Record<string, string>; body: unknown }

const err = (status: number, title: string, en: string, ar: string, code = 'EXXXX') =>
  new Response(JSON.stringify({ errors: [{ status: String(status), code, type: 'specific_error', title, detail: { en, ar } }] }), { status, headers: { 'Content-Type': 'application/json' } });
const ok = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });

export class FakeEjar {
  readonly epId = 'fake-ep-0001';
  readonly username = 'fake-api-user';
  readonly password = 'fake-password-1';
  /** The OTP the fake "sends" by SMS. */
  readonly otpCode = '1234';
  readonly requests: RecordedRequest[] = [];
  /** Units known to the fake, with their caps: unitId → caps. */
  readonly units = new Map<string, { propertyId: string; cap: number; serviceCaps: Array<{ type: string; cap: number }> }>();

  private seq = 1000;
  private tokens = new Set<string>();
  private offices = new Map<string, FakeOffice>();
  private activations = new Map<string, Activation>();
  private contracts = new Map<string, Contract>();
  private deeds = new Map<string, Deed>();
  private properties = new Map<string, Property>();
  /** Brokerage agreements per office (read only in Ejar's API). */
  readonly agreements = new Map<string, Array<{ id: string; number: string; state: string; ownerIdNumber?: string }>>();
  /** Individuals Ejar knows, by identity number (find or create, UAT-25). */
  private individuals = new Map<string, string>();
  /** Wallet top-ups per office, as the fake's invoices. */
  readonly recharges: Array<{ office: string; amount: number; purpose: string; invoiceNumber: string }> = [];
  /** Electronic deeds the fake's "Ministry of Justice" knows: number → owner ID number. */
  readonly mojDeeds = new Map<string, string>();

  constructor(private readonly today = '2027-01-10') {}

  get connection(): EjarConnection {
    return {
      gatewayBaseUrl: FAKE_GATEWAY,
      directBaseUrl: FAKE_DIRECT,
      epId: this.epId,
      auth: { mode: 'api_user', username: this.username, password: this.password },
      pathOverrides: { UpdateContractStatus: APPROVE_PATH },
      maxRetries: 0,
    };
  }

  addOffice(office: FakeOffice): void { this.offices.set(office.crNumber, office); }
  addUnit(unitId: string, propertyId: string, cap = 0, serviceCaps: Array<{ type: string; cap: number }> = [{ type: 'water', cap: 0 }, { type: 'electricity', cap: 0 }]): void {
    this.units.set(unitId, { propertyId, cap, serviceCaps });
  }
  /** The office manager accepts the SMS (or rejects it). */
  managerResponds(uuid: string, accept = true): void {
    const a = this.activations.get(uuid);
    if (a) a.status = accept ? 'approved' : 'rejected';
  }
  /** Expire every issued token (to test re-login). */
  expireTokens(): void { this.tokens.clear(); }
  contract(id: string): Contract | undefined { return this.contracts.get(id); }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => { headers[k.toLowerCase()] = v; });
    let parsed: unknown = null;
    if (typeof init?.body === 'string') { try { parsed = JSON.parse(init.body); } catch { parsed = init.body; } }
    else if (init?.body instanceof FormData) {
      const form = init.body;
      parsed = Object.fromEntries([...form.keys()].map(k => { const v = form.get(k); return [k, typeof v === 'string' ? v : '[file]']; }));
    }
    this.requests.push({ method, url: url.toString(), headers, body: parsed });
    return this.route(url, method, headers, parsed);
  };

  private id(): string { this.seq += 1; return `00000000-0000-4000-8000-${String(this.seq).padStart(12, '0')}`; }

  private route(url: URL, method: string, h: Record<string, string>, b: unknown): Response {
    const attrs = ((b as { data?: { attributes?: Record<string, unknown> } })?.data?.attributes ?? {}) as Record<string, unknown>;

    // Login (UAT-04)
    if (url.href === `${FAKE_DIRECT}/api/v1/auth/api_users/login` && method === 'POST') {
      if (attrs.username !== this.username || attrs.password !== this.password) return err(401, 'Unauthorized', 'Invalid credentials', 'بيانات الدخول غير صحيحة', 'E1256');
      const token = `fake.jwt.${this.id()}`;
      this.tokens.add(token);
      return ok({ token });
    }

    // Every other call: JWT without "Bearer", and X-EPID (UAT-04).
    const auth = h.authorization ?? '';
    if (auth.startsWith('Bearer ')) return err(401, 'Unauthorized', 'Authorization must be the raw JWT', 'رمز غير صالح', 'E1256');
    if (!this.tokens.has(auth)) return err(401, 'Unauthorized', 'Invalid or expired token', 'رمز منتهي أو غير صالح', 'E1256');
    if (h['x-epid'] !== this.epId) return err(401, 'Unauthorized', 'Missing or invalid X-EPID', 'معرّف المنصة غير صالح', 'E1.1');

    // Activation (UAT-03 §6). Fake choice: refusals answer 422 with the E1.x code.
    if (url.href === `${FAKE_DIRECT}/api/v1/ext/platform/activation_requests` && method === 'POST') {
      const cr = String(attrs.cr_number ?? '');
      const office = this.offices.get(cr);
      if (!office || !office.registeredInEjar) return err(422, 'Not a registered brokerage office', 'Brokerage office not found', 'المكتب غير مسجل', 'E1.2');
      if (office.suspended) return err(422, 'Suspended', 'Brokerage office is suspended', 'المكتب موقوف', 'E1.3');
      if (!office.falValid) return err(422, 'Invalid FAL', 'FAL licence is invalid or expired', 'ترخيص فال غير صالح', 'E1.4');
      const services = attrs.requested_services;
      if (!Array.isArray(services) || !services.every(s => s === 'ecrs')) return err(422, 'Service not permitted', 'Requested service is not permitted', 'الخدمة غير مسموحة', 'E1.5');
      if ([...this.activations.values()].some(a => a.crNumber === cr && a.status !== 'rejected')) return err(422, 'Duplicate', 'A pending or approved request exists', 'يوجد طلب سابق', 'E1.6');
      const a: Activation = { uuid: this.id(), crNumber: cr, status: 'pending', requestNumber: `AR-${this.seq}` };
      this.activations.set(a.uuid, a);
      return ok({ data: { attributes: { submitted_status: true, request_number: a.requestNumber, request_status: 'pending', uuid: a.uuid } } }, 201);
    }

    // Business calls need an approved office (UAT-03: "Only an active association allows business transactions").
    const bo = h['x-client-bo-uuid'];
    const act = bo ? this.activations.get(bo) : undefined;
    if (!act) return err(401, 'Unauthorized', 'Missing or unknown X-Client-BO-UUID', 'معرّف المكتب غير صالح');
    if (act.status !== 'approved') return err(403, 'Forbidden', 'The office has not approved this platform', 'لم يوافق المكتب على المنصة بعد');

    // Approve / reject (path not published; fake path from pathOverrides) and verify OTP (UAT-23).
    const direct = url.href.match(/\/api\/v1\/ecrs\/contracts\/([^/]+)\/(update_contract_status|verify_otp)$/);
    if (direct && url.href.startsWith(FAKE_DIRECT)) return this.approval(direct[1]!, direct[2]!, b, attrs, bo!);

    if (!url.href.startsWith(FAKE_GATEWAY + '/')) return err(404, 'Not found', 'Unknown path', 'مسار غير معروف');
    const op = url.pathname.split('/').pop()!;
    const q = (k: string) => url.searchParams.get(k) ?? '';
    const c = q('ContractId') ? this.contracts.get(q('ContractId')) : undefined;
    if (q('ContractId') && (!c || c.office !== bo)) return err(404, 'Not found', 'Contract not found', 'العقد غير موجود');

    switch (op) {
      case 'PostContract': {
        const start = String(attrs.contract_start_date ?? ''), end = String(attrs.contract_end_date ?? '');
        if (!(start > this.today)) return err(422, 'Invalid start date', 'Backdate is not supported', 'لا يدعم التاريخ السابق');
        if (!(end > start)) return err(422, 'Invalid end date', 'End date must be after start date', 'تاريخ النهاية يجب أن يكون بعد البداية');
        const contract: Contract = { id: this.id(), number: String(10027366000 + this.seq), office: bo!, state: 'draft', type: String(attrs.contract_type), start, end, units: [], parties: [], financial: false, rentalFee: false, servicesRequired: false, terms: false, proxies: [], documents: [], customTerms: [] };
        this.contracts.set(contract.id, contract);
        return ok(this.contractDoc(contract), 201);
      }
      case 'GetContractDetails': return ok(this.contractDoc(c!));
      case 'PostContractUnit': {
        const prop = (b as { data?: { contract_property?: { id?: string; contract_units?: Array<{ id: string }> } } })?.data?.contract_property;
        const ids = prop?.contract_units?.map(u => u.id) ?? [];
        if (!prop?.id || !ids.length) return err(422, 'Invalid', 'Property and units are required', 'العقار والوحدات مطلوبة');
        for (const unitId of ids) {
          const u = this.units.get(unitId);
          if (!u || u.propertyId !== prop.id) return err(422, 'Invalid unit', 'Unit does not belong to the property', 'الوحدة لا تتبع العقار');
          c!.units.push({ id: String(this.seq += 1), unitId, cap: u.cap, rent: 0, services: [], serviceCaps: u.serviceCaps });
        }
        // Selecting a property adds the owner as lessor automatically (UAT-12).
        if (!c!.parties.some(p => p.role === 'lessor')) c!.parties.push({ id: String(this.seq += 1), role: 'lessor', entityId: 'owner-of-' + prop.id, entityType: 'individual_entities', approved: false, idNumber: '1000000001' });
        return ok({ data: c!.units.map(u => ({ id: u.id, type: 'contract_units', attributes: { contract_id: c!.id, unit_id: u.unitId, unit_rent: { amount: u.rent, currency: 'SAR' } } })) });
      }
      case 'GetContractParties': return ok({ data: c!.parties.map(p => this.partyRes(p)) });
      case 'PostContractParty': {
        const d = (b as { data?: { attributes?: { role?: string }; relationships?: { entity?: { data?: { id?: string; type?: string } } } } })?.data;
        const role = d?.attributes?.role ?? '';
        if (!['lessor', 'tenant', 'lessor_representative', 'tenant_representative'].includes(role)) return err(422, 'Invalid role', 'Unknown party role', 'دور غير معروف');
        const p: Party = { id: String(this.seq += 1), role, entityId: d?.relationships?.entity?.data?.id ?? '', entityType: d?.relationships?.entity?.data?.type ?? '', approved: false, idNumber: '2000000002' };
        c!.parties.push(p);
        return ok({ status: 200, result: 'success', data: [this.partyRes(p)] });
      }
      case 'PostContractFinancialInformation': {
        if (!attrs.iban_id && !attrs.iban_number) return err(422, 'error.ibans.not_found', 'IBAN is required', 'الآيبان مطلوب');
        c!.financial = true;
        c!.financialAttrs = { ...attrs };
        return ok({ data: { id: this.id(), type: 'financial_information', attributes: { ...attrs, max_brokerage_fee_percentage: '2.5' } } });
      }
      case 'GetContractUnitRentalCap':
        return ok({ data: c!.units.map(u => ({ id: u.id, type: 'contract_units', attributes: { contract_id: c!.id, unit_id: u.unitId, unit_rental_cap: { amount: u.cap, currency: 'SAR' }, unit_rent: { amount: u.rent, currency: 'SAR' }, unit_services_cap: u.serviceCaps.map(s => ({ service_name: s.type, service_type: s.type, unit_service_cap: { amount: s.cap, currency: 'SAR' } })) } })) });
      case 'PatchContractUnitRent': {
        const u = c!.units.find(x => x.id === q('ContractUnitId'));
        if (!u) return err(404, 'Not found', 'Contract unit not found', 'الوحدة غير موجودة');
        const amount = Number((attrs.unit_rent as { amount?: unknown } | undefined)?.amount);
        if (u.cap > 0 && amount > u.cap) return err(422, 'Rental unit rental limit exceeded', 'Rental unit rental limit exceeded', 'تجاوز الحد الأعلى لإيجار الوحدة');
        u.rent = amount;
        return ok({ data: { id: u.id, type: 'contract_units', attributes: { unit_rent: { amount, currency: 'SAR' } } } });
      }
      case 'PostContractUnitService': {
        const u = c!.units.find(x => x.id === q('UnitId'));
        if (!u) return err(404, 'Not found', 'Contract unit not found', 'الوحدة غير موجودة');
        const type = String(attrs.utility_service_type);
        const cap = u.serviceCaps.find(s => s.type === type);
        if (!cap) return err(422, 'Service not allowed', 'This service is not allowed for the unit', 'الخدمة غير مسموحة');
        if (c!.rentalFee) c!.rentalFee = false; // changing services means the rental fee must be set again (UAT-14)
        const service = { id: String(this.seq += 1), type, attrs };
        u.services.push(service);
        return ok({ data: { id: service.id, type: 'contract_unit_services', attributes: attrs } });
      }
      case 'PostContractRentalFee': {
        if (attrs.rent_type !== 'for_each_unit') return err(422, 'Invalid rent type', 'rent_type must be for_each_unit', 'نوع الإيجار غير صحيح');
        if (c!.units.some(u => !(u.rent > 0))) return err(422, 'Unit rent missing', 'Set the rent of every unit first', 'حدد إيجار كل وحدة أولاً');
        if (attrs.utilities_and_services_required === true && c!.units.every(u => !u.services.length)) return err(422, 'Services first', 'Add unit services before the rental fee', 'أضف الخدمات قبل رسوم الإيجار');
        c!.rentalFee = true;
        c!.rentalFeeAttrs = { ...attrs };
        return ok({ data: { id: this.id(), type: 'rental_fees', attributes: attrs } });
      }
      case 'PostContractTerms': {
        const answers = ((b as { data?: { relationships?: { contract_term_answers?: { data?: Array<{ attributes?: { term_template_id?: number; enabled?: boolean } }> } } } })?.data?.relationships?.contract_term_answers?.data ?? []);
        const missing = [25, 26, 35, 37, 42].filter(id => !answers.some(a => a.attributes?.term_template_id === id && a.attributes?.enabled));
        if (missing.length) return err(422, 'Mandatory terms', `Mandatory terms missing: ${missing.join(', ')}`, 'بنود إلزامية ناقصة');
        c!.terms = true;
        return ok({ data: { id: this.id(), type: 'contract_terms', attributes: attrs } });
      }
      case 'PatchContractSubmit': {
        if (this.journey(c!).some(s => s.status !== 'success')) return err(422, 'Incomplete', 'Contract journey is not complete', 'العقد غير مكتمل');
        c!.state = 'submitted';
        return ok(this.contractDoc(c!));
      }
      case 'GetContractStatus': {
        const found = [...this.contracts.values()].find(x => x.number === q('ContractNumber') && x.office === bo);
        if (!found) return err(404, 'Not found', 'Contract not found', 'العقد غير موجود');
        return ok({ status: 200, data: { contract: { contract_status: found.state, status_date: this.today } } });
      }
      case 'DeleteContract': {
        if (c!.state !== 'draft') return err(422, 'Not a draft', 'Only draft contracts can be archived', 'يمكن أرشفة المسودات فقط');
        c!.state = 'archived';
        return ok({});
      }
      default:
        return this.routeMore(op, q, c, b, attrs, bo!);
    }
  }

  /** Reading, correcting and the deed/property/office calls (UAT-11..17, 24..33). */
  private routeMore(op: string, q: (k: string) => string, c: Contract | undefined, b: unknown, attrs: Record<string, unknown>, bo: string): Response {
    const draftOnly = () => (c!.state === 'draft' ? null : err(422, 'Not a draft', 'Only a draft contract can be changed', 'يمكن تعديل المسودة فقط'));
    const party = () => c!.parties.find(p => p.id === q('PartyId'));
    const deed = () => { const d = this.deeds.get(q('DocumentId')); return d && d.office === bo ? d : undefined; };
    const deedNotFound = () => err(404, 'Not found', 'Ownership document not found', 'الصك غير موجود');
    const page = <T,>(rows: T[]) => ok({ data: rows, meta: { total: rows.length, page: 1 } });

    switch (op) {
      // ---------- contracts list (UAT-09)
      case 'GetContracts':
        return page([...this.contracts.values()].filter(x => x.office === bo).map(x => this.contractDoc(x).data));

      // ---------- units on a draft (UAT-11)
      case 'DeleteContractUnit': {
        const refused = draftOnly(); if (refused) return refused;
        const before = c!.units.length;
        c!.units = c!.units.filter(u => u.unitId !== q('UnitId') && u.id !== q('UnitId'));
        if (c!.units.length === before) return err(404, 'Not found', 'Unit is not on this contract', 'الوحدة ليست في العقد');
        return ok({});
      }
      case 'DeleteContractProperties': {
        const refused = draftOnly(); if (refused) return refused;
        c!.units = [];
        c!.parties = c!.parties.filter(p => p.role !== 'lessor'); // the owner came with the property (UAT-12)
        return ok({});
      }

      // ---------- parties (UAT-12)
      case 'GetContractParty': {
        const p = party();
        return p ? ok({ data: this.partyRes(p) }) : err(404, 'Not found', 'Party not found', 'الطرف غير موجود');
      }
      case 'PatchContractParty': {
        const refused = draftOnly(); if (refused) return refused;
        const p = party();
        if (!p) return err(404, 'Not found', 'Party not found', 'الطرف غير موجود');
        const role = attrs.role;
        if (role !== undefined && !['lessor', 'tenant', 'lessor_representative', 'tenant_representative'].includes(String(role))) return err(422, 'Invalid role', 'Unknown party role', 'دور غير معروف');
        if (role) p.role = String(role);
        return ok({ status: 200, result: 'success', data: [this.partyRes(p)] });
      }
      case 'DeleteContractParty': {
        const refused = draftOnly(); if (refused) return refused;
        if (!party()) return err(404, 'Not found', 'Party not found', 'الطرف غير موجود');
        c!.parties = c!.parties.filter(p => p.id !== q('PartyId'));
        c!.proxies = c!.proxies.filter(x => x.partyId !== q('PartyId'));
        return ok({});
      }

      // ---------- proxy documents (UAT-17)
      case 'GetContractProxyDocuments':
        if (!party()) return err(404, 'Not found', 'Party not found', 'الطرف غير موجود');
        return ok({ data: c!.proxies.filter(x => x.partyId === q('PartyId')).map(x => ({ id: x.id, type: 'proxy_documents', attributes: x.attrs })) });
      case 'PostContractProxyDocuments': {
        if (!party()) return err(404, 'Not found', 'Party not found', 'الطرف غير موجود');
        const doc = { id: String(this.seq += 1), partyId: q('PartyId'), attrs: { ...(b as Record<string, unknown>) } };
        c!.proxies.push(doc);
        return ok({ data: { id: doc.id, type: 'proxy_documents', attributes: doc.attrs } }, 201);
      }
      case 'PatchContractProxyDocuments':
      case 'DeleteContractProxyDocument':
      case 'GetContentOfProxyDocumentsDownload': {
        const doc = c!.proxies.find(x => x.id === q('ProxyDocumentId') && x.partyId === q('PartyId'));
        if (!doc) return err(404, 'Not found', 'Proxy document not found', 'الوكالة غير موجودة');
        if (op === 'GetContentOfProxyDocumentsDownload') return this.file(`proxy ${doc.id}`);
        const refused = draftOnly(); if (refused) return refused;
        if (op === 'DeleteContractProxyDocument') { c!.proxies = c!.proxies.filter(x => x !== doc); return ok({}); }
        doc.attrs = { ...doc.attrs, ...(b as Record<string, unknown>) };
        return ok({ data: { id: doc.id, type: 'proxy_documents', attributes: doc.attrs } });
      }

      // ---------- signed copies (UAT-13)
      case 'PostContractSignedDocument': {
        if (!party()) return err(404, 'Not found', 'Party not found', 'الطرف غير موجود');
        const doc = { id: String(this.seq += 1), partyId: q('PartyId') };
        c!.documents.push(doc);
        return ok({ data: { id: doc.id, type: 'contract_documents', attributes: { party_id: doc.partyId } } }, 201);
      }
      case 'PatchContractDocument':
      case 'DeleteContractDocument':
      case 'GetContractDocumentDownload': {
        if (c!.registeredDocumentId && q('DocumentId') === c!.registeredDocumentId) return this.file(`contract ${c!.number}`);
        const doc = c!.documents.find(x => x.id === q('DocumentId'));
        if (!doc) return err(404, 'Not found', 'Document not found', 'المستند غير موجود');
        if (op === 'GetContractDocumentDownload') return this.file(`document ${doc.id}`);
        if (op === 'DeleteContractDocument') { c!.documents = c!.documents.filter(x => x !== doc); return ok({}); }
        return ok({ data: { id: doc.id, type: 'contract_documents', attributes: { party_id: doc.partyId } } });
      }

      // ---------- money (UAT-14)
      case 'GetContractFinancialInformation':
        return c!.financialAttrs ? ok({ data: { id: c!.id, type: 'financial_information', attributes: c!.financialAttrs } }) : err(404, 'Not found', 'No financial information yet', 'لا توجد معلومات مالية');
      case 'PatchContractFinancialInformation': {
        const refused = draftOnly(); if (refused) return refused;
        if (!c!.financialAttrs) return err(422, 'Not found', 'Add financial information first', 'أضف المعلومات المالية أولاً');
        c!.financialAttrs = { ...c!.financialAttrs, ...attrs };
        return ok({ data: { id: c!.id, type: 'financial_information', attributes: c!.financialAttrs } });
      }
      case 'GetContractUnitServices': {
        const u = c!.units.find(x => x.id === q('UnitId'));
        if (!u) return err(404, 'Not found', 'Contract unit not found', 'الوحدة غير موجودة');
        return ok({ data: u.services.map(s => ({ id: s.id, type: 'contract_unit_services', attributes: s.attrs })) });
      }
      case 'PatchContractUnitService': {
        const refused = draftOnly(); if (refused) return refused;
        const u = c!.units.find(x => x.id === q('UnitId'));
        if (!u) return err(404, 'Not found', 'Contract unit not found', 'الوحدة غير موجودة');
        // UAT-14 gives no service id in the URL; the fake matches the service by its type.
        const s = u.services.find(x => x.type === String(attrs.utility_service_type));
        if (!s) return err(404, 'Not found', 'Unit service not found', 'الخدمة غير موجودة');
        s.attrs = { ...s.attrs, ...attrs };
        c!.rentalFee = false; // changing services means the rental fee must be set again (UAT-14)
        return ok({ data: { id: s.id, type: 'contract_unit_services', attributes: s.attrs } });
      }
      case 'DeleteContractUnitService': {
        const refused = draftOnly(); if (refused) return refused;
        const u = c!.units.find(x => x.id === q('ContractUnitId'));
        if (!u || !u.services.some(s => s.id === q('UnitServiceId'))) return err(404, 'Not found', 'Unit service not found', 'الخدمة غير موجودة');
        u.services = u.services.filter(s => s.id !== q('UnitServiceId'));
        c!.rentalFee = false;
        return ok({});
      }
      case 'GetContractRentalFee':
        return c!.rentalFeeAttrs ? ok({ data: { id: c!.id, type: 'rental_fees', attributes: c!.rentalFeeAttrs } }) : err(404, 'Not found', 'No rental fee yet', 'لا توجد رسوم إيجار');
      case 'PatchContractRentalFee': {
        const refused = draftOnly(); if (refused) return refused;
        if (attrs.rent_type !== undefined && attrs.rent_type !== 'for_each_unit') return err(422, 'Invalid rent type', 'rent_type must be for_each_unit', 'نوع الإيجار غير صحيح');
        c!.rentalFeeAttrs = { ...(c!.rentalFeeAttrs ?? {}), ...attrs };
        c!.rentalFee = true;
        return ok({ data: { id: c!.id, type: 'rental_fees', attributes: c!.rentalFeeAttrs } });
      }

      // ---------- terms and commercial extras (UAT-15, UAT-16)
      case 'GetContractTermTemplates':
        return ok({ data: [25, 26, 33, 35, 37, 42].map(id => ({ id: String(id), type: 'term_templates', attributes: { key: `term_${id}`, mandatory: [25, 26, 35, 37, 42].includes(id) } })) });
      case 'GetContractCustomTerms':
        return ok({ data: c!.customTerms.map(t => ({ id: t.id, type: 'contract_custom_terms', attributes: { content: t.content } })) });
      case 'PostContractCustomTerms': {
        const refused = draftOnly(); if (refused) return refused;
        const content = String(attrs.content ?? '').trim();
        if (!content) return err(422, 'Invalid', 'content is required', 'نص البند مطلوب');
        const t = { id: String(this.seq += 1), content };
        c!.customTerms.push(t);
        return ok({ data: { id: t.id, type: 'contract_custom_terms', attributes: { content } } }, 201);
      }
      case 'GetContractCommercialExtraInfo':
        return c!.commercial ? ok({ data: { id: c!.id, type: 'commercial_extra_info', attributes: c!.commercial } }) : err(404, 'Not found', 'No commercial information yet', 'لا توجد معلومات تجارية');
      case 'PostContractCommercialExtraInfo':
      case 'PatchContractCommercialExtraInfo': {
        if (c!.type !== 'commercial') return err(422, 'Not commercial', 'Only commercial contracts have extra info', 'للعقود التجارية فقط');
        if (op === 'PatchContractCommercialExtraInfo' && !c!.commercial) return err(422, 'Not found', 'Add commercial information first', 'أضف المعلومات التجارية أولاً');
        c!.commercial = { ...(c!.commercial ?? {}), ...attrs };
        return ok({ data: { id: c!.id, type: 'commercial_extra_info', attributes: c!.commercial } });
      }
      case 'PatchContractADNumber':
        return ok(this.contractDoc(c!));
      case 'GetContractInvoices':
        return page(c!.state === 'active' ? [{ id: `inv-${c!.id.slice(-4)}`, type: 'invoices', attributes: { amount: { amount: '125.0', currency: 'SAR' }, status: 'unpaid' } }] : []);

      // ---------- title deeds (UAT-28)
      case 'GetOwnershipDocuments': {
        const type = q('filter[ownership_document_type]');
        return page([...this.deeds.values()].filter(d => d.office === bo && (!type || d.type === type)).map(d => this.deedRes(d)));
      }
      case 'GetOwnershipDocumentDetail': {
        const d = deed();
        return d ? ok({ data: this.deedRes(d) }) : deedNotFound();
      }
      case 'PostOwnershipDocument': {
        const f = (b ?? {}) as Record<string, unknown>;
        const type = String(f.ownership_document_type ?? f['data[attributes][ownership_document_type]'] ?? '');
        const number = String(f.document_number ?? f['data[attributes][document_number]'] ?? '');
        if (!type || !number) return err(422, 'Invalid', 'ownership_document_type and document_number are required', 'نوع الصك ورقمه مطلوبان');
        return ok({ data: this.deedRes(this.newDeed(bo, type, number, String(f.issued_date ?? ''), f)) }, 201);
      }
      case 'PostOwnershipDocumentFindOrCreate': {
        const type = String(attrs.ownership_document_type ?? '');
        if (!['paper_title_deed', 'hojjat', 'other'].includes(type)) return err(422, 'Invalid type', 'Use the ETD or RERTD endpoint for this deed type', 'استخدم خدمة الصك الإلكتروني أو السجل العقاري');
        const number = String(attrs.document_number ?? '');
        const found = [...this.deeds.values()].find(d => d.office === bo && d.type === type && d.number === number);
        return ok({ data: this.deedRes(found ?? this.newDeed(bo, type, number, String(attrs.issued_date ?? ''), attrs)) }, found ? 200 : 201);
      }
      case 'PostOwnershipDocumentFindOrCreateETD':
      case 'PostOwnershipDocumentFindOrCreateRERTD': {
        const flat = (b ?? {}) as Record<string, unknown>;
        const type = op.endsWith('ETD') && !op.endsWith('RERTD') ? 'electronic_title_deed' : 'real_estate_registry_title_deed';
        if (flat.ownership_document_type !== type) return err(422, 'Invalid type', `ownership_document_type must be ${type}`, 'نوع الصك غير صحيح');
        const number = String(flat.document_number ?? '');
        const mojOwner = this.mojDeeds.get(number);
        if (!mojOwner) return err(404, 'Not found', 'The deed was not found at the Ministry of Justice', 'الصك غير موجود في وزارة العدل');
        if (type === 'electronic_title_deed' && flat.owner_id !== mojOwner && flat.allow_owners_mismatch !== true) {
          return err(409, 'Owners mismatch', 'The owner does not match the deed', 'المالك لا يطابق الصك');
        }
        const found = [...this.deeds.values()].find(d => d.office === bo && d.type === type && d.number === number);
        const d = found ?? this.newDeed(bo, type, number, String(flat.issued_date ?? ''), {});
        if (!found) d.owners.push({ id: String(this.seq += 1), role: 'property_owner', entityId: `owner-${mojOwner}`, entityType: 'individual_entities' });
        return ok({ data: this.deedRes(d) }, found ? 200 : 201);
      }
      case 'PatchOwnershipDocument': {
        const d = deed();
        if (!d) return deedNotFound();
        if (d.type === 'real_estate_registry_title_deed') return err(422, 'Not allowed', 'Real estate registry title deeds cannot be updated', 'لا يمكن تعديل صك السجل العقاري');
        d.attrs = { ...d.attrs, ...(b as Record<string, unknown>) };
        return ok({ data: this.deedRes(d) });
      }

      // ---------- deed owners (UAT-29)
      case 'GetOwnershipDocumentOwners': {
        const d = deed();
        return d ? ok({ data: d.owners.map(o => this.ownerRes(o)) }) : deedNotFound();
      }
      case 'GetOwnershipDocumentOwner':
      case 'PatchOwnershipDocumentOwner':
      case 'DeleteOwnershipDocumentOwner': {
        const d = deed();
        if (!d) return deedNotFound();
        const o = d.owners.find(x => x.id === q('OwnerId'));
        if (!o) return err(404, 'Not found', 'Owner not found', 'المالك غير موجود');
        if (op === 'GetOwnershipDocumentOwner') return ok({ data: this.ownerRes(o) });
        if (op === 'DeleteOwnershipDocumentOwner') {
          if (d.owners.filter(x => x.role === 'property_owner').length === 1 && o.role === 'property_owner') return err(422, 'Last owner', 'A deed needs at least one owner', 'يجب أن يكون للصك مالك واحد على الأقل');
          d.owners = d.owners.filter(x => x !== o);
          return ok({});
        }
        const role = String(attrs.role ?? o.role);
        if (!['property_owner', 'owner_representative'].includes(role)) return err(422, 'Invalid role', 'Unknown owner role', 'دور غير معروف');
        o.role = role;
        return ok({ status: 200, result: 'success', data: [this.ownerRes(o)] });
      }
      case 'PostOwnershipDocumentOwner': {
        const d = deed();
        if (!d) return deedNotFound();
        const data = (b as { data?: { attributes?: { role?: string }; relationships?: { entity?: { data?: { id?: string; type?: string } } } } })?.data;
        const role = data?.attributes?.role ?? '';
        const entity = data?.relationships?.entity?.data;
        if (!['property_owner', 'owner_representative'].includes(role) || !entity?.id) return err(422, 'Invalid', 'Role and entity are required', 'الدور والجهة مطلوبان');
        const o = { id: String(this.seq += 1), role, entityId: entity.id, entityType: entity.type ?? 'individual_entities' };
        d.owners.push(o);
        return ok({ status: 200, result: 'success', data: [this.ownerRes(o)] });
      }

      // ---------- properties and units (UAT-27, UAT-31)
      case 'GetProperties':
        return page([...this.properties.values()].filter(p => p.office === bo).map(p => ({ id: p.id, type: 'portfolio_properties', attributes: { ...p.attrs, ownership_document_id: p.deedId } })));
      case 'PostProperty': {
        const f = (b ?? {}) as Record<string, unknown>;
        // The real form layout is in a Postman file NHC has not sent; the fake accepts a flat `ownership_document_id`.
        const deedId = String(f.ownership_document_id ?? '');
        const d = this.deeds.get(deedId);
        if (!d || d.office !== bo) return err(422, 'Invalid', 'A valid ownership document is required', 'الصك مطلوب');
        const p: Property = { id: this.id(), office: bo, deedId, attrs: Object.fromEntries(Object.entries(f).filter(([k]) => k !== 'ownership_document_id')) };
        this.properties.set(p.id, p);
        return ok({ data: { id: p.id, type: 'portfolio_properties', attributes: { ...p.attrs, ownership_document_id: deedId } } }, 201);
      }
      case 'GetPropertyUnits':
        return page([...this.units.entries()].filter(([, u]) => u.propertyId === q('PropertyId')).map(([id]) => ({ id, type: 'units', attributes: { property_id: q('PropertyId') } })));
      case 'PostUnit': {
        const prop = this.properties.get(q('PropertyId'));
        if (!prop || prop.office !== bo) return err(404, 'Not found', 'Property not found', 'العقار غير موجود');
        if (!attrs.unit_type) return err(422, 'Invalid', 'unit_type is required', 'نوع الوحدة مطلوب');
        const unitId = String(this.seq += 1);
        this.addUnit(unitId, prop.id);
        return ok({ data: [{ id: unitId, type: 'units', attributes: { ...attrs, property_id: prop.id } }] }, 201);
      }

      // ---------- entities and IBANs (UAT-24, UAT-25)
      case 'PostIndividualEntity': {
        const idNumber = String(attrs.id_number ?? '');
        if (!/^[0-9]{10}$/.test(idNumber) || !attrs.id_type) return err(422, 'Invalid', 'id_number and id_type are required', 'رقم الهوية ونوعها مطلوبان');
        const found = this.individuals.get(idNumber);
        const id = found ?? this.id();
        this.individuals.set(idNumber, id);
        return ok({ data: { id, type: 'individual_entities', attributes: { id_number: idNumber, id_type: attrs.id_type } } }, found ? 200 : 201);
      }
      case 'GetOrganizationEntity':
        return q('registration_number') ? ok({ data: { id: 'org-' + q('registration_number'), type: 'organization_entities', attributes: { registration_number: q('registration_number') } } }) : err(404, 'Not found', 'Organization not found', 'المنشأة غير موجودة');
      case 'PatchIndividualEntity':
        return ok({ data: { id: q('IndividualId'), type: 'individual_entities', attributes: attrs } });
      case 'GetIndividualIBAN':
      case 'GetOrganizationIBAN':
        return ok({ data: [] });
      case 'PatchIndividualIBAN':
      case 'PatchOrganizationIBAN':
        return ok({ data: { id: q('IBANID'), type: 'ibans', attributes: attrs } });

      // ---------- office (UAT-32, UAT-33)
      case 'GetBrokerageAgreements': {
        // Fake choice: 25 a page, and each agreement names the owner by identity number (ASSUMED in journey.ts).
        const n = Math.max(1, Number(q('page[number]') || 1));
        const rows = (this.agreements.get(bo) ?? []).slice((n - 1) * 25, n * 25);
        return page(rows.map(a => ({ id: a.id, type: 'brokerage_agreements', attributes: { number: a.number, state: a.state, owner_id_number: a.ownerIdNumber } })));
      }
      case 'GetBrokerageAgreement': {
        const a = (this.agreements.get(bo) ?? []).find(x => x.id === q('Id'));
        return a ? ok({ data: { id: a.id, type: 'brokerage_agreements', attributes: { number: a.number, state: a.state } } }) : err(404, 'Not found', 'Brokerage agreement not found', 'اتفاقية الوساطة غير موجودة');
      }
      case 'PostOfficeRecharge': {
        const flat = (b ?? {}) as { recharge_amount?: unknown; invoice_purpose_code?: unknown };
        const amount = Number(flat.recharge_amount);
        if (!Number.isInteger(amount) || amount <= 0) return err(422, 'Invalid amount', 'recharge_amount must be a positive whole number', 'مبلغ الشحن غير صحيح');
        const r = { office: bo, amount, purpose: String(flat.invoice_purpose_code ?? ''), invoiceNumber: `INV-${this.seq += 1}` };
        this.recharges.push(r);
        return ok({ status: 200, result: 'success', data: { invoice_number: r.invoiceNumber, amount } });
      }

      default:
        return err(404, 'Not implemented in fake', `Fake Ejar does not implement ${op}`, 'غير مدعوم في المحاكي');
    }
  }

  private newDeed(office: string, type: string, number: string, issuedDate: string, attrs: Record<string, unknown>): Deed {
    const d: Deed = { id: String(this.seq += 1), office, type, number, issuedDate, attrs: { ...attrs }, owners: [] };
    this.deeds.set(d.id, d);
    return d;
  }

  private deedRes(d: Deed) {
    return {
      id: d.id, type: 'ownership_documents',
      attributes: { ownership_document_type: d.type, document_number: d.number, issued_date: d.issuedDate, is_active: true },
      relationships: { property_owners: { data: d.owners.map(o => ({ type: 'property_owners', id: o.id })) } },
    };
  }

  private ownerRes(o: { id: string; role: string; entityId: string; entityType: string }) {
    return { id: o.id, type: 'property_owners', attributes: { role: o.role, is_representative: o.role === 'owner_representative', entity_id: o.entityId, entity_type: o.entityType } };
  }

  /** A downloaded file: a few bytes standing in for the PDF or picture. */
  private file(label: string): Response {
    return new Response(new TextEncoder().encode(`%PDF-fake ${label}`), { status: 200, headers: { 'Content-Type': 'application/pdf' } });
  }

  private approval(contractId: string, kind: string, b: unknown, attrs: Record<string, unknown>, bo: string): Response {
    const c = this.contracts.get(contractId);
    if (!c || c.office !== bo) return err(404, 'Not found', 'Contract not found', 'العقد غير موجود');
    if (c.state !== 'submitted') return err(422, 'Not submitted', 'Contract is not awaiting approval', 'العقد غير بانتظار الموافقة');
    if (kind === 'update_contract_status') {
      const party = c.parties.find(p => p.idNumber === attrs.id_number);
      if (!party) return err(422, 'Party not found', 'No contract party with this ID', 'لا يوجد طرف بهذه الهوية');
      if (attrs.user_response === '2') { c.state = 'rejected'; return ok({ status: 200, result: 'success', data: [this.flatContract(c)] }); }
      if (attrs.otp !== 'true') { party.approved = true; this.settle(c); return ok({ status: 200, result: 'success', data: [this.flatContract(c)] }); }
      c.otp = { challenge: `ch-${this.seq += 1}`, payload: `enc-${this.seq}`, partyIdNumber: party.idNumber! };
      return ok({ status: 'success', otp_challenge: c.otp.challenge, payload: c.otp.payload, phone_number: '+9665******08' });
    }
    const v = (b ?? {}) as { payload?: string; otp_challenge?: string; otp_code?: string };
    if (!c.otp || v.otp_challenge !== c.otp.challenge || v.payload !== c.otp.payload) return err(422, 'Invalid challenge', 'OTP challenge not found', 'رمز التحقق غير موجود');
    if (v.otp_code !== this.otpCode) return err(422, 'Invalid OTP', 'The code is incorrect', 'الرمز غير صحيح');
    const party = c.parties.find(p => p.idNumber === c.otp!.partyIdNumber);
    if (party) party.approved = true;
    c.otp = undefined;
    this.settle(c);
    return ok({ status: 200, result: 'success', data: [this.flatContract(c)] });
  }

  /** Fake choice: the contract becomes active once the lessor and tenant have approved. */
  private settle(c: Contract): void {
    const need = c.parties.filter(p => p.role === 'lessor' || p.role === 'tenant');
    if (need.length >= 2 && need.every(p => p.approved)) { c.state = 'active'; c.registeredDocumentId = c.registeredDocumentId ?? String(this.seq += 1); }
  }

  private journey(c: Contract) {
    const s = (done: boolean) => (done ? 'success' : 'initial');
    return [
      { name: 'contract_parties', status: s(c.parties.some(p => p.role === 'lessor') && c.parties.some(p => p.role === 'tenant')), details: [] },
      { name: 'property_details', status: s(c.units.length > 0), details: [] },
      { name: 'financial_terms', status: s(c.financial && c.rentalFee), details: [] },
      { name: 'terms_and_conditions', status: s(c.terms), details: [] },
    ];
  }

  private contractDoc(c: Contract) {
    return { data: { id: c.id, type: 'contracts', attributes: { state: c.state, state_detail: null, contract_number: c.number, contract_type: c.type, backdated: false, contract_start_date: c.start, contract_end_date: c.end, journey_states: this.journey(c), platform: 'ECRS', contract_document_id: c.registeredDocumentId ?? null } } };
  }

  private flatContract(c: Contract) {
    return { type: 'contracts', id: c.id, attributes: { id: c.id, contract_number: c.number, version: 1, contract_start_date: c.start, contract_end_date: c.end, contract_type: c.type } };
  }

  private partyRes(p: Party) {
    return { id: p.id, type: 'contract_parties', attributes: { role: p.role, approved: p.approved, entity_id: p.entityId, entity_type: p.entityType, id_number: p.idNumber } };
  }
}

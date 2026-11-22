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
interface ContractUnit { id: string; unitId: string; cap: number; rent: number; services: Array<{ type: string; amount?: number }>; serviceCaps: Array<{ type: string; cap: number }> }
interface Contract {
  id: string; number: string; office: string; state: string; type: string; start: string; end: string;
  units: ContractUnit[]; parties: Party[]; financial: boolean; rentalFee: boolean; servicesRequired: boolean; terms: boolean;
  otp?: { challenge: string; payload: string; partyIdNumber: string };
}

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
    else if (init?.body instanceof FormData) parsed = Object.fromEntries([...init.body.keys()].map(k => [k, '[form]']));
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
        const contract: Contract = { id: this.id(), number: String(10027366000 + this.seq), office: bo!, state: 'draft', type: String(attrs.contract_type), start, end, units: [], parties: [], financial: false, rentalFee: false, servicesRequired: false, terms: false };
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
        u.services.push({ type });
        return ok({ data: { id: String(this.seq += 1), type: 'contract_unit_services', attributes: attrs } });
      }
      case 'PostContractRentalFee': {
        if (attrs.rent_type !== 'for_each_unit') return err(422, 'Invalid rent type', 'rent_type must be for_each_unit', 'نوع الإيجار غير صحيح');
        if (c!.units.some(u => !(u.rent > 0))) return err(422, 'Unit rent missing', 'Set the rent of every unit first', 'حدد إيجار كل وحدة أولاً');
        if (attrs.utilities_and_services_required === true && c!.units.every(u => !u.services.length)) return err(422, 'Services first', 'Add unit services before the rental fee', 'أضف الخدمات قبل رسوم الإيجار');
        c!.rentalFee = true;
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
        return err(404, 'Not implemented in fake', `Fake Ejar does not implement ${op}`, 'غير مدعوم في المحاكي');
    }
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
    if (need.length >= 2 && need.every(p => p.approved)) c.state = 'active';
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
    return { data: { id: c.id, type: 'contracts', attributes: { state: c.state, state_detail: null, contract_number: c.number, contract_type: c.type, backdated: false, contract_start_date: c.start, contract_end_date: c.end, journey_states: this.journey(c), platform: 'ECRS' } } };
  }

  private flatContract(c: Contract) {
    return { type: 'contracts', id: c.id, attributes: { id: c.id, contract_number: c.number, version: 1, contract_start_date: c.start, contract_end_date: c.end, contract_type: c.type } };
  }

  private partyRes(p: Party) {
    return { id: p.id, type: 'contract_parties', attributes: { role: p.role, approved: p.approved, entity_id: p.entityId, entity_type: p.entityType, id_number: p.idNumber } };
  }
}

/**
 * A stand-in for the payment provider's platform API, modelled on its published pages and on what our sandbox run of
 * 16 Dec 2026 saw (create merchant → status pending with required_documents; upload a paper; a text file refused;
 * status with reasons; review; a Nafath signing link). Tests only: made-up ids and data, nothing real.
 */
export const FAKE_ORIGIN = 'https://apimig.moyasar.com';
export const FAKE_KEY = 'platform_fake_key_for_tests_only';

interface FakeDoc { id: string; type: string; info: Record<string, string>; mime: string; size: number }
interface FakeMerchant {
  id: string;
  type: string;
  status: string;
  reasons: string[];
  owners_count: number;
  documents: FakeDoc[];
  signature: { status: 'unsigned' | 'initiated' | 'signed'; url?: string };
  /** Papers it takes with their details alone (requires_upload false). */
  detailsOnly: string[];
}

export interface FakeCall { method: string; path: string; body: unknown; authorization: string | null }

let counter = 0;
const nextId = () => {
  counter += 1;
  return `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
};

const FILE = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]*)$/;
const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];

function required(m: FakeMerchant) {
  return [
    { type: 'commercial_registration', requires_upload: true, required_count: 1 },
    { type: 'owner_id', requires_upload: true, required_count: m.owners_count },
    { type: 'bank_iban_certificate', requires_upload: true, required_count: 1 },
    ...m.detailsOnly.map((type) => ({ type, requires_upload: false, required_count: 1 })),
  ];
}

export function fakePlatform() {
  const merchants = new Map<string, FakeMerchant>();
  const calls: FakeCall[] = [];
  /** The next answers to force, by "METHOD path-kind" ("POST documents"): a status code. */
  const forced = new Map<string, number>();

  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const view = (m: FakeMerchant) => ({
    id: m.id, entity_id: nextId(), type: m.type, status: m.status, name: 'Made-up Company', website: 'https://example.com',
    email: 'owner@example.com', owners_count: m.owners_count, signatory: 'owner', signatory_count: null,
    documents_complete: required(m).every((r) => m.documents.filter((d) => d.type === r.type).length >= r.required_count),
    signature: m.signature,
    // Present in the real answer; the client must drop them.
    api_keys: { test: { publishable_key: 'pk_test_fake', secret_key: 'sk_test_fake' } },
    fees: [{ name: 'cc_charge_rate', rate: '9.99', fixed: '9.99' }],
    required_documents: required(m),
    comment: 'Free text from the onboarding team, never shown.',
    reasons: m.reasons,
    documents: m.documents.map((d) => ({ id: d.id, type: d.type, file_uploaded: true })),
  });

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input.toString() : input.url);
    const method = (init?.method ?? 'GET').toUpperCase();
    const authorization = new Headers(init?.headers).get('authorization');
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path: url.pathname, body, authorization });
    if (url.origin !== FAKE_ORIGIN) return json(404, { type: 'api_error', message: 'wrong host' });
    const expected = `Basic ${Buffer.from(`${FAKE_KEY}:`).toString('base64')}`;
    if (authorization !== expected) return json(401, { type: 'authentication_error', message: 'Invalid authorization credentials', errors: null });
    const parts = url.pathname.split('/').filter(Boolean); // v1 merchants :id [documents [:doc] | review]
    const kind = parts[3] ?? (parts[2] ? 'merchant' : 'merchants');
    const force = forced.get(`${method} ${kind}`);
    if (force) { forced.delete(`${method} ${kind}`); return json(force, { type: 'api_error', message: `forced ${force}; secret details 1000000017`, errors: null }); }

    if (method === 'POST' && parts.length === 2) {
      const m: FakeMerchant = { id: nextId(), type: body?.type ?? 'company', status: 'pending', reasons: [], owners_count: body?.owners_count ?? 1, documents: [], signature: { status: 'unsigned' }, detailsOnly: [] };
      merchants.set(m.id, m);
      return json(201, view(m));
    }
    const m = merchants.get(parts[2] ?? '');
    if (!m) return json(404, { type: 'record_not_found', message: 'The merchant record you were looking for was not found.', errors: null });
    if (method === 'GET' && parts.length === 3) return json(200, view(m));
    if (method === 'POST' && kind === 'documents' && parts.length === 4) {
      const detailsOnly = m.detailsOnly.includes(String(body?.type)) && body?.file === undefined;
      const file = detailsOnly ? ['', 'none', ''] : FILE.exec(String(body?.file ?? ''));
      if (!file || (!detailsOnly && !ACCEPTED.includes(file[1] ?? ''))) return json(400, { type: 'invalid_request', message: null, errors: { file: ['is not an accepted type'] } });
      const info = (body?.info ?? {}) as Record<string, string>;
      if (body?.type === 'bank_iban_certificate' && !/^SA\d{22}$/.test(info.iban ?? '')) {
        return json(400, { type: 'invalid_request', message: null, errors: { 'info.iban': [`${info.iban} is invalid`] } });
      }
      if (body?.type === 'owner_id' && !/^[12]\d{9}$/.test(info.id ?? '')) return json(400, { type: 'invalid_request', message: null, errors: { 'info.id': ['is invalid'] } });
      const doc = { id: nextId(), type: String(body.type), info, mime: file[1] ?? '', size: Buffer.from(file[2] ?? '', 'base64').length };
      m.documents.push(doc);
      // Once an owner's ID is in, the provider prepares the Nafath contract.
      if (doc.type === 'owner_id' && m.signature.status === 'unsigned') m.signature = { status: 'initiated', url: `https://sign.nafath.sa/contract/${m.id}` };
      return json(200, { id: doc.id, type: doc.type, file_uploaded: true });
    }
    if (method === 'DELETE' && kind === 'documents' && parts.length === 5) {
      const before = m.documents.length;
      m.documents = m.documents.filter((d) => d.id !== parts[4]);
      return before === m.documents.length ? json(404, { type: 'record_not_found', message: 'not found', errors: null }) : new Response(null, { status: 204 });
    }
    if (method === 'POST' && kind === 'review') {
      m.status = 'under_review';
      m.reasons = [];
      return json(200, view(m));
    }
    return json(404, { type: 'api_error', message: 'unknown path', errors: null });
  };

  return {
    fetchImpl,
    calls,
    merchants,
    create(owners = 1, detailsOnly: string[] = []) {
      const m: FakeMerchant = { id: nextId(), type: 'company', status: 'pending', reasons: [], owners_count: owners, documents: [], signature: { status: 'unsigned' }, detailsOnly };
      merchants.set(m.id, m);
      return m;
    },
    /** The provider's review result: a status with reasons. */
    review(id: string, status: string, reasons: string[] = []) {
      const m = merchants.get(id);
      if (!m) throw new Error('no such merchant');
      m.status = status;
      m.reasons = reasons;
    },
    force(key: string, status: number) { forced.set(key, status); },
  };
}

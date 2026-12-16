// /api/payments/documents against a fake payment provider (fakePlatform.ts) and in-memory stand-ins for the database
// functions and the private bucket. Made-up data only.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { runPaymentDocuments, databaseRefusal, DatabaseError, PaymentDocumentsRefusal, type DocumentsDb, type DocumentsStorage, type ToSend } from '../documentsRoute';
import { platformClient, ProviderRefusal, readingOf, refusalOf, type MerchantReading } from '../platformClient';
import { fakePlatform, FAKE_KEY, FAKE_ORIGIN } from './fakePlatform';
import type { DocType } from '../../../../src/lib/payments/documentTypes';
import { PAPER_MAX_BYTES, SERVER_MAX_BODY_BYTES } from '../../../../src/lib/payments/fileRules';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const PDF = new TextEncoder().encode('%PDF-1.7\n%made up\n');
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
// Made up, in two parts so it never reads as a company's fact.
const IBAN = 'SA11' + '00000000000000012345';
const OWNER = { id: '1000000017', date_of_birth: '1990-01-01', mobile: '0500000017' };
const SECRETS = [IBAN, '1000000017', '0500000017', '1990-01-01', FAKE_KEY, 'sk_test_fake', '9.99', 'Moyasar', 'moyasar'];

interface Row { id: string; type: DocType; index: number; details: Record<string, string>; path: string | null; mime: string | null; state: 'draft' | 'ready' | 'sent'; provider: string | null }

function world(options: { may?: Partial<Record<'view' | 'edit', boolean>>; merchant?: string | null; provider?: boolean; detailsOnly?: string[]; alertWorks?: boolean } = {}) {
  const fake = fakePlatform();
  const merchant = options.merchant === undefined ? fake.create(2, options.detailsOnly ?? []).id : options.merchant;
  const alerts: string[] = [];
  const alertWorks = options.alertWorks ?? true;
  const signatories: Array<[string, number]> = [];
  const noUpload = new Set(options.detailsOnly ?? []);
  const rows: Row[] = [];
  const objects = new Map<string, Uint8Array>();
  const readings: Array<{ reading: MerchantReading; sent: boolean }> = [];
  let ids = 0;
  const id = () => { ids += 1; return `aaaaaaaa-0000-4000-8000-${String(ids).padStart(12, '0')}`; };
  const required: Array<{ type: string; count: number }> = [{ type: 'commercial_registration', count: 1 }, { type: 'owner_id', count: 2 }, { type: 'bank_iban_certificate', count: 1 }];
  const db: DocumentsDb = {
    async may(need) {
      if (options.may?.[need] === false) throw databaseRefusal({ code: 'WS403' }, 'ar');
    },
    async save(type, index, details) {
      let row = rows.find((r) => r.type === type && r.index === index);
      if (!row) { row = { id: id(), type, index, details: {}, path: null, mime: null, state: 'draft', provider: null }; rows.push(row); }
      const merged = { ...row.details, ...details };
      if (JSON.stringify(merged) !== JSON.stringify(row.details) || (row.state === 'draft' && noUpload.has(type))) {
        row.details = merged; row.state = row.path || noUpload.has(type) ? 'ready' : 'draft';
      }
      return row.id;
    },
    async fileSet(docId, path, _name, mime) {
      const row = rows.find((r) => r.id === docId);
      if (!row) throw new DatabaseError('WS404');
      if (!path.startsWith(`${docId}/`)) throw new DatabaseError('WS422');
      const old = row.path;
      row.path = path; row.mime = mime; row.state = 'ready';
      return old;
    },
    async file(docId) {
      const row = rows.find((r) => r.id === docId);
      if (!row?.path) throw new DatabaseError('WS404');
      return { bucket: 'payment-documents', path: row.path, name: 'paper', mime: row.mime ?? '' };
    },
    async merchant() { return merchant; },
    async toSend(): Promise<ToSend> {
      if (!merchant) throw new DatabaseError('WS409');
      const missing = required.reduce((n, r) => n + Math.max(0, r.count - rows.filter((x) => x.type === r.type && x.path).length), 0);
      return { merchant_id: merchant, missing, documents: rows.filter((r) => r.state === 'ready').map((r) => ({
        id: r.id, type: r.type, index: r.index, details: r.details, path: r.path, mime: r.mime, provider_document_id: r.provider, requires_upload: !noUpload.has(r.type) })) };
    },
    async sent(docId, providerId, path) {
      const row = rows.find((r) => r.id === docId)!;
      if (row.state !== 'ready' || row.path !== path) throw new DatabaseError('WS404');
      row.state = 'sent'; row.provider = providerId;
    },
    async reading(reading, sent) { readings.push({ reading, sent }); },
    async alert(problem) { alerts.push(problem); return alertWorks; },
    async signatory(type, count) { signatories.push([type, count]); },
  };
  const storage: DocumentsStorage = {
    async put(path, bytes) { objects.set(path, bytes); },
    async get(path) { const o = objects.get(path); if (!o) throw new Error('no object'); return o; },
    async remove(path) { objects.delete(path); },
    async sign(path, seconds) { return `https://fake1.example.invalid/storage/v1/object/sign/payment-documents/${path}?token=t&expires=${seconds}`; },
  };
  let uuid = 0;
  const ctx = {
    db, storage,
    provider: options.provider === false ? null : platformClient({ origin: FAKE_ORIGIN, key: FAKE_KEY, fetchImpl: fake.fetchImpl }),
    newId: () => { uuid += 1; return `bbbbbbbb-0000-4000-8000-${String(uuid).padStart(12, '0')}`; },
  };
  const run = (body: Record<string, unknown>) => runPaymentDocuments(body, ctx);
  return { fake, merchant, rows, objects, readings, alerts, signatories, run, ctx };
}

const noSecrets = (value: unknown) => {
  const text = JSON.stringify(value);
  for (const s of SECRETS) expect(text, `answer holds ${s}`).not.toContain(s);
};

async function fillAll(w: ReturnType<typeof world>) {
  expect((await w.run({ action: 'save', type: 'commercial_registration', index: 1, details: { number: '7000000001' }, file: { name: 'cr.pdf', data: b64(PDF) } })).status).toBe(200);
  expect((await w.run({ action: 'save', type: 'bank_iban_certificate', index: 1, details: { holder: 'شركة تجريبية', iban: IBAN }, file: { name: 'iban.png', data: `data:image/png;base64,${b64(PNG)}` } })).status).toBe(200);
  for (const index of [1, 2]) {
    expect((await w.run({ action: 'save', type: 'owner_id', index, details: { ...OWNER, id: index === 1 ? '1000000017' : '2000000028' }, file: { name: `id-${index}.png`, data: b64(PNG) } })).status).toBe(200);
  }
}

describe('saving a paper', () => {
  it('stores the file at the paper\'s own path in the private bucket and answers without details or path', async () => {
    const w = world();
    const res = await w.run({ action: 'save', type: 'bank_iban_certificate', index: 1, details: { holder: 'شركة تجريبية', iban: 'sa11 0000 0000 0000 0001 2345' }, file: { name: 'iban.png', data: b64(PNG) } });
    expect(res.status).toBe(200);
    const row = w.rows[0];
    expect(row.details).toEqual({ holder: 'شركة تجريبية', iban: IBAN });
    expect(row.path).toMatch(new RegExp(`^${row.id}/bbbbbbbb-[0-9a-f-]+\\.png$`));
    expect([...w.objects.keys()]).toEqual([row.path]);
    expect(Object.keys(res.body).sort()).toEqual(['id', 'ok']);
    noSecrets(res.body);
    expect(w.fake.calls).toHaveLength(0);
  });

  it('replaces the file and removes the old object', async () => {
    const w = world();
    await w.run({ action: 'save', type: 'commercial_registration', details: { number: '7000000001' }, file: { name: 'a.pdf', data: b64(PDF) } });
    const first = w.rows[0].path;
    await w.run({ action: 'save', type: 'commercial_registration', details: {}, file: { name: 'b.png', data: b64(PNG) } });
    expect(w.rows[0].path).not.toBe(first);
    expect([...w.objects.keys()]).toEqual([w.rows[0].path]);
  });

  it('refuses any file that is not PDF, PNG, JPEG or WEBP by its bytes, whatever its name', async () => {
    const w = world();
    for (const data of [b64(new TextEncoder().encode('hello, a text file')), b64(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), 'not base64 !!']) {
      const res = await w.run({ action: 'save', type: 'commercial_registration', details: { number: '7000000001' }, file: { name: 'renamed.pdf', data } });
      expect(res.status).toBe(415);
      expect(String(res.body.error)).toContain('PDF');
    }
    expect(w.objects.size).toBe(0);
    expect(w.rows).toHaveLength(0);
  });

  it('refuses a file over 3 MB before storing anything', async () => {
    const w = world();
    const big = new Uint8Array(PAPER_MAX_BYTES + 10); big.set(PDF);
    const res = await w.run({ action: 'save', type: 'commercial_registration', details: { number: '7000000001' }, file: { name: 'big.pdf', data: b64(big) } });
    expect(res.status).toBe(413);
    expect(w.objects.size).toBe(0);
  });

  it('refuses wrong details by field, in plain words, without echoing them', async () => {
    const w = world();
    const res = await w.run({ action: 'save', type: 'owner_id', index: 1, details: { id: '9999', mobile: '123', date_of_birth: '1990-01-01' }, language: 'en' });
    expect(res.status).toBe(422);
    expect(res.body.problems).toEqual({ id: 'format', mobile: 'format' });
    expect(String(res.body.error)).not.toContain('9999');
    expect((await w.run({ action: 'save', type: 'made_up', index: 1, details: {} })).status).toBe(400);
    expect((await w.run({ action: 'save', type: 'owner_id', index: 21, details: {} })).status).toBe(400);
    expect((await w.run({ action: 'unknown' })).status).toBe(400);
  });
});

describe('who may act', () => {
  it('a person without the edit key saves and sends nothing, and the provider is never called', async () => {
    const w = world({ may: { edit: false } });
    for (const body of [{ action: 'save', type: 'commercial_registration', details: { number: '7000000001' }, file: { name: 'a.pdf', data: b64(PDF) } }, { action: 'send' }]) {
      const res = await w.run(body);
      expect(res.status).toBe(403);
    }
    expect(w.rows).toHaveLength(0);
    expect(w.objects.size).toBe(0);
    expect(w.fake.calls).toHaveLength(0);
  });

  it('a person without the view key opens no file and refreshes nothing', async () => {
    const w = world({ may: { view: false, edit: false } });
    expect((await w.run({ action: 'file', id: 'aaaaaaaa-0000-4000-8000-000000000001' })).status).toBe(403);
    expect((await w.run({ action: 'refresh' })).status).toBe(403);
    expect(w.fake.calls).toHaveLength(0);
  });
});

describe('opening a file', () => {
  it('signs only the paper\'s own path in this company\'s bucket, for one minute', async () => {
    const w = world();
    await w.run({ action: 'save', type: 'commercial_registration', details: { number: '7000000001' }, file: { name: 'cr.pdf', data: b64(PDF) } });
    const id = w.rows[0].id;
    const res = await w.run({ action: 'file', id });
    expect(res.status).toBe(200);
    expect(String(res.body.url)).toContain(`/payment-documents/${id}/`);
    expect(String(res.body.url)).toContain('expires=60');
  });

  it('an id or a path from elsewhere opens nothing', async () => {
    const w = world();
    await w.run({ action: 'save', type: 'commercial_registration', details: { number: '7000000001' }, file: { name: 'cr.pdf', data: b64(PDF) } });
    const id = w.rows[0].id;
    expect((await w.run({ action: 'file', id: '99999999-0000-4000-8000-000000000009' })).status).toBe(404);
    expect((await w.run({ action: 'file', id: '../other' })).status).toBe(400);
    // The database row pointing at another paper's folder, or another bucket, is refused before signing.
    w.ctx.db.file = async () => ({ bucket: 'payment-documents', path: '99999999-0000-4000-8000-000000000009/x.pdf', name: 'x', mime: 'application/pdf' });
    expect((await w.run({ action: 'file', id })).status).toBe(404);
    w.ctx.db.file = async () => ({ bucket: 'company-profile', path: `${id}/x.pdf`, name: 'x', mime: 'application/pdf' });
    expect((await w.run({ action: 'file', id })).status).toBe(404);
    w.ctx.db.file = async () => ({ bucket: 'payment-documents', path: `${id}/../99999999/x.pdf`, name: 'x', mime: 'application/pdf' });
    expect((await w.run({ action: 'file', id })).status).toBe(404);
  });
});

describe('sending to the provider', () => {
  it('refuses while a required paper has no file, without calling the provider', async () => {
    const w = world();
    await w.run({ action: 'save', type: 'commercial_registration', details: { number: '7000000001' }, file: { name: 'cr.pdf', data: b64(PDF) } });
    const res = await w.run({ action: 'send' });
    expect(res.status).toBe(409);
    expect(String(res.body.error)).toContain('3');
    expect(w.fake.calls).toHaveLength(0);
  });

  it('sends every paper with its details whole, then sends for review and records only the reviewed fields', async () => {
    const w = world();
    await fillAll(w);
    const res = await w.run({ action: 'send' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, sent: 4, status: 'under_review' });
    const uploads = w.fake.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/documents'));
    expect(uploads).toHaveLength(4);
    const bank = uploads.find((c) => (c.body as { type: string }).type === 'bank_iban_certificate')!.body as { info: Record<string, string>; file: string };
    expect(bank.info).toEqual({ holder: 'شركة تجريبية', iban: IBAN });
    expect(bank.file.startsWith('data:image/png;base64,')).toBe(true);
    expect(w.fake.calls.every((c) => c.authorization === `Basic ${Buffer.from(`${FAKE_KEY}:`).toString('base64')}`)).toBe(true);
    expect(w.fake.calls.at(-1)).toMatchObject({ method: 'POST', path: `/v1/merchants/${w.merchant}/review` });
    expect(w.rows.every((r) => r.state === 'sent')).toBe(true);
    const last = w.readings.at(-1)!;
    expect(last.sent).toBe(true);
    expect(Object.keys(last.reading).sort()).toEqual(['documents', 'documents_complete', 'reasons', 'required_documents', 'signature', 'status']);
    expect(last.reading.signature.status).toBe('initiated');
    noSecrets(last.reading);
    noSecrets(res.body);
  });

  it('a replacement removes the provider\'s old paper first and sends the new one', async () => {
    const w = world();
    await fillAll(w);
    await w.run({ action: 'send' });
    w.fake.review(w.merchant!, 'missing_docs', ['bank_account_not_matching']);
    const oldProvider = w.rows.find((r) => r.type === 'bank_iban_certificate')!.provider!;
    await w.run({ action: 'save', type: 'bank_iban_certificate', details: { holder: 'شركة تجريبية للتطوير' }, file: { name: 'new.pdf', data: b64(PDF) } });
    w.fake.calls.length = 0;
    expect((await w.run({ action: 'send' })).status).toBe(200);
    expect(w.fake.calls.map((c) => `${c.method} ${c.path.split('/').slice(4).join('/') || c.path.split('/').at(-1)}`)).toEqual([
      `DELETE documents/${oldProvider}`, 'POST documents', 'POST review']);
    expect(w.fake.merchants.get(w.merchant!)!.documents.filter((d) => d.type === 'bank_iban_certificate')).toHaveLength(1);
  });

  it('a file the provider refuses is named in plain words; what was sent before stays sent', async () => {
    const w = world();
    await fillAll(w);
    const owner2 = w.rows.find((r) => r.type === 'owner_id' && r.index === 2)!;
    owner2.mime = 'text/plain';
    const res = await w.run({ action: 'send', language: 'en' });
    expect(res.status).toBe(422);
    expect(String(res.body.error)).toContain('Owner ID 2');
    expect(String(res.body.error)).toContain('refused the file');
    expect(w.rows.filter((r) => r.state === 'sent').length).toBeGreaterThan(0);
    expect(owner2.state).toBe('ready');
    expect(w.fake.calls.some((c) => c.path.endsWith('/review'))).toBe(false);
    noSecrets(res.body);
  });

  it('a paper the provider takes without a file is sent with its details alone', async () => {
    const w = world({ detailsOnly: ['vat_certificate'] });
    await fillAll(w);
    const res = await w.run({ action: 'save', type: 'vat_certificate', index: 1, details: { number: '300000000000003' } });
    expect(res.status).toBe(200);
    expect(w.rows.find((r) => r.type === 'vat_certificate')!.state).toBe('ready');
    expect((await w.run({ action: 'send' })).status).toBe(200);
    const vat = w.fake.calls.find((c) => c.method === 'POST' && (c.body as { type?: string })?.type === 'vat_certificate')!.body as Record<string, unknown>;
    expect(vat.info).toEqual({ number: '300000000000003' });
    expect('file' in vat).toBe(false);
    expect(w.rows.find((r) => r.type === 'vat_certificate')!.state).toBe('sent');
  });

  it('a paper whose file changed during the send is not marked sent, and its copy is taken back from the provider', async () => {
    const w = world();
    await fillAll(w);
    const bank = w.rows.find((r) => r.type === 'bank_iban_certificate')!;
    const sent = w.ctx.db.sent;
    w.ctx.db.sent = async (id, providerId, path) => { if (id === bank.id) bank.path = `${bank.id}/changed.png`; return sent(id, providerId, path); };
    const res = await w.run({ action: 'send', language: 'en' });
    expect(res.status).toBe(409);
    expect(String(res.body.error)).toContain('changed while it was being sent');
    expect(bank.state).toBe('ready');
    expect(w.fake.merchants.get(w.merchant!)!.documents.some((d) => d.type === 'bank_iban_certificate')).toBe(false);
  });

  it('a refusal of Wassel\'s own key records one alert and honest words', async () => {
    const w = world();
    await fillAll(w);
    w.fake.force('POST documents', 401);
    const res = await w.run({ action: 'send', language: 'en' });
    expect(w.alerts).toEqual(['key_refused']);
    expect(String(res.body.error)).toContain("contact Wassel's support");
    expect(String(res.body.error)).not.toContain('has been told');
  });

  it('an account the provider cannot find is alerted too; without a written alert the words only send to support', async () => {
    const w = world();
    w.fake.merchants.delete(w.merchant!);
    const res = await w.run({ action: 'refresh', language: 'en' });
    expect(w.alerts).toEqual(['not_found']);
    expect(String(res.body.error)).toContain('cannot find the payment account');
    expect(String(res.body.error)).toContain('We recorded an alert');
    const quiet = world({ alertWorks: false });
    await fillAll(quiet);
    quiet.fake.force('POST documents', 401);
    const r2 = await quiet.run({ action: 'send', language: 'en' });
    expect(String(r2.body.error)).not.toContain('recorded');
    expect(String(r2.body.error)).toContain("Contact Wassel's support");
  });

  it('a provider failure never passes on its words, the key or a detail', async () => {
    const w = world();
    await fillAll(w);
    for (const [status, retry] of [[500, true], [429, true], [401, false]] as const) {
      w.fake.force('POST documents', status);
      const res = await w.run({ action: 'send' });
      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(res.body.retryable).toBe(retry);
      noSecrets(res.body);
      expect(String(res.body.error)).not.toContain('forced');
    }
  });

  it('while the provider is not configured nothing leaves the server', async () => {
    const w = world({ provider: false });
    await fillAll(w);
    for (const action of ['send', 'refresh']) {
      const res = await w.run({ action });
      expect(res.status).toBe(503);
    }
    expect(w.fake.calls).toHaveLength(0);
  });
});

describe('database refusals in their own words', () => {
  it('a concurrent first save, a half-finished save and an unrecorded answer each say what happened', async () => {
    expect(databaseRefusal({ code: '23505' }, 'en').message).toContain('Someone else just saved');
    expect(databaseRefusal({ code: 'WS422' }, 'en', 'send').message).toContain('answer was not recorded');
    expect(databaseRefusal({ code: 'WS422' }, 'en', 'save').message).toContain('Fix them');
    expect(databaseRefusal({ code: 'WS404' }, 'en', 'send').message).toContain('changed while it was being sent');
    const w = world();
    w.ctx.storage.put = async () => { throw new Error('storage down'); };
    const res = await w.run({ action: 'save', type: 'commercial_registration', details: { number: '7000000001' }, file: { name: 'cr.pdf', data: b64(PDF) }, language: 'en' });
    expect(res.status).toBe(500);
    expect(String(res.body.error)).toContain('The details were saved, but the file did not upload');
    expect(String(res.body.error)).not.toContain('Nothing changed');
    w.ctx.db.save = async () => { throw new DatabaseError('23505'); };
    expect(String((await w.run({ action: 'save', type: 'commercial_registration', details: {}, language: 'en' })).body.error)).toContain('Someone else just saved');
  });
});

describe('who signs and the Company profile numbers', () => {
  it('saves who signs for an editor only, and refuses anything else', async () => {
    const w = world();
    expect((await w.run({ action: 'signatory', type: 'power_of_attorney', count: 2 })).status).toBe(200);
    expect((await w.run({ action: 'signatory', type: 'owner', count: 3 })).status).toBe(200);
    expect(w.signatories).toEqual([['power_of_attorney', 2], ['owner', 1]]);
    expect((await w.run({ action: 'signatory', type: 'someone' })).status).toBe(400);
    expect((await w.run({ action: 'signatory', type: 'owner', count: 9 })).status).toBe(400);
    const viewer = world({ may: { edit: false } });
    expect((await viewer.run({ action: 'signatory', type: 'owner' })).status).toBe(403);
    expect(viewer.signatories).toEqual([]);
  });

  it('a CR without a valid number in the Company profile is not sent, and says where to fix it', async () => {
    const w = world();
    await fillAll(w);
    w.rows.find((r) => r.type === 'commercial_registration')!.details = {};
    const res = await w.run({ action: 'send', language: 'en' });
    expect(res.status).toBe(422);
    expect(String(res.body.error)).toContain('Company profile');
    expect(w.fake.calls).toHaveLength(0);
  });
});

describe('the body limit', () => {
  it('a 3 MB file with the longest details fits under the app server\'s body cap', () => {
    const app = readFileSync(new URL('../../../../server/app.ts', import.meta.url), 'utf8');
    const cap = Number(/export const MAX_BODY_BYTES = ([\d_]+);/.exec(app)?.[1]?.replaceAll('_', ''));
    expect(cap).toBe(SERVER_MAX_BODY_BYTES);
    const file = 'A'.repeat(Math.ceil(PAPER_MAX_BYTES / 3) * 4);
    const details = Object.fromEntries(['name', 'street', 'district', 'building_number', 'secondary_number', 'postal_code', 'city', 'country'].map((k) => [k, 'ش'.repeat(255)]));
    const body = JSON.stringify({ action: 'save', type: 'owner_address', index: 20, details, file: { name: 'x'.repeat(200) + '.pdf', data: `data:application/pdf;base64,${file}` }, language: 'ar' });
    expect(Buffer.byteLength(body)).toBeLessThan(cap);
  });
});

describe('refreshing', () => {
  it('reads the account back: status, reasons and the Nafath link; an account not opened says so', async () => {
    const w = world();
    await fillAll(w);
    await w.run({ action: 'send' });
    w.fake.review(w.merchant!, 'missing_docs', ['owner_id_unclear', 'app_missing_refund_policy']);
    const res = await w.run({ action: 'refresh' });
    expect(res.body).toEqual({ ok: true, status: 'missing_docs' });
    expect(w.readings.at(-1)!.reading.reasons).toEqual(['owner_id_unclear', 'app_missing_refund_policy']);
    expect(w.readings.at(-1)!.sent).toBe(false);
    const closed = world({ merchant: null });
    const none = await closed.run({ action: 'refresh' });
    expect(none.status).toBe(409);
    expect(closed.fake.calls).toHaveLength(0);
  });
});

describe('the platform client', () => {
  it('accepts only a platform key and sends it only as Basic auth', () => {
    for (const key of ['sk_test_123456', 'pk_live_123456', '', 'platform_']) {
      expect(() => platformClient({ origin: FAKE_ORIGIN, key })).toThrow(ProviderRefusal);
    }
    expect(() => platformClient({ origin: FAKE_ORIGIN, key: FAKE_KEY })).not.toThrow();
  });

  it('keeps only the reviewed fields of a merchant and plain reason codes', () => {
    const reading = readingOf({ status: 'missing_docs', reasons: ['owner_id_unclear', 'x<script>', 7], fees: [{ rate: 1 }], api_keys: {},
      signature: { status: 'initiated', url: 'javascript:alert(1)' }, required_documents: [{ type: 'owner_id', required_count: 99 }, { type: 'Bad Type' }] });
    expect(reading).toEqual({ status: 'missing_docs', reasons: ['owner_id_unclear'], required_documents: [{ type: 'owner_id', required_count: 20, requires_upload: true }],
      documents_complete: false, signature: { status: 'initiated', url: null }, documents: [] });
    expect(() => readingOf(null)).toThrow(ProviderRefusal);
  });

  it('turns a refusal into its kind and field names only', () => {
    expect(refusalOf(400, { errors: { file: ['bad'] } }).problem).toBe('file_type');
    const details = refusalOf(400, { errors: { 'info.iban': [`${IBAN} is invalid`] } });
    expect(details.problem).toBe('details');
    expect(details.fields).toEqual(['info.iban']);
    expect(details.message).not.toContain(IBAN);
    expect(refusalOf(401, {}).problem).toBe('key_refused');
    expect(refusalOf(404, {}).problem).toBe('not_found');
    expect(refusalOf(429, {}).problem).toBe('busy');
    expect(refusalOf(503, {}).problem).toBe('unavailable');
  });

  it('a database refusal never passes on the database\'s own message', () => {
    const r = databaseRefusal({ code: '23514', message: 'new row violates check constraint; Failing row contains (' + IBAN + ')' } as never, 'en');
    expect(r).toBeInstanceOf(PaymentDocumentsRefusal);
    expect(r.message).not.toContain(IBAN);
    expect(databaseRefusal({ code: 'WS403' }, 'ar').status).toBe(403);
    expect(databaseRefusal({ code: 'XX000' }, 'ar').retryable).toBe(true);
  });
});

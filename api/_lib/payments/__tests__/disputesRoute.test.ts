// /api/payments/disputes against in-memory stand-ins for the database and storage (docs/payments-disputes.md): the
// pack holds every item and names each missing one, permission refusals stop before anything is read, and a proof file
// is checked from its bytes and stored only at its own path. Made-up payments and people only.
import { describe, expect, it, vi } from 'vitest';
import { runPaymentDisputes, DisputesDatabaseError, type DisputesContext, type DisputesDb } from '../disputesRoute';
import { readStoredZip, zipFiles } from '../zip';
import type { PackData } from '../disputePack';

const PAYMENT_ID = '30000000-0000-4000-8000-000000000001';
const EVIDENCE_ID = '40000000-0000-4000-8000-000000000001';
const PROOF_ID = 'bbbbbbbb-0000-4000-8000-000000000001';
const PNG = new Uint8Array(Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex'));
const PDF = new TextEncoder().encode('%PDF-1.4 sample');
const INVOICE_ID = 'a1b2c3d4-0000-4000-8000-000000000002';
const PROVIDER_PAYMENT = 'a1b2c3d4-0000-4000-8000-000000000001';

const PACK: PackData = {
  kind: 'wallet_topup', payment_id: PAYMENT_ID, provider_payment_id: 'a1b2c3d4-0000-4000-8000-000000000001', provider_invoice_id: null,
  source_type: 'creditcard', card_brand: 'mada', card_masked: '440647******0010', approval_code: '123456', reference_number: '412345678901',
  paid_at: '2026-12-10T08:59:30Z', amount_halalas: 115000, currency: 'SAR', description: 'شحن المحفظة · Wallet top-up',
  cardholder_name: 'Test Cardholder', payer_name: 'شركة المثال العقارية', payer_address: 'شارع التجربة 12، الرياض', payer_email: 'billing@example.com',
  payer_phone: '0500000000', invoice_kind: 'wallet_tax_invoice', invoice_ref: PAYMENT_ID, invoice: { seller: { name: 'Wassel' }, gross_sar: 1150 },
  email: null, delivery_kind: 'wallet_credited', delivered_at: '2026-12-10T09:00:00Z', captured_at: '2026-12-10T09:00:01Z',
  proofs: [
    { id: PROOF_ID, note: null, path: `${EVIDENCE_ID}/${PROOF_ID}.pdf`, file_name: 'تسليم.pdf', file_mime: 'application/pdf', file_size: PDF.length, added_at: '2026-12-11T10:00:00Z', added_by: 'مالكة تجريبية' },
    { id: 'bbbbbbbb-0000-4000-8000-000000000002', note: 'رصيد ظهر في المحفظة', path: null, file_name: null, file_mime: null, file_size: null, added_at: '2026-12-11T10:05:00Z', added_by: null },
  ],
  missing: ['confirmation_email'],
};

function context(over: Partial<DisputesDb> = {}, files: Record<string, Uint8Array> = { [`${EVIDENCE_ID}/${PROOF_ID}.pdf`]: PDF }) {
  const stored = new Map(Object.entries(files));
  const db: DisputesDb = {
    may: vi.fn(async () => undefined),
    pack: vi.fn(async () => structuredClone(PACK)),
    slot: vi.fn(async () => EVIDENCE_ID),
    proofAdd: vi.fn(async (_k, _p, proof) => proof.id ?? 'note-id'),
    reread: vi.fn(async () => ({ invoice_id: INVOICE_ID, payment_id: PROVIDER_PAYMENT })),
    capture: vi.fn(async () => undefined),
    ...over,
  };
  const storage = {
    put: vi.fn(async (path: string, bytes: Uint8Array) => { stored.set(path, bytes); }),
    get: vi.fn(async (path: string) => { const b = stored.get(path); if (!b) throw new Error('missing'); return b; }),
    remove: vi.fn(async (path: string) => { stored.delete(path); }),
  };
  const ctx: DisputesContext = { db, storage, newId: () => PROOF_ID, now: () => new Date('2026-12-16T10:00:00Z') };
  return { ctx, db, storage, stored };
}

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe('the dispute pack', () => {
  it('is one ZIP with the summary, the evidence, the invoice and each proof file', async () => {
    const { ctx } = context();
    const result = await runPaymentDisputes({ action: 'pack', kind: 'wallet_topup', payment_id: PAYMENT_ID }, ctx);
    if (result.kind !== 'file') throw new Error('no file');
    expect(result.fileName).toBe('dispute-pack-20261216-30000000.zip');
    expect(result.missing).toBe(1);
    const entries = readStoredZip(result.bytes);
    expect(entries.map((e) => e.name)).toEqual(['00-summary.txt', '01-payment.json', '02-invoice.json', '04-proof-01-file.pdf']);
    expect(text(entries[3]!.bytes)).toBe(text(PDF));
  });

  it('lists the ten items with their values and names each missing one', async () => {
    const { ctx } = context();
    const result = await runPaymentDisputes({ action: 'pack', kind: 'wallet_topup', payment_id: PAYMENT_ID }, ctx);
    if (result.kind !== 'file') throw new Error('no file');
    const summary = text(readStoredZip(result.bytes)[0]!.bytes);
    for (const expected of ['440647******0010 (mada)', '123456', '2026-12-10 08:59 UTC', 'SAR 1,150.00', 'شركة المثال العقارية', 'Test Cardholder',
      'شارع التجربة 12، الرياض', 'Wallet credited', '2 added by hand', 'رصيد ظهر في المحفظة', '04-proof-01-file.pdf']) {
      expect(summary).toContain(expected);
    }
    expect(summary).toMatch(/9\. Payment confirmation email · إيميل تأكيد الدفع: MISSING · ناقص/);
    expect(summary).toMatch(/Missing items · البنود الناقصة \(1\): Payment confirmation email/);
    // Never the provider's name or a fee; the card never whole.
    expect(summary).not.toMatch(/moyasar|ميسر|\bfee/i);
    const json = JSON.parse(text(readStoredZip(result.bytes)[1]!.bytes)) as Record<string, unknown>;
    expect(JSON.stringify(json)).not.toContain(`${EVIDENCE_ID}/`);
    expect(json.missing).toEqual(['confirmation_email']);
  });

  it('names every item missing for a payment with no evidence, and a proof file it could not read', async () => {
    const bare: PackData = { ...PACK, card_masked: null, approval_code: null, description: null, payer_name: null, cardholder_name: null, payer_address: null,
      invoice_ref: null, invoice: null, delivery_kind: null, delivered_at: null, proofs: [{ ...PACK.proofs[0]! }],
      missing: ['card_number', 'approval_code', 'description', 'payer_name', 'payer_address', 'invoice', 'confirmation_email'] };
    const { ctx } = context({ pack: vi.fn(async () => bare) }, {});
    const result = await runPaymentDisputes({ action: 'pack', kind: 'wallet_topup', payment_id: PAYMENT_ID }, ctx);
    if (result.kind !== 'file') throw new Error('no file');
    const summary = text(readStoredZip(result.bytes)[0]!.bytes);
    expect(summary.match(/MISSING · ناقص/g)).toHaveLength(7);
    expect(summary).toContain('Files that could not be read');
    expect(readStoredZip(result.bytes).map((e) => e.name)).toEqual(['00-summary.txt', '01-payment.json']);
  });
});

describe('permissions', () => {
  it('refuses without the edit key before reading anything', async () => {
    const { ctx, db } = context({ may: vi.fn(async () => { throw new DisputesDatabaseError('WS403'); }) });
    for (const action of ['pack', 'proof']) {
      const result = await runPaymentDisputes({ action, kind: 'wallet_topup', payment_id: PAYMENT_ID, note: 'x', language: 'en' }, ctx);
      expect(result).toMatchObject({ kind: 'json', status: 403 });
      if (result.kind === 'json') expect(String(result.body.error)).toMatch(/permission/);
    }
    expect(db.pack).not.toHaveBeenCalled();
    expect(db.proofAdd).not.toHaveBeenCalled();
  });

  it('passes the database refusal on in plain words, never its own message', async () => {
    const { ctx } = context({ pack: vi.fn(async () => { throw new DisputesDatabaseError('WS404'); }) });
    const result = await runPaymentDisputes({ action: 'pack', kind: 'wallet_topup', payment_id: PAYMENT_ID, language: 'en' }, ctx);
    expect(result).toEqual({ kind: 'json', status: 404, body: { error: 'This payment was not found. Reload the page.' } });
  });

  it('refuses an unknown action, kind or payment id', async () => {
    const { ctx, db } = context();
    for (const body of [{ action: 'send', kind: 'wallet_topup', payment_id: PAYMENT_ID }, { action: 'pack', kind: 'cash', payment_id: PAYMENT_ID },
      { action: 'pack', kind: 'wallet_topup', payment_id: '../x' }]) {
      expect(await runPaymentDisputes(body, ctx)).toMatchObject({ kind: 'json', status: 400 });
    }
    expect(db.may).not.toHaveBeenCalled();
  });
});

describe('adding proof', () => {
  const dataUrl = (bytes: Uint8Array, type = 'image/png') => `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;

  it('saves a note alone', async () => {
    const { ctx, db, storage } = context();
    expect(await runPaymentDisputes({ action: 'proof', kind: 'ai_payment', payment_id: PAYMENT_ID, note: '  سُلّمت الخدمة  ' }, ctx))
      .toEqual({ kind: 'json', status: 200, body: { ok: true, id: 'note-id' } });
    expect(db.proofAdd).toHaveBeenCalledWith('ai_payment', PAYMENT_ID, { note: 'سُلّمت الخدمة' });
    expect(storage.put).not.toHaveBeenCalled();
  });

  it('stores a file at the proof own path, its type read from its bytes', async () => {
    const { ctx, db, stored } = context({}, {});
    const result = await runPaymentDisputes({ action: 'proof', kind: 'wallet_topup', payment_id: PAYMENT_ID, file: { name: 'proof.pdf', data: dataUrl(PNG, 'application/pdf') } }, ctx);
    expect(result).toMatchObject({ status: 200 });
    expect([...stored.keys()]).toEqual([`${EVIDENCE_ID}/${PROOF_ID}.png`]);
    expect(db.proofAdd).toHaveBeenCalledWith('wallet_topup', PAYMENT_ID,
      { note: null, id: PROOF_ID, path: `${EVIDENCE_ID}/${PROOF_ID}.png`, name: 'proof.pdf', mime: 'image/png', size: PNG.length });
  });

  it('refuses an empty proof, a file that is not a PDF or picture, and one over 3 MB', async () => {
    const { ctx, storage } = context();
    expect(await runPaymentDisputes({ action: 'proof', kind: 'wallet_topup', payment_id: PAYMENT_ID, note: '  ' }, ctx)).toMatchObject({ status: 422 });
    expect(await runPaymentDisputes({ action: 'proof', kind: 'wallet_topup', payment_id: PAYMENT_ID,
      file: { name: 'a.pdf', data: dataUrl(new TextEncoder().encode('just text')) } }, ctx)).toMatchObject({ status: 422 });
    const big = new Uint8Array(3 * 1024 * 1024 + 1); big.set(PNG);
    expect(await runPaymentDisputes({ action: 'proof', kind: 'wallet_topup', payment_id: PAYMENT_ID, file: { name: 'b.png', data: dataUrl(big) } }, ctx))
      .toMatchObject({ status: 413 });
    expect(storage.put).not.toHaveBeenCalled();
  });

  it('takes the stored file back when the database refuses it', async () => {
    const { ctx, stored } = context({ proofAdd: vi.fn(async () => { throw new DisputesDatabaseError('WS422'); }) }, {});
    const result = await runPaymentDisputes({ action: 'proof', kind: 'wallet_topup', payment_id: PAYMENT_ID, file: { name: 'p.png', data: dataUrl(PNG) } }, ctx);
    expect(result).toMatchObject({ status: 422 });
    expect(stored.size).toBe(0);
  });
});

describe('the ZIP writer', () => {
  it('reads back what it wrote, UTF-8 names included', () => {
    const zip = zipFiles([{ name: 'a.txt', bytes: new TextEncoder().encode('مرحبا') }, { name: 'b.bin', bytes: PNG }], new Date('2026-12-16T10:00:00Z'));
    const back = readStoredZip(zip);
    expect(back.map((e) => e.name)).toEqual(['a.txt', 'b.bin']);
    expect(text(back[0]!.bytes)).toBe('مرحبا');
    expect(() => zipFiles([{ name: 'a', bytes: PNG }, { name: 'a', bytes: PNG }])).toThrow();
  });
});

describe('capture again', () => {
  const invoice = { id: INVOICE_ID, status: 'paid', payments: [
    { id: 'a1b2c3d4-0000-4000-8000-0000000000ff', status: 'failed' },
    { id: PROVIDER_PAYMENT, status: 'paid', source: { company: 'visa', number: '4111111111111111', authorization_code: '654321' } },
  ] };

  it('reads the invoice this database keeps and fills only what is empty, with the payment it recorded', async () => {
    const { ctx, db } = context();
    const readInvoice = vi.fn(async () => invoice);
    const result = await runPaymentDisputes({ action: 'recapture', kind: 'wallet_topup', payment_id: PAYMENT_ID, language: 'en' }, { ...ctx, readInvoice });
    expect(result).toMatchObject({ kind: 'json', status: 200, body: { ok: true } });
    expect(readInvoice).toHaveBeenCalledWith('wallet_topup', INVOICE_ID);
    expect(db.capture).toHaveBeenCalledWith('wallet_topup', PAYMENT_ID, invoice.payments[1], INVOICE_ID);
  });

  it('says plainly when card payments are off, the invoice is unknown or the provider cannot be reached', async () => {
    const off = context();
    expect(await runPaymentDisputes({ action: 'recapture', kind: 'wallet_topup', payment_id: PAYMENT_ID }, { ...off.ctx, readInvoice: null }))
      .toMatchObject({ status: 503 });
    expect(off.db.capture).not.toHaveBeenCalled();
    const unknown = context({ reread: vi.fn(async () => ({ invoice_id: null, payment_id: null })) });
    expect(await runPaymentDisputes({ action: 'recapture', kind: 'wallet_topup', payment_id: PAYMENT_ID }, { ...unknown.ctx, readInvoice: vi.fn() }))
      .toMatchObject({ status: 409 });
    const down = context();
    expect(await runPaymentDisputes({ action: 'recapture', kind: 'ai_payment', payment_id: PAYMENT_ID },
      { ...down.ctx, readInvoice: vi.fn(async () => { throw new Error('HTTP 500 provider words'); }) })).toMatchObject({ status: 502, body: { retryable: true } });
  });

  it('needs the edit key', async () => {
    const { ctx, db } = context({ may: vi.fn(async () => { throw new DisputesDatabaseError('WS403'); }) });
    expect(await runPaymentDisputes({ action: 'recapture', kind: 'wallet_topup', payment_id: PAYMENT_ID }, { ...ctx, readInvoice: vi.fn() }))
      .toMatchObject({ status: 403 });
    expect(db.reread).not.toHaveBeenCalled();
  });
});

describe('limits', () => {
  it('says the proof limit in plain words', async () => {
    const { ctx } = context({ proofAdd: vi.fn(async () => { throw new DisputesDatabaseError('WS409'); }) });
    const result = await runPaymentDisputes({ action: 'proof', kind: 'wallet_topup', payment_id: PAYMENT_ID, note: 'x', language: 'en' }, ctx);
    expect(result).toMatchObject({ status: 409, body: { error: expect.stringMatching(/10 proofs/) } });
  });

  it('leaves out and names proof files past the pack limit, never cutting one', async () => {
    const big = new Uint8Array(20 * 1024 * 1024); big.set(PDF);
    const proofs = [1, 2].map((n) => ({ ...PACK.proofs[0]!, id: `p${n}`, path: `${EVIDENCE_ID}/p${n}.pdf`, file_name: `big-${n}.pdf`, file_size: big.length }));
    const { ctx } = context({ pack: vi.fn(async () => ({ ...PACK, proofs })) }, { [`${EVIDENCE_ID}/p1.pdf`]: big, [`${EVIDENCE_ID}/p2.pdf`]: big });
    const result = await runPaymentDisputes({ action: 'pack', kind: 'wallet_topup', payment_id: PAYMENT_ID }, ctx);
    if (result.kind !== 'file') throw new Error('no file');
    expect(result.leftOut).toBe(1);
    const summary = text(readStoredZip(result.bytes)[0]!.bytes);
    expect(summary).toMatch(/Left out to keep the pack under 30 MB.*big-2\.pdf/);
  });
});

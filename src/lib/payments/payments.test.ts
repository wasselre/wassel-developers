import { describe, expect, it } from 'vitest';
import { REASONS, reasonWords, UNKNOWN_REASON } from './reasons';
import { maskDetails } from './mask';
import { checkPaperFile, sniffPaperMime, PAPER_MAX_BYTES } from './fileRules';
import { cleanDetails, detailsProblems, DOC_SPECS, DOC_TYPES, docTitle } from './documentTypes';
import { actionFirst, pageModel, type PaymentAccountRead, type SavedPaper } from './status';

// Made up, in two parts so it never reads as a company's fact.
const FAKE_IBAN = 'SA11' + '00000000000000012345';

// The provider's list as published (guides/rejection-reasons, read 16 Dec 2026): all 48 must be worded.
const PUBLISHED = [
  'commercial_registration_missing', 'commercial_registration_unclear', 'commercial_registration_expired',
  'commercial_contract_missing', 'commercial_contract_unclear', 'commercial_contract_expired',
  'freelance_certificate_missing', 'freelance_certificate_unclear', 'freelance_certificate_expired',
  'bank_account_not_matching', 'bank_account_invalid', 'bank_account_missing',
  'power_of_attorney_doc_missing', 'power_of_attorney_doc_unclear', 'power_of_attorney_doc_invalid',
  'power_of_attorney_id_missing', 'power_of_attorney_id_unclear', 'power_of_attorney_id_invalid',
  'vat_certificate_missing', 'vat_certificate_unclear', 'vat_certificate_invalid', 'vat_certificate_not_matching',
  'authorized_signatory_id_missing', 'authorized_signatory_id_unclear', 'authorized_signatory_id_invalid', 'authorized_signatory_id_not_matching',
  'owner_id_missing', 'owner_id_unclear', 'owner_id_invalid', 'owner_id_not_matching',
  'memorandum_of_association_missing', 'memorandum_of_association_unclear', 'memorandum_of_association_invalid', 'memorandum_of_association_not_matching',
  'activity_license_missing', 'activity_license_unclear', 'activity_license_invalid', 'activity_license_not_matching',
  'app_activity_not_matching_cr', 'app_missing_product_prices', 'app_missing_product_description', 'app_missing_contact_section',
  'app_missing_arabic_version', 'app_missing_refund_policy', 'app_missing_return_policy', 'app_missing_terms_of_use', 'app_not_working', 'app_under_development',
];
// Words the screen must never show: the provider's name, fees, prices.
const FORBIDDEN = /moyasar|ميسر|fee|رسوم|عمولة|commission|price of the service|%|SAR|ر\.س/i;

describe('the 48 reason codes', () => {
  it('every published code has Arabic and English words and nothing more', () => {
    expect(PUBLISHED).toHaveLength(48);
    expect(Object.keys(REASONS).sort()).toEqual([...PUBLISHED].sort());
  });

  it('words are plain: no code, no provider name, no fee; Arabic in Arabic', () => {
    for (const code of PUBLISHED) {
      for (const language of ['ar', 'en'] as const) {
        const words = reasonWords(code, language);
        expect(words.length, code).toBeGreaterThan(10);
        expect(words, code).not.toMatch(/[a-z]+_[a-z_]+/);
        expect(words, code).not.toMatch(FORBIDDEN);
      }
      expect(reasonWords(code, 'ar'), code).toMatch(/[؀-ۿ]/);
    }
  });

  it('each names its paper, or the public page for website reasons', () => {
    for (const code of PUBLISHED) {
      const target = REASONS[code].target;
      if (code.startsWith('app_')) expect(target, code).toBe('public_page');
      else expect(DOC_TYPES as readonly string[], code).toContain(target);
    }
    expect(REASONS.bank_account_not_matching.target).toBe('bank_iban_certificate');
    expect(REASONS.commercial_contract_missing.target).toBe('memorandum_of_association');
    expect(REASONS.power_of_attorney_id_unclear.target).toBe('signatory_id');
  });

  it('an unknown code gets general words, never itself', () => {
    expect(reasonWords('something_new', 'ar')).toBe(UNKNOWN_REASON.ar);
    expect(reasonWords('something_new', 'en')).not.toContain('something_new');
  });
});

describe('masking', () => {
  it('matches the database: ID, IBAN, mobile, birth date, a person\'s address', () => {
    expect(maskDetails('owner_id', { id: '1000000017', date_of_birth: '1990-01-01', mobile: '0500000071' }))
      .toEqual({ id: '1•••••••17', date_of_birth: '••••-••-••', mobile: '05••••••71' });
    expect(maskDetails('bank_iban_certificate', { holder: 'شركة تجريبية', iban: FAKE_IBAN }))
      .toEqual({ holder: 'شركة •••', iban: 'SA•• •••• 2345' });
    // A one-word holder (a freelancer's own name) keeps its first letter only.
    expect(maskDetails('bank_iban_certificate', { holder: 'Ahmad' })).toEqual({ holder: 'A•••' });
    expect(maskDetails('owner_address', { street: 'شارع', city: 'الرياض', country: 'SA' })).toEqual({ street: '•••', city: 'الرياض', country: 'SA' });
    expect(maskDetails('company_address', { street: 'شارع', city: 'الرياض' })).toEqual({ street: 'شارع', city: 'الرياض' });
    expect(maskDetails('commercial_registration', { number: '7000000001' })).toEqual({ number: '7000000001' });
  });
});

describe('file checks', () => {
  it('accepts PDF, PNG, JPEG and WEBP up to 3 MB only', () => {
    expect(checkPaperFile({ name: 'a.pdf', type: 'application/pdf', size: 10 })).toEqual({ ok: true, mime: 'application/pdf' });
    expect(checkPaperFile({ name: 'a.JPEG', type: 'image/jpeg', size: 10 })).toEqual({ ok: true, mime: 'image/jpeg' });
    expect(checkPaperFile({ name: 'a.webp', type: '', size: 10 })).toEqual({ ok: true, mime: 'image/webp' });
    expect(checkPaperFile({ name: 'a.txt', type: 'text/plain', size: 10 })).toEqual({ ok: false, problem: 'type' });
    expect(checkPaperFile({ name: 'a.pdf', type: 'text/plain', size: 10 })).toEqual({ ok: false, problem: 'type' });
    expect(checkPaperFile({ name: 'a.png', type: 'image/jpeg', size: 10 })).toEqual({ ok: false, problem: 'type' });
    expect(checkPaperFile({ name: 'a.heic', type: 'image/heic', size: 10 })).toEqual({ ok: false, problem: 'type' });
    expect(checkPaperFile({ name: 'a.pdf', type: 'application/pdf', size: PAPER_MAX_BYTES + 1 })).toEqual({ ok: false, problem: 'size' });
    expect(checkPaperFile({ name: 'a.pdf', type: 'application/pdf', size: 0 })).toEqual({ ok: false, problem: 'empty' });
  });

  it('the server reads the type from the bytes', () => {
    expect(sniffPaperMime(new TextEncoder().encode('%PDF-1.4'))).toBe('application/pdf');
    expect(sniffPaperMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(sniffPaperMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffPaperMime(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffPaperMime(new TextEncoder().encode('GIF89a'))).toBeNull();
    expect(sniffPaperMime(new TextEncoder().encode('<svg'))).toBeNull();
  });
});

describe('details', () => {
  it('checks each field as the provider does, Arabic digits included', () => {
    expect(detailsProblems('commercial_registration', { number: '٧٠٠٠٠٠٠٠٠١' })).toEqual({});
    expect(detailsProblems('commercial_registration', { number: '5000000001' })).toEqual({ number: 'format' });
    expect(detailsProblems('bank_iban_certificate', { holder: 'x', iban: 'sa11 0000 0000 0000 0001 2345' })).toEqual({});
    expect(detailsProblems('owner_id', { id: '3000000000', date_of_birth: '', mobile: '0612345678' }))
      .toEqual({ id: 'format', date_of_birth: 'required', mobile: 'format' });
    // A saved (masked) field may be left empty to keep it.
    expect(detailsProblems('owner_id', { mobile: '0500000017' }, new Set(['id', 'date_of_birth']))).toEqual({});
    expect(detailsProblems('owner_id', { note: 'x' }, new Set(['id', 'date_of_birth', 'mobile']))).toEqual({ note: 'format' });
    expect(cleanDetails('bank_iban_certificate', { holder: '  شركة   تجريبية ', iban: ` ${FAKE_IBAN.replace(/(.{4})/g, '$1 ')}`, extra: 'x' }))
      .toEqual({ holder: 'شركة تجريبية', iban: FAKE_IBAN });
  });

  it('names repeated papers by number', () => {
    expect(docTitle('owner_id', 2, 2, 'ar')).toBe('هوية المالك 2');
    expect(docTitle('owner_id', 1, 1, 'en')).toBe('Owner ID');
    for (const type of DOC_TYPES) expect(`${DOC_SPECS[type].ar} ${DOC_SPECS[type].en}`).not.toMatch(FORBIDDEN);
  });
});

const paper = (type: SavedPaper['type'], index: number, over: Partial<SavedPaper> = {}): SavedPaper => ({
  id: `${type}-${index}`, type, index, details: {}, file: { name: 'x.pdf', mime: 'application/pdf', size: 100 }, state: 'sent',
  sent_at: '2026-12-10T10:00:00Z', updated_at: '2026-12-10T10:00:00Z', updated_by: null, ...over,
});
const read = (over: Partial<PaymentAccountRead['account']> = {}, documents: SavedPaper[] = []): PaymentAccountRead => ({
  can_edit: true,
  account: { opened: true, status: 'missing_docs', reasons: [], documents_complete: false, signature_status: 'unsigned', signature_url: null,
    sent_for_review_at: '2026-12-10T11:00:00Z', reasons_read_at: '2026-12-15T09:00:00Z', last_read_at: '2026-12-15T09:00:00Z',
    required_documents: [{ type: 'commercial_registration', required_count: 1, requires_upload: true }, { type: 'bank_iban_certificate', required_count: 1, requires_upload: true },
      { type: 'owner_id', required_count: 2, requires_upload: true }],
    ...over },
  documents,
  company: { commercial_registration: '7000000001', vat_number: '300000000000003' },
});

describe('the page model', () => {
  it('four states per paper from the account\'s reasons, and the counts', () => {
    const m = pageModel(read({ reasons: ['bank_account_not_matching', 'app_missing_refund_policy', 'brand_new_code'] },
      [paper('commercial_registration', 1), paper('bank_iban_certificate', 1), paper('owner_id', 1)]));
    expect(m.rows.map((r) => [r.key, r.status])).toEqual([
      ['commercial_registration:1', 'uploaded'], ['bank_iban_certificate:1', 'needs_new'], ['owner_id:1', 'uploaded'], ['owner_id:2', 'missing']]);
    expect(m.counts).toEqual({ uploaded: 2, needsNew: 1, missing: 1, accepted: null, total: 4 });
    expect(m.publicPageReasons).toEqual(['app_missing_refund_policy']);
    expect(m.unknownReasons).toEqual(['brand_new_code']);
    expect(m.current).toBe(0);
    expect(m.send).toEqual({ can: false, block: 'missing' });
    expect(actionFirst(m.rows).map((r) => r.key)).toEqual(['bank_iban_certificate:1', 'owner_id:2', 'commercial_registration:1', 'owner_id:1']);
  });

  it('a paper replaced after the reason came is uploaded again, and sending opens', () => {
    const m = pageModel(read({ reasons: ['bank_account_not_matching'] }, [paper('commercial_registration', 1),
      paper('bank_iban_certificate', 1, { state: 'ready', updated_at: '2026-12-16T08:00:00Z' }), paper('owner_id', 1), paper('owner_id', 2)]));
    expect(m.rows.find((r) => r.type === 'bank_iban_certificate')!.status).toBe('uploaded');
    expect(m.send).toEqual({ can: true });
    expect(m.current).toBe(1);
  });

  it('a reason naming a paper the provider did not list makes a row the owner can upload into', () => {
    const m = pageModel(read({ reasons: ['commercial_contract_missing', 'vat_certificate_missing'] },
      [paper('commercial_registration', 1), paper('bank_iban_certificate', 1), paper('owner_id', 1), paper('owner_id', 2)]));
    const extra = m.rows.filter((r) => r.type === 'memorandum_of_association' || r.type === 'vat_certificate');
    expect(extra.map((r) => [r.key, r.status, r.required, r.reasons])).toEqual([
      ['vat_certificate:1', 'missing', true, ['vat_certificate_missing']], ['memorandum_of_association:1', 'missing', true, ['commercial_contract_missing']]]);
    expect(m.counts.missing).toBe(2);
    expect(m.send).toEqual({ can: false, block: 'missing' });
  });

  it('the same reason coming back after a replacement was sent shows "needs a new file" again', () => {
    const others = [paper('commercial_registration', 1), paper('owner_id', 1), paper('owner_id', 2)];
    const reasons = ['bank_account_not_matching'];
    // Replaced and sent on the 16th; no refresh since: uploaded.
    const sent = paper('bank_iban_certificate', 1, { sent_at: '2026-12-16T08:00:00Z', updated_at: '2026-12-16T07:00:00Z' });
    expect(pageModel(read({ reasons }, [...others, sent])).rows.find((r) => r.type === 'bank_iban_certificate')!.status).toBe('uploaded');
    // A refresh after it was sent still carries the same reason: needs a new file again.
    expect(pageModel(read({ reasons, reasons_read_at: '2026-12-16T09:00:00Z' }, [...others, sent])).rows.find((r) => r.type === 'bank_iban_certificate')!.status).toBe('needs_new');
  });

  it('after opening, the rows follow the provider; who signs adds nothing; a paper no longer asked for is kept', () => {
    const base = [paper('commercial_registration', 1), paper('bank_iban_certificate', 1), paper('owner_id', 1), paper('owner_id', 2)];
    const poa = pageModel(read({ signatory_type: 'power_of_attorney', signatory_count: 2 }, base));
    expect(poa.rows.map((r) => r.type)).not.toContain('power_of_attorney');
    expect(poa.counts.missing).toBe(0);
    const listed = pageModel(read({ required_documents: [...read().account.required_documents, { type: 'signatory_id', required_count: 1, requires_upload: true }] }, base));
    expect(listed.rows.filter((r) => r.type === 'signatory_id').map((r) => [r.key, r.status])).toEqual([['signatory_id:1', 'missing']]);
    const back = pageModel(read({}, [...base, paper('signatory_id', 1), paper('power_of_attorney', 1, { file: null, state: 'draft', details: { number: '1' } })]));
    expect(back.rows.filter((r) => r.status === 'not_needed').map((r) => r.key)).toEqual(['signatory_id:1', 'power_of_attorney:1']);
    expect(back.counts.missing).toBe(0);
  });

  it('while the provider reviews, a refresh with the old reasons raises no "needs a new file"', () => {
    const all = [paper('commercial_registration', 1), paper('bank_iban_certificate', 1), paper('owner_id', 1), paper('owner_id', 2)];
    const m = pageModel(read({ status: 'under_review', reasons: ['bank_account_not_matching'], reasons_read_at: '2026-12-16T09:00:00Z' }, all));
    expect(m.counts.needsNew).toBe(0);
  });

  it('a sent CR whose Company profile number changed asks to be sent again', () => {
    const all = [paper('commercial_registration', 1, { details: { number: '1000000009' } }), paper('bank_iban_certificate', 1), paper('owner_id', 1), paper('owner_id', 2)];
    expect(pageModel(read({}, all)).rows.find((r) => r.type === 'commercial_registration')!.profileChanged).toBe(true);
    const same = [paper('commercial_registration', 1, { details: { number: '7000000001' } }), ...all.slice(1)];
    expect(pageModel(read({}, same)).rows.find((r) => r.type === 'commercial_registration')!.profileChanged).toBeUndefined();
  });

  it('the CR and VAT numbers come from the Company profile; a missing one blocks sending', () => {
    const all = [paper('commercial_registration', 1, { state: 'ready' }), paper('bank_iban_certificate', 1), paper('owner_id', 1), paper('owner_id', 2)];
    const ok = pageModel(read({}, all));
    expect(ok.rows.find((r) => r.type === 'commercial_registration')!.profile).toEqual({ value: '7000000001', valid: true });
    const none = pageModel({ ...read({}, all), company: { commercial_registration: '', vat_number: '' } });
    expect(none.rows.find((r) => r.type === 'commercial_registration')!.profile).toEqual({ value: '', valid: false });
    expect(none.send).toEqual({ can: false, block: 'profile' });
  });

  it('the send reason names every blocker', () => {
    const m = pageModel(read({ reasons: ['bank_account_not_matching'] }, [paper('commercial_registration', 1), paper('bank_iban_certificate', 1), paper('owner_id', 1)]));
    expect(m.counts).toMatchObject({ missing: 1, needsNew: 1 });
    expect(m.send).toEqual({ can: false, block: 'missing' });
  });

  it('the send button is greyed without the edit key, while waiting for review, and when the account is closed', () => {
    const all = [paper('commercial_registration', 1), paper('bank_iban_certificate', 1), paper('owner_id', 1), paper('owner_id', 2, { state: 'ready' })];
    expect(pageModel({ ...read({}, all), can_edit: false }).send).toEqual({ can: false, block: 'no_edit' });
    expect(pageModel(read({ status: 'under_review' }, all.map((p) => ({ ...p, state: 'sent' as const })))).send).toEqual({ can: false, block: 'waiting_review' });
    expect(pageModel(read({ status: 'hold' }, all)).send).toEqual({ can: false, block: 'closed' });
    expect(pageModel(read({ opened: false, status: 'not_opened', required_documents: [] })).send).toEqual({ can: false, block: 'not_opened' });
  });

  it('signing opens with the Nafath link; accepted only once the account is active', () => {
    const all = [paper('commercial_registration', 1), paper('bank_iban_certificate', 1), paper('owner_id', 1), paper('owner_id', 2)];
    const signing = pageModel(read({ status: 'under_review', signature_status: 'initiated', signature_url: 'https://sign.nafath.sa/contract/x' }, all));
    expect(signing.sign).toEqual({ can: true, url: 'https://sign.nafath.sa/contract/x' });
    expect(signing.current).toBe(2);
    // Only the provider's or Nafath's own hosts open.
    for (const url of ['https://example.invalid/nafath', 'https://nafath.sa.evil.example/x', 'http://nafath.sa/x', 'javascript:alert(1)']) {
      expect(pageModel(read({ signature_status: 'initiated', signature_url: url }, all)).sign, url).toEqual({ can: false, block: 'after_review' });
    }
    // The link may come before the review ends; after signing the step stays at signing until the account is active.
    expect(pageModel(read({ status: 'pending', signature_status: 'initiated', signature_url: 'https://checkout.moyasar.com/s/1' }, all)).current).toBe(2);
    expect(pageModel(read({ status: 'under_review', signature_status: 'signed' }, all)).current).toBe(2);
    expect(signing.rows.every((r) => r.status === 'uploaded')).toBe(true);
    const active = pageModel(read({ status: 'active', signature_status: 'signed' }, all));
    expect(active.rows.every((r) => r.status === 'accepted')).toBe(true);
    expect(active.counts.accepted).toBe(4);
    expect(active.current).toBe(3);
    expect(active.sign).toEqual({ can: false, block: 'signed' });
  });
});

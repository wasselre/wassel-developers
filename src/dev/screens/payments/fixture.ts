/**
 * Sample payment account documents for the preview (made-up company, made-up people, the provider's public example
 * IBAN; details already masked as the database returns them). Each state is one read; the stand-in API answers in
 * memory and reaches no network.
 */
import { maskDetails } from '@/lib/payments/mask';
import type { PaymentAccountRead, SavedPaper } from '@/lib/payments/status';

export const STATES = ['empty', 'mixed', 'needs-new', 'uploading', 'sent', 'sign', 'active', 'failed', 'no-access', 'loading'] as const;
export type PreviewState = (typeof STATES)[number];

const at = (day: number, hour = 9) => `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00Z`;

// A made-up IBAN (not a real account): written in two parts so it never reads as a company's fact.
const FAKE_IBAN = 'SA11' + '00000000000000012345';
let next = 0;
const paper = (type: SavedPaper['type'], index: number, details: Record<string, string>, file: string | null, over: Partial<SavedPaper> = {}): SavedPaper => ({
  id: `00000000-0000-4000-8000-${String((next += 1)).padStart(12, '0')}`,
  type, index, details: maskDetails(type, details),
  file: file ? { name: file, mime: file.endsWith('.pdf') ? 'application/pdf' : file.endsWith('.png') ? 'image/png' : 'image/jpeg', size: 182_000 } : null,
  state: 'sent', sent_at: at(12), updated_at: at(12), updated_by: 'مالكة تجريبية', ...over,
});

const REQUIRED = [
  { type: 'commercial_registration', required_count: 1, requires_upload: true },
  { type: 'bank_iban_certificate', required_count: 1, requires_upload: true },
  { type: 'owner_id', required_count: 2, requires_upload: true },
  { type: 'owner_address', required_count: 1, requires_upload: true },
  { type: 'company_address', required_count: 1, requires_upload: true },
  { type: 'vat_certificate', required_count: 1, requires_upload: true },
  { type: 'activity_license', required_count: 1, requires_upload: true },
];

const ALL: SavedPaper[] = [
  paper('commercial_registration', 1, { number: '7000000001' }, 'cr-copy.pdf'),
  paper('bank_iban_certificate', 1, { holder: 'شركة الأفق التجريبية', iban: FAKE_IBAN }, 'bank-certificate.pdf'),
  paper('owner_id', 1, { id: '1000000017', date_of_birth: '1980-02-02', mobile: '0500000017' }, 'owner-1-id.jpg'),
  paper('owner_id', 2, { id: '1000000025', date_of_birth: '1984-04-04', mobile: '0500000025' }, 'owner-2-id.jpg'),
  paper('owner_address', 1, { name: 'مالك تجريبي', street: 'شارع تجريبي', district: 'حي تجريبي', building_number: '1234', secondary_number: '5678', postal_code: '12345', city: 'الرياض', country: 'SA' }, 'owner-address.pdf'),
  paper('company_address', 1, { name: 'شركة الأفق التجريبية', street: 'طريق تجريبي', district: 'حي الأعمال', building_number: '4321', secondary_number: '8765', postal_code: '12345', city: 'الرياض', country: 'SA' }, 'company-address.pdf'),
  paper('vat_certificate', 1, { number: '300000000000003' }, 'vat.pdf'),
  paper('activity_license', 1, { number: '1200000008' }, 'fal-licence.pdf'),
];

const account = (over: Partial<PaymentAccountRead['account']>): PaymentAccountRead['account'] => ({
  opened: true, status: 'missing_docs', reasons: [], required_documents: REQUIRED, documents_complete: false,
  signature_status: 'unsigned', signature_url: null, sent_for_review_at: at(12, 10), reasons_read_at: at(15), last_read_at: at(15), ...over,
});

/** Made-up numbers in the Company profile (app_company_profile.commercial_registration and .vat_number). */
const COMPANY = { commercial_registration: '7000000001', vat_number: '300000000000003' };

export function readFor(state: PreviewState, canEdit = true, options: { signatory?: 'owner' | 'commercial_contract' | 'power_of_attorney'; noVat?: boolean } = {}): PaymentAccountRead {
  const read = readOf(state, canEdit);
  return { ...read, company: { ...COMPANY, ...(options.noVat ? { vat_number: '' } : {}) },
    account: { ...read.account, signatory_type: options.signatory ?? 'owner', signatory_count: options.signatory && options.signatory !== 'owner' ? 1 : 1 } };
}

function readOf(state: PreviewState, canEdit: boolean): PaymentAccountRead {
  if (state === 'empty') {
    return { can_edit: canEdit, account: account({ opened: false, status: 'not_opened', required_documents: [], sent_for_review_at: null, reasons_read_at: null, last_read_at: null }), documents: [] };
  }
  if (state === 'mixed' || state === 'uploading') {
    // The prototype: five uploaded, the IBAN certificate needs a new file, the second owner's ID is missing.
    return { can_edit: canEdit, account: account({ reasons: ['bank_account_not_matching'] }), documents: ALL.filter((d) => !(d.type === 'owner_id' && d.index === 2)) };
  }
  if (state === 'needs-new') {
    return { can_edit: canEdit, account: account({ reasons: ['owner_id_unclear', 'commercial_registration_expired', 'app_missing_refund_policy', 'app_missing_arabic_version'] }), documents: ALL };
  }
  if (state === 'sent') {
    return { can_edit: canEdit, account: account({ status: 'under_review', sent_for_review_at: at(16, 7), last_read_at: at(16, 7) }), documents: ALL };
  }
  if (state === 'sign') {
    return { can_edit: canEdit, account: account({ status: 'under_review', signature_status: 'initiated', signature_url: 'https://sign.nafath.sa/contract/sample', last_read_at: at(16, 8) }), documents: ALL };
  }
  return { can_edit: canEdit, account: account({ status: 'active', signature_status: 'signed', documents_complete: true, last_read_at: at(16, 9) }), documents: ALL };
}

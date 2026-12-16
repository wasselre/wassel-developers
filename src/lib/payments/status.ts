/**
 * What the payment account documents page shows, worked out from the database's read (app_payment_documents_read):
 * one row per paper the provider asks for (owner 1, owner 2…), each in one of four states, the counts, the public
 * page's reasons and the four steps (documents › send for review › sign with Nafath › account active).
 *
 * The provider gives no accepted or refused flag per paper, only the account's status and reason codes, so a paper is:
 *   missing     the provider asks for it and it has no file yet
 *   needs_new   it was sent, and the latest review read back after it was sent (a refresh, never the send's own
 *               answer) still carries a reason that names it: the same reason coming back again counts again
 *   uploaded    it has its file (sent or waiting to be sent)
 *   accepted    only once the whole account is active
 */
import { DOC_TYPES, isDocType, type DocType } from './documentTypes';
import { REASONS } from './reasons';
import { isSigningLink } from '../isolation/paymentDocuments';

export type ProviderStatus = 'not_opened' | 'pending' | 'missing_docs' | 'under_review' | 'semi_active' | 'active' | 'hold' | 'rejected' | 'disabled';
/** not_needed: a saved paper no longer asked for (the signatory answer changed): kept, never deleted, not counted. */
export type PaperStatus = 'missing' | 'needs_new' | 'uploaded' | 'accepted' | 'not_needed';
export type SignatoryType = 'owner' | 'commercial_contract' | 'power_of_attorney';
export const SIGNATORY_TYPES: readonly SignatoryType[] = ['owner', 'commercial_contract', 'power_of_attorney'];
/** The papers the provider's document list names for each way of signing (guides/docs, read 16 Dec 2026). */
const SIGNATORY_PAPERS: Record<SignatoryType, DocType[]> = {
  owner: [],
  commercial_contract: ['signatory_id', 'signatory_address'],
  power_of_attorney: ['power_of_attorney', 'signatory_id', 'signatory_address'],
};
/** The papers whose number comes from the Company profile, never typed here. */
export const PROFILE_NUMBER_TYPES: readonly DocType[] = ['commercial_registration', 'vat_certificate'];
const PROFILE_PATTERN: Partial<Record<DocType, RegExp>> = { commercial_registration: /^[17]\d{9}$/, vat_certificate: /^3\d{13}3$/ };

export interface PaperFile { name: string; mime: string; size: number }
export interface SavedPaper {
  id: string;
  type: DocType;
  index: number;
  /** Masked by the database: personal data never arrives whole. */
  details: Record<string, string>;
  file: PaperFile | null;
  state: 'draft' | 'ready' | 'sent';
  sent_at: string | null;
  updated_at: string;
  updated_by: string | null;
}
export interface RequiredPaper { type: string; required_count: number; requires_upload: boolean }
export interface PaymentAccountRead {
  can_edit: boolean;
  account: {
    opened: boolean;
    status: ProviderStatus;
    reasons: string[];
    required_documents: RequiredPaper[];
    documents_complete: boolean;
    signature_status: 'unsigned' | 'initiated' | 'signed';
    signature_url: string | null;
    sent_for_review_at: string | null;
    reasons_read_at: string | null;
    last_read_at: string | null;
    signatory_type?: SignatoryType;
    signatory_count?: number;
  };
  documents: SavedPaper[];
  /** The company's CR and VAT numbers as its Company profile holds them (empty when not set). */
  company?: { commercial_registration: string; vat_number: string } | null;
}

export interface PaperRow {
  key: string;
  type: DocType;
  index: number;
  /** How many of this type the provider asks for (owner 1 of 2). */
  count: number;
  required: boolean;
  requiresUpload: boolean;
  paper: SavedPaper | null;
  status: PaperStatus;
  /** The reason codes that name this paper (worded by the screen, never shown as codes). */
  reasons: string[];
  /** CR and VAT rows: the number from the Company profile, and whether the provider would accept it. */
  profile?: { value: string; valid: boolean };
}

export type StepKey = 'documents' | 'review' | 'sign' | 'active';
export type StepBlock =
  | 'not_opened' | 'no_edit' | 'missing' | 'needs_new' | 'waiting_review' | 'nothing_new' | 'closed'
  | 'after_review' | 'signed' | 'after_signing' | 'profile';

export interface PageModel {
  rows: PaperRow[];
  counts: { uploaded: number; needsNew: number; missing: number; accepted: number | null; total: number };
  publicPageReasons: string[];
  unknownReasons: string[];
  /** 0 documents, 1 send for review, 2 sign with Nafath, 3 account active. */
  current: number;
  send: { can: true } | { can: false; block: StepBlock };
  sign: { can: true; url: string } | { can: false; block: StepBlock };
  readyToSend: number;
}

const BLOCKED_STATUSES: ProviderStatus[] = ['hold', 'rejected', 'disabled'];

function targetOf(code: string): DocType | 'public_page' | null {
  return REASONS[code]?.target ?? null;
}

export function pageModel(read: PaymentAccountRead): PageModel {
  const { account } = read;
  const docs = read.documents.filter((d) => isDocType(d.type));
  const reasonsAt = account.reasons_read_at ? Date.parse(account.reasons_read_at) : null;
  const required = new Map<DocType, RequiredPaper>();
  for (const r of account.required_documents) if (isDocType(r.type)) required.set(r.type, r);
  // Who signs adds the papers its case needs; a type the provider's own list names keeps the provider's count.
  const signatory = account.signatory_type ?? 'owner';
  const signers = Math.min(Math.max(account.signatory_count ?? 1, 1), 5);
  for (const type of SIGNATORY_PAPERS[signatory]) {
    if (!required.has(type)) required.set(type, { type, required_count: type === 'power_of_attorney' ? 1 : signers, requires_upload: true });
  }
  const profileOf = (type: DocType) => {
    if (!PROFILE_NUMBER_TYPES.includes(type)) return undefined;
    const value = (type === 'commercial_registration' ? read.company?.commercial_registration : read.company?.vat_number)?.trim() ?? '';
    return { value, valid: Boolean(PROFILE_PATTERN[type]?.test(value)) };
  };

  const rows: PaperRow[] = [];
  const statusOf = (paper: SavedPaper | null, requiresUpload: boolean, reasons: string[]): PaperStatus => {
    const has = paper && (paper.file || (!requiresUpload && Object.keys(paper.details).length > 0));
    if (!paper || !has) return 'missing';
    // A replacement waiting to be sent ('ready') is uploaded; a sent paper is judged by the review read after it was sent.
    if (reasons.length > 0 && paper.state === 'sent' && reasonsAt !== null && (!paper.sent_at || Date.parse(paper.sent_at) < reasonsAt)) return 'needs_new';
    if (account.status === 'active' && paper.state === 'sent') return 'accepted';
    return 'uploaded';
  };
  const reasonsFor = (type: DocType) => account.reasons.filter((code) => targetOf(code) === type);

  for (const type of DOC_TYPES) {
    const want = required.get(type);
    const saved = docs.filter((d) => d.type === type);
    // A paper a reason names gets a row even when the provider's list does not name it, so the owner can act on it.
    const named = reasonsFor(type).length > 0;
    const count = Math.max(want?.required_count ?? (named ? 1 : 0), ...saved.map((d) => d.index), 0);
    if (count === 0) continue;
    for (let index = 1; index <= count; index += 1) {
      const paper = saved.find((d) => d.index === index) ?? null;
      const isRequired = want ? index <= want.required_count : named && index === 1;
      const requiresUpload = want?.requires_upload ?? true;
      const reasons = reasonsFor(type);
      rows.push({ key: `${type}:${index}`, type, index, count, required: isRequired, requiresUpload, paper,
        status: !isRequired && paper ? 'not_needed' : statusOf(paper, requiresUpload, reasons), reasons,
        ...(profileOf(type) ? { profile: profileOf(type) } : {}) });
    }
  }
  // A paper the provider no longer asks for and that has no file is not a row to act on.
  const shown = rows.filter((row) => row.required || row.paper);

  const counts = {
    uploaded: shown.filter((row) => row.status === 'uploaded').length,
    needsNew: shown.filter((row) => row.status === 'needs_new').length,
    missing: shown.filter((row) => row.status === 'missing' && row.required).length,
    accepted: account.status === 'active' ? shown.filter((row) => row.status === 'accepted').length : null,
    total: shown.filter((row) => row.required).length,
  };
  const readyToSend = docs.filter((d) => d.state === 'ready').length;

  const blocked = BLOCKED_STATUSES.includes(account.status);
  let send: PageModel['send'];
  if (!account.opened) send = { can: false, block: 'not_opened' };
  else if (account.status === 'active' || blocked) send = { can: false, block: 'closed' };
  // 'missing' names every blocker: the missing papers and the new files asked for.
  else if (counts.missing > 0) send = { can: false, block: 'missing' };
  else if (counts.needsNew > 0) send = { can: false, block: 'needs_new' };
  else if (shown.some((row) => row.required && row.profile && !row.profile.valid)) send = { can: false, block: 'profile' };
  else if (account.status === 'under_review' && readyToSend === 0) send = { can: false, block: 'waiting_review' };
  else if (readyToSend === 0 && account.sent_for_review_at && account.status !== 'pending' && account.status !== 'missing_docs') send = { can: false, block: 'nothing_new' };
  else if (!read.can_edit) send = { can: false, block: 'no_edit' };
  else send = { can: true };

  let sign: PageModel['sign'];
  if (account.signature_status === 'signed') sign = { can: false, block: 'signed' };
  // The link opens only on the provider's or Nafath's own hosts.
  else if (account.signature_status === 'initiated' && account.signature_url && isSigningLink(account.signature_url)) sign = { can: true, url: account.signature_url };
  else sign = { can: false, block: 'after_review' };

  const current = account.status === 'active' ? 3
    // Signing stays the current step from the moment its link arrives (even before the review ends) until the account is active.
    : account.signature_status === 'signed' || (account.signature_status === 'initiated' && account.signature_url) ? 2
      : counts.missing > 0 || counts.needsNew > 0 ? 0 : 1;

  return {
    rows: shown,
    counts,
    publicPageReasons: account.reasons.filter((code) => targetOf(code) === 'public_page'),
    unknownReasons: account.reasons.filter((code) => targetOf(code) === null),
    current,
    send,
    sign,
    readyToSend,
  };
}

/** Rows that need the person first (needs a new file, then missing), for the phone (prototype) and P13.S5.5. */
export function actionFirst(rows: readonly PaperRow[]): PaperRow[] {
  const rank = (row: PaperRow) => (row.status === 'needs_new' ? 0 : row.status === 'missing' && row.required ? 1 : 2);
  return [...rows].sort((a, b) => rank(a) - rank(b));
}

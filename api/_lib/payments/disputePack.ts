/**
 * The dispute pack for one card payment (docs/payments-disputes.md): one ZIP file the company's owner or administrator
 * downloads and sends to the payment provider's disputes team when a cardholder disputes the payment. It holds every item
 * the provider asks for and names each one still missing, so nothing is left out by accident:
 *
 *   00-summary.txt               the ten items in the provider's order, in English and Arabic, each with its value or
 *                                "MISSING", then the items missing, the notes added by hand and the files enclosed
 *   01-payment.json              the evidence as kept (card number masked; the payer's details whole)
 *   02-invoice.json              the invoice or receipt record, when the payment has one
 *   03-confirmation-email.txt    the payment-confirmation email (when, to whom, subject and text), when one was recorded
 *   04-proof-<n>-<name>          each proof of delivery file added by hand
 *
 * Nothing in it names the provider or shows a fee. Built from this company's own database and storage only; nothing is
 * sent anywhere. Amounts outside the app are written with letters ("SAR 1,150.00"), as design standard B6.2 says.
 */
import { EVIDENCE_ITEMS, EVIDENCE_WORDS, missingItems, type EvidenceItem, type PaymentKind } from '../../../src/lib/payments/disputeEvidence.js';
import { zipFiles, type ZipEntry } from './zip.js';

/** What app_payment_evidence_pack returns (whole: for a holder of payments.disputes.edit only). */
export interface PackData {
  kind: PaymentKind;
  payment_id: string;
  provider_payment_id: string | null;
  provider_invoice_id: string | null;
  source_type: string | null;
  card_brand: string | null;
  card_masked: string | null;
  approval_code: string | null;
  reference_number: string | null;
  paid_at: string | null;
  amount_halalas: number | null;
  currency: string | null;
  description: string | null;
  cardholder_name: string | null;
  payer_name: string | null;
  payer_address: string | null;
  payer_email: string | null;
  payer_phone: string | null;
  invoice_kind: string | null;
  invoice_ref: string | null;
  invoice: Record<string, unknown> | null;
  email: { sent_at: string; to: string; subject: string; body: string } | null;
  delivery_kind: string | null;
  delivered_at: string | null;
  captured_at: string | null;
  proofs: Array<{ id: string; note: string | null; path: string | null; file_name: string | null; file_mime: string | null;
    file_size: number | null; added_at: string; added_by: string | null }>;
  missing: string[];
}

export interface BuiltPack {
  bytes: Uint8Array;
  fileName: string;
  missing: EvidenceItem[];
  /** Proof files that could not be read from storage (named in the summary). */
  unreadable: number;
  /** Proof files left out to keep the pack under PACK_MAX_BYTES (named in the summary). */
  leftOut: number;
  entries: string[];
}

const KIND_WORDS: Record<PaymentKind, string> = {
  wallet_topup: 'Wallet top-up · شحن المحفظة',
  ai_payment: 'AI credit or invoice · رصيد أو فاتورة ذكاء اصطناعي',
  payment_link: 'Payment link · رابط دفع',
};
const DELIVERY_WORDS: Record<string, string> = {
  wallet_credited: 'Wallet credited · أضيف الرصيد إلى المحفظة',
  ai_credit_added: 'AI credit added · أضيف رصيد الذكاء الاصطناعي',
  ai_invoice_paid: 'AI invoice settled · سُدّدت فاتورة الذكاء الاصطناعي',
  service_delivered: 'Service delivered · سُلّمت الخدمة',
};
const MISSING = 'MISSING · ناقص';
/** The most the proof files of one pack may add up to (ten 3 MB files fit). */
export const PACK_MAX_BYTES = 30 * 1024 * 1024;

/** "2026-12-10 08:59 UTC": a date the provider's team reads the same anywhere. */
export function packTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

/** "SAR 1,150.00": letters, two decimals (B6.2 outside the app). */
export function packAmount(halalas: number | null | undefined, currency: string | null | undefined): string | null {
  if (typeof halalas !== 'number' || !Number.isFinite(halalas)) return null;
  const amount = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(halalas / 100);
  return `${currency || 'SAR'} ${amount}`;
}

/** A file name safe inside the ZIP: Latin letters, digits, dot, dash and underscore; at most 60 characters. */
export function safeName(name: string | null | undefined, fallback: string): string {
  const clean = (name ?? '').normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
  return (clean || fallback).slice(-60);
}

function itemValue(item: EvidenceItem, pack: PackData): string | null {
  switch (item) {
    case 'card_number': return pack.card_masked ? `${pack.card_masked}${pack.card_brand ? ` (${pack.card_brand})` : ''}` : null;
    case 'approval_code': return pack.approval_code ? `${pack.approval_code}${pack.reference_number ? ` · reference / المرجع ${pack.reference_number}` : ''}` : null;
    case 'paid_at': return packTime(pack.paid_at);
    case 'amount': return packAmount(pack.amount_halalas, pack.currency);
    case 'description': return pack.description;
    case 'payer_name': {
      const names = [pack.payer_name, pack.cardholder_name && pack.cardholder_name !== pack.payer_name ? `cardholder / حامل البطاقة: ${pack.cardholder_name}` : null]
        .filter(Boolean);
      return names.length ? names.join(' · ') : null;
    }
    case 'payer_address': return pack.payer_address;
    case 'invoice': return pack.invoice_ref ? `${pack.invoice_ref}${pack.invoice ? ' (02-invoice.json)' : ''}` : null;
    case 'confirmation_email': return pack.email ? `${packTime(pack.email.sent_at)} → ${pack.email.to} (03-confirmation-email.txt)` : null;
    case 'delivery_proof': {
      const parts = [pack.delivery_kind && pack.delivered_at ? `${DELIVERY_WORDS[pack.delivery_kind] ?? pack.delivery_kind}: ${packTime(pack.delivered_at)}` : null,
        pack.proofs.length ? `${pack.proofs.length} added by hand · أضيفت يدوياً` : null].filter(Boolean);
      return parts.length ? parts.join(' · ') : null;
    }
  }
}

export function packSummary(pack: PackData, missing: readonly EvidenceItem[], proofFiles: readonly string[], unreadable: readonly string[], now: Date,
  leftOut: readonly string[] = []): string {
  const lines: string[] = [
    'Dispute evidence pack · ملف إثبات الاعتراض',
    `Prepared · أُعد: ${packTime(now.toISOString())}`,
    `Payment · الدفعة: ${KIND_WORDS[pack.kind]} · ${pack.payment_id}`,
    ...(pack.provider_payment_id ? [`Payment reference at the payment provider · مرجع الدفعة لدى مزود الدفع: ${pack.provider_payment_id}`] : []),
    '',
  ];
  EVIDENCE_ITEMS.forEach((item, i) => {
    const words = EVIDENCE_WORDS[item];
    lines.push(`${i + 1}. ${words.en} · ${words.ar}: ${missing.includes(item) ? MISSING : itemValue(item, pack) ?? MISSING}`);
  });
  lines.push('');
  lines.push(missing.length
    ? `Missing items · البنود الناقصة (${missing.length}): ${missing.map((item) => `${EVIDENCE_WORDS[item].en} · ${EVIDENCE_WORDS[item].ar}`).join('; ')}`
    : 'Every item is enclosed · كل البنود موجودة');
  const notes = pack.proofs.filter((p) => p.note);
  if (notes.length) {
    lines.push('', 'Notes added by hand · ملاحظات أضيفت يدوياً:');
    for (const p of notes) lines.push(`- ${packTime(p.added_at)}${p.added_by ? ` · ${p.added_by}` : ''}: ${p.note}`);
  }
  if (proofFiles.length) {
    lines.push('', 'Proof of delivery files · ملفات إثبات التسليم:');
    for (const name of proofFiles) lines.push(`- ${name}`);
  }
  if (unreadable.length) {
    lines.push('', `Files that could not be read · ملفات تعذّرت قراءتها: ${unreadable.join(', ')}`);
  }
  if (leftOut.length) {
    lines.push('', `Left out to keep the pack under ${PACK_MAX_BYTES / 1024 / 1024} MB; they stay in the app · لم تُضمَّن حتى يبقى الملف دون ${PACK_MAX_BYTES / 1024 / 1024} ميجابايت، وهي باقية في التطبيق: ${leftOut.join(', ')}`);
  }
  lines.push('');
  return lines.join('\r\n');
}

/** The pack's JSON copy of the evidence: everything kept, without storage paths. */
function paymentJson(pack: PackData, missing: readonly EvidenceItem[]): string {
  const copy: Record<string, unknown> = { ...pack };
  delete copy.proofs;
  delete copy.invoice;
  delete copy.email;
  delete copy.missing;
  return `${JSON.stringify({
    ...copy,
    amount: packAmount(pack.amount_halalas, pack.currency),
    has_invoice_record: Boolean(pack.invoice),
    has_confirmation_email: Boolean(pack.email),
    proofs: pack.proofs.map((p) => ({ id: p.id, note: p.note, file_name: p.file_name, file_mime: p.file_mime, file_size: p.file_size,
      added_at: p.added_at, added_by: p.added_by })),
    missing,
  }, null, 2)}\n`;
}

export async function buildDisputePack(pack: PackData, readFile: (path: string) => Promise<Uint8Array>, now: Date = new Date()): Promise<BuiltPack> {
  const encoder = new TextEncoder();
  const missing = missingItems(pack.missing);
  const files: ZipEntry[] = [];
  const proofNames: string[] = [];
  const unreadable: string[] = [];
  const leftOut: string[] = [];
  let total = 0;
  let n = 0;
  for (const proof of pack.proofs) {
    if (!proof.path) continue;
    n += 1;
    const ext = proof.path.split('.').pop() ?? 'bin';
    const base = safeName(proof.file_name?.replace(/\.[^.]+$/, ''), 'file');
    const name = `04-proof-${String(n).padStart(2, '0')}-${base}.${ext}`;
    // A proof that would take the pack past its limit is left out and named, never cut.
    if (total + (proof.file_size ?? 0) > PACK_MAX_BYTES) { leftOut.push(proof.file_name ?? name); continue; }
    try {
      const bytes = await readFile(proof.path);
      if (total + bytes.length > PACK_MAX_BYTES) { leftOut.push(proof.file_name ?? name); continue; }
      total += bytes.length;
      files.push({ name, bytes });
      proofNames.push(name);
    } catch {
      unreadable.push(proof.file_name ?? name);
    }
  }
  const entries: ZipEntry[] = [
    { name: '00-summary.txt', bytes: encoder.encode(`﻿${packSummary(pack, missing, proofNames, unreadable, now, leftOut)}`) },
    { name: '01-payment.json', bytes: encoder.encode(paymentJson(pack, missing)) },
    ...(pack.invoice ? [{ name: '02-invoice.json', bytes: encoder.encode(`${JSON.stringify(pack.invoice, null, 2)}\n`) }] : []),
    ...(pack.email ? [{ name: '03-confirmation-email.txt', bytes: encoder.encode(`﻿Sent · أُرسل: ${packTime(pack.email.sent_at)}\r\nTo · إلى: ${
      pack.email.to}\r\nSubject · الموضوع: ${pack.email.subject}\r\n\r\n${pack.email.body}\r\n`) }] : []),
    ...files,
  ];
  const day = now.toISOString().slice(0, 10).replace(/-/g, '');
  return {
    bytes: zipFiles(entries, now),
    fileName: `dispute-pack-${day}-${pack.payment_id.slice(0, 8)}.zip`,
    missing,
    unreadable: unreadable.length,
    leftOut: leftOut.length,
    entries: entries.map((e) => e.name),
  };
}

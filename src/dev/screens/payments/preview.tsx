/**
 * Development-only preview of Settings → Online payments → Payment account documents on sample data, answered in memory.
 *   ?state=empty|mixed|needs-new|uploading|sent|sign|active|failed|no-access|loading   (mixed by default: the prototype)
 *   ?lang=en          English
 *   ?access=view      may see but not upload or send (payments.documents.view only)
 *   ?save=fail        every save is refused, to show the failure inside the pop-up
 *   ?send=fail        sending is refused by the payment provider, to show the failure banner
 *   ?signatory=commercial_contract|power_of_attorney   who signs (adds the signatory's papers)
 *   ?profile=no-vat   the Company profile has no VAT number
 *   ?profileAccess=no the person may not open the Company profile (its link is hidden)
 * Nothing reaches Supabase, the payment provider or any network.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { useAppStore } from '@/stores/appStore';
import { PaymentDocumentsPage } from '@/pages/Settings/PaymentDocuments/PaymentDocumentsPage';
import { cancelledWords, PaymentDocumentsError, type PaymentDocumentsApi } from '@/lib/payments/api';
import { maskDetails } from '@/lib/payments/mask';
import type { PaymentAccountRead } from '@/lib/payments/status';
import { readFor, STATES, type PreviewState } from './fixture';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('The payment account documents preview is development-only.');

const params = new URLSearchParams(window.location.search);
const lang = params.get('lang') === 'en' ? 'en' : 'ar';
const state: PreviewState = STATES.find((s) => s === params.get('state')) ?? 'mixed';
useAppStore.setState({ language: lang } as never);
document.documentElement.lang = lang;
document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';

const blocked = () => Promise.reject(new Error('The preview makes no network requests.'));
window.fetch = blocked as typeof fetch;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const signatoryParam = (['owner', 'commercial_contract', 'power_of_attorney'] as const).find((s) => s === params.get('signatory'));
let read: PaymentAccountRead = readFor(state, params.get('access') !== 'view', { signatory: signatoryParam, noVat: params.get('profile') === 'no-vat' });
const now = () => new Date('2026-12-16T10:00:00Z');

const api: PaymentDocumentsApi = {
  async read() {
    if (state === 'loading') return new Promise<PaymentAccountRead>(() => undefined);
    await wait(40);
    if (state === 'failed') throw new PaymentDocumentsError('preview', 'failed', true);
    if (state === 'no-access') throw new PaymentDocumentsError('preview', 'no_access');
    return structuredClone(read);
  },
  async save(paper, language, onProgress, signal) {
    if (state === 'uploading') {
      onProgress?.(60);
      // Stays at 60% until the person cancels it.
      return new Promise<void>((_, reject) => signal?.addEventListener('abort', () => reject(new PaymentDocumentsError(cancelledWords(language), 'cancelled')), { once: true }));
    }
    for (const p of [30, 70, 100]) { await wait(60); onProgress?.(p); }
    if (params.get('save') === 'fail') {
      throw new PaymentDocumentsError(language === 'ar' ? 'لم يُحفظ: انقطع الاتصال. بياناتك ما زالت هنا. أعد المحاولة.' : 'Not saved: the connection dropped. Your details are still here. Try again.', 'failed', true);
    }
    const existing = read.documents.find((d) => d.type === paper.type && d.index === paper.index);
    const details = { ...(existing?.details ?? {}), ...maskDetails(paper.type, paper.details) };
    const file = paper.file ? { name: paper.file.name, mime: paper.file.type || 'application/pdf', size: paper.file.size } : existing?.file ?? null;
    const updated = { id: existing?.id ?? `00000000-0000-4000-8000-${String(900 + read.documents.length).padStart(12, '0')}`, type: paper.type, index: paper.index,
      details, file, state: 'ready' as const, sent_at: null, updated_at: new Date('2026-12-16T09:59:00Z').toISOString(), updated_by: 'مالكة تجريبية' };
    read = { ...read, documents: [...read.documents.filter((d) => d !== existing), updated] };
  },
  async fileUrl() {
    await wait(40);
    // A one-page sample drawn in place of the stored file.
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#F8F5E9"/><text x="300" y="200" font-size="32" text-anchor="middle" fill="#302820">Sample paper</text></svg>';
    return URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  },
  async refresh() { await wait(80); },
  async signatory(type, count) {
    await wait(60);
    read = { ...read, account: { ...read.account, signatory_type: type, signatory_count: count } };
  },
  async send(language) {
    await wait(120);
    if (params.get('send') === 'fail') {
      throw new PaymentDocumentsError(language === 'ar' ? 'لم نصل إلى مزود الدفع. لم يضع شيء؛ أعد المحاولة.' : 'We could not reach the payment provider. Nothing was lost; try again.', 'refused', true);
    }
    read = { ...read, account: { ...read.account, status: 'under_review', reasons: [], sent_for_review_at: '2026-12-16T10:00:00Z' },
      documents: read.documents.map((d) => ({ ...d, state: 'sent' as const })) };
  },
};

const initialUpload = state === 'uploading' ? 'bank_iban_certificate:1' : undefined;
createRoot(document.getElementById('root')!).render(
  <React.StrictMode><UndoProvider><PaymentDocumentsPage api={api} now={now} initialUpload={initialUpload} canOpenProfile={params.get('profileAccess') !== 'no'} canOpenWebsite={params.get('websiteAccess') !== 'no'} /></UndoProvider></React.StrictMode>,
);

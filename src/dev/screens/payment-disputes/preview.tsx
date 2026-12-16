/**
 * Development-only preview of Settings → Online payments → Card payments on sample data, answered in memory.
 *   ?state=mixed|complete|empty|failed|no-access|loading|view   (mixed by default; view: may see but not add or download)
 *   ?lang=en          English
 *   ?open=proof       the proof pop-up open on the first payment; ?open=details its evidence checklist
 *   ?save=fail        saving a proof is refused, to show the failure inside the pop-up
 *   ?pack=fail        building the pack is refused, to show the failure banner with its retry
 *   ?reread=fail      reading a payment again is refused, to show the failure inside the checklist
 * Nothing reaches Supabase or any network. A downloaded pack is a tiny sample file.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { useAppStore } from '@/stores/appStore';
import { PaymentDisputesPage } from '@/pages/Settings/PaymentDisputes/PaymentDisputesPage';
import { cancelledProofWords, PaymentDisputesError, type PaymentDisputesApi } from '@/lib/payments/disputesApi';
import { paymentKey, type DisputesRead } from '@/lib/payments/disputeEvidence';
import { readFor, STATES, type PreviewState } from './fixture';
import '@/index.css';
// The app's brand font, which draws the riyal symbol in place of the letters (design standard B6.2).
import '@/brand.css';
import '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('The card payments preview is development-only.');

const params = new URLSearchParams(window.location.search);
const lang = params.get('lang') === 'en' ? 'en' : 'ar';
const state: PreviewState = STATES.find((s) => s === params.get('state')) ?? 'mixed';
useAppStore.setState({ language: lang } as never);
document.documentElement.lang = lang;
document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';

const blocked = () => Promise.reject(new Error('The preview makes no network requests.'));
window.fetch = blocked as typeof fetch;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let read: DisputesRead = readFor(state);
// The rendered check reads what was "downloaded" from here.
(window as unknown as { __packs: string[] }).__packs = [];

const api: PaymentDisputesApi = {
  async read() {
    if (state === 'loading') return new Promise<DisputesRead>(() => undefined);
    await wait(40);
    if (state === 'failed') throw new PaymentDisputesError('preview', 'failed', true);
    if (state === 'no-access') throw new PaymentDisputesError('preview', 'no_access');
    return structuredClone(read);
  },
  async addProof(proof, language, onProgress, signal) {
    if (proof.file) for (const p of [30, 70, 100]) {
      if (signal?.aborted) throw new PaymentDisputesError(cancelledProofWords(language), 'cancelled');
      await wait(60); onProgress?.(p);
    }
    if (params.get('save') === 'fail') {
      throw new PaymentDisputesError(language === 'ar' ? 'لم يُحفظ: انقطع الاتصال. ما كتبته ما زال هنا. أعد المحاولة.' : 'Not saved: the connection dropped. What you typed is still here. Try again.', 'failed', true);
    }
    read = { ...read, payments: read.payments.map((p) => (paymentKey(p) !== `${proof.kind}:${proof.paymentId}` ? p : {
      ...p,
      proofs: [...p.proofs, { id: `p${p.proofs.length + 9}`, note: proof.note || null, file_name: proof.file?.name ?? null, file_mime: proof.file?.type ?? null,
        file_size: proof.file?.size ?? null, added_at: '2026-12-16T09:59:00Z', added_by: 'مالكة تجريبية' }],
      missing: p.missing.filter((m) => m !== 'delivery_proof'),
    })) };
  },
  async pack(kind, paymentId, language) {
    await wait(120);
    if (params.get('pack') === 'fail') {
      throw new PaymentDisputesError(language === 'ar' ? 'لم يكتمل الطلب. لم يتغير شيء؛ أعد المحاولة.' : 'The request did not complete. Nothing changed; try again.', 'refused', true);
    }
    const fileName = `dispute-pack-20261216-${paymentId.slice(0, 8)}.zip`;
    (window as unknown as { __packs: string[] }).__packs.push(`${kind}:${paymentId}`);
    return { blob: new Blob(['sample'], { type: 'application/zip' }), fileName, leftOut: 0 };
  },
  async recapture(kind, paymentId, language) {
    await wait(120);
    if (params.get('reread') === 'fail') {
      throw new PaymentDisputesError(language === 'ar' ? 'لم نصل إلى مزود الدفع. لم يتغير شيء؛ أعد المحاولة بعد دقيقة.' : 'We could not reach the payment provider. Nothing changed; try again in a minute.', 'refused', true);
    }
    read = { ...read, payments: read.payments.map((p) => (paymentKey(p) !== `${kind}:${paymentId}` ? p : {
      ...p, card_brand: p.card_brand ?? 'visa', card_last4: p.card_last4 ?? '4242', approval_code: p.approval_code ?? '654321',
      missing: p.missing.filter((m) => m !== 'card_number' && m !== 'approval_code'),
    })) };
  },
};

const first = read.payments[0] ? paymentKey(read.payments.find((p) => p.missing.includes('delivery_proof')) ?? read.payments[0]) : undefined;
const open = params.get('open');
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <UndoProvider>
      <PaymentDisputesPage api={api} onOpenPlan={() => undefined}
        initialProof={open === 'proof' ? first : undefined} initialDetails={open === 'details' ? first : undefined} />
    </UndoProvider>
  </React.StrictMode>,
);

/**
 * The browser's side of Card payments (docs/payments-disputes.md): the page reads every card payment through
 * app_payment_disputes_read under the person's own access (the payer's details arrive masked), and asks
 * /api/payments/disputes to add proof of delivery or to build a payment's dispute pack. The preview passes a stand-in.
 */
import { supabase } from '@/lib/supabase';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import type { DisputesRead, PaymentKind } from './disputeEvidence';

export const PAYMENT_DISPUTES_PATH = '/api/payments/disputes';

export class PaymentDisputesError extends UserFacingError {
  constructor(message: string, readonly kind: 'no_access' | 'failed' | 'refused' | 'cancelled', readonly retryable = false) {
    super(message);
    this.name = 'PaymentDisputesError';
  }
}

export interface ProofInput {
  kind: PaymentKind;
  paymentId: string;
  note: string;
  file: File | null;
}

export interface PaymentDisputesApi {
  read(): Promise<DisputesRead>;
  /** `onProgress` gets 0–100 while a file travels; `signal` cancels it (P9.3). */
  addProof(proof: ProofInput, language: 'ar' | 'en', onProgress?: (percent: number) => void, signal?: AbortSignal): Promise<void>;
  /** The pack as a file, for the browser to save, and how many proof files did not fit in it. */
  pack(kind: PaymentKind, paymentId: string, language: 'ar' | 'en'): Promise<{ blob: Blob; fileName: string; leftOut: number }>;
  /** Capture again: the server reads the payment back from the payment provider and fills what is missing. */
  recapture(kind: PaymentKind, paymentId: string, language: 'ar' | 'en'): Promise<void>;
}

const say = (language: 'ar' | 'en', ar: string, en: string) => (language === 'ar' ? ar : en);

async function token(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

function dataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

const dropped = (language: 'ar' | 'en') => new PaymentDisputesError(say(language, 'لم يكتمل الطلب: انقطع الاتصال. ما كتبته ما زال هنا. أعد المحاولة.',
  'The request did not complete: the connection dropped. What you typed is still here. Try again.'), 'failed', true);

export function cancelledProofWords(language: 'ar' | 'en'): string {
  return say(language, 'أُلغي الرفع. لم يُحفظ شيء.', 'Upload cancelled. Nothing was saved.');
}

function refusalFrom(status: number, json: Record<string, unknown>, language: 'ar' | 'en'): PaymentDisputesError {
  if (status === 413) {
    return new PaymentDisputesError(say(language, 'لم يُحفظ: الملف أكبر من 3 ميجابايت. صغّره ثم ارفعه.', 'Not saved: the file is larger than 3 MB. Make it smaller, then upload it.'), 'refused');
  }
  const message = typeof json.error === 'string' && json.error ? json.error
    : say(language, 'لم يكتمل الطلب. لم يتغير شيء؛ أعد المحاولة.', 'The request did not complete. Nothing changed; try again.');
  return new PaymentDisputesError(message, status === 403 ? 'no_access' : 'refused', json.retryable === true || (!json.error && status >= 500));
}

export const paymentDisputesApi: PaymentDisputesApi = {
  async read() {
    if (!supabase) throw new PaymentDisputesError('not connected', 'failed', true);
    const { data, error } = await supabase.rpc('app_payment_disputes_read');
    if (error) {
      const noAccess = error.code === 'WS403' || error.code === '42501';
      throw new PaymentDisputesError(noAccess ? 'no access' : 'failed', noAccess ? 'no_access' : 'failed', !noAccess);
    }
    return data as DisputesRead;
  },
  async addProof(proof, language, onProgress, signal) {
    const file = proof.file ? { name: proof.file.name, data: await dataUrl(proof.file) } : undefined;
    const bearer = await token();
    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      if (signal?.aborted) { reject(new PaymentDisputesError(cancelledProofWords(language), 'cancelled')); return; }
      signal?.addEventListener('abort', () => xhr.abort(), { once: true });
      xhr.onabort = () => reject(new PaymentDisputesError(cancelledProofWords(language), 'cancelled'));
      xhr.open('POST', PAYMENT_DISPUTES_PATH);
      xhr.setRequestHeader('Content-Type', 'application/json');
      if (bearer) xhr.setRequestHeader('Authorization', `Bearer ${bearer}`);
      xhr.timeout = 90_000;
      if (onProgress) xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
      xhr.onerror = () => reject(dropped(language));
      xhr.ontimeout = () => reject(dropped(language));
      xhr.onload = () => {
        let json: Record<string, unknown> = {};
        try { json = JSON.parse(xhr.responseText) as Record<string, unknown>; } catch { /* a gateway's page: handled below */ }
        if (xhr.status >= 200 && xhr.status < 300 && json.ok === true) { resolve(); return; }
        reject(refusalFrom(xhr.status, json, language));
      };
      xhr.send(JSON.stringify({ action: 'proof', kind: proof.kind, payment_id: proof.paymentId, note: proof.note, ...(file ? { file } : {}), language }));
    });
  },
  async pack(kind, paymentId, language) {
    const bearer = await token();
    let res: Response;
    try {
      res = await fetch(PAYMENT_DISPUTES_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
        body: JSON.stringify({ action: 'pack', kind, payment_id: paymentId, language }),
      });
    } catch {
      throw dropped(language);
    }
    if (res.ok && res.headers.get('Content-Type')?.includes('application/zip')) {
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'dispute-pack.zip';
      const leftOut = Number(res.headers.get('X-Evidence-Left-Out') ?? 0);
      return { blob: await res.blob(), fileName: name, leftOut: Number.isFinite(leftOut) ? leftOut : 0 };
    }
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    throw refusalFrom(res.status, json, language);
  },
  async recapture(kind, paymentId, language) {
    const bearer = await token();
    let res: Response;
    try {
      res = await fetch(PAYMENT_DISPUTES_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
        body: JSON.stringify({ action: 'recapture', kind, payment_id: paymentId, language }),
      });
    } catch {
      throw dropped(language);
    }
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok && json.ok === true) return;
    throw refusalFrom(res.status, json, language);
  },
};


/** Saves a file the browser holds, through a temporary link (no new window, no address shown). */
export function saveFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

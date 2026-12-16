/**
 * The browser's side of the payment account documents (docs/payments-documents.md): the page reads its state through
 * app_payment_documents_read under the person's own access (personal data arrives masked), and asks
 * /api/payments/documents to save a paper, open its file, read the account back or send the papers. The preview
 * passes a stand-in instead.
 */
import { supabase } from '@/lib/supabase';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import type { DocType } from './documentTypes';
import type { PaymentAccountRead } from './status';

export const PAYMENT_DOCUMENTS_PATH = '/api/payments/documents';

export class PaymentDocumentsError extends UserFacingError {
  constructor(message: string, readonly kind: 'no_access' | 'failed' | 'refused' | 'cancelled', readonly retryable = false, readonly problems: Record<string, string> = {}) {
    super(message);
    this.name = 'PaymentDocumentsError';
  }
}

export interface PaperSave {
  type: DocType;
  index: number;
  details: Record<string, string>;
  file: File | null;
}

export interface PaymentDocumentsApi {
  read(): Promise<PaymentAccountRead>;
  /** `onProgress` gets 0–100 while the file travels; `signal` cancels the upload (P9.3). */
  save(paper: PaperSave, language: 'ar' | 'en', onProgress?: (percent: number) => void, signal?: AbortSignal): Promise<void>;
  fileUrl(id: string, language: 'ar' | 'en'): Promise<string>;
  refresh(language: 'ar' | 'en'): Promise<void>;
  send(language: 'ar' | 'en'): Promise<void>;
  /** Who signs for the company; it adds the papers that case needs. */
  signatory(type: 'owner' | 'commercial_contract' | 'power_of_attorney', count: number, language: 'ar' | 'en'): Promise<void>;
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

/** One POST, through XMLHttpRequest so a file's upload shows its progress (P9.3). */
export function cancelledWords(language: 'ar' | 'en'): string {
  return say(language, 'أُلغي الرفع. لم يُرسل شيء إلى مزود الدفع.', 'Upload cancelled. Nothing was sent to the payment provider.');
}

async function post(body: Record<string, unknown>, language: 'ar' | 'en', onProgress?: (percent: number) => void, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const bearer = await token();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    if (signal?.aborted) { reject(new PaymentDocumentsError(cancelledWords(language), 'cancelled')); return; }
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.onabort = () => reject(new PaymentDocumentsError(cancelledWords(language), 'cancelled'));
    xhr.open('POST', PAYMENT_DOCUMENTS_PATH);
    xhr.setRequestHeader('Content-Type', 'application/json');
    if (bearer) xhr.setRequestHeader('Authorization', `Bearer ${bearer}`);
    xhr.timeout = 90_000;
    if (onProgress) xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    const failed = () => reject(new PaymentDocumentsError(say(language, 'لم يكتمل الطلب: انقطع الاتصال. ما كتبته ما زال هنا. أعد المحاولة.',
      'The request did not complete: the connection dropped. What you typed is still here. Try again.'), 'failed', true));
    xhr.onerror = failed;
    xhr.ontimeout = failed;
    xhr.onload = () => {
      let json: Record<string, unknown> = {};
      try { json = JSON.parse(xhr.responseText) as Record<string, unknown>; } catch { /* a gateway's page: handled below */ }
      if (xhr.status >= 200 && xhr.status < 300 && json.ok === true) { resolve(json); return; }
      // The app server refuses a body over its limit before the route runs, in its own English: say it ourselves.
      if (xhr.status === 413) {
        reject(new PaymentDocumentsError(say(language, 'لم يُحفظ: الملف أكبر من 3 ميجابايت. صغّره ثم ارفعه.', 'Not saved: the file is larger than 3 MB. Make it smaller, then upload it.'), 'refused'));
        return;
      }
      const message = typeof json.error === 'string' && json.error ? json.error
        : say(language, 'لم يكتمل الطلب. لم يتغير شيء؛ أعد المحاولة.', 'The request did not complete. Nothing changed; try again.');
      const problems = json.problems && typeof json.problems === 'object' ? json.problems as Record<string, string> : {};
      reject(new PaymentDocumentsError(message, xhr.status === 403 ? 'no_access' : 'refused', json.retryable === true || (!json.error && xhr.status >= 500), problems));
    };
    xhr.send(JSON.stringify({ ...body, language }));
  });
}

export const paymentDocumentsApi: PaymentDocumentsApi = {
  async read() {
    if (!supabase) throw new PaymentDocumentsError('not connected', 'failed', true);
    const { data, error } = await supabase.rpc('app_payment_documents_read');
    if (error) {
      const noAccess = error.code === 'WS403' || error.code === '42501';
      throw new PaymentDocumentsError(noAccess ? 'no access' : 'failed', noAccess ? 'no_access' : 'failed', !noAccess);
    }
    return data as PaymentAccountRead;
  },
  async save(paper, language, onProgress, signal) {
    const file = paper.file ? { name: paper.file.name, data: await dataUrl(paper.file) } : undefined;
    await post({ action: 'save', type: paper.type, index: paper.index, details: paper.details, ...(file ? { file } : {}) }, language, onProgress, signal);
  },
  async fileUrl(id, language) {
    const json = await post({ action: 'file', id }, language);
    if (typeof json.url !== 'string') throw new PaymentDocumentsError(say(language, 'لم يُفتح الملف. أعد المحاولة.', 'The file did not open. Try again.'), 'failed', true);
    return json.url;
  },
  async refresh(language) { await post({ action: 'refresh' }, language); },
  async send(language) { await post({ action: 'send' }, language); },
  async signatory(type, count, language) { await post({ action: 'signatory', type, count }, language); },
};

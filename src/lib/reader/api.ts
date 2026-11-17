/** The browser's side of /api/projects-reader: one model step at a time, with plain-word failures. */
import { supabase } from '@/lib/supabase';

export class ReaderStepError extends Error {
  /** 409: the company's switch, plan or AI budget says no, so the rest of the file waits for a person. */
  readonly stopsRun: boolean;
  /** Why the AI budget refused (`hourly_cap`, `budget_reached`, …), when the server said. */
  readonly reason: string | null;
  /** When the refusal lifts (ISO), when the server knows; only then does the reading continue by itself. */
  readonly retryAt: string | null;
  constructor(message: string, stopsRun: boolean, reason: string | null = null, retryAt: string | null = null) {
    super(message);
    this.name = 'ReaderStepError';
    this.stopsRun = stopsRun;
    this.reason = reason;
    this.retryAt = retryAt;
  }
}

async function authHeaders(): Promise<Record<string, string>> {
  if (!supabase) return {};
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

const STEP_LIMIT_MS = 185_000;

export async function readerStep<T>(body: Record<string, unknown>, ar: boolean, signal?: AbortSignal): Promise<T> {
  let res: Response;
  // A step that has not answered in 3 minutes fails, so a file is never left reading for ever (UI review r1, UI-1).
  const limit = AbortSignal.timeout(STEP_LIMIT_MS);
  const both = signal ? AbortSignal.any([signal, limit]) : limit;
  try {
    res = await fetch('/api/projects-reader', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
      body: JSON.stringify({ ...body, language: ar ? 'ar' : 'en' }),
      signal: both,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    if (limit.aborted) throw new ReaderStepError(ar ? 'لم تُقرأ هذه الصفحة خلال 3 دقائق. حاول مرة أخرى لاحقًا.' : 'This page was not read within 3 minutes. Try again later.', false);
    throw new ReaderStepError(ar ? 'انقطع الاتصال أثناء القراءة. تحقق من الشبكة وحاول مرة أخرى.' : 'The connection dropped while reading. Check the network and try again.', false);
  }
  const json = (await res.json().catch(() => ({}))) as { result?: T; error?: string; reason?: string; retryAt?: string | null };
  if (!res.ok || json.result === undefined) {
    const fallback = ar ? 'تعذرت قراءة هذه الصفحة.' : 'This page could not be read.';
    // A refusal (409, 403) or a server not set up for reading (503) holds for every page: the run stops with one
    // message instead of repeating it under each page (owner, 17 Nov).
    throw new ReaderStepError(json.error || fallback, res.status === 409 || res.status === 403 || res.status === 503,
      typeof json.reason === 'string' ? json.reason : null, typeof json.retryAt === 'string' ? json.retryAt : null);
  }
  return json.result;
}

/** A page picture small enough for the route: JPEG, longest side 2,000 px (the model reads up to 2,576 at full detail). */
export async function pageJpeg(png: Blob, maxSide = 2000): Promise<{ base64: string; width: number; height: number }> {
  const bitmap = await createImageBitmap(png);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | null;
  if (!ctx) throw new Error('This browser cannot prepare the page picture');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = 'convertToBlob' in canvas
    ? await (canvas as OffscreenCanvas).convertToBlob({ type: 'image/jpeg', quality: 0.86 })
    : await new Promise<Blob>((resolve, reject) => (canvas as HTMLCanvasElement).toBlob((b) => (b ? resolve(b) : reject(new Error('no picture'))), 'image/jpeg', 0.86));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { base64: btoa(binary), width, height };
}

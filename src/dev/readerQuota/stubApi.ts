/** Synthetic stand-in for src/lib/reader/api.ts in the reader fixture: an hourly cap kept in localStorage, no network. */
const QUOTA = 'wd-reader-fixture:quota';
export interface FixtureQuota { cap: number; used: number; windowMs: number; retryAt: string | null; calls: number }

export function quota(): FixtureQuota {
  try { return { cap: 99, used: 0, windowMs: 3_600_000, retryAt: null, calls: 0, ...JSON.parse(localStorage.getItem(QUOTA) ?? '{}') }; }
  catch { return { cap: 99, used: 0, windowMs: 3_600_000, retryAt: null, calls: 0 }; }
}
export function setQuota(q: Partial<FixtureQuota>): void { localStorage.setItem(QUOTA, JSON.stringify({ ...quota(), ...q })); window.dispatchEvent(new Event('fixture-quota')); }

export class ReaderStepError extends Error {
  readonly stopsRun: boolean;
  readonly reason: string | null;
  readonly retryAt: string | null;
  constructor(message: string, stopsRun: boolean, reason: string | null = null, retryAt: string | null = null) {
    super(message);
    this.name = 'ReaderStepError';
    this.stopsRun = stopsRun;
    this.reason = reason;
    this.retryAt = retryAt;
  }
}

/** The fixture's pictures are the files themselves; their name tells the stand-in what the page shows. */
export async function pageJpeg(png: Blob): Promise<{ base64: string; width: number; height: number }> {
  return { base64: (png as File).name ?? 'page', width: 1, height: 1 };
}

const n = (name: string): number => Number(name.match(/A10(\d)/)?.[1] ?? 1);
function answer(action: string, name: string): unknown {
  if (action === 'count_rooms') return { is_floor_plan: true, bedrooms: 3, full_bathrooms: 2, ensuite_bathrooms: 1, guest_toilets: 1, maid_bathrooms: 1, kitchens: 1, living_rooms: 1, maid_rooms: 1, balconies: 1, notes: '' };
  if (name.startsWith('brochure')) {
    return { document_type: 'price_list', summary: 'Synthetic price list', fields: [], units: [1, 2, 3, 4].map((x) => ({
      building: '1', unit: `A10${x}`, unit_model: '', floor: '1', unit_kind: 'apartment', bedrooms: null, bathrooms: null, area_m2: 170 + x * 5,
      price_sar: 900000 + x * 25000, status: x === 3 ? 'reserved' : 'available', printed_row: `A10${x} · ${900000 + x * 25000}`, box: null, price_includes_tax: false })) };
  }
  const x = n(name);
  return { document_type: 'floor_plan', summary: 'Synthetic plan', fields: [], units: [{ building: '1', unit: `A10${x}`, unit_model: `B${x}`, floor: '1', unit_kind: 'apartment',
    bedrooms: 3, bathrooms: null, area_m2: null, price_sar: null, status: 'unknown', printed_row: `Type B${x} · A10${x}`, box: null, price_includes_tax: null }] };
}

export async function readerStep<T>(body: Record<string, unknown>, ar: boolean, signal?: AbortSignal): Promise<T> {
  await new Promise<void>((resolve, reject) => { const t = setTimeout(resolve, 700); signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('stopped', 'AbortError')); }); });
  const q = quota();
  if (q.retryAt && Date.parse(q.retryAt) <= Date.now()) { q.used = 0; q.retryAt = null; }
  if (q.used >= q.cap) {
    q.retryAt ??= new Date(Date.now() + q.windowMs).toISOString();
    setQuota(q);
    const time = new Date(q.retryAt).toLocaleTimeString(ar ? 'ar-SA-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Riyadh' });
    throw new ReaderStepError(ar ? `وصلت قراءة الملفات حدها لهذه الساعة. حاول مرة أخرى بعد ${time}.` : `File reading reached its limit for this hour. Try again after ${time}.`, true, 'hourly_cap', q.retryAt);
  }
  setQuota({ ...q, used: q.used + 1, calls: q.calls + 1 });
  return answer(String(body.action), String(body.image ?? '')) as T;
}

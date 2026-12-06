/**
 * POST /api/national-address `{ action: 'verify', target, id, building_number, postal_code, additional_number }`
 * (docs/national-address.md), apart from the HTTP wrapper so it can be tested with stand-ins.
 *
 *   target 'client'    the buyer on a deal: Sales `national_address.verify`, within its own / team / all scope
 *   target 'building'  a building's Ejar details: Property `pm.ejar.address_verify`, on a building the person sees
 *
 * Order: the permission (by the HTTP wrapper), the formats, the deployment's switch and key, the caller's access to that buyer or building (database,
 * under the caller's own access), then the service-role step that reuses a recent answer for the same numbers or
 * refuses a person past the hourly limit, then Saudi Post, then the service-role record. Only the server writes
 * checks, so nobody can save an address Saudi Post did not confirm.
 */
import { cleanNumbers, numbersProblems, type NationalAddressNumbers, type NationalAddressResult, type VerifiedAddress } from '../../../src/lib/nationalAddress/numbers.js';
import type { SplFailure, SplOutcome } from './spl.js';

export type NationalAddressTarget = 'client' | 'building';
export const TARGET_PERMISSION: Record<NationalAddressTarget, readonly [string, string]> = {
  client: ['sales', 'national_address.verify'],
  building: ['property', 'pm.ejar.address_verify'],
};

export class NationalAddressRefusal extends Error {
  constructor(readonly status: number, message: string) { super(message); this.name = 'NationalAddressRefusal'; }
}

export interface BeginAnswer {
  /** A definitive answer for the same numbers within the reuse window: no call to Saudi Post. */
  reuse?: { outcome: 'verified' | 'not_found'; address: VerifiedAddress | null; checked_at: string } | null;
  /** The person reached the hourly limit of calls to Saudi Post. */
  limited?: boolean;
}

export interface NationalAddressRouteDb {
  /** Caller's own access to the buyer or building; throws a NationalAddressRefusal (403 / 404) when it has none. */
  mayVerify(target: NationalAddressTarget, id: string): Promise<void>;
  begin(numbers: NationalAddressNumbers): Promise<BeginAnswer>;
  record(args: { target: NationalAddressTarget; id: string; numbers: NationalAddressNumbers; outcome: 'verified' | 'not_found' | 'failed';
    reason: SplFailure | null; address: VerifiedAddress | null; reused: boolean }): Promise<{ checked_at: string }>;
}

export interface RouteContext {
  db: NationalAddressRouteDb;
  /** Both switches on and the key present. */
  configured: boolean;
  lookup: (n: NationalAddressNumbers) => Promise<SplOutcome>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function requestTarget(body: Record<string, unknown>): NationalAddressTarget | null {
  return body.target === 'client' || body.target === 'building' ? body.target : null;
}

function say(isAr: boolean, ar: string, en: string) { return isAr ? ar : en; }

/** W4: what went wrong, what is safe, what to do. */
export function failureWords(reason: SplFailure, isAr: boolean): { status: number; message: string } {
  switch (reason) {
    case 'busy': return { status: 429, message: say(isAr, 'لم نتحقق: سبل مشغول الآن. لم يتغير شيء. أعد المحاولة بعد دقيقة.', 'Not checked: Saudi Post is busy right now. Nothing changed. Try again in a minute.') };
    case 'limit_reached': return { status: 503, message: say(isAr, 'لم نتحقق: انتهى رصيد وصل من طلبات سبل لهذه الفترة. لم يتغير شيء. أبلغ مسؤول النظام.', 'Not checked: Wassel\'s Saudi Post allowance for this period is used up. Nothing changed. Tell your system administrator.') };
    case 'key_refused': return { status: 503, message: say(isAr, 'لم نتحقق: رفض سبل مفتاح وصل. لم يتغير شيء. أبلغ مسؤول النظام ليراجع المفتاح.', 'Not checked: Saudi Post refused Wassel\'s key. Nothing changed. Ask your system administrator to check the key.') };
    case 'unreadable': return { status: 502, message: say(isAr, 'لم نتحقق: لم نفهم رد سبل. لم يتغير شيء. أعد المحاولة لاحقاً.', 'Not checked: Saudi Post\'s answer could not be read. Nothing changed. Try again later.') };
    default: return { status: 502, message: say(isAr, 'لم نتحقق: لم يرد سبل. لم يتغير شيء. أعد المحاولة.', 'Not checked: Saudi Post did not answer. Nothing changed. Try again.') };
  }
}

export async function runVerify(body: Record<string, unknown>, ctx: RouteContext): Promise<{ status: number; body: unknown }> {
  const isAr = body.language !== 'en';
  const target = requestTarget(body);
  const id = typeof body.id === 'string' ? body.id : '';
  if (!target || !UUID.test(id)) return { status: 400, body: { error: say(isAr, 'لم نتحقق: لم يُحدد المشتري أو المبنى.', 'Not checked: no buyer or building was given.') } };
  const numbers = cleanNumbers(body);
  const problems = numbersProblems(numbers, isAr);
  if (Object.keys(problems).length) {
    return { status: 400, body: { error: say(isAr, 'صحّح أرقام العنوان الوطني ثم أعد التحقق.', 'Correct the National Address numbers, then check again.'), problems } };
  }
  if (!ctx.configured) {
    return { status: 503, body: { error: say(isAr, 'لم نتحقق: الربط مع سبل غير مهيأ في هذا الخادم بعد. لم يتغير شيء. أبلغ مسؤول النظام.', 'Not checked: the Saudi Post connection is not set up on this server yet. Nothing changed. Tell your system administrator.') } };
  }
  await ctx.db.mayVerify(target, id);
  const begun = await ctx.db.begin(numbers);
  if (begun.reuse) {
    // Saudi Post answered the same numbers moments ago: the answer is reused and recorded for this buyer or building.
    const { checked_at } = await ctx.db.record({ target, id, numbers, outcome: begun.reuse.outcome, reason: null, address: begun.reuse.address, reused: true });
    const result: NationalAddressResult = begun.reuse.outcome === 'verified' && begun.reuse.address
      ? { status: 'verified', address: begun.reuse.address, checked_at, reused: true }
      : { status: 'not_found', checked_at, reused: true };
    return { status: 200, body: { result } };
  }
  if (begun.limited) {
    return { status: 429, body: { error: say(isAr, 'لم نتحقق: بلغت حد التحقق لهذه الساعة. لم يتغير شيء. أعد المحاولة بعد ساعة.', 'Not checked: you reached this hour\'s limit of checks. Nothing changed. Try again in an hour.') } };
  }
  const answer = await ctx.lookup(numbers);
  if (answer.status === 'failed') {
    await ctx.db.record({ target, id, numbers, outcome: 'failed', reason: answer.reason, address: null, reused: false }).catch(() => undefined);
    const { status, message } = failureWords(answer.reason, isAr);
    return { status, body: { error: message } };
  }
  let checkedAt: string;
  try {
    ({ checked_at: checkedAt } = await ctx.db.record({ target, id, numbers, outcome: answer.status, reason: null,
      address: answer.status === 'verified' ? answer.address : null, reused: false }));
  } catch {
    return { status: 500, body: { error: say(isAr, 'ردّ سبل لكن لم نحفظ النتيجة. لم يتغير شيء. أعد المحاولة.', 'Saudi Post answered but the result was not saved. Nothing changed. Try again.') } };
  }
  const result: NationalAddressResult = answer.status === 'verified'
    ? { status: 'verified', address: answer.address, checked_at: checkedAt, reused: false }
    : { status: 'not_found', checked_at: checkedAt, reused: false };
  return { status: 200, body: { result } };
}

/** A database refusal (`code: text` with SQLSTATE WS4xx or 42501) as a status and plain words. */
export function databaseRefusal(error: { message?: string; code?: string }, isAr: boolean): NationalAddressRefusal {
  const code = error.code ?? '';
  if (code === '42501' || code === 'WS403') {
    return new NationalAddressRefusal(403, say(isAr, 'لا تملك التحقق من عنوان هذا المشتري أو المبنى.', 'You cannot check the address of this buyer or building.'));
  }
  if (code === 'WS404') return new NationalAddressRefusal(404, say(isAr, 'لم نجد هذا المشتري أو المبنى.', 'This buyer or building was not found.'));
  return new NationalAddressRefusal(500, say(isAr, 'لم نتحقق: تعذر الوصول إلى قاعدة البيانات. لم يتغير شيء. أعد المحاولة.', 'Not checked: the database could not be reached. Nothing changed. Try again.'));
}

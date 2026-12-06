/**
 * POST /api/national-address `{ action: 'verify', target, id, building_number, postal_code, additional_number }`
 * (docs/national-address.md), apart from the HTTP wrapper so it can be tested with stand-ins.
 *
 *   target 'client'    the buyer on a deal: Sales `national_address.verify`, within its own / team / all scope
 *   target 'building'  a building's Ejar details: Property `pm.ejar.address_verify`, on a building the person sees
 *
 * Order: the permission (by the HTTP wrapper), the formats, the deployment's switch and key, the caller's access to that buyer or building (database,
 * under the caller's own access), then the service-role step that reuses a recent answer for the same numbers, holds
 * calls after Saudi Post refused the allowance or the key, or past the company's monthly share or the person's hourly
 * calls, and otherwise reserves the call; then Saudi Post, then the service-role record. Only the server writes
 * checks, so nobody can save an address Saudi Post did not confirm.
 *
 * Every refusal says whether trying again now can help (`retryable`), so the screen offers a retry only then.
 */
import { cleanNumbers, numbersProblems, type NationalAddressNumbers, type NationalAddressResult, type VerifiedAddress } from '../../../src/lib/nationalAddress/numbers.js';
import { companyLimitWords, failureWords, hourlyLimitWords, stoppedWords, type RefusalWords } from '../../../src/lib/nationalAddress/refusals.js';
import type { SplFailure, SplOutcome } from './spl.js';

export type NationalAddressTarget = 'client' | 'building';
export const TARGET_PERMISSION: Record<NationalAddressTarget, readonly [string, string]> = {
  client: ['sales', 'national_address.verify'],
  building: ['property', 'pm.ejar.address_verify'],
};

export class NationalAddressRefusal extends Error {
  constructor(readonly status: number, message: string, readonly retryable = false) { super(message); this.name = 'NationalAddressRefusal'; }
}

export interface BeginAnswer {
  /** A definitive answer for the same numbers within the reuse window: no call to Saudi Post. */
  reuse?: { outcome: 'verified' | 'not_found'; address: VerifiedAddress | null; checked_at: string } | null;
  /** Saudi Post recently said Wassel's allowance is used up, or refused the key: no call for now. */
  paused?: 'limit_reached' | 'key_refused' | null;
  /** This company made its monthly share of Wassel's calls. */
  company_limited?: boolean;
  /** The person made their hourly calls to Saudi Post. */
  limited?: boolean;
  /** The call reserved for this check (given back when Saudi Post answers "busy"). */
  call?: string | null;
}

export interface NationalAddressRouteDb {
  /** Caller's own access to the buyer or building; throws a NationalAddressRefusal (403 / 404) when it has none. */
  mayVerify(target: NationalAddressTarget, id: string): Promise<void>;
  begin(numbers: NationalAddressNumbers): Promise<BeginAnswer>;
  record(args: { target: NationalAddressTarget; id: string; numbers: NationalAddressNumbers; outcome: 'verified' | 'not_found' | 'failed';
    reason: SplFailure | null; address: VerifiedAddress | null; reused: boolean; call?: string | null }): Promise<{ checked_at: string }>;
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

const refused = (w: RefusalWords) => ({ status: w.status, body: { error: w.message, retryable: w.retryable } });

export { companyLimitWords, failureWords, hourlyLimitWords, stoppedWords, type RefusalWords };

export async function runVerify(body: Record<string, unknown>, ctx: RouteContext): Promise<{ status: number; body: unknown }> {
  const isAr = body.language !== 'en';
  const target = requestTarget(body);
  const id = typeof body.id === 'string' ? body.id : '';
  if (!target || !UUID.test(id)) return { status: 400, body: { error: say(isAr, 'لم نتحقق: لم يُحدد المشتري أو المبنى.', 'Not checked: no buyer or building was given.'), retryable: false } };
  const numbers = cleanNumbers(body);
  const problems = numbersProblems(numbers, isAr);
  if (Object.keys(problems).length) {
    return { status: 400, body: { error: say(isAr, 'صحّح أرقام العنوان الوطني ثم أعد التحقق.', 'Correct the National Address numbers, then check again.'), problems, retryable: false } };
  }
  if (!ctx.configured) return refused(stoppedWords(isAr));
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
  // No call was made for these: nothing is recorded.
  if (begun.paused) return refused(failureWords(begun.paused, isAr));
  if (begun.company_limited) return refused(companyLimitWords(isAr));
  if (begun.limited) return refused(hourlyLimitWords(isAr));
  const answer = await ctx.lookup(numbers);
  if (answer.status === 'failed') {
    // Recorded so that a refused allowance or key holds the next calls; the call itself is already counted.
    await ctx.db.record({ target, id, numbers, outcome: 'failed', reason: answer.reason, address: null, reused: false, call: begun.call ?? null })
      .catch(() => undefined);
    return refused(failureWords(answer.reason, isAr));
  }
  let checkedAt: string;
  try {
    ({ checked_at: checkedAt } = await ctx.db.record({ target, id, numbers, outcome: answer.status, reason: null,
      address: answer.status === 'verified' ? answer.address : null, reused: false }));
  } catch {
    return { status: 500, body: { error: say(isAr, 'ردّ سبل لكن لم نحفظ النتيجة. لم يتغير شيء. أعد المحاولة.', 'Saudi Post answered but the result was not saved. Nothing changed. Try again.'), retryable: true } };
  }
  const result: NationalAddressResult = answer.status === 'verified'
    ? { status: 'verified', address: answer.address, checked_at: checkedAt, reused: false }
    : { status: 'not_found', checked_at: checkedAt, reused: false };
  return { status: 200, body: { result } };
}

/** A database refusal (`code: text` with SQLSTATE WS4xx or 42501) as a status and plain words, naming the buyer or building. */
export function databaseRefusal(error: { message?: string; code?: string }, isAr: boolean, target: NationalAddressTarget | null = null): NationalAddressRefusal {
  const code = error.code ?? '';
  const noun = target === 'client' ? say(isAr, 'هذا المشتري', 'this buyer') : target === 'building' ? say(isAr, 'هذا المبنى', 'this building') : say(isAr, 'هذا المشتري أو المبنى', 'this buyer or building');
  if (code === '42501' || code === 'WS403') {
    return new NationalAddressRefusal(403, say(isAr, `لا تملك التحقق من عنوان ${noun}. يمنحها مدير مساحة العمل من إعدادات الأدوار.`,
      `You cannot check the address of ${noun}. The workspace manager grants it in the roles settings.`));
  }
  if (code === 'WS404') {
    return new NationalAddressRefusal(404, say(isAr, `لم نتحقق: ${noun} خارج ما تراه.`, `Not checked: ${noun} is outside what you see.`));
  }
  return new NationalAddressRefusal(500, say(isAr, 'لم نتحقق: تعذر الوصول إلى قاعدة البيانات. لم يتغير شيء. أعد المحاولة.', 'Not checked: the database could not be reached. Nothing changed. Try again.'), true);
}

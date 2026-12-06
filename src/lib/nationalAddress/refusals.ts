/**
 * The words of National Address refusals (docs/national-address.md), shared by /api/national-address and the local
 * preview so both say the same: W4, what went wrong, what is safe, what to do; `retryable` is whether trying again
 * now can help, and the screen offers a retry only then.
 */

/** Why Saudi Post gave no answer: 401 key refused, 403 its call limit, 429 busy (ASSUMED), unreadable, unavailable. */
export type NationalAddressFailure = 'key_refused' | 'limit_reached' | 'busy' | 'unavailable' | 'unreadable';

function say(isAr: boolean, ar: string, en: string) { return isAr ? ar : en; }

export interface RefusalWords { status: number; message: string; retryable: boolean }

/** Checking is stopped for now (Saudi Post refused Wassel's key, or this server has no connection yet). */
export function stoppedWords(isAr: boolean): RefusalWords {
  return { status: 503, retryable: false, message: say(isAr,
    'لم نتحقق: التحقق لدى سبل متوقف الآن. لم يتغير شيء، ويمكنك متابعة عملك. إن استمر ذلك فأبلغ فريق وصل.',
    'Not checked: checking with Saudi Post is stopped for now. Nothing changed, and you can carry on. If it continues, tell the Wassel team.') };
}

/** W4: what went wrong, what is safe, what to do; a retry only where trying again now can help. */
export function failureWords(reason: NationalAddressFailure, isAr: boolean): RefusalWords {
  switch (reason) {
    case 'busy': return { status: 429, retryable: true, message: say(isAr, 'لم نتحقق: سبل مشغول الآن. لم يتغير شيء. أعد المحاولة بعد دقيقة.', 'Not checked: Saudi Post is busy right now. Nothing changed. Try again in a minute.') };
    case 'limit_reached': return { status: 503, retryable: false, message: say(isAr,
      'لم نتحقق: انتهت طلبات التحقق المتاحة لدى سبل لهذه الفترة. لم يتغير شيء، ويمكنك متابعة عملك. يعود التحقق مع الفترة القادمة.',
      'Not checked: the Saudi Post checks available for this period are used up. Nothing changed, and you can carry on. Checking comes back with the next period.') };
    case 'key_refused': return stoppedWords(isAr);
    case 'unreadable': return { status: 502, retryable: false, message: say(isAr,
      'لم نتحقق: لم نفهم رد سبل. لم يتغير شيء. أعد المحاولة لاحقاً، وإن تكرر ذلك فأبلغ فريق وصل.',
      'Not checked: Saudi Post\'s answer could not be read. Nothing changed. Try again later, and if it happens again, tell the Wassel team.') };
    default: return { status: 502, retryable: true, message: say(isAr, 'لم نتحقق: لم يرد سبل. لم يتغير شيء. أعد المحاولة.', 'Not checked: Saudi Post did not answer. Nothing changed. Try again.') };
  }
}

/** This company made its monthly share of Wassel's calls. */
export function companyLimitWords(isAr: boolean): RefusalWords {
  return { status: 429, retryable: false, message: say(isAr,
    'لم نتحقق: انتهت طلبات التحقق لدى سبل المتاحة لشركتك هذا الشهر. لم يتغير شيء، ويمكنك متابعة عملك. يعود التحقق مطلع الشهر القادم.',
    'Not checked: your company\'s Saudi Post checks for this month are used up. Nothing changed, and you can carry on. Checking comes back at the start of next month.') };
}

/** The person made their hourly calls. */
export function hourlyLimitWords(isAr: boolean): RefusalWords {
  return { status: 429, retryable: false, message: say(isAr,
    'لم نتحقق: بلغت حد التحقق لهذه الساعة. لم يتغير شيء. يمكنك التحقق مرة أخرى بعد ساعة.',
    'Not checked: you reached this hour\'s limit of checks. Nothing changed. You can check again in an hour.') };
}

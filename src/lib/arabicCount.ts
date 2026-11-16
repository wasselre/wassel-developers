/**
 * A counted thing in Arabic with its number agreement, by Intl.PluralRules('ar') (the same categories i18next
 * uses for the app's `_zero/_one/_two/_few/_many/_other` keys), for text built outside i18next.
 *
 *   arabicCount(1, CHANGES) → «تغيير واحد», 2 → «تغييران», 3 → «3 تغييرات», 11 → «11 تغييراً», 100 → «100 تغيير»
 */
export interface ArabicNoun {
  /** «تغيير واحد» */
  one: string;
  /** «تغييران» */
  two: string;
  /** 3–10: «تغييرات» */
  few: string;
  /** 11–99: «تغييراً» */
  many: string;
  /** 100, 101, 102 …: «تغيير» */
  other: string;
  /** 0: «لا تغييرات»; without it «0 تغيير». */
  zero?: string;
}

const rules = new Intl.PluralRules('ar');

export function arabicCount(n: number, noun: ArabicNoun): string {
  switch (rules.select(n)) {
    case 'zero': return noun.zero ?? `0 ${noun.other}`;
    case 'one': return noun.one;
    case 'two': return noun.two;
    case 'few': return `${n} ${noun.few}`;
    case 'many': return `${n} ${noun.many}`;
    default: return `${n} ${noun.other}`;
  }
}

/** «تغيير» (a change waiting to be saved). */
export const CHANGES: ArabicNoun = { one: 'تغيير واحد', two: 'تغييران', few: 'تغييرات', many: 'تغييراً', other: 'تغيير', zero: 'لا تغييرات' };
/** «رسالة» (a message). */
export const MESSAGES: ArabicNoun = { one: 'رسالة واحدة', two: 'رسالتان', few: 'رسائل', many: 'رسالة', other: 'رسالة', zero: 'لا رسائل' };

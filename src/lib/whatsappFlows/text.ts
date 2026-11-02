// Text helpers for flows: matching what a customer typed, and filling {{variables}}.

const DIACRITICS = /[ً-ٰٟـ]/g;

/**
 * Folds a customer's text for keyword matching: case, Arabic-Indic digits, diacritics and
 * tatweel, the hamza alefs, ta marbuta and alef maqsura (as normalizeForSearch folds them),
 * and punctuation, so "مرحبا!" matches "مرحباً".
 */
export function normalizeText(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[٠-٩]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0x0660 + 0x30))
    .replace(/[۰-۹]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0x06f0 + 0x30))
    .replace(DIACRITICS, '')
    .replace(/[آأإٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export const VARIABLE_NAME = /^[a-z][a-z0-9_]{0,39}$/;

/** Built-in variables every flow can use. */
export const BUILT_IN_VARIABLES = ['name', 'first_name', 'phone'] as const;

/**
 * Replaces `{{name}}` and `{{name|fallback}}`. A variable with no value and no fallback
 * becomes empty text, never a placeholder the customer would see.
 */
export function interpolate(template: string, vars: Readonly<Record<string, string>>): string {
  return template.replace(/\{\{\s*([a-z][a-z0-9_]{0,39})\s*(?:\|([^}]*))?\}\}/g, (_match, name: string, fallback?: string) => {
    const value = vars[name];
    if (value !== undefined && value.trim() !== '') return value;
    return fallback?.trim() ?? '';
  });
}

/** Variables a text uses, for the builder's checks. */
export function variablesIn(template: string): string[] {
  return [...template.matchAll(/\{\{\s*([a-z][a-z0-9_]{0,39})\s*(?:\|[^}]*)?\}\}/g)].map((m) => m[1] as string);
}

export function builtInVariables(contact: { name: string | null; phone: string }): Record<string, string> {
  const name = contact.name?.trim() ?? '';
  return { name, first_name: name.split(/\s+/)[0] ?? '', phone: contact.phone };
}

/** Whether an answer fits what a question expects; returns the value to keep, or null. */
export function acceptAnswer(expect: 'text' | 'number' | 'email' | 'phone', raw: string | null): string | null {
  const text = raw?.trim() ?? '';
  if (text === '') return null;
  if (expect === 'text') return text.slice(0, 1000);
  const ascii = text.replace(/[٠-٩]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0x0660 + 0x30))
    .replace(/[۰-۹]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0x06f0 + 0x30));
  if (expect === 'number') {
    const n = ascii.replace(/[,٬\s]/g, '').replace('٫', '.');
    return /^-?[0-9]+(\.[0-9]+)?$/.test(n) ? n : null;
  }
  if (expect === 'email') return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(ascii) ? ascii.toLowerCase() : null;
  const digits = ascii.replace(/[\s\-()]/g, '');
  return /^\+?[0-9]{7,15}$/.test(digits) ? digits : null;
}

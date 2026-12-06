/**
 * A Saudi National Address's three numbers and the address Saudi Post returns for them (docs/national-address.md).
 * Shared by the browser and /api/national-address, so both check the same formats before anything is sent.
 */

export interface NationalAddressNumbers {
  building_number: string;
  postal_code: string;
  additional_number: string;
}

/** The address Saudi Post holds for the three numbers, in the language asked for (Arabic by default). */
export interface VerifiedAddress extends NationalAddressNumbers {
  street: string | null;
  district: string | null;
  city: string | null;
  region: string | null;
  latitude: number | null;
  longitude: number | null;
}

/** What a check found: the address, or that Saudi Post has none for these numbers. */
export type NationalAddressResult =
  | { status: 'verified'; address: VerifiedAddress; checked_at: string; reused: boolean }
  | { status: 'not_found'; checked_at: string; reused: boolean };

/** The latest verified address kept for a buyer or a building, with when and by whom it was checked. */
export interface SavedNationalAddress {
  address: VerifiedAddress;
  checked_at: string;
  checked_by_ar: string | null;
  checked_by_en: string | null;
}

export const NUMBER_LENGTHS: Record<keyof NationalAddressNumbers, number> = { building_number: 4, postal_code: 5, additional_number: 4 };

/** Arabic-Indic and Persian digits typed on a phone keyboard become Latin digits (B6.1); spaces go. */
export function latinDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\s+/g, '');
}

export function cleanNumbers(input: Partial<Record<keyof NationalAddressNumbers, unknown>>): NationalAddressNumbers {
  const clean = (v: unknown) => latinDigits(typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
  return { building_number: clean(input.building_number), postal_code: clean(input.postal_code), additional_number: clean(input.additional_number) };
}

/** Field → what is wrong and how to fix it, in the person's language (P7.4). Empty when the numbers can be checked. */
export function numbersProblems(n: NationalAddressNumbers, isAr: boolean): Partial<Record<keyof NationalAddressNumbers, string>> {
  const out: Partial<Record<keyof NationalAddressNumbers, string>> = {};
  const words: Record<keyof NationalAddressNumbers, [string, string]> = {
    building_number: ['رقم المبنى 4 أرقام، كما في شهادة العنوان الوطني.', 'The building number is 4 digits, as on the National Address certificate.'],
    postal_code: ['الرمز البريدي 5 أرقام، كما في شهادة العنوان الوطني.', 'The postal code is 5 digits, as on the National Address certificate.'],
    additional_number: ['الرقم الإضافي 4 أرقام، كما في شهادة العنوان الوطني.', 'The additional number is 4 digits, as on the National Address certificate.'],
  };
  for (const key of Object.keys(NUMBER_LENGTHS) as Array<keyof NationalAddressNumbers>) {
    if (!new RegExp(`^\\d{${NUMBER_LENGTHS[key]}}$`).test(n[key])) out[key] = isAr ? words[key][0] : words[key][1];
  }
  return out;
}

export function numbersComplete(n: NationalAddressNumbers): boolean {
  return Object.keys(numbersProblems(n, false)).length === 0;
}

export function sameNumbers(a: NationalAddressNumbers, b: NationalAddressNumbers): boolean {
  return a.building_number === b.building_number && a.postal_code === b.postal_code && a.additional_number === b.additional_number;
}

/** The address in Saudi Post's own two lines: "[building] [street] - [district]" and "[city] [postal code] - [additional]". */
export function addressLines(a: VerifiedAddress): [string, string] {
  const first = [a.building_number, a.street].filter(Boolean).join(' ') + (a.district ? ` - ${a.district}` : '');
  const second = [a.city, a.postal_code].filter(Boolean).join(' ') + (a.additional_number ? ` - ${a.additional_number}` : '');
  return [first.trim(), second.trim()];
}

/**
 * What a company website setting may hold (docs/website.md). The database checks the
 * same rules (app_private.site_*_valid, 20261102900000_company_website.sql): these let
 * a form say what is wrong before it saves, and let the server refuse to print a value
 * into a page that is not one of them. Shared by the app and the public site, so no
 * browser-only imports.
 */
export type SiteLang = 'ar' | 'en';
export const SITE_LANGS: readonly SiteLang[] = ['ar', 'en'];

export type PriceDisplay = 'unit' | 'range' | 'hidden';
export const PRICE_DISPLAYS: readonly PriceDisplay[] = ['unit', 'range', 'hidden'];

// ---------------------------------------------------------------- tracking tags
export const TAG_KEYS = [
  'gtm', 'ga4', 'google_ads', 'google_ads_lead_label', 'meta_pixel', 'snap_pixel', 'tiktok_pixel', 'x_pixel', 'x_lead_event', 'clarity',
] as const;
export type TagKey = (typeof TAG_KEYS)[number];
export type SiteTags = Partial<Record<TagKey, string>>;

export const TAG_PATTERNS: Record<TagKey, RegExp> = {
  gtm: /^GTM-[A-Z0-9]{4,12}$/,
  ga4: /^G-[A-Z0-9]{4,15}$/,
  google_ads: /^AW-[0-9]{6,15}$/,
  google_ads_lead_label: /^[A-Za-z0-9_-]{4,40}$/,
  meta_pixel: /^[0-9]{10,20}$/,
  snap_pixel: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  tiktok_pixel: /^[A-Z0-9]{10,30}$/,
  x_pixel: /^[a-z0-9]{4,12}$/,
  x_lead_event: /^tw-[a-z0-9]{4,12}-[a-z0-9]{4,12}$/,
  clarity: /^[a-z0-9]{6,15}$/,
};

/** Only well-formed, non-empty ids. Anything else is never printed into a page. */
export function cleanTags(value: unknown): SiteTags {
  const out: SiteTags = {};
  if (!value || typeof value !== 'object') return out;
  for (const key of TAG_KEYS) {
    const raw = (value as Record<string, unknown>)[key];
    if (typeof raw === 'string' && TAG_PATTERNS[key].test(raw)) out[key] = raw;
  }
  return out;
}

/** The first problem with a tag id as typed, or null; empty means "not used". */
export function tagProblem(key: TagKey, value: string): string | null {
  return value === '' || TAG_PATTERNS[key].test(value) ? null : key;
}

// ---------------------------------------------------------------- texts
export const CONTENT_LIMITS = {
  hero_title_ar: 120, hero_title_en: 120,
  hero_text_ar: 400, hero_text_en: 400,
  about_ar: 6000, about_en: 6000,
  contact_note_ar: 400, contact_note_en: 400,
  hours_ar: 200, hours_en: 200,
  seo_description_ar: 300, seo_description_en: 300,
  privacy_ar: 30000, privacy_en: 30000,
} as const;
export type ContentKey = keyof typeof CONTENT_LIMITS;
export type SiteContent = Partial<Record<ContentKey, string>>;
export const CONTENT_KEYS = Object.keys(CONTENT_LIMITS) as ContentKey[];

/** The known texts, each a string within its limit; anything else is dropped. */
export function cleanContent(value: unknown): SiteContent {
  const out: SiteContent = {};
  if (!value || typeof value !== 'object') return out;
  for (const key of CONTENT_KEYS) {
    const raw = (value as Record<string, unknown>)[key];
    if (typeof raw === 'string' && raw.length <= CONTENT_LIMITS[key]) out[key] = raw;
  }
  return out;
}

// ---------------------------------------------------------------- social links
export const SOCIAL_KEYS = ['instagram', 'x', 'tiktok', 'snapchat', 'youtube', 'linkedin', 'facebook'] as const;
export type SocialKey = (typeof SOCIAL_KEYS)[number];
export type SiteSocial = Partial<Record<SocialKey, string>>;

export function socialUrlValid(value: string): boolean {
  return value === '' || (value.length <= 300 && /^https:\/\/[^\s"'<>]{4,}$/.test(value));
}

export function cleanSocial(value: unknown): SiteSocial {
  const out: SiteSocial = {};
  if (!value || typeof value !== 'object') return out;
  for (const key of SOCIAL_KEYS) {
    const raw = (value as Record<string, unknown>)[key];
    if (typeof raw === 'string' && raw !== '' && socialUrlValid(raw)) out[key] = raw;
  }
  return out;
}

// ---------------------------------------------------------------- domains
const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** A host as typed, with or without scheme, path or port, as the bare lower-case host; null when it is not one. */
export function normalizeDomain(input: string): string | null {
  let host = input.trim().toLowerCase();
  if (!host) return null;
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
  return host.length >= 4 && host.length <= 253 && DOMAIN.test(host) ? host : null;
}

// ---------------------------------------------------------------- addresses
export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** A page address from a name: Latin letters and digits joined by hyphens; empty when nothing is left. */
export function slugify(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
}

export function slugValid(slug: string): boolean {
  return slug.length >= 2 && slug.length <= 80 && SLUG.test(slug);
}

function safeDecode(path: string): string {
  try { return decodeURIComponent(path); } catch { return path; /* A malformed escape stays as typed. */ }
}

/**
 * The form an address is stored and looked up in: a path with a leading slash, decoded
 * (Arabic stays readable), without query, fragment or trailing slash. A full link is
 * accepted and reduced to its path. Null when nothing usable is left.
 */
export function normalizePath(input: string): string | null {
  let value = input.trim();
  if (!value) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    try { value = new URL(value).pathname; } catch { return null; /* Not a link after all. */ }
  }
  value = value.replace(/[?#].*$/, '');
  if (!value.startsWith('/')) value = `/${value}`;
  value = safeDecode(value).replace(/\/{2,}/g, '/').replace(/\s/g, (c) => encodeURIComponent(c));
  if (value.length > 1) value = value.replace(/\/+$/, '');
  return value.length <= 500 ? value : null;
}

// ---------------------------------------------------------------- phone numbers
/** Digits a WhatsApp or phone link can use: a Saudi mobile written locally gains 966. */
export function phoneDigits(input: string): string {
  let digits = input.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (/^05\d{8}$/.test(digits)) digits = `966${digits.slice(1)}`;
  else if (/^5\d{8}$/.test(digits)) digits = `966${digits}`;
  return /^\d{8,15}$/.test(digits) ? digits : '';
}

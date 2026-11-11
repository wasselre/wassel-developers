/**
 * The company's own identity, read from app_company_profile. The app is Wassel for
 * every company; what a company's customers see is that company's, so nothing here
 * may hold a company's name, logo or contact details as a literal.
 *
 * This file is pure so API routes can import it. Browser reads are in ./client.ts.
 */

/** What app_company_profile_public() returns: the facts a customer page needs. */
export interface PublicCompanyProfile {
  display_name_ar: string;
  display_name_en: string;
  legal_name_ar: string;
  legal_name_en: string;
  logo_path: string | null;
  website: string;
  support_phone: string;
  support_email: string;
  address_ar: string;
  address_en: string;
  primary_color: string;
}

/** What app_company_profile_get() returns to people inside the company. */
export interface CompanyProfile extends PublicCompanyProfile {
  stamp_path: string | null;
  commercial_registration: string;
  vat_number: string;
  version: number;
  updated_by: string | null;
  updated_at: string;
  can_edit: boolean;
}

export type CompanyLang = 'ar' | 'en';

export const EMPTY_COMPANY_PROFILE: PublicCompanyProfile = {
  display_name_ar: '', display_name_en: '', legal_name_ar: '', legal_name_en: '', logo_path: null,
  website: '', support_phone: '', support_email: '', address_ar: '', address_en: '', primary_color: '',
};

/** The buckets holding the logo (public: customers have no account) and the stamp (private). */
export const COMPANY_PUBLIC_BUCKET = 'company-public';
export const COMPANY_PRIVATE_BUCKET = 'company-private';

/**
 * Colours of everything a customer reads. They are neutral so that a company with no
 * colour set never shows the Wassel palette; its own primary colour is the only accent.
 */
export const CUSTOMER_COLORS = {
  text: '#1F2937', soft: '#6B7280', line: '#D1D5DB', lineSoft: '#E5E7EB', tint: '#F3F4F6', canvas: '#F9FAFB',
  primary: '#374151',
} as const;

const firstOf = (...values: Array<string | null | undefined>) => values.map((v) => (v ?? '').trim()).find(Boolean) ?? '';

/** The company's name in that language or the other one; empty until the company sets one. */
export function companyDisplayName(profile: PublicCompanyProfile, lang: CompanyLang): string {
  return lang === 'en'
    ? firstOf(profile.display_name_en, profile.display_name_ar, profile.legal_name_en, profile.legal_name_ar)
    : firstOf(profile.display_name_ar, profile.display_name_en, profile.legal_name_ar, profile.legal_name_en);
}

/** The registered name, for legal text; falls back to the display name. */
export function companyLegalName(profile: PublicCompanyProfile, lang: CompanyLang): string {
  return lang === 'en'
    ? firstOf(profile.legal_name_en, profile.legal_name_ar, profile.display_name_en, profile.display_name_ar)
    : firstOf(profile.legal_name_ar, profile.legal_name_en, profile.display_name_ar, profile.display_name_en);
}

/** The name a sentence can always use: same fallback as app_private.company_name in SQL. */
export function companyNameForText(profile: PublicCompanyProfile, lang: CompanyLang): string {
  return companyDisplayName(profile, lang) || (lang === 'en' ? 'our team' : 'فريقنا');
}

/** Fills {{company}} in a message template; a customer never reads a placeholder. */
export function fillCompany(text: string, profile: PublicCompanyProfile, lang: CompanyLang): string {
  return text.replace(/\{\{\s*company\s*\}\}/g, () => companyNameForText(profile, lang));
}

/** The same, through a document's text nodes (TipTap JSON). */
export function fillCompanyInDocument<T extends { text?: string; content?: T[] }>(node: T, profile: PublicCompanyProfile, lang: CompanyLang): T {
  return {
    ...node,
    ...(node.text === undefined ? {} : { text: fillCompany(node.text, profile, lang) }),
    ...(node.content === undefined ? {} : { content: node.content.map((child) => fillCompanyInDocument(child, profile, lang)) }),
  };
}

export function companyPrimaryColor(profile: PublicCompanyProfile): string {
  return /^#[0-9a-f]{6}$/i.test(profile.primary_color) ? profile.primary_color : CUSTOMER_COLORS.primary;
}

/** The company's website as a link base, without a trailing slash; empty until it has one. */
export function companyWebsiteUrl(profile: PublicCompanyProfile): string {
  const site = profile.website.trim().replace(/\/+$/, '');
  if (!site) return '';
  return /^https?:\/\//i.test(site) ? site : `https://${site}`;
}

/** The address without its scheme, as printed on a document. */
export function companyWebsiteLabel(profile: PublicCompanyProfile): string {
  return profile.website.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Fonts for a document rendered in its own frame (previews, PDFs). */
export const documentFontFaces = (origin = '') =>
  `@font-face{font-family:Tajawal;src:url('${origin}/brand/fonts/Tajawal-Medium.woff2') format('woff2');font-weight:500}`
  + `@font-face{font-family:Tajawal;src:url('${origin}/brand/fonts/Tajawal-Bold.woff2') format('woff2');font-weight:700}`;

/** For documents built as HTML: the logo, or the company's name while it has none. */
export function companyMarkHtml(profile: PublicCompanyProfile, logoUrl: string | null, lang: CompanyLang, imageStyle: string): string {
  const name = companyDisplayName(profile, lang);
  if (logoUrl) return `<img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(name)}" crossorigin="anonymous" style="${imageStyle}" />`;
  return name ? `<span style="font-size:18px;font-weight:700;color:${companyPrimaryColor(profile)}">${escapeHtml(name)}</span>` : '';
}

/**
 * CSS variables for a customer page. The app's colour utilities read these, so setting
 * them on the page's root element gives its whole subtree the company's colour instead
 * of the Wassel palette.
 */
export function companyThemeVars(profile: PublicCompanyProfile): Record<string, string> {
  const primary = companyPrimaryColor(profile);
  const { text, line, lineSoft, tint, canvas } = CUSTOMER_COLORS;
  return {
    '--color-copper': primary, '--color-copper-400': primary, '--color-copper-500': primary, '--color-copper-600': primary,
    '--color-copper-50': canvas, '--color-copper-100': tint, '--color-copper-200': lineSoft, '--color-copper-300': line,
    '--color-chocolate': primary, '--color-chocolate-light': primary, '--color-terracotta': primary, '--color-terracotta-light': primary,
    '--color-gold': primary, '--color-gold-light': lineSoft,
    '--color-charcoal': text, '--color-charcoal-700': text, '--color-charcoal-800': text, '--color-charcoal-900': text,
    '--color-sand': lineSoft, '--color-sand-light': tint, '--color-sand-dark': line,
    '--color-cream': canvas, '--color-cream-50': canvas, '--color-cream-100': canvas, '--color-cream-200': lineSoft, '--color-cream-light': canvas,
    '--copper': primary, '--chocolate': primary, '--charcoal': text, '--sand': lineSoft, '--cream': canvas, '--cream-light': canvas, '--gold': primary,
    '--wassel-earth': primary,
  };
}

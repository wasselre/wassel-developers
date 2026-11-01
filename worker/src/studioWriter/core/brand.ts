// GENERATED from src/lib/studioWriter/core/brand.ts by scripts/sync-writer-core.mjs. Edit that file and re-run the script.
/**
 * Who the writer writes as. Nothing in the product names a company: the prompts
 * read this, built from the marketing brand and the company profile. A field the
 * brand leaves empty falls back to the company profile, then to the product's
 * neutral default. A company with no name at all is a setup problem the writer
 * reports; it never guesses a name.
 */
import { POST_GOALS, type PostGoal, type PostGoalKey } from './goals.js';

export interface BrandRule { ar: string; en: string }
export interface BrandCta { ar: string; en: string }
export interface BrandColor { name: string; hex: string }
export interface BrandGoalChange { key: PostGoalKey; on: boolean; label_ar?: string; label_en?: string; brief_en?: string }

export interface BrandSettings {
  name_ar: string;
  name_en: string;
  logo_file_id: string | null;
  colors: BrandColor[];
  fonts: { heading?: string; body?: string };
  website: string;
  house_rules: BrandRule[];
  goals: BrandGoalChange[];
  ctas: BrandCta[];
  version: number;
}

export const EMPTY_BRAND: BrandSettings = {
  name_ar: '', name_en: '', logo_file_id: null, colors: [], fonts: {}, website: '', house_rules: [], goals: [], ctas: [], version: 1,
};

/** The public part of the company profile, when this deployment has one. */
export interface CompanyFacts {
  display_name_ar?: string;
  display_name_en?: string;
  website?: string;
  primary_color?: string;
  logo_path?: string | null;
}

/** Ready-made calls to action, used until a company writes its own. */
export const CTA_PRESETS: BrandCta[] = [
  { ar: 'راسلنا على واتساب', en: 'Message us on WhatsApp' },
  { ar: 'احجز زيارتك', en: 'Book your visit' },
  { ar: 'اطلب التفاصيل', en: 'Ask for the details' },
  { ar: 'اكتشف المشروع', en: 'Discover the project' },
];

export interface WriterBrand {
  nameAr: string;
  nameEn: string;
  website: string;
  rules: BrandRule[];
  goals: PostGoal[];
  ctas: BrandCta[];
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

const cleanPairs = (v: unknown): { ar: string; en: string }[] => (Array.isArray(v) ? v : [])
  .map((x) => ({ ar: text((x as BrandRule | null)?.ar), en: text((x as BrandRule | null)?.en) }))
  .filter((x) => x.ar || x.en);

/** The goals a company writes with: the product's list, with its changes applied. */
export function brandGoals(changes: unknown): PostGoal[] {
  const list = (Array.isArray(changes) ? changes : []) as Partial<BrandGoalChange>[];
  return POST_GOALS.flatMap((g) => {
    const c = list.find((x) => x?.key === g.key);
    if (c?.on === false) return [];
    return [{ ...g, label_ar: text(c?.label_ar) || g.label_ar, label_en: text(c?.label_en) || g.label_en, brief_en: text(c?.brief_en) || g.brief_en }];
  });
}

export function resolveBrand(brand: Partial<BrandSettings> | null | undefined, company: CompanyFacts | null | undefined): WriterBrand {
  const ctas = cleanPairs(brand?.ctas);
  return {
    nameAr: text(brand?.name_ar) || text(company?.display_name_ar),
    nameEn: text(brand?.name_en) || text(company?.display_name_en),
    website: text(brand?.website) || text(company?.website),
    rules: cleanPairs(brand?.house_rules),
    goals: brandGoals(brand?.goals),
    ctas: ctas.length ? ctas : CTA_PRESETS,
  };
}

/** The company as a prompt names it: both names when it has both. */
export function companyLabel(b: Pick<WriterBrand, 'nameAr' | 'nameEn'>): string {
  if (b.nameEn && b.nameAr) return `${b.nameEn} (${b.nameAr})`;
  return b.nameEn || b.nameAr;
}

/** What must be set before the writer can run. */
export function brandProblems(b: WriterBrand): string[] {
  return b.nameAr || b.nameEn ? [] : ['company name'];
}

/** Rule texts say {{company}}; this writes the company's name into them. */
export function fillCompany(template: string, name: string): string {
  return template.split('{{company}}').join(name);
}
